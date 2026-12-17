import { Controller, Delete, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { applyRate, customerSchema, divRound, fromMillimes, invoiceSchema, toMillimes, type InvoiceInput } from '@easy/agri-shared';
import { enqueueSuiteEvent } from '@easy/suite-node';
import { z } from 'zod';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { addDays, toDate, toDay, todayTunis } from '../../common/dates';
import { AppError } from '../../common/errors';
import { ZBody } from '../../common/zod';
import { env } from '../../config/env';
import { Prisma, PrismaService, Tx } from '../../prisma';

const customerUpdate = customerSchema.partial().omit({ code: true });

type InvoiceRow = Prisma.InvoiceGetPayload<{ include: { customer: true; lines: true } }>;

/** Clé externe stable de la facture côté comptabilité (EasyCompta la renvoie dans compta.document.status). */
export const invoiceExternalKey = (number: string) => `${env().COMPANY_ID}/VENTE/${number}/V1`;

/** Totaux au millime : montant de ligne = quantité × prix unitaire (arrondi), TVA au taux de la facture. */
function computeTotals(input: Pick<InvoiceInput, 'lines' | 'vatRate'>) {
  const lines = input.lines.map((l) => ({ ...l, amount: divRound(toMillimes(l.quantityKg) * toMillimes(l.unitPrice), 1000) }));
  const excl = lines.reduce((a, l) => a + l.amount, 0);
  const vat = applyRate(excl, input.vatRate);
  return { lines, excl, vat, incl: excl + vat };
}

function invoiceView(i: InvoiceRow) {
  const today = todayTunis();
  const due = toDay(i.dueOn)!;
  return {
    id: i.id,
    number: i.number,
    status: i.status,
    customer: { id: i.customer.id, code: i.customer.code, name: i.customer.name, country: i.customer.country },
    market: i.market,
    issuedOn: toDay(i.issuedOn),
    dueOn: due,
    overdue: i.status === 'ISSUED' && !i.fullyPaid && due < today,
    currency: i.currency,
    exchangeRate: i.exchangeRate.toFixed(6),
    rateDate: toDay(i.rateDate),
    vatRate: i.vatRate.toFixed(2),
    deliveryNotes: i.deliveryNotes,
    totalExclTax: i.totalExclTax.toFixed(3),
    vatAmount: i.vatAmount.toFixed(3),
    totalInclTax: i.totalInclTax.toFixed(3),
    totalTnd: fromMillimes(divRound(toMillimes(i.totalInclTax.toFixed(3)) * Math.round(Number(i.exchangeRate) * 1_000_000), 1_000_000)),
    totalKg: i.lines.reduce((a, l) => a + Number(l.quantityKg), 0).toFixed(3),
    lines: [...i.lines]
      .sort((a, b) => a.position - b.position)
      .map((l) => ({ sku: l.sku, description: l.description, quantityKg: l.quantityKg.toFixed(3), unitPrice: l.unitPrice.toFixed(3), amount: l.amount.toFixed(3) })),
    comptaStatus: i.comptaStatus,
    comptaNumber: i.comptaNumber,
    comptaReason: i.comptaReason,
    paidAmount: i.paidAmount.toFixed(3),
    fullyPaid: i.fullyPaid,
    issuedAt: i.issuedAt,
    externalKey: i.number ? invoiceExternalKey(i.number) : null,
  };
}

@Injectable()
export class SalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  customers() {
    return this.prisma.customer.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }] });
  }

  async createCustomer(u: AuthUser, input: z.infer<typeof customerSchema>) {
    const c = await this.prisma.customer.create({ data: input });
    await this.audit.log(u, { action: 'customer.created', entityType: 'Customer', entityId: c.id, data: { code: c.code } });
    return c;
  }

  async updateCustomer(u: AuthUser, id: string, input: z.infer<typeof customerUpdate>) {
    const c = await this.prisma.customer.update({ where: { id }, data: input });
    await this.audit.log(u, { action: 'customer.updated', entityType: 'Customer', entityId: id, data: { fields: Object.keys(input) } });
    return c;
  }

  async invoices(status?: string) {
    const list = await this.prisma.invoice.findMany({
      where: status === 'DRAFT' || status === 'ISSUED' ? { status } : {},
      orderBy: [{ status: 'asc' }, { issuedOn: 'desc' }, { number: 'desc' }],
      take: 500,
      include: { customer: true, lines: true },
    });
    return list.map(invoiceView);
  }

  async invoice(id: string) {
    const i = await this.prisma.invoice.findUnique({ where: { id }, include: { customer: true, lines: true } });
    if (!i) throw AppError.notFound();
    return { ...invoiceView(i), company: { name: env().COMPANY_NAME } };
  }

  private async writeDraft(tx: Tx, input: InvoiceInput) {
    const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
    if (!customer) throw AppError.notFound();
    if (!customer.active) throw AppError.unprocessable('CUSTOMER_INACTIVE');
    if (input.currency === 'TND' && Number(input.exchangeRate) !== 1) throw AppError.unprocessable('RATE_TND_MUST_BE_1');
    const t = computeTotals(input);
    return {
      header: {
        customerId: customer.id,
        market: customer.market,
        issuedOn: toDate(input.issuedOn),
        dueOn: toDate(addDays(input.issuedOn, customer.paymentTermsDays)),
        currency: input.currency,
        exchangeRate: input.exchangeRate,
        rateDate: toDate(input.rateDate),
        vatRate: input.vatRate,
        deliveryNotes: input.deliveryNotes,
        totalExclTax: fromMillimes(t.excl),
        vatAmount: fromMillimes(t.vat),
        totalInclTax: fromMillimes(t.incl),
      },
      lines: t.lines.map((l, position) => ({ position, sku: l.sku, description: l.description, quantityKg: l.quantityKg, unitPrice: l.unitPrice, amount: fromMillimes(l.amount) })),
    };
  }

  async createInvoice(u: AuthUser, input: InvoiceInput) {
    const id = await this.prisma.tx(async (tx) => {
      const d = await this.writeDraft(tx, input);
      const inv = await tx.invoice.create({ data: { ...d.header, createdById: u.userId, lines: { create: d.lines } } });
      return inv.id;
    });
    await this.audit.log(u, { action: 'invoice.created', entityType: 'Invoice', entityId: id });
    return this.invoice(id);
  }

  async updateInvoice(u: AuthUser, id: string, input: InvoiceInput) {
    await this.prisma.tx(async (tx) => {
      const cur = await tx.invoice.findUnique({ where: { id } });
      if (!cur) throw AppError.notFound();
      if (cur.status !== 'DRAFT') throw AppError.conflict('INVOICE_FROZEN');
      const d = await this.writeDraft(tx, input);
      await tx.invoiceLine.deleteMany({ where: { invoiceId: id } });
      await tx.invoice.update({ where: { id }, data: { ...d.header, lines: { create: d.lines } } });
    });
    await this.audit.log(u, { action: 'invoice.updated', entityType: 'Invoice', entityId: id });
    return this.invoice(id);
  }

  async deleteInvoice(u: AuthUser, id: string) {
    const cur = await this.prisma.invoice.findUnique({ where: { id } });
    if (!cur) throw AppError.notFound();
    if (cur.status !== 'DRAFT') throw AppError.conflict('INVOICE_FROZEN');
    await this.prisma.invoice.delete({ where: { id } });
    await this.audit.log(u, { action: 'invoice.deleted', entityType: 'Invoice', entityId: id });
    return { ok: true };
  }

  /**
   * Émission : numéro définitif F-AAAA-NNNN (sans trou), contenu figé par la base, et
   * `agri.invoice.issued` vers EasyCompta et EasyBI dans la même transaction.
   */
  async issue(u: AuthUser, id: string) {
    const number = await this.prisma.tx(async (tx) => {
      const inv = await tx.invoice.findUnique({ where: { id }, include: { customer: true, lines: true } });
      if (!inv) throw AppError.notFound();
      if (inv.status !== 'DRAFT') throw AppError.conflict('INVOICE_FROZEN');
      if (!inv.lines.length) throw AppError.unprocessable('INVOICE_EMPTY');
      const year = toDay(inv.issuedOn)!.slice(0, 4);
      const counter = await tx.counter.upsert({ where: { key: `F-${year}` }, create: { key: `F-${year}`, value: 1 }, update: { value: { increment: 1 } } });
      const number = `F-${year}-${String(counter.value).padStart(4, '0')}`;
      await tx.invoice.update({ where: { id }, data: { number, status: 'ISSUED', issuedById: u.userId, issuedAt: new Date() } });
      await enqueueSuiteEvent(tx, {
        topic: 'agri.invoice.issued',
        version: 1,
        subject: `invoice:${number}`,
        payload: {
          externalKey: invoiceExternalKey(number),
          invoiceNumber: number,
          issuedOn: toDay(inv.issuedOn),
          customerCode: inv.customer.code,
          customerName: inv.customer.name,
          market: inv.market,
          currency: inv.currency,
          exchangeRate: inv.exchangeRate.toFixed(6),
          rateDate: toDay(inv.rateDate),
          deliveryNotes: inv.deliveryNotes,
          lines: [...inv.lines]
            .sort((a, b) => a.position - b.position)
            .map((l) => ({ sku: l.sku, quantityKg: l.quantityKg.toFixed(3), unitPrice: l.unitPrice.toFixed(3), amount: l.amount.toFixed(3) })),
          totalExclTax: inv.totalExclTax.toFixed(3),
          totalInclTax: inv.totalInclTax.toFixed(3),
          dueOn: toDay(inv.dueOn),
        },
        actorId: u.userId,
        occurredAt: new Date(),
      });
      return number;
    });
    await this.audit.log(u, { action: 'invoice.issued', entityType: 'Invoice', entityId: id, data: { number } });
    return this.invoice(id);
  }

  /** Kilos libérés encore disponibles par article (lots RELEASED − quantités facturées), pour guider la saisie. */
  async availability() {
    const [lots, sold] = await Promise.all([
      this.prisma.$queryRawUnsafe<{ sku: string; kg: string }[]>(
        `SELECT c.sku, SUM(l."netKg")::text AS kg FROM harvest_lots l JOIN cycles c ON c.id = l."cycleId" WHERE l.status = 'RELEASED' GROUP BY c.sku`,
      ),
      this.prisma.$queryRawUnsafe<{ sku: string; kg: string }[]>(
        `SELECT il.sku, SUM(il."quantityKg")::text AS kg FROM invoice_lines il JOIN invoices i ON i.id = il."invoiceId" WHERE i.status = 'ISSUED' GROUP BY il.sku`,
      ),
    ]);
    const soldBy = new Map(sold.map((s) => [s.sku, Number(s.kg)]));
    return lots.map((l) => ({ sku: l.sku, releasedKg: Number(l.kg).toFixed(3), invoicedKg: (soldBy.get(l.sku) ?? 0).toFixed(3), availableKg: (Number(l.kg) - (soldBy.get(l.sku) ?? 0)).toFixed(3) }));
  }
}

