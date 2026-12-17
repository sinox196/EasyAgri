import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { HubClient } from '@easy/contracts';
import { OutboxRelay, type FlushReport } from '@easy/suite-node';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';

export type { FlushReport };

/** EasyStock side of the Easy Suite link: relays outbox_events to EasyHub (shared logic in @easy/suite-node). */
@Injectable()
export class HubRelayService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('HubRelay');
  private timer?: NodeJS.Timeout;
  private running = false;
  private lastPurge = 0;
  private readonly companyIds = new Map<string, string>();
  private readonly relay: OutboxRelay;

  constructor(private readonly prisma: PrismaService) {
    this.relay = new OutboxRelay({
      db: prisma,
      source: 'easystock',
      logger: this.logger,
      companyIdFor: async (row) => {
        const orgId = row.organizationId!;
        let slug = this.companyIds.get(orgId);
        if (!slug) {
          slug = (await this.prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { slug: true } })).slug;
          this.companyIds.set(orgId, slug);
        }
        return slug;
      },
    });
  }

  onModuleInit() {
    const { HUB_URL, HUB_API_KEY, HUB_RELAY_INTERVAL_MS, NODE_ENV } = env();
    if (!HUB_URL || !HUB_API_KEY) {
      this.logger.warn('HUB_URL / HUB_API_KEY absents : les événements restent dans la table outbox_events');
      return;
    }
    this.configure(new HubClient({ baseUrl: HUB_URL, apiKey: HUB_API_KEY }));
    if (NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), HUB_RELAY_INTERVAL_MS);
    this.logger.log(`Relais vers EasyHub actif (${HUB_URL})`);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  configure(client: HubClient | undefined) {
    this.relay.configure(client);
  }

  flush(): Promise<FlushReport> {
    return this.relay.flush();
  }

  status(organizationId: string) {
    return this.relay.status(organizationId);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.relay.drain();
      if (Date.now() - this.lastPurge > 3_600_000) {
        this.lastPurge = Date.now();
        await this.relay.purgePublished();
      }
    } catch (err) {
      this.logger.error(`relais : ${String(err)}`);
    } finally {
      this.running = false;
    }
  }
}
