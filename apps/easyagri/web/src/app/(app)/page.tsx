'use client';

import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { BarList, ColumnChart } from '@/components/charts';
import { PageHeader } from '@/components/shell/app-shell';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { QueryState } from '@/components/ui/states';
import { api } from '@/lib/api';
import { dt, fmtDate, kg, monthLabel } from '@/lib/format';
import type { Dashboard } from '@/lib/types';
import { useAuth } from '@/providers/auth';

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

export default function DashboardPage() {
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('/dashboard'), refetchInterval: 60_000 });
  const { can } = useAuth();
  return (
    <>
      <PageHeader title="Tableau de bord" description="Récolte, terrain, qualité et ventes du jour." />
      <QueryState query={q}>
        {(d) => {
          const alerts: { text: string; href: string }[] = [];
          if (d.work.draftSheets) alerts.push({ text: `${d.work.draftSheets} fiche(s) de pointage en saisie à valider (la paie attend les journées).`, href: '/pointage' });
          if (d.quality.provisional) alerts.push({ text: `${d.quality.provisional} lot(s) en attente de libération qualité.`, href: '/recolte?status=PROVISIONAL' });
          if (d.quality.blocked) alerts.push({ text: `${d.quality.blocked} lot(s) bloqué(s).`, href: '/recolte?status=BLOCKED' });
          for (const b of d.farm.darBlocks) alerts.push({ text: `Serre ${b.greenhouse} : récolte interdite jusqu’au ${fmtDate(b.until)} (DAR ${b.product}).`, href: '/traitements' });
          if (d.sales.overdueCount) alerts.push({ text: `${d.sales.overdueCount} facture(s) échue(s) : ${dt(d.sales.overdueTnd)} à relancer.`, href: '/ventes' });
          if (d.suite.FAILED) alerts.push({ text: `${d.suite.FAILED} envoi(s) vers EasyHub en échec.`, href: '/utilisateurs' });
          return (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Kpi label="Récolté aujourd’hui" value={kg(d.harvest.todayKg)} hint={`${d.harvest.todayLots} lot(s) pesé(s)`} href="/recolte" />
                <Kpi label="Récolté ce mois" value={kg(d.harvest.monthKg)} hint={`${d.farm.activeCycles} cycle(s) en cours · ${d.farm.greenhouses} serre(s)`} />
                <Kpi label="Heures validées aujourd’hui" value={`${d.work.hoursToday.replace('.', ',')} h`} hint="Fiches validées, transmises à la paie (EasyRH & Paie)" href="/pointage" />
                <Kpi
                  label="Encours clients"
                  value={can('sales.read') ? dt(d.sales.receivableTnd) : '—'}
                  hint={
                    [Number(d.sales.overdueTnd) > 0 && `dont ${dt(d.sales.overdueTnd)} échu`, d.payroll ? `paie ${monthLabel(d.payroll.month)} : ${dt(d.payroll.employerCost)}` : 'aucune paie reçue de la paie (EasyRH & Paie)']
                      .filter(Boolean)
                      .join(' · ')
                  }
                  href={can('sales.read') ? '/ventes' : undefined}
                />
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

              <div className="grid gap-5 lg:grid-cols-5">
                <Card className="lg:col-span-3">
                  <CardHeader title="Récolte des 30 derniers jours" description="Kilos nets pesés à la réception station" />
                  <CardBody>
                    <ColumnChart
                      caption="Kilos nets par jour"
                      data={d.harvest.last30.map((x) => ({ label: x.day.slice(8), title: fmtDate(x.day), value: Number(x.kg) }))}
                      format={(v) => kg(v)}
                    />
                  </CardBody>
                </Card>
                <Card className="lg:col-span-2">
                  <CardHeader title="Par serre, 7 derniers jours" description="Kilos nets et rendement au m²" />
                  <CardBody>
                    <BarList
                      caption="Kilos nets par serre"
                      items={d.harvest.weekByGreenhouse.map((g) => ({ label: g.code, value: Number(g.kg), hint: g.kgPerM2 ? `${g.kgPerM2.replace('.', ',')} kg/m²` : undefined }))}
                      format={(v) => kg(v)}
                    />
                  </CardBody>
                </Card>
              </div>
            </div>
          );
        }}
      </QueryState>
    </>
  );
}