@Controller()
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Get('customers')
  @RequirePermission('sales.read')
  customers() {
    return this.sales.customers();
  }

  @Post('customers')
  @RequirePermission('sales.write')
  createCustomer(@CurrentUser() u: AuthUser, @ZBody(customerSchema) body: z.infer<typeof customerSchema>) {
    return this.sales.createCustomer(u, body);
  }

  @Patch('customers/:id')
  @RequirePermission('sales.write')
  updateCustomer(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(customerUpdate) body: z.infer<typeof customerUpdate>) {
    return this.sales.updateCustomer(u, id, body);
  }

  @Get('invoices')
  @RequirePermission('sales.read')
  invoices(@Query('status') status?: string) {
    return this.sales.invoices(status);
  }

  @Get('invoices/availability')
  @RequirePermission('sales.read')
  availability() {
    return this.sales.availability();
  }

  @Get('invoices/:id')
  @RequirePermission('sales.read')
  invoice(@Param('id', ParseUUIDPipe) id: string) {
    return this.sales.invoice(id);
  }

  @Post('invoices')
  @RequirePermission('sales.write')
  create(@CurrentUser() u: AuthUser, @ZBody(invoiceSchema) body: InvoiceInput) {
    return this.sales.createInvoice(u, body);
  }

  @Put('invoices/:id')
  @RequirePermission('sales.write')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(invoiceSchema) body: InvoiceInput) {
    return this.sales.updateInvoice(u, id, body);
  }

  @Delete('invoices/:id')
  @RequirePermission('sales.write')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.sales.deleteInvoice(u, id);
  }

  @Post('invoices/:id/issue')
  @RequirePermission('sales.write')
  issue(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.sales.issue(u, id);
  }
}

@Module({ controllers: [SalesController], providers: [SalesService] })
export class SalesModule {}
