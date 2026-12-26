'use client';

import { REGIME_LABELS } from '@easy/rh-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Eye, IdCard, Pencil, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { ContractDialog, EditDialog, IdentityData, IdentityDialog, QualificationDialog, StatusDialog } from '@/components/employees/dialogs';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorState, Loading } from '@/components/ui/states';
import { ContractBadge, StatusBadge } from '@/components/ui/status';
import { Badge } from '@/components/ui/badge';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, del } from '@/lib/api';
import { fmtDate, fmtDateTime, todayIso } from '@/lib/format';
import type { Employee, Page, Qualification } from '@/lib/types';
import { useAuth } from '@/providers/auth';

type Tab = 'dossier' | 'contrats' | 'habilitations' | 'identite' | 'journal';

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm">{children}</dd>
    </div>
  );
}

export default function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['employee', id], queryFn: () => api<Employee>(`/employees/${id}`) });
  const [tab, setTab] = useState<Tab>('dossier');
  const [edit, setEdit] = useState(false);
  const [status, setStatus] = useState<'suspend' | 'reactivate' | 'leave' | null>(null);
  const [contract, setContract] = useState(false);
  const [qual, setQual] = useState<{ open: boolean; value: Qualification | null }>({ open: false, value: null });
  const [identity, setIdentity] = useState<IdentityData | null>(null);
  const [identityEdit, setIdentityEdit] = useState(false);
  const audit = useQuery({
    queryKey: ['audit', id],
    queryFn: () => api<Page<{ id: string; action: string; createdAt: string; userName: string | null; data: unknown }>>(`/audit?entityId=${id}&pageSize=100`),
    enabled: tab === 'journal' && can('audit.read'),
  });
  const showIdentity = useMutation({
    mutationFn: () => api<IdentityData>(`/employees/${id}/identity`),
    onSuccess: setIdentity,
  });
  const removeQual = useMutation({
    mutationFn: (qid: string) => del<Employee>(`/employees/${id}/qualifications/${qid}`),
    onSuccess: (e) => {
      qc.setQueryData(['employee', id], e);
      toast.success('Habilitation supprimée');
    },
  });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const e = q.data;
  const writable = can('employees.write') && e.status !== 'LEFT';
  const today = todayIso();

  const tabs: { id: Tab; label: string; show: boolean }[] = [
    { id: 'dossier', label: 'Dossier', show: true },
    { id: 'contrats', label: 'Contrats', show: e.contracts !== null },
    { id: 'habilitations', label: 'Habilitations', show: e.qualifications !== null },
    { id: 'identite', label: 'Données personnelles', show: can('identity.read') },
    { id: 'journal', label: 'Journal', show: can('audit.read') },
  ];

  return (
    <div className="space-y-5">
      <Link href="/salaries" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Salariés
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold">
              {e.lastName} {e.firstName}
            </h1>
            <StatusBadge status={e.status} />
          </div>
          <p className="mt-1 font-mono text-sm text-muted-foreground">{e.matricule}</p>
          {e.statusReason && e.status !== 'ACTIVE' && <p className="mt-1 text-sm text-muted-foreground">Motif : {e.statusReason}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {can('pointage.read') && <Button variant="outline" asChild><Link href={`/pointage/${id}`}>Pointage</Link></Button>}
          {can('profiles.read') && <Button variant="outline" asChild><Link href={`/paie/salaries/${id}`}>Fiche paie</Link></Button>}
          {can('badges.manage') && (
            <Button variant="outline" asChild>
              <Link href={`/salaries/${id}/badge`}>
                <IdCard /> Badge
              </Link>
            </Button>
          )}
          {writable && (
            <>
              <Button variant="outline" onClick={() => setEdit(true)}>
                <Pencil /> Modifier
              </Button>
              {e.status === 'ACTIVE' ? (
                <Button variant="outline" onClick={() => setStatus('suspend')}>
                  Suspendre
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setStatus('reactivate')}>
                  Réactiver
                </Button>
              )}
              <Button variant="danger" onClick={() => setStatus('leave')}>
                Sortie
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-border" role="tablist">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`min-h-11 whitespace-nowrap border-b-2 px-4 text-sm font-medium ${tab === t.id ? 'border-emerald-600 text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
            >
              {t.label}
            </button>
          ))}
      </div>

      {tab === 'dossier' && (
        <Card>
          <CardBody>
            <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <Info label="Embauche">{fmtDate(e.hiredOn)}</Info>
              <Info label="Sortie">{fmtDate(e.leftOn)}</Info>
              <Info label="Équipe">{e.team?.name ?? '—'}</Info>
              <Info label="Sites autorisés">{e.sites.map((s) => s.name).join(', ')}</Info>
              <Info label="Contrat en cours">
                {e.contracts?.find((c) => c.current) ? (
                  <span className="flex items-center gap-2">
                    <ContractBadge type={e.contracts.find((c) => c.current)!.type} /> {e.contracts.find((c) => c.current)!.position}
                  </span>
                ) : (
                  '—'
                )}
              </Info>
              <Info label="Badge émis le">{fmtDateTime(e.badgeIssuedAt)}</Info>
            </dl>
          </CardBody>
        </Card>
      )}

      {tab === 'contrats' && e.contracts && (
        <Card>
          <CardHeader
            title="Historique des contrats"
            actions={
              can('contracts.write') &&
              e.status !== 'LEFT' && (
                <Button size="sm" onClick={() => setContract(true)}>
                  <Plus /> Nouveau contrat
                </Button>
              )
            }
          />
          <Table>
            <THead>
              <tr>
                <Th>Type</Th>
                <Th>Poste</Th>
                <Th>Régime</Th>
                <Th>Période</Th>
                <Th className="hidden sm:table-cell">Heures</Th>
              </tr>
            </THead>
            <TBody>
              {e.contracts.map((c) => (
                <Tr key={c.id}>
                  <Td>
                    <div className="flex items-center gap-2">
                      <ContractBadge type={c.type} />
                      {c.current && <Badge tone="success">en cours</Badge>}
                    </div>
                  </Td>
                  <Td>{c.position}</Td>
                  <Td className="text-muted-foreground">{REGIME_LABELS[c.payRegime]}</Td>
                  <Td className="num">
                    {fmtDate(c.startOn)} → {c.endOn ? fmtDate(c.endOn) : 'indéterminée'}
                  </Td>
                  <Td className="hidden sm:table-cell">{c.weeklyHours ?? '—'}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
      )}

      {tab === 'habilitations' && e.qualifications && (
        <Card>
          <CardHeader
            title="Habilitations et aptitudes"
            description="Publiées vers EasyAgri pour bloquer une affectation non habilitée (ex. traitement phyto)."
            actions={
              can('qualifications.write') && (
                <Button size="sm" onClick={() => setQual({ open: true, value: null })}>
                  <Plus /> Ajouter
                </Button>
              )
            }
          />
          {e.qualifications.length === 0 ? (
            <EmptyState title="Aucune habilitation" />
          ) : (
            <Table>
              <THead>
                <tr>
                  <Th>Habilitation</Th>
                  <Th>Délivrée</Th>
                  <Th>Échéance</Th>
                  <Th />
                </tr>
              </THead>
              <TBody>
                {e.qualifications.map((x) => {
                  const days = x.validUntil ? Math.round((Date.parse(x.validUntil) - Date.parse(today)) / 86400_000) : null;
                  const tone = days === null ? 'neutral' : days < 0 ? 'danger' : days <= 7 ? 'warning' : days <= 30 ? 'info' : 'neutral';
                  return (
                    <Tr key={x.id}>
                      <Td>
                        <p className="font-semibold">{x.label}</p>
                        <p className="font-mono text-xs text-muted-foreground">{x.code}</p>
                      </Td>
                      <Td>{fmtDate(x.issuedOn)}</Td>
                      <Td>{x.validUntil ? <Badge tone={tone}>{fmtDate(x.validUntil)}</Badge> : 'sans échéance'}</Td>
                      <Td className="text-end">
                        {can('qualifications.write') && (
                          <div className="flex justify-end gap-1">
                            <Button size="icon" variant="ghost" aria-label="Modifier" onClick={() => setQual({ open: true, value: x })}>
                              <Pencil />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label="Supprimer"
                              onClick={() => confirm(`Supprimer « ${x.label} » ?`) && removeQual.mutate(x.id)}
                            >
                              <Trash2 />
                            </Button>
                          </div>
                        )}
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
          )}
        </Card>
      )}

      {tab === 'identite' && (
        <Card>
          <CardHeader
            title="Données personnelles"
            description="CIN, CNSS et coordonnées ne quittent jamais EasyRH & Paie. Chaque consultation est inscrite au journal."
            actions={
              identity &&
              can('identity.write') && (
                <Button size="sm" variant="outline" onClick={() => setIdentityEdit(true)}>
                  <Pencil /> Modifier
                </Button>
              )
            }
          />
          <CardBody>
            {!identity ? (
              <Button variant="outline" loading={showIdentity.isPending} onClick={() => showIdentity.mutate()}>
                <Eye /> Afficher les données
              </Button>
            ) : (
              <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                <Info label="CIN">{identity.cin ?? '—'}</Info>
                <Info label="N° CNSS">{identity.cnssNumber ?? '—'}</Info>
                <Info label="Naissance">{fmtDate(identity.birthDate)}</Info>
                <Info label="Téléphone">{identity.phone ?? '—'}</Info>
                <Info label="Adresse">{identity.address ?? '—'}</Info>
                <Info label="Contact d’urgence">{identity.emergencyContact ?? '—'}</Info>
              </dl>
            )}
          </CardBody>
          {identity && <IdentityDialog id={id} value={identity} open={identityEdit} onClose={() => setIdentityEdit(false)} onSaved={setIdentity} />}
        </Card>
      )}

      {tab === 'journal' && (
        <Card>
          <CardHeader title="Journal du dossier" description="Qui a fait quoi, et quand. Ce journal ne peut pas être modifié." />
          {audit.data && (
            <ul className="divide-y divide-border text-sm">
              {audit.data.items.map((a) => (
                <li key={a.id} className="flex flex-wrap justify-between gap-2 px-5 py-2.5">
                  <span>
                    <span className="font-mono text-xs">{a.action}</span>
                    <span className="ms-2 text-muted-foreground">{a.userName ?? 'système'}</span>
                  </span>
                  <span className="text-muted-foreground">{fmtDateTime(a.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <EditDialog e={e} open={edit} onClose={() => setEdit(false)} />
      <StatusDialog e={e} action={status} onClose={() => setStatus(null)} />
      <ContractDialog e={e} open={contract} onClose={() => setContract(false)} />
      <QualificationDialog e={e} value={qual.value} open={qual.open} onClose={() => setQual({ open: false, value: null })} />
    </div>
  );
}
