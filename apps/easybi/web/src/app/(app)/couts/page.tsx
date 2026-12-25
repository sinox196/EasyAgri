'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BarList, StackedColumnChart } from '@/components/charts';
import { dinars, kdt, Kpi, Method, PeriodPicker, perKg, shortMonth, tonnes, usePeriod } from '@/components/kit';
import { PageHeader } from '@/components/shell/app-shell';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { QueryState } from '@/components/ui/states';
import { ProvisionalBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { dt, kg, monthLabel } from '@/lib/format';
import type { Costs } from '@/lib/types';

export default function CostsPage() {
  const period = usePeriod(12);
  const q = useQuery({ queryKey: ['costs', period.qs], queryFn: () => api<Costs>(`/costs?${period.qs}`), placeholderData: keepPreviousData });

  return (
    <>
      <PageHeader title="Coût direct par kilo" description="Ce que coûte un kilo de tomate cerise sorti de la serre, mois par mois et serre par serre." actions={<PeriodPicker period={period} />} />
      <QueryState query={q}>
        {(d) => {
          const closed = d.months.filter((m) => !m.provisional);
          const closedKg = closed.reduce((a, m) => a + Number(m.kg), 0);
          const closedDirect = closed.reduce((a, m) => a + Number(m.direct), 0);
          const payroll = d.months.reduce((a, m) => a + Number(m.payroll ?? 0), 0);
          return (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Kpi label="Coût direct moyen" value={closedKg ? perKg(closedDirect / closedKg) : '—'} hint={`${closed.length} mois clos sur ${d.months.length}`} />
                <Kpi label="Main-d’œuvre des cycles" value={kdt(Number(d.total.labour))} hint={`${tonnes(Number(d.total.kg))} récoltés sur la période`} />
                <Kpi label="Intrants sortis" value={kdt(Number(d.total.inputs))} hint="Engrais, traitements, emballages imputés à un cycle" />
                <Kpi
                  label="Main-d’œuvre hors cycle"
                  value={kdt(Number(d.labourOverhead))}
                  hint={payroll ? `Station et administration : ${Math.round((Number(d.labourOverhead) / payroll) * 100)} % de la masse salariale` : 'Station et administration'}
                />
              </div>

              <Card>
                <CardHeader title="Coûts directs par mois" description="Main-d’œuvre des cycles et intrants ; le coût par kilo figure dans le tableau ci-dessous" />
                <CardBody>
                  <StackedColumnChart
                    rows={d.months.map((m) => ({ label: shortMonth(m.month), title: `${monthLabel(m.month)}${m.provisional ? ' (provisoire)' : ''}`, values: [Number(m.labour), Number(m.inputs)] }))}
                    series={[
                      { label: 'Main-d’œuvre', color: 'var(--series-1)' },
                      { label: 'Intrants', color: 'var(--series-2)' },
                    ]}
                    format={dinars}
                    axisFormat={kdt}
                    caption="Mois provisoires estompés"
                    tickEvery={d.months.length > 12 ? 3 : 1}
                    muted={(_, i) => d.months[i].provisional}
                  />
                </CardBody>
              </Card>

              <Card>
                <CardHeader title="Détail mensuel" />
                <div className="overflow-x-auto">
                  <Table>
                    <THead>
                      <tr>
                        <Th>Mois</Th>
                        <Th className="text-end">Récolte</Th>
                        <Th className="text-end">Main-d’œuvre</Th>
                        <Th className="text-end">Intrants</Th>
                        <Th className="text-end">Coût direct</Th>
                        <Th className="text-end">Par kilo</Th>
                        <Th className="hidden text-end md:table-cell">Masse salariale</Th>
                        <Th className="hidden text-end md:table-cell">Effectif</Th>
                      </tr>
                    </THead>
                    <TBody>
                      {[...d.months].reverse().map((m) => (
                        <Tr key={m.month}>
                          <Td className="whitespace-nowrap">
                            {monthLabel(m.month)} {m.provisional && <ProvisionalBadge />}
                          </Td>
                          <Td className="text-end tabular-nums">{kg(m.kg)}</Td>
                          <Td className="text-end tabular-nums">{dt(m.labour)}</Td>
                          <Td className="text-end tabular-nums">{dt(m.inputs)}</Td>
                          <Td className="text-end tabular-nums">{dt(m.direct)}</Td>
                          <Td className="text-end font-semibold tabular-nums">{perKg(m.perKg)}</Td>
                          <Td className="hidden text-end tabular-nums md:table-cell">{m.payroll ? dt(m.payroll) : '—'}</Td>
                          <Td className="hidden text-end tabular-nums md:table-cell">{m.headcount ?? '—'}</Td>
                        </Tr>
                      ))}
                    </TBody>
                  </Table>
                </div>
              </Card>

              <div className="grid gap-5 lg:grid-cols-2">
                <Card>
                  <CardHeader title="Par serre" description="Coût direct par kilo sur toute la période" />
                  <CardBody>
                    <BarList
                      items={d.greenhouses.filter((g) => g.perKg !== null).map((g) => ({ label: g.greenhouse, value: Number(g.perKg), hint: tonnes(Number(g.kg)) }))}
                      format={(v) => perKg(v)}
                      series="var(--series-2)"
                      caption="Une serre chère n’est pas forcément mal conduite : variété, âge des plants et calendrier comptent."
                    />
                  </CardBody>
                </Card>
                <Card>
                  <CardHeader title="Serres : détail" />
                  <Table>
                    <THead>
                      <tr>
                        <Th>Serre</Th>
                        <Th className="text-end">Récolte</Th>
                        <Th className="text-end">Main-d’œuvre</Th>
                        <Th className="text-end">Intrants</Th>
                        <Th className="text-end">Par kilo</Th>
                      </tr>
                    </THead>
                    <TBody>
                      {d.greenhouses.map((g) => (
                        <Tr key={g.greenhouse}>
                          <Td className="font-semibold">{g.greenhouse}</Td>
                          <Td className="text-end tabular-nums">{tonnes(Number(g.kg))}</Td>
                          <Td className="text-end tabular-nums">{kdt(Number(g.labour))}</Td>
                          <Td className="text-end tabular-nums">{kdt(Number(g.inputs))}</Td>
                          <Td className="text-end font-semibold tabular-nums">{perKg(g.perKg)}</Td>
                        </Tr>
                      ))}
                    </TBody>
                  </Table>
                </Card>
              </div>
              <Method>
                Méthode : main-d’œuvre = coût employeur que la paie (EasyRH & Paie) ventile sur chaque cycle de culture (heures pointées dans EasyAgri) ; intrants = sorties de stock EasyStock
                référencées à un cycle (identifiant du cycle ou code « serre-campagne »), en dinars. La main-d’œuvre sans cycle (station, administration) reste hors coût direct.
                Un mois est provisoire tant qu’il est en cours ou que sa paie n’est pas approuvée.
              </Method>
            </div>
          );
        }}
      </QueryState>
    </>
  );
}
