import { z } from 'zod';
import { CNSS_REGIMES, type Bareme, type CnssRegime } from './bareme';
import { applyRate, divRound, fromMillimes, mulQty, sum, toMillimes, type Millimes } from './money';

/**
 * Moteur de paie (fonctions pures, montants en millimes). Le même code calcule les bulletins côté
 * serveur et le simulateur côté écran : un écart entre les deux est impossible.
 *
 * Ordre de calcul d'un bulletin mensuel :
 *  1. salaire de base (mensuel moins absences / jours × taux / heures × taux) + heures supplémentaires ;
 *  2. brut soumis = base + HS + primes soumises à la CNSS ;
 *  3. CNSS salariale sur l'assiette du régime (réel ou forfait SMAG) ;
 *  4. imposable = brut soumis + primes imposables non soumises − CNSS salariale ;
 *  5. IRPP et CSS calculés sur l'annualisation (× 12) puis ramenés au mois ;
 *  6. net à payer = brut soumis + primes non soumises − CNSS − IRPP − CSS − avances ;
 *  7. coût employeur = brut + primes non soumises + CNSS patronale + accident du travail + TFP + FOPROLOS.
 */

export const PAY_MODES = ['MENSUEL', 'JOURNALIER', 'HORAIRE'] as const;
export type PayMode = (typeof PAY_MODES)[number];
export const PAY_MODE_LABELS: Record<PayMode, string> = {
  MENSUEL: 'Mensuel',
  JOURNALIER: 'Journalier',
  HORAIRE: 'Horaire',
};

const money = z.string().regex(/^\d+(\.\d{1,3})?$/, 'montant en DT, ex. « 850.000 »');
const qty = z.string().regex(/^\d{1,4}(\.\d{1,2})?$/, 'nombre, ex. « 7.5 »');

export const payProfileSchema = z.object({
  payMode: z.enum(PAY_MODES),
  /** Mensuel : salaire de base mensuel. */
  baseSalary: money.nullable().default(null),
  /** Journalier : salaire d'une journée. */
  dailyRate: money.nullable().default(null),
  /** Horaire : salaire d'une heure. */
  hourlyRate: money.nullable().default(null),
  /** Régime horaire hebdomadaire (48 h ou 40 h). */
  weeklyHours: z.union([z.literal(48), z.literal(40)]).default(48),
  cnssRegime: z.enum(CNSS_REGIMES),
  headOfFamily: z.boolean().default(false),
  children: z.number().int().min(0).max(15).default(0),
});
export type PayProfile = z.infer<typeof payProfileSchema>;

export const payItemSchema = z.object({
  label: z.string().trim().min(1, 'obligatoire').max(80),
  amount: money,
  /** Soumis aux cotisations CNSS (prime de rendement, ancienneté…). */
  cnss: z.boolean(),
  /** Imposable à l'IRPP (une indemnité de frais justifiés ne l'est pas). */
  taxable: z.boolean(),
});
export type PayItem = z.infer<typeof payItemSchema>;

export const payVariablesSchema = z.object({
  daysWorked: qty.default('0'),
  hoursWorked: qty.default('0'),
  /** Jours d'absence non payés (retenue d'un mensuel). */
  absenceDays: qty.default('0'),
  overtimeNormal: qty.default('0'),
  overtimeSpecial: qty.default('0'),
  /** Avance sur salaire à retenir. */
  advance: money.default('0'),
  items: z.array(payItemSchema).max(30).default([]),
});
export type PayVariables = z.infer<typeof payVariablesSchema>;

export interface PayLine {
  code: string;
  label: string;
  /** Base, quantité et taux affichés sur le bulletin (texte). */
  base?: string;
  rate?: string;
  /** Gain (+) ou retenue (−) du salarié, en DT. */
  amount: string;
}

export interface EmployerLine {
  code: string;
  label: string;
  base: string;
  rate: string;
  amount: string;
}

export interface PayResult {
  regime: CnssRegime;
  lines: PayLine[];
  employerLines: EmployerLine[];
  gross: string;
  cnssBase: string;
  cnssEmployee: string;
  taxableMonthly: string;
  taxableAnnual: string;
  irpp: string;
  css: string;
  nonCnssItems: string;
  advance: string;
  net: string;
  cnssEmployer: string;
  employerCost: string;
  hours: string;
  /** Coût employeur d'une heure travaillée (null si aucune heure saisie). */
  hourlyCost: string | null;
  warnings: string[];
}

