import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BAREME as B,
  annualIrpp,
  applyRate,
  baremeSchema,
  computePayslip,
  fromMillimes,
  hasPermission,
  profileInputSchema,
  toMillimes,
} from '../src';

const mensuel = (baseSalary: string, extra = {}) => ({ payMode: 'MENSUEL' as const, baseSalary, dailyRate: null, hourlyRate: null, weeklyHours: 48 as const, cnssRegime: 'RSNA' as const, headOfFamily: true, children: 0, ...extra });

describe('montants', () => {
  it('convertit sans flottant', () => {
    expect(toMillimes('1234.5')).toBe(1_234_500);
    expect(fromMillimes(-1_234_567)).toBe('-1234.567');
    expect(applyRate(1_000_000, '9.68')).toBe(96_800);
    expect(applyRate(9_454_560, '0.5')).toBe(47_273);
  });
});

describe('barème', () => {
  it('le barème par défaut est valide', () => {
    expect(baremeSchema.safeParse(B).success).toBe(true);
  });
  it('IRPP annuel sur 8 tranches', () => {
    expect(annualIrpp(toMillimes('5000'), B)).toBe(0);
    expect(annualIrpp(toMillimes('80000'), B)).toBe(toMillimes('24750'));
  });
});

describe('bulletin', () => {
  it('mensuel 1 000 DT, RSNA, chef de famille', () => {
    const r = computePayslip(mensuel('1000'), { items: [] } as never, B);
    expect(r.gross).toBe('1000.000');
    expect(r.cnssEmployee).toBe('96.800');
    expect(r.taxableMonthly).toBe('903.200');
    expect(r.taxableAnnual).toBe('9454.560');
    expect(r.irpp).toBe('55.682');
    expect(r.css).toBe('3.939');
    expect(r.net).toBe('843.579');
    expect(r.cnssEmployer).toBe('170.700');
    expect(r.employerCost).toBe('1195.700');
    expect(r.warnings).toEqual([]);
  });

  it('absences, heures supplémentaires et primes', () => {
    const r = computePayslip(
      mensuel('1040'),
      {
        absenceDays: '2',
        overtimeNormal: '4',
        items: [
          { label: 'Prime de rendement', amount: '50', cnss: true, taxable: true },
          { label: 'Indemnité de transport', amount: '30', cnss: false, taxable: false },
        ],
      } as never,
      B,
    );
    // 1040 − 2 × 40 + 4 h × 5,000 × 1,25 + 50
    expect(r.gross).toBe('1035.000');
    expect(r.nonCnssItems).toBe('30.000');
    expect(Number(r.net)).toBeGreaterThan(0);
  });

  it('journalier agricole RSAA', () => {
    const r = computePayslip(
      { payMode: 'JOURNALIER', baseSalary: null, dailyRate: '22', hourlyRate: null, weeklyHours: 48, cnssRegime: 'RSAA', headOfFamily: false, children: 0 },
      { daysWorked: '22', items: [] } as never,
      B,
    );
    expect(r.gross).toBe('484.000');
    expect(r.cnssEmployee).toBe('33.832');
    expect(r.irpp).toBe('0.000');
    expect(r.css).toBe('0.000');
    expect(r.hours).toBe('176.00');
    // pas de TFP ni FOPROLOS en agricole (barème par défaut)
    expect(r.employerLines.map((l) => l.code)).toEqual(['CNSS_P', 'AT']);
  });

  it('RSA : assiette forfaitaire SMAG × 15 jours', () => {
    const r = computePayslip(
      { payMode: 'JOURNALIER', baseSalary: null, dailyRate: '21', hourlyRate: null, weeklyHours: 48, cnssRegime: 'RSA', headOfFamily: false, children: 0 },
      { daysWorked: '10', items: [] } as never,
      B,
    );
    expect(r.cnssBase).toBe('304.800');
    expect(r.cnssEmployee).toBe('13.929');
  });

  it('frais professionnels plafonnés, enfants limités à 4', () => {
    const r = computePayslip(mensuel('5000', { children: 6 }), { items: [] } as never, B);
    // (5000 − 484) × 12 = 54 192 ; − 2 000 ; − 300 − 4 × 100 = 51 492
    expect(r.taxableAnnual).toBe('51492.000');
  });

  it('alerte sous le SMIG et net négatif', () => {
    const r = computePayslip(mensuel('400'), { advance: '500', items: [] } as never, B);
    expect(r.warnings).toHaveLength(2);
  });
});

describe('fiche paie et rôles', () => {
  it('RIB à 20 chiffres', () => {
    const base = mensuel('900');
    expect(profileInputSchema.safeParse({ ...base, rib: '08 006 00012345678901 12' }).success).toBe(false);
    expect(profileInputSchema.parse({ ...base, rib: '08 006 0001234567890 12' }).rib).toBe('08006000123456789012');
  });
  it("l'agent prépare, la direction approuve", () => {
    expect(hasPermission('PAIE_AGENT', 'periods.approve')).toBe(false);
    expect(hasPermission('DIRECTION', 'periods.approve')).toBe(true);
    expect(hasPermission('COMPTABLE', 'profiles.read')).toBe(false);
  });
});
