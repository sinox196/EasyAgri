import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Response } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '../prisma';
import { AppError } from './errors';

interface ErrorBody {
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
}

/** « Modèle.champ » en conflit → code stable. */
const UNIQUE: [RegExp, string][] = [
  [/User\.email/i, 'EMAIL_TAKEN'],
  [/Account\.code/i, 'ACCOUNT_CODE_TAKEN'],
  [/Entry\.reversalOfId/i, 'ALREADY_REVERSED'],
];

/** Erreurs au format { statusCode, code, message, details } ; `code` est une clé stable traduite par le web. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const body = this.toBody(exception);
    if (body.statusCode >= 500) this.logger.error(exception instanceof Error ? exception.stack : exception);
    res.status(body.statusCode).json(body);
  }

  private toBody(e: unknown): ErrorBody {
    if (e instanceof AppError) return { statusCode: e.status, code: e.code, message: e.code, details: e.details };
    if (e instanceof ZodError) {
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_FAILED',
        message: 'VALIDATION_FAILED',
        details: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      };
    }
    const msg = e instanceof Error ? e.message : '';
    if (/écriture comptable définitive/.test(msg)) return { statusCode: 409, code: 'ENTRY_FROZEN', message: 'ENTRY_FROZEN' };
    if (/déséquilibrée/.test(msg)) return { statusCode: 422, code: 'UNBALANCED', message: 'UNBALANCED' };
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === 'P2002') {
        const meta = (e.meta ?? {}) as { target?: unknown; modelName?: string };
        const target = `${meta.modelName ?? ''}.${String(meta.target ?? '')}`;
        const code = UNIQUE.find(([re]) => re.test(target))?.[1] ?? 'CONFLICT';
        return { statusCode: 409, code, message: code };
      }
      if (e.code === 'P2025') return { statusCode: 404, code: 'NOT_FOUND', message: 'NOT_FOUND' };
      if (e.code === 'P2023') return { statusCode: 400, code: 'VALIDATION_FAILED', message: 'VALIDATION_FAILED' };
    }
    if (e instanceof HttpException) {
      const status = e.getStatus();
      const code = status === 429 ? 'RATE_LIMITED' : status === 404 ? 'NOT_FOUND' : status === 401 ? 'UNAUTHENTICATED' : 'UNKNOWN';
      return { statusCode: status, code, message: e.message };
    }
    return { statusCode: 500, code: 'UNKNOWN', message: 'UNKNOWN' };
  }
}
