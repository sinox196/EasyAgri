import { Controller, Delete, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  accountSchema,
  accountUpdate,
  entryListQuery,
  fromMillimes,
  lockSchema,
  manualEntrySchema,
  reverseSchema,
  ruleSchema,
  ruleUpdateSchema,
  toMillimes,
  type ManualEntryInput,
} from '@easy/compta-shared';
import { z } from 'zod';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { toDate, toDay, todayTunis } from '../../common/dates';
import { AppError } from '../../common/errors';
import { ZBody, ZQuery } from '../../common/zod';
import { Prisma, PrismaService, Tx } from '../../prisma';
import { postEntry, PostingError, resolveAccount } from './engine';
import { processDocument, publishStatus, type IncomingDocument } from './postings';

const m = (v: string | number) => toMillimes(Number(v).toFixed(3));
const ruleUpdate = ruleUpdateSchema;
const dismissSchema = z.object({ reason: z.string().trim().min(1).max(200) });
const resolveQuery = z.object({ operation: z.string().min(1), key: z.string().min(1).max(40), market: z.enum(['LOCAL', 'EXPORT']).optional(), day: z.iso.date().optional() });

type EntryRow = Prisma.EntryGetPayload<{ include: { lines: true; reversedBy: { select: { id: true; number: true } }; reversalOf: { select: { id: true; number: true } } } }>;

export function entryView(e: EntryRow) {
  return {
    id: e.id,
    journal: e.journal,
    number: e.number,
    entryDate: toDay(e.entryDate),
    label: e.label,
    reference: e.reference,
    origin: e.origin,
    sourceApp: e.sourceApp,
    externalKey: e.externalKey,
    total: e.totalDebit.toFixed(3),
    createdAt: e.createdAt,
    reversedBy: e.reversedBy,
    reversalOf: e.reversalOf,
    lines: [...e.lines]
      .sort((a, b) => a.position - b.position)
      .map((l) => ({ account: l.accountCode, label: l.label, debit: l.debit.toFixed(3), credit: l.credit.toFixed(3), thirdParty: l.thirdParty })),
  };
}
const entryInclude = { lines: true, reversedBy: { select: { id: true, number: true } }, reversalOf: { select: { id: true, number: true } } } as const;

