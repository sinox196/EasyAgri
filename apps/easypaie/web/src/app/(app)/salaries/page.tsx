'use client';

import { CNSS_REGIMES, CONTRACT_LABELS, PAY_MODE_LABELS } from '@easy/paie-shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { EmptyState, QueryState } from '@/components/ui/states';
import { EmployeeStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { dt } from '@/lib/format';
import type { EmployeeRow } from '@/lib/types';
import { useAuth } from '@/providers/auth';

function rateLabel(e: EmployeeRow) {
  if (!e.rate) return null;
  return e.payMode === 'MENSUEL' ? `${dt(e.rate)} / mois` : e.payMode === 'JOURNALIER' ? `${dt(e.rate)} / jour` : `${dt(e.rate)} / h`;
}

function EmployeesList() {
  const { can } = useAuth();
  const router = useRouter();
  const sp = useSearchParams();
  const [q, setQ] = useState('');
  const status = sp.get('statut') ?? 'ACTIVE';
  const profile = sp.get('profil') ?? 'ALL';
  const params = new URLSearchParams({ status, profile });
  if (q.trim()) params.set('q', q.trim());
  const list = useQuery({ queryKey: ['employees', params.toString()], queryFn: () => api<EmployeeRow[]>(`/employees?${params}`), placeholderData: keepPreviousData });
  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    n.set(k, v);
    router.replace(`/salaries?${n}`);
  };

  return (
    <>
      <PageHeader
        title="Salariés"
        description="Les dossiers viennent d’EasyRH. EasyPaie ajoute la fiche paie : mode de paie, salaire, régime CNSS, situation familiale, RIB."
        actions={
          can('profiles.write') && (
            <Button asChild variant="outline">
              <Link href="/salaries/nouveau">
                <Plus /> Saisie manuelle
              </Link>
            </Button>
          )
        }
      />
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-border p-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="ps-9" placeholder="Nom ou matricule" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
          </div>
          <Select className="w-40" value={status} onChange={(e) => setParam('statut', e.target.value)} aria-label="Statut">
            <option value="ACTIVE">Actifs</option>
            <option value="SUSPENDED">Suspendus</option>
            <option value="LEFT">Sortis</option>
            <option value="ALL">Tous</option>
          </Select>
          <Select className="w-48" value={profile} onChange={(e) => setParam('profil', e.target.value)} aria-label="Fiche paie">
            <option value="ALL">Toutes les fiches</option>
            <option value="MISSING">Sans fiche paie</option>
          </Select>
        </div>
        <QueryState
          query={list}
          isEmpty={(d) => d.length === 0}
          empty={<EmptyState title="Aucun salarié" description="Les salariés arrivent d’EasyRH via EasyHub (Comptes et liaison → Synchroniser)." />}
        >
          {(d) => (
            <Table>
              <THead>
                <tr>
                  <Th>Salarié</Th>
                  <Th className="hidden md:table-cell">Affectation</Th>
                  <Th>Fiche paie</Th>
                  <Th className="hidden sm:table-cell">Statut</Th>
                </tr>
              </THead>
              <TBody>
                {d.map((e) => (
                  <Tr key={e.id} className="cursor-pointer" onClick={() => router.push(`/salaries/${e.id}`)}>
                    <Td>
                      <Link href={`/salaries/${e.id}`} className="font-semibold hover:underline">
                        {e.displayName}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        <span className="font-mono">{e.matricule}</span> · {CONTRACT_LABELS[e.contractType] ?? e.contractType} · {e.payRegime === 'AGRICOLE' ? 'agricole' : 'non agricole'}
                      </p>
                    </Td>
                    <Td className="hidden font-mono text-xs md:table-cell">{[e.teamCode, ...e.siteCodes].filter(Boolean).join(' · ') || '—'}</Td>
                    <Td>
                      {e.hasProfile && e.payMode && e.cnssRegime ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone="info">{PAY_MODE_LABELS[e.payMode]}</Badge>
                          <Badge>{CNSS_REGIMES.includes(e.cnssRegime) ? e.cnssRegime : ''}</Badge>
                          {rateLabel(e) && <span className="text-xs tabular-nums text-muted-foreground">{rateLabel(e)}</span>}
                        </div>
                      ) : (
                        <Badge tone="warning">à compléter</Badge>
                      )}
                    </Td>
                    <Td className="hidden sm:table-cell">
                      <EmployeeStatusBadge status={e.status} />
                      {e.source === 'MANUEL' && <span className="ms-1 text-xs text-muted-foreground">manuel</span>}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </QueryState>
      </Card>
    </>
  );
}

export default function EmployeesPage() {
  return (
    <Suspense>
      <EmployeesList />
    </Suspense>
  );
}
