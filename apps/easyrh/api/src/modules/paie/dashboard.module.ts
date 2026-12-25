import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { fromMillimes, toMillimes } from '@easy/rh-shared';
import { RequirePermission } from '../../common/context';
import { decOr0 } from '../../common/money';
import { PrismaService } from '../../prisma';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary() {
    const [active, missing, periods, baremes] = await Promise.all([
      this.prisma.payEmployee.count({ where: { status: { not: 'LEFT' } } }),
      this.prisma.payEmployee.count({ where: { status: { not: 'LEFT' }, profile: { is: null } } }),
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

@Controller('paie')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('dashboard')
  @RequirePermission('periods.read')
  summary() {
    return this.dashboard.summary();
  }
}

@Module({ controllers: [DashboardController], providers: [DashboardService] })
export class PaieDashboardModule {}
