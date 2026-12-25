import { z } from 'zod';

/**
 * Pointage ZKTeco → éléments variables de la paie.
 *
 * À partir des passages de badge d'un salarié sur un mois (heure locale de la pointeuse), calcule :
 *  - les jours de présence (au moins un pointage dans la journée) ;
 *  - les absences : jours de travail prévus, sous contrat, déjà passés, sans aucun pointage
 *    (les jours fériés et de repos ne sont jamais des absences) ;
 *  - les heures supplémentaires à 125 % : au-delà de 48 h dans la semaine (ou de 8 h dans la journée,
 *    au choix dans les réglages), sur les jours de travail ;
 *  - les heures à 150 % : heures faites un jour de repos ou un jour férié.
 *
 * Les pointages d'une journée sont pris deux par deux (entrée, sortie, entrée, sortie…) ; deux passages
 * à moins de quelques minutes d'écart comptent pour un seul. Une journée avec un nombre impair de
 * pointages est « incomplète » : elle compte comme présente, sans heure supplémentaire, et elle est
 * signalée au gestionnaire. Le travail de nuit (après minuit) n'est pas géré.
 */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date AAAA-MM-JJ');

/** Jours fériés fixes en Tunisie ; les fêtes religieuses (Aïd, Mouled, Ras El Am El Hijri) sont à ajouter chaque année. */
export function tunisianFixedHolidays(year: number): string[] {
  return ['01-01', '03-20', '04-09', '05-01', '07-25', '08-13', '10-15', '12-17'].map((d) => `${year}-${d}`);
}

export const OVERTIME_MODES = ['SEMAINE', 'JOUR'] as const;
export type OvertimeMode = (typeof OVERTIME_MODES)[number];
export const OVERTIME_MODE_LABELS: Record<OvertimeMode, string> = {
  SEMAINE: 'Au-delà des heures de la semaine (48 h)',
  JOUR: 'Au-delà des heures de la journée (8 h)',
};

export const attendanceSettingsSchema = z.object({
  /** Heures d'une journée normale (journée incomplète, semaine coupée par le changement de mois). */
  dailyHours: z.number().min(1).max(12).default(8),
  /** Heures de la semaine au-delà desquelles on paie à 125 % (mode SEMAINE). */
  weeklyHours: z.number().min(1).max(72).default(48),
  overtimeMode: z.enum(OVERTIME_MODES).default('SEMAINE'),
  /** Jours de repos (0 = dimanche … 6 = samedi) : heures payées à 150 %. */
  restDays: z.array(z.number().int().min(0).max(6)).max(6).default([0]),
  /** Jours fériés (AAAA-MM-JJ) : payés sans pointage, heures faites à 150 %. */
  holidays: z.array(day).max(200).default([...tunisianFixedHolidays(2026), ...tunisianFixedHolidays(2027)]),
  /** Pause non payée retirée d'une journée pointée d'un seul tenant (entrée, sortie), si elle est assez longue. */
  breakMinutes: z.number().int().min(0).max(180).default(0),
  breakAfterHours: z.number().min(0).max(12).default(6),
  /** Deux passages à moins de N minutes : un seul pointage. */
  doublePunchMinutes: z.number().int().min(0).max(30).default(3),
  /** Heures supplémentaires arrondies au-dessous, par tranche de N minutes (30 : demi-heures). */
  overtimeStepMinutes: z.number().int().min(1).max(60).default(30),
  /** Journée incomplète (sortie oubliée) : compte une journée normale, sinon seulement les paires complètes. */
  incompleteAsStandardDay: z.boolean().default(true),
  /** Décalage horaire de la pointeuse (Tunisie : +01:00, sans heure d'été). */
  utcOffset: z.string().regex(/^[+-]\d{2}:\d{2}$/).default('+01:00'),
});
export type AttendanceSettings = z.infer<typeof attendanceSettingsSchema>;

export const DAY_KINDS = ['TRAVAIL', 'REPOS', 'FERIE'] as const;
export type DayKind = (typeof DAY_KINDS)[number];
export const DAY_STATUSES = ['PRESENT', 'INCOMPLET', 'ABSENT', 'REPOS', 'FERIE', 'A_VENIR', 'HORS_CONTRAT', 'NON_SUIVI'] as const;
export type DayStatus = (typeof DAY_STATUSES)[number];
export const DAY_STATUS_LABELS: Record<DayStatus, string> = {
  PRESENT: 'Présent',
  INCOMPLET: 'Pointage incomplet',
  ABSENT: 'Absent',
  REPOS: 'Repos',
  FERIE: 'Férié',
  A_VENIR: 'À venir',
  HORS_CONTRAT: 'Hors contrat',
  NON_SUIVI: 'Avant la pointeuse',
};

