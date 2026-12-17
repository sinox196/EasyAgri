import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permission, Role } from '@easy/rh-shared';
import { Request } from 'express';
import { AppError } from './errors';

export interface AuthUser {
  userId: string;
  sessionId: string;
  role: Role;
  permissions: readonly Permission[];
  /** Équipes encadrées (périmètre du chef d'équipe). */
  teamIds: string[];
  teamScoped: boolean;
  ip?: string;
}

export interface AppRequest extends Request {
  user?: AuthUser;
}

export const IS_PUBLIC = 'isPublic';
export const PERMISSION = 'permission';
export const ALLOW_PASSWORD_CHANGE = 'allowPasswordChange';

export const Public = () => SetMetadata(IS_PUBLIC, true);
export const RequirePermission = (p: Permission) => SetMetadata(PERMISSION, p);
/** Route accessible même si l'utilisateur doit encore changer son mot de passe provisoire. */
export const AllowPendingPasswordChange = () => SetMetadata(ALLOW_PASSWORD_CHANGE, true);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  if (!req.user) throw AppError.unauthenticated();
  return req.user;
});

export function can(u: AuthUser, p: Permission): boolean {
  return u.permissions.includes(p);
}
