import { z } from 'zod';

/**
 * Primes de rendement et notes saisies par le chef de production (reprise des fichiers Excel de Zina Fresh).
 * Trois familles de fiches :
 *
 *  - HEBDO (récolte, palissage, effeuillage, couchage, taille de bourgeons, tuta…) : chaque semaine un
 *    objectif (« but de semaine ») ; pour chaque ouvrier la cadence réalisée et une note de qualité sur 10.
 *      vitesse = (cadence − objectif) ÷ objectif ; heures = vitesse × 48 si positive, sinon 0 ;
 *      coefficient qualité selon la note (≤5 : 0, 6 : 60 %, 7 : 85 %, 8 : 110 %, 9 : 120 %, 10 : 150 %) ;
 *      bonus de la semaine = heures × coefficient × taux horaire (2,66 DT).
 *    Le mois = somme des semaines + prime de présence (jours × montant) + autres montants.
 *
 *  - NOTE_JOURS (assistance + traitement, entretien + ménage) :
 *      prime = note × % par point × jours × base journalière (montant fixe, ou salaire de base ÷ 26)
 *      + autres lignes (jours de traitement × taux, majoration, prime de risque…).
 *
 *  - CRITERES (chauffeurs) : grille de critères pondérés (oui/non ou note de 1 à 5) ;
 *      prime = somme des points × 25 % × salaire de base.
 *
 * Calcul en nombres décimaux puis arrondi au millime sur le total du mois, comme les fichiers Excel
 * (ROUND(…; 3)) : les montants retrouvent ceux de novembre au millime.
 */

export const RENDEMENT_KINDS = ['HEBDO', 'NOTE_JOURS', 'CRITERES'] as const;
export type RendementKind = (typeof RENDEMENT_KINDS)[number];
export const RENDEMENT_KIND_LABELS: Record<RendementKind, string> = {
  HEBDO: 'Rendement hebdomadaire (cadence + note)',
  NOTE_JOURS: 'Note × jours de présence',
  CRITERES: 'Grille de critères',
};

export const SHEET_STATUSES = ['DRAFT', 'SUBMITTED'] as const;
export type SheetStatus = (typeof SHEET_STATUSES)[number];
export const SHEET_STATUS_LABELS: Record<SheetStatus, string> = { DRAFT: 'En saisie (chef de production)', SUBMITTED: 'Envoyée à la paie' };

const num = (max = 9, decimals = 6) => z.string().trim().regex(new RegExp(`^\\d{1,${max}}(\\.\\d{1,${decimals}})?$`), 'nombre, ex. « 12.5 »');
const money = z.string().trim().regex(/^\d{1,7}(\.\d{1,3})?$/, 'montant en DT, ex. « 2.660 »');
const label = z.string().trim().min(1, 'obligatoire').max(80);

/** Coefficient qualité par note (partie entière). Au-delà de 10 : refusé. */
export const NOTE_COEFS: Record<number, number> = { 6: 0.6, 7: 0.85, 8: 1.1, 9: 1.2, 10: 1.5 };
export function qualityCoef(note: number): number {
  if (!(note >= 0 && note <= 10)) throw new Error(`note hors barème (0 à 10) : ${note}`);
  return NOTE_COEFS[Math.floor(note)] ?? 0;
}

export const criterionSchema = z.object({
  code: z.string().trim().regex(/^[A-Z0-9_]{1,20}$/, 'code en majuscules'),
  label,
  /** Poids du critère (0.10 = 10 % de la prime maximale). */
  weight: z.string().trim().regex(/^(0(\.\d{1,4})?|1(\.0{1,4})?)$/, 'poids entre 0 et 1, ex. « 0.10 »'),
  scale: z.enum(['OUI_NON', 'NOTE_5']),
  responsible: z.string().trim().max(60).optional().nullable(),
});
export type Criterion = z.infer<typeof criterionSchema>;

export const activityParamsSchema = z.object({
  /** HEBDO : unité de la cadence (« plants / heure »). */
  unitLabel: z.string().trim().max(40).default('plants / heure'),
  /** HEBDO : taux horaire du bonus (DT). */
  hourlyRate: money.default('2.660'),
  /** HEBDO : heures de référence de la semaine. */
  hoursFactor: z.number().int().min(1).max(80).default(48),
  /** HEBDO : prime de présence par jour (palissage, couchage : 3 DT). */
  presencePerDay: money.default('0'),
  /** NOTE_JOURS : % de prime par point de note (assistance 2,5 ; entretien 2). */
  pctPerPoint: num(3).default('2.5'),
  /** NOTE_JOURS : base journalière fixe (SMAG) ou salaire de base du salarié ÷ 26. */
  dailyBase: z.enum(['FIXE', 'SALAIRE']).default('FIXE'),
  dailyAmount: money.default('20.320'),
  /** CRITERES : % du salaire de base pour la note maximale. */
  salaryPct: num(3).default('25'),
  criteria: z.array(criterionSchema).max(20).default([]),
});
export type ActivityParams = z.infer<typeof activityParamsSchema>;

