import { z } from 'zod';
import { CNSS_REGIMES, type Bareme, type CnssRegime } from './bareme';
import { applyRate, divRound, fromMillimes, mulQty, sum, toMillimes, type Millimes } from './money';

/**
 * Moteur de paie (fonctions pures, montants en millimes). Le même code calcule les bulletins côté
 * serveur et le simulateur côté écran : un écart entre les deux est impossible.
 *
 * Ordre de calcul d'un bulletin mensuel :
 *  1. salaire de base (mensuel moins absences / jours × taux / heures × taux) + technicité + heures supplémentaires ;
 *  2. brut soumis = base + HS + primes soumises à la CNSS ;
 *  3. CNSS salariale sur l'assiette du régime (réel ou forfait SMAG) ;
 *  4. imposable = brut soumis + primes imposables non soumises − CNSS salariale ;
 *  5. IRPP et CSS calculés sur l'annualisation (× 12) puis ramenés au mois ;
 *  6. salaire net = brut + primes imposables − CNSS − IRPP − CSS ; net à payer = net + primes après net − avance ;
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
  /** Prime de technicité par jour de présence (ligne 20 du bulletin). */
  technicityPerDay: money.nullable().default(null),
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

/**
 * Ligne du bulletin, dans l'ordre et avec la numérotation du bulletin Zina Fresh :
 * 10 base, 20 technicité, 36 absences, 40/41 heures supplémentaires, 50+ primes soumises,
 * 60+ primes imposables non soumises, « Total Brut », 1000 CNSS, 1010 imposable, 1020 IRPP,
 * 1100 CSS, « Total Cotisations », *000 net, *001+ primes après net, *500 avance, *553 net à payer.
 */
