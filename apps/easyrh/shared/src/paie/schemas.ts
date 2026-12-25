import { z } from 'zod';
import { payItemSchema, payProfileSchema, payVariablesSchema } from './engine';

const text = (max: number) => z.string().trim().min(1, 'obligatoire').max(max, `${max} caractères maximum`);
const money = z.string().regex(/^\d+(\.\d{1,3})?$/, 'montant en DT, ex. « 850.000 »');
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mois AAAA-MM attendu');

export const PERIOD_STATUSES = ['DRAFT', 'CALCULATED', 'PREPARED', 'APPROVED'] as const;
export type PeriodStatus = (typeof PERIOD_STATUSES)[number];
export const PERIOD_STATUS_LABELS: Record<PeriodStatus, string> = {
  DRAFT: 'Saisie des variables',
  CALCULATED: 'Calculée',
  PREPARED: 'Préparée (1re validation)',
  APPROVED: 'Approuvée',
};
export const VARIABLE_SOURCES = ['MANUEL', 'EASYAGRI', 'POINTEUSE'] as const;
export type VariableSource = (typeof VARIABLE_SOURCES)[number];

export const MARITAL_STATUSES = ['CELIBATAIRE', 'MARIE', 'DIVORCE', 'VEUF'] as const;
export type MaritalStatus = (typeof MARITAL_STATUSES)[number];
export const MARITAL_LABELS: Record<MaritalStatus, string> = { CELIBATAIRE: 'Célibataire', MARIE: 'Marié(e)', DIVORCE: 'Divorcé(e)', VEUF: 'Veuf(ve)' };

export const PAYMENT_MODES = ['VIREMENT', 'ESPECES', 'CHEQUE'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
export const PAYMENT_MODE_LABELS: Record<PaymentMode, string> = { VIREMENT: 'Virement', ESPECES: 'Espèces', CHEQUE: 'Chèque' };

const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

/**
 * Fiche paie d'un salarié. Mensuel : salaire de base saisi, ou repris de la grille (catégorie + échelon)
 * quand `baseSalary` est vide — c'est le « Salaire de base : GRILLE » de l'ancien logiciel.
 */
export const profileInputSchema = payProfileSchema.extend({
  baseSalary: money.nullable().default(null),
  category: z.string().trim().max(4).regex(/^[A-Z0-9]*$/, 'lettre ou chiffre, ex. « A »').optional().nullable().transform((v) => (v ? v : null)),
  echelon: z.number().int().min(0).max(30).optional().nullable().transform((v) => v ?? null),
  maritalStatus: z.enum(MARITAL_STATUSES).default('CELIBATAIRE'),
  department: optText(60),
  service: optText(60),
  fonction: optText(60),
  paymentMode: z.enum(PAYMENT_MODES).default('VIREMENT'),
  cnssNumber: z
    .string()
    .trim()
    .max(20)
    .regex(/^[0-9-]*$/, 'chiffres et tirets uniquement')
    .optional()
    .nullable()
    .transform((v) => (v ? v : null)),
  rib: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, ''))
    .pipe(z.string().regex(/^(\d{20})?$/, 'RIB : 20 chiffres'))
    .optional()
    .nullable()
    .transform((v) => (v ? v : null)),
  bank: optText(60),
  /** Verrou optimiste. */
  version: z.number().int().min(0).optional(),
});
export type ProfileInput = z.infer<typeof profileInputSchema>;

/** Grille de salaire : catégorie + échelon → salaire de base mensuel et prime de technicité par jour. */
export const gradeInputSchema = z.object({
  category: z.string().trim().min(1).max(4).regex(/^[A-Z0-9]+$/, 'lettre ou chiffre, ex. « A »'),
  echelon: z.number().int().min(0).max(30),
  baseSalary: money,
  technicityPerDay: money.default('0'),
  label: optText(80),
});
export type GradeInput = z.infer<typeof gradeInputSchema>;

export const paySettingsSchema = z.object({
  /** Libellé de la ligne versée après le net pour les primes de rendement (*001). */
  rendementLabel: text(60),
  companyAddress: optText(120),
  companyCnss: optText(20),
  /** Date de paie imprimée sur le bulletin (jour du mois suivant). */
  payDay: z.number().int().min(1).max(28).default(11),
});
export type PaySettings = z.infer<typeof paySettingsSchema>;

export const createPeriodSchema = z.object({ month: monthSchema });
export const variablesInputSchema = payVariablesSchema;
export const simulateSchema = z.object({ profile: payProfileSchema, variables: payVariablesSchema });
export const approveSchema = z.object({ comment: z.string().trim().max(300).optional() });
export const reopenSchema = z.object({ reason: text(300) });

export const payEmployeeListQuery = z.object({
  q: z.string().trim().max(60).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'LEFT', 'ALL']).default('ACTIVE'),
  profile: z.enum(['ALL', 'MISSING']).default('ALL'),
});

export { payItemSchema };
