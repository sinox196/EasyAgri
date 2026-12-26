'use client';

import { RENDEMENT_KIND_LABELS } from '@easy/rh-shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { PayrollLink } from '@/components/shell/monthly-links';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FormError, Loading, QueryState } from '@/components/ui/states';
import { PeriodStatusBadge, SheetStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, post } from '@/lib/api';
import { currentMonth, dt, fmtDateTime, monthLabel } from '@/lib/format';
import type { Activity, Sheet, SheetList } from '@/lib/paie-types';
import { useAuth } from '@/providers/auth';

function shift(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function RendementMonth() {
  const router = useRouter();
  const sp = useSearchParams();
  const month = /^\d{4}-\d{2}$/.test(sp.get('mois') ?? '') ? sp.get('mois')! : currentMonth();
  const { can } = useAuth();
  const activities = useQuery({ queryKey: ['rendement-activities'], queryFn: () => api<Activity[]>('/rendement/activities') });
  const list = useQuery({ queryKey: ['rendement-sheets', month], queryFn: () => api<SheetList>(`/rendement/sheets?month=${month}`) });
  const create = useMutation({
    mutationFn: (activityId: string) => post<Sheet>('/rendement/sheets', { month, activityId }),
    onSuccess: (s) => router.push(`/rendement/${s.id}`),
  });
  const locked = list.data?.periodStatus === 'PREPARED' || list.data?.periodStatus === 'APPROVED';
  const go = (m: string) => router.replace(`/rendement?mois=${m}`);

  return (
    <>
      <PageHeader
        title="Rendement et notes"
        description="Saisissez les cadences et les notes des employés, puis envoyez la fiche à la paie."
        actions={
          <div className="flex flex-wrap items-center gap-1">
            <PayrollLink month={month} />
            <Button variant="outline" size="sm" aria-label="Mois précédent" onClick={() => go(shift(month, -1))}>
              <ChevronLeft />
            </Button>
            <input
              type="month"
              aria-label="Mois"
              className="h-9 rounded-lg border border-border bg-surface px-2 text-sm"
              value={month}
              onChange={(e) => e.target.value && go(e.target.value)}
            />
            <Button variant="outline" size="sm" aria-label="Mois suivant" onClick={() => go(shift(month, 1))}>
              <ChevronRight />
            </Button>
          </div>
        }
      />
      <FormError error={create.error} />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3 text-sm">
          <span className="font-semibold capitalize">{monthLabel(month)}</span>
          {list.data?.periodStatus ? (
            <span className="flex items-center gap-1 text-muted-foreground">
              · Paie : <PeriodStatusBadge status={list.data.periodStatus} />
            </span>
          ) : (
            <span className="text-muted-foreground">· paie du mois pas encore ouverte</span>
          )}
          {locked && <Badge tone="warning">Paie préparée : les fiches ne peuvent plus changer</Badge>}
        </div>
        <QueryState query={activities}>
          {(acts) => (
            <QueryState query={list}>
              {(l) => (
                <Table>
                  <THead>
                    <tr>
                      <Th>Activité</Th>
                      <Th className="hidden md:table-cell">Calcul</Th>
                      <Th>État</Th>
                      <Th className="text-end">Ouvriers</Th>
                      <Th className="text-end">Total</Th>
                      <Th />
                    </tr>
                  </THead>
                  <TBody>
                    {acts
                      .filter((a) => a.isActive || l.sheets.some((s) => s.activity.id === a.id))
                      .map((a) => {
                        const s = l.sheets.find((x) => x.activity.id === a.id);
                        return (
                          <Tr key={a.id}>
                            <Td>
                              {s ? (
                                <Link className="font-semibold hover:underline" href={`/rendement/${s.id}`}>
                                  {a.label}
                                </Link>
                              ) : (
                                <span className="font-semibold">{a.label}</span>
                              )}
                              {s?.returnReason && s.status === 'DRAFT' && <p className="text-xs text-danger">Renvoyée par la paie : {s.returnReason}</p>}
                            </Td>
                            <Td className="hidden text-xs text-muted-foreground md:table-cell">{RENDEMENT_KIND_LABELS[a.kind]}</Td>
                            <Td>
                              {s ? (
                                <span className="flex flex-col items-start gap-0.5">
                                  <SheetStatusBadge status={s.status} />
                                  {s.submittedAt && <span className="text-xs text-muted-foreground">le {fmtDateTime(s.submittedAt)}</span>}
                                  {s.errors > 0 && <Badge tone="danger">{s.errors} erreur(s)</Badge>}
                                </span>
                              ) : (
                                <span className="text-sm text-muted-foreground">Pas de fiche</span>
                              )}
                            </Td>
                            <Td className="text-end tabular-nums">{s ? s.lines : '—'}</Td>
                            <Td className="text-end font-semibold tabular-nums">{s ? dt(s.total) : '—'}</Td>
                            <Td className="text-end">
                              {s ? (
                                <Button asChild size="sm" variant="outline">
                                  <Link href={`/rendement/${s.id}`}>Ouvrir</Link>
                                </Button>
                              ) : (
                                can('rendement.write') &&
                                a.isActive &&
                                !locked && (
                                  <Button size="sm" loading={create.isPending && create.variables === a.id} onClick={() => create.mutate(a.id)}>
                                    <Plus /> Créer la fiche
                                  </Button>
                                )
                              )}
                            </Td>
                          </Tr>
                        );
                      })}
                  </TBody>
                  <tfoot>
                    <tr className="border-t border-border font-semibold">
                      <td className="px-4 py-3" colSpan={4}>
                        Total envoyé à la paie
                      </td>
                      <td className="px-4 py-3 text-end tabular-nums">
                        {dt(l.sheets.filter((s) => s.status === 'SUBMITTED').reduce((t, s) => t + Number(s.total), 0))}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </Table>
              )}
            </QueryState>
          )}
        </QueryState>
      </Card>
    </>
  );
}

export default function RendementPage() {
  return (
    <Suspense fallback={<Loading />}>
      <RendementMonth />
    </Suspense>
  );
}
