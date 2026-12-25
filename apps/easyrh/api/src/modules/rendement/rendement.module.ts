import { Controller, Delete, Get, Injectable, Module, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import {
  activityInputSchema,
  activityParamsSchema,
  computeRendementLine,
  createSheetSchema,
  DEFAULT_ACTIVITIES,
  fromMillimes,
  lineDataSchema,
  monthSchema,
  returnSheetSchema,
  sheetDataSchema,
  sheetLinesSchema,
  toMillimes,
  updateSheetSchema,
  type ActivityInput,
  type LineData,
  type RendementKind,
  type SheetData,
} from '@easy/rh-shared';
import { z } from 'zod';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { AppError } from '../../common/errors';
import { decOr0 } from '../../common/money';
import { ZBody } from '../../common/zod';
import { Prisma, PrismaService, Tx } from '../../prisma';
import { monthlyBaseOf } from '../paie/employees.module';

type ActivityRow = Prisma.RendementActivityGetPayload<object>;

function activityView(a: ActivityRow) {
  return { id: a.id, code: a.code, label: a.label, kind: a.kind as RendementKind, params: activityParamsSchema.parse(a.params), isActive: a.isActive };
}

/**
 * Une fiche envoyée (ou rouverte) après le calcul de la paie du mois invalide les bulletins : la période
 * repasse en saisie. Si la période est déjà préparée ou approuvée, la fiche ne peut plus bouger.
 */
async function touchPeriod(tx: Tx, month: string) {
  const p = await tx.payPeriod.findUnique({ where: { month } });
  if (!p) return;
  if (p.status === 'PREPARED' || p.status === 'APPROVED') throw AppError.conflict('PERIOD_LOCKED', { status: p.status });
  if (p.status === 'CALCULATED') {
    await tx.payslip.deleteMany({ where: { periodId: p.id } });
    await tx.payPeriod.update({ where: { id: p.id }, data: { status: 'DRAFT', calculatedAt: null, headcount: 0, gross: 0, net: 0, employerCost: 0 } });
  }
}

@Injectable()
export class RendementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Activités de départ (fichiers de novembre) : celles dont le code manque sont créées ; celles qui existent
   * déjà (même modifiées dans Paramètres) ne sont jamais touchées.
   */
  private async ensureDefaults() {
    const have = new Set((await this.prisma.rendementActivity.findMany({ select: { code: true } })).map((a) => a.code));
    if (DEFAULT_ACTIVITIES.every((a) => have.has(a.code))) return;
    await this.prisma.rendementActivity.createMany({
      data: DEFAULT_ACTIVITIES.filter((a) => !have.has(a.code)).map((a) => ({ code: a.code, label: a.label, kind: a.kind, params: a.params as unknown as Prisma.InputJsonValue, isActive: a.isActive })),
      skipDuplicates: true,
    });
  }

  async activities() {
    await this.ensureDefaults();
    const rows = await this.prisma.rendementActivity.findMany({ orderBy: [{ kind: 'asc' }, { label: 'asc' }] });
    return rows.map(activityView);
  }

  async saveActivity(u: AuthUser, id: string | null, input: ActivityInput) {
    const data = { code: input.code, label: input.label, kind: input.kind, params: input.params as unknown as Prisma.InputJsonValue, isActive: input.isActive };
    let row: ActivityRow;
    if (id) {
      const cur = await this.prisma.rendementActivity.findUnique({ where: { id }, include: { _count: { select: { sheets: true } } } });
      if (!cur) throw AppError.notFound();
      if (cur.kind !== input.kind && cur._count.sheets > 0) throw AppError.conflict('ACTIVITY_KIND_LOCKED');
      row = await this.prisma.rendementActivity.update({ where: { id }, data });
    } else {
      row = await this.prisma.rendementActivity.create({ data });
    }
    await this.audit.log(u, { action: id ? 'rendement.activity_updated' : 'rendement.activity_created', entityType: 'RendementActivity', entityId: row.id, data: { code: row.code } });
    return activityView(row);
  }

  /** Ouvriers proposés au chef : actifs, sans aucune donnée de salaire. */
  async employees() {
    const rows = await this.prisma.payEmployee.findMany({
      where: { status: { not: 'LEFT' } },
      select: { id: true, matricule: true, displayName: true, teamCode: true, siteCodes: true },
      orderBy: { displayName: 'asc' },
    });
    return rows;
  }

  async sheets(month: string) {
    const rows = await this.prisma.rendementSheet.findMany({
      where: { month },
      include: { activity: true, _count: { select: { lines: true } } },
      orderBy: { activity: { label: 'asc' } },
    });
    const errors = await this.prisma.rendementLine.groupBy({ by: ['sheetId'], where: { sheet: { month }, error: { not: null } }, _count: { _all: true } });
    const period = await this.prisma.payPeriod.findUnique({ where: { month }, select: { status: true } });
    return {
      month,
      periodStatus: period?.status ?? null,
      sheets: rows.map((s) => ({
        id: s.id,
        activity: activityView(s.activity),
        status: s.status,
        lines: s._count.lines,
        errors: errors.find((e) => e.sheetId === s.id)?._count._all ?? 0,
        total: decOr0(s.total),
        submittedAt: s.submittedAt,
        returnReason: s.returnReason,
      })),
    };
  }

  private async loadSheet(id: string, tx: Tx | PrismaService = this.prisma) {
    const s = await tx.rendementSheet.findUnique({ where: { id }, include: { activity: true } });
    if (!s) throw AppError.notFound();
    return s;
  }

  async sheet(id: string) {
    const s = await this.loadSheet(id);
    const lines = await this.prisma.rendementLine.findMany({
      where: { sheetId: id },
      include: { employee: { select: { matricule: true, displayName: true, teamCode: true } } },
      orderBy: { employee: { displayName: 'asc' } },
    });
    const users = await this.prisma.user.findMany({ where: { id: { in: [s.createdById, s.submittedById].filter((x): x is string => !!x) } }, select: { id: true, fullName: true } });
    const name = (uid: string | null) => users.find((x) => x.id === uid)?.fullName ?? null;
    return {
      id: s.id,
      month: s.month,
      status: s.status,
      activity: activityView(s.activity),
      data: sheetDataSchema.parse(s.data),
      total: decOr0(s.total),
      createdBy: name(s.createdById),
      submittedBy: name(s.submittedById),
      submittedAt: s.submittedAt,
      returnReason: s.returnReason,
      lines: lines.map((l) => ({
        employeeId: l.employeeId,
        matricule: l.employee.matricule,
        displayName: l.employee.displayName,
        teamCode: l.employee.teamCode,
        data: lineDataSchema.parse(l.data),
        amount: decOr0(l.amount),
        detail: l.detail,
        error: l.error,
      })),
    };
  }

  async create(u: AuthUser, input: z.infer<typeof createSheetSchema>) {
    const a = await this.prisma.rendementActivity.findUnique({ where: { id: input.activityId } });
    if (!a || !a.isActive) throw AppError.notFound();
    const period = await this.prisma.payPeriod.findUnique({ where: { month: input.month }, select: { status: true } });
    if (period && (period.status === 'PREPARED' || period.status === 'APPROVED')) throw AppError.conflict('PERIOD_LOCKED', { status: period.status });
    const exists = await this.prisma.rendementSheet.findUnique({ where: { month_activityId: { month: input.month, activityId: input.activityId } } });
    if (exists) throw AppError.conflict('SHEET_EXISTS', { id: exists.id });
    const s = await this.prisma.rendementSheet.create({
      data: { month: input.month, activityId: input.activityId, data: input.data as unknown as Prisma.InputJsonValue, createdById: u.userId },
    });
    await this.audit.log(u, { action: 'rendement.sheet_created', entityType: 'RendementSheet', entityId: s.id, data: { month: s.month, activity: a.code } });
    return this.sheet(s.id);
  }

  private editable(s: { status: string }) {
    if (s.status !== 'DRAFT') throw AppError.conflict('SHEET_SUBMITTED', { status: s.status });
  }

  /** Recalcule toutes les lignes d'une fiche (montants côté serveur uniquement). */
  private async recompute(tx: Tx, sheetId: string) {
    const s = await this.loadSheet(sheetId, tx);
    const params = activityParamsSchema.parse(s.activity.params);
    const sheetData = sheetDataSchema.parse(s.data);
    const lines = await tx.rendementLine.findMany({ where: { sheetId }, include: { employee: { include: { profile: true } } } });
    const needsSalary = s.activity.kind === 'CRITERES' || (s.activity.kind === 'NOTE_JOURS' && params.dailyBase === 'SALAIRE');
    const grades = needsSalary ? await tx.payGrade.findMany() : [];
    let total = 0;
    for (const l of lines) {
      let amount = '0.000';
      let detail: unknown = [];
      let error: string | null = null;
      try {
        const salary = needsSalary ? monthlyBaseOf(l.employee.profile, grades) : null;
        const r = computeRendementLine(s.activity.kind as RendementKind, params, sheetData, lineDataSchema.parse(l.data), salary);
        amount = r.amount;
        detail = r.detail;
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      total += toMillimes(amount);
      await tx.rendementLine.update({ where: { id: l.id }, data: { amount, detail: detail as Prisma.InputJsonValue, error } });
    }
    await tx.rendementSheet.update({ where: { id: sheetId }, data: { total: fromMillimes(total) } });
  }

  async update(u: AuthUser, id: string, data: SheetData) {
    const s = await this.loadSheet(id);
    this.editable(s);
    await this.prisma.tx(async (tx) => {
      await tx.rendementSheet.update({ where: { id }, data: { data: data as unknown as Prisma.InputJsonValue } });
      await this.recompute(tx, id);
    });
    await this.audit.log(u, { action: 'rendement.sheet_updated', entityType: 'RendementSheet', entityId: id });
    return this.sheet(id);
  }

  /** Enregistre la grille complète : les ouvriers absents de la liste sont retirés de la fiche. */
  async saveLines(u: AuthUser, id: string, lines: { employeeId: string; data: LineData }[]) {
    const s = await this.loadSheet(id);
    this.editable(s);
    const ids = [...new Set(lines.map((l) => l.employeeId))];
    if (ids.length !== lines.length) throw AppError.unprocessable('DUPLICATE_EMPLOYEE');
    const known = await this.prisma.payEmployee.count({ where: { id: { in: ids } } });
    if (known !== ids.length) throw AppError.unprocessable('EMPLOYEE_UNKNOWN');
    await this.prisma.tx(async (tx) => {
      await tx.rendementLine.deleteMany({ where: { sheetId: id, employeeId: { notIn: ids } } });
      for (const l of lines) {
        const data = l.data as unknown as Prisma.InputJsonValue;
        await tx.rendementLine.upsert({
          where: { sheetId_employeeId: { sheetId: id, employeeId: l.employeeId } },
          create: { sheetId: id, employeeId: l.employeeId, data },
          update: { data },
        });
      }
      await this.recompute(tx, id);
    });
    await this.audit.log(u, { action: 'rendement.lines_saved', entityType: 'RendementSheet', entityId: id, data: { lines: lines.length } });
    return this.sheet(id);
  }

  /** Le chef envoie sa fiche à la paie : elle ne bouge plus (sauf renvoi par la paie). */
  async submit(u: AuthUser, id: string) {
    const s = await this.loadSheet(id);
    this.editable(s);
    const lines = await this.prisma.rendementLine.findMany({ where: { sheetId: id }, select: { error: true, employeeId: true } });
    if (!lines.length) throw AppError.unprocessable('SHEET_EMPTY');
    const bad = lines.filter((l) => l.error);
    if (bad.length) throw AppError.unprocessable('SHEET_HAS_ERRORS', { count: bad.length });
    await this.prisma.tx(async (tx) => {
      await touchPeriod(tx, s.month);
      await tx.rendementSheet.update({ where: { id }, data: { status: 'SUBMITTED', submittedById: u.userId, submittedAt: new Date(), returnReason: null } });
    });
    await this.audit.log(u, { action: 'rendement.sheet_submitted', entityType: 'RendementSheet', entityId: id, data: { month: s.month, lines: lines.length } });
    return this.sheet(id);
  }

  /** La paie renvoie une fiche au chef de production pour correction (motif obligatoire). */
  async returnToChef(u: AuthUser, id: string, reason: string) {
    const s = await this.loadSheet(id);
    if (s.status !== 'SUBMITTED') throw AppError.invalidState({ status: s.status });
    await this.prisma.tx(async (tx) => {
      await touchPeriod(tx, s.month);
      await tx.rendementSheet.update({ where: { id }, data: { status: 'DRAFT', submittedById: null, submittedAt: null, returnReason: reason } });
    });
    await this.audit.log(u, { action: 'rendement.sheet_returned', entityType: 'RendementSheet', entityId: id, data: { reason } });
    return this.sheet(id);
  }

  async remove(u: AuthUser, id: string) {
    const s = await this.loadSheet(id);
    this.editable(s);
    await this.prisma.rendementSheet.delete({ where: { id } });
    await this.audit.log(u, { action: 'rendement.sheet_deleted', entityType: 'RendementSheet', entityId: id, data: { month: s.month } });
    return { deleted: true };
  }
}

@Controller('rendement')
export class RendementController {
  constructor(private readonly svc: RendementService) {}

  @Get('activities')
  @RequirePermission('rendement.read')
  activities() {
    return this.svc.activities();
  }

  @Post('activities')
  @RequirePermission('rendement.settings')
  createActivity(@CurrentUser() u: AuthUser, @ZBody(activityInputSchema) body: ActivityInput) {
    return this.svc.saveActivity(u, null, body);
  }

  @Put('activities/:id')
  @RequirePermission('rendement.settings')
  updateActivity(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(activityInputSchema) body: ActivityInput) {
    return this.svc.saveActivity(u, id, body);
  }

  @Get('employees')
  @RequirePermission('rendement.read')
  employees() {
    return this.svc.employees();
  }

  @Get('sheets')
  @RequirePermission('rendement.read')
  sheets(@Query('month') month: string) {
    return this.svc.sheets(monthSchema.parse(month));
  }

  @Post('sheets')
  @RequirePermission('rendement.write')
  create(@CurrentUser() u: AuthUser, @ZBody(createSheetSchema) body: z.infer<typeof createSheetSchema>) {
    return this.svc.create(u, body);
  }

  @Get('sheets/:id')
  @RequirePermission('rendement.read')
  sheet(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.sheet(id);
  }

  @Put('sheets/:id')
  @RequirePermission('rendement.write')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(updateSheetSchema) body: z.infer<typeof updateSheetSchema>) {
    return this.svc.update(u, id, body.data);
  }

  @Put('sheets/:id/lines')
  @RequirePermission('rendement.write')
  saveLines(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(sheetLinesSchema) body: z.infer<typeof sheetLinesSchema>) {
    return this.svc.saveLines(u, id, body.lines);
  }

  @Post('sheets/:id/submit')
  @RequirePermission('rendement.write')
  submit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.submit(u, id);
  }

  @Post('sheets/:id/return')
  @RequirePermission('rendement.review')
  returnToChef(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(returnSheetSchema) body: z.infer<typeof returnSheetSchema>) {
    return this.svc.returnToChef(u, id, body.reason);
  }

  @Delete('sheets/:id')
  @RequirePermission('rendement.write')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(u, id);
  }
}

@Module({ controllers: [RendementController], providers: [RendementService] })
export class RendementModule {}