@Injectable()
export class LedgerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ─────────── Plan comptable ───────────

  async accounts() {
    const [list, sums] = await Promise.all([
      this.prisma.account.findMany({ orderBy: { code: 'asc' } }),
      this.prisma.entryLine.groupBy({ by: ['accountCode'], _sum: { debit: true, credit: true }, _count: true }),
    ]);
    const by = new Map(sums.map((s) => [s.accountCode, s]));
    return list.map((a) => {
      const s = by.get(a.code);
      const d = s?._sum.debit?.toFixed(3) ?? '0.000';
      const c = s?._sum.credit?.toFixed(3) ?? '0.000';
      return { ...a, debit: d, credit: c, balance: fromMillimes(m(d) - m(c)), lines: s?._count ?? 0 };
    });
  }

  async createAccount(u: AuthUser, input: z.infer<typeof accountSchema>) {
    const a = await this.prisma.account.create({ data: input });
    await this.audit.log(u, { action: 'account.created', entityType: 'Account', entityId: a.code });
    return a;
  }

  async updateAccount(u: AuthUser, code: string, input: z.infer<typeof accountUpdate>) {
    const a = await this.prisma.account.update({ where: { code }, data: input });
    await this.audit.log(u, { action: 'account.updated', entityType: 'Account', entityId: code, data: { fields: Object.keys(input) } });
    return a;
  }

  // ─────────── Règles d'imputation ───────────

  async rules() {
    const list = await this.prisma.imputationRule.findMany({ orderBy: [{ operation: 'asc' }, { priority: 'desc' }, { key: 'asc' }], include: { account: true } });
    return list.map((r) => ({ ...r, validFrom: toDay(r.validFrom), validTo: toDay(r.validTo), accountLabel: r.account.label, account: undefined }));
  }

  private ruleData(input: z.infer<typeof ruleUpdateSchema>) {
    const { account, validFrom, validTo, market, ...rest } = input;
    return {
      ...rest,
      ...(account !== undefined ? { accountCode: account } : {}),
      ...(market !== undefined ? { market } : {}),
      ...(validFrom !== undefined ? { validFrom: validFrom ? toDate(validFrom) : null } : {}),
      ...(validTo !== undefined ? { validTo: validTo ? toDate(validTo) : null } : {}),
    };
  }

  async createRule(u: AuthUser, input: z.infer<typeof ruleSchema>) {
    if (!(await this.prisma.account.findUnique({ where: { code: input.account } }))) throw AppError.unprocessable('ACCOUNT_UNKNOWN');
    const r = await this.prisma.imputationRule.create({ data: this.ruleData(input) as Prisma.ImputationRuleUncheckedCreateInput });
    await this.audit.log(u, { action: 'rule.created', entityType: 'ImputationRule', entityId: r.id, data: { operation: r.operation, key: r.key, account: r.accountCode } });
    return r;
  }

  async updateRule(u: AuthUser, id: string, input: z.infer<typeof ruleUpdate>) {
    if (input.account && !(await this.prisma.account.findUnique({ where: { code: input.account } }))) throw AppError.unprocessable('ACCOUNT_UNKNOWN');
    const r = await this.prisma.imputationRule.update({ where: { id }, data: this.ruleData(input) });
    await this.audit.log(u, { action: 'rule.updated', entityType: 'ImputationRule', entityId: id, data: { fields: Object.keys(input) } });
    return r;
  }

  /** « Tester » une règle : quel compte serait retenu aujourd'hui (ou pourquoi aucun). */
  async resolve(q: z.infer<typeof resolveQuery>) {
    try {
      const account = await resolveAccount(this.prisma as unknown as Tx, q.operation, q.key, q.market ?? null, q.day ?? todayTunis());
      return { ok: true, account };
    } catch (e) {
      if (e instanceof PostingError) return { ok: false, code: e.code, message: e.message };
      throw e;
    }
  }

  // ─────────── Écritures ───────────

  async entries(q: z.infer<typeof entryListQuery>) {
    const list = await this.prisma.entry.findMany({
      where: {
        ...(q.journal ? { journal: q.journal } : {}),
        ...(q.from || q.to ? { entryDate: { ...(q.from ? { gte: toDate(q.from) } : {}), ...(q.to ? { lte: toDate(q.to) } : {}) } } : {}),
        ...(q.q
          ? { OR: [{ number: { contains: q.q, mode: 'insensitive' } }, { label: { contains: q.q, mode: 'insensitive' } }, { reference: { contains: q.q, mode: 'insensitive' } }, { lines: { some: { accountCode: { startsWith: q.q } } } }] }
          : {}),
      },
      orderBy: [{ entryDate: 'desc' }, { number: 'desc' }],
      take: 500,
      include: entryInclude,
    });
    return list.map(entryView);
  }

  async entry(id: string) {
    const e = await this.prisma.entry.findUnique({ where: { id }, include: entryInclude });
    if (!e) throw AppError.notFound();
    const anomaly = e.externalKey ? await this.prisma.anomaly.findFirst({ where: { entryId: e.id } }) : null;
    const [receivable, payment] = await Promise.all([
      this.prisma.receivable.findFirst({ where: { entryId: e.id }, select: { invoiceNumber: true } }),
      this.prisma.payment.findFirst({ where: { entryId: e.id }, select: { invoiceNumber: true } }),
    ]);
    return {
      ...entryView(e),
      resolvedAnomaly: anomaly ? { id: anomaly.id, code: anomaly.code, attempts: anomaly.attempts } : null,
      invoice: receivable?.invoiceNumber ?? null,
      paymentOf: payment?.invoiceNumber ?? null,
    };
  }

  /** Saisie manuelle : banque et opérations diverses uniquement (les autres journaux viennent des logiciels). */
  async createManual(u: AuthUser, input: ManualEntryInput) {
    if (!['OD', 'BQ'].includes(input.journal)) throw AppError.unprocessable('JOURNAL_RESERVED');
    const r = await this.prisma.tx(async (tx) => {
      try {
        return await postEntry(tx, {
          journal: input.journal,
          entryDate: input.entryDate,
          label: input.label,
          reference: input.reference,
          origin: 'MANUAL',
          sourceApp: 'easycompta',
          createdById: u.userId,
          lines: input.lines.map((l) => ({ account: l.account, label: l.label, debit: m(l.debit), credit: m(l.credit), thirdParty: l.thirdParty })),
        });
      } catch (e) {
        if (e instanceof PostingError) throw AppError.unprocessable(e.code, { message: e.message, ...e.details });
        throw e;
      }
    });
    await this.audit.log(u, { action: 'entry.created', entityType: 'Entry', entityId: r.id, data: { number: r.number } });
    return this.entry(r.id);
  }

  /**
   * Contrepassation : nouvelle pièce aux lignes inversées, liée à l'originale (une seule fois). Une facture
   * contrepassée libère sa clé : EasyAgri voit le rejet et le document peut être repris. Un encaissement
   * contrepassé est retiré de la facture et EasyAgri en est informé (montant négatif).
   */
  async reverse(u: AuthUser, id: string, input: z.infer<typeof reverseSchema>) {
    const r = await this.prisma.tx(async (tx) => {
      const e = await tx.entry.findUnique({ where: { id }, include: { lines: true, reversedBy: true } });
      if (!e) throw AppError.notFound();
      if (e.reversedBy) throw AppError.conflict('ALREADY_REVERSED');
      if (e.origin === 'REVERSAL') throw AppError.conflict('CANNOT_REVERSE_REVERSAL');
      if (input.entryDate < toDay(e.entryDate)!) throw AppError.unprocessable('REVERSAL_BEFORE_ORIGINAL');
      // Une facture a sa pièce ; les créances reprises de l'ancien logiciel partagent celle des à-nouveaux.
      const receivables = await tx.receivable.findMany({ where: { entryId: e.id }, include: { payments: true } });
      if (receivables.some((r) => r.payments.length)) throw AppError.conflict('RECEIVABLE_HAS_PAYMENTS');
      let posted;
      try {
        posted = await postEntry(tx, {
          journal: e.journal,
          entryDate: input.entryDate,
          label: `Contrepassation ${e.number} — ${input.reason}`,
          reference: e.number,
          origin: 'REVERSAL',
          sourceApp: 'easycompta',
          reversalOfId: e.id,
          createdById: u.userId,
          lines: [...e.lines].sort((a, b) => a.position - b.position).map((l) => ({ account: l.accountCode, label: l.label, debit: m(l.credit.toFixed(3)), credit: m(l.debit.toFixed(3)), thirdParty: l.thirdParty })),
        });
      } catch (err) {
        if (err instanceof PostingError) throw AppError.unprocessable(err.code, { message: err.message });
        throw err;
      }
      if (receivables.length) await tx.receivable.deleteMany({ where: { entryId: e.id } });
      if (e.externalKey && e.origin === 'AUTO') await publishStatus(tx, { sourceApp: e.sourceApp, externalKey: e.externalKey }, { status: 'REJECTED', reason: `Pièce ${e.number} contrepassée : ${input.reason}` });
      const payment = await tx.payment.findFirst({ where: { entryId: e.id }, include: { receivable: true } });
      if (payment) await this.undoPayment(tx, payment);
      return posted;
    });
    await this.audit.log(u, { action: 'entry.reversed', entityType: 'Entry', entityId: id, data: { reversal: r.number, reason: input.reason } });
    return this.entry(r.id);
  }

  private async undoPayment(tx: Tx, p: Prisma.PaymentGetPayload<{ include: { receivable: true } }>) {
    const rc = p.receivable;
    const paid = m(rc.paidCurrency.toFixed(3)) - m(p.amount.toFixed(3));
    const settled = m(rc.settledTnd.toFixed(3)) - (m(p.amountTnd.toFixed(3)) - m(p.fxDifference.toFixed(3)));
    await tx.receivable.update({ where: { invoiceNumber: rc.invoiceNumber }, data: { paidCurrency: fromMillimes(paid), settledTnd: fromMillimes(settled), fullyPaid: false } });
    await tx.payment.delete({ where: { id: p.id } });
    const { enqueueSuiteEvent } = await import('@easy/suite-node');
    await enqueueSuiteEvent(tx as never, {
      topic: 'compta.payment.matched',
      version: 1,
      subject: `invoice:${rc.invoiceNumber}`,
      payload: { invoiceNumber: rc.invoiceNumber, amount: fromMillimes(-m(p.amount.toFixed(3))), currency: rc.currency, amountTnd: fromMillimes(-m(p.amountTnd.toFixed(3))), paidOn: toDay(p.paidOn), fullyPaid: false },
      actorId: null,
      occurredAt: new Date(),
    });
  }

  // ─────────── Clôture mensuelle ───────────

  async periods() {
    const [locked, months, open] = await Promise.all([
      this.prisma.lockedMonth.findMany({ orderBy: { month: 'desc' } }),
      this.prisma.$queryRawUnsafe<{ month: string; entries: number; total: string }[]>(
        `SELECT to_char("entryDate", 'YYYY-MM') AS month, COUNT(*)::int AS entries, SUM("totalDebit")::text AS total FROM entries GROUP BY 1 ORDER BY 1 DESC LIMIT 36`,
      ),
      this.prisma.$queryRawUnsafe<{ month: string; n: number }[]>(
        `SELECT to_char("documentDate", 'YYYY-MM') AS month, COUNT(*)::int AS n FROM anomalies WHERE status = 'OPEN' GROUP BY 1`,
      ),
    ]);
    const lockedBy = new Map(locked.map((l) => [l.month, l]));
    const openBy = new Map(open.map((o) => [o.month, o.n]));
    const all = new Set([...months.map((x) => x.month), ...locked.map((l) => l.month), ...open.map((o) => o.month), todayTunis().slice(0, 7)]);
    return [...all]
      .sort()
      .reverse()
      .map((month) => {
        const row = months.find((x) => x.month === month);
        return { month, entries: row?.entries ?? 0, total: Number(row?.total ?? 0).toFixed(3), locked: lockedBy.has(month), lockedAt: lockedBy.get(month)?.lockedAt ?? null, openAnomalies: openBy.get(month) ?? 0 };
      });
  }

  async lock(u: AuthUser, month: string) {
    const open = await this.prisma.$queryRawUnsafe<{ n: number }[]>(
      `SELECT COUNT(*)::int AS n FROM anomalies WHERE status = 'OPEN' AND to_char("documentDate", 'YYYY-MM') <= $1`,
      month,
    );
    if (open[0].n > 0) throw AppError.conflict('ANOMALIES_OPEN', { count: open[0].n });
    if (month >= todayTunis().slice(0, 7)) throw AppError.unprocessable('MONTH_NOT_OVER');
    await this.prisma.lockedMonth.upsert({ where: { month }, create: { month, lockedById: u.userId }, update: {} });
    await this.audit.log(u, { action: 'period.locked', entityType: 'Period', entityId: month });
    return this.periods();
  }

  async unlock(u: AuthUser, month: string) {
    await this.prisma.lockedMonth.deleteMany({ where: { month } });
    await this.audit.log(u, { action: 'period.unlocked', entityType: 'Period', entityId: month });
    return this.periods();
  }

  // ─────────── Anomalies ───────────

  async anomalies(status?: string) {
    const list = await this.prisma.anomaly.findMany({
      where: status && ['OPEN', 'RESOLVED', 'DISMISSED'].includes(status) ? { status: status as 'OPEN' } : {},
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      take: 300,
    });
    const entries = await this.prisma.entry.findMany({ where: { id: { in: list.map((a) => a.entryId).filter((x): x is string => !!x) } }, select: { id: true, number: true } });
    return list.map((a) => ({ ...a, entry: entries.find((e) => e.id === a.entryId) ?? null }));
  }

  /** Retraite une anomalie après correction (règle ajoutée, compte réactivé, mois rouvert, pièce contrepassée). */
  async retry(u: AuthUser, id: string) {
    const r = await this.prisma.tx(async (tx) => {
      const a = await tx.anomaly.findUnique({ where: { id } });
      if (!a) throw AppError.notFound();
      if (a.status !== 'OPEN') throw AppError.conflict('ANOMALY_CLOSED');
      const doc: IncomingDocument = { sourceApp: a.sourceApp, topic: a.topic, externalKey: a.externalKey, payload: a.payload, occurredAt: a.occurredAt.toISOString() };
      return processDocument(tx, doc, u.userId);
    });
    await this.audit.log(u, { action: 'anomaly.retried', entityType: 'Anomaly', entityId: id, data: { result: r.status } });
    return r;
  }

  async retryAll(u: AuthUser) {
    const open = await this.prisma.anomaly.findMany({ where: { status: 'OPEN' }, orderBy: { occurredAt: 'asc' }, select: { id: true } });
    let posted = 0;
    for (const a of open) if ((await this.retry(u, a.id)).status === 'POSTED') posted++;
    return { tried: open.length, posted, remaining: open.length - posted };
  }

  async dismiss(u: AuthUser, id: string, reason: string) {
    const a = await this.prisma.anomaly.findUnique({ where: { id } });
    if (!a) throw AppError.notFound();
    if (a.status !== 'OPEN') throw AppError.conflict('ANOMALY_CLOSED');
    await this.prisma.anomaly.update({ where: { id }, data: { status: 'DISMISSED', resolvedAt: new Date(), resolvedById: u.userId, message: `${a.message} — classée : ${reason}` } });
    await this.audit.log(u, { action: 'anomaly.dismissed', entityType: 'Anomaly', entityId: id, data: { reason } });
    return { ok: true };
  }
}

