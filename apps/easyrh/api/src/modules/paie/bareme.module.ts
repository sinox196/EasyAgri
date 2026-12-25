import { Controller, Get, Injectable, Logger, Module, OnApplicationBootstrap, Post } from '@nestjs/common';
import { baremeSchema, computePayslip, DEFAULT_BAREME, simulateSchema, type Bareme } from '@easy/rh-shared';
import { z } from 'zod';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { toDate, toDay } from '../../common/dates';
import { AppError } from '../../common/errors';
import { monthEnd } from '../../common/money';
import { ZBody } from '../../common/zod';
import { Prisma, PrismaService, Tx } from '../../prisma';
import { ensurePaieDefaults } from './paie-defaults';

/**
 * Barème versionné. On ajoute une version (nouvelle date d'effet), on ne modifie jamais une version
 * existante : une période approuvée garde exactement le barème avec lequel elle a été calculée.
 */
@Injectable()
export class BaremeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list() {
    const rows = await this.prisma.bareme.findMany({ orderBy: { effectiveFrom: 'desc' }, include: { _count: { select: { periods: true } } } });
    return rows.map((r) => ({
      id: r.id,
      effectiveFrom: toDay(r.effectiveFrom),
      label: r.label,
      params: r.params as Bareme,
      periods: r._count.periods,
      createdAt: r.createdAt,
    }));
  }

  /** Version applicable à un mois : la plus récente dont la date d'effet est au plus tard le dernier jour du mois. */
  async forMonth(month: string, tx: Tx | PrismaService = this.prisma) {
    const row = await tx.bareme.findFirst({ where: { effectiveFrom: { lte: monthEnd(month) } }, orderBy: { effectiveFrom: 'desc' } });
    if (!row) throw AppError.unprocessable('BAREME_MISSING', { month });
    return { id: row.id, params: row.params as Bareme };
  }

  async current() {
    const today = new Date().toISOString().slice(0, 7);
    try {
      const b = await this.forMonth(today);
      return { id: b.id, ...b.params };
    } catch {
      return null;
    }
  }

  async create(actor: AuthUser, input: Bareme) {
    const lastApproved = await this.prisma.payPeriod.findFirst({ where: { status: 'APPROVED' }, orderBy: { month: 'desc' } });
    if (lastApproved && toDate(input.effectiveFrom) <= monthEnd(lastApproved.month)) {
      throw AppError.unprocessable('BAREME_BEFORE_APPROVED', { month: lastApproved.month });
    }
    const row = await this.prisma.bareme.create({
      data: {
        effectiveFrom: toDate(input.effectiveFrom),
        label: input.label,
        params: input as unknown as Prisma.InputJsonValue,
        createdById: actor.userId,
      },
    });
    await this.audit.log(actor, { action: 'bareme.created', entityType: 'Bareme', entityId: row.id, data: { effectiveFrom: input.effectiveFrom } });
    return { id: row.id, effectiveFrom: input.effectiveFrom };
  }
}

@Controller('paie')
export class BaremeController {
  constructor(private readonly baremes: BaremeService) {}

  @Get('baremes')
  @RequirePermission('periods.read')
  list() {
    return this.baremes.list();
  }

  @Get('baremes/current')
  current() {
    return this.baremes.current();
  }

  /** Modèle de départ pour une nouvelle version (valeurs 2025). */
  @Get('baremes/template')
  @RequirePermission('bareme.write')
  template() {
    return DEFAULT_BAREME;
  }

  @Post('baremes')
  @RequirePermission('bareme.write')
  create(@CurrentUser() u: AuthUser, @ZBody(baremeSchema) body: Bareme) {
    return this.baremes.create(u, body);
  }

  /** Simulateur brut → net et coût employeur, avec le barème en vigueur (aucune donnée enregistrée). */
  @Post('simulate')
  async simulate(@ZBody(simulateSchema) body: z.infer<typeof simulateSchema>) {
    const b = await this.baremes.current();
    if (!b) throw AppError.unprocessable('BAREME_MISSING');
    try {
      return computePayslip(body.profile, body.variables, b);
    } catch (e) {
      throw AppError.unprocessable('PROFILE_INCOMPLETE', { message: e instanceof Error ? e.message : String(e) });
    }
  }
}

/** Au démarrage : barème et grille de départ s'ils manquent (serveur déjà en service avant la fusion paie). */
@Injectable()
class PaieDefaults implements OnApplicationBootstrap {
  constructor(private readonly prisma: PrismaService) {}
  async onApplicationBootstrap() {
    for (const msg of await ensurePaieDefaults(this.prisma)) new Logger('Paie').log(msg);
  }
}

@Module({ controllers: [BaremeController], providers: [BaremeService, PaieDefaults], exports: [BaremeService] })
export class BaremeModule {}
