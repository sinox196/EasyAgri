import { z } from 'zod';
import { CNSS_REGIMES } from './bareme';
import { payItemSchema, payProfileSchema, payVariablesSchema } from './engine';
import { ROLES } from './roles';

const text = (max: number) => z.string().trim().min(1, 'obligatoire').max(max, `${max} caractères maximum`);
const day = z.iso.date({ message: 'date invalide' });
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mois AAAA-MM attendu');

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

/** Fiche paie d'un salarié (données propres à EasyPaie). */
export const profileInputSchema = payProfileSchema.extend({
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
  bank: z.string().trim().max(60).optional().nullable().transform((v) => (v ? v : null)),
  /** Verrou optimiste. */
  version: z.number().int().min(0).optional(),
});
export type ProfileInput = z.infer<typeof profileInputSchema>;

/** Salarié saisi directement dans EasyPaie (quand EasyRH n'est pas relié). */
export const manualEmployeeSchema = z.object({
  matricule: z.string().trim().min(1).max(20).regex(/^[A-Z0-9-]+$/, 'majuscules, chiffres et tirets'),
  displayName: text(120),
  contractType: z.enum(['CDI', 'CDD', 'SAISONNIER', 'OCCASIONNEL', 'STAGE']),
  payRegime: z.enum(['AGRICOLE', 'NON_AGRICOLE']),
  siteCodes: z.array(z.string().trim().min(1).max(20)).min(1, 'au moins un site'),
  teamCode: z.string().trim().max(20).optional().nullable().transform((v) => (v ? v : null)),
  hiredOn: day,
});

export const createPeriodSchema = z.object({ month: monthSchema });
export const variablesInputSchema = payVariablesSchema;
export const simulateSchema = z.object({ profile: payProfileSchema, variables: payVariablesSchema });
export const approveSchema = z.object({ comment: z.string().trim().max(300).optional() });
export const reopenSchema = z.object({ reason: text(300) });

export const employeeListQuery = z.object({
  q: z.string().trim().max(60).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'LEFT', 'ALL']).default('ACTIVE'),
  profile: z.enum(['ALL', 'MISSING']).default('ALL'),
});

export { CNSS_REGIMES, payItemSchema };