export const activityInputSchema = z.object({
  code: z.string().trim().regex(/^[A-Z0-9_-]{2,20}$/, 'majuscules, chiffres, tirets'),
  label,
  kind: z.enum(RENDEMENT_KINDS),
  params: activityParamsSchema,
  isActive: z.boolean().default(true),
});
export type ActivityInput = z.infer<typeof activityInputSchema>;

export const extraSchema = z.object({ label, qty: num(5).default('1'), rate: money });
export type Extra = z.infer<typeof extraSchema>;

export const weekGoalSchema = z.object({ week: z.number().int().min(1).max(6), goal: num() });
export const sheetDataSchema = z.object({ weeks: z.array(weekGoalSchema).max(6).default([]) });
export type SheetData = z.infer<typeof sheetDataSchema>;

export const lineDataSchema = z.object({
  /** HEBDO : cadence et note par semaine (semaine non travaillée : absente). */
  weeks: z.array(z.object({ week: z.number().int().min(1).max(6), value: num(9, 15), note: num(2) })).max(6).default([]),
  /** HEBDO (prime de présence) et NOTE_JOURS. */
  presenceDays: num(2).default('0'),
  /** NOTE_JOURS : note sur 10. */
  note: num(2).default('0'),
  /**
   * NOTE_JOURS : % de prime saisi à la main (colonne « prime % » des fichiers Excel), quand il ne suit pas
   * note × % par point (ex. 21,88 au lieu de 21,875, ou un % décidé pour un gardien). Vide : calculé.
   */
  pct: z.string().trim().regex(/^\d{1,3}(\.\d{1,4})?$/, '% entre 0 et 100, ex. « 21.88 »').optional().nullable(),
  /** CRITERES : réponse par code (0/1 ou 1 à 5). */
  answers: z.record(z.string(), z.number().int().min(0).max(5)).default({}),
  extras: z.array(extraSchema).max(10).default([]),
  comment: z.string().trim().max(200).optional().nullable(),
});
export type LineData = z.infer<typeof lineDataSchema>;

export const createSheetSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mois AAAA-MM attendu'),
  activityId: z.uuid(),
  data: sheetDataSchema.default({ weeks: [] }),
});
export const updateSheetSchema = z.object({ data: sheetDataSchema });
export const sheetLineInputSchema = z.object({ employeeId: z.uuid(), data: lineDataSchema });
export const sheetLinesSchema = z.object({ lines: z.array(sheetLineInputSchema).max(400) });
export const returnSheetSchema = z.object({ reason: z.string().trim().min(1, 'obligatoire').max(300) });

export interface LineDetail {
  label: string;
  value: number;
}
export interface LineResult {
  amount: string;
  detail: LineDetail[];
}

const r3 = (v: number) => Math.round((v + Number.EPSILON) * 1000) / 1000;

/** Bonus d'une semaine (fiche HEBDO). */
export function weeklyBonus(goal: number, value: number, note: number, params: Pick<ActivityParams, 'hoursFactor' | 'hourlyRate'>): number {
  if (!(goal > 0)) return 0;
  const speed = (value - goal) / goal;
  const hours = speed > 0 ? speed * params.hoursFactor : 0;
  return hours * qualityCoef(note) * Number(params.hourlyRate);
}

/**
 * Montant du mois pour une ligne. `monthlySalary` : salaire de base du salarié (fiches NOTE_JOURS « SALAIRE »
 * et CRITERES). Lève une erreur lisible si une donnée manque.
 */
export function computeRendementLine(
  kind: RendementKind,
  params: ActivityParams,
  sheet: SheetData,
  line: LineData,
  monthlySalary: string | null,
): LineResult {
  const detail: LineDetail[] = [];
  let total = 0;
  if (kind === 'HEBDO') {
    for (const w of [...line.weeks].sort((a, b) => a.week - b.week)) {
      const goal = sheet.weeks.find((g) => g.week === w.week);
      if (!goal) throw new Error(`objectif de la semaine ${w.week} non saisi`);
      const b = weeklyBonus(Number(goal.goal), Number(w.value), Number(w.note), params);
      detail.push({ label: `Semaine ${w.week}`, value: r3(b) });
      total += b;
    }
    const presence = Number(line.presenceDays) * Number(params.presencePerDay);
    if (presence > 0) {
      detail.push({ label: `Présence ${line.presenceDays} j × ${params.presencePerDay}`, value: r3(presence) });
      total += presence;
    }
  } else if (kind === 'NOTE_JOURS') {
    const note = Number(line.note);
    qualityCoef(note); // contrôle 0–10
    let daily = Number(params.dailyAmount);
    if (params.dailyBase === 'SALAIRE') {
      if (!monthlySalary) throw new Error('salaire de base absent de la fiche paie');
      daily = Number(monthlySalary) / 26;
    }
    const manual = line.pct != null && line.pct !== '';
    if (manual && Number(line.pct) > 100) throw new Error(`% de prime au-delà de 100 : ${line.pct}`);
    const pctValue = manual ? Number(line.pct) : note * Number(params.pctPerPoint);
    const prime = (pctValue / 100) * Number(line.presenceDays) * daily;
    const how = manual ? `Note ${note} → ${line.pct} % (saisi)` : `Note ${note} × ${params.pctPerPoint} %`;
    detail.push({ label: `${how} × ${line.presenceDays} j × ${r3(daily)}`, value: r3(prime) });
    total += prime;
  } else {
    if (!monthlySalary) throw new Error('salaire de base absent de la fiche paie');
    let score = 0;
    for (const c of params.criteria) {
      const a = line.answers[c.code] ?? 0;
      const pts = c.scale === 'OUI_NON' ? (a >= 1 ? Number(c.weight) : 0) : (Number(c.weight) * Math.min(a, 5)) / 5;
      score += pts;
    }
    const prime = score * (Number(params.salaryPct) / 100) * Number(monthlySalary);
    detail.push({ label: `Score ${r3(score * 100) / 100} × ${params.salaryPct} % × ${monthlySalary}`, value: r3(prime) });
    total += prime;
  }
  for (const x of line.extras) {
    const v = Number(x.qty) * Number(x.rate);
    detail.push({ label: `${x.label} (${x.qty} × ${x.rate})`, value: r3(v) });
    total += v;
  }
  return { amount: r3(total).toFixed(3), detail };
}

