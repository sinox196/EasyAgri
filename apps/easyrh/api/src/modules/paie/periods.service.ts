import { Injectable } from '@nestjs/common';
import {
  computePayslip,
  fromMillimes,
  toMillimes,
  type Bareme,
  type PayItem,
  type PayProfile,
  type PayResult,
  type PayVariables,
} from '@easy/rh-shared';
import { enqueueSuiteEvent } from '@easy/suite-node';
import { AuditService } from '../../common/audit';
import { AuthUser } from '../../common/context';
import { toDay } from '../../common/dates';
import { AppError } from '../../common/errors';
import { dec, decOr0, monthEnd, monthStart } from '../../common/money';
import { env } from '../../config/env';
import { Prisma, PrismaService, Tx } from '../../prisma';
import { PointageService } from '../pointage/pointage.service';
import { BaremeService } from './bareme.module';
import { engineProfile } from './employees.module';
import { rendementTotals } from './rendement-totals';


function variablesOf(v: Prisma.PayVariableGetPayload<object>): PayVariables {
  return {
    daysWorked: decOr0(v.daysWorked, 2),
    hoursWorked: decOr0(v.hoursWorked, 2),
    absenceDays: decOr0(v.absenceDays, 2),
    overtimeNormal: decOr0(v.overtimeNormal, 2),
    overtimeSpecial: decOr0(v.overtimeSpecial, 2),
    advance: decOr0(v.advance),
    items: (v.items as PayItem[]) ?? [],
  };
}

function sameAttendance(row: Prisma.PayVariableGetPayload<object>, v: PayVariables): boolean {
  return (
    Number(row.daysWorked) === Number(v.daysWorked) &&
    Number(row.hoursWorked) === Number(v.hoursWorked) &&
    Number(row.absenceDays) === Number(v.absenceDays) &&
    Number(row.overtimeNormal) === Number(v.overtimeNormal) &&
    Number(row.overtimeSpecial) === Number(v.overtimeSpecial)
  );
}

/** Centre de coût d'un salarié : son équipe, sinon son premier site. */
function costCenter(e: { teamCode: string | null; siteCodes: string[] }): string {
  return e.teamCode ?? e.siteCodes[0] ?? 'SANS_AFFECTATION';
}