export interface AttendanceDay {
  date: string;
  /** 0 = dimanche. */
  weekday: number;
  kind: DayKind;
  status: DayStatus;
  /** Heures des pointages retenus (HH:MM), doublons retirés. */
  punches: string[];
  /** Minutes retenues pour la journée. */
  minutes: number;
  /** Minutes à 150 % (repos, férié), arrondies. */
  specialMinutes: number;
  /** Mode JOUR : minutes à 125 % de la journée. */
  overtimeMinutes: number;
}

export interface AttendanceMonth {
  days: AttendanceDay[];
  daysWorked: string;
  hoursWorked: string;
  absenceDays: string;
  /** Heures à 125 %. */
  overtimeNormal: string;
  /** Heures à 150 %. */
  overtimeSpecial: string;
  incompleteDays: number;
  /** Mode SEMAINE : détail par semaine (lundi de la semaine). */
  weeks: { monday: string; minutes: number; thresholdMinutes: number; overtimeMinutes: number }[];
}

const pad = (n: number) => String(n).padStart(2, '0');
function daysOfMonth(month: string): string[] {
  const [y, m] = month.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${pad(i + 1)}`);
}
const weekdayOf = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
function mondayOf(d: string): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}
function addDays(d: string, n: number): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
const toMin = (hhmmss: string) => {
  const [h, m, s] = hhmmss.split(':').map(Number);
  return h * 60 + m + (s ?? 0) / 60;
};
const floorTo = (min: number, step: number) => Math.floor(min / step + 1e-9) * step;
const hours = (min: number) => (Math.round((min / 60) * 100) / 100).toFixed(2);

/** Heure locale « AAAA-MM-JJTHH:MM:SS » (heure affichée par la pointeuse) → instant UTC. */
export function localToUtc(local: string, utcOffset: string): Date {
  return new Date(`${local.replace(' ', 'T')}${utcOffset}`);
}
/** Instant UTC → heure locale de la pointeuse. */
export function utcToLocal(at: Date, utcOffset: string): string {
  const sign = utcOffset.startsWith('-') ? -1 : 1;
  const [h, m] = utcOffset.slice(1).split(':').map(Number);
  return new Date(at.getTime() + sign * (h * 60 + m) * 60000).toISOString().slice(0, 19);
}

export interface AttendanceInput {
  month: string;
  /** Pointages du salarié, heure locale « AAAA-MM-JJTHH:MM:SS ». */
  punches: string[];
  settings: AttendanceSettings;
  /** Dernier jour pris en compte pour les absences (aujourd'hui) ; les jours suivants sont « à venir ». */
  asOf: string;
  /** Bornes du contrat (date d'embauche, date de sortie). */
  employedFrom?: string | null;
  employedTo?: string | null;
  /** Premier pointage connu du salarié : avant, il n'était pas encore à la pointeuse (pas d'absence). */
  trackedFrom?: string | null;
}

export function computeAttendance(input: AttendanceInput): AttendanceMonth {
  const s = input.settings;
  const holidays = new Set(s.holidays);
  const rest = new Set(s.restDays);
  const byDay = new Map<string, string[]>();
  for (const p of input.punches) {
    const [d, t] = p.replace(' ', 'T').split('T');
    if (!d.startsWith(input.month)) continue;
    (byDay.get(d) ?? byDay.set(d, []).get(d)!).push(t.slice(0, 8));
  }
  const kindOf = (d: string): DayKind => (holidays.has(d) ? 'FERIE' : rest.has(weekdayOf(d)) ? 'REPOS' : 'TRAVAIL');
  const std = s.dailyHours * 60;

  const days: AttendanceDay[] = daysOfMonth(input.month).map((date) => {
    const kind = kindOf(date);
    // Doublons : un passage trop proche du précédent retenu est ignoré.
    const kept: string[] = [];
    for (const t of (byDay.get(date) ?? []).sort()) {
      if (!kept.length || toMin(t) - toMin(kept[kept.length - 1]) >= s.doublePunchMinutes) kept.push(t);
    }
    const base = { date, weekday: weekdayOf(date), kind, punches: kept.map((t) => t.slice(0, 5)), minutes: 0, specialMinutes: 0, overtimeMinutes: 0 };
    const employed = (!input.employedFrom || date >= input.employedFrom) && (!input.employedTo || date <= input.employedTo);
    if (!kept.length) {
      const tracked = !input.trackedFrom || date >= input.trackedFrom;
      const status: DayStatus = !employed
        ? 'HORS_CONTRAT'
        : date > input.asOf
          ? 'A_VENIR'
          : kind === 'FERIE'
            ? 'FERIE'
            : kind === 'REPOS'
              ? 'REPOS'
              : tracked
                ? 'ABSENT'
                : 'NON_SUIVI';
      return { ...base, status };
    }
    let paired = 0;
    for (let i = 0; i + 1 < kept.length; i += 2) paired += toMin(kept[i + 1]) - toMin(kept[i]);
    const incomplete = kept.length % 2 === 1;
    let minutes = paired;
    if (!incomplete && kept.length === 2 && s.breakMinutes > 0 && minutes >= s.breakAfterHours * 60) minutes -= s.breakMinutes;
    if (incomplete) minutes = paired > 0 ? Math.min(paired, std) : s.incompleteAsStandardDay ? std : 0;
    minutes = Math.max(0, Math.round(minutes));
    const day: AttendanceDay = { ...base, status: incomplete ? 'INCOMPLET' : 'PRESENT', minutes };
    if (kind !== 'TRAVAIL') day.specialMinutes = floorTo(minutes, s.overtimeStepMinutes);
    else if (s.overtimeMode === 'JOUR' && !incomplete) day.overtimeMinutes = floorTo(Math.max(0, minutes - std), s.overtimeStepMinutes);
    return day;
  });

  const weeks: AttendanceMonth['weeks'] = [];
  let overtime = 0;
  if (s.overtimeMode === 'JOUR') {
    overtime = days.reduce((a, d) => a + d.overtimeMinutes, 0);
  } else {
    // Semaine du lundi au dimanche ; coupée par le mois, le seuil est réduit au prorata des jours de travail du mois.
    const mondays = [...new Set(days.map((d) => mondayOf(d.date)))];
    for (const monday of mondays) {
      const all = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
      const workAll = all.filter((d) => kindOf(d) === 'TRAVAIL' && !holidays.has(d));
      const inMonth = days.filter((d) => mondayOf(d.date) === monday);
      const workIn = inMonth.filter((d) => d.kind === 'TRAVAIL');
      const threshold = workAll.length ? (s.weeklyHours * 60 * workIn.length) / workAll.length : 0;
      // Journées incomplètes : jamais plus qu'une journée normale (déjà plafonnées), elles n'ouvrent pas d'heures sup seules.
      const minutes = workIn.reduce((a, d) => a + d.minutes, 0);
      const ot = workIn.length ? floorTo(Math.max(0, minutes - threshold), s.overtimeStepMinutes) : 0;
      weeks.push({ monday, minutes, thresholdMinutes: Math.round(threshold), overtimeMinutes: ot });
      overtime += ot;
    }
  }
  const worked = days.filter((d) => d.status === 'PRESENT' || d.status === 'INCOMPLET');
  return {
    days,
    daysWorked: worked.length.toFixed(2),
    hoursWorked: hours(worked.reduce((a, d) => a + d.minutes, 0)),
    absenceDays: days.filter((d) => d.status === 'ABSENT').length.toFixed(2),
    overtimeNormal: hours(overtime),
    overtimeSpecial: hours(days.reduce((a, d) => a + d.specialMinutes, 0)),
    incompleteDays: days.filter((d) => d.status === 'INCOMPLET').length,
    weeks,
  };
}

/** Matricule → numéro de pointeuse par défaut : les chiffres sans les zéros de tête (« ZF-00012 » → « 12 »). */
export function defaultClockPin(matricule: string): string | null {
  const digits = matricule.replace(/\D/g, '').replace(/^0+/, '');
  return digits || null;
}

/** Numéro de pointeuse normalisé (chiffres, sans zéros de tête). */
export function normalizePin(pin: string): string {
  const t = pin.trim();
  return /^\d+$/.test(t) ? t.replace(/^0+(?=\d)/, '') : t;
}

/**
 * Ligne ATTLOG de la pointeuse (ADMS ou fichier USB « attlog.dat ») :
 * « PIN ⇥ AAAA-MM-JJ HH:MM:SS ⇥ état ⇥ vérification ⇥ … ». Renvoie null si la ligne est illisible.
 */
export function parseAttlogLine(line: string): { pin: string; local: string; status: number | null; verify: number | null } | null {
  const parts = line.replace(/\r$/, '').split('\t').map((x) => x.trim());
  if (parts.length < 2) return null;
  const pin = normalizePin(parts[0]);
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/.exec(parts[1]);
  if (!pin || !m) return null;
  const time = m[2].length === 5 ? `${m[2]}:00` : m[2];
  const int = (v: string | undefined) => (v !== undefined && /^\d+$/.test(v) ? Number(v) : null);
  return { pin, local: `${m[1]}T${time}`, status: int(parts[2]), verify: int(parts[3]) };
}

export interface PunchFileRow {
  line: number;
  pin: string;
  local: string;
  status: number | null;
  verify: number | null;
}

/**
 * Fichier sorti de la pointeuse ou de son logiciel, quand l'envoi automatique n'est pas possible :
 *  - « attlog.dat » de la clé USB (lignes ATTLOG séparées par des tabulations) ;
 *  - export CSV (ZKTime, ZKBio Time…) avec une ligne d'en-tête : une colonne numéro
 *    (« AC-No. », « No. », « ID », « Matricule », « Badge »…) et soit une colonne date et heure,
 *    soit une colonne date et une colonne heure. Dates AAAA-MM-JJ ou JJ/MM/AAAA.
 */
export function parsePunchFile(text: string): { rows: PunchFileRow[]; errors: { line: number; text: string }[] } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const rows: PunchFileRow[] = [];
  const errors: { line: number; text: string }[] = [];
  const first = lines.find((l) => l.trim()) ?? '';
  // attlog.dat : pas d'en-tête, des tabulations, une date AAAA-MM-JJ en 2e colonne.
  if (/^\s*\S+\t\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(first)) {
    lines.forEach((l, i) => {
      if (!l.trim()) return;
      const r = parseAttlogLine(l);
      if (r) rows.push({ line: i + 1, ...r });
      else errors.push({ line: i + 1, text: l.slice(0, 120) });
    });
    return { rows, errors };
  }
  const sep = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const cells = (l: string) => l.split(sep).map((c) => c.trim().replace(/^"(.*)"$/, '$1').trim());
  const headerIdx = lines.findIndex((l) => l.trim());
  const head = cells(lines[headerIdx] ?? '').map((h) => h.toLowerCase());
  const find = (re: RegExp) => head.findIndex((h) => re.test(h));
  const pinCol = find(/^(ac-?no\.?|no\.?|n°|id|user ?id|employee ?id|emp ?no\.?|personnel ?id|matricule|badge|code)$/);
  const dtCol = find(/^(time|date ?time|date et heure|checktime|check ?time|punch ?time|horodatage|date\/heure)$/);
  const dCol = find(/^(date|jour)$/);
  const tCol = find(/^(heure|hour|time)$/);
  if (pinCol < 0 || (dtCol < 0 && (dCol < 0 || tCol < 0))) {
    errors.push({ line: headerIdx + 1, text: 'en-tête non reconnu : il faut une colonne numéro (AC-No., ID, Matricule…) et la date et l’heure' });
    return { rows, errors };
  }
  const toIso = (d: string) => {
    const a = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(d);
    if (a) return `${a[1]}-${a[2].padStart(2, '0')}-${a[3].padStart(2, '0')}`;
    const b = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(d);
    if (b) return `${b[3]}-${b[2].padStart(2, '0')}-${b[1].padStart(2, '0')}`;
    return null;
  };
  const toTime = (t: string) => {
    const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
    return m ? `${m[1].padStart(2, '0')}:${m[2]}:${m[3] ?? '00'}` : null;
  };
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    const c = cells(l);
    const pin = normalizePin(c[pinCol] ?? '');
    let date: string | null = null;
    let time: string | null = null;
    // Une seule colonne « Time » avec date et heure, sauf s'il existe aussi une colonne « Date ».
    if (dtCol >= 0 && dCol < 0) {
      const [d, t] = (c[dtCol] ?? '').split(/[ T]+/);
      date = toIso(d ?? '');
      time = toTime(t ?? '');
    } else {
      date = toIso(c[dCol] ?? '');
      time = toTime(c[tCol] ?? '');
    }
    if (!pin || !date || !time) errors.push({ line: i + 1, text: l.slice(0, 120) });
    else rows.push({ line: i + 1, pin, local: `${date}T${time}`, status: null, verify: null });
  }
  return { rows, errors };
}
