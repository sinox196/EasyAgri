import type { PayloadOf, agriInvoiceIssued, paiePeriodApproved, stockMovementPosted } from '@easy/contracts';
import { divRound, EMPLOYER_CONTRIBUTIONS, fromMillimes, NEUTRAL_STOCK_TYPES, toMillimes, type Millimes } from '@easy/compta-shared';
import { enqueueSuiteEvent } from '@easy/suite-node';
import { toDate, todayTunis } from '../../common/dates';
import { env } from '../../config/env';
import { Prisma, Tx } from '../../prisma';
import { activeEntryFor, monthEnd, postEntry, PostingError, resolveAccount, type Draft } from './engine';

const m = (v: string | number) => toMillimes(Number(v).toFixed(3));
/** Cours en millionièmes (6 décimales). */
const rateUnits = (rate: string) => Math.round(Number(rate) * 1_000_000);
export const toTnd = (amount: Millimes, rateU: number) => divRound(amount * rateU, 1_000_000);

export const MONTHS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const monthFr = (month: string) => `${MONTHS_FR[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;

/** Ce qui suit la pièce une fois passée (créance, tiers) : exécuté dans la même transaction. */
type After = (tx: Tx, entry: { id: string; number: string }) => Promise<void>;
interface Built {
  draft: Draft;
  after?: After;
}

// ───────────────────────── Ventes (EasyAgri) ─────────────────────────

/**
 * Facture de vente : D client (TTC) / C ventes par article et marché (HT) / C TVA collectée. Montants en
 * dinars au cours de la facture, arrondis ligne à ligne ; le client reçoit la somme exacte des crédits.
 */
export async function buildInvoice(tx: Tx, p: PayloadOf<typeof agriInvoiceIssued>): Promise<Built> {
  const day = p.issuedOn;
  if (p.currency !== 'TND' && Number(p.exchangeRate) === 1) throw new PostingError('CURRENCY', `Facture ${p.invoiceNumber} en ${p.currency} au cours 1`);
  const rU = rateUnits(p.exchangeRate);
  const lines: Draft['lines'] = [];
  for (const l of p.lines) {
    const account = await resolveAccount(tx, 'SALE_REVENUE', l.sku, p.market, day);
    lines.push({ account, label: `${p.invoiceNumber} ${l.sku} ${Number(l.quantityKg).toLocaleString('fr-FR')} kg`, debit: 0, credit: toTnd(m(l.amount), rU) });
  }
  const vat = m(p.totalInclTax) - m(p.totalExclTax);
  if (vat > 0) lines.push({ account: await resolveAccount(tx, 'SALE_VAT', '*', p.market, day), label: `TVA ${p.invoiceNumber}`, debit: 0, credit: toTnd(vat, rU) });
  const total = lines.reduce((a, l) => a + l.credit, 0);
  const customer = await resolveAccount(tx, 'CUSTOMER', p.customerCode, p.market, day);
  lines.unshift({ account: customer, label: `Facture ${p.invoiceNumber}`, debit: total, credit: 0, thirdParty: p.customerCode });
  return {
    draft: {
      journal: 'VT',
      entryDate: day,
      label: `Facture ${p.invoiceNumber} — ${p.customerCode}${p.currency !== 'TND' ? ` (${p.totalInclTax} ${p.currency} au cours ${Number(p.exchangeRate)})` : ''}`,
      reference: p.invoiceNumber,
      origin: 'AUTO',
      sourceApp: 'easyagri',
      externalKey: p.externalKey,
      lines,
    },
    after: async (tx, entry) => {
      await tx.customer.upsert({ where: { code: p.customerCode }, create: { code: p.customerCode, name: p.customerName ?? p.customerCode, market: p.market }, update: { market: p.market } });
      // Un nom provisoire (le code) est remplacé par la raison sociale ; un renommage fait en comptabilité est gardé.
      if (p.customerName) await tx.customer.updateMany({ where: { code: p.customerCode, name: p.customerCode }, data: { name: p.customerName } });
      await tx.receivable.upsert({
        where: { invoiceNumber: p.invoiceNumber },
        create: {
          invoiceNumber: p.invoiceNumber,
          customerCode: p.customerCode,
          market: p.market,
          currency: p.currency,
          exchangeRate: p.exchangeRate,
          issuedOn: toDate(day),
          dueOn: toDate(p.dueOn),
          totalCurrency: p.totalInclTax,
          totalTnd: fromMillimes(total),
          entryId: entry.id,
        },
        update: { entryId: entry.id, totalTnd: fromMillimes(total), totalCurrency: p.totalInclTax, exchangeRate: p.exchangeRate, dueOn: toDate(p.dueOn) },
      });
    },
  };
}

// ───────────────────────── Paie (EasyRH & Paie) ─────────────────────────

/**
 * Paie du mois (totaux, aucun montant individuel) au dernier jour du mois :
 * D salaires (coût employeur − charges patronales) ; D charges patronales par cotisation ;
 * C organismes par cotisation (salariales et patronales) ; C net à payer ; C avances retenues (le reste).
 */
export async function buildPayroll(tx: Tx, p: PayloadOf<typeof paiePeriodApproved>): Promise<Built> {
  const day = monthEnd(p.period);
  const lines: Draft['lines'] = [];
  let employerCharges = 0;
  let deductions = 0;
  for (const c of p.contributions) {
    const amt = m(c.amount);
    if (!amt) continue;
    if (EMPLOYER_CONTRIBUTIONS.includes(c.code)) {
      employerCharges += amt;
      lines.push({ account: await resolveAccount(tx, 'PAYROLL_CHARGE', c.code, null, day), label: `${c.code} ${monthFr(p.period)}`, debit: amt, credit: 0 });
    } else {
      deductions += amt;
    }
    lines.push({ account: await resolveAccount(tx, 'PAYROLL_DEBT', c.code, null, day), label: `${c.code} ${monthFr(p.period)}`, debit: 0, credit: amt });
  }
  const salaries = m(p.employerCost) - employerCharges;
  const net = m(p.net);
  const advance = salaries - deductions - net;
  lines.unshift({ account: await resolveAccount(tx, 'PAYROLL_GROSS', '*', null, day), label: `Salaires ${monthFr(p.period)} (${p.headcount} salariés)`, debit: salaries, credit: 0 });
  lines.push({ account: await resolveAccount(tx, 'PAYROLL_NET', '*', null, day), label: `Net à payer ${monthFr(p.period)}`, debit: 0, credit: net });
  if (advance) lines.push({ account: await resolveAccount(tx, 'PAYROLL_ADVANCE', '*', null, day), label: `Avances retenues ${monthFr(p.period)}`, debit: 0, credit: advance });
  return {
    draft: { journal: 'PA', entryDate: day, label: `Paie ${monthFr(p.period)}`, reference: p.period, origin: 'AUTO', sourceApp: 'easyrh', externalKey: p.externalKey, lines },
  };
}

// ───────────────────────── Stocks (EasyStock) ─────────────────────────

export const stockKey = (movementId: string) => `${env().COMPANY_ID}/STOCK/${movementId}`;

/** Mouvements sans valeur ou purement internes (transfert, blocage) : rien à comptabiliser. */
export function stockIsNeutral(p: PayloadOf<typeof stockMovementPosted>): boolean {
  return NEUTRAL_STOCK_TYPES.includes(p.type) || m(p.totalCost) === 0;
}

/** Entrée : D stock / C contrepartie (type de mouvement). Sortie : D contrepartie / C stock. Valeur absolue du coût. */
export async function buildStock(tx: Tx, p: PayloadOf<typeof stockMovementPosted>, occurredAt: string): Promise<Built> {
  if (p.currency !== 'TND') throw new PostingError('CURRENCY', `Mouvement ${p.type} valorisé en ${p.currency} : EasyCompta attend des coûts en dinars`);
  const day = todayTunis(new Date(occurredAt));
  const cost = Math.abs(m(p.totalCost));
  const incoming = Number(p.quantity) > 0;
  const stock = await resolveAccount(tx, 'STOCK_ACCOUNT', p.sku, null, day);
  const counter = await resolveAccount(tx, incoming ? 'STOCK_IN' : 'STOCK_OUT', p.type, null, day);
  const label = `${p.type} ${p.sku} ${Number(p.quantity).toLocaleString('fr-FR')} ${p.unit} (${p.warehouseCode})`;
  return {
    draft: {
      journal: 'ST',
      entryDate: day,
      label: `${p.type === 'RECEIPT' ? 'Réception' : incoming ? 'Entrée' : 'Sortie'} ${p.productName}`,
      reference: p.referenceId ? `${p.referenceType ?? ''} ${p.referenceId}`.trim().slice(0, 40) : null,
      origin: 'AUTO',
      sourceApp: 'easystock',
      externalKey: stockKey(p.movementId),
      lines: incoming
        ? [
            { account: stock, label, debit: cost, credit: 0 },
            { account: counter, label, debit: 0, credit: cost },
          ]
        : [
            { account: counter, label, debit: cost, credit: 0 },
            { account: stock, label, debit: 0, credit: cost },
          ],
    },
  };
}

// ───────────────────────── Traitement commun ─────────────────────────

export interface IncomingDocument {
  sourceApp: string;
  topic: string;
  externalKey: string;
  payload: unknown;
  occurredAt: string;
}

/** Statut renvoyé au logiciel source (affiché à côté de sa pièce). */
export async function publishStatus(tx: Tx, doc: { sourceApp: string; externalKey: string }, r: { status: 'ACCEPTED' | 'REJECTED'; journal?: string | null; number?: string | null; reason?: string | null }) {
  await enqueueSuiteEvent(tx as never, {
    topic: 'compta.document.status',
    version: 1,
    subject: `document:${doc.externalKey}`,
    payload: { externalKey: doc.externalKey, sourceApp: doc.sourceApp, status: r.status, journal: r.journal ?? null, comptaNumber: r.number ?? null, reason: r.reason ?? null },
    actorId: null,
    occurredAt: new Date(),
  });
}

/** Date comptable du document (celle de la pièce qu'il produira), pour rattacher une anomalie à son mois. */
export function documentDay(doc: IncomingDocument): string {
  const p = doc.payload as { issuedOn?: string; period?: string };
  if (doc.topic === 'agri.invoice.issued' && typeof p.issuedOn === 'string') return p.issuedOn;
  if (doc.topic === 'paie.period.approved' && typeof p.period === 'string') return monthEnd(p.period);
  return todayTunis(new Date(doc.occurredAt));
}

async function build(tx: Tx, doc: IncomingDocument): Promise<Built | null> {
  switch (doc.topic) {
    case 'agri.invoice.issued':
      return buildInvoice(tx, doc.payload as PayloadOf<typeof agriInvoiceIssued>);
    case 'paie.period.approved':
      return buildPayroll(tx, doc.payload as PayloadOf<typeof paiePeriodApproved>);
    case 'stock.movement.posted': {
      const p = doc.payload as PayloadOf<typeof stockMovementPosted>;
      return stockIsNeutral(p) ? null : buildStock(tx, p, doc.occurredAt);
    }
    default:
      throw new Error(`sujet ${doc.topic} non comptabilisable`);
  }
}

/**
 * Comptabilise un document reçu. Réussite : pièce passée, anomalie éventuelle soldée, statut ACCEPTED.
 * Échec métier (règle, compte, mois clos, doublon) : anomalie ouverte pour le comptable, statut REJECTED
 * avec le motif — le document n'est jamais perdu et se retraite une fois la cause corrigée.
 */
export async function processDocument(tx: Tx, doc: IncomingDocument, actorId: string | null = null) {
  let entry: { id: string; number: string; journal: string } | null = null;
  try {
    const existing = await activeEntryFor(tx, doc.externalKey);
    if (existing) throw new PostingError('DUPLICATE', `Document déjà comptabilisé (pièce ${existing.number}) : contrepasser cette pièce avant de le reprendre`, { number: existing.number });
    const built = await build(tx, doc);
    if (!built) return { status: 'IGNORED' as const };
    entry = await postEntry(tx, built.draft);
    await built.after?.(tx, entry);
  } catch (err) {
    if (!(err instanceof PostingError)) throw err;
    const open = await tx.anomaly.findFirst({ where: { externalKey: doc.externalKey, status: 'OPEN' } });
    const data = { code: err.code, message: err.message, payload: doc.payload as Prisma.InputJsonValue, topic: doc.topic, sourceApp: doc.sourceApp, occurredAt: new Date(doc.occurredAt), documentDate: toDate(documentDay(doc)) };
    const a = open
      ? await tx.anomaly.update({ where: { id: open.id }, data: { ...data, attempts: { increment: 1 } } })
      : await tx.anomaly.create({ data: { ...data, externalKey: doc.externalKey } });
    await publishStatus(tx, doc, { status: 'REJECTED', reason: err.message });
    return { status: 'ANOMALY' as const, anomalyId: a.id, code: err.code, message: err.message };
  }
  await tx.anomaly.updateMany({ where: { externalKey: doc.externalKey, status: 'OPEN' }, data: { status: 'RESOLVED', entryId: entry.id, resolvedAt: new Date(), resolvedById: actorId } });
  await publishStatus(tx, doc, { status: 'ACCEPTED', journal: entry.journal, number: entry.number });
  return { status: 'POSTED' as const, entryId: entry.id, number: entry.number };
}