@Injectable()
export class PeriodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly baremes: BaremeService,
    private readonly pointage: PointageService,
  ) {}

  async list() {
    const rows = await this.prisma.payPeriod.findMany({ orderBy: { month: 'desc' }, include: { bareme: { select: { label: true } } } });
    return rows.map((p) => this.summary(p));
  }

  private summary(p: Prisma.PayPeriodGetPayload<{ include: { bareme: { select: { label: true } } } }>) {
    return {
      id: p.id,
      month: p.month,
      status: p.status,
      bareme: p.bareme.label,
      headcount: p.headcount,
      gross: decOr0(p.gross),
      net: decOr0(p.net),
      employerCost: decOr0(p.employerCost),
      calculatedAt: p.calculatedAt,
      preparedById: p.preparedById,
      preparedAt: p.preparedAt,
      approvedById: p.approvedById,
      approvedAt: p.approvedAt,
      comptaStatus: p.comptaStatus,
      comptaNumber: p.comptaNumber,
      comptaReason: p.comptaReason,
    };
  }

  /** Salariés payables sur le mois : embauchés avant la fin du mois, pas sortis avant son début. */
  private eligibleWhere(month: string): Prisma.PayEmployeeWhereInput {
    return {
      hiredOn: { lte: monthEnd(month) },
      OR: [{ leftOn: null }, { leftOn: { gte: monthStart(month) } }],
      NOT: { status: 'LEFT', leftOn: null },
    };
  }

  async create(u: AuthUser, month: string) {
    const bareme = await this.baremes.forMonth(month);
    const period = await this.prisma.tx(async (tx) => {
      const p = await tx.payPeriod.create({ data: { month, baremeId: bareme.id } });
      await this.syncEmployees(tx, p.id, month);
      return p;
    });
    await this.audit.log(u, { action: 'period.created', entityType: 'PayPeriod', entityId: period.id, data: { month } });
    return this.get(period.id);
  }

  /**
   * Ajoute les salariés payables qui n'ont pas encore de ligne (sauf `addMissing` faux), puis reprend
   * automatiquement la présence du mois :
   *  1. la pointeuse ZKTeco pour les salariés qu'elle suit (jours, heures, absences, heures sup 125 % et 150 %) ;
   *  2. sinon le pointage EasyAgri (jours et heures des journées validées).
   * Une ligne corrigée à la main par le gestionnaire (source MANUEL) n'est jamais écrasée.
   */
  private async syncEmployees(tx: Tx, periodId: string, month: string, addMissing = true) {
    const employees = await tx.payEmployee.findMany({ where: { ...this.eligibleWhere(month), profile: { isNot: null } }, select: { id: true } });
    const work = await tx.workDay.groupBy({
      by: ['employeeId'],
      where: { workDate: { gte: monthStart(month), lte: monthEnd(month) } },
      _count: { _all: true },
      _sum: { hours: true },
    });
    const byEmp = new Map(work.map((w) => [w.employeeId, w]));
    const clock = await this.pointage.monthFigures(month, tx, employees.map((e) => e.id));
    const existing = await tx.payVariable.findMany({ where: { periodId } });
    const have = new Map(existing.map((v) => [v.employeeId, v]));
    let added = 0;
    let imported = 0;
    let fromClock = 0;
    for (const e of employees) {
      const f = clock.get(e.id);
      const w = byEmp.get(e.id);
      const auto: Prisma.PayVariableUncheckedUpdateInput | null = f
        ? { daysWorked: f.daysWorked, hoursWorked: f.hoursWorked, absenceDays: f.absenceDays, overtimeNormal: f.overtimeNormal, overtimeSpecial: f.overtimeSpecial, source: 'POINTEUSE' }
        : w
          ? { daysWorked: w._count._all, hoursWorked: w._sum.hours ?? 0, source: 'EASYAGRI' }
          : null;
      const row = have.get(e.id);
      if (!row) {
        if (!addMissing) continue;
        await tx.payVariable.create({ data: { periodId, employeeId: e.id, ...(auto as object) } });
        added++;
        if (auto) imported++;
        if (f) fromClock++;
        continue;
      }
      if (!auto) continue;
      const attendanceEmpty = [row.daysWorked, row.hoursWorked, row.absenceDays, row.overtimeNormal, row.overtimeSpecial].every((d) => d.isZero());
      if (row.source === 'MANUEL' && !attendanceEmpty) continue;
      // EasyAgri ne remplace jamais une ligne déjà reprise de la pointeuse.
      if (!f && row.source === 'POINTEUSE') continue;
      const same =
        row.source === auto.source &&
        Number(row.daysWorked) === Number(auto.daysWorked) &&
        Number(row.hoursWorked) === Number(auto.hoursWorked) &&
        (!f ||
          (Number(row.absenceDays) === Number(f.absenceDays) &&
            Number(row.overtimeNormal) === Number(f.overtimeNormal) &&
            Number(row.overtimeSpecial) === Number(f.overtimeSpecial)));
      if (same) continue;
      await tx.payVariable.update({ where: { id: row.id }, data: auto });
      imported++;
      if (f) fromClock++;
    }
    return { added, imported, fromClock };
  }

  private async load(id: string, tx: Tx | PrismaService = this.prisma) {
    const p = await tx.payPeriod.findUnique({ where: { id }, include: { bareme: true } });
    if (!p) throw AppError.notFound();
    return p;
  }

  async get(id: string) {
    const p = await this.load(id);
    const rendement = await rendementTotals(this.prisma, p.month);
    const vars = await this.prisma.payVariable.findMany({
      where: { periodId: id },
      include: { employee: { include: { profile: true } } },
      orderBy: { employee: { displayName: 'asc' } },
    });
    const slips = await this.prisma.payslip.findMany({ where: { periodId: id } });
    const slipBy = new Map(slips.map((s) => [s.employeeId, s]));
    const missing = await this.prisma.payEmployee.findMany({
      where: { ...this.eligibleWhere(p.month), profile: { is: null } },
      select: { id: true, matricule: true, displayName: true },
      orderBy: { displayName: 'asc' },
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: [p.preparedById, p.approvedById].filter((x): x is string => !!x) } },
      select: { id: true, fullName: true },
    });
    const name = (uid: string | null) => users.find((x) => x.id === uid)?.fullName ?? null;
    return {
      ...this.summary({ ...p, bareme: { label: p.bareme.label } }),
      revision: p.updatedAt.toISOString(),
      preparedBy: name(p.preparedById),
      approvedBy: name(p.approvedById),
      baremeEffectiveFrom: toDay(p.bareme.effectiveFrom),
      rows: vars.map((v) => {
        const s = slipBy.get(v.employeeId);
        const r = s?.result as PayResult | undefined;
        return {
          employeeId: v.employeeId,
          matricule: v.employee.matricule,
          displayName: v.employee.displayName,
          teamCode: v.employee.teamCode,
          siteCodes: v.employee.siteCodes,
          payMode: v.employee.profile?.payMode ?? null,
          cnssRegime: v.employee.profile?.cnssRegime ?? null,
          revision: v.updatedAt.toISOString(),
          source: v.source,
          variables: variablesOf(v),
          rendement: rendement.get(v.employeeId) ?? null,
          payslip: s
            ? { gross: decOr0(s.gross), net: decOr0(s.net), employerCost: decOr0(s.employerCost), irpp: decOr0(s.irpp), warnings: r?.warnings ?? [] }
            : null,
        };
      }),
      missingProfiles: missing,
      rendementSheets: rendement.sheets,
    };
  }

  private editable(status: string) {
    if (status === 'PREPARED' || status === 'APPROVED') throw AppError.invalidState({ status });
  }

  /** Toute modification après calcul remet la période en saisie : les bulletins sont à recalculer. */
  private async backToDraft(tx: Tx, periodId: string) {
    await tx.payslip.deleteMany({ where: { periodId } });
    await tx.payPeriod.update({
      where: { id: periodId },
      data: { status: 'DRAFT', calculatedAt: null, headcount: 0, gross: 0, net: 0, employerCost: 0 },
    });
  }

  async importWork(u: AuthUser, id: string) {
    const p = await this.load(id);
    this.editable(p.status);
    const r = await this.prisma.tx(async (tx) => {
      const res = await this.syncEmployees(tx, id, p.month);
      if (p.status === 'CALCULATED' && (res.added || res.imported)) await this.backToDraft(tx, id);
      return res;
    });
    await this.audit.log(u, { action: 'period.work_imported', entityType: 'PayPeriod', entityId: id, data: r });
    return r;
  }

  // Une transaction par lot, une seule relecture de la paie, même traçabilité par salarié.
  async saveBatch(u: AuthUser, id: string, batch: {
    revision: string;
    rows: { employeeId: string; revision: string; variables: PayVariables }[];
  }) {
    await this.prisma.tx(async (tx) => {
      const p = await this.load(id, tx);
      this.editable(p.status);
      const locked = await tx.payPeriod.updateMany({
        where: { id, status: p.status, updatedAt: new Date(batch.revision) },
        data: { updatedAt: new Date(Math.max(Date.now(), p.updatedAt.getTime() + 1)) },
      });
      if (!locked.count) throw AppError.conflict('STALE_VERSION');
      const rows = await tx.payVariable.findMany({
        where: { periodId: id, employeeId: { in: batch.rows.map((r) => r.employeeId) } },
      });
      const byId = new Map(rows.map((r) => [r.employeeId, r]));
      for (const { employeeId, revision, variables } of batch.rows) {
        const row = byId.get(employeeId);
        if (!row || row.updatedAt.toISOString() !== revision) throw AppError.conflict('STALE_VERSION', { employeeId });
        const written = await tx.payVariable.updateMany({
          where: { id: row.id, periodId: id, updatedAt: row.updatedAt },
          data: {
            ...variables,
            items: variables.items as unknown as Prisma.InputJsonValue,
            source: sameAttendance(row, variables) ? row.source : 'MANUEL',
            updatedById: u.userId,
          },
        });
        if (!written.count) throw AppError.conflict('STALE_VERSION', { employeeId });
      }
      if (p.status === 'CALCULATED') await this.backToDraft(tx, id);
      await tx.auditLog.createMany({
        data: batch.rows.map(({ employeeId }) => ({
          userId: u.userId, ip: u.ip, action: 'period.variables_updated', entityType: 'PayPeriod', entityId: id,
          data: { employeeId },
        })),
      });
    });
    return this.get(id);
  }

  async setVariables(u: AuthUser, id: string, employeeId: string, input: PayVariables) {
    const p = await this.load(id);
    this.editable(p.status);
    await this.prisma.tx(async (tx) => {
      const row = await tx.payVariable.findUnique({ where: { periodId_employeeId: { periodId: id, employeeId } } });
      if (!row) throw AppError.notFound();
      await tx.payVariable.update({
        where: { id: row.id },
        data: {
          daysWorked: input.daysWorked,
          hoursWorked: input.hoursWorked,
          absenceDays: input.absenceDays,
          overtimeNormal: input.overtimeNormal,
          overtimeSpecial: input.overtimeSpecial,
          advance: input.advance,
          items: input.items as unknown as Prisma.InputJsonValue,
          // Avance ou prime ajoutée sans toucher à la présence : la ligne reste suivie par la pointeuse / EasyAgri.
          source: sameAttendance(row, input) ? row.source : 'MANUEL',
          updatedById: u.userId,
        },
      });
      if (p.status === 'CALCULATED') await this.backToDraft(tx, id);
    });
    await this.audit.log(u, { action: 'period.variables_updated', entityType: 'PayPeriod', entityId: id, data: { employeeId } });
    return this.get(id);
  }

  async calculate(u: AuthUser, id: string) {
    const p = await this.load(id);
    this.editable(p.status);
    // Présence du jour : derniers pointages de la pointeuse (et d'EasyAgri) repris avant chaque calcul.
    const synced = await this.prisma.tx((tx) => this.syncEmployees(tx, id, p.month, false));
    if (synced.imported) await this.audit.log(u, { action: 'period.work_imported', entityType: 'PayPeriod', entityId: id, data: { ...synced, auto: true } });
    const bareme = p.bareme.params as Bareme;
    const vars = await this.prisma.payVariable.findMany({
      where: { periodId: id },
      include: { employee: { include: { profile: true, rh: { include: { identity: true, contracts: true } } } } },
    });
    const [grades, settings, rendement] = await Promise.all([
      this.prisma.payGrade.findMany(),
      this.prisma.paySettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} }),
      rendementTotals(this.prisma, p.month),
    ]);
    if (!vars.length) throw AppError.unprocessable('PERIOD_EMPTY');
    const errors: { employeeId: string; displayName: string; message: string }[] = [];
    const results: { v: (typeof vars)[number]; r: PayResult; profile: PayProfile; variables: PayVariables; gradeUsed: boolean }[] = [];
    for (const v of vars) {
      if (!v.employee.profile) {
        errors.push({ employeeId: v.employeeId, displayName: v.employee.displayName, message: 'fiche paie absente' });
        continue;
      }
      try {
        const { gradeUsed, ...profile } = engineProfile(v.employee.profile, grades);
        const variables = variablesOf(v);
        // Primes de rendement envoyées par le chef de production : versées après le net (*001).
        const bonus = rendement.get(v.employeeId);
        if (bonus && toMillimes(bonus) > 0) variables.items = [...variables.items, { label: settings.rendementLabel, amount: bonus, cnss: false, taxable: false }];
        results.push({ v, r: computePayslip(profile, variables, bareme), profile, variables, gradeUsed });
      } catch (e) {
        errors.push({ employeeId: v.employeeId, displayName: v.employee.displayName, message: e instanceof Error ? e.message : String(e) });
      }
    }
    if (errors.length) throw AppError.unprocessable('CALCULATION_ERRORS', errors);

    const total = (k: 'gross' | 'net' | 'employerCost') => fromMillimes(results.reduce((a, x) => a + toMillimes(x.r[k]), 0));
    await this.prisma.tx(async (tx) => {
      // Une saisie groupée concurrente invalide le calcul construit sur les anciennes variables.
      const locked = await tx.payPeriod.updateMany({
        where: { id, status: p.status, updatedAt: p.updatedAt }, data: { updatedAt: new Date() },
      });
      if (!locked.count) throw AppError.conflict('STALE_VERSION');
      await tx.payslip.deleteMany({ where: { periodId: id } });
      await tx.payslip.createMany({
        data: results.map(({ v, r, profile, variables, gradeUsed }) => ({
          periodId: id,
          employeeId: v.employeeId,
          regime: r.regime,
          siteCode: v.employee.siteCodes[0] ?? null,
          teamCode: v.employee.teamCode,
          gross: r.gross,
          cnssBase: r.cnssBase,
          cnssEmployee: r.cnssEmployee,
          irpp: r.irpp,
          css: r.css,
          net: r.net,
          cnssEmployer: r.cnssEmployer,
          employerCost: r.employerCost,
          hours: r.hours,
          result: r as unknown as Prisma.InputJsonValue,
          snapshot: {
            profile,
            variables,
            employee: payslipHeader(v.employee, gradeUsed),
          } as unknown as Prisma.InputJsonValue,
        })),
      });
      await tx.payPeriod.update({
        where: { id },
        data: { status: 'CALCULATED', calculatedAt: new Date(), headcount: results.length, gross: total('gross'), net: total('net'), employerCost: total('employerCost') },
      });
    });
    await this.audit.log(u, { action: 'period.calculated', entityType: 'PayPeriod', entityId: id, data: { headcount: results.length } });
    return this.get(id);
  }

  /** 1re validation : le gestionnaire certifie les variables et les bulletins. */
  async prepare(u: AuthUser, id: string) {
    const p = await this.load(id);
    if (p.status !== 'CALCULATED') throw AppError.invalidState({ status: p.status, expected: 'CALCULATED' });
    const prepared = await this.prisma.payPeriod.updateMany({
      where: { id, status: 'CALCULATED', updatedAt: p.updatedAt },
      data: { status: 'PREPARED', preparedById: u.userId, preparedAt: new Date() },
    });
    if (!prepared.count) throw AppError.conflict('STALE_VERSION');
    await this.audit.log(u, { action: 'period.prepared', entityType: 'PayPeriod', entityId: id });
    return this.get(id);
  }

  async reopen(u: AuthUser, id: string, reason: string) {
    const p = await this.load(id);
    if (p.status === 'APPROVED') throw AppError.invalidState({ status: p.status });
    await this.prisma.tx(async (tx) => {
      await this.backToDraft(tx, id);
      await tx.payPeriod.update({ where: { id }, data: { preparedById: null, preparedAt: null } });
    });
    await this.audit.log(u, { action: 'period.reopened', entityType: 'PayPeriod', entityId: id, data: { reason } });
    return this.get(id);
  }

  /**
   * 2e validation par une autre personne. La période est figée (contrainte en base) et
   * `paie.period.approved` part vers EasyCompta, EasyAgri et EasyBI dans la même transaction :
   * totaux et ventilation par centre de coût uniquement, aucun montant individuel.
   */
  async approve(u: AuthUser, id: string) {
    const p = await this.load(id);
    if (p.status !== 'PREPARED') throw AppError.invalidState({ status: p.status, expected: 'PREPARED' });
    if (p.preparedById === u.userId) throw AppError.forbidden('SAME_PERSON');
    const slips = await this.prisma.payslip.findMany({ where: { periodId: id }, include: { employee: { select: { teamCode: true, siteCodes: true } } } });
    const work = await this.prisma.workDay.findMany({
      where: { workDate: { gte: monthStart(p.month), lte: monthEnd(p.month) }, employeeId: { in: slips.map((s) => s.employeeId) } },
      select: { employeeId: true, segments: true },
    });
    const payload = buildApprovedPayload(p, slips, work);
    await this.prisma.tx(async (tx) => {
      await tx.payPeriod.update({ where: { id }, data: { status: 'APPROVED', approvedById: u.userId, approvedAt: new Date() } });
      await enqueueSuiteEvent(tx, {
        topic: 'paie.period.approved',
        version: 1,
        subject: `period:${p.month}`,
        payload,
        actorId: u.userId,
        occurredAt: new Date(),
      });
    });
    await this.audit.log(u, { action: 'period.approved', entityType: 'PayPeriod', entityId: id });
    return this.get(id);
  }

  async payslip(u: AuthUser, id: string, employeeId: string) {
    const [one] = await this.payslipViews(u, id, employeeId);
    if (!one) throw AppError.notFound();
    return one;
  }

  /** Tous les bulletins de la période, triés par matricule, pour l'impression en lot. */
  async payslips(u: AuthUser, id: string) {
    return { slips: await this.payslipViews(u, id) };
  }

  private async payslipViews(u: AuthUser, id: string, employeeId?: string) {
    const p = await this.load(id);
    const slips = await this.prisma.payslip.findMany({
      where: { periodId: id, ...(employeeId ? { employeeId } : {}) },
      include: { employee: { select: { matricule: true, profile: { select: { rib: true, bank: true } } } } },
      orderBy: { employee: { matricule: 'asc' } },
    });
    if (!slips.length) return [];
    await this.audit.log(u, employeeId
      ? { action: 'payslip.viewed', entityType: 'Payslip', entityId: slips[0].id }
      : { action: 'payslip.printed', entityType: 'PayPeriod', entityId: id, data: { count: slips.length } });
    const settings = await this.prisma.paySettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
    const [y, m] = p.month.split('-').map(Number);
    const payDate = new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, settings.payDay)).toISOString().slice(0, 10);
    const company = {
      name: env().COMPANY_NAME,
      cnssNumber: settings.companyCnss ?? env().COMPANY_CNSS ?? null,
      taxId: env().COMPANY_TAX_ID ?? null,
      address: settings.companyAddress,
    };
    const period = { id: p.id, month: p.month, status: p.status, approvedAt: p.approvedAt, bareme: p.bareme.label, payDate };
    return slips.map((s) => ({
      employeeId: s.employeeId,
      company,
      period,
      snapshot: s.snapshot,
      result: s.result,
      payment: { bank: s.employee.profile?.bank ?? null, ribEnd: s.employee.profile?.rib ? s.employee.profile.rib.slice(-4) : null },
    }));
  }
}

