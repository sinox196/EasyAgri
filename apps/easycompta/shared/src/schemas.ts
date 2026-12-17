import { z } from 'zod';
import { JOURNAL_CODES, OPERATION_CODES } from './catalog';
import { ROLES } from './roles';

const text = (max: number) => z.string().trim().min(1, 'obligatoire').max(max, `${max} caractères maximum`);
const optText = (max: number) =>
  z.string().trim().max(max, `${max} caractères maximum`).optional().nullable().transform((v) => (v ? v : null));
export const daySchema = z.iso.date({ message: 'date invalide' });
export const loginSchema = z.object({ email: z.email().transform((v) => v.toLowerCase()), password: z.string().min(1).max(200) });
export type LoginInput = z.infer<typeof loginSchema>;

/** 10 caractères minimum, avec au moins une lettre et un chiffre. */
export const passwordSchema = z
  .string()
  .min(10, '10 caractères minimum')
  .max(200)
  .regex(/[A-Za-z]/, 'au moins une lettre')
  .regex(/\d/, 'au moins un chiffre');

export const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema });
export const createUserSchema = z.object({
  email: z.email().transform((v) => v.toLowerCase()),
  fullName: text(120),
  role: z.enum(ROLES),
  temporaryPassword: passwordSchema,
});
export const updateUserSchema = z.object({ fullName: text(120).optional(), role: z.enum(ROLES).optional(), isActive: z.boolean().optional() });
export const resetPasswordSchema = z.object({ temporaryPassword: passwordSchema });

// ─────────── Plan comptable et règles ───────────

const accountCode = z.string().trim().regex(/^[1-7]\d{7}$/, 'compte à 8 chiffres, classe 1 à 7');
export const accountSchema = z.object({ code: accountCode, label: text(120), active: z.boolean().default(true) });
export const accountUpdate = z.object({ label: text(120).optional(), active: z.boolean().optional() });

export const ruleSchema = z.object({
  operation: z.enum(OPERATION_CODES as [string, ...string[]]),
  key: z.string().trim().min(1).max(40).regex(/^(\*|[A-Z0-9_-]+\*?)$/, '« * », un code exact, ou un préfixe suivi de *'),
  market: z.enum(['LOCAL', 'EXPORT']).nullable().default(null),
  account: accountCode,
  priority: z.coerce.number().int().min(0).max(1000).default(50),
  validFrom: daySchema.optional().nullable().transform((v) => v ?? null),
  validTo: daySchema.optional().nullable().transform((v) => v ?? null),
});

/** Modification partielle d'une règle : aucun défaut, seuls les champs envoyés changent. */
export const ruleUpdateSchema = z.object({
  operation: ruleSchema.shape.operation.optional(),
  key: ruleSchema.shape.key.optional(),
  market: z.enum(['LOCAL', 'EXPORT']).nullable().optional(),
  account: accountCode.optional(),
  priority: z.coerce.number().int().min(0).max(1000).optional(),
  validFrom: daySchema.nullable().optional(),
  validTo: daySchema.nullable().optional(),
  active: z.boolean().optional(),
});

// ─────────── Écritures ───────────

/** Montant signé non nul en texte (3 décimales au plus). */
const amount = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(',', '.').replace(/\s/g, ''))
  .pipe(z.string().regex(/^\d+(\.\d{1,3})?$/, 'montant positif, 3 décimales au plus'));

export const entryLineSchema = z
  .object({
    account: accountCode,
    label: optText(120),
    debit: amount.default('0'),
    credit: amount.default('0'),
    thirdParty: optText(30),
  })
  .refine((l) => (Number(l.debit) > 0) !== (Number(l.credit) > 0), { message: 'un débit ou un crédit, pas les deux', path: ['debit'] });

export const manualEntrySchema = z.object({
  journal: z.enum(JOURNAL_CODES as [string, ...string[]]),
  entryDate: daySchema,
  label: text(160),
  reference: optText(40),
  lines: z.array(entryLineSchema).min(2, 'au moins deux lignes').max(200),
});
export type ManualEntryInput = z.infer<typeof manualEntrySchema>;

export const entryListQuery = z.object({
  journal: z.enum(JOURNAL_CODES as [string, ...string[]]).optional(),
  from: daySchema.optional(),
  to: daySchema.optional(),
  q: z.string().trim().max(60).optional(),
});
export const periodQuery = z.object({ from: daySchema, to: daySchema });
export const reverseSchema = z.object({ entryDate: daySchema, reason: text(200) });
export const lockSchema = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/, 'mois AAAA-MM') });

// ─────────── Encaissements ───────────

export const paymentSchema = z.object({
  invoiceNumber: text(30),
  paidOn: daySchema,
  /** Montant reçu dans la devise de la facture. */
  amount: amount.refine((v) => Number(v) > 0, 'montant positif'),
  /** Cours du jour de l'encaissement (TND pour 1 unité ; 1 en dinars). */
  exchangeRate: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .pipe(z.string().regex(/^\d+(\.\d{1,6})?$/, 'cours, 6 décimales au plus'))
    .refine((v) => Number(v) > 0, 'cours positif'),
  treasury: z.enum(['BANQUE', 'CAISSE']).default('BANQUE'),
  reference: optText(40),
});
export const customerUpdateSchema = z.object({ name: text(120) });
