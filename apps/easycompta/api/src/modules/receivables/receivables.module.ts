import { Controller, Get, Injectable, Module, Param, Patch, Post } from '@nestjs/common';
import { customerUpdateSchema, fromMillimes, paymentSchema, toMillimes } from '@easy/compta-shared';
import { enqueueSuiteEvent } from '@easy/suite-node';
import { z } from 'zod';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { toDate, toDay, todayTunis } from '../../common/dates';
import { AppError } from '../../common/errors';
import { ZBody } from '../../common/zod';
import { Prisma, PrismaService } from '../../prisma';
import { postEntry, PostingError, resolveAccount } from '../ledger/engine';
import { toTnd } from '../ledger/postings';

const m = (v: string | number) => toMillimes(Number(v).toFixed(3));
type Row = Prisma.ReceivableGetPayload<{ include: { payments: true } }>;

const daysBetween = (a: string, b: string) => Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86_400_000);

export function receivableView(r: Row, names: Map<string, string>, today = todayTunis()) {
  const due = toDay(r.dueOn)!;
  const remainingTnd = m(r.totalTnd.toFixed(3)) - m(r.settledTnd.toFixed(3));
  const late = r.fullyPaid ? 0 : Math.max(daysBetween(due, today), 0);
  return {
    invoiceNumber: r.invoiceNumber,
    customerCode: r.customerCode,
    customerName: names.get(r.customerCode) ?? r.customerCode,
    market: r.market,
    currency: r.currency,
    exchangeRate: r.exchangeRate.toFixed(6),
    issuedOn: toDay(r.issuedOn),
    dueOn: due,
    totalCurrency: r.totalCurrency.toFixed(3),
    totalTnd: r.totalTnd.toFixed(3),
    paidCurrency: r.paidCurrency.toFixed(3),
    remainingCurrency: fromMillimes(m(r.totalCurrency.toFixed(3)) - m(r.paidCurrency.toFixed(3))),
    remainingTnd: fromMillimes(remainingTnd),
    fullyPaid: r.fullyPaid,
    daysLate: late,
    bucket: r.fullyPaid ? 'PAID' : late === 0 ? 'NOT_DUE' : late <= 30 ? 'D30' : late <= 60 ? 'D60' : late <= 90 ? 'D90' : 'D90P',
    payments: r.payments
      .sort((a, b) => a.paidOn.getTime() - b.paidOn.getTime())
      .map((p) => ({ id: p.id, paidOn: toDay(p.paidOn), amount: p.amount.toFixed(3), exchangeRate: p.exchangeRate.toFixed(6), amountTnd: p.amountTnd.toFixed(3), fxDifference: p.fxDifference.toFixed(3), treasury: p.treasury, reference: p.reference, entryId: p.entryId })),
  };
}

