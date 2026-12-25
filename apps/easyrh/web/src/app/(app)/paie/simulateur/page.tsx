'use client';

import { CNSS_REGIME_LABELS, CNSS_REGIMES, PAY_MODE_LABELS, PAY_MODES, type CnssRegime, type PayItem, type PayMode, type PayResult } from '@easy/rh-shared';
import { useMutation } from '@tanstack/react-query';
import { Calculator } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { PageHeader } from '@/components/shell/app-shell';
import { ItemsDialog } from '@/components/paie/items-dialog';
import { ResultLines, ResultTotals, Warnings } from '@/components/paie/result';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Checkbox, Field, Input, Select } from '@/components/ui/input';
import { EmptyState, FormError } from '@/components/ui/states';
import { post } from '@/lib/api';
import { dt } from '@/lib/format';

const n = (v: string) => v.trim().replace(',', '.') || '0';

export default function SimulatorPage() {
  const [f, setF] = useState({
    payMode: 'MENSUEL' as PayMode,
    rate: '1000',
    weeklyHours: 48 as 48 | 40,
    cnssRegime: 'RSNA' as CnssRegime,
    headOfFamily: true,
    children: 0,
    daysWorked: '26',
    hoursWorked: '208',
    absenceDays: '0',
    overtimeNormal: '0',
    overtimeSpecial: '0',
  });
  const [items, setItems] = useState<PayItem[]>([]);
  const [itemsOpen, setItemsOpen] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((o) => ({ ...o, [k]: v }));
  const sim = useMutation({
    mutationFn: () =>
      post<PayResult>('/paie/simulate', {
        profile: {
          payMode: f.payMode,
          baseSalary: f.payMode === 'MENSUEL' ? n(f.rate) : null,
          dailyRate: f.payMode === 'JOURNALIER' ? n(f.rate) : null,
          hourlyRate: f.payMode === 'HORAIRE' ? n(f.rate) : null,
          weeklyHours: f.weeklyHours,
          cnssRegime: f.cnssRegime,
          headOfFamily: f.headOfFamily,
          children: f.children,
        },
        variables: {
          daysWorked: n(f.daysWorked),
          hoursWorked: n(f.hoursWorked),
          absenceDays: n(f.absenceDays),
          overtimeNormal: n(f.overtimeNormal),
          overtimeSpecial: n(f.overtimeSpecial),
          advance: '0',
          items,
        },
      }),
  });
  const r = sim.data;

  return (
    <>
      <PageHeader
        title="Simulateur de paie"
        description="Brut → net et coût employeur réel (CNSS, accident du travail, TFP, FOPROLOS) avec le barème tunisien en vigueur. Rien n’est enregistré."
      />
      <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
        <Card>
          <CardHeader title="Hypothèses" />
          <CardBody>
            <form
              className="space-y-4"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                sim.mutate();
              }}
            >
              <div className="grid grid-cols-2 gap-3">
                <Field label="Mode" htmlFor="s-mode">
                  <Select id="s-mode" value={f.payMode} onChange={(e) => set('payMode', e.target.value as PayMode)}>
                    {PAY_MODES.map((m) => (
                      <option key={m} value={m}>
                        {PAY_MODE_LABELS[m]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={f.payMode === 'MENSUEL' ? 'Salaire / mois' : f.payMode === 'JOURNALIER' ? 'Salaire / jour' : 'Salaire / heure'} htmlFor="s-rate">
                  <Input id="s-rate" inputMode="decimal" value={f.rate} onChange={(e) => set('rate', e.target.value)} />
                </Field>
                <Field label="Régime horaire" htmlFor="s-h">
                  <Select
                    id="s-h"
                    value={f.weeklyHours}
                    onChange={(e) => {
                      const w = Number(e.target.value) as 48 | 40;
                      setF((o) => ({ ...o, weeklyHours: w, hoursWorked: w === 48 ? '208' : '173.33' }));
                    }}
                  >
                    <option value={48}>48 h</option>
                    <option value={40}>40 h</option>
                  </Select>
                </Field>
                <Field label="Régime CNSS" htmlFor="s-cnss">
                  <Select id="s-cnss" value={f.cnssRegime} onChange={(e) => set('cnssRegime', e.target.value as CnssRegime)} title={CNSS_REGIME_LABELS[f.cnssRegime]}>
                    {CNSS_REGIMES.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <p className="text-xs text-muted-foreground">{CNSS_REGIME_LABELS[f.cnssRegime]}</p>
              <div className="flex items-end gap-4">
                <Checkbox label="Chef de famille" checked={f.headOfFamily} onChange={(e) => set('headOfFamily', e.target.checked)} />
                <Field label="Enfants" htmlFor="s-ch" className="w-24">
                  <Input id="s-ch" type="number" min={0} max={15} value={f.children} onChange={(e) => set('children', Math.max(0, Number(e.target.value) || 0))} />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3 border-t border-border pt-4">
                <Field label="Jours travaillés" htmlFor="s-d">
                  <Input id="s-d" inputMode="decimal" value={f.daysWorked} onChange={(e) => set('daysWorked', e.target.value)} />
                </Field>
                <Field label="Heures travaillées" htmlFor="s-hw">
                  <Input id="s-hw" inputMode="decimal" value={f.hoursWorked} onChange={(e) => set('hoursWorked', e.target.value)} />
                </Field>
                <Field label="Absences (j)" htmlFor="s-a">
                  <Input id="s-a" inputMode="decimal" value={f.absenceDays} onChange={(e) => set('absenceDays', e.target.value)} />
                </Field>
                <Field label="HS +25 % (h)" htmlFor="s-o1">
                  <Input id="s-o1" inputMode="decimal" value={f.overtimeNormal} onChange={(e) => set('overtimeNormal', e.target.value)} />
                </Field>
                <Field label="HS +50 % (h)" htmlFor="s-o2">
                  <Input id="s-o2" inputMode="decimal" value={f.overtimeSpecial} onChange={(e) => set('overtimeSpecial', e.target.value)} />
                </Field>
                <Field label="Primes" htmlFor="s-items">
                  <Button id="s-items" type="button" variant="outline" onClick={() => setItemsOpen(true)}>
                    {items.length ? `${items.length} · ${dt(String(items.reduce((a, x) => a + Number(x.amount), 0)))}` : 'Ajouter'}
                  </Button>
                </Field>
              </div>
              <Button type="submit" className="w-full" loading={sim.isPending}>
                <Calculator /> Calculer
              </Button>
              <FormError error={sim.error} />
            </form>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Résultat" description={r ? `Régime ${r.regime}` : undefined} />
          <CardBody className="space-y-4">
            {r ? (
              <>
                <ResultTotals r={r} />
                <Warnings list={r.warnings} />
                <ResultLines r={r} />
              </>
            ) : (
              <EmptyState title="Renseignez les hypothèses puis « Calculer »" description="Exemple : 1 000 DT brut, RSNA, chef de famille → net et coût employeur détaillés." />
            )}
          </CardBody>
        </Card>
      </div>
      <ItemsDialog
        open={itemsOpen}
        name="simulation"
        items={items}
        onClose={() => setItemsOpen(false)}
        onSave={(l) => {
          setItems(l);
          setItemsOpen(false);
        }}
      />
    </>
  );
}
