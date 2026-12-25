'use client';

import { QUALIFICATION_PRESETS } from '@easy/rh-shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/input';
import { FormError } from '@/components/ui/states';
import { ApiError, patch, post, put } from '@/lib/api';
import { todayIso } from '@/lib/format';
import type { Employee, Qualification } from '@/lib/types';
import { AssignmentFields } from './assignment-fields';
import { ContractDraft, ContractFields, contractPayload, emptyContract } from './contract-fields';

type Close = () => void;

/** Met à jour la fiche en cache après une action (l'API renvoie toujours le dossier complet). */
function useEmployeeMutation(id: string, fn: () => Promise<Employee>, done: string, onClose: Close) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (e) => {
      qc.setQueryData(['employee', id], e);
      void qc.invalidateQueries({ queryKey: ['employees'] });
      void qc.invalidateQueries({ queryKey: ['audit', id] });
      toast.success(done);
      onClose();
    },
  });
}

function Footer({ onClose, busy, label, tone }: { onClose: Close; busy: boolean; label: string; tone?: 'danger' }) {
  return (
    <>
      <Button type="button" variant="outline" onClick={onClose}>
        Annuler
      </Button>
      <Button type="submit" form="dlg" loading={busy} variant={tone === 'danger' ? 'danger' : 'default'}>
        {label}
      </Button>
    </>
  );
}

export function EditDialog({ e, open, onClose }: { e: Employee; open: boolean; onClose: Close }) {
  const [f, setF] = useState({ firstName: e.firstName, lastName: e.lastName, hiredOn: e.hiredOn });
  const [teamId, setTeamId] = useState(e.team?.id ?? '');
  const [siteIds, setSiteIds] = useState(e.sites.map((s) => s.id));
  useEffect(() => {
    if (open) {
      setF({ firstName: e.firstName, lastName: e.lastName, hiredOn: e.hiredOn });
      setTeamId(e.team?.id ?? '');
      setSiteIds(e.sites.map((s) => s.id));
    }
  }, [open, e]);
  const m = useEmployeeMutation(e.id, () => patch<Employee>(`/employees/${e.id}`, { ...f, teamId: teamId || null, siteIds, version: e.version }), 'Dossier mis à jour', onClose);
  const fields = m.error instanceof ApiError ? m.error.fields : {};
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="Modifier le dossier" size="lg" footer={<Footer onClose={onClose} busy={m.isPending} label="Enregistrer" />}>
      <form id="dlg" className="space-y-4" onSubmit={(ev: FormEvent) => (ev.preventDefault(), m.mutate())}>
        <FormError error={m.error} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Nom" htmlFor="e-ln" required error={fields.lastName}>
            <Input id="e-ln" value={f.lastName} onChange={(x) => setF({ ...f, lastName: x.target.value })} />
          </Field>
          <Field label="Prénom" htmlFor="e-fn" required error={fields.firstName}>
            <Input id="e-fn" value={f.firstName} onChange={(x) => setF({ ...f, firstName: x.target.value })} />
          </Field>
          <Field label="Embauche" htmlFor="e-h" required>
            <Input id="e-h" type="date" value={f.hiredOn} onChange={(x) => setF({ ...f, hiredOn: x.target.value })} />
          </Field>
        </div>
        <AssignmentFields teamId={teamId} siteIds={siteIds} onTeam={setTeamId} onSites={setSiteIds} errors={fields} />
      </form>
    </Dialog>
  );
}

