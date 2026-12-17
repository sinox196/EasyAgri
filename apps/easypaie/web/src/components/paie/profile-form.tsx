'use client';

import { CNSS_REGIME_LABELS, CNSS_REGIMES, PAY_MODE_LABELS, PAY_MODES, type CnssRegime, type PayMode, type PayResult } from '@easy/paie-shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Calculator } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/input';
import { FormError } from '@/components/ui/states';
import { ApiError, post, put } from '@/lib/api';
import type { Employee, Profile } from '@/lib/types';
import { ResultTotals, Warnings } from './result';

interface Form {
  payMode: PayMode;
  rate: string;
  weeklyHours: 48 | 40;
  cnssRegime: CnssRegime;
  headOfFamily: boolean;
  children: number;
  cnssNumber: string;
  rib: string;
  bank: string;
}

function initial(e: Employee): Form {
  const p = e.profile;
  return {
    payMode: p?.payMode ?? (e.payRegime === 'AGRICOLE' ? 'JOURNALIER' : 'MENSUEL'),
    rate: p?.baseSalary ?? p?.dailyRate ?? p?.hourlyRate ?? '',
    weeklyHours: p?.weeklyHours ?? 48,
    cnssRegime: p?.cnssRegime ?? e.suggestedRegime,
    headOfFamily: p?.headOfFamily ?? false,
    children: p?.children ?? 0,
    cnssNumber: p?.cnssNumber ?? '',
    rib: p?.rib ?? '',
    bank: p?.bank ?? '',
  };
}

const RATE_LABEL: Record<PayMode, string> = {
  MENSUEL: 'Salaire de base mensuel (DT)',
  JOURNALIER: 'Salaire journalier (DT)',
  HORAIRE: 'Salaire horaire (DT)',
};

/** Montant saisi avec virgule ou point → « 850.000 ». */
function normMoney(v: string): string | null {
  const s = v.trim().replace(/\s/g, '').replace(',', '.');
  return s ? s : null;
}

export function profileBody(f: Form, version?: number) {
  const rate = normMoney(f.rate);
  return {
    payMode: f.payMode,
    baseSalary: f.payMode === 'MENSUEL' ? rate : null,
    dailyRate: f.payMode === 'JOURNALIER' ? rate : null,
    hourlyRate: f.payMode === 'HORAIRE' ? rate : null,
    weeklyHours: f.weeklyHours,
    cnssRegime: f.cnssRegime,
    headOfFamily: f.headOfFamily,
    children: f.children,
    cnssNumber: f.cnssNumber || null,
    rib: f.rib || null,
    bank: f.bank || null,
    version,
  };
}

/** Variables d'un mois complet pour l'aperçu : 26 jours, heures légales du régime horaire. */
function fullMonth(f: Form) {
  return { daysWorked: '26', hoursWorked: f.weeklyHours === 48 ? '208' : '173.33', absenceDays: '0', overtimeNormal: '0', overtimeSpecial: '0', advance: '0', items: [] };
}

