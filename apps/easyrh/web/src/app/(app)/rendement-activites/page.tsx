'use client';

import { RENDEMENT_KIND_LABELS, RENDEMENT_KINDS, type ActivityParams, type Criterion, type RendementKind } from '@easy/rh-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select } from '@/components/ui/input';
import { FormError, QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError, post, put } from '@/lib/api';
import type { Activity } from '@/lib/paie-types';
import { useAuth } from '@/providers/auth';

const EMPTY: ActivityParams = {
  unitLabel: 'plants / heure',
  hourlyRate: '2.660',
  hoursFactor: 48,
  presencePerDay: '0',
  pctPerPoint: '2.5',
  dailyBase: 'FIXE',
  dailyAmount: '20.320',
  salaryPct: '25',
  criteria: [],
};

function summary(a: Activity): string {
  const p = a.params;
  if (a.kind === 'HEBDO') return `${p.hourlyRate} DT / h · ${p.hoursFactor} h${Number(p.presencePerDay) ? ` · présence ${p.presencePerDay} DT / j` : ''}`;
  if (a.kind === 'NOTE_JOURS') return `${p.pctPerPoint} % par point · ${p.dailyBase === 'FIXE' ? `${p.dailyAmount} DT / j` : 'salaire ÷ 26'}`;
  return `${p.criteria.length} critère(s) · ${p.salaryPct} % du salaire`;
}