/** Activités de départ, reprises des fichiers de novembre de Zina Fresh (à ajuster dans l'écran Paramètres). */
export const DEFAULT_ACTIVITIES: ActivityInput[] = [
  ...(
    [
      // Les fichiers récolte et couchage de novembre utilisent 2,54 DT (SMAG 20,320 ÷ 8) ; les autres 2,66.
      ['RECOLTE', 'Récolte', '0', '2.540'],
      ['PALISSAGE', 'Palissage', '3', '2.660'],
      ['EFFEUILLAGE', 'Effeuillage', '0', '2.660'],
      ['COUCHAGE', 'Couchage', '3', '2.540'],
      ['TAILLE_BG', 'Taille de bourgeons', '0', '2.660'],
      ['TUTA', 'Tuta', '0', '2.660'],
    ] as const
  ).map(([code, lbl, presence, rate]) =>
    activityInputSchema.parse({ code, label: lbl, kind: 'HEBDO', params: { unitLabel: 'plants / heure', hourlyRate: rate, hoursFactor: 48, presencePerDay: presence } }),
  ),
  activityInputSchema.parse({ code: 'ASSISTANCE', label: 'Assistance + traitement', kind: 'NOTE_JOURS', params: { pctPerPoint: '2.5', dailyBase: 'FIXE', dailyAmount: '20.320' } }),
  activityInputSchema.parse({ code: 'ENTRETIEN', label: 'Entretien + ménage', kind: 'NOTE_JOURS', params: { pctPerPoint: '2', dailyBase: 'SALAIRE' } }),
  // Même fichier : les salariés sans salaire de base dans la colonne SB sont calculés sur 21,336 DT par jour.
  activityInputSchema.parse({
    code: 'ENTRETIEN_FIXE',
    label: 'Entretien + ménage (base fixe)',
    kind: 'NOTE_JOURS',
    params: { pctPerPoint: '2', dailyBase: 'FIXE', dailyAmount: '21.336' },
  }),
  activityInputSchema.parse({
    code: 'CHAUFFEUR',
    label: 'Chauffeurs',
    kind: 'CRITERES',
    params: {
      salaryPct: '25',
      criteria: [
        { code: 'ABSENCE', label: 'Absentéisme (oui si ≤ 1 jour)', weight: '0.10', scale: 'OUI_NON' },
        { code: 'AVERTISSEMENT', label: 'Aucun avertissement', weight: '0.15', scale: 'OUI_NON' },
        { code: 'RECLAM_PRINC', label: 'Aucune réclamation (activité principale)', weight: '0.10', scale: 'OUI_NON' },
        { code: 'RECLAM_SEC', label: 'Aucune réclamation (activité secondaire)', weight: '0.10', scale: 'OUI_NON' },
        { code: 'NOTE_DT', label: 'Note du directeur technique (1 à 5)', weight: '0.10', scale: 'NOTE_5' },
        { code: 'NOTE_MAG', label: 'Note du responsable maintenance (1 à 5)', weight: '0.10', scale: 'NOTE_5' },
        { code: 'GASOIL', label: 'Consommation gasoil < moyenne 3 mois', weight: '0.10', scale: 'OUI_NON' },
        { code: 'MAINTENANCE', label: 'Coût maintenance < moyenne 3 mois', weight: '0.10', scale: 'OUI_NON' },
        { code: 'PROPRETE', label: 'Véhicule propre', weight: '0.05', scale: 'OUI_NON' },
        { code: 'CONTROLE', label: 'Contrôle véhicule (1 à 5)', weight: '0.10', scale: 'NOTE_5' },
      ],
    },
  }),
];
