import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { z } from 'zod';
import { RequirePermission } from '../../common/context';
import { addDays, toDate, toDay, todayTunis } from '../../common/dates';
import { ZQuery } from '../../common/zod';
import { PrismaService } from '../../prisma';
import { harvestBlock } from '../farm/rules';

const auditQuery = z.object({ entityType: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(500).default(100) });

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  /** Vue du jour pour le chef de culture et la direction. */
  async summary() {
    const today = todayTunis();
    const weekStart = addDays(today, -6);
    const monthStart = `${today.slice(0, 7)}-01`;
    const [todayKg, weekByGh, monthKg, daily, provisional, blocked, draftSheets, validatedToday, greenhouses, cycles, receivable, lastPayroll, outbox] = await Promise.all([
      this.prisma.harvestLot.aggregate({ where: { harvestedOn: toDate(today) }, _sum: { netKg: true }, _count: { _all: true } }),
      this.prisma.harvestLot.groupBy({ by: ['greenhouseId'], where: { harvestedOn: { gte: toDate(weekStart), lte: toDate(today) } }, _sum: { netKg: true } }),
      this.prisma.harvestLot.aggregate({ where: { harvestedOn: { gte: toDate(monthStart) } }, _sum: { netKg: true } }),
      this.prisma.$queryRawUnsafe<{ day: Date; kg: string }[]>(
        `SELECT "harvestedOn" AS day, SUM("netKg")::text AS kg FROM harvest_lots WHERE "harvestedOn" >= $1 GROUP BY 1 ORDER BY 1`,
        toDate(addDays(today, -29)),
      ),
      this.prisma.harvestLot.count({ where: { status: 'PROVISIONAL' } }),
      this.prisma.harvestLot.count({ where: { status: 'BLOCKED' } }),
      this.prisma.workSheet.count({ where: { status: 'DRAFT', workDate: { lte: toDate(today) } } }),
      this.prisma.workSegment.aggregate({ where: { sheet: { status: 'VALIDATED', workDate: toDate(today) } }, _sum: { hours: true } }),
      this.prisma.greenhouse.findMany({ where: { active: true }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, areaM2: true } }),
      this.prisma.cycle.count({ where: { status: 'ACTIVE' } }),
      this.prisma.invoice.findMany({ where: { status: 'ISSUED', fullyPaid: false }, select: { totalInclTax: true, paidAmount: true, exchangeRate: true, dueOn: true } }),
      this.prisma.payrollPeriod.findFirst({ orderBy: { month: 'desc' } }),
      this.prisma.$queryRawUnsafe<{ status: string; n: number }[]>(`SELECT status, COUNT(*)::int AS n FROM outbox_events GROUP BY status`),
    ]);
    const weekMap = new Map(weekByGh.map((w) => [w.greenhouseId, Number(w._sum.netKg ?? 0)]));
    const darBlocks = [];
    for (const g of greenhouses) {
      const b = await harvestBlock(this.prisma, g.id, today);
      if (b) darBlocks.push({ greenhouse: g.code, product: b.product, until: toDay(b.harvestAllowedFrom) });
    }
    let open = 0;
    let overdue = 0;
    let overdueCount = 0;
    for (const i of receivable) {
      const rest = (Number(i.totalInclTax) - Number(i.paidAmount)) * Number(i.exchangeRate);
      open += rest;
      if (toDay(i.dueOn)! < today) {
        overdue += rest;
        overdueCount++;
      }
    }
    const byDay = new Map(daily.map((d) => [toDay(d.day)!, Number(d.kg)]));
    return {
      today,
      harvest: {
        todayKg: Number(todayKg._sum.netKg ?? 0).toFixed(3),
        todayLots: todayKg._count._all,
        monthKg: Number(monthKg._sum.netKg ?? 0).toFixed(3),
        last30: Array.from({ length: 30 }, (_, i) => addDays(today, i - 29)).map((d) => ({ day: d, kg: (byDay.get(d) ?? 0).toFixed(3) })),
        weekByGreenhouse: greenhouses.map((g) => ({
          code: g.code,
          name: g.name,
          kg: (weekMap.get(g.id) ?? 0).toFixed(3),
          kgPerM2: g.areaM2 ? ((weekMap.get(g.id) ?? 0) / g.areaM2).toFixed(2) : null,
        })),
      },
      quality: { provisional, blocked },
      work: { draftSheets, hoursToday: Number(validatedToday._sum.hours ?? 0).toFixed(2) },
      farm: { greenhouses: greenhouses.length, activeCycles: cycles, darBlocks },
      sales: { receivableTnd: open.toFixed(3), overdueTnd: overdue.toFixed(3), overdueCount },
      payroll: lastPayroll ? { month: lastPayroll.month, employerCost: lastPayroll.employerCost.toFixed(3), headcount: lastPayroll.headcount } : null,
      suite: Object.fromEntries(outbox.map((o) => [o.status, o.n])),
    };
  }
}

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
