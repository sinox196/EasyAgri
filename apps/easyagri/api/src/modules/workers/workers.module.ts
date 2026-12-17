import { Controller, Get, Injectable, Module, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { manualWorkerSchema, workerListQuery } from '@easy/agri-shared';
import type { PayloadOf, rhEmployeeUpserted } from '@easy/contracts';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { toDate, toDay, todayTunis } from '../../common/dates';
import { AppError } from '../../common/errors';
import { ZBody, ZQuery } from '../../common/zod';
import { Prisma, PrismaService, Tx } from '../../prisma';
import { hasQualification } from '../farm/rules';

type RhEmployee = PayloadOf<typeof rhEmployeeUpserted>;

/** Copie locale d'un dossier EasyRH : le dernier état reçu fait foi (un événement plus ancien rejoué est ignoré). */
export async function applyRhWorker(tx: Tx, p: RhEmployee, occurredAt: string) {
  const data = {
    matricule: p.matricule,
    displayName: p.displayName,
    status: p.status,
    contractType: p.contractType,
    siteCodes: p.siteCodes,
    teamCode: p.teamCode,
    hiredOn: toDate(p.hiredOn),
    leftOn: p.leftOn ? toDate(p.leftOn) : null,
    badgeToken: p.badgeToken,
    qualifications: p.qualifications as unknown as Prisma.InputJsonValue,
    source: 'EASYRH' as const,
    rhSyncedAt: new Date(occurredAt),
  };
  const existing = await tx.worker.findUnique({ where: { id: p.employeeId }, select: { rhSyncedAt: true } });
  if (existing?.rhSyncedAt && existing.rhSyncedAt > new Date(occurredAt)) return;
  await tx.worker.upsert({ where: { id: p.employeeId }, create: { id: p.employeeId, ...data }, update: data });
}

type WorkerRow = Prisma.WorkerGetPayload<object>;

export function workerView(w: WorkerRow, today = todayTunis()) {
  const quals = (Array.isArray(w.qualifications) ? w.qualifications : []) as { code: string; validUntil: string | null }[];
  return {
    id: w.id,
    matricule: w.matricule,
    displayName: w.displayName,
    status: w.status,
    contractType: w.contractType,
    siteCodes: w.siteCodes,
    teamCode: w.teamCode,
    hiredOn: toDay(w.hiredOn),
    leftOn: toDay(w.leftOn),
    source: w.source,
    hasBadge: !!w.badgeToken,
    qualifications: quals.map((q) => ({ ...q, valid: hasQualification([q], q.code, today) })),
    phyto: hasQualification(quals, 'APPLICATION_PHYTO', today),
  };
}

@Injectable()
export class WorkersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(q: z.infer<typeof workerListQuery>) {
    const where: Prisma.WorkerWhereInput = {
      ...(q.status !== 'ALL' ? { status: q.status } : {}),
      ...(q.team ? { teamCode: q.team } : {}),
      ...(q.q ? { OR: [{ displayName: { contains: q.q, mode: 'insensitive' } }, { matricule: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const rows = await this.prisma.worker.findMany({ where, orderBy: [{ teamCode: 'asc' }, { displayName: 'asc' }], take: 1000 });
    const teams = await this.prisma.worker.findMany({ where: { status: 'ACTIVE', teamCode: { not: null } }, select: { teamCode: true }, distinct: ['teamCode'] });
    return { items: rows.map((w) => workerView(w)), teams: teams.map((t) => t.teamCode!).sort() };
  }

  /** Fiche : 60 derniers segments validés et totaux du mois en cours. */
  async get(id: string) {
    const w = await this.prisma.worker.findUnique({ where: { id } });
    if (!w) throw AppError.notFound();
    const segments = await this.prisma.workSegment.findMany({
      where: { workerId: id },
      orderBy: [{ sheet: { workDate: 'desc' } }, { position: 'asc' }],
      take: 60,
      include: { sheet: { select: { id: true, workDate: true, status: true, label: true } }, greenhouse: { select: { code: true } } },
    });
    const month = todayTunis().slice(0, 7);
    const monthAgg = await this.prisma.workSegment.aggregate({
      where: { workerId: id, sheet: { status: 'VALIDATED', workDate: { gte: toDate(`${month}-01`) } } },
      _sum: { hours: true, netKgAttributed: true },
    });
    const days = await this.prisma.workSheet.findMany({
      where: { status: 'VALIDATED', workDate: { gte: toDate(`${month}-01`) }, segments: { some: { workerId: id } } },
      select: { workDate: true },
      distinct: ['workDate'],
    });
    return {
      worker: workerView(w),
      month: { month, days: days.length, hours: (monthAgg._sum.hours ?? 0).toString(), netKg: (monthAgg._sum.netKgAttributed ?? 0).toString() },
      segments: segments.map((s) => ({
        id: s.id,
        sheetId: s.sheet.id,
        sheetLabel: s.sheet.label,
        workDate: toDay(s.sheet.workDate),
        sheetStatus: s.sheet.status,
        greenhouse: s.greenhouse?.code ?? null,
        activity: s.activity,
        hours: s.hours.toFixed(2),
        netKgAttributed: s.netKgAttributed.toFixed(3),
      })),
    };
  }

  /** Lecture du badge (QR) sur le terrain : retrouve la personne sans saisir son nom. */
  async byBadge(token: string) {
    const w = await this.prisma.worker.findUnique({ where: { badgeToken: token } });
    if (!w) throw AppError.notFound('BADGE_UNKNOWN');
    return workerView(w);
  }

  /** Saisie directe quand EasyRH n'est pas relié (EasyAgri utilisé seul). */
  async createManual(u: AuthUser, input: z.infer<typeof manualWorkerSchema>) {
    const w = await this.prisma.worker.create({
      data: { id: randomUUID(), ...input, status: 'ACTIVE', hiredOn: toDate(input.hiredOn), source: 'MANUEL' },
    });
    await this.audit.log(u, { action: 'worker.created', entityType: 'Worker', entityId: w.id, data: { matricule: w.matricule } });
    return workerView(w);
  }
}

@Controller('workers')
export class WorkersController {
  constructor(private readonly workers: WorkersService) {}

  @Get()
  @RequirePermission('workers.read')
  list(@ZQuery(workerListQuery) q: z.infer<typeof workerListQuery>) {
    return this.workers.list(q);
  }

  @Get('by-badge/:token')
  @RequirePermission('work.write')
  byBadge(@Param('token') token: string) {
    if (!/^[A-Za-z0-9_-]{16,200}$/.test(token)) throw AppError.notFound('BADGE_UNKNOWN');
    return this.workers.byBadge(token);
  }

  @Get(':id')
  @RequirePermission('workers.read')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.workers.get(id);
  }

  @Post()
  @RequirePermission('workers.write')
  create(@CurrentUser() u: AuthUser, @ZBody(manualWorkerSchema) body: z.infer<typeof manualWorkerSchema>) {
    return this.workers.createManual(u, body);
  }
}

@Module({ controllers: [WorkersController], providers: [WorkersService] })
export class WorkersModule {}
