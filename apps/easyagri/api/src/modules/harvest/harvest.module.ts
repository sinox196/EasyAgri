import { Controller, Get, Injectable, Module, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { harvestLotSchema, lotListQuery, lotStatusSchema, fromMillimes, toMillimes, type LotStatus } from '@easy/agri-shared';
import { enqueueSuiteEvent } from '@easy/suite-node';
import { z } from 'zod';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { addDays, toDate, toDay, todayTunis } from '../../common/dates';
import { AppError } from '../../common/errors';
import { ZBody, ZQuery } from '../../common/zod';
import { Prisma, PrismaService } from '../../prisma';
import { activeCycleAt, harvestBlock } from '../farm/rules';
import { attributeKg, publishWorkDays } from '../work/publish';

/** Transitions de statut permises par la qualité. Un lot rappelé ne bouge plus. */
const NEXT: Record<LotStatus, LotStatus[]> = {
  PROVISIONAL: ['RELEASED', 'BLOCKED', 'RECALLED'],
  RELEASED: ['BLOCKED', 'RECALLED'],
  BLOCKED: ['RELEASED', 'RECALLED'],
  RECALLED: [],
};

type LotRow = Prisma.HarvestLotGetPayload<{ include: { greenhouse: { select: { code: true; name: true } }; cycle: { select: { code: true; variety: true; sku: true } } } }>;

function lotView(l: LotRow) {
  return {
    id: l.id,
    code: l.code,
    harvestedOn: toDay(l.harvestedOn),
    greenhouseId: l.greenhouseId,
    greenhouse: l.greenhouse.code,
    greenhouseName: l.greenhouse.name,
    cycleId: l.cycleId,
    cycle: l.cycle.code,
    variety: l.cycle.variety,
    sku: l.cycle.sku,
    crates: l.crates,
    grossKg: l.grossKg.toFixed(3),
    tareKg: l.tareKg.toFixed(3),
    netKg: l.netKg.toFixed(3),
    scaleRef: l.scaleRef,
    warehouseCode: l.warehouseCode,
    status: l.status,
    statusReason: l.statusReason,
    createdAt: l.createdAt,
  };
}

const include = { greenhouse: { select: { code: true, name: true } }, cycle: { select: { code: true, variety: true, sku: true } } } as const;

@Injectable()
export class HarvestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(q: z.infer<typeof lotListQuery>) {
    const to = q.to ?? todayTunis();
    const from = q.from ?? addDays(to, -14);
    const where: Prisma.HarvestLotWhereInput = {
      harvestedOn: { gte: toDate(from), lte: toDate(to) },
      ...(q.status !== 'ALL' ? { status: q.status } : {}),
      ...(q.greenhouseId ? { greenhouseId: q.greenhouseId } : {}),
    };
    const [lots, total] = await Promise.all([
      this.prisma.harvestLot.findMany({ where, orderBy: [{ harvestedOn: 'desc' }, { code: 'desc' }], take: 500, include }),
      this.prisma.harvestLot.aggregate({ where, _sum: { netKg: true, crates: true }, _count: { _all: true } }),
    ]);
    return {
      from,
      to,
      items: lots.map(lotView),
      totals: { lots: total._count._all, netKg: (total._sum.netKg ?? 0).toString(), crates: total._sum.crates ?? 0 },
    };
  }

  async get(id: string) {
    const l = await this.prisma.harvestLot.findUnique({ where: { id }, include: { ...include, history: { orderBy: { createdAt: 'asc' } } } });
    if (!l) throw AppError.notFound();
    const users = await this.prisma.user.findMany({ where: { id: { in: [l.createdById, ...l.history.map((h) => h.userId).filter((x): x is string => !!x)] } }, select: { id: true, fullName: true } });
    const name = (uid: string | null) => users.find((x) => x.id === uid)?.fullName ?? null;
    return {
      ...lotView(l),
      createdBy: name(l.createdById),
      history: l.history.map((h) => ({ status: h.status, reason: h.reason, by: name(h.userId), at: h.createdAt })),
    };
  }

  /**
   * Pesée à la réception station. Refusée si la serre est sous délai avant récolte (DAR) ou sans
   * cycle en cours. Le lot part provisoire vers EasyStock (bloqué tant que la qualité ne l'a pas libéré),
   * et les kilos de la serre et du jour sont réattribués aux cueilleurs des fiches validées.
   */
  async create(u: AuthUser, input: z.infer<typeof harvestLotSchema>) {
    if (input.harvestedOn > todayTunis()) throw AppError.unprocessable('DATE_IN_FUTURE');
    const lot = await this.prisma.tx(async (tx) => {
      const g = await tx.greenhouse.findUnique({ where: { id: input.greenhouseId } });
      if (!g) throw AppError.notFound();
      const cycle = await activeCycleAt(tx, g.id, input.harvestedOn);
      if (!cycle) throw AppError.unprocessable('NO_ACTIVE_CYCLE', { greenhouse: g.code });
      const dar = await harvestBlock(tx, g.id, input.harvestedOn);
      if (dar) throw AppError.unprocessable('HARVEST_BLOCKED_DAR', { greenhouse: g.code, product: dar.product, until: toDay(dar.harvestAllowedFrom) });
      const net = toMillimes(input.grossKg) - toMillimes(input.tareKg);
      const prefix = `R-${input.harvestedOn.slice(2).replaceAll('-', '')}-${g.code}-`;
      const n = await tx.harvestLot.count({ where: { code: { startsWith: prefix } } });
      const l = await tx.harvestLot.create({
        data: {
          code: `${prefix}${String(n + 1).padStart(2, '0')}`,
          cycleId: cycle.id,
          greenhouseId: g.id,
          harvestedOn: toDate(input.harvestedOn),
          crates: input.crates,
          grossKg: input.grossKg,
          tareKg: input.tareKg,
          netKg: fromMillimes(net),
          scaleRef: input.scaleRef,
          createdById: u.userId,
        },
        include,
      });
      await tx.lotEvent.create({ data: { lotId: l.id, status: 'PROVISIONAL', reason: 'Pesée à la réception station', userId: u.userId } });
      await enqueueSuiteEvent(tx, {
        topic: 'agri.harvest.lot.received',
        version: 1,
        subject: `lot:${l.code}`,
        payload: {
          lotCode: l.code,
          cycleId: cycle.id,
          greenhouse: g.code,
          variety: cycle.variety,
          sku: cycle.sku,
          netKg: l.netKg.toFixed(3),
          crates: l.crates,
          harvestedOn: input.harvestedOn,
          warehouseCode: l.warehouseCode,
          status: 'PROVISIONAL',
        },
        actorId: u.userId,
        occurredAt: new Date(),
      });
      const touched = await attributeKg(tx, g.id, input.harvestedOn);
      if (touched.length) await publishWorkDays(tx, input.harvestedOn, touched, u.userId, u.userId);
      return l;
    });
    await this.audit.log(u, { action: 'lot.created', entityType: 'HarvestLot', entityId: lot.id, data: { code: lot.code, netKg: lot.netKg.toFixed(3) } });
    return lotView(lot);
  }

  /** Décision qualité : libération, blocage ou rappel, transmise à EasyStock et EasyBI. */
  async setStatus(u: AuthUser, id: string, input: z.infer<typeof lotStatusSchema>) {
    await this.prisma.tx(async (tx) => {
      const l = await tx.harvestLot.findUnique({ where: { id } });
      if (!l) throw AppError.notFound();
      if (!NEXT[l.status].includes(input.status)) throw AppError.invalidState({ from: l.status, to: input.status });
      await tx.harvestLot.update({ where: { id }, data: { status: input.status, statusReason: input.reason } });
      await tx.lotEvent.create({ data: { lotId: id, status: input.status, reason: input.reason, userId: u.userId } });
      await enqueueSuiteEvent(tx, {
        topic: 'agri.lot.status_changed',
        version: 1,
        subject: `lot:${l.code}`,
        // Pas encore de fabrication en station : aucun lot descendant à rappeler.
        payload: { lotCode: l.code, status: input.status, reason: input.reason, descendantLotCodes: [] },
        actorId: u.userId,
        occurredAt: new Date(),
      });
    });
    await this.audit.log(u, { action: 'lot.status_changed', entityType: 'HarvestLot', entityId: id, data: { status: input.status } });
    return this.get(id);
  }
}

@Controller('lots')
export class HarvestController {
  constructor(private readonly harvest: HarvestService) {}

  @Get()
  @RequirePermission('farm.read')
  list(@ZQuery(lotListQuery) q: z.infer<typeof lotListQuery>) {
    return this.harvest.list(q);
  }

  @Get(':id')
  @RequirePermission('farm.read')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.harvest.get(id);
  }

  @Post()
  @RequirePermission('harvest.write')
  create(@CurrentUser() u: AuthUser, @ZBody(harvestLotSchema) body: z.infer<typeof harvestLotSchema>) {
    return this.harvest.create(u, body);
  }

  @Post(':id/status')
  @RequirePermission('lots.quality')
  setStatus(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(lotStatusSchema) body: z.infer<typeof lotStatusSchema>) {
    return this.harvest.setStatus(u, id, body);
  }
}

@Module({ controllers: [HarvestController], providers: [HarvestService] })
export class HarvestModule {}
