import { Prisma } from '../prisma';

/** Decimal Prisma → texte « 123.450 » (3 décimales, jamais de flottant). */
export function dec(v: Prisma.Decimal | null | undefined, places = 3): string | null {
  return v == null ? null : v.toFixed(places);
}

export function decOr0(v: Prisma.Decimal | null | undefined, places = 3): string {
  return dec(v, places) ?? (0).toFixed(places);
}

/** Dernier jour d'un mois « AAAA-MM ». */
export function monthEnd(month: string): Date {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0));
}

export function monthStart(month: string): Date {
  return new Date(`${month}-01T00:00:00.000Z`);
}
