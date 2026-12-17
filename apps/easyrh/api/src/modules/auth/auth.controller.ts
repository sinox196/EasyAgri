import { Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { changePasswordSchema, loginSchema } from '@easy/rh-shared';
import { Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env';
import { AllowPendingPasswordChange, AppRequest, AuthUser, CurrentUser, Public } from '../../common/context';
import { AppError } from '../../common/errors';
import { ZBody } from '../../common/zod';
import { PrismaService } from '../../prisma';
import { AuthService, IssuedTokens, publicUser } from './auth.service';

export const REFRESH_COOKIE = 'erh_rt';
const COOKIE_PATH = '/api/v1/auth';
const authLimit = { default: { limit: 20, ttl: 60_000 } };

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  private meta(req: AppRequest) {
    return { ip: req.ip, userAgent: req.headers['user-agent'] };
  }

  /** Le refresh token ne quitte jamais le cookie httpOnly ; le navigateur ne voit que le jeton d'accès (15 min). */
  private respond(res: Response, tokens: IssuedTokens, extra: Record<string, unknown> = {}) {
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
      httpOnly: true,
      secure: env().COOKIE_SECURE,
      sameSite: 'strict',
      path: COOKIE_PATH,
      expires: tokens.refreshTokenExpiresAt,
    });
    return { ...extra, accessToken: tokens.accessToken, accessTokenExpiresIn: tokens.accessTokenExpiresIn };
  }

  @Public()
  @Throttle(authLimit)
  @Post('login')
  @HttpCode(200)
  async login(@ZBody(loginSchema) body: z.infer<typeof loginSchema>, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const { user, tokens } = await this.auth.login(body, this.meta(req));
    return this.respond(res, tokens, { user });
  }

  @Public()
  @Throttle(authLimit)
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const token = (req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE];
    if (!token) throw AppError.unauthenticated();
    try {
      return this.respond(res, await this.auth.refresh(token, this.meta(req)));
    } catch (e) {
      res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
      throw e;
    }
  }

  @AllowPendingPasswordChange()
  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(user.sessionId);
    res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
  }

  @AllowPendingPasswordChange()
  @Throttle(authLimit)
  @Post('change-password')
  @HttpCode(204)
  changePassword(@CurrentUser() user: AuthUser, @ZBody(changePasswordSchema) body: z.infer<typeof changePasswordSchema>) {
    return this.auth.changePassword(user.userId, user.sessionId, body.currentPassword, body.newPassword, user.ip);
  }

  @AllowPendingPasswordChange()
  @Get('me')
  async me(@CurrentUser() current: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: current.userId } });
    return { user: publicUser(user), teamIds: current.teamIds };
  }
}
