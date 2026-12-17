import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { permissionsOf, type LoginInput, type Role } from '@easy/compta-shared';
import { env } from '../../config/env';
import { AuditService } from '../../common/audit';
import { AppError } from '../../common/errors';
import { PrismaService } from '../../prisma';
import { hashToken, randomToken } from './tokens';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

export interface IssuedTokens {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

interface UserRow {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  mustChangePassword: boolean;
}

export function hashPassword(password: string) {
  // Paramètres argon2id recommandés par l'OWASP.
  return hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

export function publicUser(u: UserRow) {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    role: u.role,
    mustChangePassword: u.mustChangePassword,
    permissions: permissionsOf(u.role),
  };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  async login(input: LoginInput, meta: RequestMeta) {
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    // Même réponse pour un e-mail inconnu et un mauvais mot de passe ; on hache quand même (temps similaire).
    if (!user || !user.isActive) {
      await hashPassword(input.password);
      throw AppError.unauthenticated('INVALID_CREDENTIALS');
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) throw new AppError('ACCOUNT_LOCKED', 429);
    const ok = await verify(user.passwordHash, input.password).catch(() => false);
    if (!ok) {
      const failed = user.failedLogins + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null },
      });
      await this.audit.log({ userId: user.id, ip: meta.ip }, { action: lock ? 'auth.locked' : 'auth.login_failed', entityType: 'User', entityId: user.id });
      throw AppError.unauthenticated('INVALID_CREDENTIALS');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    const tokens = await this.issueSession(user.id, meta);
    await this.audit.log({ userId: user.id, ip: meta.ip }, { action: 'auth.login', entityType: 'User', entityId: user.id });
    return { user: publicUser(user), tokens };
  }

  private async issueSession(userId: string, meta: RequestMeta): Promise<IssuedTokens> {
    const refreshToken = randomToken(48);
    const expiresAt = new Date(Date.now() + env().REFRESH_TOKEN_TTL_DAYS * 86400_000);
    const session = await this.prisma.session.create({
      data: { userId, refreshHash: hashToken(refreshToken), expiresAt, ip: meta.ip, userAgent: meta.userAgent?.slice(0, 300) },
    });
    return this.tokensFor(userId, session.id, refreshToken, expiresAt);
  }

  private async tokensFor(userId: string, sessionId: string, refreshToken: string, refreshTokenExpiresAt: Date): Promise<IssuedTokens> {
    const ttl = env().ACCESS_TOKEN_TTL_SECONDS;
    const accessToken = await this.jwt.signAsync({ sub: userId, sid: sessionId }, { expiresIn: ttl });
    return { accessToken, accessTokenExpiresIn: ttl, refreshToken, refreshTokenExpiresAt };
  }

  /**
   * Rotation : chaque refresh token ne sert qu'une fois. Présenter un token déjà échangé
   * (copie volée) révoque la session entière.
   */
  async refresh(refreshToken: string, meta: RequestMeta): Promise<IssuedTokens> {
    const h = hashToken(refreshToken);
    const reused = await this.prisma.usedRefreshToken.findUnique({ where: { hash: h } });
    if (reused) {
      await this.prisma.session.updateMany({ where: { id: reused.sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log({ userId: null, ip: meta.ip }, { action: 'auth.refresh_reuse_detected', entityType: 'Session', entityId: reused.sessionId });
      throw AppError.unauthenticated('SESSION_REVOKED');
    }
    const session = await this.prisma.session.findUnique({ where: { refreshHash: h }, include: { user: { select: { isActive: true } } } });
    if (!session || session.revokedAt || session.expiresAt < new Date() || !session.user.isActive) {
      throw AppError.unauthenticated('SESSION_REVOKED');
    }
    const next = randomToken(48);
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.session.updateMany({
        where: { id: session.id, refreshHash: h, revokedAt: null },
        data: { refreshHash: hashToken(next), rotatedAt: new Date(), ip: meta.ip ?? session.ip },
      });
      if (moved.count !== 1) throw AppError.unauthenticated('SESSION_REVOKED');
      await tx.usedRefreshToken.create({ data: { hash: h, sessionId: session.id } });
    });
    return this.tokensFor(session.userId, session.id, next, session.expiresAt);
  }

  async logout(sessionId: string) {
    await this.prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  /** Change le mot de passe et ferme toutes les autres sessions. */
  async changePassword(userId: string, sessionId: string, current: string, next: string, ip?: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const ok = await verify(user.passwordHash, current).catch(() => false);
    if (!ok) throw new AppError('INVALID_CREDENTIALS', 400);
    if (current === next) throw new AppError('PASSWORD_UNCHANGED', 400);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(next), mustChangePassword: false } }),
      this.prisma.session.updateMany({ where: { userId, id: { not: sessionId }, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.audit.log({ userId, ip }, { action: 'auth.password_changed', entityType: 'User', entityId: userId });
  }
}
