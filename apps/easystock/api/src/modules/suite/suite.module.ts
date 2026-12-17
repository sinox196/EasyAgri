import { Controller, Get, HttpCode, Module, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { APPS, topicsFor } from '@easy/contracts';
import { Ctx, RequirePermission, TenantContext } from '../../common/context';
import { HubInboxService } from './hub-inbox.service';
import { HubRelayService } from './hub-relay.service';

/** Easy Suite link: what EasyStock publishes to the other applications, and whether it got through. */
@ApiTags('suite')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('suite')
export class SuiteController {
  constructor(
    private readonly relay: HubRelayService,
    private readonly hubInbox: HubInboxService,
  ) {}

  @Get('status')
  @RequirePermission('settings.read')
  async status(@Ctx() ctx: TenantContext) {
    return { app: APPS.easystock, receives: topicsFor('easystock'), outbox: await this.relay.status(ctx.organizationId), inbox: await this.hubInbox.inbox.status() };
  }

  /** Sends what is waiting and reads what EasyHub holds for EasyStock, without waiting for the timers. */
  @Post('sync')
  @HttpCode(200)
  @RequirePermission('settings.update')
  async sync() {
    const sent = await this.relay.flush();
    const received = await this.hubInbox.drain();
    return { sent, received };
  }

  /** Replays received events that failed (e.g. warehouse or product created since). */
  @Post('retry')
  @HttpCode(200)
  @RequirePermission('settings.update')
  retry() {
    return this.hubInbox.inbox.retryFailed();
  }
}

@Module({ controllers: [SuiteController], providers: [HubRelayService, HubInboxService], exports: [HubRelayService, HubInboxService] })
export class SuiteModule {}
