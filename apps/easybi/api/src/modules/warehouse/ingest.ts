import type { agriHarvestLotReceived, agriInvoiceIssued, agriLotStatusChanged, comptaDocumentStatus, comptaPaymentMatched, DeliveredEvent, paiePeriodApproved, PayloadOf, stockMovementPosted } from '@easy/contracts';
import { fromMillimes, toMillimes } from '@easy/bi-shared';
import { toDate, todayTunis } from '../../common/dates';
import type { Tx } from '../../prisma';

/**
 * Alimentation de l'entrepôt : chaque sujet reçu d'EasyHub est rangé tel quel (faits), sans calcul métier
 * propre à EasyBI. Chaque fonction est rejouable : l'InboxConsumer garantit une seule application par
 * événement, et l'ordre d'arrivée peut varier (un encaissement peut précéder sa facture).
 */

const m = (v: string | number) => toMillimes(Number(v).toFixed(3));

/** Recalcule ce qui a été encaissé sur une facture à partir des encaissements reçus (annulations comprises). */
export async function recomputePaid(tx: Tx, invoiceNumber: string) {
  const inv = await tx.factInvoice.findUnique({ where: { invoiceNumber } });
  if (!inv) return;
  const pays = await tx.factPayment.findMany({ where: { invoiceNumber }, orderBy: { paidOn: 'asc' } });
  const cur = pays.reduce((a, p) => a + m(p.amount.toFixed(3)), 0);
  const tnd = pays.reduce((a, p) => a + m(p.amountTnd.toFixed(3)), 0);
  const last = [...pays].reverse().find((p) => Number(p.amount) > 0);
  await tx.factInvoice.update({
    where: { invoiceNumber },
    data: { paidCurrency: fromMillimes(cur), paidTnd: fromMillimes(tnd), fullyPaid: cur >= m(inv.totalCurrency.toFixed(3)), lastPaidOn: last?.paidOn ?? null },
  });
}

export async function applyLotReceived(tx: Tx, ev: DeliveredEvent) {
  const p = ev.payload as PayloadOf<typeof agriHarvestLotReceived>;
  const data = { cycleId: p.cycleId, greenhouse: p.greenhouse, variety: p.variety, sku: p.sku, netKg: p.netKg, crates: p.crates, harvestedOn: toDate(p.harvestedOn) };
  await tx.factLot.upsert({ where: { lotCode: p.lotCode }, create: { lotCode: p.lotCode, ...data, status: p.status }, update: data });
}

export async function applyLotStatus(tx: Tx, ev: DeliveredEvent) {
  const p = ev.payload as PayloadOf<typeof agriLotStatusChanged>;
  // Les lots finis (station) ne sont pas dans l'entrepôt : seuls les lots bruts connus changent.
  await tx.factLot.updateMany({ where: { lotCode: { in: [p.lotCode, ...p.descendantLotCodes] } }, data: { status: p.status, reason: p.reason } });
}

export async function applyInvoice(tx: Tx, ev: DeliveredEvent) {
  const p = ev.payload as PayloadOf<typeof agriInvoiceIssued>;
  const version = Number(/\/V(\d+)$/.exec(p.externalKey)?.[1] ?? 1);
  const existing = await tx.factInvoice.findUnique({ where: { invoiceNumber: p.invoiceNumber } });
  if (existing && existing.version > version) return; // version plus ancienne arrivée en retard
  const rate = Number(p.exchangeRate);
  const tnd = (v: string) => fromMillimes(Math.round(m(v) * rate));
  const data = {
    version,
    customerCode: p.customerCode,
    customerName: p.customerName ?? existing?.customerName ?? p.customerCode,
    market: p.market,
    currency: p.currency,
    exchangeRate: p.exchangeRate,
    issuedOn: toDate(p.issuedOn),
    dueOn: toDate(p.dueOn),
    kg: fromMillimes(p.lines.reduce((a, l) => a + m(l.quantityKg), 0)),
    revenueTnd: tnd(p.totalExclTax),
    totalTnd: tnd(p.totalInclTax),
    totalCurrency: p.totalInclTax,
  };
  await tx.factInvoiceLine.deleteMany({ where: { invoiceNumber: p.invoiceNumber } });
  await tx.factInvoice.upsert({ where: { invoiceNumber: p.invoiceNumber }, create: { invoiceNumber: p.invoiceNumber, ...data }, update: data });
  await tx.factInvoiceLine.createMany({ data: p.lines.map((l) => ({ invoiceNumber: p.invoiceNumber, sku: l.sku, kg: l.quantityKg, revenueTnd: tnd(l.amount) })) });
  // Statut comptable ou encaissements arrivés avant la facture.
  const st = await tx.factDocumentStatus.findUnique({ where: { externalKey: p.externalKey } });
  if (st) await tx.factInvoice.update({ where: { invoiceNumber: p.invoiceNumber }, data: { comptaStatus: st.status, comptaNumber: st.comptaNumber, comptaReason: st.reason } });
  await recomputePaid(tx, p.invoiceNumber);
}