export function ProfileForm({ employee, readOnly }: { employee: Employee; readOnly: boolean }) {
  const qc = useQueryClient();
  const [f, setF] = useState<Form>(() => initial(employee));
  const [preview, setPreview] = useState<PayResult | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setF((o) => ({ ...o, [k]: v }));
    setPreview(null);
  };
  const save = useMutation({
    mutationFn: () => put<Profile>(`/employees/${employee.id}/profile`, profileBody(f, employee.profile?.version)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['employee', employee.id] });
      void qc.invalidateQueries({ queryKey: ['employees'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success('Fiche paie enregistrée');
    },
  });
  const sim = useMutation({
    mutationFn: () => {
      const { cnssNumber: _c, rib: _r, bank: _b, version: _v, ...profile } = profileBody(f);
      return post<PayResult>('/simulate', { profile, variables: fullMonth(f) });
    },
    onSuccess: setPreview,
  });
  const errors = save.error instanceof ApiError ? save.error.fields : {};
  const rateError = errors.baseSalary ?? errors.dailyRate ?? errors.hourlyRate ?? (save.error instanceof ApiError && save.error.code === 'RATE_REQUIRED' ? 'obligatoire' : undefined);

  return (
    <form
      className="space-y-5"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <FormError error={save.error} />
      <fieldset disabled={readOnly} className="grid gap-4 sm:grid-cols-2">
        <Field label="Mode de paie" htmlFor="p-mode" required hint="Journalier ou horaire : payé selon le pointage du mois.">
          <Select id="p-mode" value={f.payMode} onChange={(e) => set('payMode', e.target.value as PayMode)}>
            {PAY_MODES.map((m) => (
              <option key={m} value={m}>
                {PAY_MODE_LABELS[m]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={RATE_LABEL[f.payMode]} htmlFor="p-rate" required error={rateError}>
          <Input id="p-rate" inputMode="decimal" placeholder="ex. 850,000" value={f.rate} onChange={(e) => set('rate', e.target.value)} />
        </Field>
        <Field label="Régime horaire" htmlFor="p-hours" hint="48 h : SMIG 48 h ; 40 h : SMIG 40 h.">
          <Select id="p-hours" value={f.weeklyHours} onChange={(e) => set('weeklyHours', Number(e.target.value) as 48 | 40)}>
            <option value={48}>48 heures / semaine</option>
            <option value={40}>40 heures / semaine</option>
          </Select>
        </Field>
        <Field
          label="Régime CNSS"
          htmlFor="p-cnss"
          required
          hint={f.cnssRegime !== employee.suggestedRegime ? `Suggestion d’après EasyRH : ${employee.suggestedRegime}` : 'D’après le régime du contrat dans EasyRH.'}
        >
          <Select id="p-cnss" value={f.cnssRegime} onChange={(e) => set('cnssRegime', e.target.value as CnssRegime)}>
            {CNSS_REGIMES.map((r) => (
              <option key={r} value={r}>
                {CNSS_REGIME_LABELS[r]}
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex flex-col gap-3 sm:col-span-2 sm:flex-row sm:items-end">
          <Checkbox label="Chef de famille (déduction IRPP)" checked={f.headOfFamily} onChange={(e) => set('headOfFamily', e.target.checked)} />
          <Field label="Enfants à charge" htmlFor="p-children" className="sm:ms-6 sm:w-40" error={errors.children}>
            <Input id="p-children" type="number" min={0} max={15} value={f.children} onChange={(e) => set('children', Math.max(0, Number(e.target.value) || 0))} />
          </Field>
        </div>
        <Field label="N° CNSS du salarié" htmlFor="p-cnssn" error={errors.cnssNumber} hint="Pour la déclaration trimestrielle.">
          <Input id="p-cnssn" value={f.cnssNumber} onChange={(e) => setF({ ...f, cnssNumber: e.target.value })} />
        </Field>
        <Field label="Banque" htmlFor="p-bank" error={errors.bank}>
          <Input id="p-bank" value={f.bank} onChange={(e) => setF({ ...f, bank: e.target.value })} />
        </Field>
        <Field label="RIB (20 chiffres)" htmlFor="p-rib" className="sm:col-span-2" error={errors.rib}>
          <Input id="p-rib" className="font-mono" inputMode="numeric" value={f.rib} onChange={(e) => setF({ ...f, rib: e.target.value })} />
        </Field>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        {!readOnly && (
          <Button type="submit" loading={save.isPending}>
            Enregistrer la fiche
          </Button>
        )}
        <Button type="button" variant="outline" loading={sim.isPending} disabled={!normMoney(f.rate)} onClick={() => sim.mutate()}>
          <Calculator /> Aperçu d’un mois complet
        </Button>
      </div>
      <FormError error={sim.error} />
      {preview && (
        <div className="space-y-3 rounded-xl border border-border p-4">
          <p className="text-sm text-muted-foreground">Mois complet (26 jours, {f.weeklyHours === 48 ? '208' : '173,33'} h), sans prime ni absence, barème en vigueur.</p>
          <ResultTotals r={preview} />
          <Warnings list={preview.warnings} />
        </div>
      )}
    </form>
  );
}
