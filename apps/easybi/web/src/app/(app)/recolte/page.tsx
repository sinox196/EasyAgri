'use client';

import { LOT_STATUS_LABELS } from '@easy/bi-shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BarList } from '@/components/charts';
import { Kpi, PeriodPicker, shortMonth, tonnes, usePeriod } from '@/components/kit';
import { PageHeader } from '@/components/shell/app-shell';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, QueryState } from '@/components/ui/states';
import { LotStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { fmtDate, kg, monthLabel } from '@/lib/format';
import type { Harvest } from '@/lib/types';

const STATUS_ORDER = ['RELEASED', 'PROVISIONAL', 'BLOCKED', 'RECALLED'];

/** Teinte séquentielle (une seule teinte, du clair au foncé) pour la matrice serre × mois. */
function cellStyle(v: number, max: number) {
  if (v <= 0 || max <= 0) return undefined;
  const f = v / max;
  return { background: `color-mix(in oklab, var(--series-1) ${Math.round(8 + f * 52)}%, transparent)` };
}

export default function HarvestPage() {
  const period = usePeriod(6);
  const q = useQuery({ queryKey: ['harvest', period.qs], queryFn: () => api<Harvest>(`/harvest?${period.qs}`), placeholderData: keepPreviousData });

  return (
    <>
      <PageHeader title="Récolte" description="Lots bruts pesés à la station (EasyAgri), par serre et par mois." actions={<PeriodPicker period={period} />} />
      <QueryState query={q} isEmpty={(d) => d.recent.length === 0} empty={<Card><EmptyState title="Aucun lot sur la période" description="Les lots arrivent d’EasyAgri par EasyHub dès leur pesée." /></Card>}>
        {(d) => {
          const total = d.matrix.reduce((a, r) => a + Number(r.total), 0);
          const byStatus = Object.fromEntries(d.byStatus.map((s) => [s.status, s]));
          const max = Math.max(...d.matrix.flatMap((r) => r.months.map(Number)), 0);
          const monthTotals = d.months.map((_, i) => d.matrix.reduce((a, r) => a + Number(r.months[i]), 0));
          return (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Kpi label="Récolte de la période" value={tonnes(total)} hint={`${d.byStatus.reduce((a, s) => a + s.lots, 0)} lots`} />
                {STATUS_ORDER.filter((s) => s !== 'RELEASED').map((s) => (
                  <Kpi
                    key={s}
                    label={LOT_STATUS_LABELS[s]}
                    value={`${byStatus[s]?.lots ?? 0} lot(s)`}
                    hint={byStatus[s] ? kg(byStatus[s].kg) : '—'}
                    tone={s === 'PROVISIONAL' ? (byStatus[s] ? 'warning' : undefined) : byStatus[s] ? 'danger' : undefined}
                  />
                ))}
              </div>

              <Card>
                <CardHeader title="Kilos par serre et par mois" description="Plus la case est foncée, plus la récolte est forte" />
                <div className="overflow-x-auto">
                  <Table>
                    <THead>
                      <tr>
                        <Th>Serre</Th>
                        {d.months.map((m) => (
                          <Th key={m} className="text-end" title={monthLabel(m)}>
                            {shortMonth(m, true)}
                          </Th>
                        ))}
                        <Th className="text-end">Total</Th>
                      </tr>
                    </THead>
                    <TBody>
                      {d.matrix.map((r) => (
                        <Tr key={r.greenhouse}>
                          <Td className="font-semibold">{r.greenhouse}</Td>
                          {r.months.map((v, i) => (
                            <Td key={i} className="text-end tabular-nums" style={cellStyle(Number(v), max)} title={`${r.greenhouse}, ${monthLabel(d.months[i])} : ${kg(v)}`}>
                              {Number(v) ? Math.round(Number(v)).toLocaleString('fr-FR') : '—'}
                            </Td>
                          ))}
                          <Td className="text-end font-semibold tabular-nums">{Math.round(Number(r.total)).toLocaleString('fr-FR')}</Td>
                        </Tr>
                      ))}
                      <Tr className="bg-muted/40 font-semibold">
                        <Td>Total</Td>
                        {monthTotals.map((v, i) => (
                          <Td key={i} className="text-end tabular-nums">
                            {Math.round(v).toLocaleString('fr-FR')}
                          </Td>
                        ))}
                        <Td className="text-end tabular-nums">{Math.round(total).toLocaleString('fr-FR')}</Td>
                      </Tr>
                    </TBody>
                  </Table>
                </div>
              </Card>

              <div className="grid gap-5 lg:grid-cols-[1fr_2fr]">
                <Card>
                  <CardHeader title="Par serre" />
                  <CardBody>
                    <BarList items={d.matrix.map((r) => ({ label: r.greenhouse, value: Number(r.total), hint: total ? `${Math.round((Number(r.total) / total) * 100)} %` : undefined }))} format={tonnes} caption="Kilos nets sur la période" />
                  </CardBody>
                </Card>
                <Card>
                  <CardHeader title="Derniers lots" description="Les 40 plus récents de la période" />
                  <div className="max-h-[28rem] overflow-y-auto">
                    <Table>
                      <THead>
                        <tr>
                          <Th>Lot</Th>
                          <Th>Récolté le</Th>
                          <Th>Serre</Th>
                          <Th className="text-end">Poids net</Th>
                          <Th>Qualité</Th>
                        </tr>
                      </THead>
                      <TBody>
                        {d.recent.map((l) => (
                          <Tr key={l.lotCode}>
                            <Td className="whitespace-nowrap font-mono text-xs">{l.lotCode}</Td>
                            <Td>{fmtDate(l.harvestedOn)}</Td>
                            <Td>{l.greenhouse}</Td>
                            <Td className="text-end tabular-nums">{kg(l.netKg)}</Td>
                            <Td>
                              <LotStatusBadge status={l.status} />
                              {l.reason && <p className="mt-0.5 text-xs text-muted-foreground">{l.reason}</p>}
                            </Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  </div>
                </Card>
              </div>
            </div>
          );
        }}
      </QueryState>
    </>
  );
}
