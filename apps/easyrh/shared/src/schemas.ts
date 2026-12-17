import { z } from 'zod';
import { CONTRACT_TYPES, EMPLOYEE_STATUSES, PAY_REGIMES } from './enums';
import { ROLES } from './roles';

const day = z.iso.date({ message: 'date invalide' });
const text = (max: number) => z.string().trim().min(1, 'obligatoire').max(max, `${max} caractères maximum`);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const code = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .regex(/^[A-Z0-9_-]+$/, 'majuscules, chiffres, - et _ uniquement');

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
export const updateUserSchema = z.object({
  fullName: text(120).optional(),
  role: z.enum(ROLES).optional(),
  isActive: z.boolean().optional(),
});
export const resetPasswordSchema = z.object({ temporaryPassword: passwordSchema });

export const siteSchema = z.object({ code, name: text(120), isActive: z.boolean().default(true) });
export const teamSchema = z.object({
  code,
  name: text(120),
  siteId: z.uuid(),
  leaderUserId: z.uuid().nullable().optional(),
  isActive: z.boolean().default(true),
});

export const contractSchema = z
  .object({
    type: z.enum(CONTRACT_TYPES),
    payRegime: z.enum(PAY_REGIMES),
    position: text(120),
    startOn: day,
    endOn: day.nullable().optional(),
    weeklyHours: z.string().regex(/^\d{1,2}(\.\d{1,2})?$/).nullable().optional(),
    note: optionalText(500),
  })
  .refine((c) => !c.endOn || c.endOn >= c.startOn, { path: ['endOn'], message: 'fin avant le début' })
  .refine((c) => c.type === 'CDI' || !!c.endOn, { path: ['endOn'], message: 'date de fin obligatoire hors CDI' });
export type ContractInput = z.infer<typeof contractSchema>;

export const createEmployeeSchema = z.object({
  /** Vide = attribué automatiquement (ZF-00001…). */
  matricule: z.string().trim().max(30).optional().transform((v) => v || undefined),
  firstName: text(80),
  lastName: text(80),
  teamId: z.uuid().nullable().optional(),
  siteIds: z.array(z.uuid()).min(1, 'au moins un site'),
  hiredOn: day,
  contract: contractSchema,
});
export type CreateEmployeeInput = z.infer<typeof createEmployeeSchema>;

export const updateEmployeeSchema = z.object({
  firstName: text(80).optional(),
  lastName: text(80).optional(),
  teamId: z.uuid().nullable().optional(),
  siteIds: z.array(z.uuid()).min(1).optional(),
  hiredOn: day.optional(),
  /** Verrou optimiste : version lue par l'écran. */
  version: z.number().int().positive(),
});

export const leaveSchema = z.object({ leftOn: day, reason: text(300) });
export const statusReasonSchema = z.object({ reason: text(300) });

export const employeeListQuery = z.object({
  search: z.string().trim().max(80).optional(),
  status: z.enum(EMPLOYEE_STATUSES).optional(),
  teamId: z.uuid().optional(),
  siteId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const identitySchema = z.object({
  cin: z.string().trim().regex(/^\d{8}$/, '8 chiffres').nullable().optional(),
  cnssNumber: z.string().trim().max(20).nullable().optional(),
  birthDate: day.nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  emergencyContact: z.string().trim().max(200).nullable().optional(),
});

export const qualificationSchema = z
  .object({
    code,
    label: text(120),
    issuedOn: day.nullable().optional(),
    validUntil: day.nullable().optional(),
    note: optionalText(500),
  })
  .refine((q) => !q.issuedOn || !q.validUntil || q.validUntil >= q.issuedOn, { path: ['validUntil'], message: 'échéance avant délivrance' });
