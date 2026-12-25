import { describe, expect, it } from 'vitest';
import { attendanceSettingsSchema, computeAttendance, defaultClockPin, localToUtc, parseAttlogLine, parsePunchFile, utcToLocal } from '../src';

// Décembre 2026 : le 1er est un mardi ; dimanches 6, 13, 20, 27 ; férié le 17 (jeudi).
const S = attendanceSettingsSchema.parse({});
const day = (d: string, ...times: string[]) => times.map((t) => `2026-12-${d}T${t}:00`);

describe('pointage → paie', () => {
  it('journées de 8 h sans heure supplémentaire, absence un jour de travail sans pointage', () => {
    const punches = [...day('01', '07:00', '15:00'), ...day('02', '07:02', '15:00'), ...day('03', '06:58', '15:05')];
    const r = computeAttendance({ month: '2026-12', punches, settings: S, asOf: '2026-12-05' });
    expect(r.daysWorked).toBe('3.00');
    // 4 et 5 décembre : jours de travail passés sans pointage
    expect(r.absenceDays).toBe('2.00');
    expect(r.overtimeNormal).toBe('0.00');
    // après le 5 : « à venir », jamais une absence
    expect(r.days.find((d) => d.date === '2026-12-10')!.status).toBe('A_VENIR');
  });

  it('semaine de 54 h : 6 h à 125 % ; dimanche travaillé et jour férié à 150 %', () => {
    // semaine du lundi 7 au dimanche 13 : 6 jours × 9 h
    const week = ['07', '08', '09', '10', '11', '12'].flatMap((d) => day(d, '06:00', '15:00'));
    const sunday = day('13', '07:00', '11:15'); // 4 h 15 → 4 h (demi-heures)
    const holiday = day('17', '07:00', '12:00');
    const r = computeAttendance({ month: '2026-12', punches: [...week, ...sunday, ...holiday], settings: S, asOf: '2026-12-31' });
    expect(r.weeks.find((w) => w.monday === '2026-12-07')!.overtimeMinutes).toBe(360);
    expect(r.overtimeNormal).toBe('6.00');
    expect(r.overtimeSpecial).toBe('9.00');
    expect(r.days.find((d) => d.date === '2026-12-17')!.kind).toBe('FERIE');
    // le jour férié sans pointage n'est pas une absence
    const r2 = computeAttendance({ month: '2026-12', punches: week, settings: S, asOf: '2026-12-31' });
    expect(r2.days.find((d) => d.date === '2026-12-17')!.status).toBe('FERIE');
  });

  it('mode journée : au-delà de 8 h chaque jour, arrondi à la demi-heure', () => {
    const settings = attendanceSettingsSchema.parse({ overtimeMode: 'JOUR' });
    const r = computeAttendance({ month: '2026-12', punches: [...day('01', '06:00', '15:40'), ...day('02', '07:00', '14:00')], settings, asOf: '2026-12-02' });
    // 9 h 40 → 1 h 40 → 1 h 30 ; le 2 : 7 h, pas de compensation
    expect(r.overtimeNormal).toBe('1.50');
    expect(r.hoursWorked).toBe('16.67');
  });

  it('double passage ignoré, sortie oubliée = journée incomplète sans heure sup, pause retirée', () => {
    const settings = attendanceSettingsSchema.parse({ breakMinutes: 30, overtimeMode: 'JOUR' });
    const r = computeAttendance({
      month: '2026-12',
      punches: [...day('01', '07:00', '07:01', '16:00'), ...day('02', '07:00'), ...day('03', '07:00', '12:00', '13:00', '17:30')],
      settings,
      asOf: '2026-12-03',
    });
    const [d1, d2, d3] = r.days;
    expect(d1.punches).toEqual(['07:00', '16:00']);
    expect(d1.minutes).toBe(510); // 9 h − 30 min de pause
    expect(d2.status).toBe('INCOMPLET');
    expect(d2.minutes).toBe(480);
    expect(d3.minutes).toBe(570); // deux paires : la coupure de midi est déjà la pause
    expect(r.incompleteDays).toBe(1);
    expect(r.overtimeNormal).toBe('2.00'); // 30 min (le 1er) + 1 h 30 (le 3) ; rien pour le 2
  });

  it('semaine coupée par le changement de mois : seuil au prorata', () => {
    // 1er au 5 décembre (mardi → samedi) = 5 jours de travail sur 6 : seuil 40 h ; 5 × 9 h = 45 h → 5 h
    const punches = ['01', '02', '03', '04', '05'].flatMap((d) => day(d, '06:00', '15:00'));
    const r = computeAttendance({ month: '2026-12', punches, settings: S, asOf: '2026-12-31' });
    expect(r.weeks[0]).toMatchObject({ monday: '2026-11-30', thresholdMinutes: 2400, overtimeMinutes: 300 });
  });

  it('hors contrat : pas d’absence avant l’embauche', () => {
    const r = computeAttendance({ month: '2026-12', punches: day('29', '07:00', '15:00'), settings: S, asOf: '2026-12-31', employedFrom: '2026-12-28' });
    expect(r.absenceDays).toBe('3.00'); // 28, 30, 31 (le 29 est présent)
    expect(r.days[0].status).toBe('HORS_CONTRAT');
  });

  it('avant le premier pointage (pointeuse installée en cours de mois) : pas d’absence', () => {
    const r = computeAttendance({ month: '2026-12', punches: day('15', '07:00', '15:00'), settings: S, asOf: '2026-12-16', trackedFrom: '2026-12-15' });
    expect(r.absenceDays).toBe('1.00'); // le 16 seulement
    expect(r.days[0].status).toBe('NON_SUIVI');
  });

  it('lignes ATTLOG, numéro par défaut et heure de Tunisie', () => {
    expect(parseAttlogLine('  00012\t2026-12-01 07:03:11\t0\t1\t0\t0\t0')).toEqual({ pin: '12', local: '2026-12-01T07:03:11', status: 0, verify: 1 });
    expect(parseAttlogLine('12\t2026-12-01 07:03')!.local).toBe('2026-12-01T07:03:00');
    expect(parseAttlogLine('bonjour')).toBeNull();
    expect(defaultClockPin('ZF-00012')).toBe('12');
    const at = localToUtc('2026-12-01T07:03:11', '+01:00');
    expect(at.toISOString()).toBe('2026-12-01T06:03:11.000Z');
    expect(utcToLocal(at, '+01:00')).toBe('2026-12-01T07:03:11');
  });
});

describe('fichiers de la pointeuse', () => {
  it('attlog.dat de la clé USB', () => {
    const r = parsePunchFile('12\t2026-12-01 07:03:11\t0\t1\t0\t0\n7\t2026-12-01 07:05:00\t0\t15\n\nxx\n');
    expect(r.rows.map((x) => [x.pin, x.local])).toEqual([['12', '2026-12-01T07:03:11'], ['7', '2026-12-01T07:05:00']]);
    expect(r.errors).toEqual([{ line: 4, text: 'xx' }]);
  });
  it('export CSV : AC-No. + Time, ou Date + Heure en JJ/MM/AAAA', () => {
    expect(parsePunchFile('AC-No.;Name;Time\n0012;X;2026-12-01 07:03\n').rows[0]).toMatchObject({ pin: '12', local: '2026-12-01T07:03:00' });
    const r = parsePunchFile('"Matricule","Date","Heure"\n"5","02/12/2026","15:00:59"\n');
    expect(r.rows[0]).toMatchObject({ pin: '5', local: '2026-12-02T15:00:59' });
    expect(parsePunchFile('Nom;Prénom\na;b').errors[0].text).toMatch(/en-tête/);
  });
});
