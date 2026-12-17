'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { WorkerStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError } from '@/lib/api';
import { todayIso } from '@/lib/format';
import type { WorkerRow } from '@/lib/types';
import { useAuth } from '@/providers/auth';

export default function WorkersPage() {
  const { can } = useAuth();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ACTIVE');
  const [team, setTeam] = useState('');
  const [creating, setCreating] = useState(false);
  const params = new URLSearchParams({ status, ...(search ? { q: search } : {}), ...(team ? { team } : {}) });
  const q = useQuery({ queryKey: ['workers', status, search, team], queryFn: () => api<{ items: WorkerRow[]; teams: string[] }>(`/workers?${params}`) });
  return (
    <>
      <PageHeader
        title="Salariés"
        description="Copie en lecture des salariés d’EasyRH (identité de travail, équipe, qualifications). Les fiches se modifient dans EasyRH ; une saisie locale n’est prévue que si EasyAgri fonctionne seul."
        actions={
          can('workers.write') && (
            <Button variant="outline" onClick={() => setCreating(true)}>
              <Plus /> Saisie locale
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Rechercher" placeholder="Nom ou matricule" value={search} onChange={(e) => setSearch(e.target.value)} className="w-64 ps-9" />
        </div>
        <Select aria-label="Statut" value={status} onChange={(e) => setStatus(e.target.value)} className="w-40">
          <option value="ACTIVE">Actifs</option>
          <option value="SUSPENDED">Suspendus</option>
          <option value="LEFT">Sortis</option>
          <option value="ALL">Tous</option>
        </Select>
        <Select aria-label="Équipe" value={team} onChange={(e) => setTeam(e.target.value)} className="w-40">
          <option value="">Toutes les équipes</option>
          {q.data?.teams.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>
      </div>
      <Card>
        <QueryState query={q} isEmpty={(d) => d.items.length === 0} empty={<EmptyState title="Aucun salarié" description="Ils arrivent d’EasyRH dès que le hub est relié." />}>
          {(d) => (
            <Table>
              <THead>
                <tr>
                  <Th>Salarié</Th>
                  <Th>Équipe</Th>
                  <Th>Contrat</Th>
                  <Th>Qualifications</Th>
                  <Th>Statut</Th>
                </tr>
              </THead>
              <TBody>
                {d.items.map((w) => (
                  <Tr key={w.id}>
                    <Td>
                      <Link href={`/salaries/${w.id}`} className="font-medium text-secondary hover:underline">
                        {w.displayName}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        {w.matricule} · {w.siteCodes.join(', ')}
                        {w.source === 'MANUEL' && ' · saisie locale'}
                      </p>
                    </Td>
                    <Td>{w.teamCode ?? '—'}</Td>
                    <Td className="text-sm">{w.contractType}</Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        {w.qualifications.length === 0 && <span className="text-xs text-muted-foreground">—</span>}
                        {w.qualifications.map((qu) => (
                          <Badge key={qu.code} tone={qu.valid ? 'info' : 'neutral'} className={qu.valid ? '' : 'line-through'}>
                            {qu.code}
                          </Badge>
                        ))}
                      </div>
                    </Td>
                    <Td>
                      <WorkerStatusBadge status={w.status} />
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </QueryState>
      </Card>
      {creating && <ManualDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function ManualDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ matricule: '', displayName: '', contractType: 'SAISONNIER', sites: 'FERME', teamCode: '', hiredOn: todayIso() });
  const m = useMutation({
    mutationFn: () =>
      api('/workers', {
        method: 'POST',
        body: { matricule: f.matricule, displayName: f.displayName, contractType: f.contractType, siteCodes: f.sites.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean), teamCode: f.teamCode, hiredOn: f.hiredOn },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['workers'] });
      toast.success('Salarié ajouté');
      onClose();
    },
  });
  const fe = m.error instanceof ApiError ? m.error.fields : {};
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Saisie locale d’un salarié"
      description="À n’utiliser que si EasyRH n’est pas relié : une fiche venue d’EasyRH remplacera toujours la saisie locale de même identifiant."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button loading={m.isPending} onClick={() => m.mutate()}>
            Ajouter
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <FormError error={m.error} />
        </div>
        <Field label="Matricule" htmlFor="m" error={fe.matricule} required>
          <Input id="m" value={f.matricule} onChange={set('matricule')} />
        </Field>
        <Field label="Nom affiché" htmlFor="n" error={fe.displayName} required>
          <Input id="n" value={f.displayName} onChange={set('displayName')} />
        </Field>
        <Field label="Contrat" htmlFor="c" error={fe.contractType}>
          <Select id="c" value={f.contractType} onChange={set('contractType')}>
            {['CDI', 'CDD', 'SAISONNIER', 'OCCASIONNEL', 'STAGE'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field label="Entrée" htmlFor="h" error={fe.hiredOn} required>
          <Input id="h" type="date" value={f.hiredOn} onChange={set('hiredOn')} />
        </Field>
        <Field label="Sites" htmlFor="s" error={fe.siteCodes} hint="Séparés par des virgules">
          <Input id="s" value={f.sites} onChange={set('sites')} />
        </Field>
        <Field label="Équipe" htmlFor="t" error={fe.teamCode}>
          <Input id="t" value={f.teamCode} onChange={set('teamCode')} />
        </Field>
      </div>
    </Dialog>
  );
}
