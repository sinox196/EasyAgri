'use client';

import { CNSS_REGIME_LABELS, CNSS_REGIMES, type Bareme } from '@easy/rh-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError, post } from '@/lib/api';
import { dt, fmtDate, todayIso } from '@/lib/format';
import type { BaremeRow } from '@/lib/paie-types';
import { useAuth } from '@/providers/auth';

const pct = (v: string) => `${v.replace('.', ',')} %`;

function BaremeView({ b }: { b: Bareme }) {
  let from = 0;
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <div className="space-y-2">
        <h4 className="text-sm font-semibold">Cotisations par régime</h4>
        <Table>
          <THead>
            <tr>
              <Th>Régime</Th>
              <Th className="text-end">Salarié</Th>
              <Th className="text-end">Employeur</Th>
              <Th className="text-end">TFP</Th>
              <Th className="text-end">FOPROLOS</Th>
            </tr>
          </THead>
          <TBody>
            {CNSS_REGIMES.map((r) => {
              const x = b.regimes[r];
              return (
                <Tr key={r}>
                  <Td title={CNSS_REGIME_LABELS[r]}>
                    <span className="font-semibold">{r}</span>
                    <span className="block text-xs text-muted-foreground">{x.base === 'REEL' ? 'salaire réel' : `forfait SMAG × ${x.forfaitDaysPerMonth} j/mois`}</span>
                  </Td>
                  <Td className="text-end tabular-nums">{pct(x.employee)}</Td>
                  <Td className="text-end tabular-nums">{pct(x.employer)}</Td>
                  <Td className="text-end tabular-nums">{pct(x.tfp)}</Td>
                  <Td className="text-end tabular-nums">{pct(x.foprolos)}</Td>
                </Tr>
              );
            })}
          </TBody>
        </Table>
        <p className="text-sm">
          Accident du travail : <strong>{pct(b.accidentTravail)}</strong> (patronal, sur le brut) · Jours ouvrables : <strong>{b.workingDaysPerMonth}</strong> / mois
        </p>
        <h4 className="pt-3 text-sm font-semibold">Minimums légaux</h4>
        <p className="text-sm">
          SMIG 48 h : <strong>{dt(b.minimums.smig48Monthly)}</strong> · SMIG 40 h : <strong>{dt(b.minimums.smig40Monthly)}</strong> · SMAG : <strong>{dt(b.minimums.smagDaily)}</strong> / jour
        </p>
        <p className="text-sm">
          Heures supplémentaires : +{pct(b.overtime.normal)} (normales), +{pct(b.overtime.special)} (nuit, repos, fériés)
        </p>
      </div>
      <div className="space-y-2">
        <h4 className="text-sm font-semibold">IRPP — barème annuel</h4>
        <Table>
          <THead>
            <tr>
              <Th>Tranche (DT / an)</Th>
              <Th className="text-end">Taux</Th>
            </tr>
          </THead>
          <TBody>
            {b.irpp.brackets.map((t) => {
              const label = t.upTo ? `${from.toLocaleString('fr-FR')} – ${Number(t.upTo).toLocaleString('fr-FR')}` : `plus de ${from.toLocaleString('fr-FR')}`;
              from = Number(t.upTo ?? 0);
              return (
                <Tr key={label}>
                  <Td className="tabular-nums">{label}</Td>
                  <Td className="text-end tabular-nums">{pct(t.rate)}</Td>
                </Tr>
              );
            })}
          </TBody>
        </Table>
        <p className="text-sm">
          Frais professionnels {pct(b.irpp.fraisProRate)} (plafond {dt(b.irpp.fraisProCapAnnual)} / an) · chef de famille {dt(b.irpp.headOfFamily)} · par enfant {dt(b.irpp.perChild)} (max. {b.irpp.maxChildren})
        </p>
        <p className="text-sm">
          CSS : {pct(b.css.rate)} du revenu net imposable annuel au-delà de {dt(b.css.exemptUpToAnnual)}
        </p>
      </div>
    </div>
  );
}

