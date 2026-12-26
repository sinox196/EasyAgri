'use client';

import {
  CNSS_REGIME_LABELS,
  CNSS_REGIMES,
  MARITAL_LABELS,
  MARITAL_STATUSES,
  PAY_MODE_LABELS,
  PAY_MODES,
  PAYMENT_MODE_LABELS,
  PAYMENT_MODES,
  type CnssRegime,
  type MaritalStatus,
  type PayMode,
  type PaymentMode,
  type PayResult,
} from '@easy/rh-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/input';
import { FormError } from '@/components/ui/states';
import { api, ApiError, post, put } from '@/lib/api';
import { dt } from '@/lib/format';
import type { Employee, Grade, Profile } from '@/lib/paie-types';
import { ResultTotals, Warnings } from './result';

interface Form {
  payMode: PayMode;
  rate: string;
  /** « A/1 » : ligne de la grille ; vide = montant saisi. */
  grade: string;
  technicity: string;
  weeklyHours: 48 | 40;
  maritalStatus: MaritalStatus;
  department: string;
  service: string;
  fonction: string;
  paymentMode: PaymentMode;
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
    grade: p?.category && p.echelon !== null ? `${p.category}/${p.echelon}` : '',
    technicity: p?.technicityPerDay ?? '',
    weeklyHours: p?.weeklyHours ?? 48,
    maritalStatus: p?.maritalStatus ?? 'CELIBATAIRE',
    department: p?.department ?? '',
    service: p?.service ?? '',
    fonction: p?.fonction ?? '',
    paymentMode: p?.paymentMode ?? 'VIREMENT',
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

function gradeOf(f: Form) {
  if (!f.grade) return { category: null, echelon: null };
  const [category, echelon] = f.grade.split('/');
  return { category, echelon: Number(echelon) };
}

export function profileBody(f: Form, version?: number) {
  const rate = normMoney(f.rate);
  const g = gradeOf(f);
  return {
    payMode: f.payMode,
    baseSalary: f.payMode === 'MENSUEL' && !f.grade ? rate : null,
    category: g.category,
    echelon: g.echelon,
    technicityPerDay: normMoney(f.technicity),
    maritalStatus: f.maritalStatus,
    department: f.department || null,
    service: f.service || null,
    fonction: f.fonction || null,
    paymentMode: f.paymentMode,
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

export function ProfileForm({ employee, readOnly, onSaved }: { employee: Employee; readOnly: boolean; onSaved?: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState<Form>(() => initial(employee));
  const [preview, setPreview] = useState<PayResult | null>(null);
  const grades = useQuery({ queryKey: ['pay-grades'], queryFn: () => api<Grade[]>('/paie/grades') });
  const grade = grades.data?.find((g) => `${g.category}/${g.echelon}` === f.grade);
  const usesGrade = f.payMode === 'MENSUEL' && !!f.grade;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setF((o) => ({ ...o, [k]: v }));
    setPreview(null);
  };
  const save = useMutation({
    mutationFn: () => put<Profile>(`/paie/employees/${employee.id}/profile`, profileBody(f, employee.profile?.version)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['pay-employee', employee.id] });
      void qc.invalidateQueries({ queryKey: ['pay-employees'] });
      void qc.invalidateQueries({ queryKey: ['pay-dashboard'] });
      if (onSaved) onSaved();
      else void qc.invalidateQueries({ queryKey: ['period'] });
      toast.success('Fiche paie enregistrée');
    },
  });
  const sim = useMutation({
    mutationFn: () => {
      const b = profileBody(f);
      const profile = {
        payMode: b.payMode,
        baseSalary: usesGrade ? (grade?.baseSalary ?? null) : b.baseSalary,
        dailyRate: b.dailyRate,
        hourlyRate: b.hourlyRate,
        weeklyHours: b.weeklyHours,
        cnssRegime: b.cnssRegime,
        headOfFamily: b.headOfFamily,
        children: b.children,
        technicityPerDay: b.technicityPerDay ?? (grade && Number(grade.technicityPerDay) > 0 ? grade.technicityPerDay : null),
      };
      return post<PayResult>('/paie/simulate', { profile, variables: fullMonth(f) });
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
        <Field
          label="Catégorie / échelon (grille)"
          htmlFor="p-grade"
          error={errors.category ?? errors.echelon}
          hint={grade ? `Salaire de base ${dt(grade.baseSalary)} · technicité ${dt(grade.technicityPerDay)} / jour` : 'Mensuel : choisissez une ligne de la grille ou saisissez le montant.'}
        >
          <Select id="p-grade" value={f.grade} onChange={(e) => set('grade', e.target.value)}>
            <option value="">— Montant saisi —</option>
            {grades.data?.map((g) => (
              <option key={g.id} value={`${g.category}/${g.echelon}`}>
                {g.category} / {g.echelon}
                {g.label ? ` · ${g.label}` : ''}
              </option>
            ))}
          </Select>
        </Field>
        {!usesGrade && (
          <Field label={RATE_LABEL[f.payMode]} htmlFor="p-rate" required error={rateError}>
            <Input id="p-rate" inputMode="decimal" placeholder="ex. 850,000" value={f.rate} onChange={(e) => set('rate', e.target.value)} />
          </Field>
        )}
        <Field label="Prime de technicité par jour (DT)" htmlFor="p-tech" error={errors.technicityPerDay} hint="Vide = celle de la grille. Payée par jour de présence.">
          <Input id="p-tech" inputMode="decimal" placeholder={grade ? grade.technicityPerDay : 'ex. 1,084'} value={f.technicity} onChange={(e) => set('technicity', e.target.value)} />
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
          hint={f.cnssRegime !== employee.suggestedRegime ? `Suggestion d’après le contrat : ${employee.suggestedRegime}` : 'D’après le régime du contrat.'}
        >
          <Select id="p-cnss" value={f.cnssRegime} onChange={(e) => set('cnssRegime', e.target.value as CnssRegime)}>
            {CNSS_REGIMES.map((r) => (
              <option key={r} value={r}>
                {CNSS_REGIME_LABELS[r]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Situation familiale" htmlFor="p-marital">
          <Select id="p-marital" value={f.maritalStatus} onChange={(e) => set('maritalStatus', e.target.value as MaritalStatus)}>
            {MARITAL_STATUSES.map((m) => (
              <option key={m} value={m}>
                {MARITAL_LABELS[m]}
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
        <Field label="Département" htmlFor="p-dept" error={errors.department} hint="Imprimé sur le bulletin, ex. ZINA FRESH.">
          <Input id="p-dept" value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })} />
        </Field>
        <Field label="Service" htmlFor="p-service" error={errors.service} hint="ex. Palissage, Station, Récolte.">
          <Input id="p-service" value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })} />
        </Field>
        <Field label="Fonction" htmlFor="p-fonction" error={errors.fonction} hint="ex. Ouvrier, Chauffeur.">
          <Input id="p-fonction" value={f.fonction} onChange={(e) => setF({ ...f, fonction: e.target.value })} />
        </Field>
        <Field label="Mode de paiement" htmlFor="p-paymode">
          <Select id="p-paymode" value={f.paymentMode} onChange={(e) => setF({ ...f, paymentMode: e.target.value as PaymentMode })}>
            {PAYMENT_MODES.map((m) => (
              <option key={m} value={m}>
                {PAYMENT_MODE_LABELS[m]}
              </option>
            ))}
          </Select>
        </Field>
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
            {onSaved ? "Enregistrer et actualiser la paie" : "Enregistrer la fiche"}
          </Button>
        )}
        <Button type="button" variant="outline" loading={sim.isPending} disabled={usesGrade ? !grade : !normMoney(f.rate)} onClick={() => sim.mutate()}>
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
