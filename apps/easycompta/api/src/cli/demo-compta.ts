/**
 * Données de démonstration EasyCompta (fictives) : une année de ventes, de paies et de mouvements de stock
 * passés par le vrai moteur d'imputation, des encaissements en dinars et en euros, deux anomalies.
 *
 * Réservé aux environnements de démonstration (Railway, poste de développement) : refuse de tourner sans
 * EASY_DEMO=1 et ne fait rien si la comptabilité contient déjà des écritures. Jamais sur le serveur de Zina Fresh.
 *
 *   EASY_DEMO=1 pnpm --filter @easy/compta-api demo:seed
 *   conteneur : EASY_DEMO=1 node dist/cli/demo-compta.js
 */
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../common/context';
import { AuditService } from '../common/audit';
import { processDocument, type IncomingDocument } from '../modules/ledger/postings';
import { ReceivablesService } from '../modules/receivables/receivables.module';
import { PrismaService } from '../prisma';

const COMPANY = process.env.COMPANY_ID || 'zina-fresh';

/** Générateur pseudo-aléatoire déterministe : la démonstration est identique d'une installation à l'autre. */
let seed = 20261;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const between = (a: number, b: number) => a + rnd() * (b - a);
const f3 = (n: number) => n.toFixed(3);

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
const todayTunis = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(new Date());

const CUSTOMERS = [
  { code: 'C-FEU', name: 'Fresh Europe SARL', market: 'EXPORT' as const, currency: 'EUR', terms: 45, weight: 4 },
  { code: 'C-HFB', name: 'Hollandia Fruit BV', market: 'EXPORT' as const, currency: 'EUR', terms: 60, weight: 3 },
  { code: 'C-BSL', name: 'Grossiste Ben Salah', market: 'LOCAL' as const, currency: 'TND', terms: 30, weight: 2 },
  { code: 'C-MGS', name: 'Marché de gros de Sfax — carreau 12', market: 'LOCAL' as const, currency: 'TND', terms: 15, weight: 2 },
];
const PRODUCTS = {
  EXPORT: [
    { sku: 'TC-BARQ-250', price: [1.35, 1.6], qty: [800, 2400] },
    { sku: 'TC-GRAPPE', price: [1.9, 2.4], qty: [400, 1500] },
  ],
  LOCAL: [
    { sku: 'TC-VRAC', price: [2.4, 3.6], qty: [600, 2500] },
    { sku: 'TC-DECLASSE', price: [0.9, 1.4], qty: [200, 800] },
  ],
};
/** Récolte sous serre : forte de novembre à mai, creux l'été. */
const SEASON = [5, 6, 7, 7, 6, 3, 1, 1, 1, 2, 4, 5];

async function post(prisma: PrismaService, doc: IncomingDocument) {
  return prisma.tx((tx) => processDocument(tx, doc));
}