function Num({ label, value, onChange, className }: { label: string; value: string; onChange: (v: string) => void; className?: string }) {
  return (
    <Field label={label} className={className}>
      <Input inputMode="decimal" className="tabular-nums" value={value} onChange={(e) => onChange(e.target.value.replace(',', '.'))} />
    </Field>
  );
}

/** Nouvelle version : on part de la dernière et on ne change que ce que le texte modifie. */
function NewVersion({ base, open, onClose }: { base: Bareme; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [b, setB] = useState<Bareme>(() => ({ ...structuredClone(base), effectiveFrom: todayIso(), label: '' }));
  const upd = (fn: (d: Bareme) => void) =>
    setB((o) => {
      const d = structuredClone(o);
      fn(d);
      return d;
    });
  const m = useMutation({
    mutationFn: () => post('/paie/baremes', b),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['baremes'] });
      toast.success('Nouvelle version du barème enregistrée');
      onClose();
    },
  });
  const errs = m.error instanceof ApiError ? m.error.fields : {};
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title="Nouvelle version du barème"
      description="Pour une loi de finances, un décret SMIG/SMAG ou un changement de taux CNSS. Les paies déjà approuvées gardent leur version."
      footer={
        <Button loading={m.isPending} disabled={!b.label.trim()} onClick={() => m.mutate()}>
          Enregistrer
        </Button>
      }
    >
      <div className="space-y-5">
        <FormError error={m.error} />
        {Object.keys(errs).length > 0 && (
          <ul className="text-xs text-danger">
            {Object.entries(errs).map(([k, v]) => (
              <li key={k}>
                {k} : {v}
              </li>
            ))}
          </ul>
        )}
        <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
          <Field label="Date d’effet" required>
            <Input type="date" value={b.effectiveFrom} onChange={(e) => upd((d) => void (d.effectiveFrom = e.target.value))} />
          </Field>
          <Field label="Libellé (texte de référence)" required>
            <Input placeholder="ex. LF 2027 — nouveau barème IRPP" value={b.label} onChange={(e) => upd((d) => void (d.label = e.target.value))} />
          </Field>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">CNSS (%)</legend>
          {CNSS_REGIMES.map((r) => (
            <div key={r} className="grid grid-cols-5 items-end gap-2">
              <p className="pb-2 text-sm font-semibold">{r}</p>
              <Num label="Salarié" value={b.regimes[r].employee} onChange={(v) => upd((d) => void (d.regimes[r].employee = v))} />
              <Num label="Employeur" value={b.regimes[r].employer} onChange={(v) => upd((d) => void (d.regimes[r].employer = v))} />
              <Num label="TFP" value={b.regimes[r].tfp} onChange={(v) => upd((d) => void (d.regimes[r].tfp = v))} />
              <Num label="FOPROLOS" value={b.regimes[r].foprolos} onChange={(v) => upd((d) => void (d.regimes[r].foprolos = v))} />
            </div>
          ))}
          <Num label="Accident du travail (%)" className="w-48" value={b.accidentTravail} onChange={(v) => upd((d) => void (d.accidentTravail = v))} />
        </fieldset>
        <fieldset className="grid grid-cols-3 gap-2">
          <legend className="mb-2 text-sm font-semibold">Minimums (DT)</legend>
          <Num label="SMIG 48 h / mois" value={b.minimums.smig48Monthly} onChange={(v) => upd((d) => void (d.minimums.smig48Monthly = v))} />
          <Num label="SMIG 40 h / mois" value={b.minimums.smig40Monthly} onChange={(v) => upd((d) => void (d.minimums.smig40Monthly = v))} />
          <Num label="SMAG / jour" value={b.minimums.smagDaily} onChange={(v) => upd((d) => void (d.minimums.smagDaily = v))} />
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">IRPP — tranches annuelles</legend>
          {b.irpp.brackets.map((t, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
              <Num label={i === b.irpp.brackets.length - 1 ? 'Jusqu’à (vide = sans limite)' : 'Jusqu’à (DT)'} value={t.upTo ?? ''} onChange={(v) => upd((d) => void (d.irpp.brackets[i].upTo = v || null))} />
              <Num label="Taux (%)" value={t.rate} onChange={(v) => upd((d) => void (d.irpp.brackets[i].rate = v))} />
              <Button variant="ghost" size="icon" aria-label="Supprimer la tranche" onClick={() => upd((d) => void d.irpp.brackets.splice(i, 1))}>
                <Trash2 />
              </Button>
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => upd((d) => void d.irpp.brackets.splice(d.irpp.brackets.length - 1, 0, { upTo: '', rate: '' }))}>
            <Plus /> Tranche
          </Button>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Num label="Frais pro (%)" value={b.irpp.fraisProRate} onChange={(v) => upd((d) => void (d.irpp.fraisProRate = v))} />
            <Num label="Plafond frais pro / an" value={b.irpp.fraisProCapAnnual} onChange={(v) => upd((d) => void (d.irpp.fraisProCapAnnual = v))} />
            <Num label="Chef de famille / an" value={b.irpp.headOfFamily} onChange={(v) => upd((d) => void (d.irpp.headOfFamily = v))} />
            <Num label="Par enfant / an" value={b.irpp.perChild} onChange={(v) => upd((d) => void (d.irpp.perChild = v))} />
            <Num label="CSS (%)" value={b.css.rate} onChange={(v) => upd((d) => void (d.css.rate = v))} />
            <Num label="CSS : exonéré jusqu’à / an" value={b.css.exemptUpToAnnual} onChange={(v) => upd((d) => void (d.css.exemptUpToAnnual = v))} />
            <Num label="HS normales (+%)" value={b.overtime.normal} onChange={(v) => upd((d) => void (d.overtime.normal = v))} />
            <Num label="HS spéciales (+%)" value={b.overtime.special} onChange={(v) => upd((d) => void (d.overtime.special = v))} />
          </div>
        </fieldset>
      </div>
    </Dialog>
  );
}

