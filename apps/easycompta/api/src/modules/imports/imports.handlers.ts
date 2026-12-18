import { ImportRegistry, Issue, issue, LineError } from '@easy/import-kit';
import { fromMillimes, toMillimes } from '@easy/compta-shared';
import { AuthUser } from '../../common/context';
import { toDate, toDay } from '../../common/dates';
import { Prisma, PrismaService, Tx } from '../../prisma';
import { postEntry, PostingError } from '../ledger/engine';
import { toTnd } from '../ledger/postings';

type S = string | null;

/** Clé de la pièce d'à-nouveaux reprise de l'ancien logiciel (une seule pièce active). */
export const OPENING_KEY = 'migration:a-nouveaux';
const m = (v: S) => (v ? toMillimes(v) : 0);
const rateUnits = (rate: string) => Math.round(Number(rate) * 1_000_000);

/** Les imports se font d'un bloc : tout ou rien, avec un délai adapté aux gros fichiers. */
function bulk<T>(prisma: PrismaService, fn: (tx: Tx) => Promise<T>) {
  return prisma.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 300_000, maxWait: 10_000 });
}

function openingEntry(db: PrismaService | Tx) {
  return db.entry.findFirst({ where: { externalKey: OPENING_KEY, reversedBy: null, origin: { not: 'REVERSAL' } }, include: { lines: true } });
}