@Controller()
export class LedgerController {
  constructor(private readonly ledger: LedgerService) {}

  @Get('accounts')
  @RequirePermission('ledger.read')
  accounts() {
    return this.ledger.accounts();
  }

  @Post('accounts')
  @RequirePermission('rules.manage')
  createAccount(@CurrentUser() u: AuthUser, @ZBody(accountSchema) body: z.infer<typeof accountSchema>) {
    return this.ledger.createAccount(u, body);
  }

  @Patch('accounts/:code')
  @RequirePermission('rules.manage')
  updateAccount(@CurrentUser() u: AuthUser, @Param('code') code: string, @ZBody(accountUpdate) body: z.infer<typeof accountUpdate>) {
    return this.ledger.updateAccount(u, code, body);
  }

  @Get('rules')
  @RequirePermission('ledger.read')
  rules() {
    return this.ledger.rules();
  }

  @Get('rules/resolve')
  @RequirePermission('ledger.read')
  resolve(@ZQuery(resolveQuery) q: z.infer<typeof resolveQuery>) {
    return this.ledger.resolve(q);
  }

  @Post('rules')
  @RequirePermission('rules.manage')
  createRule(@CurrentUser() u: AuthUser, @ZBody(ruleSchema) body: z.infer<typeof ruleSchema>) {
    return this.ledger.createRule(u, body);
  }

