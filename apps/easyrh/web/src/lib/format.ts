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
