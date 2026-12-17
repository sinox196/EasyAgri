import { z } from 'zod';
import { ACTIVITY_CODES, MARKETS } from './catalog';
import { ROLES } from './roles';

const text = (max: number) => z.string().trim().min(1, 'obligatoire').max(max, `${max} caractères maximum`);
const optText = (max: number) =>
  z.string().trim().max(max, `${max} caractères maximum`).optional().nullable().transform((v) => (v ? v : null));
export const daySchema = z.iso.date({ message: 'date invalide' });
const code = (max: number) => z.string().trim().min(1, 'obligatoire').max(max).regex(/^[A-Z0-9-]+$/, 'majuscules, chiffres et tirets');
/** Décimal positif en texte, `places` décimales au plus. */
const dec = (places: number, max?: number) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .pipe(z.string().regex(new RegExp(`^\\d+(\\.\\d{1,${places}})?$`), `nombre positif, ${places} décimales au plus`))
    .refine((v) => max === undefined || Number(v) <= max, `${max} au maximum`);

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

// ─────────── Exploitation ───────────

export const greenhouseSchema = z.object({
  code: code(10),
  name: text(80),
  siteCode: code(20).default('FERME'),
  areaM2: z.coerce.number().int().min(1, 'surface obligatoire').max(1_000_000),
  active: z.boolean().default(true),
});

export const cycleSchema = z
  .object({
    greenhouseId: z.uuid(),
    variety: text(60),
    sku: code(30),
    campaign: z.string().trim().regex(/^\d{4}-\d{4}$/, 'campagne AAAA-AAAA, ex. 2026-2027'),
    plantedOn: daySchema,
    plannedEndOn: daySchema.optional().nullable().transform((v) => v ?? null),
    targetKg: dec(3).optional().nullable().transform((v) => v ?? null),
  })
  .refine((c) => !c.plannedEndOn || c.plannedEndOn > c.plantedOn, { message: 'fin prévue après la plantation', path: ['plannedEndOn'] });

export const closeCycleSchema = z.object({ closedOn: daySchema });

export const treatmentSchema = z.object({
  greenhouseId: z.uuid(),
  appliedOn: daySchema,
  product: text(80),
  activeSubstance: optText(80),
  dose: text(40),
  target: optText(80),
  darDays: z.coerce.number().int().min(0).max(120),
  reentryHours: z.coerce.number().int().min(0).max(240).default(0),
  applicatorId: z.uuid().optional().nullable().transform((v) => v ?? null),
  notes: optText(300),
});
export const cancelSchema = z.object({ reason: text(300) });

// ─────────── Salariés (copie EasyRH, ou saisie si EasyRH n'est pas relié) ───────────

export const manualWorkerSchema = z.object({
  matricule: code(20),
  displayName: text(120),
  contractType: z.enum(['CDI', 'CDD', 'SAISONNIER', 'OCCASIONNEL', 'STAGE']),
  siteCodes: z.array(code(20)).min(1, 'au moins un site'),
  teamCode: optText(20),
  hiredOn: daySchema,
});
export const workerListQuery = z.object({
  q: z.string().trim().max(60).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'LEFT', 'ALL']).default('ACTIVE'),
  team: z.string().trim().max(20).optional(),
});

// ─────────── Pointage ───────────

export const createSheetSchema = z.object({ workDate: daySchema, label: text(80), teamCode: optText(20) });

export const segmentSchema = z.object({
  workerId: z.uuid(),
  greenhouseId: z.uuid().optional().nullable().transform((v) => v ?? null),
  activity: z.enum(ACTIVITY_CODES as [string, ...string[]]),
  hours: dec(2, 12).refine((v) => Number(v) > 0, 'au moins 0,25 h'),
  note: optText(120),
});
export type SegmentInput = z.infer<typeof segmentSchema>;

export const saveSegmentsSchema = z.object({
  segments: z.array(segmentSchema).max(500),
  /** Verrou optimiste : version de la fiche lue. */
  version: z.number().int().min(1),
});
export const sheetListQuery = z.object({
  from: daySchema.optional(),
  to: daySchema.optional(),
  status: z.enum(['DRAFT', 'VALIDATED', 'ALL']).default('ALL'),
});

// ─────────── Récolte, lots, qualité ───────────

export const harvestLotSchema = z
  .object({
    greenhouseId: z.uuid(),
    harvestedOn: daySchema,
    crates: z.coerce.number().int().min(1).max(10_000),
    grossKg: dec(3, 100_000),
    tareKg: dec(3, 100_000),
    scaleRef: optText(40),
  })
  .refine((l) => Number(l.grossKg) > Number(l.tareKg), { message: 'le brut doit dépasser la tare', path: ['tareKg'] });

export const lotStatusSchema = z.object({ status: z.enum(['RELEASED', 'BLOCKED', 'RECALLED']), reason: text(300) });
export const lotListQuery = z.object({
  from: daySchema.optional(),
  to: daySchema.optional(),
  status: z.enum(['PROVISIONAL', 'RELEASED', 'BLOCKED', 'RECALLED', 'ALL']).default('ALL'),
  greenhouseId: z.uuid().optional(),
});

// ─────────── Commerce ───────────

export const customerSchema = z.object({
  code: code(20),
  name: text(120),
  country: z.string().trim().length(2, 'code pays ISO à 2 lettres').transform((v) => v.toUpperCase()),
  market: z.enum(MARKETS),
  currency: z.string().trim().length(3).transform((v) => v.toUpperCase()),
  paymentTermsDays: z.coerce.number().int().min(0).max(180).default(30),
  active: z.boolean().default(true),
});

export const invoiceLineSchema = z.object({
  sku: code(30),
  description: text(120),
  quantityKg: dec(3).refine((v) => Number(v) > 0, 'quantité positive'),
  unitPrice: dec(3).refine((v) => Number(v) > 0, 'prix positif'),
});
export const invoiceSchema = z.object({
  customerId: z.uuid(),
  issuedOn: daySchema,
  currency: z.string().trim().length(3).transform((v) => v.toUpperCase()),
  /** Cours en TND pour 1 unité de la devise (1 pour TND). */
  exchangeRate: dec(6).refine((v) => Number(v) > 0, 'cours positif'),
  rateDate: daySchema,
  vatRate: dec(2, 30).default('0'),
  deliveryNotes: z.array(z.string().trim().min(1).max(40)).max(50).default([]),
  lines: z.array(invoiceLineSchema).min(1, 'au moins une ligne').max(100),
});
export type InvoiceInput = z.infer<typeof invoiceSchema>;