  @Patch('rules/:id')
  @RequirePermission('rules.manage')
  updateRule(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(ruleUpdate) body: z.infer<typeof ruleUpdate>) {
    return this.ledger.updateRule(u, id, body);
  }

  @Get('entries')
  @RequirePermission('ledger.read')
  entries(@ZQuery(entryListQuery) q: z.infer<typeof entryListQuery>) {
    return this.ledger.entries(q);
  }

  @Get('entries/:id')
  @RequirePermission('ledger.read')
  entry(@Param('id', ParseUUIDPipe) id: string) {
    return this.ledger.entry(id);
  }

  @Post('entries')
  @RequirePermission('entries.write')
  create(@CurrentUser() u: AuthUser, @ZBody(manualEntrySchema) body: ManualEntryInput) {
    return this.ledger.createManual(u, body);
  }

  @Post('entries/:id/reverse')
  @RequirePermission('entries.write')
  reverse(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(reverseSchema) body: z.infer<typeof reverseSchema>) {
    return this.ledger.reverse(u, id, body);
  }

  @Get('periods')
  @RequirePermission('ledger.read')
  periods() {
    return this.ledger.periods();
  }

  @Post('periods/lock')
  @RequirePermission('periods.close')
  lock(@CurrentUser() u: AuthUser, @ZBody(lockSchema) body: z.infer<typeof lockSchema>) {
    return this.ledger.lock(u, body.month);
  }

  @Delete('periods/lock/:month')
  @RequirePermission('periods.close')
  unlock(@CurrentUser() u: AuthUser, @Param('month') month: string) {
    if (!/^\d{4}-\d{2}$/.test(month)) throw AppError.notFound();
    return this.ledger.unlock(u, month);
  }

  @Get('anomalies')
  @RequirePermission('ledger.read')
  anomalies(@Query('status') status?: string) {
    return this.ledger.anomalies(status);
  }

  @Post('anomalies/retry')
  @RequirePermission('anomalies.resolve')
  retryAll(@CurrentUser() u: AuthUser) {
    return this.ledger.retryAll(u);
  }

  @Post('anomalies/:id/retry')
  @RequirePermission('anomalies.resolve')
  retry(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.ledger.retry(u, id);
  }

  @Post('anomalies/:id/dismiss')
  @RequirePermission('anomalies.resolve')
  dismiss(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(dismissSchema) body: z.infer<typeof dismissSchema>) {
    return this.ledger.dismiss(u, id, body.reason);
  }
}

@Module({ controllers: [LedgerController], providers: [LedgerService], exports: [LedgerService] })
export class LedgerModule {}
