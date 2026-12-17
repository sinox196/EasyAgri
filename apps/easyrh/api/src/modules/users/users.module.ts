import { Controller, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { createUserSchema, resetPasswordSchema, updateUserSchema } from '@easy/rh-shared';
import { z } from 'zod';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { AppError } from '../../common/errors';
import { ZBody } from '../../common/zod';
import { PrismaService } from '../../prisma';
import { hashPassword, publicUser } from '../auth/auth.service';

const select = {
  id: true,
  email: true,
  fullName: true,
  role: true,
  isActive: true,
  mustChangePassword: true,
  lastLoginAt: true,
  createdAt: true,
  ledTeams: { select: { id: true, code: true, name: true } },
} as const;

/** Comptes EasyRH : créés par l'administrateur RH avec un mot de passe provisoire (pas d'inscription libre). */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list() {
    return this.prisma.user.findMany({ select, orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }] });
  }

  async create(actor: AuthUser, input: z.infer<typeof createUserSchema>) {
    const user = await this.prisma.user.create({
      data: {
        email: input.email,
        fullName: input.fullName,
        role: input.role,
        passwordHash: await hashPassword(input.temporaryPassword),
        mustChangePassword: true,
      },
    });
    await this.audit.log(actor, { action: 'user.created', entityType: 'User', entityId: user.id, data: { role: input.role } });
    return publicUser(user);
  }

  async update(actor: AuthUser, id: string, input: z.infer<typeof updateUserSchema>) {
    if (id === actor.userId && (input.isActive === false || (input.role && input.role !== actor.role))) {
      throw AppError.unprocessable('CANNOT_CHANGE_OWN_ACCESS');
    }
    const before = await this.prisma.user.findUnique({ where: { id } });
    if (!before) throw AppError.notFound();
    if (before.role === 'RH_ADMIN' && (input.isActive === false || (input.role && input.role !== 'RH_ADMIN'))) {
      const admins = await this.prisma.user.count({ where: { role: 'RH_ADMIN', isActive: true } });
      if (admins <= 1) throw AppError.unprocessable('LAST_ADMIN');
    }
    const user = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.update({ where: { id }, data: input });
      // Un compte désactivé ou dont le rôle change perd ses sessions ouvertes.
      if (input.isActive === false || (input.role && input.role !== before.role)) {
        await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      return u;
    });
    await this.audit.log(actor, { action: 'user.updated', entityType: 'User', entityId: id, data: { fields: Object.keys(input) } });
    return publicUser(user);
  }

  async resetPassword(actor: AuthUser, id: string, temporaryPassword: string) {
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id },
        data: { passwordHash: await hashPassword(temporaryPassword), mustChangePassword: true, failedLogins: 0, lockedUntil: null },
      }),
      this.prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.audit.log(actor, { action: 'user.password_reset', entityType: 'User', entityId: id });
  }
}

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermission('users.manage')
  list() {
    return this.users.list();
  }

  @Post()
  @RequirePermission('users.manage')
  create(@CurrentUser() u: AuthUser, @ZBody(createUserSchema) body: z.infer<typeof createUserSchema>) {
    return this.users.create(u, body);
  }

  @Patch(':id')
  @RequirePermission('users.manage')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(updateUserSchema) body: z.infer<typeof updateUserSchema>) {
    return this.users.update(u, id, body);
  }

  @Post(':id/reset-password')
  @RequirePermission('users.manage')
  async reset(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(resetPasswordSchema) body: z.infer<typeof resetPasswordSchema>) {
    await this.users.resetPassword(u, id, body.temporaryPassword);
    return { ok: true };
  }
}

@Module({ controllers: [UsersController], providers: [UsersService] })
export class UsersModule {}
