import { Controller, Delete, Get, Injectable, Module, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import {
  ACTIVITIES,
  MAX_HOURS_PER_DAY,
  cancelSchema,
  createSheetSchema,
  saveSegmentsSchema,
  sheetListQuery,
  type Activity,
  type SegmentInput,
} from '@easy/agri-shared';
import { z } from 'zod';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { addDays, toDate, toDay, todayTunis } from '../../common/dates';
import { AppError } from '../../common/errors';
import { ZBody, ZQuery } from '../../common/zod';
import { PrismaService, Tx } from '../../prisma';
import { activeCycleAt, harvestBlock, hasQualification, reentryBlock, workerAvailable } from '../farm/rules';
import { attributeKg, publishWorkDays } from './publish';

export interface SegmentIssue {
  index: number;
  code: string;
  worker?: string;
  details?: Record<string, unknown>;
}

/**
 * Règles du pointage, vérifiées à l'enregistrement et de nouveau à la validation (un traitement
 * peut avoir été saisi entre-temps). Renvoie aussi le cycle de chaque segment.
 */
async function checkSegments(tx: Tx, sheetId: string, day: string, segments: SegmentInput[]) {
  const issues: SegmentIssue[] = [];
  const cycles: (string | null)[] = [];
  const workers = new Map((await tx.worker.findMany({ where: { id: { in: segments.map((s) => s.workerId) } } })).map((w) => [w.id, w]));
  const greenhouses = new Map(
    (await tx.greenhouse.findMany({ where: { id: { in: segments.map((s) => s.greenhouseId).filter((x): x is string => !!x) } } })).map((g) => [g.id, g]),
  );
  const ghCache = new Map<string, { cycle: Awaited<ReturnType<typeof activeCycleAt>>; dar: Awaited<ReturnType<typeof harvestBlock>>; reentry: Awaited<ReturnType<typeof reentryBlock>> }>();
  const ghState = async (id: string) => {
    if (!ghCache.has(id)) {
      ghCache.set(id, { cycle: await activeCycleAt(tx, id, day), dar: await harvestBlock(tx, id, day), reentry: await reentryBlock(tx, id, day) });
    }
    return ghCache.get(id)!;
  };

  for (const [index, s] of segments.entries()) {
    const w = workers.get(s.workerId);
    const def = ACTIVITIES[s.activity as Activity];
    cycles.push(null);
    if (!w) {
      issues.push({ index, code: 'WORKER_UNKNOWN' });
      continue;
    }
    const who = w.displayName;
    if (!workerAvailable(w, day)) issues.push({ index, code: 'WORKER_INACTIVE', worker: who });
    if (def.qualification && !hasQualification(w.qualifications, def.qualification, day)) {
      issues.push({ index, code: 'QUALIFICATION_MISSING', worker: who, details: { qualification: def.qualification } });
    }
    if (!s.greenhouseId) {
      if (def.greenhouse) issues.push({ index, code: 'GREENHOUSE_REQUIRED', worker: who, details: { activity: def.label } });
      continue;
    }
    const g = greenhouses.get(s.greenhouseId);
    if (!g) {
      issues.push({ index, code: 'GREENHOUSE_UNKNOWN', worker: who });
      continue;
    }
    if (!g.active) issues.push({ index, code: 'GREENHOUSE_INACTIVE', worker: who, details: { greenhouse: g.code } });
    if (w.siteCodes.length && !w.siteCodes.includes(g.siteCode)) {
      issues.push({ index, code: 'WORKER_SITE', worker: who, details: { site: g.siteCode, greenhouse: g.code } });
    }
    const st = await ghState(g.id);
    cycles[index] = st.cycle?.id ?? null;
    if (s.activity === 'RECOLTE') {
      if (!st.cycle) issues.push({ index, code: 'NO_ACTIVE_CYCLE', worker: who, details: { greenhouse: g.code } });
      if (st.dar) {
        issues.push({ index, code: 'HARVEST_BLOCKED_DAR', worker: who, details: { greenhouse: g.code, product: st.dar.product, until: toDay(st.dar.harvestAllowedFrom) } });
      }
    }
    if (s.activity !== 'TRAITEMENT' && st.reentry) {
      issues.push({ index, code: 'REENTRY_BLOCKED', worker: who, details: { greenhouse: g.code, product: st.reentry.product } });
    }
  }

  // Durée maximale par personne et par jour, toutes fiches confondues.
  const elsewhere = await tx.workSegment.groupBy({
    by: ['workerId'],
    where: { workerId: { in: [...workers.keys()] }, sheet: { workDate: toDate(day), id: { not: sheetId } } },
    _sum: { hours: true },
  });
  const total = new Map(elsewhere.map((e) => [e.workerId, Math.round(Number(e._sum.hours ?? 0) * 100)]));
  for (const s of segments) total.set(s.workerId, (total.get(s.workerId) ?? 0) + Math.round(Number(s.hours) * 100));
  for (const [workerId, h] of total) {
    if (h > MAX_HOURS_PER_DAY * 100 && workers.has(workerId)) {
      const index = segments.findIndex((s) => s.workerId === workerId);
      issues.push({ index, code: 'DAY_TOO_LONG', worker: workers.get(workerId)!.displayName, details: { hours: (h / 100).toFixed(2), max: MAX_HOURS_PER_DAY } });
    }
  }
  return { issues, cycles };
}

@Injectable()
export class WorkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(q: z.infer<typeof sheetListQuery>) {
    const to = q.to ?? todayTunis();
    const from = q.from ?? addDays(to, -30);
    const sheets = await this.prisma.workSheet.findMany({
      where: { workDate: { gte: toDate(from), lte: toDate(to) }, ...(q.status !== 'ALL' ? { status: q.status } : {}) },
      orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
      include: { segments: { select: { workerId: true, hours: true, netKgAttributed: true } } },
    });
    return sheets.map((s) => ({
      id: s.id,
      workDate: toDay(s.workDate),
      label: s.label,
      teamCode: s.teamCode,
      status: s.status,
      validatedAt: s.validatedAt,
      workers: new Set(s.segments.map((x) => x.workerId)).size,
      hours: s.segments.reduce((a, x) => a + Number(x.hours), 0).toFixed(2),
      netKg: s.segments.reduce((a, x) => a + Number(x.netKgAttributed), 0).toFixed(3),
    }));
  }

  async create(u: AuthUser, input: z.infer<typeof createSheetSchema>) {
    if (input.workDate > addDays(todayTunis(), 1)) throw AppError.unprocessable('DATE_IN_FUTURE');
    const s = await this.prisma.workSheet.create({ data: { workDate: toDate(input.workDate), label: input.label, teamCode: input.teamCode, createdById: u.userId } });
    await this.audit.log(u, { action: 'sheet.created', entityType: 'WorkSheet', entityId: s.id, data: { workDate: input.workDate } });
    return { id: s.id };
  }

  async get(id: string) {
    const s = await this.prisma.workSheet.findUnique({
      where: { id },
      include: {
        segments: {
          orderBy: { position: 'asc' },
          include: { worker: { select: { displayName: true, matricule: true, teamCode: true } }, greenhouse: { select: { code: true } }, cycle: { select: { code: true } } },
        },
      },
    });
    if (!s) throw AppError.notFound();
    const day = toDay(s.workDate)!;
    const segments = s.segments.map((x) => ({ workerId: x.workerId, greenhouseId: x.greenhouseId, activity: x.activity, hours: x.hours.toFixed(2), note: x.note }));
    const { issues } = s.status === 'DRAFT' ? await checkSegments(this.prisma, id, day, segments) : { issues: [] };
    const users = await this.prisma.user.findMany({ where: { id: { in: [s.createdById, s.validatedById].filter((x): x is string => !!x) } }, select: { id: true, fullName: true } });
    const name = (uid: string | null) => users.find((x) => x.id === uid)?.fullName ?? null;
    return {
      id: s.id,
      workDate: day,
      label: s.label,
      teamCode: s.teamCode,
      status: s.status,
      version: s.version,
      createdBy: name(s.createdById),
      validatedBy: name(s.validatedById),
      validatedAt: s.validatedAt,
      segments: s.segments.map((x) => ({
        id: x.id,
        workerId: x.workerId,
        worker: x.worker.displayName,
        matricule: x.worker.matricule,
        greenhouseId: x.greenhouseId,
        greenhouse: x.greenhouse?.code ?? null,
        cycle: x.cycle?.code ?? null,
        activity: x.activity,
        hours: x.hours.toFixed(2),
        netKgAttributed: x.netKgAttributed.toFixed(3),
        note: x.note,
      })),
      issues,
    };
  }

  private async loadDraft(tx: Tx, id: string, version?: number) {
    const s = await tx.workSheet.findUnique({ where: { id } });
    if (!s) throw AppError.notFound();
    if (s.status !== 'DRAFT') throw AppError.conflict('SHEET_VALIDATED');
    if (version !== undefined && version !== s.version) throw AppError.conflict('STALE_VERSION');
    return s;
  }

  /** Remplace tous les segments de la fiche (enregistrement de la grille). */
  async saveSegments(u: AuthUser, id: string, input: z.infer<typeof saveSegmentsSchema>) {
    await this.prisma.tx(async (tx) => {
      const s = await this.loadDraft(tx, id, input.version);
      const day = toDay(s.workDate)!;
      const { issues, cycles } = await checkSegments(tx, id, day, input.segments);
      const blocking = issues.filter((i) => i.code === 'WORKER_UNKNOWN' || i.code === 'GREENHOUSE_UNKNOWN');
      if (blocking.length) throw AppError.unprocessable('SEGMENT_ERRORS', blocking);
      await tx.workSegment.deleteMany({ where: { sheetId: id } });
      if (input.segments.length) {
        await tx.workSegment.createMany({
          data: input.segments.map((x, i) => ({ sheetId: id, workerId: x.workerId, greenhouseId: x.greenhouseId, cycleId: cycles[i], activity: x.activity, hours: x.hours, note: x.note, position: i })),
        });
      }
      const r = await tx.workSheet.updateMany({ where: { id, version: input.version }, data: { version: { increment: 1 } } });
      if (r.count !== 1) throw AppError.conflict('STALE_VERSION');
    });
    await this.audit.log(u, { action: 'sheet.saved', entityType: 'WorkSheet', entityId: id, data: { segments: input.segments.length } });
    return this.get(id);
  }

  /**
   * Validation par le chef de culture : contrôles bloquants, attribution des kilos aux cueilleurs,
   * puis `agri.work.validated` (une journée par personne) vers la paie (EasyRH & Paie) dans la même transaction.
   */
  async validate(u: AuthUser, id: string) {
    const r = await this.prisma.tx(async (tx) => {
      const s = await this.loadDraft(tx, id);
      const day = toDay(s.workDate)!;
      if (day > todayTunis()) throw AppError.unprocessable('DATE_IN_FUTURE');
      const segs = await tx.workSegment.findMany({ where: { sheetId: id }, orderBy: { position: 'asc' } });
      if (!segs.length) throw AppError.unprocessable('SHEET_EMPTY');
      const input = segs.map((x) => ({ workerId: x.workerId, greenhouseId: x.greenhouseId, activity: x.activity, hours: x.hours.toFixed(2), note: x.note }));
      const { issues, cycles } = await checkSegments(tx, id, day, input);
      if (issues.length) throw AppError.unprocessable('SEGMENT_ERRORS', issues);
      // Cycle recalculé (un cycle a pu être ouvert ou clôturé depuis la saisie).
      for (const [i, x] of segs.entries()) if (x.cycleId !== cycles[i]) await tx.workSegment.update({ where: { id: x.id }, data: { cycleId: cycles[i] } });
      await tx.workSheet.update({ where: { id }, data: { status: 'VALIDATED', validatedById: u.userId, validatedAt: new Date(), version: { increment: 1 } } });
      const touched = new Set(segs.map((x) => x.workerId));
      for (const gh of new Set(segs.filter((x) => x.activity === 'RECOLTE' && x.greenhouseId).map((x) => x.greenhouseId!))) {
        for (const w of await attributeKg(tx, gh, day)) touched.add(w);
      }
      const sent = await publishWorkDays(tx, day, [...touched], u.userId, u.userId);
      return { workers: new Set(segs.map((x) => x.workerId)).size, sent };
    });
    await this.audit.log(u, { action: 'sheet.validated', entityType: 'WorkSheet', entityId: id, data: r });
    return this.get(id);
  }

  /** Correction après validation : la fiche repasse en saisie et ses journées sont retirées de la paie (EasyRH & Paie) jusqu'à la nouvelle validation. */
  async reopen(u: AuthUser, id: string, reason: string) {
    await this.prisma.tx(async (tx) => {
      const s = await tx.workSheet.findUnique({ where: { id }, include: { segments: true } });
      if (!s) throw AppError.notFound();
      if (s.status !== 'VALIDATED') throw AppError.invalidState({ status: s.status });
      const day = toDay(s.workDate)!;
      await tx.workSheet.update({ where: { id }, data: { status: 'DRAFT', validatedById: null, validatedAt: null, version: { increment: 1 } } });
      await tx.workSegment.updateMany({ where: { sheetId: id }, data: { netKgAttributed: 0 } });
      const touched = new Set(s.segments.map((x) => x.workerId));
      for (const gh of new Set(s.segments.filter((x) => x.activity === 'RECOLTE' && x.greenhouseId).map((x) => x.greenhouseId!))) {
        for (const w of await attributeKg(tx, gh, day)) touched.add(w);
      }
      await publishWorkDays(tx, day, [...touched], u.userId, u.userId);
    });
    await this.audit.log(u, { action: 'sheet.reopened', entityType: 'WorkSheet', entityId: id, data: { reason } });
    return this.get(id);
  }

  async remove(u: AuthUser, id: string) {
    await this.prisma.tx(async (tx) => {
      await this.loadDraft(tx, id);
      await tx.workSheet.delete({ where: { id } });
    });
    await this.audit.log(u, { action: 'sheet.deleted', entityType: 'WorkSheet', entityId: id });
    return { ok: true };
  }
}

