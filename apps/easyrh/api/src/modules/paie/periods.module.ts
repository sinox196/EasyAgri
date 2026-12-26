import { Controller, Get, Header, Module, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Res } from '@nestjs/common';
import { approveSchema, createPeriodSchema, reopenSchema, variablesInputSchema, type PayVariables } from '@easy/rh-shared';
import type { Response } from 'express';
import { z } from 'zod';
import { PointageModule } from '../pointage/pointage.module';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { ZBody } from '../../common/zod';
import { BaremeModule } from './bareme.module';
import { PaieDashboardModule } from './dashboard.module';
import { PayEmployeesModule } from './employees.module';
import { ExportsService } from './exports';
import { PeriodsService } from './periods.service';

const batchSchema = z.object({
  revision: z.iso.datetime(),
  rows: z.array(z.object({
    employeeId: z.uuid(),
    revision: z.iso.datetime(),
    variables: variablesInputSchema,
  })).min(1).max(200),
}).refine((x) => new Set(x.rows.map((r) => r.employeeId.toLowerCase())).size === x.rows.length, 'Salarié en double');

function sendCsv(res: Response, f: { filename: string; body: string }) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(f.body);
}

@Controller('paie')
export class PeriodsController {
  constructor(
    private readonly periods: PeriodsService,
    private readonly exports: ExportsService,
  ) {}

  @Get('periods')
  @RequirePermission('periods.read')
  list() {
    return this.periods.list();
  }

  @Post('periods')
  @RequirePermission('periods.prepare')
  create(@CurrentUser() u: AuthUser, @ZBody(createPeriodSchema) body: z.infer<typeof createPeriodSchema>) {
    return this.periods.create(u, body.month);
  }

  @Get('periods/:id')
  @RequirePermission('periods.read')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.periods.get(id);
  }

  @Post('periods/:id/import-work')
  @RequirePermission('periods.prepare')
  importWork(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.periods.importWork(u, id);
  }

  @Put('periods/:id/variables')
  @RequirePermission('periods.prepare')
  saveBatch(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(batchSchema) body: z.infer<typeof batchSchema>,
  ) {
    return this.periods.saveBatch(u, id, body);
  }

  @Put('periods/:id/variables/:employeeId')
  @RequirePermission('periods.prepare')
  setVariables(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @ZBody(variablesInputSchema) body: PayVariables,
  ) {
    return this.periods.setVariables(u, id, employeeId, body);
  }

  @Post('periods/:id/calculate')
  @RequirePermission('periods.prepare')
  calculate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.periods.calculate(u, id);
  }

  @Post('periods/:id/prepare')
  @RequirePermission('periods.prepare')
  prepare(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.periods.prepare(u, id);
  }

  @Post('periods/:id/reopen')
  @RequirePermission('periods.prepare')
  reopen(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(reopenSchema) body: z.infer<typeof reopenSchema>) {
    return this.periods.reopen(u, id, body.reason);
  }

  @Post('periods/:id/approve')
  @RequirePermission('periods.approve')
  approve(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(approveSchema) _body: z.infer<typeof approveSchema>) {
    return this.periods.approve(u, id);
  }

  @Get('periods/:id/payslips')
  @RequirePermission('payslips.read')
  payslips(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.periods.payslips(u, id);
  }

  @Get('periods/:id/payslips/:employeeId')
  @RequirePermission('payslips.read')
  payslip(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('employeeId', ParseUUIDPipe) employeeId: string) {
    return this.periods.payslip(u, id, employeeId);
  }

  @Get('periods/:id/export/livre')
  @RequirePermission('exports.read')
  @Header('X-Content-Type-Options', 'nosniff')
  async livre(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    sendCsv(res, await this.exports.livre(u, id));
  }

  @Get('periods/:id/export/virements')
  @RequirePermission('exports.read')
  async virements(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    sendCsv(res, await this.exports.virements(u, id));
  }

  @Get('declarations/cnss/:year/:quarter')
  @RequirePermission('exports.read')
  async cnss(@CurrentUser() u: AuthUser, @Param('year', ParseIntPipe) year: number, @Param('quarter', ParseIntPipe) quarter: number, @Res() res: Response) {
    sendCsv(res, await this.exports.cnss(u, year, quarter));
  }
}

@Module({ imports: [BaremeModule, PointageModule], controllers: [PeriodsController], providers: [PeriodsService, ExportsService], exports: [PeriodsService] })
export class PeriodsModule {}

/** La paie dans EasyRH : fiches, grille, barème, périodes, bulletins, états. */
@Module({ imports: [BaremeModule, PayEmployeesModule, PeriodsModule, PaieDashboardModule] })
export class PaieModule {}
