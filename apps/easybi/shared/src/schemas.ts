import { z } from 'zod';
import { ROLES } from './roles';

const text = (max: number) => z.string().trim().min(1, 'obligatoire').max(max, `${max} caractères maximum`);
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

// ─────────── Indicateurs ───────────

const month = z.string().regex(/^\d{4}-\d{2}$/, 'mois AAAA-MM');
/** Période d'analyse, en mois entiers (bornes incluses). */
export const periodQuery = z
  .object({ from: month, to: month })
  .refine((q) => q.from <= q.to, { message: 'début après la fin', path: ['to'] });
export type PeriodQuery = z.infer<typeof periodQuery>;