export default function ActivitiesPage() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['rendement-activities'], queryFn: () => api<Activity[]>('/rendement/activities') });
  const [editing, setEditing] = useState<Activity | 'new' | null>(null);
  const write = can('rendement.settings');
  return (
    <>
      <PageHeader
        title="Activités et barèmes de rendement"
        description="Les règles des fichiers Excel de novembre sont reprises ici. Une modification vaut pour les fiches recalculées ensuite (les fiches envoyées restent telles quelles jusqu’au renvoi)."
        actions={
          write && (
            <Button onClick={() => setEditing('new')}>
              <Plus /> Nouvelle activité
            </Button>
          )
        }
      />
      <Card>
        <QueryState query={q}>
          {(list) => (
            <Table>
              <THead>
                <tr>
                  <Th>Activité</Th>
                  <Th>Calcul</Th>
                  <Th className="hidden md:table-cell">Paramètres</Th>
                  <Th />
                </tr>
              </THead>
              <TBody>
                {list.map((a) => (
                  <Tr key={a.id}>
                    <Td>
                      <p className="font-semibold">{a.label}</p>
                      <p className="font-mono text-xs text-muted-foreground">{a.code}</p>
                    </Td>
                    <Td className="text-sm">
                      {RENDEMENT_KIND_LABELS[a.kind]} {!a.isActive && <Badge className="ms-1">inactive</Badge>}
                    </Td>
                    <Td className="hidden text-sm tabular-nums text-muted-foreground md:table-cell">{summary(a)}</Td>
                    <Td className="text-end">
                      {write && (
                        <Button size="sm" variant="ghost" onClick={() => setEditing(a)} aria-label={`Modifier ${a.label}`}>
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
      {editing && <ActivityDialog activity={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function ActivityDialog({ activity, onClose }: { activity: Activity | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [code, setCode] = useState(activity?.code ?? '');
  const [label, setLabel] = useState(activity?.label ?? '');
  const [kind, setKind] = useState<RendementKind>(activity?.kind ?? 'HEBDO');
  const [isActive, setActive] = useState(activity?.isActive ?? true);
  const [p, setP] = useState<ActivityParams>(activity?.params ?? EMPTY);
  const set = <K extends keyof ActivityParams>(k: K, v: ActivityParams[K]) => setP({ ...p, [k]: v });
  const m = (v: string) => v.trim().replace(',', '.');
  const save = useMutation({
    mutationFn: () => {
      const body = {
        code: code.trim().toUpperCase(),
        label,
        kind,
        isActive,
        params: { ...p, hourlyRate: m(p.hourlyRate), presencePerDay: m(p.presencePerDay), pctPerPoint: m(p.pctPerPoint), dailyAmount: m(p.dailyAmount), salaryPct: m(p.salaryPct) },
      };
      return activity ? put<Activity>(`/rendement/activities/${activity.id}`, body) : post<Activity>('/rendement/activities', body);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['rendement-activities'] });
      toast.success('Activité enregistrée');
      onClose();
    },
  });
  const err = save.error instanceof ApiError ? save.error.fields : {};
  const setCrit = (i: number, c: Partial<Criterion>) => set('criteria', p.criteria.map((x, j) => (j === i ? { ...x, ...c } : x)));
  const weightSum = p.criteria.reduce((t, c) => t + Number(c.weight || 0), 0);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={activity ? `Modifier « ${activity.label} »` : 'Nouvelle activité'}
      footer={
        <Button loading={save.isPending} onClick={() => save.mutate()}>
          Enregistrer
        </Button>
      }
    >
      <FormError error={save.error} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Libellé" htmlFor="a-label" required error={err.label}>
          <Input id="a-label" value={label} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <Field label="Code" htmlFor="a-code" required error={err.code} hint="ex. RECOLTE">
          <Input id="a-code" className="font-mono uppercase" value={code} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field label="Type de calcul" htmlFor="a-kind" className="sm:col-span-2">
          <Select id="a-kind" value={kind} onChange={(e) => setKind(e.target.value as RendementKind)}>
            {RENDEMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {RENDEMENT_KIND_LABELS[k]}
              </option>
            ))}
          </Select>
        </Field>
        {kind === 'HEBDO' && (
          <>
            <Field label="Unité de la cadence" htmlFor="a-unit">
              <Input id="a-unit" value={p.unitLabel} onChange={(e) => set('unitLabel', e.target.value)} />
            </Field>
            <Field label="Taux horaire du bonus (DT)" htmlFor="a-rate" error={err['params.hourlyRate']}>
              <Input id="a-rate" inputMode="decimal" value={p.hourlyRate} onChange={(e) => set('hourlyRate', e.target.value)} />
            </Field>
            <Field label="Heures de référence par semaine" htmlFor="a-hours">
              <Input id="a-hours" type="number" min={1} max={80} value={p.hoursFactor} onChange={(e) => set('hoursFactor', Number(e.target.value) || 48)} />
            </Field>
            <Field label="Prime de présence par jour (DT)" htmlFor="a-pres" hint="0 si aucune" error={err['params.presencePerDay']}>
              <Input id="a-pres" inputMode="decimal" value={p.presencePerDay} onChange={(e) => set('presencePerDay', e.target.value)} />
            </Field>
          </>
        )}
        {kind === 'NOTE_JOURS' && (
          <>
            <Field label="% de prime par point de note" htmlFor="a-pct" error={err['params.pctPerPoint']}>
              <Input id="a-pct" inputMode="decimal" value={p.pctPerPoint} onChange={(e) => set('pctPerPoint', e.target.value)} />
            </Field>
            <Field label="Base journalière" htmlFor="a-base">
              <Select id="a-base" value={p.dailyBase} onChange={(e) => set('dailyBase', e.target.value as 'FIXE' | 'SALAIRE')}>
                <option value="FIXE">Montant fixe par jour</option>
                <option value="SALAIRE">Salaire de base ÷ 26</option>
              </Select>
            </Field>
            {p.dailyBase === 'FIXE' && (
              <Field label="Montant par jour (DT)" htmlFor="a-daily" error={err['params.dailyAmount']}>
                <Input id="a-daily" inputMode="decimal" value={p.dailyAmount} onChange={(e) => set('dailyAmount', e.target.value)} />
              </Field>
            )}
          </>
        )}
        {kind === 'CRITERES' && (
          <>
            <Field label="% du salaire de base pour 100 % des points" htmlFor="a-spct" error={err['params.salaryPct']}>
              <Input id="a-spct" inputMode="decimal" value={p.salaryPct} onChange={(e) => set('salaryPct', e.target.value)} />
            </Field>
            <div className="space-y-2 sm:col-span-2">
              <p className="text-sm font-semibold">
                Critères <span className={weightSum.toFixed(2) === '1.00' ? 'text-muted-foreground' : 'text-amber-700'}>(total des poids : {Math.round(weightSum * 100)} %)</span>
              </p>
              {p.criteria.map((c, i) => (
                <div key={i} className="grid grid-cols-[6rem_1fr_4.5rem_7rem_auto] items-center gap-2">
                  <Input aria-label="Code" className="font-mono uppercase" value={c.code} onChange={(e) => setCrit(i, { code: e.target.value.toUpperCase() })} />
                  <Input aria-label="Libellé" value={c.label} onChange={(e) => setCrit(i, { label: e.target.value })} />
                  <Input aria-label="Poids" inputMode="decimal" value={c.weight} onChange={(e) => setCrit(i, { weight: e.target.value.replace(',', '.') })} />
                  <Select aria-label="Échelle" value={c.scale} onChange={(e) => setCrit(i, { scale: e.target.value as Criterion['scale'] })}>
                    <option value="OUI_NON">Oui / non</option>
                    <option value="NOTE_5">Note 1 à 5</option>
                  </Select>
                  <Button variant="ghost" aria-label="Retirer" onClick={() => set('criteria', p.criteria.filter((_, j) => j !== i))}>
                    <X />
                  </Button>
                </div>
              ))}
              {p.criteria.length < 20 && (
                <Button size="sm" variant="outline" onClick={() => set('criteria', [...p.criteria, { code: '', label: '', weight: '0.10', scale: 'OUI_NON' }])}>
                  <Plus /> Ajouter un critère
                </Button>
              )}
            </div>
          </>
        )}
        <div className="sm:col-span-2">
          <Checkbox label="Active (proposée au chef de production)" checked={isActive} onChange={(e) => setActive(e.target.checked)} />
        </div>
      </div>
    </Dialog>
  );
}
