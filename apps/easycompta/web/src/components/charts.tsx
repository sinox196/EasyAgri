'use client';

import { Table2 } from 'lucide-react';
import { useId, useState } from 'react';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { cn } from '@/lib/utils';

export interface Point {
  label: string;
  /** Libellé long (tooltip, tableau). */
  title?: string;
  value: number;
}

/**
 * Colonnes d'une seule série (évolution dans le temps) : colonnes fines à bout arrondi, une ligne de base,
 * grille discrète, survol par colonne, valeur du maximum et de la dernière colonne affichées, vue tableau.
 */
export function ColumnChart({
  data,
  format,
  height = 180,
  series = 'var(--series-1)',
  caption,
  tickEvery = 5,
  axisFormat,
}: {
  data: Point[];
  format: (v: number) => string;
  /** Format court des valeurs de la grille (sinon `format`). */
  axisFormat?: (v: number) => string;
  height?: number;
  series?: string;
  caption: string;
  tickEvery?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const id = useId();
  const max = Math.max(...data.map((d) => d.value), 0);
  const top = max > 0 ? niceCeil(max) : 1;
  const labelled = new Set<number>([data.length - 1, data.findIndex((d) => d.value === max)].filter((i) => i >= 0 && data[i].value > 0));
  const W = 100 / Math.max(data.length, 1);

  return (
    <figure className="viz-root" aria-labelledby={`${id}-cap`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <figcaption id={`${id}-cap`} className="text-xs text-muted-foreground">
          {caption}
        </figcaption>
        <button
          type="button"
          onClick={() => setTable((t) => !t)}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
          aria-pressed={table}
        >
          <Table2 className="size-3.5" /> {table ? 'Graphique' : 'Tableau'}
        </button>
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
        <div className="relative" style={{ height: height + 22 }}>
          {/* grille : trois lignes discrètes et leur valeur */}
          {[0.5, 1].map((f) => (
            <div key={f} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-border/70" style={{ bottom: 22 + height * f }}>
              <span className="absolute -top-4 start-0 z-10 rounded-sm bg-surface/90 pe-1 text-[10px] text-muted-foreground">{(axisFormat ?? format)(top * f)}</span>
            </div>
          ))}
          <div className="absolute inset-x-0 border-t border-border" style={{ bottom: 22 }} />
          <div className="absolute inset-x-0 top-0 flex" style={{ bottom: 22 }} onPointerLeave={() => setHover(null)}>
            {data.map((d, i) => {
              const h = top ? (d.value / top) * height : 0;
              return (
                <button
                  key={d.label}
                  type="button"
                  className="group relative flex h-full items-end justify-center focus:outline-none"
                  style={{ width: `${W}%` }}
                  onPointerEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  aria-label={`${d.title ?? d.label} : ${format(d.value)}`}
                >
                  <span
                    className={cn('block w-[70%] max-w-6 rounded-t transition-opacity', hover !== null && hover !== i && 'opacity-60')}
                    style={{ height: Math.max(h, d.value > 0 ? 2 : 0), background: series }}
                  />
                  {labelled.has(i) && hover === null && (
                    <span className="absolute whitespace-nowrap text-[10px] font-semibold tabular-nums text-foreground" style={{ bottom: h + 4 }}>
                      {format(d.value)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="absolute inset-x-0 bottom-0 flex h-5 text-[10px] text-muted-foreground">
            {data.map((d, i) => (
              <span key={d.label} className="text-center" style={{ width: `${W}%` }}>
                {i % tickEvery === 0 || i === data.length - 1 ? d.label : ''}
              </span>
            ))}
          </div>
          {hover !== null && data[hover] && (
            <div
              role="status"
              className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-lg"
              style={{ left: `${(hover + 0.5) * W}%`, bottom: 22 + height * 0.55 }}
            >
              <p className="text-sm font-bold tabular-nums">{format(data[hover].value)}</p>
              <p className="text-muted-foreground">{data[hover].title ?? data[hover].label}</p>
            </div>
          )}
        </div>
      )}
    </figure>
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
