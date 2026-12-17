import { Controller, Get, Module, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { siteSchema, teamSchema } from '@easy/rh-shared';
import { z } from 'zod';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { AppError } from '../../common/errors';
import { ZBody } from '../../common/zod';
import { PrismaService } from '../../prisma';

/** Sites (ferme, station…) et équipes, avec leur chef d'équipe (compte EasyRH). */
@Controller()
export class OrgController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('sites')
  @RequirePermission('org.read')
  sites() {
    return this.prisma.site.findMany({ orderBy: { code: 'asc' }, include: { _count: { select: { employees: true, teams: true } } } });
  }

  @Post('sites')
  @RequirePermission('org.write')
  async createSite(@CurrentUser() u: AuthUser, @ZBody(siteSchema) body: z.infer<typeof siteSchema>) {
    const site = await this.prisma.site.create({ data: body });
    await this.audit.log(u, { action: 'site.created', entityType: 'Site', entityId: site.id });
    return site;
  }

  @Patch('sites/:id')
  @RequirePermission('org.write')
  async updateSite(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(siteSchema.partial()) body: Partial<z.infer<typeof siteSchema>>) {
    const site = await this.prisma.site.update({ where: { id }, data: body });
    await this.audit.log(u, { action: 'site.updated', entityType: 'Site', entityId: id, data: { fields: Object.keys(body) } });
    return site;
  }

  @Get('teams')
  @RequirePermission('org.read')
  teams(@CurrentUser() u: AuthUser) {
    return this.prisma.team.findMany({
      where: u.teamScoped ? { id: { in: u.teamIds } } : undefined,
      orderBy: { code: 'asc' },
      include: {
        site: { select: { id: true, code: true, name: true } },
        leader: { select: { id: true, fullName: true } },
        _count: { select: { employees: { where: { status: { not: 'LEFT' } } } } },
      },
    });
  }

  @Post('teams')
  @RequirePermission('org.write')
  async createTeam(@CurrentUser() u: AuthUser, @ZBody(teamSchema) body: z.infer<typeof teamSchema>) {
    await this.checkLeader(body.leaderUserId);
    const team = await this.prisma.team.create({ data: body });
    await this.audit.log(u, { action: 'team.created', entityType: 'Team', entityId: team.id });
    return team;
  }

  @Patch('teams/:id')
  @RequirePermission('org.write')
  async updateTeam(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(teamSchema.partial()) body: Partial<z.infer<typeof teamSchema>>) {
    await this.checkLeader(body.leaderUserId);
    const team = await this.prisma.team.update({ where: { id }, data: body });
    await this.audit.log(u, { action: 'team.updated', entityType: 'Team', entityId: id, data: { fields: Object.keys(body) } });
    return team;
  }

  /** Comptes pouvant encadrer une équipe (pour la liste déroulante). */
  @Get('leaders')
  @RequirePermission('org.write')
  leaders() {
    return this.prisma.user.findMany({ where: { role: 'CHEF_EQUIPE', isActive: true }, select: { id: true, fullName: true }, orderBy: { fullName: 'asc' } });
  }

  private async checkLeader(id?: string | null) {
    if (!id) return;
    const user = await this.prisma.user.findUnique({ where: { id }, select: { role: true, isActive: true } });
    if (!user || !user.isActive || user.role !== 'CHEF_EQUIPE') throw AppError.unprocessable('LEADER_NOT_CHEF');
  }
}

@Module({ controllers: [OrgController] })
export class OrgModule {}