export function StatusDialog({ e, action, onClose }: { e: Employee; action: 'suspend' | 'reactivate' | 'leave' | null; onClose: Close }) {
  const [reason, setReason] = useState('');
  const [leftOn, setLeftOn] = useState(todayIso());
  useEffect(() => {
    setReason('');
    setLeftOn(todayIso());
  }, [action]);
  const titles = { suspend: 'Suspendre', reactivate: 'Réactiver', leave: 'Enregistrer la sortie' };
  const m = useEmployeeMutation(
    e.id,
    () => post<Employee>(`/employees/${e.id}/${action}`, action === 'leave' ? { reason, leftOn } : { reason }),
    'Statut mis à jour',
    onClose,
  );
  return (
    <Dialog
      open={!!action}
      onOpenChange={(o) => !o && onClose()}
      title={action ? titles[action] : ''}
      description={action === 'leave' ? 'Les contrats ouverts s’arrêtent à la date de sortie. La paie et EasyAgri sont mis à jour.' : undefined}
      footer={<Footer onClose={onClose} busy={m.isPending} label="Confirmer" tone={action === 'reactivate' ? undefined : 'danger'} />}
    >
      <form id="dlg" className="space-y-4" onSubmit={(ev: FormEvent) => (ev.preventDefault(), m.mutate())}>
        <FormError error={m.error} />
        {action === 'leave' && (
          <Field label="Date de sortie" htmlFor="s-d" required>
            <Input id="s-d" type="date" value={leftOn} min={e.hiredOn} onChange={(x) => setLeftOn(x.target.value)} />
          </Field>
        )}
        <Field label="Motif" htmlFor="s-r" required>
          <Textarea id="s-r" value={reason} onChange={(x) => setReason(x.target.value)} placeholder={action === 'leave' ? 'Fin de saison, démission…' : ''} />
        </Field>
      </form>
    </Dialog>
  );
}

export function ContractDialog({ e, open, onClose }: { e: Employee; open: boolean; onClose: Close }) {
  const [c, setC] = useState<ContractDraft>(emptyContract());
  useEffect(() => {
    if (open) {
      const last = e.contracts?.[0];
      const next = last?.endOn ? new Date(Date.parse(last.endOn) + 86400_000).toISOString().slice(0, 10) : todayIso();
      setC({ ...emptyContract(next), type: last?.type ?? 'SAISONNIER', payRegime: last?.payRegime ?? 'AGRICOLE', position: last?.position ?? '' });
    }
  }, [open, e]);
  const m = useEmployeeMutation(e.id, () => post<Employee>(`/employees/${e.id}/contracts`, contractPayload(c)), 'Contrat ajouté', onClose);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="Nouveau contrat" description="L’historique est conservé : un contrat ne peut pas en chevaucher un autre." size="lg" footer={<Footer onClose={onClose} busy={m.isPending} label="Ajouter" />}>
      <form id="dlg" className="space-y-4" onSubmit={(ev: FormEvent) => (ev.preventDefault(), m.mutate())}>
        <FormError error={m.error} />
        <ContractFields value={c} onChange={setC} errors={m.error instanceof ApiError ? m.error.fields : {}} />
      </form>
    </Dialog>
  );
}

