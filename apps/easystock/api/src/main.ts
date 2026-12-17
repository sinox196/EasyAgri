import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp, setupSwagger } from './bootstrap';
import { env } from './config/env';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  configureApp(app);
  if (env().NODE_ENV !== 'production' || process.env.ENABLE_SWAGGER === 'true') setupSwagger(app);
  app.enableShutdownHooks();
  // Local server: IPv4 on every interface by default. HOST='::' accepts IPv6 too where the kernel supports it.
  await app.listen(env().PORT, env().HOST);
  Logger.log(`EasyStock API listening on :${env().PORT} (docs: /api/docs)`, 'Bootstrap');
}

void bootstrap();
