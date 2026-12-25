import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACTIVITIES,
  computeRendementLine,
  lineDataSchema,
  qualityCoef,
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
    expect(r.cnssEmployee).toBe('36.252');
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

describe('bulletin Zina Fresh (exemple réel de février 2025)', () => {
  it('retrouve chaque ligne du bulletin au millime', () => {
    // Catégorie A échelon 1 : 528,320 ; technicité 1,084 / jour ; 3 jours d'absence ; 3 h sup. à 25 % ;
    // RSAA 7,49 % ; marié sans enfant, pas chef de famille ; prime de 181,291 versée après le net.
    const r = computePayslip(
      { payMode: 'MENSUEL', baseSalary: '528.320', dailyRate: null, hourlyRate: null, weeklyHours: 48, cnssRegime: 'RSAA', headOfFamily: false, children: 0, technicityPerDay: '1.084' },
      { absenceDays: '3', overtimeNormal: '3', items: [{ label: 'Prime sanitaire', amount: '181.291', cnss: false, taxable: false }] } as never,
      B,
    );
    const row = (no: string) => r.lines.find((l) => l.no === no)!;
    expect(row('10')).toMatchObject({ label: 'Nombre unités standard', qty: '1.000', base: '528.320', amount: '528.320' });
    expect(row('20')).toMatchObject({ qty: '23.000', base: '1.084', amount: '24.932' });
    expect(row('36')).toMatchObject({ qty: '3.000', base: '20.320', amount: '-60.960' });
    expect(row('40')).toMatchObject({ label: 'HEURE SUPPLEMENTAIRE 25%', qty: '0.375', base: '20.320', rate: '125.000', amount: '9.525' });
    expect(r.gross).toBe('501.817');
    expect(row('1000')).toMatchObject({ base: '501.817', rate: '7.490', amount: '-37.586' });
    expect(row('1010').amount).toBe('464.231');
    expect(row('1020').amount).toBe('-0.171');
    expect(row('1100').amount).toBe('-2.089');
    expect(r.totalDeductions).toBe('39.846');
    expect(r.netSalary).toBe('461.971');
    expect(row('*001')).toMatchObject({ label: 'Prime sanitaire', amount: '181.291' });
    expect(r.net).toBe('643.262');
    expect(r.presenceDays).toBe('23.000');
    expect(r.lines.map((l) => l.no)).toEqual(['10', '20', '36', '40', '', '1000', '1010', '1020', '1100', '', '*000', '*001', '*553']);
  });
});