export interface PayLine {
  /** N° de rubrique affiché (vide pour les totaux). */
  no: string;
  code: string;
  label: string;
  /** gain / retenue : montant dans la colonne correspondante ; total / info : ligne de récapitulatif. */
  kind: 'gain' | 'retenue' | 'total' | 'info';
  /** Colonnes « Nombre », « Base », « Taux » du bulletin (texte). */
  qty?: string;
  base?: string;
  rate?: string;
  /** Gain (+) ou retenue (−) du salarié en DT ; pour total / info : montant affiché. */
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
  /** CNSS + IRPP + CSS. */
  totalDeductions: string;
  /** Salaire net avant primes après net et avance (ligne *000). */
  netSalary: string;
  /** Jours de présence (bulletin). */
  presenceDays: string;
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

/** Quantité affichée avec 3 décimales (« 23,000 » sur le bulletin). */
function q3(v: string | number): string {
  return Number(v).toFixed(3);
}

export function computePayslip(profile: z.input<typeof payProfileSchema>, vars: z.input<typeof payVariablesSchema>, bareme: Bareme): PayResult {
  const p = payProfileSchema.parse(profile);
  const v = payVariablesSchema.parse(vars);
  const regime = bareme.regimes[p.cnssRegime];
  const lines: PayLine[] = [];
  const warnings: string[] = [];
  const hoursFull = monthlyHours(p.weeklyHours);
  const wd = bareme.workingDaysPerMonth;

  // 1. Salaire de base (10), absences (36) et taux horaire de référence (heures supplémentaires).
  let base: Millimes;
  let hourly: Millimes;
  let presence: number;
  if (p.payMode === 'MENSUEL') {
    if (!p.baseSalary) throw new Error('salaire mensuel manquant');
    const monthly = toMillimes(p.baseSalary);
    hourly = divRound(monthly * 100, Math.round(hoursFull * 100));
    lines.push({ no: '10', code: 'BASE', label: 'Nombre unités standard', kind: 'gain', qty: q3(1), base: p.baseSalary, amount: p.baseSalary });
    base = monthly;
    const absence = Number(v.absenceDays);
    presence = Number(v.daysWorked) > 0 ? Number(v.daysWorked) : Math.max(wd - absence, 0);
    if (absence > 0) {
      const perDay = divRound(monthly, wd);
      const cut = Math.min(mulQty(perDay, v.absenceDays), monthly);
      base -= cut;
      lines.push({ no: '36', code: 'ABS', label: 'Absence', kind: 'retenue', qty: q3(v.absenceDays), base: fromMillimes(perDay), amount: fromMillimes(-cut) });
    }
    const min = toMillimes(p.weeklyHours === 48 ? bareme.minimums.smig48Monthly : bareme.minimums.smig40Monthly);
    if (monthly < min) warnings.push(`Salaire de base inférieur au SMIG ${p.weeklyHours} h (${fromMillimes(min)} DT).`);
  } else if (p.payMode === 'JOURNALIER') {
    if (!p.dailyRate) throw new Error('salaire journalier manquant');
    const daily = toMillimes(p.dailyRate);
    hourly = divRound(daily, 8);
    base = mulQty(daily, v.daysWorked);
    presence = Number(v.daysWorked);
    lines.push({ no: '10', code: 'BASE', label: 'Journées travaillées', kind: 'gain', qty: q3(v.daysWorked), base: p.dailyRate, amount: fromMillimes(base) });
    if (daily < toMillimes(bareme.minimums.smagDaily) && p.cnssRegime !== 'RSNA')
      warnings.push(`Salaire journalier inférieur au SMAG (${bareme.minimums.smagDaily} DT).`);
  } else {
    if (!p.hourlyRate) throw new Error('salaire horaire manquant');
    hourly = toMillimes(p.hourlyRate);
    base = mulQty(hourly, v.hoursWorked);
    presence = Number(v.daysWorked) > 0 ? Number(v.daysWorked) : Number(v.hoursWorked) / 8;
    lines.push({ no: '10', code: 'BASE', label: 'Heures travaillées', kind: 'gain', qty: q3(v.hoursWorked), base: p.hourlyRate, amount: fromMillimes(base) });
  }

  // 20. Prime de technicité par jour de présence.
  let technicity = 0;
  if (p.technicityPerDay && toMillimes(p.technicityPerDay) > 0 && presence > 0) {
    technicity = mulQty(toMillimes(p.technicityPerDay), presence);
    lines.push({ no: '20', code: 'TECH', label: 'Prime Technicité', kind: 'gain', qty: q3(presence), base: p.technicityPerDay, amount: fromMillimes(technicity) });
  }
  // L'ordre du bulletin : 10, 20, 36, 40… (la ligne d'absence est calculée avant la technicité).
  lines.sort((a, b) => Number(a.no) - Number(b.no));

  // 40 / 41. Heures supplémentaires : nombre en jours (heures ÷ 8), base journalière, taux 125 % ou 150 %.
  let overtime = 0;
  for (const [no, code, h, pctUp] of [
    ['40', 'HS', v.overtimeNormal, bareme.overtime.normal],
    ['41', 'HSS', v.overtimeSpecial, bareme.overtime.special],
  ] as const) {
    if (toMillimes(h) <= 0) continue;
    const rate = hourly + applyRate(hourly, pctUp);
    const amt = mulQty(rate, h);
    overtime += amt;
    const label = code === 'HS' ? `HEURE SUPPLEMENTAIRE ${pctUp}%` : `HEURE SUPPLEMENTAIRE ${pctUp}% (nuit, repos, férié)`;
    lines.push({ no, code, label, kind: 'gain', qty: (Number(h) / 8).toFixed(3), base: fromMillimes(hourly * 8), rate: (100 + Number(pctUp)).toFixed(3), amount: fromMillimes(amt) });
  }

  // 50+ / 60+ / *001+. Primes : soumises CNSS, imposables seulement, ou versées après le net.
  const cnssItems: Millimes[] = [];
  const taxableOnly: Millimes[] = [];
  const afterNet: { label: string; amount: Millimes }[] = [];
  let nCnss = 0;
  let nTax = 0;
  for (const it of v.items) {
    const amt = toMillimes(it.amount);
    if (it.cnss) {
      cnssItems.push(amt);
      const no = String(50 + nCnss++);
      lines.push({ no, code: `P${no}`, label: it.label, kind: 'gain', amount: it.amount });
    } else if (it.taxable) {
      taxableOnly.push(amt);
      const no = String(60 + nTax++);
      lines.push({ no, code: `P${no}`, label: it.label, kind: 'gain', amount: it.amount });
    } else afterNet.push({ label: it.label, amount: amt });
  }
  const gross = base + technicity + overtime + sum(cnssItems);
  lines.push({ no: '', code: 'BRUT', label: 'Total Brut', kind: 'total', amount: fromMillimes(gross) });

  // 1000. CNSS salariale.
  const cnssBase =
    regime.base === 'REEL' ? gross : mulQty(toMillimes(bareme.minimums.smagDaily), String(regime.forfaitDaysPerMonth));
  const cnssEmployee = applyRate(cnssBase, regime.employee);
  lines.push({ no: '1000', code: 'CNSS', label: 'CNSS', kind: 'retenue', base: fromMillimes(cnssBase), rate: Number(regime.employee).toFixed(3), amount: fromMillimes(-cnssEmployee) });

  // 1010–1100. Imposable, IRPP et CSS (annualisés : abattement 10 % plafonné, déductions familiales).
  const taxableMonthly = Math.max(gross + sum(taxableOnly) - cnssEmployee, 0);
  const annual = taxableMonthly * 12;
  const fraisPro = Math.min(applyRate(annual, bareme.irpp.fraisProRate), toMillimes(bareme.irpp.fraisProCapAnnual));
  const family =
    (p.headOfFamily ? toMillimes(bareme.irpp.headOfFamily) : 0) +
    Math.min(p.children, bareme.irpp.maxChildren) * toMillimes(bareme.irpp.perChild);
  const taxableAnnual = Math.max(annual - fraisPro - family, 0);
  const irpp = divRound(annualIrpp(taxableAnnual, bareme), 12);
  const css = taxableAnnual > toMillimes(bareme.css.exemptUpToAnnual) ? divRound(applyRate(taxableAnnual, bareme.css.rate), 12) : 0;
  lines.push({ no: '1010', code: 'IMPOSABLE', label: 'Salaire Imposable', kind: 'info', amount: fromMillimes(taxableMonthly) });
  lines.push({ no: '1020', code: 'IRPP', label: 'Impôt sur le Revenu', kind: 'retenue', amount: fromMillimes(-irpp) });
  lines.push({ no: '1100', code: 'CSS', label: `CSS (${bareme.css.rate}%)`, kind: 'retenue', amount: fromMillimes(-css) });
  const totalDeductions = cnssEmployee + irpp + css;
  lines.push({ no: '', code: 'COTISATIONS', label: 'Total Cotisations', kind: 'total', amount: fromMillimes(totalDeductions) });

  // *000 net, *001+ primes après net, *500 avance, *553 net à payer.
  const netSalary = gross + sum(taxableOnly) - totalDeductions;
  lines.push({ no: '*000', code: 'NET', label: 'Salaire Net', kind: 'info', amount: fromMillimes(netSalary) });
  afterNet.forEach((it, i) => {
    lines.push({ no: `*${String(i + 1).padStart(3, '0')}`, code: `AN${i + 1}`, label: it.label, kind: 'gain', amount: fromMillimes(it.amount) });
  });
  const advance = toMillimes(v.advance);
  if (advance > 0) lines.push({ no: '*500', code: 'AVANCE', label: 'Avance sur salaire', kind: 'retenue', amount: fromMillimes(-advance) });
  const nonCnss = sum(taxableOnly) + sum(afterNet.map((x) => x.amount));
  const net = netSalary + sum(afterNet.map((x) => x.amount)) - advance;
  lines.push({ no: '*553', code: 'NET_A_PAYER', label: 'Net à Payer', kind: 'total', amount: fromMillimes(net) });
  if (net < 0) warnings.push('Net à payer négatif : vérifier les avances et retenues.');

  // Charges patronales.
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
        ? (hoursFull - Number(v.absenceDays) * (hoursFull / wd)).toFixed(2)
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
    totalDeductions: fromMillimes(totalDeductions),
    netSalary: fromMillimes(netSalary),
    presenceDays: q3(presence),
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
