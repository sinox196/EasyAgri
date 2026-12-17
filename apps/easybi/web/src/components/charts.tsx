'use client';

import { Table2 } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { cn } from '@/lib/utils';

export interface Point {
  label: string;
  /** Libellé long (tooltip, tableau). */
  title?: string;
  value: number;
}

/**
 * Colonnes d'une seule série (évolution dans le temps) : colonnes fines à bout arrondi, ligne de base au zéro,
 * grille discrète, survol par colonne, valeur du maximum et de la dernière colonne affichées, vue tableau.
 * Les valeurs négatives descendent sous le zéro dans une seconde teinte (`negative`).
 */
export function ColumnChart({
  data,
  format,
  height = 180,
  series = 'var(--series-1)',
  negative = 'var(--series-2)',
  caption,
  tickEvery = 5,
  axisFormat,
  muted,
}: {
  data: Point[];
  format: (v: number) => string;
  /** Format court des valeurs de la grille (sinon `format`). */
  axisFormat?: (v: number) => string;
  height?: number;
  series?: string;
  negative?: string;
  caption: string;
  tickEvery?: number;
  /** Colonnes à estomper (chiffres provisoires). */
  muted?: (p: Point, i: number) => boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const id = useId();
  const max = Math.max(...data.map((d) => d.value), 0);
  const min = Math.min(...data.map((d) => d.value), 0);
  const hi = max > 0 ? niceCeil(max) : 0;
  const lo = min < 0 ? -niceCeil(-min) : 0;
  const span = hi - lo || 1;
  const zero = (-lo / span) * height;
  const labelled = new Set<number>([data.length - 1, data.findIndex((d) => d.value === max)].filter((i) => i >= 0 && data[i].value !== 0));
  const W = 100 / Math.max(data.length, 1);
  // Graduation négative seulement si les valeurs négatives pèsent (sinon elle chevauche les mois).
  const grid = [hi, hi / 2, -lo > span * 0.15 ? lo : 0].filter((v, i, a) => v !== 0 && a.indexOf(v) === i);
  const y = (v: number) => zero + (v / span) * height;

  return (
    <figure className="viz-root" aria-labelledby={`${id}-cap`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <figcaption id={`${id}-cap`} className="text-xs text-muted-foreground">
          {caption}
        </figcaption>
        <TableToggle table={table} setTable={setTable} />
      </div>
      {table ? (
        <div className="max-h-72 overflow-y-auto">
          <Table>
            <THead>
              <tr>
                <Th>Période</Th>
                <Th className="text-end">Valeur</Th>
              </tr>
            </THead>
            <TBody>
              {data.map((d) => (
                <Tr key={d.label}>
                  <Td>{d.title ?? d.label}</Td>
                  <Td className="text-end tabular-nums">{format(d.value)}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      ) : (
        <div className="relative mt-4" style={{ height: height + 22 }}>
          {grid.map((v) => (
            <div key={v} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-border/70" style={{ bottom: 22 + y(v) }}>
              <span className="absolute -top-4 start-0 z-10 rounded-sm bg-surface/90 pe-1 text-[10px] text-muted-foreground">{(axisFormat ?? format)(v)}</span>
            </div>
          ))}
          <div className="absolute inset-x-0 border-t border-border" style={{ bottom: 22 + zero }} />
          <div className="absolute inset-x-0 top-0 flex" style={{ bottom: 22 }} onPointerLeave={() => setHover(null)}>
            {data.map((d, i) => {
              const h = (Math.abs(d.value) / span) * height;
              const neg = d.value < 0;
              return (
                <button
                  key={d.label}
                  type="button"
                  className="group relative h-full focus:outline-none"
                  style={{ width: `${W}%` }}
                  onPointerEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  aria-label={`${d.title ?? d.label} : ${format(d.value)}`}
                >
                  <span
                    className={cn(
                      'absolute left-1/2 block w-[70%] max-w-6 -translate-x-1/2 transition-opacity',
                      neg ? 'rounded-b' : 'rounded-t',
                      ((hover !== null && hover !== i) || muted?.(d, i)) && 'opacity-50',
                    )}
                    style={{ bottom: neg ? zero - h : zero, height: Math.max(h, d.value !== 0 ? 2 : 0), background: neg ? negative : series }}
                  />
                  {labelled.has(i) && hover === null && (
                    <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] font-semibold tabular-nums text-foreground" style={{ bottom: neg ? zero - h - 14 : zero + h + 4 }}>
                      {format(d.value)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <AxisLabels labels={data.map((d) => d.label)} tickEvery={tickEvery} W={W} />
          {hover !== null && data[hover] && (
            <Tooltip left={(hover + 0.5) * W} bottom={22 + height * 0.55}>
              <p className="text-sm font-bold tabular-nums">{format(data[hover].value)}</p>
              <p className="text-muted-foreground">{data[hover].title ?? data[hover].label}</p>
            </Tooltip>
          )}
        </div>
      )}
    </figure>
  );
}

export interface StackRow {
  label: string;
  title?: string;
  values: number[];
}

/**
 * Colonnes empilées (2 à 3 séries, toutes positives) : composition d'un total dans le temps. Légende au-dessus,
 * 2 px de surface entre segments, total au survol avec le détail par série, vue tableau.
 */
export function StackedColumnChart({
  rows,
  series,
  format,
  axisFormat,
  height = 200,
  caption,
  tickEvery = 3,
  muted,
}: {
  rows: StackRow[];
  series: { label: string; color: string }[];
  format: (v: number) => string;
  axisFormat?: (v: number) => string;
  height?: number;
  caption: string;
  tickEvery?: number;
  muted?: (r: StackRow, i: number) => boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const id = useId();
  const totals = rows.map((r) => r.values.reduce((a, b) => a + b, 0));
  const max = Math.max(...totals, 0);
  const top = max > 0 ? niceCeil(max) : 1;
  const W = 100 / Math.max(rows.length, 1);

  return (
    <figure className="viz-root" aria-labelledby={`${id}-cap`}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <figcaption id={`${id}-cap`} className="text-xs text-muted-foreground">
          {caption}
        </figcaption>
        <div className="flex items-center gap-3">
          {series.map((s) => (
            <span key={s.label} className="inline-flex items-center gap-1.5 text-xs">
              <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
              {s.label}
            </span>
          ))}
          <TableToggle table={table} setTable={setTable} />
        </div>
      </div>
      {table ? (
        <div className="max-h-72 overflow-y-auto">
          <Table>
            <THead>
              <tr>
                <Th>Période</Th>
                {series.map((s) => (
                  <Th key={s.label} className="text-end">
                    {s.label}
                  </Th>
                ))}
                <Th className="text-end">Total</Th>
              </tr>
            </THead>
            <TBody>
              {rows.map((r, i) => (
                <Tr key={r.label}>
                  <Td>{r.title ?? r.label}</Td>
                  {r.values.map((v, k) => (
                    <Td key={k} className="text-end tabular-nums">
                      {format(v)}
                    </Td>
                  ))}
                  <Td className="text-end font-semibold tabular-nums">{format(totals[i])}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      ) : (
        <div className="relative mt-4" style={{ height: height + 22 }}>
          {[0.5, 1].map((f) => (
            <div key={f} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-border/70" style={{ bottom: 22 + height * f }}>
              <span className="absolute -top-4 start-0 z-10 rounded-sm bg-surface/90 pe-1 text-[10px] text-muted-foreground">{(axisFormat ?? format)(top * f)}</span>
            </div>
          ))}
          <div className="absolute inset-x-0 border-t border-border" style={{ bottom: 22 }} />
          <div className="absolute inset-x-0 top-0 flex" style={{ bottom: 22 }} onPointerLeave={() => setHover(null)}>
            {rows.map((r, i) => (
              <button
                key={r.label}
                type="button"
                className="relative flex h-full flex-col-reverse items-center focus:outline-none"
                style={{ width: `${W}%` }}
                onPointerEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                aria-label={`${r.title ?? r.label} : ${series.map((s, k) => `${s.label} ${format(r.values[k])}`).join(', ')}`}
              >
                {r.values.map((v, k) => {
                  const h = (v / top) * height;
                  const last = r.values.slice(k + 1).every((x) => x <= 0);
                  return h > 0 ? (
                    <span
                      key={k}
                      className={cn('block w-[70%] max-w-6 transition-opacity', last && 'rounded-t', ((hover !== null && hover !== i) || muted?.(r, i)) && 'opacity-50')}
                      style={{ height: Math.max(h - (k > 0 ? 2 : 0), 1), marginBottom: k > 0 ? 2 : 0, background: series[k].color }}
                    />
                  ) : null;
                })}
              </button>
            ))}
          </div>
          <AxisLabels labels={rows.map((r) => r.label)} tickEvery={tickEvery} W={W} />
          {hover !== null && rows[hover] && (
            <Tooltip left={(hover + 0.5) * W} bottom={22 + height * 0.55}>
              <p className="font-semibold">{rows[hover].title ?? rows[hover].label}</p>
              {series.map((s, k) => (
                <p key={s.label} className="flex items-center gap-1.5 tabular-nums">
                  <span className="size-2 rounded-sm" style={{ background: s.color }} aria-hidden />
                  {s.label} : {format(rows[hover].values[k])}
                </p>
              ))}
              <p className="mt-1 font-bold tabular-nums">Total : {format(totals[hover])}</p>
            </Tooltip>
          )}
        </div>
      )}
    </figure>
  );
}

function TableToggle({ table, setTable }: { table: boolean; setTable: (f: (t: boolean) => boolean) => void }) {
  return (
    <button
      type="button"
      onClick={() => setTable((t) => !t)}
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
      aria-pressed={table}
    >
      <Table2 className="size-3.5" /> {table ? 'Graphique' : 'Tableau'}
    </button>
  );
}

function AxisLabels({ labels, tickEvery, W }: { labels: string[]; tickEvery: number; W: number }) {
  return (
    <div className="absolute inset-x-0 bottom-0 flex h-5 text-[10px] text-muted-foreground">
      {labels.map((l, i) => (
        <span key={l} className="text-center" style={{ width: `${W}%` }}>
          {i % tickEvery === 0 || i === labels.length - 1 ? l : ''}
        </span>
      ))}
    </div>
  );
}

function Tooltip({ left, bottom, children }: { left: number; bottom: number; children: ReactNode }) {
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-20 -translate-x-1/2 whitespace-nowrap rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-lg"
      style={{ left: `${Math.min(Math.max(left, 12), 88)}%`, bottom }}
    >
      {children}
    </div>
  );
}

/** Barres horizontales (comparaison entre catégories) : valeur au bout de la barre, détail au survol. */
export function BarList({
  items,
  format,
  series = 'var(--series-1)',
  caption,
}: {
  items: { label: string; value: number; hint?: string }[];
  format: (v: number) => string;
  series?: string;
  caption: string;
}) {
  const max = Math.max(...items.map((i) => i.value), 0) || 1;
  return (
    <figure className="viz-root">
      <figcaption className="mb-2 text-xs text-muted-foreground">{caption}</figcaption>
      <ul className="space-y-2">
        {items.map((it) => (
          <li key={it.label} className="grid grid-cols-[5.5rem_1fr] items-center gap-3 text-sm" title={it.hint ? `${it.label} — ${format(it.value)} · ${it.hint}` : undefined}>
            <span className="truncate font-medium">{it.label}</span>
            <span className="flex items-center gap-2">
              <span className="h-4 rounded-e" style={{ width: `${Math.max((it.value / max) * 80, it.value > 0 ? 1 : 0)}%`, background: series }} />
              <span className="whitespace-nowrap text-xs tabular-nums">
                {format(it.value)}
                {it.hint && <span className="ms-1 text-muted-foreground">· {it.hint}</span>}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** Plafond « rond » d'une échelle (1, 2, 2,5, 5 × 10ⁿ). */
function niceCeil(v: number): number {
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (v <= m * p) return m * p;
  return 10 * p;
}
