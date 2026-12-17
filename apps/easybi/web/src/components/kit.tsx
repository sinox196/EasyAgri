'use client';

import Link from 'next/link';
import { ReactNode, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { currentMonth } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Chiffre clé : libellé, valeur, précision ; cliquable vers le détail. */
export function Kpi({ label, value, hint, href, tone }: { label: string; value: ReactNode; hint?: ReactNode; href?: string; tone?: 'danger' | 'warning' }) {
  const body = (
    <Card className="h-full p-4 transition-colors hover:border-secondary/40">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn('mt-1 text-2xl font-bold tabular-nums', tone === 'danger' && 'text-danger', tone === 'warning' && 'text-amber-700 dark:text-amber-400')}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

const SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
/** « 2026-12 » → « déc. » (« déc. 26 » avec l'année). */
export const shortMonth = (m: string, year = false) => `${SHORT[Number(m.slice(5, 7)) - 1] ?? m}${year ? ` ${m.slice(2, 4)}` : ''}`;
export const dinars = (v: number) => `${Math.round(v).toLocaleString('fr-FR')} DT`;
/** Montant compact pour les axes et les étiquettes (« 84,1 k DT »). */
export const kdt = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} k DT` : dinars(v));
export const tonnes = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} t` : `${Math.round(v).toLocaleString('fr-FR')} kg`);
/** Prix ou coût au kilo. */
export const perKg = (v: string | number | null | undefined) => (v == null ? '—' : `${Number(v).toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} DT/kg`);
export const pct = (v: string | number | null | undefined, digits = 1) => (v == null ? '—' : `${(Number(v) * 100).toLocaleString('fr-FR', { maximumFractionDigits: digits })} %`);

function shift(month: string, n: number) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

/** Période de mois (douze derniers mois par défaut). */
export function usePeriod(months = 12) {
  const cur = currentMonth();
  const [from, setFrom] = useState(shift(cur, -(months - 1)));
  const [to, setTo] = useState(cur);
  return { from, to, setFrom, setTo, qs: `from=${from}&to=${to}` };
}

export function PeriodPicker({ period }: { period: ReturnType<typeof usePeriod> }) {
  const cur = currentMonth();
  const presets: [string, string, string][] = [
    ['12 mois', shift(cur, -11), cur],
    ['Campagne', `${Number(cur.slice(5)) >= 9 ? cur.slice(0, 4) : Number(cur.slice(0, 4)) - 1}-09`, cur],
    ['Année civile', `${cur.slice(0, 4)}-01`, cur],
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex rounded-lg border border-border p-0.5">
        {presets.map(([label, f, t]) => (
          <button
            key={label}
            type="button"
            onClick={() => {
              period.setFrom(f);
              period.setTo(t);
            }}
            className={cn('rounded-md px-2.5 py-1.5 text-xs font-medium', period.from === f && period.to === t ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground')}
          >
            {label}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-1 text-xs text-muted-foreground">
        du
        <Input type="month" className="h-9 w-36" value={period.from} max={period.to} onChange={(e) => e.target.value && period.setFrom(e.target.value)} />
      </label>
      <label className="flex items-center gap-1 text-xs text-muted-foreground">
        au
        <Input type="month" className="h-9 w-36" value={period.to} min={period.from} max={cur} onChange={(e) => e.target.value && period.setTo(e.target.value)} />
      </label>
    </div>
  );
}

/** Note de méthode, discrète, sous un tableau ou un graphique. */
export function Method({ children }: { children: ReactNode }) {
  return <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{children}</p>;
}

/** Page financière ouverte sans le droit « finance.read ». */
export function FinanceOnly() {
  return (
    <Card className="p-8 text-center">
      <p className="font-semibold">Réservé à la direction</p>
      <p className="mt-1 text-sm text-muted-foreground">Les ventes, les marges et la trésorerie ne sont visibles qu’avec le rôle Direction ou Administrateur.</p>
    </Card>
  );
}