export function comptaImports(prisma: PrismaService): ImportRegistry<AuthUser> {
  const reg = new ImportRegistry<AuthUser>('EasyCompta');

  reg.register({
    spec: {
      kind: 'plan-comptable',
      title: 'Plan comptable',
      description: 'Les comptes de l’ancien logiciel (8 chiffres, classes 1 à 7). Les comptes existants sont mis à jour ; aucun compte n’est supprimé.',
      key: 'code',
      columns: [
        { key: 'code', header: 'Compte', type: 'text', required: true, maxLength: 8, example: '41100000', help: '8 chiffres. Format Texte pour garder les zéros.', aliases: ['N° compte', 'Numéro de compte', 'Code'] },
        { key: 'label', header: 'Libellé', type: 'text', required: true, maxLength: 120, example: 'Clients' },
        { key: 'active', header: 'Actif', type: 'bool', example: 'oui', help: 'Vide = oui.' },
      ],
    },
    check: async (lines) =>
      lines.filter((l) => !/^[1-7]\d{7}$/.test(String(l.data.code))).map((l) => issue(l.line, 'Compte', '8 chiffres, de la classe 1 à 7', l.data.code)),
    commit: (lines) =>
      bulk(prisma, async (tx) => {
        let created = 0, updated = 0;
        for (const { data: d } of lines) {
          const code = d.code as string;
          const values = { label: d.label as string, active: (d.active as boolean | null) ?? true };
          const exists = await tx.account.findUnique({ where: { code } });
          await tx.account.upsert({ where: { code }, create: { code, ...values }, update: values });
          exists ? updated++ : created++;
        }
        return { created, updated };
      }),
  });

  reg.register({
    spec: {
      kind: 'a-nouveaux',
      title: 'À-nouveaux (soldes d’ouverture)',
      description:
        'La balance de l’ancien logiciel à la date de bascule : une ligne par compte (et par client ou fournisseur pour les comptes de tiers). Le tout devient une seule pièce équilibrée dans le journal AN.',
      after: ['plan-comptable'],
      columns: [
        { key: 'date', header: 'Date d’ouverture', type: 'date', required: true, example: '01/01/2027', help: 'La même date sur toutes les lignes : le premier jour de la reprise.', aliases: ["Date d'ouverture", 'Date'] },
        { key: 'account', header: 'Compte', type: 'text', required: true, maxLength: 8, example: '41100000', help: '8 chiffres, compte existant (classes 1 à 5).' },
        { key: 'label', header: 'Libellé', type: 'text', maxLength: 120, example: 'Solde clients au 31/12/2026' },
        { key: 'thirdParty', header: 'Tiers', type: 'code', maxLength: 20, example: 'FRESHEU', help: 'Code client ou fournisseur pour les comptes 401 / 411.' },
        { key: 'debit', header: 'Débit', type: 'decimal', decimals: 3, min: 0, example: '12500.000' },
        { key: 'credit', header: 'Crédit', type: 'decimal', decimals: 3, min: 0 },
      ],
    },
    check: async (lines) => {
      const out: Issue[] = [];
      const existing = await openingEntry(prisma);
      if (existing) out.push(issue(0, undefined, `Les à-nouveaux sont déjà importés (pièce ${existing.number}). Pour les refaire, contrepassez d’abord cette pièce dans EasyCompta.`));
      const accounts = new Map((await prisma.account.findMany()).map((a) => [a.code, a]));
      const dates = new Set(lines.map((l) => l.data.date as string));
      if (dates.size > 1) out.push(issue(0, 'Date d’ouverture', `une seule date attendue, ${dates.size} trouvées : ${[...dates].sort().join(', ')}`));
      const day = [...dates][0];
      if (day && (await prisma.lockedMonth.findUnique({ where: { month: day.slice(0, 7) } }))) out.push(issue(0, 'Date d’ouverture', `le mois ${day.slice(0, 7)} est clôturé`, day));
      let debit = 0, credit = 0;
      for (const { line, data: d } of lines) {
        const a = accounts.get(d.account as string);
        if (!a) out.push(issue(line, 'Compte', 'compte inconnu : importez d’abord le plan comptable', d.account));
        else if (!a.active) out.push(issue(line, 'Compte', 'compte désactivé', d.account));
        else if (!/^[1-5]/.test(a.code)) out.push(issue(line, 'Compte', 'compte de charges ou de produits (classes 6 et 7) : il est soldé à la clôture et n’a pas d’à-nouveau', d.account));
        const dl = m(d.debit as S), cl = m(d.credit as S);
        if (dl && cl) out.push(issue(line, 'Crédit', 'débit et crédit sur la même ligne : un seul des deux'));
        if (!dl && !cl) out.push(issue(line, 'Débit', 'montant au débit ou au crédit obligatoire'));
        debit += dl;
        credit += cl;
      }
      if (debit !== credit && lines.length)
        out.push(issue(lines[lines.length - 1].line, 'Crédit', `pièce déséquilibrée : débit ${fromMillimes(debit)}, crédit ${fromMillimes(credit)} (écart ${fromMillimes(Math.abs(debit - credit))})`));
      return out;
    },
    commit: (lines, u) =>
      bulk(prisma, async (tx) => {
        if (await openingEntry(tx)) throw new LineError(0, 'Les à-nouveaux viennent d’être importés par quelqu’un d’autre.');
        const day = lines[0].data.date as string;
        let posted;
        try {
          posted = await postEntry(tx, {
            journal: 'AN',
            entryDate: day,
            label: `À-nouveaux au ${day.split('-').reverse().join('/')} — reprise de l’ancien logiciel`,
            origin: 'MANUAL',
            sourceApp: 'migration',
            externalKey: OPENING_KEY,
            createdById: u.userId,
            lines: lines.map(({ data: d }) => ({ account: d.account as string, label: (d.label as S) ?? null, debit: m(d.debit as S), credit: m(d.credit as S), thirdParty: (d.thirdParty as S) ?? null })),
          });
        } catch (e) {
          if (e instanceof PostingError) throw new LineError(0, e.message);
          throw e;
        }
        return { created: lines.length, notes: [`Pièce ${posted.number} passée dans le journal AN.`, 'Importez ensuite les créances clients ouvertes pour suivre leurs encaissements.'] };
      }),
  });

  reg.register({
    spec: {
      kind: 'creances',
      title: 'Créances clients ouvertes',
      description:
        'Les factures pas encore payées à la date de bascule, pour suivre leurs encaissements et les retards. Leur montant est déjà dans les à-nouveaux (compte client) : importez les à-nouveaux d’abord.',
      key: 'invoiceNumber',
      after: ['a-nouveaux'],
      columns: [
        { key: 'invoiceNumber', header: 'N° facture', type: 'text', required: true, maxLength: 40, example: 'F-2026-0412', aliases: ['Facture', 'Numéro de facture'] },
        { key: 'customerCode', header: 'Code client', type: 'code', required: true, maxLength: 20, example: 'FRESHEU', help: 'Le même code que dans EasyAgri.' },
        { key: 'customerName', header: 'Nom du client', type: 'text', required: true, maxLength: 120, example: 'FreshEU GmbH', aliases: ['Client'] },
        { key: 'market', header: 'Marché', type: 'enum', required: true, values: ['LOCAL', 'EXPORT'], labels: { LOCAL: 'Local', EXPORT: 'Export' }, example: 'Export' },
        { key: 'currency', header: 'Devise', type: 'code', maxLength: 3, example: 'EUR', help: 'Vide = TND.' },
        { key: 'exchangeRate', header: 'Taux de change', type: 'decimal', decimals: 6, min: 0, example: '3.385', help: 'Taux de la facture (1 devise = x TND). Vide pour le TND.' },
        { key: 'issuedOn', header: 'Date facture', type: 'date', required: true, example: '20/11/2026' },
        { key: 'dueOn', header: 'Échéance', type: 'date', required: true, example: '19/01/2027' },
        { key: 'total', header: 'Montant facture', type: 'decimal', decimals: 3, min: 0, required: true, example: '8400.000', help: 'Montant total, en devise.', aliases: ['Montant TTC', 'Total'] },
        { key: 'paid', header: 'Déjà encaissé', type: 'decimal', decimals: 3, min: 0, example: '0', help: 'Acomptes déjà reçus, en devise. Vide = 0.' },
      ],
    },
    check: async (lines) => {
      const out: Issue[] = [];
      if (!(await openingEntry(prisma))) out.push(issue(0, undefined, 'Importez d’abord les à-nouveaux : les créances s’y rattachent.'));
      const existing = new Map((await prisma.receivable.findMany({ where: { invoiceNumber: { in: lines.map((l) => l.data.invoiceNumber as string) } }, include: { payments: { select: { id: true } } } })).map((r) => [r.invoiceNumber, r]));
      const opening = await openingEntry(prisma);
      for (const { line, data: d } of lines) {
        const cur = (d.currency as S) ?? 'TND';
        if (!/^[A-Z]{3}$/.test(cur)) out.push(issue(line, 'Devise', 'code à 3 lettres attendu (TND, EUR…)', d.currency));
        if (cur === 'TND' && d.exchangeRate && Number(d.exchangeRate) !== 1) out.push(issue(line, 'Taux de change', 'facture en TND : taux 1 ou vide', d.exchangeRate));
        if (cur !== 'TND' && !(Number(d.exchangeRate) > 0)) out.push(issue(line, 'Taux de change', `obligatoire pour une facture en ${cur}`));
        if (d.market === 'LOCAL' && cur !== 'TND') out.push(issue(line, 'Devise', 'un client local est facturé en TND', d.currency));
        if ((d.dueOn as string) < (d.issuedOn as string)) out.push(issue(line, 'Échéance', 'avant la date de facture', d.dueOn));
        if (!(m(d.total as string) > 0)) out.push(issue(line, 'Montant facture', 'montant positif attendu', d.total));
        else if (m(d.paid as S) >= m(d.total as string)) out.push(issue(line, 'Déjà encaissé', 'la facture est soldée : ne l’importez pas', d.paid));
        const r = existing.get(d.invoiceNumber as string);
        if (r && r.entryId !== opening?.id) out.push(issue(line, 'N° facture', 'facture déjà suivie dans EasyCompta (venue d’EasyAgri)', d.invoiceNumber));
        else if (r?.payments.length) out.push(issue(line, 'N° facture', 'des encaissements sont déjà saisis sur cette facture : elle ne peut plus être réimportée', d.invoiceNumber));
      }
      return out;
    },
    commit: (lines) =>
      bulk(prisma, async (tx) => {
        const opening = await openingEntry(tx);
        if (!opening) throw new LineError(0, 'Importez d’abord les à-nouveaux.');
        let created = 0, updated = 0, remaining = 0;
        for (const { data: d } of lines) {
          const code = d.customerCode as string;
          const market = d.market as 'LOCAL' | 'EXPORT';
          await tx.customer.upsert({ where: { code }, create: { code, name: d.customerName as string, market }, update: { name: d.customerName as string, market } });
          const currency = (d.currency as S) ?? 'TND';
          const rate = currency === 'TND' ? '1' : (d.exchangeRate as string);
          const total = m(d.total as string), paid = m(d.paid as S);
          const totalTnd = toTnd(total, rateUnits(rate));
          const settledTnd = toTnd(paid, rateUnits(rate));
          remaining += totalTnd - settledTnd;
          const values = {
            customerCode: code,
            market,
            currency,
            exchangeRate: rate,
            issuedOn: toDate(d.issuedOn as string),
            dueOn: toDate(d.dueOn as string),
            totalCurrency: fromMillimes(total),
            totalTnd: fromMillimes(totalTnd),
            paidCurrency: fromMillimes(paid),
            settledTnd: fromMillimes(settledTnd),
            fullyPaid: false,
            entryId: opening.id,
          };
          const invoiceNumber = d.invoiceNumber as string;
          const exists = await tx.receivable.findUnique({ where: { invoiceNumber } });
          await tx.receivable.upsert({ where: { invoiceNumber }, create: { invoiceNumber, ...values }, update: values });
          exists ? updated++ : created++;
        }
        // Rapprochement avec le solde des comptes clients (411) des à-nouveaux.
        const all = await tx.receivable.findMany({ where: { entryId: opening.id } });
        const open = all.reduce((a, r) => a + toMillimes(r.totalTnd.toFixed(3)) - toMillimes(r.settledTnd.toFixed(3)), 0);
        const ledger = opening.lines.filter((l) => l.accountCode.startsWith('411')).reduce((a, l) => a + toMillimes(l.debit.toFixed(3)) - toMillimes(l.credit.toFixed(3)), 0);
        const notes = [`Reste dû importé dans ce fichier : ${fromMillimes(remaining)} TND.`];
        notes.push(
          open === ledger
            ? `Les créances ouvertes (${fromMillimes(open)} TND) correspondent au solde clients des à-nouveaux au ${toDay(opening.entryDate)}.`
            : `Écart à vérifier : créances ouvertes ${fromMillimes(open)} TND, solde des comptes 411 dans les à-nouveaux ${fromMillimes(ledger)} TND.`,
        );
        return { created, updated, notes };
      }),
  });

  return reg;
}
