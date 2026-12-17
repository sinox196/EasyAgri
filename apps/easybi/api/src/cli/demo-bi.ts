/**
 * Données de démonstration EasyBI (fictives) : treize mois de récolte sur six serres, paies ventilées par
 * cycle, sorties d'intrants, factures export et local avec leurs encaissements, quelques pièces rejetées.
 * Les faits passent par les mêmes fonctions que les événements reçus d'EasyHub.
 *
 * Réservé aux environnements de démonstration (Railway, poste de développement) : refuse de tourner sans
 * EASY_DEMO=1 et ne fait rien si l'entrepôt contient déjà des lots. Jamais sur le serveur de Zina Fresh.
 *
 *   EASY_DEMO=1 pnpm --filter @easy/bi-api demo:seed
 *   conteneur : EASY_DEMO=1 node dist/cli/demo-bi.js
 */
import { randomUUID } from 'node:crypto';
import type { AppId, DeliveredEvent } from '@easy/contracts';
import { addDays, todayTunis } from '../common/dates';
import { applyDocumentStatus, applyInvoice, applyLotReceived, applyLotStatus, applyPayment, applyPayroll, applyStockMovement } from '../modules/warehouse/ingest';
import { PrismaService, type Tx } from '../prisma';

const COMPANY = process.env.COMPANY_ID || 'zina-fresh';

/** Générateur pseudo-aléatoire déterministe : la démonstration est identique d'une installation à l'autre. */
let seed = 20262;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const between = (a: number, b: number) => a + rnd() * (b - a);
const f3 = (n: number) => n.toFixed(3);
const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];

const shiftMonth = (month: string, n: number) => {
  const [y, mo] = month.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7);
};
const monthEnd = (month: string) => {
  const [y, mo] = month.split('-').map(Number);
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
};
/** Campagne agricole : septembre → août. */
const campaignOf = (day: string) => {
  const [y, mo] = day.split('-').map(Number);
  return mo >= 9 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
};

const GREENHOUSES = [
  { code: 'S01', variety: 'Cherry rouge', factor: 1.1 },
  { code: 'S02', variety: 'Cherry rouge', factor: 1.0 },
  { code: 'S03', variety: 'Cherry grappe', factor: 0.9 },
  { code: 'S04', variety: 'Cherry grappe', factor: 0.85 },
  { code: 'S05', variety: 'Cherry jaune', factor: 0.7 },
  { code: 'S06', variety: 'Cherry rouge', factor: 1.05 },
];
/** Récolte sous serre : forte de novembre à mai, creux l'été. */
const SEASON = [5, 6, 7, 7, 6, 3, 1, 1, 1, 2, 4, 5];
const CUSTOMERS = [
  { code: 'C-FEU', name: 'Fresh Europe SARL', market: 'EXPORT', currency: 'EUR', terms: 45, share: 0.34, sku: 'TC-BARQ-250', price: [1.35, 1.6] },
  { code: 'C-HFB', name: 'Hollandia Fruit BV', market: 'EXPORT', currency: 'EUR', terms: 60, share: 0.26, sku: 'TC-GRAPPE', price: [1.9, 2.4] },
  { code: 'C-BSL', name: 'Grossiste Ben Salah', market: 'LOCAL', currency: 'TND', terms: 30, share: 0.22, sku: 'TC-VRAC', price: [2.4, 3.6] },
  { code: 'C-MGS', name: 'Marché de gros de Sfax — carreau 12', market: 'LOCAL', currency: 'TND', terms: 15, share: 0.1, sku: 'TC-DECLASSE', price: [0.9, 1.4] },
];
const INPUTS = [
  { sku: 'ENG-NPK-20', name: 'Engrais NPK 20-20-20', unit: 'kg', cost: 0.045 },
  { sku: 'PHY-BIO-01', name: 'Bacillus thuringiensis', unit: 'l', cost: 0.02 },
  { sku: 'EMB-BARQ-250', name: 'Barquette 250 g', unit: 'u', cost: 0.035 },
];

