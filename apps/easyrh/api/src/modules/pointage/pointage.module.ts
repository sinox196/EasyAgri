import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { attendanceSettingsSchema, monthSchema, type AttendanceSettings } from '@easy/rh-shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, Public, RequirePermission } from '../../common/context';
import { AppError } from '../../common/errors';
import { ZBody } from '../../common/zod';
import { PointageService } from './pointage.service';

const clockSchema = z.object({
  label: z.string().trim().min(1).max(80),
  siteCode: z.string().trim().max(20).nullable().default(null),
  isActive: z.boolean(),
});
const newClockSchema = z.object({
  serialNumber: z.string().trim().min(4).max(40),
  label: z.string().trim().min(1).max(80),
  siteCode: z.string().trim().max(20).nullable().default(null),
});
const pinSchema = z.object({ clockPin: z.string().trim().max(20).nullable() });

@Controller('pointage')
export class PointageController {
  constructor(private readonly svc: PointageService) {}

  @Get('mois')
  @RequirePermission('pointage.read')
  month(@Query('month') month: string) {
    return this.svc.month(monthSchema.parse(month));
  }

  @Get('salaries/:id')
  @RequirePermission('pointage.read')
  employee(@Param('id', ParseUUIDPipe) id: string, @Query('month') month: string) {
    return this.svc.employeeMonth(id, monthSchema.parse(month));
  }

  @Put('salaries/:id/numero')
  @RequirePermission('pointage.manage')
  setPin(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(pinSchema) body: z.infer<typeof pinSchema>) {
    return this.svc.setEmployeePin(u, id, body.clockPin || null);
  }

  @Get('pointeuses')
  @RequirePermission('pointage.read')
  clocks() {
    return this.svc.clocks();
  }

  @Post('pointeuses')
  @RequirePermission('pointage.manage')
  createClock(@CurrentUser() u: AuthUser, @ZBody(newClockSchema) body: z.infer<typeof newClockSchema>) {
    return this.svc.createClock(u, body);
  }

  @Put('pointeuses/:id')
  @RequirePermission('pointage.manage')
  updateClock(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(clockSchema) body: z.infer<typeof clockSchema>) {
    return this.svc.updateClock(u, id, body);
  }

  @Get('reglages')
  @RequirePermission('pointage.read')
  settings() {
    return this.svc.settings();
  }

  @Put('reglages')
  @RequirePermission('pointage.manage')
  saveSettings(@CurrentUser() u: AuthUser, @ZBody(attendanceSettingsSchema) body: AttendanceSettings) {
    return this.svc.saveSettings(u, body);
  }

  /** Fichier de la clé USB (attlog.dat) ou export CSV, envoyé tel quel (application/octet-stream). */
  @Post('fichier/:mode')
  @HttpCode(200)
  @RequirePermission('pointage.manage')
  importFile(@CurrentUser() u: AuthUser, @Param('mode') mode: string, @Req() req: Request) {
    if (mode !== 'verifier' && mode !== 'importer') throw AppError.notFound();
    const body: unknown = req.body;
    if (!Buffer.isBuffer(body) || !body.length) throw AppError.unprocessable('FILE_REQUIRED');
    const raw = req.headers['x-file-name'];
    let name = Array.isArray(raw) ? raw[0] : raw;
    try {
      name = name ? decodeURIComponent(name) : undefined;
    } catch {
      /* nom illisible */
    }
    return this.svc.importFile(u, decodeText(body), (name ?? 'pointages').replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 120), mode === 'importer');
  }
}

/** UTF-8, sinon Windows-1252 (exports des anciens logiciels de pointage). */
function decodeText(b: Buffer): string {
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}

/**
 * Protocole « ADMS » (iclock) des pointeuses ZKTeco : la pointeuse appelle le serveur toutes les quelques
 * secondes et y dépose ses pointages. Sur la pointeuse : Menu → Communication → Serveur cloud / ADMS,
 * adresse du serveur et port 8107. Seules les pointeuses autorisées dans EasyRH & Paie sont lues ;
 * la passerelle n'ouvre ce port qu'au réseau de l'entreprise.
 *
 * Chemins fixés par la pointeuse : hors du préfixe /api/v1, sans compte utilisateur.
 */
@Controller('iclock')
@Public()
@SkipThrottle()
export class IclockController {
  constructor(private readonly svc: PointageService) {}

  /** Présentation (options=all) : la pointeuse demande ses réglages d'envoi. */
  @Get('cdata')
  async handshake(@Query() q: Record<string, string>, @Req() req: Request, @Res() res: Response) {
    const sn = String(q.SN ?? '');
    const clock = await this.svc.touchClock(sn, req.ip, q.pushver ? `push ${q.pushver}` : undefined);
    if (!clock) return text(res, 400, 'ERROR');
    if (q.options !== 'all') return text(res, 200, 'OK');
    // Stamp absent : la pointeuse renvoie tout ce qu'elle a en mémoire (doublons ignorés ici).
    const lines = [
      `GET OPTION FROM: ${sn}`,
      `ATTLOGStamp=${clock.isActive ? (clock.attStamp ?? '0') : '0'}`,
      'OPERLOGStamp=9999',
      'ATTPHOTOStamp=9999',
      'ErrorDelay=30',
      'Delay=10',
      'TransTimes=00:00;14:05',
      'TransInterval=1',
      'TransFlag=TransData AttLog',
      'TimeZone=1',
      'Realtime=1',
      'Encrypt=None',
    ];
    return text(res, 200, lines.join('\n'));
  }

  /** Dépôt des données : table=ATTLOG pour les pointages ; le reste est accusé sans être gardé. */
  @Post('cdata')
  async upload(@Query() q: Record<string, string>, @Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    const sn = String(q.SN ?? '');
    const clock = await this.svc.touchClock(sn, req.ip);
    if (!clock) return text(res, 400, 'ERROR');
    // Pointeuse pas encore autorisée : refus, elle garde ses pointages et les renverra une fois autorisée.
    if (!clock.isActive) return text(res, 403, 'ERROR: pointeuse non autorisée');
    const content = typeof body === 'string' ? body : Buffer.isBuffer(body) ? body.toString('utf8') : '';
    if (String(q.table ?? '').toUpperCase() !== 'ATTLOG') return text(res, 200, 'OK');
    const r = await this.svc.ingestAttlog(clock.id, content);
    await this.svc.saveStamp(clock.id, q.Stamp);
    return text(res, 200, `OK: ${r.received}`);
  }

  /** Demande de commandes : aucune (la pointeuse reste maîtresse de ses données). */
  @Get('getrequest')
  async getrequest(@Query('SN') sn: string, @Req() req: Request, @Res() res: Response) {
    await this.svc.touchClock(String(sn ?? ''), req.ip, req.query.INFO ? String(req.query.INFO).split(',')[0] : undefined);
    return text(res, 200, 'OK');
  }

  @Post('devicecmd')
  async devicecmd(@Query('SN') sn: string, @Req() req: Request, @Res() res: Response) {
    await this.svc.touchClock(String(sn ?? ''), req.ip);
    return text(res, 200, 'OK');
  }
}

function text(res: Response, status: number, body: string) {
  res.status(status).type('text/plain').send(body);
}

@Module({
  controllers: [PointageController, IclockController],
  providers: [PointageService],
  exports: [PointageService],
})
export class PointageModule {}
