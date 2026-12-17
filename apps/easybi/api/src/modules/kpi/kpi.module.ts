import { Controller, Get, Module } from '@nestjs/common';
import { periodQuery, type PeriodQuery } from '@easy/bi-shared';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { ZQuery } from '../../common/zod';
import { PrismaService } from '../../prisma';
import { KpiService } from './kpi.service';

const auditQuery = z.object({ entityType: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(500).default(200) });

@Controller()
export class KpiController {
  constructor(
    private readonly kpi: KpiService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('dashboard')
  @RequirePermission('dashboard.read')
  dashboard(@CurrentUser() u: AuthUser) {
    return this.kpi.dashboard(u.permissions.includes('finance.read'));
  }

  @Get('harvest')
  @RequirePermission('dashboard.read')
  harvest(@ZQuery(periodQuery) q: PeriodQuery) {
    return this.kpi.harvest(q.from, q.to);
  }

  @Get('costs')
  @RequirePermission('dashboard.read')
  costs(@ZQuery(periodQuery) q: PeriodQuery) {
    return this.kpi.production(q.from, q.to);
  }

  @Get('sales')
  @RequirePermission('finance.read')
  sales(@ZQuery(periodQuery) q: PeriodQuery) {
    return this.kpi.sales(q.from, q.to);
  }

  @Get('cash')
  @RequirePermission('finance.read')
  cash() {
    return this.kpi.cash();
  }

  @Get('sources')
  @RequirePermission('dashboard.read')
  sources() {
    return this.kpi.sources();
  }

  @Get('audit')
  @RequirePermission('audit.read')
  async audit(@ZQuery(auditQuery) q: z.infer<typeof auditQuery>) {
    const rows = await this.prisma.auditLog.findMany({ where: q.entityType ? { entityType: q.entityType } : {}, orderBy: { createdAt: 'desc' }, take: q.limit });
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId).filter((x): x is string => !!x) } }, select: { id: true, fullName: true } });
    return rows.map((r) => ({ ...r, userName: users.find((x) => x.id === r.userId)?.fullName ?? null }));
  }
}

@Module({ controllers: [KpiController], providers: [KpiService] })
export class KpiModule {}