export function QualificationDialog({ e, value, open, onClose }: { e: Employee; value: Qualification | null; open: boolean; onClose: Close }) {
  const [q, setQ] = useState({ code: '', label: '', issuedOn: '', validUntil: '', note: '' });
  useEffect(() => {
    if (open)
      setQ(
        value
          ? { code: value.code, label: value.label, issuedOn: value.issuedOn ?? '', validUntil: value.validUntil ?? '', note: value.note ?? '' }
          : { code: '', label: '', issuedOn: '', validUntil: '', note: '' },
      );
  }, [open, value]);
  const body = { ...q, issuedOn: q.issuedOn || null, validUntil: q.validUntil || null, note: q.note || null };
  const m = useEmployeeMutation(
    e.id,
    () => (value ? put<Employee>(`/employees/${e.id}/qualifications/${value.id}`, body) : post<Employee>(`/employees/${e.id}/qualifications`, body)),
    'Habilitation enregistrée',
    onClose,
  );
  const fields = m.error instanceof ApiError ? m.error.fields : {};
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title={value ? 'Modifier l’habilitation' : 'Nouvelle habilitation'} footer={<Footer onClose={onClose} busy={m.isPending} label="Enregistrer" />}>
      <form id="dlg" className="space-y-4" onSubmit={(ev: FormEvent) => (ev.preventDefault(), m.mutate())}>
        <FormError error={m.error} />
        {!value && (
          <div className="flex flex-wrap gap-2">
            {QUALIFICATION_PRESETS.map((p) => (
              <button
                type="button"
                key={p.code}
                onClick={() => setQ({ ...q, code: p.code, label: p.label })}
                className={`rounded-full border px-3 py-1 text-xs ${q.code === p.code ? 'border-emerald-500 bg-emerald-50 text-emerald-900' : 'border-border hover:bg-muted'}`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Code" htmlFor="q-c" required error={fields.code} hint="MAJUSCULES, ex. APPLICATION_PHYTO">
            <Input id="q-c" value={q.code} onChange={(x) => setQ({ ...q, code: x.target.value.toUpperCase().replace(/\s+/g, '_') })} />
          </Field>
          <Field label="Libellé" htmlFor="q-l" required error={fields.label}>
            <Input id="q-l" value={q.label} onChange={(x) => setQ({ ...q, label: x.target.value })} />
          </Field>
          <Field label="Délivrée le" htmlFor="q-i">
            <Input id="q-i" type="date" value={q.issuedOn} onChange={(x) => setQ({ ...q, issuedOn: x.target.value })} />
          </Field>
          <Field label="Valable jusqu’au" htmlFor="q-v" error={fields.validUntil} hint="Alertes à J-30 et J-7.">
            <Input id="q-v" type="date" value={q.validUntil} onChange={(x) => setQ({ ...q, validUntil: x.target.value })} />
          </Field>
        </div>
        <Field label="Note" htmlFor="q-n">
          <Input id="q-n" value={q.note} onChange={(x) => setQ({ ...q, note: x.target.value })} />
        </Field>
      </form>
    </Dialog>
  );
}

export interface IdentityData {
  cin: string | null;
  cnssNumber: string | null;
  birthDate: string | null;
  phone: string | null;
  address: string | null;
  emergencyContact: string | null;
}

export function IdentityDialog({ id, value, open, onClose, onSaved }: { id: string; value: IdentityData; open: boolean; onClose: Close; onSaved: (v: IdentityData) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => {
    if (open) setV(value);
  }, [open, value]);
  const m = useMutation({
    mutationFn: () =>
      put<IdentityData>(
        `/employees/${id}/identity`,
        Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x ? x : null])),
      ),
    onSuccess: (r) => {
      onSaved(r);
      toast.success('Données enregistrées');
      onClose();
    },
  });
  const fields = m.error instanceof ApiError ? m.error.fields : {};
  const f = (k: keyof IdentityData, label: string, type = 'text', hint?: string) => (
    <Field label={label} htmlFor={`i-${k}`} error={fields[k]} hint={hint}>
      <Input id={`i-${k}`} type={type} value={v[k] ?? ''} onChange={(x) => setV({ ...v, [k]: x.target.value })} />
    </Field>
  );
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="Données personnelles" description="Accès restreint ; chaque consultation est journalisée." size="lg" footer={<Footer onClose={onClose} busy={m.isPending} label="Enregistrer" />}>
      <form id="dlg" className="grid gap-4 sm:grid-cols-2" onSubmit={(ev: FormEvent) => (ev.preventDefault(), m.mutate())}>
        <div className="sm:col-span-2">
          <FormError error={m.error} />
        </div>
        {f('cin', 'CIN', 'text', '8 chiffres')}
        {f('cnssNumber', 'N° CNSS')}
        {f('birthDate', 'Date de naissance', 'date')}
        {f('phone', 'Téléphone', 'tel')}
        {f('address', 'Adresse')}
        {f('emergencyContact', 'Contact d’urgence')}
      </form>
    </Dialog>
  );
}
