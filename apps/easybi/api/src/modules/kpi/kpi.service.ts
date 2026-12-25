import { Injectable } from '@nestjs/common';
import { COST_PER_KG_ALERT, fromMillimes, HARVEST_DROP_ALERT, SOURCE_LABELS, toMillimes } from '@easy/bi-shared';
import { addDays, toDate, toDay, todayTunis } from '../../common/dates';
import { PrismaService } from '../../prisma';

export const UNASSIGNED = 'Non affecté';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const m = (v: { toFixed(n: number): string } | string | number | null | undefined) => (v == null ? 0 : toMillimes(Number(typeof v === 'object' ? v.toFixed(3) : v).toFixed(3)));
const t = (mil: number) => fromMillimes(Math.round(mil));
/** Montant lisible dans un texte d'alerte : dinars entiers, séparateur de milliers. */
const words = (mil: number) => `${Math.round(mil / 1000).toLocaleString('fr-FR')} DT`;
/** Prix ou coût par kilo, en dinars à 3 décimales ; null quand rien n'a été récolté ou vendu. */
const perKg = (mil: number, kgMil: number) => (kgMil > 0 ? (mil / kgMil).toFixed(3) : null);

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, mo] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while (y < ty || (y === ty && mo <= tm)) {
    out.push(`${y}-${String(mo).padStart(2, '0')}`);
    if (++mo > 12) {
      mo = 1;
      y++;
    }
    if (out.length > 60) break;
  }
  return out;
}
const monthEndDay = (month: string) => {
  const [y, mo] = month.split('-').map(Number);
  return toDay(new Date(Date.UTC(y, mo, 0)))!;
};
export function shiftMonth(month: string, n: number) {
  const [y, mo] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
/** Lundi de la semaine d'un jour. */
const monday = (day: string) => {
  const d = toDate(day);
  return addDays(day, -((d.getUTCDay() + 6) % 7));
};

interface Bucket {
  kg: number;
  lots: number;
  labour: number;
  inputs: number;
}
const bucket = (): Bucket => ({ kg: 0, lots: 0, labour: 0, inputs: 0 });

@Injectable()
export class KpiService {
  constructor(private readonly prisma: PrismaService) {}

  /** Serre de chaque cycle, d'après les lots reçus (le cycle n'existe que dans EasyAgri). */
  private async cycleGreenhouses() {
    const rows = await this.prisma.factLot.findMany({ distinct: ['cycleId'], select: { cycleId: true, greenhouse: true } });
    return { byCycle: new Map(rows.map((r) => [r.cycleId, r.greenhouse])), greenhouses: new Set(rows.map((r) => r.greenhouse)) };
  }

  /**
   * Coûts directs de production par mois et par serre : main-d'œuvre ventilée par la paie sur les cycles,
   * intrants sortis d'EasyStock au nom d'un cycle (référence CYCLE : identifiant ou code « SERRE-… »).
   */
  async production(from: string, to: string) {
    const months = monthsBetween(from, to);
    const [map, lots, labour, moves, payrolls] = await Promise.all([
      this.cycleGreenhouses(),
      this.prisma.factLot.findMany({ where: { harvestedOn: { gte: toDate(`${from}-01`), lte: toDate(monthEndDay(to)) } } }),
      this.prisma.factLaborCost.findMany({ where: { month: { in: months } } }),
      this.prisma.factStockMovement.findMany({ where: { day: { gte: toDate(`${from}-01`), lte: toDate(monthEndDay(to)) }, referenceType: { equals: 'CYCLE', mode: 'insensitive' }, currency: 'TND' } }),
      this.prisma.factPayroll.findMany({ where: { month: { in: months } } }),
    ]);
    const ghOfCycle = (ref: string | null) => {
      if (!ref) return UNASSIGNED;
      const r = ref.trim();
      if (UUID.test(r)) return map.byCycle.get(r.toLowerCase()) ?? map.byCycle.get(r) ?? UNASSIGNED;
      const prefix = r.split('-')[0].toUpperCase();
      return map.greenhouses.has(prefix) ? prefix : UNASSIGNED;
    };
    const byMonth = new Map(months.map((mo) => [mo, bucket()]));
    const byGh = new Map<string, Bucket>();
    const gh = (k: string) => byGh.get(k) ?? byGh.set(k, bucket()).get(k)!;
    for (const l of lots) {
      const mo = toDay(l.harvestedOn)!.slice(0, 7);
      const kg = m(l.netKg);
      byMonth.get(mo)!.kg += kg;
      byMonth.get(mo)!.lots++;
      gh(l.greenhouse).kg += kg;
      gh(l.greenhouse).lots++;
    }
    // Main-d'œuvre sans cycle (station, administration) : hors coût direct, montrée à part.
    let labourOverhead = 0;
    for (const c of labour) {
      const v = m(c.employerCost);
      if (!c.cycleId) {
        labourOverhead += v;
        continue;
      }
      byMonth.get(c.month)!.labour += v;
      gh(ghOfCycle(c.cycleId)).labour += v;
    }
    for (const mv of moves) {
      const v = -m(mv.totalCost); // sortie (négative) = coût ; retour en stock = coût diminué
      const g = ghOfCycle(mv.referenceId);
      byMonth.get(toDay(mv.day)!.slice(0, 7))!.inputs += v;
      gh(g).inputs += v;
    }
    const payrollBy = new Map(payrolls.map((p) => [p.month, p]));
    const current = todayTunis().slice(0, 7);
    const view = (b: Bucket) => ({
      kg: t(b.kg),
      lots: b.lots,
      labour: t(b.labour),
      inputs: t(b.inputs),
      direct: t(b.labour + b.inputs),
      perKg: perKg(b.labour + b.inputs, b.kg),
    });
    return {
      months: months.map((mo) => {
        const b = byMonth.get(mo)!;
        const p = payrollBy.get(mo);
        // Chiffres provisoires : mois en cours, ou paie du mois pas encore approuvée dans EasyRH & Paie.
        return { month: mo, ...view(b), payroll: p ? t(m(p.employerCost)) : null, headcount: p?.headcount ?? null, provisional: mo >= current || !p };
      }),
      greenhouses: [...byGh.entries()].sort(([a], [b]) => (a === UNASSIGNED ? 1 : b === UNASSIGNED ? -1 : a.localeCompare(b))).map(([g, b]) => ({ greenhouse: g, ...view(b) })),
      total: view([...byMonth.values()].reduce((a, b) => ({ kg: a.kg + b.kg, lots: a.lots + b.lots, labour: a.labour + b.labour, inputs: a.inputs + b.inputs }), bucket())),
      labourOverhead: t(labourOverhead),
    };
  }

  async harvest(from: string, to: string) {
    const lots = await this.prisma.factLot.findMany({ where: { harvestedOn: { gte: toDate(`${from}-01`), lte: toDate(monthEndDay(to)) } }, orderBy: [{ harvestedOn: 'desc' }, { lotCode: 'desc' }] });
    const status: Record<string, { lots: number; kg: number }> = {};
    const sku = new Map<string, number>();
    const ghMonth = new Map<string, Map<string, number>>();
    for (const l of lots) {
      const kg = m(l.netKg);
      status[l.status] = { lots: (status[l.status]?.lots ?? 0) + 1, kg: (status[l.status]?.kg ?? 0) + kg };
      sku.set(l.sku, (sku.get(l.sku) ?? 0) + kg);
      const mo = toDay(l.harvestedOn)!.slice(0, 7);
      const row = ghMonth.get(l.greenhouse) ?? ghMonth.set(l.greenhouse, new Map()).get(l.greenhouse)!;
      row.set(mo, (row.get(mo) ?? 0) + kg);
    }
    const months = monthsBetween(from, to);
    return {
      months,
      byStatus: Object.entries(status).map(([s, v]) => ({ status: s, lots: v.lots, kg: t(v.kg) })),
      bySku: [...sku.entries()].sort((a, b) => b[1] - a[1]).map(([s, kg]) => ({ sku: s, kg: t(kg) })),
      matrix: [...ghMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([g, row]) => ({ greenhouse: g, months: months.map((mo) => t(row.get(mo) ?? 0)), total: t([...row.values()].reduce((a, b) => a + b, 0)) })),
      recent: lots.slice(0, 40).map((l) => ({ lotCode: l.lotCode, greenhouse: l.greenhouse, sku: l.sku, netKg: l.netKg.toFixed(3), harvestedOn: toDay(l.harvestedOn), status: l.status, reason: l.reason })),
    };
  }

  /** Ventes, prix moyen au kilo par marché, marge sur coûts directs. */
  async sales(from: string, to: string) {
    const months = monthsBetween(from, to);
    const [invoices, prod] = await Promise.all([
      this.prisma.factInvoice.findMany({ where: { issuedOn: { gte: toDate(`${from}-01`), lte: toDate(monthEndDay(to)) } } }),
      this.production(from, to),
    ]);
    const by = new Map(months.map((mo) => [mo, { LOCAL: { rev: 0, kg: 0 }, EXPORT: { rev: 0, kg: 0 } }]));
    const cust = new Map<string, { name: string; market: string; rev: number; kg: number; invoices: number }>();
    for (const i of invoices) {
      const mo = toDay(i.issuedOn)!.slice(0, 7);
      const mk = i.market === 'EXPORT' ? 'EXPORT' : 'LOCAL';
      by.get(mo)![mk].rev += m(i.revenueTnd);
      by.get(mo)![mk].kg += m(i.kg);
      const c = cust.get(i.customerCode) ?? cust.set(i.customerCode, { name: i.customerName, market: i.market, rev: 0, kg: 0, invoices: 0 }).get(i.customerCode)!;
      c.rev += m(i.revenueTnd);
      c.kg += m(i.kg);
      c.invoices++;
      c.name = i.customerName;
    }
    const prodBy = new Map(prod.months.map((p) => [p.month, p]));
    const rows = months.map((mo) => {
      const b = by.get(mo)!;
      const rev = b.LOCAL.rev + b.EXPORT.rev;
      const direct = m(prodBy.get(mo)!.direct);
      return {
        month: mo,
        revenue: t(rev),
        kgSold: t(b.LOCAL.kg + b.EXPORT.kg),
        export: t(b.EXPORT.rev),
        local: t(b.LOCAL.rev),
        priceExport: perKg(b.EXPORT.rev, b.EXPORT.kg),
        priceLocal: perKg(b.LOCAL.rev, b.LOCAL.kg),
        direct: t(direct),
        margin: t(rev - direct),
        marginRate: rev > 0 ? ((rev - direct) / rev).toFixed(4) : null,
        provisional: prodBy.get(mo)!.provisional,
      };
    });
    const sum = (k: 'revenue' | 'direct' | 'export' | 'local' | 'kgSold') => rows.reduce((a, r) => a + m(r[k]), 0);
    const rev = sum('revenue');
    return {
      months: rows,
      total: { revenue: t(rev), export: t(sum('export')), local: t(sum('local')), kgSold: t(sum('kgSold')), direct: t(sum('direct')), margin: t(rev - sum('direct')), marginRate: rev > 0 ? ((rev - sum('direct')) / rev).toFixed(4) : null },
      customers: [...cust.entries()].sort((a, b) => b[1].rev - a[1].rev).map(([code, c]) => ({ code, name: c.name, market: c.market, invoices: c.invoices, revenue: t(c.rev), kg: t(c.kg), price: perKg(c.rev, c.kg), share: rev > 0 ? (c.rev / rev).toFixed(4) : '0' })),
    };
  }

  /** Créances ouvertes, ancienneté et encaissements attendus sur 13 semaines. */
  async cash() {
    const today = todayTunis();
    const [open, paidInvoices, payrolls] = await Promise.all([
      this.prisma.factInvoice.findMany({ where: { fullyPaid: false }, orderBy: { dueOn: 'asc' } }),
      this.prisma.factInvoice.findMany({ where: { fullyPaid: true, lastPaidOn: { not: null } }, select: { dueOn: true, lastPaidOn: true }, orderBy: { issuedOn: 'desc' }, take: 100 }),
      this.prisma.factPayroll.findMany({ orderBy: { month: 'desc' }, take: 3 }),
    ]);
    // Retard moyen de paiement observé (jours après l'échéance, borné à 0–60) : décale les encaissements attendus.
    const delays = paidInvoices.map((i) => (i.lastPaidOn!.getTime() - i.dueOn.getTime()) / 86_400_000);
    const delay = delays.length ? Math.min(60, Math.max(0, Math.round(delays.reduce((a, b) => a + b, 0) / delays.length))) : 0;
    const remaining = (i: (typeof open)[number]) => m(i.totalTnd) - m(i.paidTnd);
    const aging = { NOT_DUE: 0, D30: 0, D60: 0, D90: 0, D90P: 0 };
    let overdue = 0;
    for (const i of open) {
      const late = Math.round((toDate(today).getTime() - i.dueOn.getTime()) / 86_400_000);
      const k = late <= 0 ? 'NOT_DUE' : late <= 30 ? 'D30' : late <= 60 ? 'D60' : late <= 90 ? 'D90' : 'D90P';
      aging[k] += remaining(i);
      if (late > 0) overdue += remaining(i);
    }
    const start = monday(today);
    const weeks = Array.from({ length: 13 }, (_, k) => ({ week: addDays(start, 7 * k), inflow: 0, outflow: 0 }));
    const last = addDays(start, 7 * 13 - 1);
    for (const i of open) {
      const expected = addDays(toDay(i.dueOn)!, delay);
      if (expected < today) continue; // déjà en retard au-delà du délai habituel : à relancer, pas à prévoir
      const w = weeks.find((x) => expected >= x.week && expected <= addDays(x.week, 6));
      if (w) w.inflow += remaining(i);
    }
    // Paie : coût employeur moyen des trois dernières paies, versé en fin de mois.
    const payroll = payrolls.length ? payrolls.reduce((a, p) => a + m(p.employerCost), 0) / payrolls.length : 0;
    for (let k = 0; k < 4 && payroll > 0; k++) {
      const end = monthEndDay(shiftMonth(today.slice(0, 7), k));
      if (end < today || end > last) continue;
      weeks.find((x) => end >= x.week && end <= addDays(x.week, 6))!.outflow += payroll;
    }
    let cum = 0;
    return {
      today,
      openTnd: t(open.reduce((a, i) => a + remaining(i), 0)),
      openCount: open.length,
      overdueTnd: t(overdue),
      averageDelayDays: delay,
      aging: Object.entries(aging).map(([bucket, v]) => ({ bucket, tnd: t(v) })),
      overdue: open
        .filter((i) => toDay(i.dueOn)! < today)
        .slice(0, 15)
        .map((i) => ({ invoiceNumber: i.invoiceNumber, customerName: i.customerName, dueOn: toDay(i.dueOn), remainingTnd: t(remaining(i)), daysLate: Math.round((toDate(today).getTime() - i.dueOn.getTime()) / 86_400_000) })),
      payrollEstimate: t(payroll),
      forecast: weeks.map((w) => {
        cum += w.inflow - w.outflow;
        return { week: w.week, inflow: t(w.inflow), outflow: t(w.outflow), net: t(w.inflow - w.outflow), cumulative: t(cum) };
      }),
    };
  }

  /** Alertes du jour pour la direction (finance masquée sans le droit correspondant). */
  async alerts(finance: boolean) {
    const today = todayTunis();
    const month = today.slice(0, 7);
    const prev = shiftMonth(month, -1);
    const out: { code: string; severity: 'critical' | 'warning' | 'info'; text: string; href: string }[] = [];
    const [blocked, provisional, rejected, payroll, last14, overdue] = await Promise.all([
      this.prisma.factLot.findMany({ where: { status: { in: ['BLOCKED', 'RECALLED'] }, harvestedOn: { gte: toDate(addDays(today, -30)) } }, select: { lotCode: true, status: true } }),
      this.prisma.factLot.count({ where: { status: 'PROVISIONAL', harvestedOn: { lte: toDate(addDays(today, -2)) } } }),
      this.prisma.factDocumentStatus.groupBy({ by: ['sourceApp'], where: { status: 'REJECTED' }, _count: true }),
      this.prisma.factPayroll.findUnique({ where: { month: prev } }),
      this.prisma.factLot.findMany({ where: { harvestedOn: { gte: toDate(addDays(today, -13)) } }, select: { harvestedOn: true, netKg: true } }),
      finance ? this.prisma.factInvoice.findMany({ where: { fullyPaid: false, dueOn: { lt: toDate(today) } }, select: { totalTnd: true, paidTnd: true } }) : Promise.resolve([]),
    ]);
    const recalled = blocked.filter((l) => l.status === 'RECALLED').length;
    if (recalled) out.push({ code: 'LOT_BLOCKED', severity: 'critical', text: `${recalled} lot(s) rappelé(s) ces 30 derniers jours.`, href: '/recolte' });
    if (blocked.length - recalled) out.push({ code: 'LOT_BLOCKED', severity: 'warning', text: `${blocked.length - recalled} lot(s) bloqué(s) par la qualité ces 30 derniers jours.`, href: '/recolte' });
    if (provisional) out.push({ code: 'LOT_PROVISIONAL', severity: 'warning', text: `${provisional} lot(s) en attente de libération depuis plus de 2 jours.`, href: '/recolte' });
    for (const r of rejected) out.push({ code: 'DOC_REJECTED', severity: 'warning', text: `${r._count} pièce(s) ${SOURCE_LABELS[r.sourceApp] ?? r.sourceApp} rejetée(s) par EasyCompta : chiffres provisoires.`, href: '/sources' });
    if (!payroll && Number(today.slice(8, 10)) > 10) out.push({ code: 'PAYROLL_MISSING', severity: 'info', text: `Paie de ${prev} pas encore approuvée dans EasyRH & Paie : coûts du mois provisoires.`, href: '/couts' });
    const split = addDays(today, -6);
    const recent = last14.filter((l) => toDay(l.harvestedOn)! >= split).reduce((a, l) => a + m(l.netKg), 0);
    const before = last14.filter((l) => toDay(l.harvestedOn)! < split).reduce((a, l) => a + m(l.netKg), 0);
    if (before > 0 && (before - recent) / before > HARVEST_DROP_ALERT)
      out.push({ code: 'HARVEST_DROP', severity: 'info', text: `Récolte des 7 derniers jours en baisse de ${Math.round(((before - recent) / before) * 100)} % sur la semaine précédente.`, href: '/recolte' });
    const prod = await this.production(shiftMonth(prev, -1), prev);
    const [a, b] = prod.months;
    if (Number(a.perKg) > 0 && b.perKg && !b.provisional && (Number(b.perKg) - Number(a.perKg)) / Number(a.perKg) > COST_PER_KG_ALERT)
      out.push({ code: 'COST_PER_KG_UP', severity: 'warning', text: `Coût direct par kilo de ${prev} : ${b.perKg.replace('.', ',')} DT, +${Math.round(((Number(b.perKg) - Number(a.perKg)) / Number(a.perKg)) * 100)} % sur le mois précédent.`, href: '/couts' });
    if (finance && overdue.length) {
      const sum = overdue.reduce((s, i) => s + m(i.totalTnd) - m(i.paidTnd), 0);
      out.push({ code: 'OVERDUE', severity: 'warning', text: `${overdue.length} facture(s) échue(s) : ${words(sum)} à encaisser.`, href: '/tresorerie' });
    }
    return out;
  }

  /** Fraîcheur des données : dernier événement appliqué par sujet. */
  async sources() {
    const [topics, rejected] = await Promise.all([
      this.prisma.$queryRawUnsafe<{ topic: string; n: number; last: Date }[]>(`SELECT topic, COUNT(*)::int AS n, MAX("receivedAt") AS last FROM inbox_events WHERE status = 'APPLIED' GROUP BY topic ORDER BY topic`),
      this.prisma.factDocumentStatus.findMany({ where: { status: 'REJECTED' }, orderBy: { updatedAt: 'desc' }, take: 50 }),
    ]);
    return { topics, rejected };
  }

  async dashboard(finance: boolean) {
    const today = todayTunis();
    const month = today.slice(0, 7);
    const from = shiftMonth(month, -11);
    const [prod, sales, alerts, week] = await Promise.all([
      this.production(from, month),
      finance ? this.sales(from, month) : Promise.resolve(null),
      this.alerts(finance),
      this.prisma.factLot.aggregate({ where: { harvestedOn: { gte: toDate(addDays(today, -6)) } }, _sum: { netKg: true }, _count: true }),
    ]);
    const cur = prod.months[prod.months.length - 1];
    const closed = [...prod.months].reverse().find((x) => !x.provisional && x.perKg);
    const s = sales?.months[sales.months.length - 1];
    const cash = finance ? await this.cash() : null;
    return {
      today,
      harvest: { monthKg: cur.kg, weekKg: (week._sum.netKg ?? 0).toString(), weekLots: week._count },
      costPerKg: closed ? { month: closed.month, perKg: closed.perKg, labour: closed.labour, inputs: closed.inputs } : null,
      sales: s ? { month: s.month, revenue: s.revenue, margin: s.margin, marginRate: s.marginRate, yearRevenue: sales!.total.revenue, yearMargin: sales!.total.margin } : null,
      cash: cash ? { openTnd: cash.openTnd, overdueTnd: cash.overdueTnd, next4Weeks: t(cash.forecast.slice(0, 4).reduce((a, w) => a + m(w.inflow), 0)) } : null,
      last12: prod.months.map((x, i) => ({ month: x.month, kg: x.kg, perKg: x.perKg, revenue: sales?.months[i].revenue ?? null, provisional: x.provisional })),
      alerts,
    };
  }
}
