/**
 * Montants en millimes (entiers) : 1 DT = 1 000 millimes. Aucun flottant dans les calculs de paie.
 * Les montants circulent en texte décimal « 1234.567 » (API, base, événements).
 */
export type Millimes = number;

const DECIMAL = /^(-)?(\d+)(?:\.(\d{1,3}))?$/;
const RATE = /^(\d+)(?:\.(\d{1,4}))?$/;

export function toMillimes(v: string | number): Millimes {
  const s = typeof v === 'number' ? v.toFixed(3) : v.trim();
  const m = DECIMAL.exec(s);
  if (!m) throw new Error(`montant invalide : ${v}`);
  const n = Number(m[2]) * 1000 + Number((m[3] ?? '').padEnd(3, '0'));
  return m[1] ? -n : n;
}

export function fromMillimes(n: Millimes): string {
  const neg = n < 0;
  const a = Math.abs(n);
  return `${neg ? '-' : ''}${Math.floor(a / 1000)}.${String(a % 1000).padStart(3, '0')}`;
}

/** Taux en pourcentage (« 9.68 ») → dix-millièmes de point (96 800). */
export function rateUnits(pct: string): number {
  const m = RATE.exec(pct.trim());
  if (!m) throw new Error(`taux invalide : ${pct}`);
  return Number(m[1]) * 10_000 + Number((m[2] ?? '').padEnd(4, '0'));
}

/** Division entière arrondie au plus proche (demi vers le haut, en valeur absolue). */
export function divRound(a: number, b: number): number {
  const q = Math.floor(Math.abs(a) / b);
  const r = Math.abs(a) - q * b;
  const v = r * 2 >= b ? q + 1 : q;
  return a < 0 ? -v : v;
}

/** montant × taux %, arrondi au millime. */
export function applyRate(amount: Millimes, pct: string): Millimes {
  return divRound(amount * rateUnits(pct), 1_000_000);
}

/** montant × quantité décimale (heures, jours : « 7.5 »), arrondi au millime. */
export function mulQty(amount: Millimes, qty: string | number): Millimes {
  const q = typeof qty === 'number' ? qty.toFixed(2) : qty;
  const units = rateUnits(q); // même format : 4 décimales max
  return divRound(amount * units, 10_000);
}

export function sum(xs: Millimes[]): Millimes {
  return xs.reduce((a, b) => a + b, 0);
}
