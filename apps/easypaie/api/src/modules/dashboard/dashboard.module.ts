import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { fromMillimes, toMillimes } from '@easy/paie-shared';
import { z } from 'zod';
import { RequirePermission } from '../../common/context';
import { decOr0 } from '../../common/money';
import { ZQuery } from '../../common/zod';
import { PrismaService } from '../../prisma';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary() {
    const [active, missing, periods, baremes] = await Promise.all([
      this.prisma.employee.count({ where: { status: { not: 'LEFT' } } }),
      this.prisma.employee.count({ where: { status: { not: 'LEFT' }, profile: { is: null } } }),
      this.prisma.payPeriod.findMany({ orderBy: { month: 'desc' }, take: 12 }),
      this.prisma.bareme.count(),
    ]);
    const last = periods.find((p) => p.status !== 'DRAFT') ?? null;
    let bySite: { code: string; headcount: number; employerCost: string; hours: string; hourlyCost: string | null }[] = [];
    if (last) {
      const slips = await this.prisma.payslip.findMany({ where: { periodId: last.id }, select: { siteCode: true, teamCode: true, employerCost: true, hours: true } });
      const m = new Map<string, { n: number; cost: number; h: number }>();
      for (const s of slips) {
        const k = s.teamCode ?? s.siteCode ?? 'SANS_AFFECTATION';
        const e = m.get(k) ?? { n: 0, cost: 0, h: 0 };
        e.n++;
        e.cost += toMillimes(decOr0(s.employerCost));
        e.h += Math.round(Number(s.hours) * 100);
        m.set(k, e);
      }
      bySite = [...m.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([code, e]) => ({
          code,
          headcount: e.n,
          employerCost: fromMillimes(e.cost),
          hours: (e.h / 100).toFixed(2),
          hourlyCost: e.h > 0 ? fromMillimes(Math.round((e.cost * 100) / e.h)) : null,
        }));
    }
    return {
      employees: { active, missingProfile: missing },
      hasBareme: baremes > 0,
      current: periods[0] ? { id: periods[0].id, month: periods[0].month, status: periods[0].status } : null,
      last: last
        ? { id: last.id, month: last.month, status: last.status, headcount: last.headcount, gross: decOr0(last.gross), net: decOr0(last.net), employerCost: decOr0(last.employerCost), comptaStatus: last.comptaStatus }
        : null,
      trend: periods
        .filter((p) => p.status !== 'DRAFT')
        .reverse()
        .map((p) => ({ month: p.month, status: p.status, headcount: p.headcount, net: decOr0(p.net), employerCost: decOr0(p.employerCost) })),
      bySite,
    };
  }
}

const auditQuery = z.object({ entityType: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(200).default(100) });

@Controller()
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('dashboard')
  @RequirePermission('dashboard.read')
  summary() {
    return this.dashboard.summary();
  }

  @Get('audit')
  @RequirePermission('audit.read')
  async audit(@ZQuery(auditQuery) q: z.infer<typeof auditQuery>) {
    const rows = await this.prisma.auditLog.findMany({ where: q.entityType ? { entityType: q.entityType } : {}, orderBy: { createdAt: 'desc' }, take: q.limit });
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId).filter((x): x is string => !!x) } }, select: { id: true, fullName: true } });
    return rows.map((r) => ({ ...r, userName: users.find((u) => u.id === r.userId)?.fullName ?? null }));
  }
}

@Module({ controllers: [DashboardController], providers: [DashboardService] })
export class DashboardModule {}