/** Heures mensuelles d'un temps plein : 48 h × 52 / 12 = 208 h ; 40 h → 173,33 h. */
export function monthlyHours(weekly: 48 | 40): number {
  return weekly === 48 ? 208 : 173.33;
}

/** IRPP annuel par tranches. */
export function annualIrpp(taxable: Millimes, bareme: Bareme): Millimes {
  let tax = 0;
  let lower = 0;
  for (const b of bareme.irpp.brackets) {
    const upper = b.upTo === null ? Infinity : toMillimes(b.upTo);
    if (taxable > lower) tax += applyRate(Math.min(taxable, upper) - lower, b.rate);
    if (taxable <= upper) break;
    lower = upper;
  }
  return tax;
}

export function computePayslip(profile: PayProfile, vars: PayVariables, bareme: Bareme): PayResult {
  const p = payProfileSchema.parse(profile);
  const v = payVariablesSchema.parse(vars);
  const regime = bareme.regimes[p.cnssRegime];
  const lines: PayLine[] = [];
  const warnings: string[] = [];
  const hoursFull = monthlyHours(p.weeklyHours);

  // 1. Salaire de base et taux horaire de référence (pour les heures supplémentaires).
  let base: Millimes;
  let hourly: Millimes;
  if (p.payMode === 'MENSUEL') {
    if (!p.baseSalary) throw new Error('salaire mensuel manquant');
    const monthly = toMillimes(p.baseSalary);
    hourly = divRound(monthly * 100, Math.round(hoursFull * 100));
    lines.push({ code: 'BASE', label: 'Salaire de base', base: p.baseSalary, amount: p.baseSalary });
    base = monthly;
    if (toMillimes(v.absenceDays) > 0) {
      const perDay = divRound(monthly, bareme.workingDaysPerMonth);
      const cut = Math.min(mulQty(perDay, v.absenceDays), monthly);
      base -= cut;
      lines.push({ code: 'ABS', label: 'Absences non payées', base: v.absenceDays, rate: fromMillimes(perDay), amount: fromMillimes(-cut) });
    }
    const min = toMillimes(p.weeklyHours === 48 ? bareme.minimums.smig48Monthly : bareme.minimums.smig40Monthly);
    if (monthly < min) warnings.push(`Salaire de base inférieur au SMIG ${p.weeklyHours} h (${fromMillimes(min)} DT).`);
  } else if (p.payMode === 'JOURNALIER') {
    if (!p.dailyRate) throw new Error('salaire journalier manquant');
    const daily = toMillimes(p.dailyRate);
    hourly = divRound(daily, 8);
    base = mulQty(daily, v.daysWorked);
    lines.push({ code: 'BASE', label: 'Journées travaillées', base: v.daysWorked, rate: p.dailyRate, amount: fromMillimes(base) });
    if (daily < toMillimes(bareme.minimums.smagDaily) && p.cnssRegime !== 'RSNA')
      warnings.push(`Salaire journalier inférieur au SMAG (${bareme.minimums.smagDaily} DT).`);
  } else {
    if (!p.hourlyRate) throw new Error('salaire horaire manquant');
    hourly = toMillimes(p.hourlyRate);
    base = mulQty(hourly, v.hoursWorked);
    lines.push({ code: 'BASE', label: 'Heures travaillées', base: v.hoursWorked, rate: p.hourlyRate, amount: fromMillimes(base) });
  }

  // Heures supplémentaires.
  let overtime = 0;
  for (const [code, label, h, pctUp] of [
    ['HS', 'Heures supplémentaires', v.overtimeNormal, bareme.overtime.normal],
    ['HSS', 'Heures supplémentaires (nuit, repos, férié)', v.overtimeSpecial, bareme.overtime.special],
  ] as const) {
    if (toMillimes(h) <= 0) continue;
    const rate = hourly + applyRate(hourly, pctUp);
    const amt = mulQty(rate, h);
    overtime += amt;
    lines.push({ code, label: `${label} +${pctUp} %`, base: h, rate: fromMillimes(rate), amount: fromMillimes(amt) });
  }

  // 2. Primes et indemnités.
  const cnssItems: Millimes[] = [];
  const taxableOnly: Millimes[] = [];
  const freeItems: Millimes[] = [];
  v.items.forEach((it, i) => {
    const amt = toMillimes(it.amount);
    lines.push({ code: `P${i + 1}`, label: it.label, amount: it.amount });
    if (it.cnss) cnssItems.push(amt);
    else if (it.taxable) taxableOnly.push(amt);
    else freeItems.push(amt);
  });
  const gross = base + overtime + sum(cnssItems);
  const nonCnss = sum(taxableOnly) + sum(freeItems);

  // 3. CNSS salariale.
  const cnssBase =
    regime.base === 'REEL' ? gross : mulQty(toMillimes(bareme.minimums.smagDaily), String(regime.forfaitDaysPerMonth));
  const cnssEmployee = applyRate(cnssBase, regime.employee);
  lines.push({ code: 'CNSS', label: `CNSS salariale (${p.cnssRegime})`, base: fromMillimes(cnssBase), rate: `${regime.employee} %`, amount: fromMillimes(-cnssEmployee) });

  // 4–5. Imposable, IRPP et CSS (annualisés).
  const taxableMonthly = Math.max(gross + sum(taxableOnly) - cnssEmployee, 0);
  const annual = taxableMonthly * 12;
  const fraisPro = Math.min(applyRate(annual, bareme.irpp.fraisProRate), toMillimes(bareme.irpp.fraisProCapAnnual));
  const family =
    (p.headOfFamily ? toMillimes(bareme.irpp.headOfFamily) : 0) +
    Math.min(p.children, bareme.irpp.maxChildren) * toMillimes(bareme.irpp.perChild);
  const taxableAnnual = Math.max(annual - fraisPro - family, 0);
  const irpp = divRound(annualIrpp(taxableAnnual, bareme), 12);
  const css = taxableAnnual > toMillimes(bareme.css.exemptUpToAnnual) ? divRound(applyRate(taxableAnnual, bareme.css.rate), 12) : 0;
  lines.push({ code: 'IRPP', label: 'IRPP (retenue à la source)', base: fromMillimes(taxableMonthly), amount: fromMillimes(-irpp) });
  if (css > 0) lines.push({ code: 'CSS', label: 'Contribution sociale de solidarité', rate: `${bareme.css.rate} %`, amount: fromMillimes(-css) });

  // 6. Avances et net.
  const advance = toMillimes(v.advance);
  if (advance > 0) lines.push({ code: 'AVANCE', label: 'Avance sur salaire', amount: fromMillimes(-advance) });
  const net = gross + nonCnss - cnssEmployee - irpp - css - advance;
  if (net < 0) warnings.push('Net à payer négatif : vérifier les avances et retenues.');

  // 7. Charges patronales.
  const employerLines: EmployerLine[] = [];
  const add = (code: string, label: string, b: Millimes, rate: string) => {
    const amt = applyRate(b, rate);
    if (amt > 0) employerLines.push({ code, label, base: fromMillimes(b), rate: `${rate} %`, amount: fromMillimes(amt) });
    return amt;
  };
  const cnssEmployer = add('CNSS_P', `CNSS patronale (${p.cnssRegime})`, cnssBase, regime.employer);
  const charges =
    cnssEmployer +
    add('AT', 'Accident du travail', gross, bareme.accidentTravail) +
    add('TFP', 'Taxe de formation professionnelle', gross, regime.tfp) +
    add('FOPROLOS', 'FOPROLOS', gross, regime.foprolos);
  const employerCost = gross + nonCnss + charges;

  const hoursMil = toMillimes(v.hoursWorked);
  const hoursPaid =
    hoursMil > 0
      ? v.hoursWorked
      : p.payMode === 'MENSUEL'
        ? (hoursFull - Number(v.absenceDays) * (hoursFull / bareme.workingDaysPerMonth)).toFixed(2)
        : p.payMode === 'JOURNALIER'
          ? (Number(v.daysWorked) * 8).toFixed(2)
          : '0';
  const totalHours = Number(hoursPaid) + Number(v.overtimeNormal) + Number(v.overtimeSpecial);

  return {
    regime: p.cnssRegime,
    lines,
    employerLines,
    gross: fromMillimes(gross),
    cnssBase: fromMillimes(cnssBase),
    cnssEmployee: fromMillimes(cnssEmployee),
    taxableMonthly: fromMillimes(taxableMonthly),
    taxableAnnual: fromMillimes(taxableAnnual),
    irpp: fromMillimes(irpp),
    css: fromMillimes(css),
    nonCnssItems: fromMillimes(nonCnss),
    advance: fromMillimes(advance),
    net: fromMillimes(net),
    cnssEmployer: fromMillimes(cnssEmployer),
    employerCost: fromMillimes(employerCost),
    hours: totalHours.toFixed(2),
    hourlyCost: totalHours > 0 ? fromMillimes(Math.round(employerCost / totalHours)) : null,
    warnings,
  };
}