async function main() {
  if (process.env.EASY_DEMO !== '1') throw new Error('Données fictives : lancez avec EASY_DEMO=1 (jamais sur le serveur de production).');
  const prisma = new PrismaService();
  try {
    if (await prisma.entry.count()) {
      console.log('La comptabilité contient déjà des écritures : rien à faire.');
      return;
    }
    const today = todayTunis();
    const year = Number(today.slice(0, 4));
    const thisMonth = Number(today.slice(5, 7));
    const at = (day: string) => `${day}T09:00:00.000Z`;
    let invoiceNo = 0;
    const invoices: { number: string; issuedOn: string; dueOn: string; currency: string; rate: number; total: number }[] = [];

    for (let mo = 1; mo <= thisMonth; mo++) {
      const month = `${year}-${String(mo).padStart(2, '0')}`;
      const lastDay = mo === thisMonth ? Number(today.slice(8, 10)) : new Date(Date.UTC(year, mo, 0)).getUTCDate();

      // Ventes : quelques factures par semaine selon la saison.
      const count = Math.max(1, Math.round(SEASON[mo - 1] * (mo === thisMonth ? lastDay / 31 : 1) * between(0.8, 1.2)));
      for (let i = 0; i < count; i++) {
        const pick = rnd() * CUSTOMERS.reduce((a, c) => a + c.weight, 0);
        let acc = 0;
        const c = CUSTOMERS.find((x) => (acc += x.weight) >= pick)!;
        const issuedOn = `${month}-${String(Math.min(lastDay, 1 + Math.floor((i + rnd()) * (lastDay / count)))).padStart(2, '0')}`;
        const rate = c.currency === 'TND' ? 1 : Number(between(3.32, 3.46).toFixed(4));
        const lines = PRODUCTS[c.market].filter((_, k) => k === 0 || rnd() < 0.6).map((p) => {
          const q = Math.round(between(p.qty[0], p.qty[1]) / 10) * 10;
          const unit = Number(between(p.price[0], p.price[1]).toFixed(3));
          return { sku: p.sku, quantityKg: f3(q), unitPrice: f3(unit), amount: f3(q * unit) };
        });
        const total = lines.reduce((a, l) => a + Number(l.amount), 0);
        const number = `F-${year}-${String(++invoiceNo).padStart(4, '0')}`;
        const dueOn = addDays(issuedOn, c.terms);
        const externalKey = `${COMPANY}/VENTE/${number}/V1`;
        await post(prisma, {
          sourceApp: 'easyagri',
          topic: 'agri.invoice.issued',
          externalKey,
          occurredAt: at(issuedOn),
          payload: {
            externalKey,
            invoiceNumber: number,
            issuedOn,
            customerCode: c.code,
            customerName: c.name,
            market: c.market,
            currency: c.currency,
            exchangeRate: rate.toFixed(6),
            rateDate: issuedOn,
            deliveryNotes: [`BL-${number.slice(7)}`],
            lines,
            totalExclTax: f3(total),
            totalInclTax: f3(total),
            dueOn,
          },
        });
        invoices.push({ number, issuedOn, dueOn, currency: c.currency, rate, total });
      }

      // Stock : intrants reçus en début de mois, consommés par les cycles en fin de mois.
      const stock = (type: string, sku: string, name: string, qty: number, unitCost: number, day: string, currency = 'TND') => {
        const movementId = randomUUID();
        const externalKey = `${COMPANY}/STOCK/${movementId}`;
        return post(prisma, {
          sourceApp: 'easystock',
          topic: 'stock.movement.posted',
          externalKey,
          occurredAt: at(day),
          payload: {
            movementId,
            type,
            productId: randomUUID(),
            sku,
            productName: name,
            unit: sku.startsWith('EMB') ? 'u' : 'kg',
            warehouseId: randomUUID(),
            warehouseCode: 'MAG-FERME',
            quantity: f3(qty),
            unitCost: f3(unitCost),
            totalCost: f3(qty * unitCost),
            currency,
            balanceAfter: f3(Math.abs(qty)),
            lotNumber: null,
            expiryDate: null,
            referenceType: qty < 0 ? 'CYCLE' : null,
            referenceId: qty < 0 ? `S0${1 + (mo % 4)}-${year}` : null,
            reason: null,
          },
        });
      };
      const d5 = `${month}-${String(Math.min(5, lastDay)).padStart(2, '0')}`;
      const kgNpk = Math.round(between(300, 900));
      await stock('RECEIPT', 'ENG-NPK', 'Engrais NPK 20-20-20', kgNpk, 2.45, d5);
      if (mo < thisMonth) await stock('ADJUSTMENT_OUT', 'ENG-NPK', 'Engrais NPK 20-20-20', -Math.round(kgNpk * between(0.7, 0.95)), 2.45, `${month}-${lastDay}`);
      if (SEASON[mo - 1] >= 4) await stock('RECEIPT', 'EMB-BARQ-250', 'Barquette 250 g', Math.round(between(8000, 20000)), 0.085, d5);

      // Paie : approuvée dans EasyRH & Paie et transmise pour chaque mois terminé.
      if (mo < thisMonth) {
        const headcount = Math.round(18 + SEASON[mo - 1] * 4 + between(-2, 2));
        const gross = Math.round(headcount * between(690, 760) * 1000) / 1000;
        const c = (r: number) => Math.round(gross * r * 1000) / 1000;
        const contributions = [
          { code: 'CNSS_SALARIALE', amount: f3(c(0.0918)) },
          { code: 'IRPP', amount: f3(c(0.045)) },
          { code: 'CSS', amount: f3(c(0.005)) },
          { code: 'CNSS_PATRONALE', amount: f3(c(0.1657)) },
          { code: 'AT', amount: f3(c(0.005)) },
          { code: 'TFP', amount: f3(c(0.01)) },
          { code: 'FOPROLOS', amount: f3(c(0.01)) },
        ];
        // Novembre : une retenue d'assurance groupe ajoutée dans la paie, sans règle d'imputation (anomalie).
        if (mo === thisMonth - 1) contributions.push({ code: 'ASSURANCE_GROUPE', amount: f3(headcount * 8) });
        const sal = contributions.filter((x) => !['CNSS_PATRONALE', 'AT', 'TFP', 'FOPROLOS'].includes(x.code)).reduce((a, x) => a + Number(x.amount), 0);
        const pat = contributions.filter((x) => ['CNSS_PATRONALE', 'AT', 'TFP', 'FOPROLOS'].includes(x.code)).reduce((a, x) => a + Number(x.amount), 0);
        const externalKey = `${COMPANY}/PAIE/${month}`;
        await post(prisma, {
          sourceApp: 'easyrh',
          topic: 'paie.period.approved',
          externalKey,
          occurredAt: at(addDays(`${month}-01`, 33)),
          payload: { periodId: randomUUID(), period: month, externalKey, headcount, gross: f3(gross), net: f3(gross - sal), employerCost: f3(gross + pat), contributions, costBreakdown: [] },
        });
      }
    }
    // Emballages importés facturés en euros : la devise n'est pas gérée en stock (anomalie).
    const movementId = randomUUID();
    await post(prisma, {
      sourceApp: 'easystock',
      topic: 'stock.movement.posted',
      externalKey: `${COMPANY}/STOCK/${movementId}`,
      occurredAt: at(today),
      payload: { movementId, type: 'RECEIPT', productId: randomUUID(), sku: 'EMB-CART-5KG', productName: 'Carton export 5 kg', unit: 'u', warehouseId: randomUUID(), warehouseCode: 'STATION', quantity: '2000.000', unitCost: '0.420', totalCost: '840.000', currency: 'EUR', balanceAfter: '2000.000', lotNumber: null, expiryDate: null, referenceType: null, referenceId: null, reason: null },
    });

    // Encaissements : la plupart des factures échues sont réglées, parfois en deux fois et à un autre cours.
    const audit = new AuditService(prisma);
    const receivables = new ReceivablesService(prisma, audit);
    const admin = await prisma.user.findFirst({ where: { role: 'COMPTA_ADMIN' } });
    const u: AuthUser = { userId: admin?.id ?? randomUUID(), sessionId: 'demo', role: 'COMPTA_ADMIN', permissions: [] };
    let paid = 0;
    for (const inv of invoices) {
      const late = rnd();
      const paidOn = addDays(inv.dueOn, Math.round(between(-10, 20)));
      if (paidOn > today || late < 0.12) continue;
      const payRate = () => (inv.currency === 'TND' ? '1' : between(inv.rate - 0.04, inv.rate + 0.04).toFixed(4));
      if (rnd() < 0.25) {
        const first = Math.round(inv.total * 0.4 * 1000) / 1000;
        await receivables.pay(u, { invoiceNumber: inv.number, paidOn: addDays(inv.issuedOn, 10) > today ? inv.issuedOn : addDays(inv.issuedOn, 10), amount: f3(first), exchangeRate: payRate(), treasury: 'BANQUE', reference: 'acompte' });
        await receivables.pay(u, { invoiceNumber: inv.number, paidOn, amount: f3(inv.total - first), exchangeRate: payRate(), treasury: 'BANQUE', reference: 'solde' });
      } else {
        await receivables.pay(u, { invoiceNumber: inv.number, paidOn, amount: f3(inv.total), exchangeRate: payRate(), treasury: inv.currency === 'TND' && rnd() < 0.3 ? 'CAISSE' : 'BANQUE', reference: null });
      }
      paid++;
    }

    // Mois clôturés : tous ceux qui précèdent le mois de l'anomalie de paie.
    for (let mo = 1; mo < thisMonth - 1; mo++) await prisma.lockedMonth.create({ data: { month: `${year}-${String(mo).padStart(2, '0')}`, lockedById: admin?.id ?? null } });

    const [entries, anomalies] = await Promise.all([prisma.entry.count(), prisma.anomaly.count({ where: { status: 'OPEN' } })]);
    console.log(`Démonstration : ${invoices.length} factures, ${paid} encaissées, ${entries} écritures, ${anomalies} anomalie(s) ouverte(s).`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
