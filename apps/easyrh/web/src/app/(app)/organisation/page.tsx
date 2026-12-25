'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select } from '@/components/ui/input';
import { FormError, QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError, patch, post } from '@/lib/api';
import type { Site, Team } from '@/lib/types';
import { useAuth } from '@/providers/auth';

function SiteDialog({ value, open, onClose }: { value: Site | null; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ code: '', name: '', isActive: true });
  useEffect(() => {
    if (open) setF(value ? { code: value.code, name: value.name, isActive: value.isActive } : { code: '', name: '', isActive: true });
  }, [open, value]);
  const m = useMutation({
    mutationFn: () => (value ? patch(`/sites/${value.id}`, f) : post('/sites', f)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['sites'] });
      toast.success('Site enregistré');
      onClose();
    },
  });
  const errors = m.error instanceof ApiError ? m.error.fields : {};
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={value ? 'Modifier le site' : 'Nouveau site'}
      footer={
        <Button type="submit" form="site" loading={m.isPending}>
          Enregistrer
        </Button>
      }
    >
      <form id="site" className="space-y-4" onSubmit={(e: FormEvent) => (e.preventDefault(), m.mutate())}>
        <FormError error={m.error} />
        <Field label="Code" htmlFor="s-code" required error={errors.code} hint="Commun à toute la suite, ex. FERME, STATION.">
          <Input id="s-code" value={f.code} disabled={!!value} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />
        </Field>
        <Field label="Nom" htmlFor="s-name" required error={errors.name}>
          <Input id="s-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Checkbox label="Actif" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />
      </form>
    </Dialog>
  );
}

function TeamDialog({ value, open, onClose, sites }: { value: Team | null; open: boolean; onClose: () => void; sites: Site[] }) {
  const qc = useQueryClient();
  const leaders = useQuery({ queryKey: ['leaders'], queryFn: () => api<{ id: string; fullName: string }[]>('/leaders'), enabled: open });
  const [f, setF] = useState({ code: '', name: '', siteId: '', leaderUserId: '', isActive: true });
  useEffect(() => {
    if (open)
      setF(
        value
          ? { code: value.code, name: value.name, siteId: value.site.id, leaderUserId: value.leader?.id ?? '', isActive: value.isActive }
          : { code: '', name: '', siteId: sites[0]?.id ?? '', leaderUserId: '', isActive: true },
      );
  }, [open, value, sites]);
  const m = useMutation({
    mutationFn: () => {
      const body = { ...f, leaderUserId: f.leaderUserId || null };
      return value ? patch(`/teams/${value.id}`, body) : post('/teams', body);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['teams'] });
      toast.success('Équipe enregistrée');
      onClose();
    },
  });
  const errors = m.error instanceof ApiError ? m.error.fields : {};
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={value ? 'Modifier l’équipe' : 'Nouvelle équipe'}
      footer={
        <Button type="submit" form="team" loading={m.isPending}>
          Enregistrer
        </Button>
      }
    >
      <form id="team" className="space-y-4" onSubmit={(e: FormEvent) => (e.preventDefault(), m.mutate())}>
        <FormError error={m.error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Code" htmlFor="t-code" required error={errors.code}>
            <Input id="t-code" value={f.code} disabled={!!value} placeholder="SERRE-1" onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />
          </Field>
          <Field label="Nom" htmlFor="t-name" required error={errors.name}>
            <Input id="t-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="Site" htmlFor="t-site" required>
            <Select id="t-site" value={f.siteId} onChange={(e) => setF({ ...f, siteId: e.target.value })}>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Chef d’équipe" htmlFor="t-lead" hint="Compte avec le rôle « Chef d’équipe ».">
            <Select id="t-lead" value={f.leaderUserId} onChange={(e) => setF({ ...f, leaderUserId: e.target.value })}>
              <option value="">Aucun</option>
              {leaders.data?.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.fullName}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Checkbox label="Active" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />
      </form>
    </Dialog>
  );
}

export default function OrganisationPage() {
  const { can } = useAuth();
  const write = can('org.write');
  const sites = useQuery({ queryKey: ['sites'], queryFn: () => api<Site[]>('/sites') });
  const teams = useQuery({ queryKey: ['teams'], queryFn: () => api<Team[]>('/teams') });
  const [site, setSite] = useState<{ open: boolean; value: Site | null }>({ open: false, value: null });
  const [team, setTeam] = useState<{ open: boolean; value: Team | null }>({ open: false, value: null });

  return (
    <>
      <PageHeader title="Sites et équipes" description="Les codes de site sont partagés avec EasyAgri et servent de centres de coût en paie." />
      <div className="space-y-5">
        <Card>
          <CardHeader
            title="Sites"
            actions={
              write && (
                <Button size="sm" onClick={() => setSite({ open: true, value: null })}>
                  <Plus /> Site
                </Button>
              )
            }
          />
          <QueryState query={sites}>
            {(d) => (
              <Table>
                <THead>
                  <tr>
                    <Th>Code</Th>
                    <Th>Nom</Th>
                    <Th>Salariés</Th>
                    <Th>Équipes</Th>
                    <Th />
                  </tr>
                </THead>
                <TBody>
                  {d.map((s) => (
                    <Tr key={s.id}>
                      <Td className="font-mono text-xs">{s.code}</Td>
                      <Td>
                        {s.name} {!s.isActive && <Badge>inactif</Badge>}
                      </Td>
                      <Td className="num">{s._count.employees}</Td>
                      <Td className="num">{s._count.teams}</Td>
                      <Td className="text-end">
                        {write && (
                          <Button size="icon" variant="ghost" aria-label="Modifier" onClick={() => setSite({ open: true, value: s })}>
                            <Pencil />
                          </Button>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
          </QueryState>
        </Card>
        <Card>
          <CardHeader
            title="Équipes"
            description="Un chef d’équipe ne voit que les salariés de ses équipes."
            actions={
              write && (
                <Button size="sm" onClick={() => setTeam({ open: true, value: null })} disabled={!sites.data?.length}>
                  <Plus /> Équipe
                </Button>
              )
            }
          />
          <QueryState query={teams}>
            {(d) => (
              <Table>
                <THead>
                  <tr>
                    <Th>Code</Th>
                    <Th>Nom</Th>
                    <Th>Site</Th>
                    <Th>Chef</Th>
                    <Th>Effectif</Th>
                    <Th />
                  </tr>
                </THead>
                <TBody>
                  {d.map((t) => (
                    <Tr key={t.id}>
                      <Td className="font-mono text-xs">{t.code}</Td>
                      <Td>
                        {t.name} {!t.isActive && <Badge>inactive</Badge>}
                      </Td>
                      <Td>{t.site.code}</Td>
                      <Td>{t.leader?.fullName ?? '—'}</Td>
                      <Td className="num">{t._count.employees}</Td>
                      <Td className="text-end">
                        {write && (
                          <Button size="icon" variant="ghost" aria-label="Modifier" onClick={() => setTeam({ open: true, value: t })}>
                            <Pencil />
                          </Button>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
          </QueryState>
        </Card>
      </div>
      <SiteDialog value={site.value} open={site.open} onClose={() => setSite({ open: false, value: null })} />
      <TeamDialog value={team.value} open={team.open} onClose={() => setTeam({ open: false, value: null })} sites={sites.data ?? []} />
    </>
  );
}
