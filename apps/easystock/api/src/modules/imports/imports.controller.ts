import { Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { ImportRegistry, ImportReport, UnknownImportError } from '@easy/import-kit';
import type { Request, Response } from 'express';
import { AuditService } from '../../common/audit.service';
import { Ctx, RequirePermission, TenantContext } from '../../common/context';
import { AppError } from '../../common/errors';

/** Jeton d'injection du registre des imports d'EasyStock. */
export const IMPORT_REGISTRY = Symbol('IMPORT_REGISTRY');

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Reprise des données d'un ancien logiciel (migration) : modèle Excel à remplir, vérification du
 * fichier sans rien écrire, puis import. Réservé aux administrateurs de l'organisation.
 */
@ApiTags('imports')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('imports')
export class ImportsController {
  constructor(
    @Inject(IMPORT_REGISTRY) private readonly registry: ImportRegistry<TenantContext>,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission('settings.update')
  list() {
    return { app: this.registry.appName, kinds: this.registry.list() };
  }

  @Get(':kind/modele')
  @RequirePermission('settings.update')
  async template(@Param('kind') kind: string, @Res() res: Response) {
    const t = await known(() => this.registry.template(kind));
    res.setHeader('Content-Type', XLSX);
    res.setHeader('Content-Disposition', `attachment; filename="${t.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(t.content);
  }

  /** Corps de la requête : le fichier tel quel (application/octet-stream), son nom dans l'en-tête X-File-Name. */
  @Post(':kind/:mode')
  @HttpCode(200)
  @RequirePermission('settings.update')
  async run(@Param('kind') kind: string, @Param('mode') mode: string, @Req() req: Request, @Ctx() ctx: TenantContext): Promise<ImportReport> {
    if (mode !== 'verifier' && mode !== 'importer') throw AppError.notFound();
    const body: unknown = req.body;
    if (!Buffer.isBuffer(body) || !body.length) throw AppError.unprocessable('FILE_REQUIRED');
    const fileName = fileNameOf(req.headers['x-file-name']);
    const report = await known(() => this.registry.run(kind, body, fileName, mode, ctx));
    if (report.committed)
      await this.audit.log(ctx, {
        action: `import.${kind}`,
        entityType: 'Import',
        data: { fileName, total: report.total, created: report.created, updated: report.updated, unchanged: report.unchanged },
      });
    return report;
  }
}

async function known<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof UnknownImportError) throw AppError.notFound({ kind: e.kind });
    throw e;
  }
}

function fileNameOf(h: string | string[] | undefined): string {
  let name = Array.isArray(h) ? h[0] : h;
  try {
    name = name ? decodeURIComponent(name) : undefined;
  } catch {
    /* nom illisible : on garde le brut */
  }
  return (name ?? 'fichier').replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 120);
}