export async function applyPayment(tx: Tx, ev: DeliveredEvent) {
  const p = ev.payload as PayloadOf<typeof comptaPaymentMatched>;
  await tx.factPayment.create({ data: { eventId: ev.eventId, invoiceNumber: p.invoiceNumber, paidOn: toDate(p.paidOn), amount: p.amount, amountTnd: p.amountTnd, currency: p.currency } });
  await recomputePaid(tx, p.invoiceNumber);
}

export async function applyPayroll(tx: Tx, ev: DeliveredEvent) {
  const p = ev.payload as PayloadOf<typeof paiePeriodApproved>;
  const data = { headcount: p.headcount, gross: p.gross, net: p.net, employerCost: p.employerCost, receivedAt: new Date(ev.occurredAt) };
  await tx.factPayroll.upsert({ where: { month: p.period }, create: { month: p.period, ...data }, update: data });
  await tx.factLaborCost.deleteMany({ where: { month: p.period } });
  if (p.costBreakdown.length)
    await tx.factLaborCost.createMany({ data: p.costBreakdown.map((b) => ({ month: p.period, costCenter: b.costCenter, cycleId: b.cycleId, employerCost: b.employerCost, hours: b.hours })) });
}

export async function applyStockMovement(tx: Tx, ev: DeliveredEvent) {
  const p = ev.payload as PayloadOf<typeof stockMovementPosted>;
  const data = {
    day: toDate(todayTunis(new Date(ev.occurredAt))),
    type: p.type,
    sku: p.sku,
    productName: p.productName,
    warehouseCode: p.warehouseCode,
    quantity: p.quantity,
    totalCost: p.totalCost,
    currency: p.currency,
    referenceType: p.referenceType,
    referenceId: p.referenceId,
  };
  await tx.factStockMovement.upsert({ where: { movementId: p.movementId }, create: { movementId: p.movementId, ...data }, update: {} });
}

export async function applyDocumentStatus(tx: Tx, ev: DeliveredEvent) {
  const p = ev.payload as PayloadOf<typeof comptaDocumentStatus>;
  const data = { sourceApp: p.sourceApp, status: p.status, journal: p.journal, comptaNumber: p.comptaNumber, reason: p.reason, updatedAt: new Date(ev.occurredAt) };
  const cur = await tx.factDocumentStatus.findUnique({ where: { externalKey: p.externalKey } });
  if (cur && cur.updatedAt > data.updatedAt) return; // statut plus ancien arrivé en retard
  await tx.factDocumentStatus.upsert({ where: { externalKey: p.externalKey }, create: { externalKey: p.externalKey, ...data }, update: data });
  const number = p.sourceApp === 'easyagri' ? /\/VENTE\/([^/]+)\/V\d+$/.exec(p.externalKey)?.[1] : undefined;
  if (number) await tx.factInvoice.updateMany({ where: { invoiceNumber: number }, data: { comptaStatus: p.status, comptaNumber: p.comptaNumber, comptaReason: p.reason } });
}
