'use client';

import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, QueryState } from '@/components/ui/states';
import { ComptaBadge, PeriodStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { dt, monthLabel, n2 } from '@/lib/format';
import type { Dashboard } from '@/lib/paie-types';

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
}

export default function DashboardPage() {
  const q = useQuery({ queryKey: ['pay-dashboard'], queryFn: () => api<Dashboard>('/paie/dashboard') });
  return (
    <>
      <PageHeader title="Tableau de bord" description="Masse salariale et coût du travail selon le barème tunisien en vigueur." />
      <QueryState query={q}>
        {(d) => (
          <div className="space-y-5">
            {(!d.hasBareme || d.employees.missingProfile > 0) && (
              <Card className="border-amber-300 bg-amber-50 p-4 text-sm dark:bg-amber-950/30">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
                  <div className="space-y-1">
                    {!d.hasBareme && <p>Aucun barème légal enregistré : créez-le dans « Barème légal » avant la première paie.</p>}
                    {d.employees.missingProfile > 0 && (
                      <p>
                        {d.employees.missingProfile} salarié(s) sans fiche paie : ils ne seront pas payés.{' '}
                        <Link className="font-semibold underline" href="/paie/salaries?profil=MISSING">
                          Compléter
                        </Link>
                      </p>
                    )}
                  </div>
                </div>
              </Card>
            )}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi label="Salariés actifs" value={String(d.employees.active)} hint={`${d.employees.missingProfile} sans fiche paie`} />
              <Kpi label="Net à payer" value={d.last ? dt(d.last.net) : '—'} hint={d.last ? monthLabel(d.last.month) : 'aucune paie calculée'} />
              <Kpi label="Brut" value={d.last ? dt(d.last.gross) : '—'} hint={d.last ? `${d.last.headcount} bulletins` : undefined} />
              <Kpi label="Coût employeur" value={d.last ? dt(d.last.employerCost) : '—'} hint="brut + CNSS patronale, AT, TFP, FOPROLOS" />
            </div>

            <Card>
              <CardHeader
                title="Période en cours"
                actions={
                  d.current && (
                    <Button asChild variant="outline" size="sm">
                      <Link href={`/paie/periodes/${d.current.id}`}>
                        Ouvrir <ArrowRight />
                      </Link>
                    </Button>
                  )
                }
              />
              <CardBody>
                {d.current ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-lg font-semibold capitalize">{monthLabel(d.current.month)}</span>
                    <PeriodStatusBadge status={d.current.status} />
                    {d.last && d.last.id === d.current.id && <ComptaBadge status={d.last.comptaStatus} />}
                  </div>
                ) : (
                  <EmptyState
                    title="Aucune paie ouverte"
                    description="Ouvrez la paie du mois : les salariés et le pointage EasyAgri sont repris automatiquement."
                    action={
                      <Button asChild>
                        <Link href="/paie/periodes">Paies du mois</Link>
                      </Button>
                    }
                  />
                )}
              </CardBody>
            </Card>

            <div className="grid gap-5 lg:grid-cols-2">
              <Card>
                <CardHeader title="Coût par équipe" description={d.last ? `Paie de ${monthLabel(d.last.month)}` : undefined} />
                {d.bySite.length ? (
                  <Table>
                    <THead>
                      <tr>
                        <Th>Équipe / site</Th>
                        <Th className="text-end">Salariés</Th>
                        <Th className="text-end">Coût</Th>
                        <Th className="text-end">Coût / heure</Th>
                      </tr>
                    </THead>
                    <TBody>
                      {d.bySite.map((s) => (
                        <Tr key={s.code}>
                          <Td className="font-mono text-xs">{s.code}</Td>
                          <Td className="text-end tabular-nums">{s.headcount}</Td>
                          <Td className="text-end tabular-nums">{dt(s.employerCost)}</Td>
                          <Td className="text-end tabular-nums">
                            {s.hourlyCost ? dt(s.hourlyCost) : '—'}
                            <span className="block text-xs text-muted-foreground">{n2(s.hours)} h</span>
                          </Td>
                        </Tr>
                      ))}
                    </TBody>
                  </Table>
                ) : (
                  <EmptyState title="Pas encore de paie calculée" />
                )}
              </Card>
              <Card>
                <CardHeader title="Évolution" description="12 derniers mois calculés" />
                {d.trend.length ? (
                  <Table>
                    <THead>
                      <tr>
                        <Th>Mois</Th>
                        <Th className="text-end">Effectif</Th>
                        <Th className="text-end">Net</Th>
                        <Th className="text-end">Coût employeur</Th>
                      </tr>
                    </THead>
                    <TBody>
                      {[...d.trend].reverse().map((t) => (
                        <Tr key={t.month}>
                          <Td className="capitalize">{monthLabel(t.month)}</Td>
                          <Td className="text-end tabular-nums">{t.headcount}</Td>
                          <Td className="text-end tabular-nums">{dt(t.net)}</Td>
                          <Td className="text-end tabular-nums">{dt(t.employerCost)}</Td>
                        </Tr>
                      ))}
                    </TBody>
                  </Table>
                ) : (
                  <EmptyState title="Aucun historique" />
                )}
              </Card>
            </div>
          </div>
        )}
      </QueryState>
    </>
  );
}
