import type { PayResult } from '@easy/paie-shared';
import { AlertTriangle } from 'lucide-react';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { dt, n2 } from '@/lib/format';

/** Base ou taux d'une ligne : montant (3 décimales), nombre, ou pourcentage avec virgule. */
function cell(v: string | undefined): string {
  if (!v) return '';
  if (v.endsWith('%')) return v.replace('.', ',');
  return /\.\d{3}$/.test(v) ? dt(v, false) : n2(v);
}

/** Totaux d'un bulletin : brut, retenues, net et coût employeur. */
export function ResultTotals({ r }: { r: PayResult }) {
  const items: [string, string, string?][] = [
    ['Salaire brut', r.gross],
    ['CNSS salariale', r.cnssEmployee, `assiette ${dt(r.cnssBase)}`],
    ['IRPP', r.irpp, `imposable ${dt(r.taxableMonthly)} / mois`],
    ['CSS', r.css],
    ['Net à payer', r.net],
    ['Coût employeur', r.employerCost, r.hourlyCost ? `${dt(r.hourlyCost)} / heure sur ${n2(r.hours)} h` : undefined],
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {items.map(([label, v, hint]) => (
        <div key={label} className={`rounded-lg border border-border p-3 ${label === 'Net à payer' ? 'bg-sky-50 dark:bg-sky-950/30' : ''}`}>
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="text-lg font-bold tabular-nums">{dt(v)}</p>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
      ))}
    </div>
  );
}

export function Warnings({ list }: { list: string[] }) {
  if (!list.length) return null;
  return (
    <ul className="space-y-1 rounded-lg bg-warning-soft p-3 text-sm text-amber-800 dark:text-warning">
      {list.map((w) => (
        <li key={w} className="flex gap-2">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {w}
        </li>
      ))}
    </ul>
  );
}

/** Lignes du bulletin (gains et retenues), puis charges patronales. */
export function ResultLines({ r }: { r: PayResult }) {
  return (
    <div className="space-y-4">
      <Table>
        <THead>
          <tr>
            <Th>Rubrique</Th>
            <Th className="text-end">Base / nombre</Th>
            <Th className="text-end">Taux</Th>
            <Th className="text-end">Gain</Th>
            <Th className="text-end">Retenue</Th>
          </tr>
        </THead>
        <TBody>
          {r.lines.map((l, i) => {
            const neg = Number(l.amount) < 0;
            return (
              <Tr key={`${l.code}-${i}`}>
                <Td>{l.label}</Td>
                <Td className="text-end tabular-nums">{cell(l.base)}</Td>
                <Td className="text-end tabular-nums">{cell(l.rate)}</Td>
                <Td className="text-end tabular-nums">{neg ? '' : dt(l.amount, false)}</Td>
                <Td className="text-end tabular-nums">{neg ? dt(String(-Number(l.amount)), false) : ''}</Td>
              </Tr>
            );
          })}
          <Tr className="bg-muted/40 font-semibold">
            <Td colSpan={3}>Net à payer</Td>
            <Td colSpan={2} className="text-end tabular-nums">
              {dt(r.net)}
            </Td>
          </Tr>
        </TBody>
      </Table>
      <Table>
        <THead>
          <tr>
            <Th>Charges patronales</Th>
            <Th className="text-end">Base</Th>
            <Th className="text-end">Taux</Th>
            <Th className="text-end">Montant</Th>
          </tr>
        </THead>
        <TBody>
          {r.employerLines.map((l) => (
            <Tr key={l.code}>
              <Td>{l.label}</Td>
              <Td className="text-end tabular-nums">{dt(l.base, false)}</Td>
              <Td className="text-end tabular-nums">{cell(l.rate)}</Td>
              <Td className="text-end tabular-nums">{dt(l.amount, false)}</Td>
            </Tr>
          ))}
          <Tr className="bg-muted/40 font-semibold">
            <Td colSpan={3}>Coût employeur total</Td>
            <Td className="text-end tabular-nums">{dt(r.employerCost)}</Td>
          </Tr>
        </TBody>
      </Table>
    </div>
  );
}