type Apply = (tx: Tx, ev: DeliveredEvent) => Promise<void>;

async function main() {
  if (process.env.EASY_DEMO !== '1') throw new Error('Données fictives : lancez avec EASY_DEMO=1 (jamais sur le serveur de production).');
  const prisma = new PrismaService();
  try {
    if ((await prisma.factLot.count()) > 0) {
      console.log('Entrepôt déjà alimenté : rien à faire.');
      return;
    }
    const today = todayTunis();
    const current = today.slice(0, 7);
    const first = shiftMonth(current, -12);
    let n = 0;

    /** Range le fait et garde la trace de l'événement (page « Sources »), comme s'il venait d'EasyHub. */
    const feed = async (source: AppId, topic: string, subject: string, payload: Record<string, unknown>, apply: Apply, occurredAt: string) => {
      const ev: DeliveredEvent = { eventId: randomUUID(), topic, version: 1, source, companyId: COMPANY, subject, occurredAt, payload, seq: 0, receivedAt: occurredAt };
      await prisma.tx(async (tx) => {
        await apply(tx, ev);
        await tx.inboxEvent.create({
          data: { eventId: ev.eventId, seq: 0, topic, version: 1, source, subject, payload: payload as object, status: 'APPLIED', receivedAt: new Date(occurredAt), appliedAt: new Date(occurredAt) },
        });
      });
      n++;
    };
    const at = (day: string, hour = 9) => `${day}T${String(hour).padStart(2, '0')}:00:00.000Z`;

    // ── Récolte : un lot tous les trois jours par serre ──
    const cycles = new Map<string, string>(); // serre|campagne → cycleId
    const cycleOf = (gh: string, day: string) => {
      const k = `${gh}|${campaignOf(day)}`;
      return cycles.get(k) ?? cycles.set(k, randomUUID()).get(k)!;
    };
    const kgBy = new Map<string, number>(); // serre|mois → kg
    const lots: { code: string; day: string }[] = [];
    for (let day = `${first}-01`, i = 0; day < today; day = addDays(day, 1), i++) {
      const season = SEASON[Number(day.slice(5, 7)) - 1];
      for (const [g, gh] of GREENHOUSES.entries()) {
        if ((i + g) % 3 !== 0) continue;
        const kg = season * gh.factor * between(55, 95);
        const code = `R-${day.slice(2).replace(/-/g, '')}-${gh.code}`;
        const recent = day >= addDays(today, -3);
        const status = recent && g % 2 === 0 ? 'PROVISIONAL' : 'RELEASED';
        await feed('easyagri', 'agri.harvest.lot.received', `lot:${code}`, { lotCode: code, cycleId: cycleOf(gh.code, day), greenhouse: gh.code, variety: gh.variety, sku: 'TC-VRAC', netKg: f3(kg), crates: Math.ceil(kg / 6), harvestedOn: day, warehouseCode: 'STATION', status }, applyLotReceived, at(day, 11));
        const k = `${gh.code}|${day.slice(0, 7)}`;
        kgBy.set(k, (kgBy.get(k) ?? 0) + kg);
        lots.push({ code, day });
      }
    }
    // La qualité bloque un lot récent (résidus) et rappelle un lot plus ancien.
    const blocked = lots.filter((l) => l.day <= addDays(today, -6)).at(-2);
    if (blocked) await feed('easyagri', 'agri.lot.status_changed', `lot:${blocked.code}`, { lotCode: blocked.code, status: 'BLOCKED', reason: 'Analyse résidus en attente de contre-expertise', descendantLotCodes: [] }, applyLotStatus, at(addDays(blocked.day, 1), 14));
    const recalled = lots.filter((l) => l.day <= addDays(today, -20)).at(-4);
    if (recalled) await feed('easyagri', 'agri.lot.status_changed', `lot:${recalled.code}`, { lotCode: recalled.code, status: 'RECALLED', reason: 'Réclamation client : calibre non conforme', descendantLotCodes: [] }, applyLotStatus, at(addDays(recalled.day, 4), 10));

    // ── Paie (mois clos) et sorties d'intrants ──
    for (let month = first; month <= current; month = shiftMonth(month, 1)) {
      const breakdown: { costCenter: string; cycleId: string | null; employerCost: string; hours: string }[] = GREENHOUSES.map((gh) => {
        const kg = kgBy.get(`${gh.code}|${month}`) ?? 0;
        return { costCenter: 'FERME', cycleId: cycleOf(gh.code, `${month}-15`), employerCost: f3(2400 + kg * between(0.24, 0.32)), hours: f3(160 + kg / 9) };
      });
      breakdown.push({ costCenter: 'STATION', cycleId: null, employerCost: f3(between(5000, 6500)), hours: f3(between(800, 1000)) });
      breakdown.push({ costCenter: 'ADMIN', cycleId: null, employerCost: f3(3600), hours: f3(340) });
      const employer = breakdown.reduce((a, b) => a + Number(b.employerCost), 0);
      const gross = employer / 1.1907;
      if (month < current) {
        const approvedOn = addDays(monthEnd(month), 4);
        await feed('easypaie', 'paie.period.approved', `period:${month}`, {
          periodId: randomUUID(), period: month, externalKey: `${COMPANY}/PAIE/${month}`,
          headcount: Math.round(38 + SEASON[Number(month.slice(5)) - 1] * 4 + between(-2, 2)),
          gross: f3(gross), net: f3(gross * 0.83), employerCost: f3(employer), contributions: [], costBreakdown: breakdown,
        }, applyPayroll, at(approvedOn > today ? today : approvedOn, 15));
      }
      for (const [g, gh] of GREENHOUSES.entries()) {
        const kg = kgBy.get(`${gh.code}|${month}`) ?? 0;
        for (const [j, input] of INPUTS.entries()) {
          const day = `${month}-${String(4 + 9 * j + g).padStart(2, '0')}`;
          if (day >= today) continue;
          const qty = Math.max(20, kg * between(0.8, 1.2));
          const cost = qty * input.cost;
          const movementId = randomUUID();
          // EasyStock reçoit la référence du cycle telle que saisie : identifiant, ou code « SERRE-campagne ».
          const ref = (g + j) % 4 === 0 ? `${gh.code}-${campaignOf(day)}` : cycleOf(gh.code, day);
          await feed('easystock', 'stock.movement.posted', `movement:${movementId}`, {
            movementId, type: 'EXIT', productId: randomUUID(), sku: input.sku, productName: input.name, unit: input.unit, warehouseId: randomUUID(), warehouseCode: 'MAG-FERME',
            quantity: f3(-qty), unitCost: f3(input.cost), totalCost: f3(-cost), currency: 'TND', balanceAfter: f3(between(200, 900)), lotNumber: null, expiryDate: null,
            referenceType: 'CYCLE', referenceId: ref, reason: null,
          }, applyStockMovement, at(day, 8));
        }
      }
    }

    // ── Ventes : une facture par client et par semaine, encaissements selon l'habitude du client ──
    let seq = 1;
    const invoices: { number: string; issuedOn: string; key: string; dueOn: string; total: number; rate: number; currency: string; late: number }[] = [];
    for (let week = addDays(`${first}-01`, 6); week < today; week = addDays(week, 7)) {
      const kgWeek = [...kgBy.entries()].filter(([k]) => k.endsWith(week.slice(0, 7))).reduce((a, [, v]) => a + v, 0) / 4.3;
      for (const c of CUSTOMERS) {
        const kg = kgWeek * 0.9 * c.share * between(0.8, 1.2);
        if (kg < 50) continue;
        const number = `FV-${week.slice(0, 4)}-${String(seq++).padStart(4, '0')}`;
        const price = between(c.price[0], c.price[1]);
        const amount = Math.round(kg * price * 1000) / 1000;
        const rate = c.currency === 'EUR' ? Number(between(3.32, 3.46).toFixed(6)) : 1;
        const dueOn = addDays(week, c.terms);
        const payload = (v: number, amt: number) => ({
          externalKey: `${COMPANY}/VENTE/${number}/V${v}`, invoiceNumber: number, issuedOn: week, customerCode: c.code, customerName: c.name, market: c.market,
          currency: c.currency, exchangeRate: rate.toFixed(6), rateDate: week, deliveryNotes: [],
          lines: [{ sku: c.sku, quantityKg: f3(kg), unitPrice: f3(price), amount: f3(amt) }], totalExclTax: f3(amt), totalInclTax: f3(amt), dueOn,
        });
        await feed('easyagri', 'agri.invoice.issued', `invoice:${number}`, payload(1, amount), applyInvoice, at(week, 16));
        let total = amount;
        // Une facture sur quinze est corrigée (avoir partiel puis nouvelle version).
        if (seq % 15 === 0) {
          total = Math.round(amount * 0.96 * 1000) / 1000;
          await feed('easyagri', 'agri.invoice.issued', `invoice:${number}`, payload(2, total), applyInvoice, at(addDays(week, 2), 10));
        }
        invoices.push({ number, issuedOn: week, key: `${COMPANY}/VENTE/${number}/V${seq % 15 === 0 ? 2 : 1}`, dueOn, total, rate, currency: c.currency, late: c.market === 'EXPORT' ? between(-3, 18) : between(-8, 10) });
      }
    }
    for (const [i, inv] of invoices.entries()) {
      await feed('easycompta', 'compta.document.status', `document:${inv.key}`, { externalKey: inv.key, sourceApp: 'easyagri', status: 'ACCEPTED', journal: 'VT', comptaNumber: `VT-${String(i + 1).padStart(5, '0')}`, reason: null }, applyDocumentStatus, at(addDays(inv.issuedOn, 1) < today ? addDays(inv.issuedOn, 1) : today, 6));
      const paidOn = addDays(inv.dueOn, Math.round(inv.late));
      if (paidOn >= today || i % 23 === 7) continue; // pas encore payée, ou en retard durable
      const pay = async (share: number, day: string) => {
        const amount = Math.round(inv.total * share * 1000) / 1000;
        const rateAtPay = inv.currency === 'EUR' ? inv.rate * between(0.99, 1.01) : 1;
        await feed('easycompta', 'compta.payment.matched', `invoice:${inv.number}`, { invoiceNumber: inv.number, amount: f3(amount), currency: inv.currency, amountTnd: f3(amount * rateAtPay), paidOn: day, fullyPaid: share === 1 }, applyPayment, at(day, 12));
      };
      if (i % 9 === 4 && addDays(paidOn, 25) < today) {
        await pay(0.5, paidOn);
        await pay(0.5, addDays(paidOn, 25));
      } else if (i % 9 === 4) await pay(0.5, paidOn);
      else await pay(1, paidOn);
    }
    // Deux pièces de stock rejetées par la comptabilité (chiffres provisoires signalés sur le tableau de bord).
    for (const reason of ['Aucune règle d’imputation pour le type ADJUSTMENT_OUT', 'Devise EUR sans cours du jour']) {
      const key = `${COMPANY}/STOCK/${randomUUID()}`;
      await feed('easycompta', 'compta.document.status', `document:${key}`, { externalKey: key, sourceApp: 'easystock', status: 'REJECTED', journal: null, comptaNumber: null, reason }, applyDocumentStatus, at(addDays(today, -2), 9));
    }

    const [lotsN, inv, paid] = await Promise.all([prisma.factLot.count(), prisma.factInvoice.count(), prisma.factInvoice.count({ where: { fullyPaid: true } })]);
    console.log(`Démonstration prête : ${n} événements, ${lotsN} lots, ${inv} factures dont ${paid} soldées, de ${first} à ${current}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
