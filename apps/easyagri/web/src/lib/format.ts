export function fmtDate(d: string | null | undefined): string {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
}

export function fmtDateTime(d: string | null | undefined): string {
  if (!d) return '—';
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Africa/Tunis' }).format(new Date(d));
}

export function daysLabel(days: number): string {
  if (days < 0) return `dépassé de ${-days} j`;
  if (days === 0) return 'aujourd’hui';
  return `dans ${days} j`;
}

export function todayIso(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(new Date());
}

const money3 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const num = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });

/** Montant en dinars (3 décimales, millimes). */
export function dt(v: string | number | null | undefined, unit = true): string {
  if (v === null || v === undefined || v === '') return '—';
  return `${money3.format(Number(v))}${unit ? ' DT' : ''}`;
}

export function n2(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  return num.format(Number(v));
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** « 2026-12 » → « décembre 2026 ». */
export function monthLabel(m: string): string {
  const [y, mm] = m.split('-');
  return `${MONTHS[Number(mm) - 1] ?? mm} ${y}`;
}

export function currentMonth(): string {
  return todayIso().slice(0, 7);
}

const kgFmt = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
/** Kilos (une décimale au plus) avec l'unité. */
export function kg(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  return `${kgFmt.format(Number(v))} kg`;
}

/** Montant dans une devise (3 décimales). */
export function money(v: string | number | null | undefined, currency: string): string {
  if (v === null || v === undefined || v === '') return '—';
  return `${money3.format(Number(v))} ${currency === 'TND' ? 'DT' : currency}`;
}
