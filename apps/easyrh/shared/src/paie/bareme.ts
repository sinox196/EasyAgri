import { z } from 'zod';

/**
 * Barème de paie tunisien, versionné par date d'effet. Chaque loi de finances ou décret (SMIG, CNSS)
 * donne une nouvelle version : on ne modifie jamais une version déjà utilisée par une période approuvée.
 *
 * Les valeurs par défaut ci-dessous sont celles en vigueur au 1er janvier 2025 d'après les textes publiés
 * (LF 2025, décrets SMIG/SMAG 2024-419 et 420, CNSS). Elles doivent être validées par le comptable ou
 * l'expert-comptable de Zina Fresh avant la première paie réelle.
 */

const pct = z.string().regex(/^\d{1,3}(\.\d{1,4})?$/, 'taux en %, ex. « 9.68 »');
const amount = z.string().regex(/^\d+(\.\d{1,3})?$/, 'montant en DT, ex. « 528.320 »');
const day = z.iso.date({ message: 'date invalide' });

export const CNSS_REGIMES = ['RSNA', 'RSAA', 'RSA'] as const;
export type CnssRegime = (typeof CNSS_REGIMES)[number];

export const CNSS_REGIME_LABELS: Record<CnssRegime, string> = {
  RSNA: 'Salariés non agricoles (RSNA)',
  RSAA: 'Salariés agricoles — régime amélioré (RSAA)',
  RSA: 'Salariés agricoles — régime de base (RSA, assiette forfaitaire SMAG)',
};

const regimeSchema = z.object({
  /** Part salariale CNSS (%). */
  employee: pct,
  /** Part patronale CNSS (%). */
  employer: pct,
  /** REEL : salaire brut soumis. FORFAIT_SMAG : SMAG journalier × jours forfaitaires par mois. */
  base: z.enum(['REEL', 'FORFAIT_SMAG']),
  /** Jours retenus par mois pour l'assiette forfaitaire (45 jours par trimestre = 15). */
  forfaitDaysPerMonth: z.number().int().min(1).max(31).default(15),
  /** Taxe de formation professionnelle (%, patronale). */
  tfp: pct,
  /** FOPROLOS (%, patronal). */
  foprolos: pct,
});

export const baremeSchema = z.object({
  effectiveFrom: day,
  label: z.string().trim().min(1).max(120),
  regimes: z.object({ RSNA: regimeSchema, RSAA: regimeSchema, RSA: regimeSchema }),
  /** Accident du travail (%, patronal) : taux notifié par la CNSS selon l'activité. */
  accidentTravail: pct,
  irpp: z.object({
    /** Tranches annuelles : `upTo` = borne haute en DT (null pour la dernière). */
    brackets: z
      .array(z.object({ upTo: amount.nullable(), rate: pct }))
      .min(1)
      .refine((b) => b[b.length - 1].upTo === null, 'la dernière tranche doit être ouverte (upTo vide)'),
    /** Déduction pour frais professionnels : % du revenu net, plafonnée par an. */
    fraisProRate: pct,
    fraisProCapAnnual: amount,
    headOfFamily: amount,
    perChild: amount,
    maxChildren: z.number().int().min(0).max(10),
  }),
  css: z.object({
    /** Contribution sociale de solidarité (%) sur le revenu net imposable annuel. */
    rate: pct,
    /** Revenu annuel en dessous duquel la CSS n'est pas due. */
    exemptUpToAnnual: amount,
  }),
  minimums: z.object({
    smig48Monthly: amount,
    smig40Monthly: amount,
    smagDaily: amount,
  }),
  overtime: z.object({
    /** Majoration des heures supplémentaires normales (%). */
    normal: pct,
    /** Majoration des heures de nuit, repos ou jours fériés (%). */
    special: pct,
  }),
  /** Jours ouvrables par mois pour la retenue d'absence d'un mensuel (26 en Tunisie). */
  workingDaysPerMonth: z.number().int().min(20).max(31),
});

export type Bareme = z.infer<typeof baremeSchema>;
export type RegimeRates = Bareme['regimes'][CnssRegime];

export const DEFAULT_BAREME: Bareme = {
  effectiveFrom: '2025-01-01',
  label: 'LF 2025 — CNSS, IRPP 8 tranches, SMIG/SMAG 2025',
  regimes: {
    // RSNA à partir de janvier 2025 : 9,68 % / 17,07 % (dont 0,5 % + 0,5 % perte d'emploi).
    RSNA: { employee: '9.68', employer: '17.07', base: 'REEL', forfaitDaysPerMonth: 15, tfp: '1', foprolos: '1' },
    // RSAA : 7,49 % / 12,98 % sur le salaire réel (6,99 % + 0,5 % perte d'emploi ; 7,49 % figure sur les
    // bulletins Zina Fresh de 2025). Part patronale à confirmer par le comptable.
    RSAA: { employee: '7.49', employer: '12.98', base: 'REEL', forfaitDaysPerMonth: 15, tfp: '0', foprolos: '0' },
    // RSA : 4,57 % / 7,72 % sur un salaire forfaitaire (SMAG × 45 jours par trimestre).
    RSA: { employee: '4.57', employer: '7.72', base: 'FORFAIT_SMAG', forfaitDaysPerMonth: 15, tfp: '0', foprolos: '0' },
  },
  accidentTravail: '0.5',
  irpp: {
    brackets: [
      { upTo: '5000', rate: '0' },
      { upTo: '10000', rate: '15' },
      { upTo: '20000', rate: '25' },
      { upTo: '30000', rate: '30' },
      { upTo: '40000', rate: '33' },
      { upTo: '50000', rate: '36' },
      { upTo: '70000', rate: '38' },
      { upTo: null, rate: '40' },
    ],
    fraisProRate: '10',
    fraisProCapAnnual: '2000',
    headOfFamily: '300',
    perChild: '100',
    maxChildren: 4,
  },
  css: { rate: '0.5', exemptUpToAnnual: '5000' },
  minimums: { smig48Monthly: '528.320', smig40Monthly: '448.238', smagDaily: '20.320' },
  overtime: { normal: '25', special: '50' },
  workingDaysPerMonth: 26,
};

/** Régime CNSS par défaut selon le régime de paie transmis par EasyRH. */
export function defaultCnssRegime(payRegime: string): CnssRegime {
  return payRegime === 'AGRICOLE' ? 'RSAA' : 'RSNA';
}
