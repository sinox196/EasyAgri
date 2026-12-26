'use client';

import { CONTRACT_LABELS, type ContractType } from '@easy/rh-shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useAuth } from '@/providers/auth';
import { payrollHref, usePeriods } from '@/components/shell/monthly-links';
import { Button } from '@/components/ui/button';
import { currentMonth, monthLabel } from '@/lib/format';
import type { PointageMonth } from '@/lib/pointage-types';
import type { Dashboard } from '@/lib/paie-types';
import { PageHeader } from '@/components/shell/app-shell';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { QueryState } from '@/components/ui/states';
import { LevelBadge } from '@/components/ui/status';
import { api } from '@/lib/api';
import { daysLabel, fmtDate } from '@/lib/format';
import type { Alert } from '@/lib/types';

interface Summary {
  today: string;
  headcount: { active: number; suspended: number; left: number };
  bySite: { id: string; code: string; name: string; active: number }[];
  byContract: Record<string, number>;
  last30Days: { hires: number; leaves: number };
  alerts: { danger: number; warning: number; info: number; top: Alert[] };
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="card p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={`mt-1 text-3xl font-bold num ${tone ?? ''}`}>{value}</p>
    </div>
  );
}

function DailyTasks() {
  const { can } = useAuth();
  const month = currentMonth();
  const periods = usePeriods();
  const period = periods.data?.find((p) => p.month === month);
  const clocks = useQuery({
    queryKey: ['pointage-month', month],
    queryFn: () => api<PointageMonth>('/pointage/mois?month=' + month),
    enabled: can('pointage.read'),
  });
  const payroll = useQuery({
    queryKey: ['pay-dashboard'],
    queryFn: () => api<Dashboard>('/paie/dashboard'),
    enabled: can('periods.read') && can('profiles.read'),
  });
  const missing = payroll.data?.employees.missingProfile;
  const incomplete = clocks.data?.rows.filter((r) => r.incompleteDays > 0).length;
  const unknown = clocks.data?.unknownPins.length;
  return (
    <div className="mb-5 rounded-xl border border-emerald-600/25 bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">À traiter · {monthLabel(month)}</h2>
          <p className="text-sm text-muted-foreground">Accès direct aux dossiers et aux contrôles du mois.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can('employees.write') && <Button asChild variant="outline"><Link href="/salaries/nouveau">Nouveau salarié</Link></Button>}
          {can('periods.read') && <Button asChild><Link href={payrollHref(periods.data, month)}>
            {period?.status === 'APPROVED' ? 'Consulter la paie' : period?.status === 'PREPARED' ? 'Contrôler la paie' : period ? 'Reprendre la paie' : 'Paie du mois'}
          </Link></Button>}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 text-sm font-medium">
        {can('pointage.read') && <Link className="rounded-lg bg-muted px-3 py-2 hover:underline" href={'/pointage?mois=' + month + (incomplete ? '&vue=incomplets' : '')}>
          {incomplete === undefined ? 'Contrôler le pointage' : incomplete + ' salarié(s) avec pointage incomplet'}
        </Link>}
        {!!unknown && <Link className="rounded-lg bg-warning-soft px-3 py-2 hover:underline" href={'/pointage?mois=' + month}>{unknown} numéro(s) sans salarié</Link>}
        {can('profiles.read') && <Link className="rounded-lg bg-muted px-3 py-2 hover:underline" href="/paie/salaries?profil=MISSING&statut=IN_POST">
          {missing === undefined ? 'Fiches paie manquantes' : missing + ' fiche(s) manquante(s) hors sorties'}
        </Link>}
        {can('employees.read') && <Link className="rounded-lg bg-muted px-3 py-2 hover:underline" href="/alertes">Toutes les échéances</Link>}
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Summary>('/dashboard') });
  return (
    <>
      <PageHeader title="Tableau de bord" description={q.data ? `Situation au ${fmtDate(q.data.today)}` : undefined} />
      <DailyTasks />
      <QueryState query={q}>
        {(d) => (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Salariés actifs" value={d.headcount.active} />
              <Stat label="Suspendus" value={d.headcount.suspended} tone={d.headcount.suspended ? 'text-amber-600' : ''} />
              <Stat label="Entrées (30 j)" value={d.last30Days.hires} />
              <Stat label="Sorties (30 j)" value={d.last30Days.leaves} />
            </div>
            <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
              <Card>
                <CardHeader
                  title="Échéances à traiter"
                  description={`${d.alerts.danger} dépassée(s) · ${d.alerts.warning} sous 7 jours · ${d.alerts.info} sous 30 jours`}
                  actions={
                    <Link href="/alertes" className="text-sm font-semibold text-secondary hover:underline">
                      Tout voir
                    </Link>
                  }
                />
                {d.alerts.top.length === 0 ? (
                  <CardBody className="text-sm text-muted-foreground">Aucune échéance dans les 30 prochains jours.</CardBody>
                ) : (
                  <ul className="divide-y divide-border">
                    {d.alerts.top.map((a, i) => (
                      <li key={i} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                        <Link href={`/salaries/${a.employee.id}`} className="min-w-0">
                          <span className="font-semibold">{a.employee.name}</span>
                          <span className="ms-2 text-muted-foreground">{a.label}</span>
                        </Link>
                        <LevelBadge level={a.level}>{daysLabel(a.days)}</LevelBadge>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <div className="space-y-5">
                <Card>
                  <CardHeader title="Actifs par site" />
                  <ul className="divide-y divide-border">
                    {d.bySite.map((s) => (
                      <li key={s.id} className="flex justify-between px-5 py-2.5 text-sm">
                        <span>{s.name}</span>
                        <span className="font-semibold num">{s.active}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
                <Card>
                  <CardHeader title="Actifs par contrat" />
                  <ul className="divide-y divide-border">
                    {Object.entries(d.byContract).map(([k, n]) => (
                      <li key={k} className="flex justify-between px-5 py-2.5 text-sm">
                        <span>{CONTRACT_LABELS[k as ContractType] ?? 'Sans contrat'}</span>
                        <span className="font-semibold num">{n}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              </div>
            </div>
          </div>
        )}
      </QueryState>
    </>
  );
}
