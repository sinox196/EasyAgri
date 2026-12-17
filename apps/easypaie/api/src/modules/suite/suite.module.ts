import { Controller, Get, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit, Post } from '@nestjs/common';
import { APPS, HubClient, topicsFor, type PayloadOf, type agriWorkValidated, type comptaDocumentStatus, type DeliveredEvent } from '@easy/contracts';
import { InboxConsumer, OutboxRelay, type RawTx } from '@easy/suite-node';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { toDate } from '../../common/dates';
import { env } from '../../config/env';
import { Prisma, PrismaService, Tx } from '../../prisma';
import { applyRhEmployee } from '../employees/employees.module';

/** Journée validée par EasyAgri : remplace la précédente pour la même date (le dernier envoi fait foi ; vide = retirée). */
async function applyWorkDay(tx: Tx, ev: DeliveredEvent) {
  const p = ev.payload as PayloadOf<typeof agriWorkValidated>;
  const employee = await tx.employee.findUnique({ where: { id: p.employeeId }, select: { id: true } });
  // Salarié pas encore reçu d'EasyRH : l'événement passe en échec, rejouable après synchronisation.
  if (!employee) throw new Error(`salarié ${p.matricule} inconnu de la paie (attendre rh.employee.upserted)`);
  // Journée vidée par EasyAgri (fiche rouverte) : elle ne compte plus dans la prépaie.
  if (p.segments.length === 0) {
    await tx.workDay.deleteMany({ where: { employeeId: p.employeeId, workDate: toDate(p.workDate) } });
    return;
  }
  const hours = p.segments.reduce((a, s) => a + Math.round(Number(s.hours) * 100), 0) / 100;
  const data = {
    hours: hours.toFixed(2),
    segments: p.segments as unknown as Prisma.InputJsonValue,
    validatedBy: p.validatedBy,
    eventId: ev.eventId,
  };
  await tx.workDay.upsert({
    where: { employeeId_workDate: { employeeId: p.employeeId, workDate: toDate(p.workDate) } },
    create: { employeeId: p.employeeId, workDate: toDate(p.workDate), ...data },
    update: { ...data, receivedAt: new Date() },
  });
}

/** Retour d'EasyCompta sur l'écriture de paie : affiché à côté de la période. */
async function applyComptaStatus(tx: Tx, ev: DeliveredEvent) {
  const p = ev.payload as PayloadOf<typeof comptaDocumentStatus>;
  if (p.sourceApp !== 'easypaie') return;
  const month = /\/PAIE\/(\d{4}-\d{2})$/.exec(p.externalKey)?.[1];
  if (!month) return;
  await tx.payPeriod.updateMany({ where: { month }, data: { comptaStatus: p.status, comptaNumber: p.comptaNumber, comptaReason: p.reason } });
}

/**
 * Liaison EasyHub d'EasyPaie, dans les deux sens :
 * - sortie : outbox → hub (`paie.period.approved`) ;
 * - entrée : hub → paie (`rh.employee.upserted`, `agri.work.validated`, `compta.document.status`).
 */
@Injectable()
export class HubService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('EasyHub');
  private timers: NodeJS.Timeout[] = [];
  private busy = { out: false, in: false };
  private lastPurge = 0;
  readonly relay: OutboxRelay;
  readonly inbox: InboxConsumer;

  constructor(prisma: PrismaService) {
    this.relay = new OutboxRelay({ db: prisma, source: 'easypaie', logger: this.logger, companyIdFor: () => env().COMPANY_ID });
    const asTx = (fn: (tx: Tx, ev: DeliveredEvent) => Promise<void>) => (tx: RawTx, ev: DeliveredEvent) => fn(tx as unknown as Tx, ev);
    this.inbox = new InboxConsumer({
      db: prisma,
      logger: this.logger,
      handlers: {
        'rh.employee.upserted': asTx((tx, ev) => applyRhEmployee(tx, ev.payload as never, ev.occurredAt)),
        'agri.work.validated': asTx(applyWorkDay),
        'compta.document.status': asTx(applyComptaStatus),
      },
    });
  }

  onModuleInit() {
    const { HUB_URL, HUB_API_KEY, HUB_RELAY_INTERVAL_MS, HUB_PULL_INTERVAL_MS, NODE_ENV } = env();
    if (!HUB_URL || !HUB_API_KEY) {
      this.logger.warn('HUB_URL / HUB_API_KEY absents : EasyPaie fonctionne seul (salariés saisis à la main, rien n’est envoyé)');
      return;
    }
    this.configure(new HubClient({ baseUrl: HUB_URL, apiKey: HUB_API_KEY }));
    if (NODE_ENV === 'test') return;
    this.timers.push(setInterval(() => void this.tickOut(), HUB_RELAY_INTERVAL_MS));
    this.timers.push(setInterval(() => void this.tickIn(), HUB_PULL_INTERVAL_MS));
    this.logger.log(`Liaison EasyHub active (${HUB_URL}) — reçoit : ${topicsFor('easypaie').join(', ')}`);
  }

  onModuleDestroy() {
    this.timers.forEach(clearInterval);
  }

  configure(client: HubClient | undefined) {
    this.relay.configure(client);
    this.inbox.configure(client);
  }

  private async tickOut() {
    if (this.busy.out) return;
    this.busy.out = true;
    try {
      await this.relay.drain();
      if (Date.now() - this.lastPurge > 3_600_000) {
        this.lastPurge = Date.now();
        await this.relay.purgePublished();
      }
    } catch (err) {
      this.logger.error(`envoi : ${String(err)}`);
    } finally {
      this.busy.out = false;
    }
  }

  private async tickIn() {
    if (this.busy.in) return;
    this.busy.in = true;
    try {
      await this.inbox.drain();
    } catch {
      // déjà journalisé par InboxConsumer ; nouvel essai au prochain tour
    } finally {
      this.busy.in = false;
    }
  }

  /** Synchronisation immédiate (bouton « Synchroniser » et tests). */
  async syncNow() {
    const received = await this.inbox.drain();
    const sent = await this.relay.drain();
    return { received, sent };
  }
}

@Controller('suite')
export class SuiteController {
  constructor(
    private readonly hub: HubService,
    private readonly audit: AuditService,
  ) {}

  @Get('status')
  @RequirePermission('users.manage')
  async status() {
    return {
      app: APPS.easypaie,
      companyId: env().COMPANY_ID,
      receives: topicsFor('easypaie'),
      outbox: await this.hub.relay.status(),
      inbox: await this.hub.inbox.status(),
    };
  }

  @Post('sync')
  @RequirePermission('users.manage')
  async sync(@CurrentUser() u: AuthUser) {
    const r = await this.hub.syncNow();
    await this.audit.log(u, { action: 'suite.synced', entityType: 'Suite', data: { received: r.received.applied, sent: r.sent.sent } });
    return r;
  }

  @Post('retry')
  @RequirePermission('users.manage')
  retry() {
    return this.hub.inbox.retryFailed();
  }
}

@Module({ controllers: [SuiteController], providers: [HubService], exports: [HubService] })
export class SuiteModule {}
