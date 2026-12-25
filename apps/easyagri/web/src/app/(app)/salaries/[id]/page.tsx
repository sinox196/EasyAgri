'use client';

import { ACTIVITIES, type Activity } from '@easy/agri-shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader } from '@/components/ui/card';
import { EmptyState, QueryState } from '@/components/ui/states';
import { SheetStatusBadge, WorkerStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { fmtDate, kg, monthLabel } from '@/lib/format';
import type { WorkerDetail } from '@/lib/types';

export default function WorkerPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ['worker', id], queryFn: () => api<WorkerDetail>(`/workers/${id}`) });
  return (
    <>
      <Link href="/salaries" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Salariés
      </Link>
      <QueryState query={q}>
        {(d) => (
          <>
            <PageHeader
              title={d.worker.displayName}
              description={
                <span className="flex flex-wrap items-center gap-2">
                  {d.worker.matricule} · {d.worker.contractType} · équipe {d.worker.teamCode ?? '—'} · entré le {fmtDate(d.worker.hiredOn)}
                  <WorkerStatusBadge status={d.worker.status} />
                  {d.worker.phyto && <Badge tone="info">Applicateur phyto</Badge>}
                  {!d.worker.hasBadge && <Badge tone="warning">Sans badge</Badge>}
                </span>
              }
            />
            <div className="mb-5 grid grid-cols-3 gap-3">
              {[
                ['Jours validés', String(d.month.days)],
                ['Heures', `${Number(d.month.hours).toLocaleString('fr-FR')} h`],
                ['Kilos attribués', kg(d.month.netKg)],
              ].map(([l, v]) => (
                <Card key={l} className="p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {l} · {monthLabel(d.month.month)}
                  </p>
                  <p className="mt-1 text-2xl font-bold tabular-nums">{v}</p>
                </Card>
              ))}
            </div>
            <Card>
              <CardHeader title="Derniers segments de travail" description="Ce qui part vers la paie (EasyRH & Paie) à la validation de chaque fiche" />
              {d.segments.length ? (
                <Table>
                  <THead>
                    <tr>
                      <Th>Date</Th>
                      <Th>Fiche</Th>
                      <Th>Serre</Th>
                      <Th>Activité</Th>
                      <Th className="text-end">Heures</Th>
                      <Th className="text-end">Kg</Th>
                    </tr>
                  </THead>
                  <TBody>
                    {d.segments.map((s) => (
                      <Tr key={s.id}>
                        <Td>{fmtDate(s.workDate)}</Td>
                        <Td>
                          <Link href={`/pointage/${s.sheetId}`} className="text-secondary hover:underline">
                            {s.sheetLabel}
                          </Link>{' '}
                          <SheetStatusBadge status={s.sheetStatus} />
                        </Td>
                        <Td>{s.greenhouse ?? '—'}</Td>
                        <Td>{ACTIVITIES[s.activity as Activity]?.label ?? s.activity}</Td>
                        <Td className="text-end tabular-nums">{Number(s.hours).toLocaleString('fr-FR')}</Td>
                        <Td className="text-end tabular-nums">{Number(s.netKgAttributed) ? kg(s.netKgAttributed) : '—'}</Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
              ) : (
                <EmptyState title="Aucun pointage" />
              )}
            </Card>
          </>
        )}
      </QueryState>
    </>
  );
}
