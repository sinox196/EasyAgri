import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { HubClient, type DeliveredEvent } from '@easy/contracts';
import { InboxConsumer, type RawTx } from '@easy/suite-node';
import { env } from '../../config/env';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import { InventoryEngine } from '../inventory/inventory.engine';
import { AgriInbox } from './agri-inbox';

/** EasyStock side of the Easy Suite link, inbound: harvest lots and quality decisions from EasyAgri. */
@Injectable()
export class HubInboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('HubInbox');
  private timer?: NodeJS.Timeout;
  private running = false;
  readonly inbox: InboxConsumer;

  constructor(prisma: PrismaService, engine: InventoryEngine) {
    const agri = new AgriInbox(engine);
    const asTx = (fn: (tx: Tx, ev: DeliveredEvent) => Promise<void>) => (tx: RawTx, ev: DeliveredEvent) => fn(tx as unknown as Tx, ev);
    this.inbox = new InboxConsumer({
      db: prisma,
      logger: this.logger,
      handlers: {
        'agri.harvest.lot.received': asTx((tx, ev) => agri.lotReceived(tx, ev)),
        'agri.lot.status_changed': asTx((tx, ev) => agri.lotStatus(tx, ev)),
      },
    });
  }

  onModuleInit() {
    const { HUB_URL, HUB_API_KEY, HUB_PULL_INTERVAL_MS, NODE_ENV } = env();
    if (!HUB_URL || !HUB_API_KEY) return;
    this.configure(new HubClient({ baseUrl: HUB_URL, apiKey: HUB_API_KEY }));
    if (NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), HUB_PULL_INTERVAL_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  configure(client: HubClient | undefined) {
    this.inbox.configure(client);
  }

  drain() {
    return this.inbox.drain();
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.inbox.drain();
    } catch {
      // déjà journalisé par InboxConsumer ; nouvel essai au prochain tour
    } finally {
      this.running = false;
    }
  }
}