@Controller('sheets')
export class WorkController {
  constructor(private readonly work: WorkService) {}

  @Get()
  @RequirePermission('farm.read')
  list(@ZQuery(sheetListQuery) q: z.infer<typeof sheetListQuery>) {
    return this.work.list(q);
  }

  @Post()
  @RequirePermission('work.write')
  create(@CurrentUser() u: AuthUser, @ZBody(createSheetSchema) body: z.infer<typeof createSheetSchema>) {
    return this.work.create(u, body);
  }

  @Get(':id')
  @RequirePermission('farm.read')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.work.get(id);
  }

  @Put(':id/segments')
  @RequirePermission('work.write')
  save(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(saveSegmentsSchema) body: z.infer<typeof saveSegmentsSchema>) {
    return this.work.saveSegments(u, id, body);
  }

  @Post(':id/validate')
  @RequirePermission('work.validate')
  validate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.work.validate(u, id);
  }

  @Post(':id/reopen')
  @RequirePermission('work.validate')
  reopen(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(cancelSchema) body: z.infer<typeof cancelSchema>) {
    return this.work.reopen(u, id, body.reason);
  }

  @Delete(':id')
  @RequirePermission('work.write')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.work.remove(u, id);
  }
}

@Module({ controllers: [WorkController], providers: [WorkService] })
export class WorkModule {}
