'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError } from '@/lib/api';
import { fmtDate, todayIso } from '@/lib/format';
import type { GreenhouseRow, TreatmentRow, WorkerRow } from '@/lib/types';
import { useAuth } from '@/providers/auth';

export default function TreatmentsPage() {
  const { can } = useAuth();
  const [gh, setGh] = useState('');
  const greenhouses = useQuery({ queryKey: ['greenhouses'], queryFn: () => api<GreenhouseRow[]>('/greenhouses') });
  const q = useQuery({ queryKey: ['treatments', gh], queryFn: () => api<TreatmentRow[]>(`/treatments${gh ? `?greenhouseId=${gh}` : ''}`) });
  const [creating, setCreating] = useState(false);
  const [cancel, setCancel] = useState<TreatmentRow | null>(null);
  const today = todayIso();
  return (
    <>
      <PageHeader
        title="Registre phytosanitaire"
        description="Chaque traitement fixe le délai avant récolte (DAR) et le délai de rentrée de la serre. Tant qu’il court, la pesée et le pointage de récolte sont refusés."
        actions={
          can('treatments.write') && (
            <Button onClick={() => setCreating(true)}>
              <Plus /> Enregistrer un traitement
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-wrap gap-3">
        <Select aria-label="Serre" value={gh} onChange={(e) => setGh(e.target.value)} className="w-48">
          <option value="">Toutes les serres</option>
          {greenhouses.data?.map((g) => (
            <option key={g.id} value={g.id}>
              {g.code} — {g.name}
            </option>
          ))}
        </Select>
      </div>
      <Card>
        <QueryState query={q} isEmpty={(d) => d.length === 0} empty={<EmptyState title="Aucun traitement enregistré" />}>
          {(rows) => (
            <Table>
              <THead>
                <tr>
                  <Th>Date</Th>
                  <Th>Serre</Th>
                  <Th>Produit · dose</Th>
                  <Th>Cible</Th>
                  <Th>DAR / rentrée</Th>
                  <Th>Applicateur</Th>
                  <Th />
                </tr>
              </THead>
              <TBody>
                {rows.map((t) => {
                  const running = !t.cancelledAt && t.harvestAllowedFrom > today;
                  return (
                    <Tr key={t.id} className={t.cancelledAt ? 'opacity-60' : ''}>
                      <Td className="whitespace-nowrap">{fmtDate(t.appliedOn)}</Td>
                      <Td className="font-medium">{t.greenhouse?.code}</Td>
                      <Td>
                        <p className={t.cancelledAt ? 'line-through' : 'font-medium'}>{t.product}</p>
                        <p className="text-xs text-muted-foreground">
                          {[t.activeSubstance, t.dose].filter(Boolean).join(' · ')}
                        </p>
                      </Td>
                      <Td className="text-sm">{t.target ?? '—'}</Td>
                      <Td>
                        {t.cancelledAt ? (
                          <Badge>Annulé : {t.cancelReason}</Badge>
                        ) : (
                          <>
                            <Badge tone={running ? 'danger' : 'success'}>
                              {running ? `Récolte le ${fmtDate(t.harvestAllowedFrom)}` : 'DAR écoulé'}
                            </Badge>
                            <p className="mt-1 text-xs text-muted-foreground">
                              DAR {t.darDays} j · rentrée {t.reentryHours} h
                            </p>
                          </>
                        )}
                      </Td>
                      <Td className="text-sm">{t.applicator ?? '—'}</Td>
                      <Td className="text-end">
                        {can('treatments.write') && !t.cancelledAt && (
                          <Button size="sm" variant="ghost" onClick={() => setCancel(t)}>
                            Annuler
                          </Button>
                        )}
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
          )}
        </QueryState>
      </Card>
      {creating && <TreatmentDialog greenhouses={greenhouses.data ?? []} onClose={() => setCreating(false)} />}
      {cancel && <CancelDialog t={cancel} onClose={() => setCancel(null)} />}
    </>
  );
}

function TreatmentDialog({ greenhouses, onClose }: { greenhouses: GreenhouseRow[]; onClose: () => void }) {
  const qc = useQueryClient();
  const workers = useQuery({ queryKey: ['workers', 'phyto'], queryFn: () => api<{ items: WorkerRow[] }>('/workers') });
  const applicators = (workers.data?.items ?? []).filter((w) => w.phyto);
  const [f, setF] = useState({
    greenhouseId: greenhouses.find((g) => g.active)?.id ?? '',
    appliedOn: todayIso(),
    product: '',
    activeSubstance: '',
    dose: '',
    target: '',
    darDays: '3',
    reentryHours: '24',
    applicatorId: '',
    notes: '',
  });
  const m = useMutation({
    mutationFn: () => api('/treatments', { method: 'POST', body: { ...f, applicatorId: f.applicatorId || null } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['treatments'] });
      qc.invalidateQueries({ queryKey: ['greenhouses'] });
      toast.success('Traitement enregistré');
      onClose();
    },
  });
  const fe = m.error instanceof ApiError ? m.error.fields : {};
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title="Enregistrer un traitement"
      description="L’applicateur doit détenir la qualification « application phytosanitaire » en cours de validité (EasyRH)."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button loading={m.isPending} onClick={() => m.mutate()}>
            Enregistrer
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <FormError error={m.error} />
        </div>
        <Field label="Serre" htmlFor="g" error={fe.greenhouseId} required>
          <Select id="g" value={f.greenhouseId} onChange={set('greenhouseId')}>
            {greenhouses
              .filter((g) => g.active)
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {g.code} — {g.name}
                </option>
              ))}
          </Select>
        </Field>
        <Field label="Date d’application" htmlFor="d" error={fe.appliedOn} required>
          <Input id="d" type="date" value={f.appliedOn} onChange={set('appliedOn')} />
        </Field>
        <Field label="Produit commercial" htmlFor="p" error={fe.product} required>
          <Input id="p" value={f.product} onChange={set('product')} />
        </Field>
        <Field label="Matière active" htmlFor="ma" error={fe.activeSubstance}>
          <Input id="ma" value={f.activeSubstance} onChange={set('activeSubstance')} />
        </Field>
        <Field label="Dose" htmlFor="do" error={fe.dose} hint="Ex. 0,5 l/ha" required>
          <Input id="do" value={f.dose} onChange={set('dose')} />
        </Field>
        <Field label="Cible" htmlFor="ci" error={fe.target} hint="Ravageur ou maladie">
          <Input id="ci" value={f.target} onChange={set('target')} />
        </Field>
        <Field label="DAR (jours)" htmlFor="dar" error={fe.darDays} hint="Délai avant récolte de l’étiquette" required>
          <Input id="dar" inputMode="numeric" value={f.darDays} onChange={set('darDays')} />
        </Field>
        <Field label="Délai de rentrée (heures)" htmlFor="re" error={fe.reentryHours}>
          <Input id="re" inputMode="numeric" value={f.reentryHours} onChange={set('reentryHours')} />
        </Field>
        <Field label="Applicateur" htmlFor="ap" error={fe.applicatorId} className="sm:col-span-2">
          <Select id="ap" value={f.applicatorId} onChange={set('applicatorId')}>
            <option value="">— Non renseigné —</option>
            {applicators.map((w) => (
              <option key={w.id} value={w.id}>
                {w.displayName} ({w.matricule})
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Remarques" htmlFor="no" error={fe.notes} className="sm:col-span-2">
          <Textarea id="no" rows={2} value={f.notes} onChange={set('notes')} />
        </Field>
      </div>
    </Dialog>
  );
}

function CancelDialog({ t, onClose }: { t: TreatmentRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => api(`/treatments/${t.id}/cancel`, { method: 'POST', body: { reason } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['treatments'] });
      qc.invalidateQueries({ queryKey: ['greenhouses'] });
      toast.success('Traitement annulé');
      onClose();
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Annuler « ${t.product} » du ${fmtDate(t.appliedOn)}`}
      description="Une saisie erronée s’annule (elle reste visible au registre) ; elle ne lève le DAR que si aucun autre traitement ne court."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Retour
          </Button>
          <Button variant="danger" loading={m.isPending} disabled={!reason.trim()} onClick={() => m.mutate()}>
            Annuler le traitement
          </Button>
        </>
      }
    >
      <FormError error={m.error} />
      <Field label="Motif" htmlFor="r" required>
        <Textarea id="r" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Dialog>
  );
}
