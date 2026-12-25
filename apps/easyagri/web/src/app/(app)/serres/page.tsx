'use client';

import { DEFAULT_SKUS } from '@easy/agri-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Sprout } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError } from '@/lib/api';
import { fmtDate, kg, todayIso } from '@/lib/format';
import type { CycleRow, GreenhouseRow } from '@/lib/types';
import { useAuth } from '@/providers/auth';

export default function GreenhousesPage() {
  const { can } = useAuth();
  const gh = useQuery({ queryKey: ['greenhouses'], queryFn: () => api<GreenhouseRow[]>('/greenhouses') });
  const cycles = useQuery({ queryKey: ['cycles'], queryFn: () => api<CycleRow[]>('/cycles') });
  const [newGh, setNewGh] = useState(false);
  const [cycleFor, setCycleFor] = useState<GreenhouseRow | null>(null);
  const [closeCycle, setClose] = useState<CycleRow | null>(null);
  return (
    <>
      <PageHeader
        title="Serres et cycles"
        description="Une serre porte un cycle de culture à la fois (variété, campagne). Le cycle reçoit les heures du pointage, les kilos pesés, le coût de paie (EasyRH & Paie) et les intrants (EasyStock)."
        actions={
          can('farm.write') && (
            <Button onClick={() => setNewGh(true)}>
              <Plus /> Nouvelle serre
            </Button>
          )
        }
      />
      <div className="space-y-5">
        <Card>
          <QueryState query={gh} isEmpty={(d) => d.length === 0} empty={<EmptyState title="Aucune serre" description="Créez les serres de l’exploitation." />}>
            {(rows) => (
              <Table>
                <THead>
                  <tr>
                    <Th>Serre</Th>
                    <Th className="text-end">Surface</Th>
                    <Th>Cycle en cours</Th>
                    <Th>Récolte aujourd’hui</Th>
                    <Th />
                  </tr>
                </THead>
                <TBody>
                  {rows.map((g) => (
                    <Tr key={g.id} className={g.active ? '' : 'opacity-60'}>
                      <Td>
                        <p className="font-semibold">{g.code}</p>
                        <p className="text-xs text-muted-foreground">
                          {g.name} · site {g.siteCode}
                        </p>
                      </Td>
                      <Td className="text-end tabular-nums">{g.areaM2.toLocaleString('fr-FR')} m²</Td>
                      <Td>
                        {g.cycle ? (
                          <Link href={`/cycles/${g.cycle.id}`} className="text-secondary hover:underline">
                            {g.cycle.variety} · {g.cycle.campaign}
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </Td>
                      <Td>
                        {g.harvestBlockedUntil ? (
                          <Badge tone="danger">DAR jusqu’au {fmtDate(g.harvestBlockedUntil)}</Badge>
                        ) : g.cycle ? (
                          <Badge tone="success">Autorisée</Badge>
                        ) : (
                          <Badge>Sans cycle</Badge>
                        )}
                        {g.reentryBlockedBy && (
                          <Badge tone="warning" className="ms-1">
                            Rentrée interdite
                          </Badge>
                        )}
                      </Td>
                      <Td className="text-end">
                        {can('farm.write') && !g.cycle && g.active && (
                          <Button size="sm" variant="outline" onClick={() => setCycleFor(g)}>
                            <Sprout /> Démarrer un cycle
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
          <CardHeader title="Cycles" description="En cours puis clôturés" />
          <QueryState query={cycles} isEmpty={(d) => d.length === 0} empty={<EmptyState title="Aucun cycle" />}>
            {(rows) => (
              <Table>
                <THead>
                  <tr>
                    <Th>Cycle</Th>
                    <Th>Variété · article</Th>
                    <Th>Plantation</Th>
                    <Th className="text-end">Récolté</Th>
                    <Th>Statut</Th>
                    <Th />
                  </tr>
                </THead>
                <TBody>
                  {rows.map((c) => (
                    <Tr key={c.id}>
                      <Td>
                        <Link href={`/cycles/${c.id}`} className="font-medium text-secondary hover:underline">
                          {c.code}
                        </Link>
                      </Td>
                      <Td>
                        {c.variety} <span className="text-xs text-muted-foreground">{c.sku}</span>
                      </Td>
                      <Td>{fmtDate(c.plantedOn)}</Td>
                      <Td className="text-end tabular-nums">
                        {kg(c.harvestedKg)}
                        {c.targetKg && <span className="block text-xs text-muted-foreground">objectif {kg(c.targetKg)}</span>}
                      </Td>
                      <Td>{c.status === 'ACTIVE' ? <Badge tone="success">En cours</Badge> : <Badge>Clôturé le {fmtDate(c.closedOn)}</Badge>}</Td>
                      <Td className="text-end">
                        {can('farm.write') && c.status === 'ACTIVE' && (
                          <Button size="sm" variant="ghost" onClick={() => setClose(c)}>
                            Clôturer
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
      <GreenhouseDialog open={newGh} onClose={() => setNewGh(false)} />
      {cycleFor && <CycleDialog greenhouse={cycleFor} onClose={() => setCycleFor(null)} />}
      {closeCycle && <CloseDialog cycle={closeCycle} onClose={() => setClose(null)} />}
    </>
  );
}

function GreenhouseDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ code: '', name: '', siteCode: 'FERME', areaM2: '' });
  const m = useMutation({
    mutationFn: () => api('/greenhouses', { method: 'POST', body: { ...f, code: f.code.toUpperCase() } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['greenhouses'] });
      toast.success('Serre créée');
      setF({ code: '', name: '', siteCode: 'FERME', areaM2: '' });
      onClose();
    },
  });
  const fe = m.error instanceof ApiError ? m.error.fields : {};
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Nouvelle serre"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button loading={m.isPending} onClick={() => m.mutate()}>
            Créer
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <FormError error={m.error} />
        </div>
        <Field label="Code" htmlFor="c" error={fe.code} hint="Ex. S01" required>
          <Input id="c" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
        </Field>
        <Field label="Nom" htmlFor="n" error={fe.name} required>
          <Input id="n" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="Site" htmlFor="s" error={fe.siteCode} hint="Code commun à la suite (FERME, STATION…)">
          <Input id="s" value={f.siteCode} onChange={(e) => setF({ ...f, siteCode: e.target.value.toUpperCase() })} />
        </Field>
        <Field label="Surface (m²)" htmlFor="a" error={fe.areaM2} required>
          <Input id="a" inputMode="numeric" value={f.areaM2} onChange={(e) => setF({ ...f, areaM2: e.target.value })} />
        </Field>
      </div>
    </Dialog>
  );
}

function CycleDialog({ greenhouse, onClose }: { greenhouse: GreenhouseRow; onClose: () => void }) {
  const qc = useQueryClient();
  const y = Number(todayIso().slice(0, 4));
  const [f, setF] = useState({ variety: '', sku: 'TC-VRAC', campaign: `${y}-${y + 1}`, plantedOn: todayIso(), plannedEndOn: '', targetKg: '' });
  const m = useMutation({
    mutationFn: () => api('/cycles', { method: 'POST', body: { ...f, greenhouseId: greenhouse.id, plannedEndOn: f.plannedEndOn || null, targetKg: f.targetKg || null } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['greenhouses'] });
      qc.invalidateQueries({ queryKey: ['cycles'] });
      toast.success('Cycle démarré');
      onClose();
    },
  });
  const fe = m.error instanceof ApiError ? m.error.fields : {};
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Démarrer un cycle — serre ${greenhouse.code}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button loading={m.isPending} onClick={() => m.mutate()}>
            Démarrer
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <FormError error={m.error} />
        </div>
        <Field label="Variété" htmlFor="v" error={fe.variety} required>
          <Input id="v" value={f.variety} placeholder="Ex. Cerise rouge" onChange={(e) => setF({ ...f, variety: e.target.value })} />
        </Field>
        <Field label="Article récolté" htmlFor="k" error={fe.sku} required>
          <Select id="k" value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })}>
            {DEFAULT_SKUS.map((s) => (
              <option key={s.sku} value={s.sku}>
                {s.sku} — {s.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Campagne" htmlFor="ca" error={fe.campaign} required>
          <Input id="ca" value={f.campaign} onChange={(e) => setF({ ...f, campaign: e.target.value })} />
        </Field>
        <Field label="Plantation" htmlFor="p" error={fe.plantedOn} required>
          <Input id="p" type="date" value={f.plantedOn} onChange={(e) => setF({ ...f, plantedOn: e.target.value })} />
        </Field>
        <Field label="Fin prévue" htmlFor="e" error={fe.plannedEndOn}>
          <Input id="e" type="date" value={f.plannedEndOn} onChange={(e) => setF({ ...f, plannedEndOn: e.target.value })} />
        </Field>
        <Field label="Objectif (kg)" htmlFor="t" error={fe.targetKg}>
          <Input id="t" inputMode="decimal" value={f.targetKg} onChange={(e) => setF({ ...f, targetKg: e.target.value })} />
        </Field>
      </div>
    </Dialog>
  );
}

function CloseDialog({ cycle, onClose }: { cycle: CycleRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [closedOn, setD] = useState(todayIso());
  const m = useMutation({
    mutationFn: () => api(`/cycles/${cycle.id}/close`, { method: 'POST', body: { closedOn } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['greenhouses'] });
      qc.invalidateQueries({ queryKey: ['cycles'] });
      toast.success('Cycle clôturé');
      onClose();
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Clôturer ${cycle.code}`}
      description="Après clôture, plus aucune pesée ni heure ne peut être rattachée à ce cycle."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="danger" loading={m.isPending} onClick={() => m.mutate()}>
            Clôturer
          </Button>
        </>
      }
    >
      <FormError error={m.error} />
      <Field label="Date de fin" htmlFor="d" required>
        <Input id="d" type="date" value={closedOn} onChange={(e) => setD(e.target.value)} />
      </Field>
    </Dialog>
  );
}
