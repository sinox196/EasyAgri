import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { env } from './config/env';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  app.enableShutdownHooks();
  await app.listen(env().PORT, env().HOST);
  Logger.log(`EasyCompta API à l'écoute sur :${env().PORT}`, 'Bootstrap');
}

void bootstrap();
