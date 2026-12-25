'use client';

import { ALERT_LABELS } from '@easy/bi-shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { ColumnChart } from '@/components/charts';
import { dinars, kdt, Kpi, perKg, pct, shortMonth, tonnes } from '@/components/kit';
import { PageHeader } from '@/components/shell/app-shell';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { QueryState } from '@/components/ui/states';
import { SeverityIcon } from '@/components/ui/status';
import { api } from '@/lib/api';
import { fmtDate, monthLabel } from '@/lib/format';
import type { Dashboard } from '@/lib/types';
import { useAuth } from '@/providers/auth';

export default function DashboardPage() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('/dashboard'), refetchInterval: 60_000 });
  const finance = can('finance.read');

  return (
    <>
      <PageHeader title="Tableau de bord" description="Zina Fresh, vue d’ensemble alimentée par EasyAgri, EasyRH & Paie, EasyStock et EasyCompta." />
      <QueryState query={q}>
        {(d) => {
          const last12 = d.last12.map((x) => ({ label: shortMonth(x.month), title: `${monthLabel(x.month)}${x.provisional ? ' (provisoire)' : ''}`, value: Number(x.kg) }));
          // Coût par kilo : mois clos seulement (sans paie approuvée, la main-d’œuvre manque et le chiffre serait trompeur).
          const costs = d.last12.filter((x) => x.perKg !== null && !x.provisional);
          return (
            <div className="space-y-5">
              <div className={`grid gap-3 sm:grid-cols-2 ${finance ? 'lg:grid-cols-4' : 'lg:grid-cols-2'}`}>
                <Kpi label="Récolte du mois" value={tonnes(Number(d.harvest.monthKg))} hint={`7 derniers jours : ${tonnes(Number(d.harvest.weekKg))} en ${d.harvest.weekLots} lot(s)`} href="/recolte" />
                <Kpi
                  label="Coût direct par kilo"
                  value={d.costPerKg ? perKg(d.costPerKg.perKg) : '—'}
                  hint={d.costPerKg ? `${monthLabel(d.costPerKg.month)}, dernier mois clos` : 'Aucune paie approuvée reçue'}
                  href="/couts"
                />
                {d.sales && (
                  <Kpi
                    label="Chiffre d’affaires du mois"
                    value={kdt(Number(d.sales.revenue))}
                    hint={`Marge sur coûts directs ${pct(d.sales.marginRate)} · 12 mois : ${kdt(Number(d.sales.yearRevenue))}`}
                    href="/ventes"
                  />
                )}
                {d.cash && (
                  <Kpi
                    label="Créances clients"
                    value={kdt(Number(d.cash.openTnd))}
                    tone={Number(d.cash.overdueTnd) > 0 ? 'warning' : undefined}
                    hint={`dont échu ${kdt(Number(d.cash.overdueTnd))} · attendu sous 4 semaines ${kdt(Number(d.cash.next4Weeks))}`}
                    href="/tresorerie"
                  />
                )}
              </div>

              <Card>
                <CardHeader title="À surveiller" description={`Situation du ${fmtDate(d.today)}`} />
                {d.alerts.length === 0 ? (
                  <CardBody className="flex items-center gap-2 text-sm text-muted-foreground">
                    <CheckCircle2 className="size-4 text-success" /> Rien à signaler.
                  </CardBody>
                ) : (
                  <ul className="divide-y divide-border">
                    {d.alerts.map((a, i) => (
                      <li key={i}>
                        <Link href={a.href} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-muted/40">
                          <SeverityIcon severity={a.severity} />
                          <span className="min-w-0 flex-1">
                            <span className="font-medium">{ALERT_LABELS[a.code] ?? a.code}</span>
                            <span className="block text-muted-foreground">{a.text}</span>
                          </span>
                          <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <div className="grid gap-5 lg:grid-cols-2">
                <Card>
                  <CardHeader title="Récolte" description="Kilos nets reçus à la station, par mois" />
                  <CardBody>
                    <ColumnChart data={last12} format={(v) => `${Math.round(v).toLocaleString('fr-FR')} kg`} axisFormat={tonnes} caption="12 derniers mois ; mois en cours estompé" tickEvery={2} muted={(_, i) => d.last12[i].provisional && i === d.last12.length - 1} />
                  </CardBody>
                </Card>
                <Card>
                  <CardHeader title="Coût direct par kilo" description="Main-d’œuvre des cycles + intrants, divisés par les kilos récoltés" />
                  <CardBody>
                    <ColumnChart
                      data={costs.map((x) => ({ label: shortMonth(x.month), title: `${monthLabel(x.month)}${x.provisional ? ' (provisoire)' : ''}`, value: Number(x.perKg) }))}
                      format={(v) => perKg(v)}
                      axisFormat={(v) => `${v.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} DT`}
                      series="var(--series-2)"
                      caption="Mois clos seulement : paie approuvée dans EasyRH & Paie"
                      tickEvery={2}
                    />
                  </CardBody>
                </Card>
                {finance && (
                  <Card className="lg:col-span-2">
                    <CardHeader title="Chiffre d’affaires" description="Hors taxes, en dinars au cours de la facture" />
                    <CardBody>
                      <ColumnChart
                        data={d.last12.map((x) => ({ label: shortMonth(x.month), title: monthLabel(x.month), value: Number(x.revenue ?? 0) }))}
                        format={dinars}
                        axisFormat={kdt}
                        series="var(--series-3)"
                        caption="12 derniers mois"
                        tickEvery={1}
                      />
                    </CardBody>
                  </Card>
                )}
              </div>
            </div>
          );
        }}
      </QueryState>
    </>
  );
}
