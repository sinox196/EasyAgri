'use client';

import { EMPLOYEE_STATUSES, STATUS_LABELS } from '@easy/rh-shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { EmptyState, QueryState } from '@/components/ui/states';
import { ContractBadge, StatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { fmtDate, todayIso } from '@/lib/format';
import type { EmployeeRow, Page, Team } from '@/lib/types';
import { useAuth } from '@/providers/auth';

export default function EmployeesPage() {
  const { can } = useAuth();
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState<string>('ACTIVE');
  const [teamId, setTeamId] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(search.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  const params = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (debounced) params.set('search', debounced);
  if (status) params.set('status', status);
  if (teamId) params.set('teamId', teamId);
  const q = useQuery({ queryKey: ['employees', params.toString()], queryFn: () => api<Page<EmployeeRow>>(`/employees?${params}`), placeholderData: keepPreviousData });
  const teams = useQuery({ queryKey: ['teams'], queryFn: () => api<Team[]>('/teams'), enabled: can('org.read') });
  const today = todayIso();
  const soon = new Date(Date.parse(today) + 30 * 86_400_000).toISOString().slice(0, 10);
  const expiryClass = (d: string | null) =>
    !d ? 'text-muted-foreground' : d < today ? 'font-semibold text-danger' : d <= soon ? 'font-semibold text-amber-700 dark:text-warning' : 'text-muted-foreground';

  return (
    <>
      <PageHeader
        title="Salariés"
        description={q.data ? `${q.data.total} dossier(s)` : undefined}
        actions={
          can('employees.write') && (
            <Button asChild>
              <Link href="/salaries/nouveau">
                <Plus /> Nouveau salarié
              </Link>
            </Button>
          )
        }
      />
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-border p-3">
          <div className="relative min-w-56 flex-1">
            <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="ps-9" placeholder="Nom, prénom ou matricule" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher" />
          </div>
          <Select className="w-40" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} aria-label="Statut">
            <option value="">Tous statuts</option>
            {EMPLOYEE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </Select>
          {teams.data && teams.data.length > 0 && (
            <Select className="w-44" value={teamId} onChange={(e) => (setTeamId(e.target.value), setPage(1))} aria-label="Équipe">
              <option value="">Toutes équipes</option>
              {teams.data.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          )}
        </div>
        <QueryState
          query={q}
          isEmpty={(d) => d.items.length === 0}
          empty={<EmptyState title="Aucun salarié" description={debounced ? 'Aucun résultat pour cette recherche.' : 'Créez le premier dossier.'} />}
        >
          {(d) => (
            <>
              <Table>
                <THead>
                  <tr>
                    <Th>Matricule</Th>
                    <Th>Nom</Th>
                    <Th className="hidden md:table-cell">Équipe / sites</Th>
                    <Th className="hidden sm:table-cell">Contrat</Th>
                    <Th className="hidden lg:table-cell">Habilitation</Th>
                    <Th>Statut</Th>
                    {(can('profiles.read') || can('pointage.read')) && <Th>Accès rapide</Th>}
                  </tr>
                </THead>
                <TBody>
                  {d.items.map((e) => (
                    <Tr key={e.id} className="cursor-pointer" onClick={() => router.push(`/salaries/${e.id}`)}>
                      <Td className="font-mono text-xs">{e.matricule}</Td>
                      <Td>
                        <Link href={`/salaries/${e.id}`} className="font-semibold hover:underline" onClick={(ev) => ev.stopPropagation()}>
                          {e.lastName} {e.firstName}
                        </Link>
                      </Td>
                      <Td className="hidden text-muted-foreground md:table-cell">
                        {e.team?.name ?? '—'} · {e.sites.map((s) => s.code).join(', ')}
                      </Td>
                      <Td className="hidden sm:table-cell">
                        {e.contract ? (
                          <div className="flex items-center gap-2">
                            <ContractBadge type={e.contract.type} />
                            <span className="text-xs text-muted-foreground">{e.contract.endOn ? `→ ${fmtDate(e.contract.endOn)}` : ''}</span>
                          </div>
                        ) : (
                          '—'
                        )}
                      </Td>
                      <Td className={`hidden text-xs lg:table-cell ${expiryClass(e.nextQualificationExpiry)}`}>
                        {e.nextQualificationExpiry ? `échéance ${fmtDate(e.nextQualificationExpiry)}` : '—'}
                      </Td>
                      <Td>
                        <StatusBadge status={e.status} />
                      </Td>
                      {(can('profiles.read') || can('pointage.read')) && (
                        <Td onClick={(ev) => ev.stopPropagation()}>
                          <div className="flex gap-3 text-sm font-medium text-secondary">
                            {can('pointage.read') && <Link className="hover:underline" href={`/pointage/${e.id}`}>Pointage</Link>}
                            {can('profiles.read') && <Link className="hover:underline" href={`/paie/salaries/${e.id}`}>Paie</Link>}
                          </div>
                        </Td>
                      )}
                    </Tr>
                  ))}
                </TBody>
              </Table>
              {d.total > d.pageSize && (
                <div className="flex items-center justify-end gap-2 border-t border-border p-3 text-sm">
                  <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    Précédent
                  </Button>
                  <span>
                    Page {d.page} / {Math.ceil(d.total / d.pageSize)}
                  </span>
                  <Button variant="outline" size="sm" disabled={page * d.pageSize >= d.total} onClick={() => setPage((p) => p + 1)}>
                    Suivant
                  </Button>
                </div>
              )}
            </>
          )}
        </QueryState>
      </Card>
    </>
  );
}
