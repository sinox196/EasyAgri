import { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { env } from './config/env';

/** Utilisé par main.ts et par les tests : même pile HTTP. */
export function configureApp(app: INestApplication) {
  const e = env();
  app.setGlobalPrefix('api/v1');
  // Fichiers de reprise des données (imports) : envoyés tels quels, 20 Mo au plus.
  (app as NestExpressApplication).useBodyParser('raw', { limit: '20mb' });
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: e.CORS_ORIGINS.split(',').map((o) => o.trim()),
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization'],
  });
  (app.getHttpAdapter().getInstance() as { set: (k: string, v: unknown) => void }).set('trust proxy', 1);
  return app;
}
