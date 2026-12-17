import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { permissionsOf, TEAM_SCOPED_ROLES, type Permission } from '@easy/rh-shared';
import { PrismaService } from '../prisma';
import { ALLOW_PASSWORD_CHANGE, AppRequest, IS_PUBLIC, PERMISSION } from './context';
import { AppError } from './errors';

/**
 * Garde globale : jeton valide, session non révoquée, compte actif, puis permission du rôle.
 * Un compte avec mot de passe provisoire ne peut que le changer.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = context.switchToHttp().getRequest<AppRequest>();
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw AppError.unauthenticated();
    let payload: { sub: string; sid: string };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw AppError.unauthenticated();
    }
    const session = await this.prisma.session.findUnique({
      where: { id: payload.sid },
      select: {
        revokedAt: true,
        expiresAt: true,
        user: { select: { id: true, role: true, isActive: true, mustChangePassword: true, ledTeams: { select: { id: true } } } },
      },
    });
    if (!session || session.user.id !== payload.sub || session.revokedAt || session.expiresAt < new Date() || !session.user.isActive) {
      throw AppError.unauthenticated('SESSION_REVOKED');
    }
    const role = session.user.role;
    req.user = {
      userId: payload.sub,
      sessionId: payload.sid,
      role,
      permissions: permissionsOf(role),
      teamIds: session.user.ledTeams.map((t) => t.id),
      teamScoped: TEAM_SCOPED_ROLES.includes(role),
      ip: req.ip,
    };
    if (session.user.mustChangePassword && !this.reflector.getAllAndOverride<boolean>(ALLOW_PASSWORD_CHANGE, targets)) {
      throw AppError.forbidden('PASSWORD_CHANGE_REQUIRED');
    }
    const permission = this.reflector.getAllAndOverride<Permission>(PERMISSION, targets);
    if (permission && !req.user.permissions.includes(permission)) throw AppError.forbidden('FORBIDDEN', { permission });
    return true;
  }
}
