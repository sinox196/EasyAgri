import { Controller, Get, Injectable, Module, Param, Query, Res } from '@nestjs/common';
import { ACCOUNT_CLASSES, fromMillimes, periodQuery, toMillimes } from '@easy/compta-shared';
import type { Response } from 'express';
import { z } from 'zod';
import { RequirePermission } from '../../common/context';
import { toDate, toDay } from '../../common/dates';
import { AppError } from '../../common/errors';
import { ZQuery } from '../../common/zod';
import { PrismaService } from '../../prisma';

const m = (v: string | number | null | undefined) => toMillimes(Number(v ?? 0).toFixed(3));
const journalQuery = periodQuery.extend({ journal: z.string().max(4).optional() });

/** CSV pour Excel en français : séparateur « ; », virgule décimale, BOM UTF-8. */
function sendCsv(res: Response, filename: string, rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => {
    const s = v === null ? '' : typeof v === 'number' ? String(v) : /^-?\d+\.\d+$/.test(v) ? v.replace('.', ',') : v;
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send('\uFEFF' + rows.map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n');
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Balance générale : à-nouveau (avant `from`), mouvements de la période, solde de clôture ; totaux par classe. */
  async trialBalance(from: string, to: string) {
    if (from > to) throw AppError.unprocessable('PERIOD_INVALID');
    const rows = await this.prisma.$queryRawUnsafe<{ code: string; label: string; od: string; oc: string; pd: string; pc: string }[]>(
      `SELECT a.code, a.label,
              COALESCE(SUM(l.debit)  FILTER (WHERE e."entryDate" <  $1::date), 0)::text AS od,
              COALESCE(SUM(l.credit) FILTER (WHERE e."entryDate" <  $1::date), 0)::text AS oc,
              COALESCE(SUM(l.debit)  FILTER (WHERE e."entryDate" BETWEEN $1::date AND $2::date), 0)::text AS pd,
              COALESCE(SUM(l.credit) FILTER (WHERE e."entryDate" BETWEEN $1::date AND $2::date), 0)::text AS pc
         FROM accounts a
         JOIN entry_lines l ON l."accountCode" = a.code
         JOIN entries e ON e.id = l."entryId"
        WHERE e."entryDate" <= $2::date
        GROUP BY a.code, a.label
        ORDER BY a.code`,
      from,
      to,
    );
    const lines = rows.map((r) => {
      const opening = m(r.od) - m(r.oc);
      const closing = opening + m(r.pd) - m(r.pc);
      return { account: r.code, label: r.label, cls: r.code[0], opening: fromMillimes(opening), debit: fromMillimes(m(r.pd)), credit: fromMillimes(m(r.pc)), closing: fromMillimes(closing) };
    });
    const total = (xs: typeof lines) => ({
      opening: fromMillimes(xs.reduce((a, l) => a + m(l.opening), 0)),
      debit: fromMillimes(xs.reduce((a, l) => a + m(l.debit), 0)),
      credit: fromMillimes(xs.reduce((a, l) => a + m(l.credit), 0)),
      closing: fromMillimes(xs.reduce((a, l) => a + m(l.closing), 0)),
    });
    const classes = [...new Set(lines.map((l) => l.cls))].map((c) => ({ cls: c, label: ACCOUNT_CLASSES[c] ?? '', ...total(lines.filter((l) => l.cls === c)) }));
    const charges = lines.filter((l) => l.cls === '6').reduce((a, l) => a + m(l.debit) - m(l.credit), 0);
    const products = lines.filter((l) => l.cls === '7').reduce((a, l) => a + m(l.credit) - m(l.debit), 0);
    return { from, to, lines, classes, total: total(lines), result: { products: fromMillimes(products), charges: fromMillimes(charges), result: fromMillimes(products - charges) } };
  }

  /** Grand livre d'un compte : solde d'ouverture, lignes datées avec solde progressif. */
  async generalLedger(account: string, from: string, to: string) {
    const acc = await this.prisma.account.findUnique({ where: { code: account } });
    if (!acc) throw AppError.notFound();
    const before = await this.prisma.entryLine.aggregate({ where: { accountCode: account, entry: { entryDate: { lt: toDate(from) } } }, _sum: { debit: true, credit: true } });
    const lines = await this.prisma.entryLine.findMany({
      where: { accountCode: account, entry: { entryDate: { gte: toDate(from), lte: toDate(to) } } },
      include: { entry: { select: { id: true, number: true, journal: true, entryDate: true, label: true } } },
      orderBy: [{ entry: { entryDate: 'asc' } }, { entry: { number: 'asc' } }, { position: 'asc' }],
      take: 5000,
    });
    let bal = m(before._sum.debit?.toFixed(3)) - m(before._sum.credit?.toFixed(3));
    const opening = bal;
    const rows = lines.map((l) => {
      bal += m(l.debit.toFixed(3)) - m(l.credit.toFixed(3));
      return {
        entryId: l.entry.id,
        number: l.entry.number,
        journal: l.entry.journal,
        entryDate: toDay(l.entry.entryDate),
        label: l.label ?? l.entry.label,
        thirdParty: l.thirdParty,
        debit: l.debit.toFixed(3),
        credit: l.credit.toFixed(3),
        balance: fromMillimes(bal),
      };
    });
    return {
      account: { code: acc.code, label: acc.label, active: acc.active },
      from,
      to,
      opening: fromMillimes(opening),
      debit: fromMillimes(rows.reduce((a, r) => a + m(r.debit), 0)),
      credit: fromMillimes(rows.reduce((a, r) => a + m(r.credit), 0)),
      closing: fromMillimes(bal),
      lines: rows,
    };
  }

  async journalRows(from: string, to: string, journal?: string) {
    return this.prisma.entryLine.findMany({
      where: { entry: { entryDate: { gte: toDate(from), lte: toDate(to) }, ...(journal ? { journal } : {}) } },
      include: { entry: true, account: { select: { label: true } } },
      orderBy: [{ entry: { journal: 'asc' } }, { entry: { number: 'asc' } }, { position: 'asc' }],
      take: 50_000,
    });
  }
}

@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('trial-balance')
  @RequirePermission('ledger.read')
  trialBalance(@ZQuery(periodQuery) q: z.infer<typeof periodQuery>) {
    return this.reports.trialBalance(q.from, q.to);
  }

  @Get('trial-balance.csv')
  @RequirePermission('ledger.read')
  async trialBalanceCsv(@ZQuery(periodQuery) q: z.infer<typeof periodQuery>, @Res() res: Response) {
    const b = await this.reports.trialBalance(q.from, q.to);
    sendCsv(res, `balance_${q.from}_${q.to}.csv`, [
      ['Compte', 'Intitulé', 'À-nouveau', 'Débit', 'Crédit', 'Solde'],
      ...b.lines.map((l) => [l.account, l.label, l.opening, l.debit, l.credit, l.closing]),
      ['', 'Total', b.total.opening, b.total.debit, b.total.credit, b.total.closing],
    ]);
  }

  @Get('ledger/:account')
  @RequirePermission('ledger.read')
  ledger(@Param('account') account: string, @ZQuery(periodQuery) q: z.infer<typeof periodQuery>) {
    return this.reports.generalLedger(account, q.from, q.to);
  }

  @Get('journal.csv')
  @RequirePermission('ledger.read')
  async journalCsv(@ZQuery(journalQuery) q: z.infer<typeof journalQuery>, @Res() res: Response) {
    const rows = await this.reports.journalRows(q.from, q.to, q.journal);
    sendCsv(res, `journal${q.journal ? `_${q.journal}` : ''}_${q.from}_${q.to}.csv`, [
      ['Journal', 'Pièce', 'Date', 'Compte', 'Intitulé du compte', 'Libellé', 'Tiers', 'Débit', 'Crédit', 'Origine', 'Référence externe'],
      ...rows.map((l) => [l.entry.journal, l.entry.number, toDay(l.entry.entryDate), l.accountCode, l.account.label, l.label ?? l.entry.label, l.thirdParty, l.debit.toFixed(3), l.credit.toFixed(3), l.entry.sourceApp, l.entry.externalKey]),
    ]);
  }
}

@Module({ controllers: [ReportsController], providers: [ReportsService] })
export class ReportsModule {}
