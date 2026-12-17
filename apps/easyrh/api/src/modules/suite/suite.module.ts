import { Controller, Get, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { APPS, HubClient } from '@easy/contracts';
import { OutboxRelay, type FlushReport } from '@easy/suite-node';
import { env } from '../../config/env';
import { RequirePermission } from '../../common/context';
import { PrismaService } from '../../prisma';

/** Relais outbox → EasyHub (logique commune dans @easy/suite-node). EasyRH est mono-société : COMPANY_ID. */
@Injectable()
export class HubRelayService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('HubRelay');
  private timer?: NodeJS.Timeout;
  private running = false;
  private lastPurge = 0;
  readonly relay: OutboxRelay;

  constructor(prisma: PrismaService) {
    this.relay = new OutboxRelay({ db: prisma, source: 'easyrh', logger: this.logger, companyIdFor: () => env().COMPANY_ID });
  }

  onModuleInit() {
    const { HUB_URL, HUB_API_KEY, HUB_RELAY_INTERVAL_MS, NODE_ENV } = env();
    if (!HUB_URL || !HUB_API_KEY) {
      this.logger.warn('HUB_URL / HUB_API_KEY absents : les événements restent dans la table outbox_events');
      return;
    }
    this.relay.configure(new HubClient({ baseUrl: HUB_URL, apiKey: HUB_API_KEY }));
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

@Controller('suite')
export class SuiteController {
  constructor(private readonly hub: HubRelayService) {}

  @Get('status')
  @RequirePermission('users.manage')
  async status() {
    return { app: APPS.easyrh, companyId: env().COMPANY_ID, outbox: await this.hub.relay.status() };
  }
}

@Module({ controllers: [SuiteController], providers: [HubRelayService], exports: [HubRelayService] })
export class SuiteModule {}
