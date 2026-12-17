import { Controller, Get, Module } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { APPS } from '@easy/contracts';
import { Ctx, RequirePermission, TenantContext } from '../../common/context';
import { HubRelayService } from './hub-relay.service';

/** Easy Suite link: what EasyStock publishes to the other applications, and whether it got through. */
@ApiTags('suite')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('suite')
export class SuiteController {
  constructor(private readonly relay: HubRelayService) {}

  @Get('status')
  @RequirePermission('settings.read')
  async status(@Ctx() ctx: TenantContext) {
    return { app: APPS.easystock, outbox: await this.relay.status(ctx.organizationId) };
  }
}

@Module({ controllers: [SuiteController], providers: [HubRelayService], exports: [HubRelayService] })
export class SuiteModule {}
