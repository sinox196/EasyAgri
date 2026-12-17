import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { fromMillimes, toMillimes } from '@easy/compta-shared';
import { z } from 'zod';
import { RequirePermission } from '../../common/context';
import { toDate, todayTunis } from '../../common/dates';
import { ZQuery } from '../../common/zod';
import { PrismaService } from '../../prisma';

const auditQuery = z.object({ entityType: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(500).default(100) });
const m = (v: string | number | null | undefined) => toMillimes(Number(v ?? 0).toFixed(3));

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  /** Vue de la direction et du comptable : chiffre d'affaires, résultat, créances, trésorerie reçue, anomalies. */
  async summary() {
    const today = todayTunis();
    const month = today.slice(0, 7);
    const yearStart = `${today.slice(0, 4)}-01-01`;
    const d = new Date(`${month}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - 11);
    const since = d.toISOString().slice(0, 10);
    const [monthly, ytd, receivables, cashMonth, anomalies, byJournal, lastPayroll, outbox] = await Promise.all([
      this.prisma.$queryRawUnsafe<{ month: string; products: string; charges: string }[]>(
        `SELECT to_char(e."entryDate", 'YYYY-MM') AS month,
                COALESCE(SUM(l.credit - l.debit) FILTER (WHERE l."accountCode" LIKE '7%'), 0)::text AS products,
                COALESCE(SUM(l.debit - l.credit) FILTER (WHERE l."accountCode" LIKE '6%'), 0)::text AS charges
           FROM entry_lines l JOIN entries e ON e.id = l."entryId"
          WHERE e."entryDate" >= $1::date GROUP BY 1 ORDER BY 1`,
        since,
      ),
      this.prisma.$queryRawUnsafe<{ products: string; charges: string }[]>(
        `SELECT COALESCE(SUM(l.credit - l.debit) FILTER (WHERE l."accountCode" LIKE '7%'), 0)::text AS products,
                COALESCE(SUM(l.debit - l.credit) FILTER (WHERE l."accountCode" LIKE '6%'), 0)::text AS charges
           FROM entry_lines l JOIN entries e ON e.id = l."entryId" WHERE e."entryDate" >= $1::date`,
        yearStart,
      ),
      this.prisma.receivable.findMany({ where: { fullyPaid: false }, select: { totalTnd: true, settledTnd: true, dueOn: true } }),
      this.prisma.payment.aggregate({ where: { paidOn: { gte: toDate(`${month}-01`) } }, _sum: { amountTnd: true }, _count: true }),
      this.prisma.anomaly.groupBy({ by: ['sourceApp'], where: { status: 'OPEN' }, _count: true }),
      this.prisma.entry.groupBy({ by: ['journal'], where: { entryDate: { gte: toDate(`${month}-01`) } }, _count: true }),
      this.prisma.entry.findFirst({ where: { journal: 'PA', origin: 'AUTO', reversedBy: null }, orderBy: { entryDate: 'desc' }, select: { reference: true, totalDebit: true, number: true } }),
      this.prisma.$queryRawUnsafe<{ status: string; n: number }[]>(`SELECT status::text, COUNT(*)::int AS n FROM outbox_events GROUP BY 1`),
    ]);
    const byMonth = new Map(monthly.map((r) => [r.month, r]));
    const months = Array.from({ length: 12 }, (_, i) => {
      const x = new Date(`${since}T00:00:00Z`);
      x.setUTCMonth(x.getUTCMonth() + i);
      return x.toISOString().slice(0, 7);
    });
    const remaining = (r: (typeof receivables)[number]) => m(r.totalTnd.toFixed(3)) - m(r.settledTnd.toFixed(3));
    const overdue = receivables.filter((r) => r.dueOn < toDate(today));
    const cur = byMonth.get(month);
    return {
      today,
      month: { revenue: fromMillimes(m(cur?.products)), charges: fromMillimes(m(cur?.charges)), cashIn: (cashMonth._sum.amountTnd ?? 0).toString(), payments: cashMonth._count },
      year: { revenue: fromMillimes(m(ytd[0]?.products)), charges: fromMillimes(m(ytd[0]?.charges)), result: fromMillimes(m(ytd[0]?.products) - m(ytd[0]?.charges)) },
      last12: months.map((mo) => ({ month: mo, revenue: fromMillimes(m(byMonth.get(mo)?.products)), charges: fromMillimes(m(byMonth.get(mo)?.charges)) })),
      receivables: { tnd: fromMillimes(receivables.reduce((a, r) => a + remaining(r), 0)), count: receivables.length, overdueTnd: fromMillimes(overdue.reduce((a, r) => a + remaining(r), 0)), overdueCount: overdue.length },
      anomalies: { open: anomalies.reduce((a, x) => a + x._count, 0), bySource: Object.fromEntries(anomalies.map((a) => [a.sourceApp, a._count])) },
      entriesThisMonth: Object.fromEntries(byJournal.map((j) => [j.journal, j._count])),
      lastPayroll: lastPayroll ? { month: lastPayroll.reference, total: lastPayroll.totalDebit.toFixed(3), number: lastPayroll.number } : null,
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
