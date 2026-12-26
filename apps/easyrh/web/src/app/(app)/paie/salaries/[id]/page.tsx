'use client';

import { CONTRACT_LABELS, type ContractType } from '@easy/rh-shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, FileText } from 'lucide-react';
import Link from 'next/link';
import { use } from 'react';
import { PageHeader } from '@/components/shell/app-shell';
import { ProfileForm } from '@/components/paie/profile-form';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, QueryState } from '@/components/ui/states';
import { EmployeeStatusBadge, PeriodStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { dt, fmtDate, fmtDateTime, monthLabel } from '@/lib/format';
import type { Employee } from '@/lib/paie-types';
import { useAuth } from '@/providers/auth';

export default function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['pay-employee', id], queryFn: () => api<Employee>(`/paie/employees/${id}`) });
  return (
    <>
      <Link href="/paie/salaries" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Salariés
      </Link>
      <QueryState query={q}>
        {(e) => (
          <>
            <PageHeader
              title={e.displayName}
              actions={<div className="flex gap-3 text-sm font-semibold text-secondary">
                {can('employees.read') && <Link href={`/salaries/${e.id}`}>Dossier RH</Link>}
                {can('pointage.read') && <Link href={`/pointage/${e.id}`}>Pointage</Link>}
              </div>}
              description={
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">{e.matricule}</span>
                  <EmployeeStatusBadge status={e.status} />
                  <Badge tone="info">{CONTRACT_LABELS[e.contractType as ContractType] ?? e.contractType}</Badge>
                  <span>
                    {e.payRegime === 'AGRICOLE' ? 'Régime agricole' : 'Régime non agricole'} · embauché le {fmtDate(e.hiredOn)}
                  </span>
                </span>
              }
            />
            <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
              <Card>
                <CardHeader
                  title="Fiche paie"
                  description={e.profile ? `Version ${e.profile.version} · modifiée le ${fmtDateTime(e.profile.updatedAt)}` : 'À compléter : sans fiche, le salarié n’entre pas dans la paie.'}
                />
                <CardBody>
                  {can('profiles.read') ? (
                    <ProfileForm key={e.profile?.version ?? 'new'} employee={e} readOnly={!can('profiles.write')} />
                  ) : (
                    <p className="text-sm text-muted-foreground">Votre rôle ne donne pas accès au détail des salaires.</p>
                  )}
                </CardBody>
              </Card>
              <div className="space-y-5">
                <Card>
                  <CardHeader title="Dossier RH" />
                  <CardBody className="space-y-2 text-sm">
                    <p>
                      <span className="text-muted-foreground">Affectation :</span> <span className="font-mono">{[e.teamCode, ...e.siteCodes].filter(Boolean).join(' · ') || '—'}</span>
                    </p>
                    {e.leftOn && (
                      <p>
                        <span className="text-muted-foreground">Sortie :</span> {fmtDate(e.leftOn)}
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      Nom, contrat et affectation se modifient dans le dossier RH (<Link className="underline" href={`/salaries/${e.id}`}>ouvrir le dossier</Link>).
                    </p>
                  </CardBody>
                </Card>
                {can('payslips.read') && (
                  <Card>
                    <CardHeader title="Bulletins" description="12 derniers mois" />
                    {e.payslips.length ? (
                      <Table>
                        <THead>
                          <tr>
                            <Th>Mois</Th>
                            <Th className="text-end">Net</Th>
                            <Th />
                          </tr>
                        </THead>
                        <TBody>
                          {e.payslips.map((s) => (
                            <Tr key={s.periodId}>
                              <Td>
                                <span className="capitalize">{monthLabel(s.month)}</span>
                                <div className="mt-0.5">
                                  <PeriodStatusBadge status={s.status} />
                                </div>
                              </Td>
                              <Td className="text-end tabular-nums">{dt(s.net)}</Td>
                              <Td className="text-end">
                                <Link href={`/paie/periodes/${s.periodId}/bulletin/${e.id}`} className="inline-flex rounded-md p-2 hover:bg-muted" aria-label="Bulletin">
                                  <FileText className="size-4" />
                                </Link>
                              </Td>
                            </Tr>
                          ))}
                        </TBody>
                      </Table>
                    ) : (
                      <EmptyState title="Aucun bulletin" />
                    )}
                  </Card>
                )}
              </div>
            </div>
          </>
        )}
      </QueryState>
    </>
  );
}
