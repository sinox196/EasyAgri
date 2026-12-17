import { fromMillimes, type Millimes } from '@easy/compta-shared';
import { toDate } from '../../common/dates';
import { Tx } from '../../prisma';

/** Pièce impossible à passer telle quelle : devient une anomalie (document reçu) ou une erreur 422 (saisie). */
export class PostingError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export interface DraftLine {
  account: string;
  label?: string | null;
  debit: Millimes;
  credit: Millimes;
  thirdParty?: string | null;
}

export interface Draft {
  journal: string;
  entryDate: string;
  label: string;
  reference?: string | null;
  origin: 'AUTO' | 'MANUAL' | 'REVERSAL';
  sourceApp: string;
  externalKey?: string | null;
  reversalOfId?: string | null;
  createdById?: string | null;
  lines: DraftLine[];
}

/** « * » : tout ; « TC-* » : préfixe ; sinon égalité exacte. */
export function keyMatches(ruleKey: string, key: string): boolean {
  if (ruleKey === '*') return true;
  if (ruleKey.endsWith('*')) return key.startsWith(ruleKey.slice(0, -1));
  return ruleKey === key;
}

/**
 * Compte d'une opération à une date : la règle active de plus forte priorité. Aucune règle, ou deux règles
 * à égalité en tête qui désignent des comptes différents → erreur explicite (jamais de compte deviné).
 */
export async function resolveAccount(tx: Tx, operation: string, key: string, market: 'LOCAL' | 'EXPORT' | null, day: string): Promise<string> {
  const d = toDate(day);
  const rules = (await tx.imputationRule.findMany({ where: { operation, active: true }, include: { account: true } })).filter(
    (r) =>
      keyMatches(r.key, key) &&
      (r.market === null || r.market === market) &&
      (!r.validFrom || r.validFrom <= d) &&
      (!r.validTo || r.validTo >= d),
  );
  const where = `${operation} / ${key}${market ? ` / ${market}` : ''} au ${day}`;
  if (!rules.length) throw new PostingError('RULE_MISSING', `Aucune règle d'imputation pour ${where}`, { operation, key, market });
  const top = Math.max(...rules.map((r) => r.priority));
  const best = rules.filter((r) => r.priority === top);
  const accounts = [...new Set(best.map((r) => r.accountCode))];
  if (accounts.length > 1) {
    throw new PostingError('RULE_AMBIGUOUS', `Règles à égalité (priorité ${top}) pour ${where} : ${accounts.join(', ')}`, { operation, key, market, accounts });
  }
  if (!best[0].account.active) throw new PostingError('ACCOUNT_INACTIVE', `Le compte ${best[0].accountCode} (${where}) est désactivé`, { account: best[0].accountCode });
  return best[0].accountCode;
}

/** Fin de mois : `2026-11` → `2026-11-30`. */
export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/**
 * Passe une pièce : mois ouvert, comptes actifs, au moins deux lignes, débit = crédit. Tous les contrôles
 * ont lieu avant la première écriture en base (aucune écriture partielle) ; la base revérifie l'équilibre
 * en fin de transaction et interdit toute modification ultérieure.
 */
export async function postEntry(tx: Tx, d: Draft): Promise<{ id: string; number: string; journal: string }> {
  const lines = d.lines.filter((l) => l.debit !== 0 || l.credit !== 0);
  for (const l of lines) {
    if (l.debit < 0 || l.credit < 0) {
      // Montant négatif : on le passe dans l'autre colonne.
      const deb = l.debit - l.credit;
      l.debit = deb > 0 ? deb : 0;
      l.credit = deb < 0 ? -deb : 0;
    } else if (l.debit && l.credit) {
      const deb = l.debit - l.credit;
      l.debit = Math.max(deb, 0);
      l.credit = Math.max(-deb, 0);
    }
  }
  const kept = lines.filter((l) => l.debit !== 0 || l.credit !== 0);
  const month = d.entryDate.slice(0, 7);
  if (await tx.lockedMonth.findUnique({ where: { month } })) throw new PostingError('MONTH_LOCKED', `Le mois ${month} est clôturé`, { month });
  const codes = [...new Set(kept.map((l) => l.account))];
  const accounts = await tx.account.findMany({ where: { code: { in: codes } } });
  const bad = codes.filter((c) => !accounts.find((a) => a.code === c && a.active));
  if (bad.length) throw new PostingError('ACCOUNT_INACTIVE', `Compte(s) inconnu(s) ou désactivé(s) : ${bad.join(', ')}`, { accounts: bad });
  const debit = kept.reduce((a, l) => a + l.debit, 0);
  const credit = kept.reduce((a, l) => a + l.credit, 0);
  if (kept.length < 2 || debit !== credit || debit === 0) {
    throw new PostingError('UNBALANCED', `Pièce déséquilibrée : débit ${fromMillimes(debit)}, crédit ${fromMillimes(credit)}`, { debit: fromMillimes(debit), credit: fromMillimes(credit) });
  }
  const year = d.entryDate.slice(0, 4);
  const key = `${d.journal}-${year}`;
  const counter = await tx.counter.upsert({ where: { key }, create: { key, value: 1 }, update: { value: { increment: 1 } } });
  const number = `${d.journal}-${year}-${String(counter.value).padStart(5, '0')}`;
  const e = await tx.entry.create({
    data: {
      journal: d.journal,
      number,
      entryDate: toDate(d.entryDate),
      label: d.label,
      reference: d.reference ?? null,
      origin: d.origin,
      sourceApp: d.sourceApp,
      externalKey: d.externalKey ?? null,
      reversalOfId: d.reversalOfId ?? null,
      createdById: d.createdById ?? null,
      totalDebit: fromMillimes(debit),
      lines: {
        create: kept.map((l, position) => ({
          position,
          accountCode: l.account,
          label: l.label ?? null,
          debit: fromMillimes(l.debit),
          credit: fromMillimes(l.credit),
          thirdParty: l.thirdParty ?? null,
        })),
      },
    },
  });
  return { id: e.id, number, journal: d.journal };
}

/** Pièce active (non contrepassée) déjà passée pour ce document. */
export async function activeEntryFor(tx: Tx, externalKey: string) {
  return tx.entry.findFirst({ where: { externalKey, origin: 'AUTO', reversedBy: null } });
}
