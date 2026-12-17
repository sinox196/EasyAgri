'use client';

import { LOT_STATUS_LABELS } from '@easy/agri-shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Scale } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { LotStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError } from '@/lib/api';
import { fmtDate, kg, todayIso } from '@/lib/format';
import type { GreenhouseRow, LotRow } from '@/lib/types';
import { useAuth } from '@/providers/auth';

export default function HarvestPage() {
  return (
    <Suspense>
      <Harvest />
    </Suspense>
  );
}

function Harvest() {
  const sp = useSearchParams();
  const { can } = useAuth();
  const [status, setStatus] = useState(sp.get('status') ?? 'ALL');
  const [greenhouseId, setGh] = useState('');
  const [open, setOpen] = useState(false);
  const params = new URLSearchParams({ status });
  if (greenhouseId) params.set('greenhouseId', greenhouseId);
  const q = useQuery({
    queryKey: ['lots', params.toString()],
    queryFn: () => api<{ items: LotRow[]; totals: { lots: number; netKg: string; crates: number }; from: string; to: string }>(`/lots?${params}`),
    placeholderData: keepPreviousData,
  });
  const gh = useQuery({ queryKey: ['greenhouses'], queryFn: () => api<GreenhouseRow[]>('/greenhouses') });
  return (
    <>
      <PageHeader
        title="Récolte et qualité"
        description="Pesée à la réception station (brut, tare, net), lots bruts, décisions qualité. Chaque lot part vers EasyStock, bloqué tant qu’il n’est pas libéré."
        actions={
          can('harvest.write') && (
            <Button onClick={() => setOpen(true)}>
              <Scale /> Nouvelle pesée
            </Button>
          )
        }
      />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <Select className="w-48" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Statut">
            <option value="ALL">Tous les statuts</option>
            {Object.entries(LOT_STATUS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
          <Select className="w-44" value={greenhouseId} onChange={(e) => setGh(e.target.value)} aria-label="Serre">
            <option value="">Toutes les serres</option>
            {gh.data?.map((g) => (
              <option key={g.id} value={g.id}>
                {g.code}
              </option>
            ))}
          </Select>
          {q.data && (
            <p className="ms-auto text-sm text-muted-foreground">
              {fmtDate(q.data.from)} → {fmtDate(q.data.to)} · {q.data.totals.lots} lot(s) · <span className="font-semibold text-foreground">{kg(q.data.totals.netKg)}</span> ·{' '}
              {q.data.totals.crates} caisse(s)
            </p>
          )}
        </div>
        <QueryState query={q} isEmpty={(d) => d.items.length === 0} empty={<EmptyState title="Aucun lot sur la période" />}>
          {(d) => (
            <Table>
              <THead>
                <tr>
                  <Th>Lot</Th>
                  <Th>Date</Th>
                  <Th>Serre</Th>
                  <Th className="hidden md:table-cell">Article</Th>
                  <Th className="text-end">Caisses</Th>
                  <Th className="text-end">Net</Th>
                  <Th>Qualité</Th>
                </tr>
              </THead>
              <TBody>
                {d.items.map((l) => (
                  <Tr key={l.id}>
                    <Td>
                      <Link href={`/recolte/${l.id}`} className="font-mono text-xs font-semibold text-secondary hover:underline">
                        {l.code}
                      </Link>
                    </Td>
                    <Td className="whitespace-nowrap">{fmtDate(l.harvestedOn)}</Td>
                    <Td>{l.greenhouse}</Td>
                    <Td className="hidden md:table-cell">
                      {l.sku} <span className="text-xs text-muted-foreground">{l.variety}</span>
                    </Td>
                    <Td className="text-end tabular-nums">{l.crates}</Td>
                    <Td className="text-end font-medium tabular-nums">{kg(l.netKg)}</Td>
                    <Td>
                      <LotStatusBadge status={l.status} />
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </QueryState>
      </Card>
      <WeighDialog open={open} onClose={() => setOpen(false)} greenhouses={gh.data ?? []} />
    </>
  );
}

function WeighDialog({ open, onClose, greenhouses }: { open: boolean; onClose: () => void; greenhouses: GreenhouseRow[] }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ greenhouseId: '', harvestedOn: todayIso(), crates: '', grossKg: '', tareKg: '', scaleRef: '' });
  const g = greenhouses.find((x) => x.id === f.greenhouseId);
  const net = Number(f.grossKg.replace(',', '.')) - Number(f.tareKg.replace(',', '.'));
  const m = useMutation({
    mutationFn: () => api<LotRow>('/lots', { method: 'POST', body: { ...f, grossKg: f.grossKg.replace(',', '.'), tareKg: f.tareKg.replace(',', '.'), scaleRef: f.scaleRef || null } }),
    onSuccess: (l) => {
      qc.invalidateQueries({ queryKey: ['lots'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success(`Lot ${l.code} enregistré : ${kg(l.netKg)} (en attente qualité)`);
      setF({ ...f, crates: '', grossKg: '', tareKg: '', scaleRef: '' });
      onClose();
    },
  });
  const fe = m.error instanceof ApiError ? m.error.fields : {};
  const darMsg = m.error instanceof ApiError && m.error.code === 'HARVEST_BLOCKED_DAR' ? (m.error.details as { product: string; until: string }) : null;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Pesée à la réception"
      description="Le lot est créé provisoire ; la qualité le libère ou le bloque."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button loading={m.isPending} onClick={() => m.mutate()}>
            Enregistrer le lot
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <FormError error={m.error} />
          {darMsg && (
            <p className="mt-2 text-sm text-danger">
              Produit {darMsg.product} : récolte autorisée à partir du {fmtDate(darMsg.until)}.
            </p>
          )}
        </div>
        <Field label="Serre" htmlFor="g" error={fe.greenhouseId} required>
          <Select id="g" value={f.greenhouseId} onChange={(e) => setF({ ...f, greenhouseId: e.target.value })}>
            <option value="">—</option>
            {greenhouses.filter((x) => x.active).map((x) => (
              <option key={x.id} value={x.id}>
                {x.code} — {x.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date de récolte" htmlFor="d" error={fe.harvestedOn} required>
          <Input id="d" type="date" max={todayIso()} value={f.harvestedOn} onChange={(e) => setF({ ...f, harvestedOn: e.target.value })} />
        </Field>
        {g && (
          <p className="text-sm text-muted-foreground sm:col-span-2">
            {g.cycle ? (
              <>
                Cycle {g.cycle.code} · {g.cycle.variety} · article {g.cycle.sku}
              </>
            ) : (
              <span className="text-danger">Aucun cycle en cours dans cette serre.</span>
            )}
            {g.harvestBlockedUntil && <span className="ms-2 font-semibold text-danger">DAR en cours jusqu’au {fmtDate(g.harvestBlockedUntil)} ({g.harvestBlockedBy})</span>}
          </p>
        )}
        <Field label="Caisses" htmlFor="c" error={fe.crates} required>
          <Input id="c" inputMode="numeric" value={f.crates} onChange={(e) => setF({ ...f, crates: e.target.value })} />
        </Field>
        <Field label="Référence balance" htmlFor="s" hint="Ticket ou n° de pesée (facultatif)">
          <Input id="s" value={f.scaleRef} onChange={(e) => setF({ ...f, scaleRef: e.target.value })} />
        </Field>
        <Field label="Poids brut (kg)" htmlFor="b" error={fe.grossKg} required>
          <Input id="b" inputMode="decimal" value={f.grossKg} onChange={(e) => setF({ ...f, grossKg: e.target.value })} />
        </Field>
        <Field label="Tare (kg)" htmlFor="t" error={fe.tareKg} hint="Caisses et palette" required>
          <Input id="t" inputMode="decimal" value={f.tareKg} onChange={(e) => setF({ ...f, tareKg: e.target.value })} />
        </Field>
        <p className="rounded-lg bg-muted px-3 py-2 text-sm sm:col-span-2">
          Poids net : <span className="font-bold tabular-nums">{Number.isFinite(net) && net > 0 ? kg(net) : '—'}</span>
        </p>
      </div>
    </Dialog>
  );
}