@Injectable()
export class ReceivablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async names() {
    return new Map((await this.prisma.customer.findMany()).map((c) => [c.code, c.name]));
  }

  /** Créances avec balance âgée (non échu, 1-30, 31-60, 61-90, plus de 90 jours), en dinars. */
  async list() {
    const [rows, names] = await Promise.all([this.prisma.receivable.findMany({ include: { payments: true }, orderBy: [{ fullyPaid: 'asc' }, { dueOn: 'asc' }] }), this.names()]);
    const items = rows.map((r) => receivableView(r, names));
    const open = items.filter((i) => !i.fullyPaid);
    const buckets = ['NOT_DUE', 'D30', 'D60', 'D90', 'D90P'].map((b) => ({ bucket: b, tnd: fromMillimes(open.filter((i) => i.bucket === b).reduce((a, i) => a + m(i.remainingTnd), 0)) }));
    const byCustomer = [...new Set(open.map((i) => i.customerCode))].map((code) => {
      const mine = open.filter((i) => i.customerCode === code);
      return { code, name: names.get(code) ?? code, invoices: mine.length, tnd: fromMillimes(mine.reduce((a, i) => a + m(i.remainingTnd), 0)), overdueTnd: fromMillimes(mine.filter((i) => i.daysLate > 0).reduce((a, i) => a + m(i.remainingTnd), 0)) };
    });
    return { items, buckets, byCustomer: byCustomer.sort((a, b) => m(b.tnd) - m(a.tnd)), totalTnd: fromMillimes(open.reduce((a, i) => a + m(i.remainingTnd), 0)) };
  }

  async get(number: string) {
    const r = await this.prisma.receivable.findUnique({ where: { invoiceNumber: number }, include: { payments: true } });
    if (!r) throw AppError.notFound();
    return receivableView(r, await this.names());
  }

  async customers() {
    const [list, open] = await Promise.all([
      this.prisma.customer.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.receivable.groupBy({ by: ['customerCode'], where: { fullyPaid: false }, _sum: { totalTnd: true, settledTnd: true }, _count: true }),
    ]);
    return list.map((c) => {
      const o = open.find((x) => x.customerCode === c.code);
      return { ...c, openInvoices: o?._count ?? 0, balanceTnd: fromMillimes(m(o?._sum.totalTnd?.toFixed(3) ?? 0) - m(o?._sum.settledTnd?.toFixed(3) ?? 0)) };
    });
  }

  async renameCustomer(u: AuthUser, code: string, name: string) {
    const c = await this.prisma.customer.update({ where: { code }, data: { name } });
    await this.audit.log(u, { action: 'customer.renamed', entityType: 'Customer', entityId: code });
    return c;
  }

  /**
   * Encaissement : D trésorerie (montant × cours du jour) / C client (valeur d'origine de la part réglée) ;
   * l'écart est une perte ou un gain de change. Le dernier règlement solde exactement la créance.
   * EasyAgri reçoit `compta.payment.matched` et met à jour sa facture.
   */
  async pay(u: AuthUser, input: z.infer<typeof paymentSchema>) {
    const r = await this.prisma.tx(async (tx) => {
      const rc = await tx.receivable.findUnique({ where: { invoiceNumber: input.invoiceNumber } });
      if (!rc) throw AppError.notFound('UNKNOWN_INVOICE');
      if (rc.fullyPaid) throw AppError.conflict('ALREADY_PAID');
      if (input.paidOn < toDay(rc.issuedOn)!) throw AppError.unprocessable('PAYMENT_BEFORE_INVOICE');
      if (rc.currency === 'TND' && Number(input.exchangeRate) !== 1) throw AppError.unprocessable('RATE_TND_MUST_BE_1');
      const amount = m(input.amount);
      const remaining = m(rc.totalCurrency.toFixed(3)) - m(rc.paidCurrency.toFixed(3));
      if (amount > remaining) throw AppError.unprocessable('OVERPAYMENT', { remaining: fromMillimes(remaining) });
      const full = amount === remaining;
      const rateU = Math.round(Number(input.exchangeRate) * 1_000_000);
      const origU = Math.round(Number(rc.exchangeRate) * 1_000_000);
      const received = toTnd(amount, rateU);
      const relieved = full ? m(rc.totalTnd.toFixed(3)) - m(rc.settledTnd.toFixed(3)) : toTnd(amount, origU);
      const fx = received - relieved;
      let posted;
      try {
        const day = input.paidOn;
        const bank = await resolveAccount(tx, 'BANK', input.treasury, null, day);
        const customer = await resolveAccount(tx, 'CUSTOMER', rc.customerCode, rc.market, day);
        const lines = [
          { account: bank, label: `Règlement ${rc.invoiceNumber}${rc.currency !== 'TND' ? ` ${input.amount} ${rc.currency} à ${Number(input.exchangeRate)}` : ''}`, debit: received, credit: 0 },
          { account: customer, label: `Règlement ${rc.invoiceNumber}`, debit: 0, credit: relieved, thirdParty: rc.customerCode },
        ];
        if (fx > 0) lines.push({ account: await resolveAccount(tx, 'FX_GAIN', '*', null, day), label: `Gain de change ${rc.invoiceNumber}`, debit: 0, credit: fx });
        if (fx < 0) lines.push({ account: await resolveAccount(tx, 'FX_LOSS', '*', null, day), label: `Perte de change ${rc.invoiceNumber}`, debit: -fx, credit: 0 });
        posted = await postEntry(tx, { journal: 'BQ', entryDate: day, label: `Encaissement ${rc.invoiceNumber} — ${rc.customerCode}`, reference: input.reference ?? rc.invoiceNumber, origin: 'MANUAL', sourceApp: 'easycompta', createdById: u.userId, lines });
      } catch (e) {
        if (e instanceof PostingError) throw AppError.unprocessable(e.code, { message: e.message });
        throw e;
      }
      await tx.payment.create({
        data: { invoiceNumber: rc.invoiceNumber, paidOn: toDate(input.paidOn), amount: input.amount, exchangeRate: input.exchangeRate, amountTnd: fromMillimes(received), fxDifference: fromMillimes(fx), treasury: input.treasury, reference: input.reference, entryId: posted.id, createdById: u.userId },
      });
      await tx.receivable.update({
        where: { invoiceNumber: rc.invoiceNumber },
        data: { paidCurrency: fromMillimes(m(rc.paidCurrency.toFixed(3)) + amount), settledTnd: fromMillimes(m(rc.settledTnd.toFixed(3)) + relieved), fullyPaid: full },
      });
      await enqueueSuiteEvent(tx as never, {
        topic: 'compta.payment.matched',
        version: 1,
        subject: `invoice:${rc.invoiceNumber}`,
        payload: { invoiceNumber: rc.invoiceNumber, amount: fromMillimes(amount), currency: rc.currency, amountTnd: fromMillimes(received), paidOn: input.paidOn, fullyPaid: full },
        actorId: u.userId,
        occurredAt: new Date(),
      });
      return posted;
    });
    await this.audit.log(u, { action: 'payment.recorded', entityType: 'Receivable', entityId: input.invoiceNumber, data: { entry: r.number } });
    return this.get(input.invoiceNumber);
  }
}

@Controller()
export class ReceivablesController {
  constructor(private readonly svc: ReceivablesService) {}

  @Get('receivables')
  @RequirePermission('ledger.read')
  list() {
    return this.svc.list();
  }

  @Get('receivables/:number')
  @RequirePermission('ledger.read')
  get(@Param('number') number: string) {
    return this.svc.get(number);
  }

  @Post('payments')
  @RequirePermission('payments.write')
  pay(@CurrentUser() u: AuthUser, @ZBody(paymentSchema) body: z.infer<typeof paymentSchema>) {
    return this.svc.pay(u, body);
  }

  @Get('customers')
  @RequirePermission('ledger.read')
  customers() {
    return this.svc.customers();
  }

  @Patch('customers/:code')
  @RequirePermission('payments.write')
  rename(@CurrentUser() u: AuthUser, @Param('code') code: string, @ZBody(customerUpdateSchema) body: z.infer<typeof customerUpdateSchema>) {
    return this.svc.renameCustomer(u, code, body.name);
  }
}

@Module({ controllers: [ReceivablesController], providers: [ReceivablesService] })
export class ReceivablesModule {}
