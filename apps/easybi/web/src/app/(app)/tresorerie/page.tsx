'use client';

import { useQuery } from '@tanstack/react-query';
import { BarList, ColumnChart } from '@/components/charts';
import { dinars, FinanceOnly, kdt, Kpi, Method } from '@/components/kit';
import { PageHeader } from '@/components/shell/app-shell';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { QueryState } from '@/components/ui/states';
import { BUCKET_LABELS } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { dt, fmtDate } from '@/lib/format';
import type { Cash } from '@/lib/types';
import { useAuth } from '@/providers/auth';

const weekLabel = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export default function CashPage() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['cash'], queryFn: () => api<Cash>('/cash'), enabled: can('finance.read') });

  return (
    <>
      <PageHeader title="Trésorerie" description="Créances clients d’après EasyCompta et prévision d’encaissements sur 13 semaines." />
      {!can('finance.read') && <FinanceOnly />}
      <QueryState query={q}>
        {(d) => {
          const in13 = d.forecast.reduce((a, w) => a + Number(w.inflow), 0);
          const out13 = d.forecast.reduce((a, w) => a + Number(w.outflow), 0);
          const low = d.forecast.reduce((a, w) => (Number(w.cumulative) < Number(a.cumulative) ? w : a), d.forecast[0]);
          return (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Kpi label="Créances ouvertes" value={kdt(Number(d.openTnd))} hint={`${d.openCount} facture(s)`} />
                <Kpi label="Dont échu" value={kdt(Number(d.overdueTnd))} tone={Number(d.overdueTnd) > 0 ? 'warning' : undefined} hint={`${d.overdue.length} facture(s) en retard`} />
                <Kpi label="Retard moyen de paiement" value={`${d.averageDelayDays} j`} hint="Après l’échéance, sur les factures soldées" />
                <Kpi
                  label="Solde prévu sur 13 semaines"
                  value={kdt(in13 - out13)}
                  tone={in13 - out13 < 0 ? 'danger' : undefined}
                  hint={`+${kdt(in13)} encaissés · −${kdt(out13)} de paie`}
                />
              </div>

              <Card>
                <CardHeader title="Prévision par semaine" description="Encaissements attendus moins les paies estimées, hors solde bancaire de départ" />
                <CardBody>
                  <ColumnChart
                    data={d.forecast.map((w) => ({ label: weekLabel(w.week), title: `Semaine du ${fmtDate(w.week)} : +${dinars(Number(w.inflow))} / −${dinars(Number(w.outflow))}`, value: Number(w.net) }))}
                    format={dinars}
                    axisFormat={kdt}
                    caption="Net de la semaine : bleu au-dessus du zéro (entrées), orange en dessous (sorties)"
                    tickEvery={2}
                  />
                  {Number(low.cumulative) < 0 && (
                    <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-sm">
                      Point bas du cumul : <span className="font-semibold tabular-nums">{dinars(Number(low.cumulative))}</span> la semaine du {fmtDate(low.week)}. Vérifiez le solde bancaire et les
                      facilités disponibles.
                    </p>
                  )}
                </CardBody>
                <div className="overflow-x-auto border-t border-border">
                  <Table>
                    <THead>
                      <tr>
                        <Th>Semaine du</Th>
                        <Th className="text-end">Encaissements</Th>
                        <Th className="text-end">Paie</Th>
                        <Th className="text-end">Net</Th>
                        <Th className="text-end">Cumul</Th>
                      </tr>
                    </THead>
                    <TBody>
                      {d.forecast.map((w) => (
                        <Tr key={w.week}>
                          <Td>{fmtDate(w.week)}</Td>
                          <Td className="text-end tabular-nums">{Number(w.inflow) ? dt(w.inflow) : '—'}</Td>
                          <Td className="text-end tabular-nums">{Number(w.outflow) ? `−${dt(w.outflow)}` : '—'}</Td>
                          <Td className="text-end tabular-nums">{dt(w.net)}</Td>
                          <Td className={`text-end font-semibold tabular-nums ${Number(w.cumulative) < 0 ? 'text-danger' : ''}`}>{dt(w.cumulative)}</Td>
                        </Tr>
                      ))}
                    </TBody>
                  </Table>
                </div>
              </Card>

              <div className="grid gap-5 lg:grid-cols-[2fr_3fr]">
                <Card>
                  <CardHeader title="Ancienneté des créances" />
                  <CardBody>
                    <BarList items={d.aging.map((a) => ({ label: BUCKET_LABELS[a.bucket] ?? a.bucket, value: Number(a.tnd) }))} format={kdt} caption="Reste à encaisser, en dinars" />
                  </CardBody>
                </Card>
                <Card>
                  <CardHeader title="Factures échues" description="Les plus anciennes d’abord ; relance dans EasyCompta" />
                  {d.overdue.length === 0 ? (
                    <CardBody className="text-sm text-muted-foreground">Aucune facture échue.</CardBody>
                  ) : (
                    <Table>
                      <THead>
                        <tr>
                          <Th>Facture</Th>
                          <Th>Client</Th>
                          <Th>Échéance</Th>
                          <Th className="text-end">Reste dû</Th>
                        </tr>
                      </THead>
                      <TBody>
                        {d.overdue.map((o) => (
                          <Tr key={o.invoiceNumber}>
                            <Td className="font-mono text-xs">{o.invoiceNumber}</Td>
                            <Td className="max-w-48 truncate">{o.customerName}</Td>
                            <Td className="whitespace-nowrap">
                              {fmtDate(o.dueOn)}
                              <span className={`block text-xs ${o.daysLate > 60 ? 'text-danger' : 'text-muted-foreground'}`}>{o.daysLate} j de retard</span>
                            </Td>
                            <Td className="text-end tabular-nums">{dt(o.remainingTnd)}</Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  )}
                </Card>
              </div>
              <Method>
                Prévision : chaque facture ouverte est attendue à son échéance décalée du retard moyen observé ({d.averageDelayDays} j) ; une facture déjà en retard au-delà de ce délai
                n’est pas comptée (à relancer). La paie est estimée au coût employeur moyen des trois dernières paies ({dt(d.payrollEstimate)}), versée en fin de mois. Les achats et
                charges hors paie ne sont pas encore prévus.
              </Method>
            </div>
          );
        }}
      </QueryState>
    </>
  );
}
