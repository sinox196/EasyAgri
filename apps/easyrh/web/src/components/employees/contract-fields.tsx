'use client';

import { CONTRACT_LABELS, CONTRACT_TYPES, PAY_REGIMES, REGIME_LABELS, type ContractType, type PayRegime } from '@easy/rh-shared';
import { Field, Input, Select } from '@/components/ui/input';

export interface ContractDraft {
  type: ContractType;
  payRegime: PayRegime;
  position: string;
  startOn: string;
  endOn: string;
  weeklyHours: string;
  note: string;
}

export const emptyContract = (startOn = ''): ContractDraft => ({
  type: 'SAISONNIER',
  payRegime: 'AGRICOLE',
  position: '',
  startOn,
  endOn: '',
  weeklyHours: '',
  note: '',
});

export function contractPayload(c: ContractDraft) {
  return {
    type: c.type,
    payRegime: c.payRegime,
    position: c.position,
    startOn: c.startOn,
    endOn: c.endOn || null,
    weeklyHours: c.weeklyHours || null,
    note: c.note || null,
  };
}

/** Champs d'un contrat ; `errors` suit les chemins renvoyés par l'API (ex. `endOn`). */
export function ContractFields({ value, onChange, errors = {} }: { value: ContractDraft; onChange: (c: ContractDraft) => void; errors?: Record<string, string> }) {
  const set = <K extends keyof ContractDraft>(k: K, v: ContractDraft[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Type de contrat" htmlFor="c-type" required>
        <Select id="c-type" value={value.type} onChange={(e) => set('type', e.target.value as ContractType)}>
          {CONTRACT_TYPES.map((t) => (
            <option key={t} value={t}>
              {CONTRACT_LABELS[t]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Régime" htmlFor="c-regime" required hint="Détermine le régime CNSS proposé en paie.">
        <Select id="c-regime" value={value.payRegime} onChange={(e) => set('payRegime', e.target.value as PayRegime)}>
          {PAY_REGIMES.map((r) => (
            <option key={r} value={r}>
              {REGIME_LABELS[r]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Poste" htmlFor="c-pos" required error={errors.position} className="sm:col-span-2">
        <Input id="c-pos" value={value.position} placeholder="Cueilleur, trieuse, magasinier…" onChange={(e) => set('position', e.target.value)} />
      </Field>
      <Field label="Début" htmlFor="c-start" required error={errors.startOn}>
        <Input id="c-start" type="date" value={value.startOn} onChange={(e) => set('startOn', e.target.value)} />
      </Field>
      <Field label="Fin" htmlFor="c-end" required={value.type !== 'CDI'} error={errors.endOn} hint={value.type === 'CDI' ? 'Vide pour un CDI.' : undefined}>
        <Input id="c-end" type="date" value={value.endOn} min={value.startOn || undefined} onChange={(e) => set('endOn', e.target.value)} />
      </Field>
      <Field label="Heures / semaine" htmlFor="c-hours" error={errors.weeklyHours}>
        <Input id="c-hours" inputMode="decimal" value={value.weeklyHours} placeholder="48" onChange={(e) => set('weeklyHours', e.target.value.replace(',', '.'))} />
      </Field>
      <Field label="Note" htmlFor="c-note">
        <Input id="c-note" value={value.note} onChange={(e) => set('note', e.target.value)} />
      </Field>
    </div>
  );
}
