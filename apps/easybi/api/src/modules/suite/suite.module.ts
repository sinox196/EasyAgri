import { Controller, Get, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit, Post } from '@nestjs/common';
import { APPS, HubClient, topicsFor, type DeliveredEvent } from '@easy/contracts';
import { InboxConsumer, OutboxRelay, type RawTx } from '@easy/suite-node';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { env } from '../../config/env';
import { PrismaService, Tx } from '../../prisma';
import { applyDocumentStatus, applyInvoice, applyLotReceived, applyLotStatus, applyPayment, applyPayroll, applyStockMovement } from '../warehouse/ingest';

/**
 * Liaison EasyHub d'EasyBI, en lecture seule : récoltes et qualité (EasyAgri), ventes (EasyAgri),
 * paies approuvées en totaux (EasyRH & Paie), mouvements valorisés (EasyStock), statuts et encaissements
 * (EasyCompta). Aucun sujet « restricted » (données individuelles) n'est reçu ; EasyBI ne publie rien.
 */
@Injectable()
export class HubService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('EasyHub');
  private timers: NodeJS.Timeout[] = [];
  private busy = false;
  readonly relay: OutboxRelay;
  readonly inbox: InboxConsumer;

  constructor(prisma: PrismaService) {
    // Outbox présente pour l'uniformité de la suite (statut de liaison), toujours vide.
    this.relay = new OutboxRelay({ db: prisma, source: 'easybi', logger: this.logger, companyIdFor: () => env().COMPANY_ID });
    const asTx = (fn: (tx: Tx, ev: DeliveredEvent) => Promise<void>) => (tx: RawTx, ev: DeliveredEvent) => fn(tx as unknown as Tx, ev);
    this.inbox = new InboxConsumer({
      db: prisma,
      logger: this.logger,
      handlers: {
        'agri.harvest.lot.received': asTx(applyLotReceived),
        'agri.lot.status_changed': asTx(applyLotStatus),
        'agri.invoice.issued': asTx(applyInvoice),
        'paie.period.approved': asTx(applyPayroll),
        'stock.movement.posted': asTx(applyStockMovement),
        'compta.document.status': asTx(applyDocumentStatus),
        'compta.payment.matched': asTx(applyPayment),
      },
    });
  }

  onModuleInit() {
    const { HUB_URL, HUB_API_KEY, HUB_PULL_INTERVAL_MS, NODE_ENV } = env();
    if (!HUB_URL || !HUB_API_KEY) {
      this.logger.warn('HUB_URL / HUB_API_KEY absents : EasyBI n’est alimenté par aucun logiciel');
      return;
    }
    this.configure(new HubClient({ baseUrl: HUB_URL, apiKey: HUB_API_KEY }));
    if (NODE_ENV === 'test') return;
    this.timers.push(setInterval(() => void this.tick(), HUB_PULL_INTERVAL_MS));
    this.logger.log(`Liaison EasyHub active (${HUB_URL}) — reçoit : ${topicsFor('easybi').join(', ')}`);
  }

  onModuleDestroy() {
    this.timers.forEach(clearInterval);
  }

  configure(client: HubClient | undefined) {
    this.relay.configure(client);
    this.inbox.configure(client);
  }

  private async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.inbox.drain();
    } catch {
      // déjà journalisé par InboxConsumer ; nouvel essai au prochain tour
    } finally {
      this.busy = false;
    }
  }

  /** Synchronisation immédiate (bouton « Synchroniser » et tests). */
  async syncNow() {
    const received = await this.inbox.drain();
    return { received };
  }
}

@Controller('suite')
export class SuiteController {
  constructor(
    private readonly hub: HubService,
    private readonly audit: AuditService,
  ) {}

  @Get('status')
  @RequirePermission('suite.manage')
  async status() {
    return {
      app: APPS.easybi,
      companyId: env().COMPANY_ID,
      receives: topicsFor('easybi'),
      outbox: await this.hub.relay.status(),
      inbox: await this.hub.inbox.status(),
    };
  }

  @Post('sync')
  @RequirePermission('suite.manage')
  async sync(@CurrentUser() u: AuthUser) {
    const r = await this.hub.syncNow();
    await this.audit.log(u, { action: 'suite.synced', entityType: 'Suite', data: { received: r.received.applied } });
    return r;
  }

  @Post('retry')
  @RequirePermission('suite.manage')
  retry() {
    return this.hub.inbox.retryFailed();
  }
}

@Module({ controllers: [SuiteController], providers: [HubService], exports: [HubService] })
export class SuiteModule {}
