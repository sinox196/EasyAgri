'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ColumnChart, StackedColumnChart } from '@/components/charts';
import { dinars, FinanceOnly, kdt, Kpi, Method, PeriodPicker, perKg, pct, shortMonth, tonnes, usePeriod } from '@/components/kit';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { QueryState } from '@/components/ui/states';
import { ProvisionalBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { dt, monthLabel } from '@/lib/format';
import type { Sales } from '@/lib/types';
import { useAuth } from '@/providers/auth';

export default function SalesPage() {
  const { can } = useAuth();
  const period = usePeriod(12);
  const q = useQuery({ queryKey: ['sales', period.qs], queryFn: () => api<Sales>(`/sales?${period.qs}`), placeholderData: keepPreviousData, enabled: can('finance.read') });

  return (
    <>
      <PageHeader title="Ventes et marge" description="Factures émises par EasyAgri, hors taxes, converties en dinars au cours de la facture." actions={<PeriodPicker period={period} />} />
      {!can('finance.read') && <FinanceOnly />}
      <QueryState query={q}>
        {(d) => {
          const exportShare = Number(d.total.revenue) ? Number(d.total.export) / Number(d.total.revenue) : 0;
          return (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Kpi label="Chiffre d’affaires" value={kdt(Number(d.total.revenue))} hint={`${tonnes(Number(d.total.kgSold))} vendus`} />
                <Kpi label="Part export" value={pct(exportShare, 0)} hint={`${kdt(Number(d.total.export))} export · ${kdt(Number(d.total.local))} local`} />
                <Kpi label="Prix moyen au kilo" value={perKg(Number(d.total.kgSold) ? Number(d.total.revenue) / Number(d.total.kgSold) : null)} hint="Tous marchés confondus" />
                <Kpi label="Marge sur coûts directs" value={kdt(Number(d.total.margin))} hint={`Taux ${pct(d.total.marginRate)}`} tone={Number(d.total.margin) < 0 ? 'danger' : undefined} />
              </div>

              <div className="grid gap-5 lg:grid-cols-2">
                <Card>
                  <CardHeader title="Chiffre d’affaires par marché" />
                  <CardBody>
                    <StackedColumnChart
                      rows={d.months.map((m) => ({ label: shortMonth(m.month), title: monthLabel(m.month), values: [Number(m.export), Number(m.local)] }))}
                      series={[
                        { label: 'Export', color: 'var(--series-1)' },
                        { label: 'Local', color: 'var(--series-3)' },
                      ]}
                      format={dinars}
                      axisFormat={kdt}
                      caption="Hors taxes, en dinars"
                      tickEvery={d.months.length > 12 ? 3 : 2}
                    />
                  </CardBody>
                </Card>
                <Card>
                  <CardHeader title="Marge sur coûts directs" description="Chiffre d’affaires − (main-d’œuvre des cycles + intrants)" />
                  <CardBody>
                    <ColumnChart
                      data={d.months.map((m) => ({ label: shortMonth(m.month), title: `${monthLabel(m.month)}${m.provisional ? ' (provisoire)' : ''}`, value: Number(m.margin) }))}
                      format={dinars}
                      axisFormat={kdt}
                      caption="Mois provisoires estompés"
                      tickEvery={d.months.length > 12 ? 3 : 2}
                      muted={(_, i) => d.months[i].provisional}
                    />
                  </CardBody>
                </Card>
              </div>

              <Card>
                <CardHeader title="Détail mensuel" />
                <div className="overflow-x-auto">
                  <Table>
                    <THead>
                      <tr>
                        <Th>Mois</Th>
                        <Th className="text-end">Chiffre d’affaires</Th>
                        <Th className="text-end">Prix export</Th>
                        <Th className="text-end">Prix local</Th>
                        <Th className="text-end">Coût direct</Th>
                        <Th className="text-end">Marge</Th>
                        <Th className="text-end">Taux</Th>
                      </tr>
                    </THead>
                    <TBody>
                      {[...d.months].reverse().map((m) => (
                        <Tr key={m.month}>
                          <Td className="whitespace-nowrap">
                            {monthLabel(m.month)} {m.provisional && <ProvisionalBadge />}
                          </Td>
                          <Td className="text-end tabular-nums">{dt(m.revenue)}</Td>
                          <Td className="text-end tabular-nums">{perKg(m.priceExport)}</Td>
                          <Td className="text-end tabular-nums">{perKg(m.priceLocal)}</Td>
                          <Td className="text-end tabular-nums">{dt(m.direct)}</Td>
                          <Td className={`text-end font-semibold tabular-nums ${Number(m.margin) < 0 ? 'text-danger' : ''}`}>{dt(m.margin)}</Td>
                          <Td className="text-end tabular-nums">{pct(m.marginRate)}</Td>
                        </Tr>
                      ))}
                    </TBody>
                  </Table>
                </div>
              </Card>

              <Card>
                <CardHeader title="Clients" description="Classés par chiffre d’affaires sur la période" />
                <Table>
                  <THead>
                    <tr>
                      <Th>Client</Th>
                      <Th>Marché</Th>
                      <Th className="text-end">Factures</Th>
                      <Th className="text-end">Chiffre d’affaires</Th>
                      <Th className="text-end">Part</Th>
                      <Th className="hidden text-end md:table-cell">Kilos</Th>
                      <Th className="hidden text-end md:table-cell">Prix moyen</Th>
                    </tr>
                  </THead>
                  <TBody>
                    {d.customers.map((c) => (
                      <Tr key={c.code}>
                        <Td>
                          <p className="font-medium">{c.name}</p>
                          <p className="font-mono text-xs text-muted-foreground">{c.code}</p>
                        </Td>
                        <Td>
                          <Badge tone={c.market === 'EXPORT' ? 'info' : 'neutral'}>{c.market === 'EXPORT' ? 'Export' : 'Local'}</Badge>
                        </Td>
                        <Td className="text-end tabular-nums">{c.invoices}</Td>
                        <Td className="text-end tabular-nums">{dt(c.revenue)}</Td>
                        <Td className="text-end tabular-nums">{pct(c.share, 0)}</Td>
                        <Td className="hidden text-end tabular-nums md:table-cell">{tonnes(Number(c.kg))}</Td>
                        <Td className="hidden text-end tabular-nums md:table-cell">{perKg(c.price)}</Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
              </Card>
              <Method>
                La marge ne retient que les coûts directs de production (voir « Coût par kilo ») : station, emballage hors cycle, transport, frais généraux et
                charges financières n’y sont pas. Le résultat comptable complet est dans EasyCompta.
              </Method>
            </div>
          );
        }}
      </QueryState>
    </>
  );
}