describe('primes de rendement (fichiers de novembre)', () => {
  const act = (code: string) => DEFAULT_ACTIVITIES.find((a) => a.code === code)!;
  const line = (d: object) => lineDataSchema.parse(d);
  it('coefficient de qualité par note', () => {
    expect([5.9, 6, 7.5, 8, 9.5, 10].map(qualityCoef)).toEqual([0, 0.6, 0.85, 1.1, 1.2, 1.5]);
    expect(() => qualityCoef(11)).toThrow();
  });
  it('récolte : trois semaines, taux 2,54', () => {
    const a = act('RECOLTE');
    const sheet = { weeks: [{ week: 1, goal: '33' }, { week: 2, goal: '45' }, { week: 3, goal: '55' }] };
    const r = computeRendementLine('HEBDO', a.params, sheet, line({ weeks: [{ week: 1, value: '38.8', note: '9.5' }, { week: 2, value: '51', note: '10' }, { week: 3, value: '63.666666666666664', note: '10' }] }), null);
    expect(r.amount).toBe('78.915');
    // sous l'objectif : pas de bonus
    expect(computeRendementLine('HEBDO', a.params, sheet, line({ weeks: [{ week: 2, value: '40.833333333333336', note: '9' }] }), null).amount).toBe('0.000');
  });
  it('palissage : bonus + présence 25 j × 3 DT', () => {
    const a = act('PALISSAGE');
    const r = computeRendementLine('HEBDO', a.params, { weeks: [{ week: 1, goal: '460' }] }, line({ weeks: [{ week: 1, value: '460', note: '9' }], presenceDays: '25' }), null);
    expect(r.amount).toBe('75.000');
  });
  it('entretien : note 8 × 2 % × 25 j × salaire ÷ 26, risque 16 et autre prime 150', () => {
    const a = act('ENTRETIEN');
    const r = computeRendementLine('NOTE_JOURS', a.params, { weeks: [] }, line({ note: '8', presenceDays: '25', extras: [{ label: 'Prime risque', qty: '1', rate: '16' }, { label: 'Remplacement chauffeur', qty: '1', rate: '150' }] }), '1114.704');
    expect(r.amount).toBe('337.493');
  });
  it('assistance + traitement : 4 jours de traitement et 13 demi-journées de majoration', () => {
    const a = act('ASSISTANCE');
    const r = computeRendementLine('NOTE_JOURS', a.params, { weeks: [] }, line({ note: '9.25', presenceDays: '26', extras: [{ label: 'Traitement', qty: '3', rate: '21.336' }, { label: 'Majoration', qty: '7', rate: '21.336' }] }), null);
    // 9,25 × 2,5 % × 26 × 20,32 = 122,174 ; + 64,008 + 149,352
    expect(r.amount).toBe('335.534');
  });
  it('couchage : taux 2,54 comme le fichier de novembre', () => {
    const a = act('COUCHAGE');
    expect(a.params.hourlyRate).toBe('2.540');
    // (824,8125 − 650) ÷ 650 × 48 h × 120 % × 2,54 = 39,347
    const r = computeRendementLine('HEBDO', a.params, { weeks: [{ week: 2, goal: '650' }] }, line({ weeks: [{ week: 2, value: '824.8125', note: '9' }] }), null);
    expect(r.amount).toBe('39.347');
  });
  it('% de prime saisi à la main (colonne « prime % » des fichiers)', () => {
    const a = act('ASSISTANCE');
    // fichier : 21,88 % (et non 8,75 × 2,5 = 21,875 %) × 25 j × 20,32 = 111,150
    expect(computeRendementLine('NOTE_JOURS', a.params, { weeks: [] }, line({ note: '8.75', presenceDays: '25', pct: '21.88' }), null).amount).toBe('111.150');
    expect(computeRendementLine('NOTE_JOURS', a.params, { weeks: [] }, line({ note: '8.75', presenceDays: '25' }), null).amount).toBe('111.125');
    // gardien : note 8, 10 % décidé, salaire 1114,704
    expect(computeRendementLine('NOTE_JOURS', act('ENTRETIEN').params, { weeks: [] }, line({ note: '8', presenceDays: '25', pct: '10' }), '1114.704').amount).toBe('107.183');
    // base fixe 21,336 : ménage note 9, 22 %, 26 j
    expect(computeRendementLine('NOTE_JOURS', act('ENTRETIEN_FIXE').params, { weeks: [] }, line({ note: '9', presenceDays: '26', pct: '22' }), null).amount).toBe('122.042');
    expect(() => lineDataSchema.parse({ pct: '12,5' })).toThrow();
  });
  it('chauffeur : score 0,92 × 25 % × salaire', () => {
    const a = act('CHAUFFEUR');
    const answers = { ABSENCE: 1, AVERTISSEMENT: 1, RECLAM_PRINC: 1, RECLAM_SEC: 1, NOTE_DT: 4, NOTE_MAG: 3, GASOIL: 1, MAINTENANCE: 1, PROPRETE: 1, CONTROLE: 4 };
    expect(computeRendementLine('CRITERES', a.params, { weeks: [] }, line({ answers }), '866.531').amount).toBe('199.302');
    expect(() => computeRendementLine('CRITERES', a.params, { weeks: [] }, line({ answers }), null)).toThrow(/salaire/);
  });
});
