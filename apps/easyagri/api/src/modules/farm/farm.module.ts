import { Controller, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { cancelSchema, closeCycleSchema, cycleSchema, greenhouseSchema, treatmentSchema } from '@easy/agri-shared';
import { z } from 'zod';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { addDays, toDate, toDay, todayTunis } from '../../common/dates';
import { AppError } from '../../common/errors';
import { dec } from '../../common/money';
import { ZBody } from '../../common/zod';
import { PrismaService } from '../../prisma';
import { activeCycleAt, harvestBlock, hasQualification, reentryBlock } from './rules';

const greenhouseUpdate = greenhouseSchema.partial().omit({ code: true });

@Injectable()
export class FarmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ─────────── Serres ───────────

  /** Serres avec leur cycle actif et l'état DAR du jour (récolte autorisée ou non). */
  async greenhouses() {
    const today = todayTunis();
    const list = await this.prisma.greenhouse.findMany({
      orderBy: { code: 'asc' },
      include: { cycles: { where: { status: 'ACTIVE' }, take: 1 } },
    });
    return Promise.all(
      list.map(async (g) => {
        const block = await harvestBlock(this.prisma, g.id, today);
        const reentry = await reentryBlock(this.prisma, g.id, today);
        const c = g.cycles[0];
        return {
          id: g.id,
          code: g.code,
          name: g.name,
          siteCode: g.siteCode,
          areaM2: g.areaM2,
          active: g.active,
          cycle: c ? { id: c.id, code: c.code, variety: c.variety, sku: c.sku, campaign: c.campaign, plantedOn: toDay(c.plantedOn) } : null,
          harvestBlockedUntil: block ? toDay(block.harvestAllowedFrom) : null,
          harvestBlockedBy: block?.product ?? null,
          reentryBlockedBy: reentry?.product ?? null,
        };
      }),
    );
  }

  async createGreenhouse(u: AuthUser, input: z.infer<typeof greenhouseSchema>) {
    const g = await this.prisma.greenhouse.create({ data: input });
    await this.audit.log(u, { action: 'greenhouse.created', entityType: 'Greenhouse', entityId: g.id, data: { code: g.code } });
    return g;
  }

  async updateGreenhouse(u: AuthUser, id: string, input: z.infer<typeof greenhouseUpdate>) {
    const g = await this.prisma.greenhouse.update({ where: { id }, data: input });
    await this.audit.log(u, { action: 'greenhouse.updated', entityType: 'Greenhouse', entityId: id, data: { fields: Object.keys(input) } });
    return g;
  }

  // ─────────── Cycles ───────────

  async cycles(status?: string) {
    const list = await this.prisma.cycle.findMany({
      where: status === 'ACTIVE' || status === 'CLOSED' ? { status } : {},
      orderBy: [{ status: 'asc' }, { plantedOn: 'desc' }],
      include: { greenhouse: { select: { code: true, name: true, areaM2: true } } },
    });
    const kg = await this.prisma.harvestLot.groupBy({ by: ['cycleId'], where: { status: { not: 'RECALLED' } }, _sum: { netKg: true } });
    const byCycle = new Map(kg.map((k) => [k.cycleId, k._sum.netKg]));
    return list.map((c) => ({ ...this.cycleView(c), harvestedKg: dec(byCycle.get(c.id)) ?? '0.000' }));
  }

  private cycleView(c: {
    id: string; code: string; greenhouseId: string; variety: string; sku: string; campaign: string; plantedOn: Date;
    plannedEndOn: Date | null; closedOn: Date | null; status: string; targetKg: { toFixed(n: number): string } | null;
    greenhouse: { code: string; name: string; areaM2: number };
  }) {
    return {
      id: c.id,
      code: c.code,
      greenhouseId: c.greenhouseId,
      greenhouse: c.greenhouse,
      variety: c.variety,
      sku: c.sku,
      campaign: c.campaign,
      plantedOn: toDay(c.plantedOn),
      plannedEndOn: toDay(c.plannedEndOn),
      closedOn: toDay(c.closedOn),
      status: c.status,
      targetKg: c.targetKg ? c.targetKg.toFixed(3) : null,
    };
  }

  async createCycle(u: AuthUser, input: z.infer<typeof cycleSchema>) {
    const g = await this.prisma.greenhouse.findUnique({ where: { id: input.greenhouseId } });
    if (!g) throw AppError.notFound();
    if (!g.active) throw AppError.unprocessable('GREENHOUSE_INACTIVE');
    const running = await this.prisma.cycle.findFirst({ where: { greenhouseId: g.id, status: 'ACTIVE' } });
    if (running) throw AppError.conflict('CYCLE_ACTIVE_EXISTS', { cycle: running.code });
    const c = await this.prisma.cycle.create({
      data: {
        code: `${g.code}-${input.campaign}`,
        greenhouseId: g.id,
        variety: input.variety,
        sku: input.sku,
        campaign: input.campaign,
        plantedOn: toDate(input.plantedOn),
        plannedEndOn: input.plannedEndOn ? toDate(input.plannedEndOn) : null,
        targetKg: input.targetKg,
      },
    });
    await this.audit.log(u, { action: 'cycle.created', entityType: 'Cycle', entityId: c.id, data: { code: c.code } });
    return c;
  }

  async closeCycle(u: AuthUser, id: string, closedOn: string) {
    const c = await this.prisma.cycle.findUnique({ where: { id } });
    if (!c) throw AppError.notFound();
    if (c.status === 'CLOSED') throw AppError.invalidState({ status: c.status });
    if (closedOn < toDay(c.plantedOn)!) throw AppError.unprocessable('CLOSE_BEFORE_PLANTING');
    const later = await this.prisma.harvestLot.count({ where: { cycleId: id, harvestedOn: { gt: toDate(closedOn) } } });
    if (later) throw AppError.unprocessable('LOTS_AFTER_CLOSE', { count: later });
    await this.prisma.cycle.update({ where: { id }, data: { status: 'CLOSED', closedOn: toDate(closedOn) } });
    await this.audit.log(u, { action: 'cycle.closed', entityType: 'Cycle', entityId: id, data: { closedOn } });
    return { ok: true };
  }

  /**
   * Compte d'exploitation du cycle : kilos (lots non rappelés), heures validées, coût main-d'œuvre
   * reçu de la paie (EasyRH & Paie), intrants reçus d'EasyStock, coût par kilo.
   */
  async cycleDetail(id: string) {
    const c = await this.prisma.cycle.findUnique({ where: { id }, include: { greenhouse: { select: { code: true, name: true, areaM2: true } } } });
    if (!c) throw AppError.notFound();
    const [kg, lots, hours, labor, inputs, treatments, byActivity, months] = await Promise.all([
      this.prisma.harvestLot.aggregate({ where: { cycleId: id, status: { not: 'RECALLED' } }, _sum: { netKg: true, crates: true } }),
      this.prisma.harvestLot.findMany({ where: { cycleId: id }, orderBy: { harvestedOn: 'desc' }, take: 30 }),
      this.prisma.workSegment.aggregate({ where: { cycleId: id, sheet: { status: 'VALIDATED' } }, _sum: { hours: true } }),
      this.prisma.laborCost.aggregate({ where: { cycleId: id }, _sum: { employerCost: true, hours: true } }),
      this.prisma.cycleInput.findMany({ where: { cycleId: id }, orderBy: { postedAt: 'desc' } }),
      this.prisma.treatment.findMany({ where: { cycleId: id }, orderBy: { appliedOn: 'desc' }, include: { applicator: { select: { displayName: true } } } }),
      this.prisma.workSegment.groupBy({ by: ['activity'], where: { cycleId: id, sheet: { status: 'VALIDATED' } }, _sum: { hours: true } }),
      this.prisma.laborCost.findMany({ where: { cycleId: id }, select: { month: true }, distinct: ['month'], orderBy: { month: 'asc' } }),
    ]);
    const netKg = Number(kg._sum.netKg ?? 0);
    const laborCost = Number(labor._sum.employerCost ?? 0);
    const inputCost = inputs.reduce((a, i) => a + Number(i.totalCost), 0);
    const totalCost = laborCost + inputCost;
    const h = Number(hours._sum.hours ?? 0);
    return {
      cycle: this.cycleView(c),
      harvest: {
        netKg: (netKg).toFixed(3),
        crates: kg._sum.crates ?? 0,
        kgPerM2: c.greenhouse.areaM2 ? (netKg / c.greenhouse.areaM2).toFixed(2) : null,
        progress: c.targetKg && Number(c.targetKg) > 0 ? Math.round((netKg / Number(c.targetKg)) * 100) : null,
      },
      work: {
        hours: h.toFixed(2),
        kgPerHour: h > 0 ? (netKg / h).toFixed(2) : null,
        byActivity: byActivity.map((a) => ({ activity: a.activity, hours: dec(a._sum.hours, 2) })).sort((a, b) => Number(b.hours) - Number(a.hours)),
      },
      costs: {
        labor: laborCost.toFixed(3),
        laborMonths: months.map((m) => m.month),
        inputs: inputCost.toFixed(3),
        total: totalCost.toFixed(3),
        perKg: netKg > 0 && totalCost > 0 ? (totalCost / netKg).toFixed(3) : null,
      },
      inputs: inputs.map((i) => ({ movementId: i.movementId, sku: i.sku, productName: i.productName, unit: i.unit, quantity: dec(i.quantity), totalCost: dec(i.totalCost), postedAt: i.postedAt })),
      lots: lots.map((l) => ({ id: l.id, code: l.code, harvestedOn: toDay(l.harvestedOn), netKg: dec(l.netKg), crates: l.crates, status: l.status })),
      treatments: treatments.map((t) => this.treatmentView(t)),
    };
  }

  // ─────────── Traitements ───────────

  private treatmentView(t: {
    id: string; greenhouseId: string; cycleId: string | null; appliedOn: Date; product: string; activeSubstance: string | null; dose: string;
    target: string | null; darDays: number; reentryHours: number; harvestAllowedFrom: Date; notes: string | null; cancelledAt: Date | null;
    cancelReason: string | null; createdAt: Date; applicator?: { displayName: string } | null; greenhouse?: { code: string; name: string };
  }) {
    return {
      id: t.id,
      greenhouseId: t.greenhouseId,
      greenhouse: t.greenhouse ?? null,
      cycleId: t.cycleId,
      appliedOn: toDay(t.appliedOn),
      product: t.product,
      activeSubstance: t.activeSubstance,
      dose: t.dose,
      target: t.target,
      darDays: t.darDays,
      reentryHours: t.reentryHours,
      harvestAllowedFrom: toDay(t.harvestAllowedFrom),
      applicator: t.applicator?.displayName ?? null,
      notes: t.notes,
      cancelledAt: t.cancelledAt,
      cancelReason: t.cancelReason,
      createdAt: t.createdAt,
    };
  }

  async treatments(greenhouseId?: string) {
    const list = await this.prisma.treatment.findMany({
      where: greenhouseId ? { greenhouseId } : {},
      orderBy: [{ appliedOn: 'desc' }, { createdAt: 'desc' }],
      take: 300,
      include: { applicator: { select: { displayName: true } }, greenhouse: { select: { code: true, name: true } } },
    });
    return list.map((t) => this.treatmentView(t));
  }

  async createTreatment(u: AuthUser, input: z.infer<typeof treatmentSchema>) {
    const g = await this.prisma.greenhouse.findUnique({ where: { id: input.greenhouseId } });
    if (!g) throw AppError.notFound();
    if (input.appliedOn > todayTunis()) throw AppError.unprocessable('DATE_IN_FUTURE');
    if (input.applicatorId) {
      const w = await this.prisma.worker.findUnique({ where: { id: input.applicatorId } });
      if (!w) throw AppError.notFound();
      // Règle de sécurité : l'applicateur doit être habilité à la date du traitement.
      if (!hasQualification(w.qualifications, 'APPLICATION_PHYTO', input.appliedOn)) {
        throw AppError.unprocessable('QUALIFICATION_MISSING', { worker: w.displayName, qualification: 'APPLICATION_PHYTO' });
      }
    }
    const cycle = await activeCycleAt(this.prisma, g.id, input.appliedOn);
    const t = await this.prisma.treatment.create({
      data: {
        ...input,
        appliedOn: toDate(input.appliedOn),
        harvestAllowedFrom: toDate(addDays(input.appliedOn, input.darDays)),
        cycleId: cycle?.id ?? null,
        createdById: u.userId,
      },
    });
    await this.audit.log(u, { action: 'treatment.created', entityType: 'Treatment', entityId: t.id, data: { greenhouse: g.code, darDays: t.darDays } });
    return this.treatmentView(t);
  }

  /** Erreur de saisie : le traitement reste au registre, barré, avec le motif. */
  async cancelTreatment(u: AuthUser, id: string, reason: string) {
    const t = await this.prisma.treatment.findUnique({ where: { id } });
    if (!t) throw AppError.notFound();
    if (t.cancelledAt) throw AppError.invalidState({ cancelled: true });
    await this.prisma.treatment.update({ where: { id }, data: { cancelledAt: new Date(), cancelReason: reason } });
    await this.audit.log(u, { action: 'treatment.cancelled', entityType: 'Treatment', entityId: id, data: { reason } });
    return { ok: true };
  }
}

