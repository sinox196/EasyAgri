'use client';

import { JOURNALS, SOURCE_LABELS } from '@easy/compta-shared';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { BarList, ColumnChart } from '@/components/charts';
import { PageHeader } from '@/components/shell/app-shell';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { QueryState } from '@/components/ui/states';
import { api } from '@/lib/api';
import { dt, monthLabel } from '@/lib/format';
import type { Dashboard } from '@/lib/types';

function Kpi({ label, value, hint, href }: { label: string; value: string; hint?: string; href?: string }) {
  const body = (
    <Card className="h-full p-4 transition-colors hover:border-secondary/40">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

const SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const short = (m: string) => SHORT[Number(m.slice(5, 7)) - 1] ?? m;
const dinars = (v: number) => `${Math.round(v).toLocaleString('fr-FR')} DT`;
const kdt = (v: number) => (v >= 1000 ? `${(v / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} k DT` : dinars(v));

export default function DashboardPage() {
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('/dashboard'), refetchInterval: 60_000 });
  return (
    <>
      <PageHeader title="Tableau de bord" description="Chiffre d’affaires, résultat, créances et pièces reçues des autres logiciels." />
      <QueryState query={q}>
        {(d) => {
          const alerts: { text: string; href: string }[] = [];
          for (const [src, n] of Object.entries(d.anomalies.bySource))
            alerts.push({ text: `${n} pièce(s) ${SOURCE_LABELS[src] ?? src} non comptabilisée(s) : règle, compte ou période à corriger.`, href: '/anomalies' });
          if (d.receivables.overdueCount) alerts.push({ text: `${d.receivables.overdueCount} facture(s) échue(s) : ${dt(d.receivables.overdueTnd)} à encaisser.`, href: '/clients' });
          if (d.suite.FAILED) alerts.push({ text: `${d.suite.FAILED} envoi(s) vers EasyHub en échec.`, href: '/utilisateurs' });
          const journals = Object.entries(d.entriesThisMonth);
          return (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Kpi label="Chiffre d’affaires du mois" value={dt(d.month.revenue)} hint={`Charges du mois : ${dt(d.month.charges)}`} href="/balance" />
                <Kpi
                  label="Résultat de l’exercice"
                  value={dt(d.year.result)}
                  hint={`Produits ${dt(d.year.revenue)} · charges ${dt(d.year.charges)}`}
                  href="/balance"
                />
                <Kpi
                  label="Créances clients"
                  value={dt(d.receivables.tnd)}
                  hint={`${d.receivables.count} facture(s) ouverte(s)${Number(d.receivables.overdueTnd) > 0 ? ` · dont ${dt(d.receivables.overdueTnd)} échu` : ''}`}
                  href="/clients"
                />
                <Kpi label="Encaissé ce mois" value={dt(d.month.cashIn)} hint={`${d.month.payments} encaissement(s)${d.lastPayroll ? ` · dernière paie ${monthLabel(d.lastPayroll.month ?? '')}` : ''}`} href="/clients" />
              </div>

              {alerts.length > 0 && (
                <Card className="border-amber-300 bg-amber-50/60 dark:border-amber-800 dark:bg-amber-950/30">
                  <ul className="divide-y divide-amber-200/70 dark:divide-amber-900">
                    {alerts.map((a) => (
                      <li key={a.text}>
                        <Link href={a.href} className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-amber-100/50 dark:hover:bg-amber-900/30">
                          <AlertTriangle className="size-4 shrink-0 text-amber-600" aria-hidden />
                          <span className="flex-1">{a.text}</span>
                          <ArrowRight className="size-4 text-muted-foreground" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}

              <div className="grid gap-5 lg:grid-cols-2">
                <Card>
                  <CardHeader title="Chiffre d’affaires, 12 derniers mois" description="Comptes de produits (classe 7), hors taxes" />
                  <CardBody>
                    <ColumnChart
                      caption="Produits par mois, en dinars"
                      data={d.last12.map((x) => ({ label: short(x.month), title: monthLabel(x.month), value: Number(x.revenue) }))}
                      format={dinars}
                      axisFormat={kdt}
                      tickEvery={1}
                    />
                  </CardBody>
                </Card>
                <Card>
                  <CardHeader title="Charges, 12 derniers mois" description="Comptes de charges (classe 6) : paie, consommations, change" />
                  <CardBody>
                    <ColumnChart
                      caption="Charges par mois, en dinars"
                      series="var(--series-2)"
                      data={d.last12.map((x) => ({ label: short(x.month), title: monthLabel(x.month), value: Number(x.charges) }))}
                      format={dinars}
                      axisFormat={kdt}
                      tickEvery={1}
                    />
                  </CardBody>
                </Card>
              </div>

              <Card>
                <CardHeader title="Pièces du mois par journal" description="Les journaux VT, PA et ST sont alimentés automatiquement" />
                <CardBody>
                  {journals.length ? (
                    <BarList
                      caption="Nombre de pièces"
                      items={journals.map(([j, n]) => ({ label: j, value: n, hint: JOURNALS[j as keyof typeof JOURNALS]?.label }))}
                      format={(v) => String(v)}
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground">Aucune pièce ce mois-ci.</p>
                  )}
                </CardBody>
              </Card>
            </div>
          );
        }}
      </QueryState>
    </>
  );
}
