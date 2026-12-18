import { Controller, Get, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { env } from './config/env';
import { AuditModule } from './common/audit';
import { AuthGuard } from './common/auth.guard';
import { Public } from './common/context';
import { AllExceptionsFilter } from './common/exception.filter';
import { AuthModule } from './modules/auth/auth.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { FarmModule } from './modules/farm/farm.module';
import { HarvestModule } from './modules/harvest/harvest.module';
import { SalesModule } from './modules/sales/sales.module';
import { SuiteModule } from './modules/suite/suite.module';
import { ImportsModule } from './modules/imports/imports.module';
import { UsersModule } from './modules/users/users.module';
import { WorkModule } from './modules/work/work.module';
import { WorkersModule } from './modules/workers/workers.module';
import { PrismaModule, PrismaService } from './prisma';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async health() {
    await this.prisma.$queryRawUnsafe('SELECT 1');
    return { status: 'ok', app: 'easyagri' };
  }
}

@Module({
  imports: [
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: env().RATE_LIMIT_PER_MINUTE }]),
    PrismaModule,
    AuditModule,
    AuthModule,
    UsersModule,
    ImportsModule,
    FarmModule,
    WorkersModule,
    WorkModule,
    HarvestModule,
    SalesModule,
    DashboardModule,
    SuiteModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