@Controller()
export class FarmController {
  constructor(private readonly farm: FarmService) {}

  @Get('greenhouses')
  @RequirePermission('farm.read')
  greenhouses() {
    return this.farm.greenhouses();
  }

  @Post('greenhouses')
  @RequirePermission('farm.write')
  createGreenhouse(@CurrentUser() u: AuthUser, @ZBody(greenhouseSchema) body: z.infer<typeof greenhouseSchema>) {
    return this.farm.createGreenhouse(u, body);
  }

  @Patch('greenhouses/:id')
  @RequirePermission('farm.write')
  updateGreenhouse(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(greenhouseUpdate) body: z.infer<typeof greenhouseUpdate>) {
    return this.farm.updateGreenhouse(u, id, body);
  }

  @Get('cycles')
  @RequirePermission('farm.read')
  cycles(@Query('status') status?: string) {
    return this.farm.cycles(status);
  }

  @Get('cycles/:id')
  @RequirePermission('farm.read')
  cycle(@Param('id', ParseUUIDPipe) id: string) {
    return this.farm.cycleDetail(id);
  }

  @Post('cycles')
  @RequirePermission('farm.write')
  createCycle(@CurrentUser() u: AuthUser, @ZBody(cycleSchema) body: z.infer<typeof cycleSchema>) {
    return this.farm.createCycle(u, body);
  }

  @Post('cycles/:id/close')
  @RequirePermission('farm.write')
  closeCycle(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(closeCycleSchema) body: z.infer<typeof closeCycleSchema>) {
    return this.farm.closeCycle(u, id, body.closedOn);
  }

  @Get('treatments')
  @RequirePermission('farm.read')
  treatments(@Query('greenhouseId') greenhouseId?: string) {
    return this.farm.treatments(greenhouseId && /^[0-9a-f-]{36}$/i.test(greenhouseId) ? greenhouseId : undefined);
  }

  @Post('treatments')
  @RequirePermission('treatments.write')
  createTreatment(@CurrentUser() u: AuthUser, @ZBody(treatmentSchema) body: z.infer<typeof treatmentSchema>) {
    return this.farm.createTreatment(u, body);
  }

  @Post('treatments/:id/cancel')
  @RequirePermission('treatments.write')
  cancelTreatment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(cancelSchema) body: z.infer<typeof cancelSchema>) {
    return this.farm.cancelTreatment(u, id, body.reason);
  }
}

@Module({ controllers: [FarmController], providers: [FarmService], exports: [FarmService] })
export class FarmModule {}