type SlipForPayload = { employeeId: string; employerCost: Prisma.Decimal; hours: Prisma.Decimal; result: Prisma.JsonValue; employee: { teamCode: string | null; siteCodes: string[] } };

/** Totaux + ventilation du coût employeur par centre de coût et par cycle (heures EasyAgri). */
export function buildApprovedPayload(
  p: { id: string; month: string },
  slips: SlipForPayload[],
  work: { employeeId: string; segments: Prisma.JsonValue }[],
) {
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  const contrib = new Map<string, number>();
  let gross = 0;
  let net = 0;
  let cost = 0;
  const breakdown = new Map<string, { costCenter: string; cycleId: string | null; cost: number; hours: number }>();
  const hoursBy = new Map<string, Map<string | null, number>>();
  for (const w of work) {
    const segs = (w.segments as { cycleId: string | null; hours: string }[]) ?? [];
    const m = hoursBy.get(w.employeeId) ?? new Map<string | null, number>();
    for (const s of segs) m.set(s.cycleId ?? null, (m.get(s.cycleId ?? null) ?? 0) + Math.round(Number(s.hours) * 100));
    hoursBy.set(w.employeeId, m);
  }
  for (const s of slips) {
    const r = s.result as unknown as PayResult;
    gross += toMillimes(r.gross);
    net += toMillimes(r.net);
    const c = toMillimes(dec(s.employerCost)!);
    cost += c;
    add(contrib, 'CNSS_SALARIALE', toMillimes(r.cnssEmployee));
    add(contrib, 'IRPP', toMillimes(r.irpp));
    add(contrib, 'CSS', toMillimes(r.css));
    for (const l of r.employerLines) add(contrib, l.code === 'CNSS_P' ? 'CNSS_PATRONALE' : l.code, toMillimes(l.amount));

    const cc = costCenter(s.employee);
    const split = hoursBy.get(s.employeeId);
    const totalHours = split ? [...split.values()].reduce((a, b) => a + b, 0) : 0;
    const parts: [string | null, number, number][] = [];
    if (split && totalHours > 0) {
      // Coût réparti au prorata des heures par cycle ; le dernier cycle reçoit l'arrondi.
      let rest = c;
      const entries = [...split.entries()];
      entries.forEach(([cycle, h], i) => {
        const share = i === entries.length - 1 ? rest : Math.round((c * h) / totalHours);
        rest -= share;
        parts.push([cycle, share, h / 100]);
      });
    } else {
      parts.push([null, c, Number(s.hours)]);
    }
    for (const [cycle, share, h] of parts) {
      const key = `${cc}|${cycle ?? ''}`;
      const b = breakdown.get(key) ?? { costCenter: cc, cycleId: cycle, cost: 0, hours: 0 };
      b.cost += share;
      b.hours += h;
      breakdown.set(key, b);
    }
  }
  return {
    periodId: p.id,
    period: p.month,
    externalKey: `${env().COMPANY_ID}/PAIE/${p.month}`,
    headcount: slips.length,
    gross: fromMillimes(gross),
    net: fromMillimes(net),
    employerCost: fromMillimes(cost),
    contributions: [...contrib.entries()].filter(([, v]) => v > 0).map(([code, v]) => ({ code, amount: fromMillimes(v) })),
    costBreakdown: [...breakdown.values()]
      .sort((a, b) => a.costCenter.localeCompare(b.costCenter))
      .map((b) => ({ costCenter: b.costCenter, cycleId: b.cycleId, employerCost: fromMillimes(b.cost), hours: b.hours.toFixed(2) })),
  };
}

