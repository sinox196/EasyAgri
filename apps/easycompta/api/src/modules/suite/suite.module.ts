import { Controller, Get, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit, Post } from '@nestjs/common';
import { APPS, HubClient, topicsFor, type DeliveredEvent } from '@easy/contracts';
import { InboxConsumer, OutboxRelay, type RawTx } from '@easy/suite-node';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { env } from '../../config/env';
import { PrismaService, Tx } from '../../prisma';
import { processDocument, stockKey } from '../ledger/postings';

/** Document comptabilisable reçu par le hub → pièce automatique (ou anomalie pour le comptable). */
function postingHandler(sourceApp: string, keyOf: (ev: DeliveredEvent) => string) {
  return async (tx: Tx, ev: DeliveredEvent) => {
    await processDocument(tx, { sourceApp, topic: ev.topic, externalKey: keyOf(ev), payload: ev.payload, occurredAt: ev.occurredAt });
  };
}

/**
 * Liaison EasyHub d'EasyCompta, dans les deux sens :
 * - entrée : factures de vente (EasyAgri), paies approuvées (EasyRH & Paie), mouvements de stock valorisés
 *   (EasyStock) → pièces des journaux VT, PA, ST ;
 * - sortie : statut de chaque pièce (`compta.document.status`) et encaissements lettrés
 *   (`compta.payment.matched`).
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
    this.relay = new OutboxRelay({ db: prisma, source: 'easycompta', logger: this.logger, companyIdFor: () => env().COMPANY_ID });
    const asTx = (fn: (tx: Tx, ev: DeliveredEvent) => Promise<void>) => (tx: RawTx, ev: DeliveredEvent) => fn(tx as unknown as Tx, ev);
    this.inbox = new InboxConsumer({
      db: prisma,
      logger: this.logger,
      handlers: {
        'agri.invoice.issued': asTx(postingHandler('easyagri', (ev) => (ev.payload as { externalKey: string }).externalKey)),
        'paie.period.approved': asTx(postingHandler('easyrh', (ev) => (ev.payload as { externalKey: string }).externalKey)),
        'stock.movement.posted': asTx(postingHandler('easystock', (ev) => stockKey((ev.payload as { movementId: string }).movementId))),
      },
    });
  }

  onModuleInit() {
    const { HUB_URL, HUB_API_KEY, HUB_RELAY_INTERVAL_MS, HUB_PULL_INTERVAL_MS, NODE_ENV } = env();
    if (!HUB_URL || !HUB_API_KEY) {
      this.logger.warn('HUB_URL / HUB_API_KEY absents : EasyCompta fonctionne seul (saisie manuelle uniquement)');
      return;
    }
    this.configure(new HubClient({ baseUrl: HUB_URL, apiKey: HUB_API_KEY }));
    if (NODE_ENV === 'test') return;
    this.timers.push(setInterval(() => void this.tickOut(), HUB_RELAY_INTERVAL_MS));
    this.timers.push(setInterval(() => void this.tickIn(), HUB_PULL_INTERVAL_MS));
    this.logger.log(`Liaison EasyHub active (${HUB_URL}) — reçoit : ${topicsFor('easycompta').join(', ')}`);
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
      app: APPS.easycompta,
      companyId: env().COMPANY_ID,
      receives: topicsFor('easycompta'),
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