export default function BaremePage() {
  const { can } = useAuth();
  const list = useQuery({ queryKey: ['baremes'], queryFn: () => api<BaremeRow[]>('/paie/baremes') });
  const template = useQuery({ queryKey: ['bareme-template'], queryFn: () => api<Bareme>('/paie/baremes/template'), enabled: can('bareme.write') });
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const base = list.data?.[0]?.params ?? template.data;
  return (
    <>
      <PageHeader
        title="Barème légal"
        description="Taux CNSS, IRPP, CSS, SMIG/SMAG versionnés par date d’effet. À faire valider par votre expert-comptable ; chaque paie garde la version utilisée."
        actions={
          can('bareme.write') &&
          base && (
            <Button onClick={() => setOpen(true)}>
              <Plus /> Nouvelle version
            </Button>
          )
        }
      />
      <QueryState query={list} isEmpty={(d) => !d.length} empty={<EmptyState title="Aucun barème" description="Lancez « setup-paie » sur le serveur ou créez la première version." />}>
        {(d) => (
          <div className="space-y-5">
            {d.map((row, i) => (
              <Card key={row.id}>
                <CardHeader
                  title={
                    <span className="flex flex-wrap items-center gap-2">
                      {row.label}
                      {i === 0 && <Badge tone="success">dernière version</Badge>}
                    </span>
                  }
                  description={`En vigueur à partir du ${fmtDate(row.effectiveFrom)} · utilisée par ${row.periods} paie(s)`}
                  actions={
                    i > 0 && (
                      <Button size="sm" variant="ghost" onClick={() => setShown(shown === row.id ? null : row.id)}>
                        {shown === row.id ? 'Masquer' : 'Détail'}
                      </Button>
                    )
                  }
                />
                {(i === 0 || shown === row.id) && (
                  <CardBody>
                    <BaremeView b={row.params} />
                  </CardBody>
                )}
              </Card>
            ))}
          </div>
        )}
      </QueryState>
      {open && base && <NewVersion base={base} open={open} onClose={() => setOpen(false)} />}
    </>
  );
}