type HeaderSource = Prisma.PayEmployeeGetPayload<{ include: { profile: true; rh: { include: { identity: true; contracts: true } } } }>;

/** En-tête du bulletin (cadre salarié), figé avec le bulletin. */
export function payslipHeader(e: HeaderSource, gradeUsed: boolean) {
  const pr = e.profile;
  const contract = [...e.rh.contracts].sort((a, b) => b.startOn.getTime() - a.startOn.getTime())[0] ?? null;
  return {
    matricule: e.matricule,
    displayName: e.displayName,
    contractType: e.contractType,
    siteCodes: e.siteCodes,
    teamCode: e.teamCode,
    hiredOn: toDay(e.hiredOn),
    maritalStatus: pr?.maritalStatus ?? null,
    cnssNumber: pr?.cnssNumber ?? e.rh.identity?.cnssNumber ?? null,
    cin: e.rh.identity?.cin ?? null,
    address: e.rh.identity?.address ?? null,
    fonction: pr?.fonction ?? null,
    poste: contract?.position ?? null,
    department: pr?.department ?? null,
    service: pr?.service ?? e.teamCode ?? null,
    category: pr?.category ?? null,
    echelon: pr?.echelon ?? null,
    children: pr?.children ?? 0,
    paymentMode: pr?.paymentMode ?? null,
    bank: pr?.bank ?? null,
    gradeUsed,
  };
}
