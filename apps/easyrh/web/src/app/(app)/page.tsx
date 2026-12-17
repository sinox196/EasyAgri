'use client';

import { CONTRACT_LABELS, type ContractType } from '@easy/rh-shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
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

export default function DashboardPage() {
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Summary>('/dashboard') });
  return (
    <>
      <PageHeader title="Tableau de bord" description={q.data ? `Situation au ${fmtDate(q.data.today)}` : undefined} />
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
