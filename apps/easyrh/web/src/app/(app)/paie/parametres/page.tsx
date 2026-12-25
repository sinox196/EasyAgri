'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError, del, put } from '@/lib/api';
import { dt } from '@/lib/format';
import type { Grade, PaySettingsView } from '@/lib/paie-types';
import { useAuth } from '@/providers/auth';

const m = (v: string) => v.trim().replace(/\s/g, '').replace(',', '.');

export default function PaySettingsPage() {
  const { can } = useAuth();
  const write = can('bareme.write');
  const grades = useQuery({ queryKey: ['pay-grades'], queryFn: () => api<Grade[]>('/paie/grades') });
  const settings = useQuery({ queryKey: ['pay-settings'], queryFn: () => api<PaySettingsView>('/paie/settings') });
  const [editing, setEditing] = useState<Grade | 'new' | null>(null);
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: (id: string) => del<Grade[]>(`/paie/grades/${id}`),
    onSuccess: (g) => qc.setQueryData(['pay-grades'], g),
  });
  return (
    <>
      <PageHeader title="Grille et paramètres de paie" description="Grille de salaire par catégorie et échelon, prime de technicité, et mentions imprimées sur le bulletin." />
      <div className="space-y-5">
        <Card>
          <CardHeader
            title="Grille de salaire"
            description="Un salarié mensuel sans montant saisi prend le salaire de base de sa catégorie / échelon. La prime de technicité est payée par jour de présence."
            actions={
              write && (
                <Button size="sm" onClick={() => setEditing('new')}>
                  <Plus /> Ajouter
                </Button>
              )
            }
          />
          <FormError error={remove.error} />
          <QueryState query={grades} isEmpty={(g) => !g.length} empty={<EmptyState title="Grille vide" description="Ajoutez les lignes de la grille (ex. A / 1 : 528,320 DT)." />}>
            {(list) => (
              <Table>
                <THead>
                  <tr>
                    <Th>Catégorie / échelon</Th>
                    <Th className="text-end">Salaire de base</Th>
                    <Th className="text-end">Technicité / jour</Th>
                    <Th className="text-end">Salariés</Th>
                    <Th />
                  </tr>
                </THead>
                <TBody>
                  {list.map((g) => (
                    <Tr key={g.id}>
                      <Td>
                        <span className="font-semibold">
                          {g.category} / {g.echelon}
                        </span>
                        {g.label && <span className="ms-2 text-sm text-muted-foreground">{g.label}</span>}
                      </Td>
                      <Td className="text-end tabular-nums">{dt(g.baseSalary)}</Td>
                      <Td className="text-end tabular-nums">{dt(g.technicityPerDay)}</Td>
                      <Td className="text-end tabular-nums">{g.employees}</Td>
                      <Td className="text-end">
                        {write && (
                          <span className="inline-flex">
                            <Button size="sm" variant="ghost" aria-label="Modifier" onClick={() => setEditing(g)}>
                              <Pencil />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label="Supprimer"
                              disabled={g.employees > 0}
                              title={g.employees > 0 ? 'Des salariés utilisent cette ligne' : undefined}
                              onClick={() => confirm(`Supprimer ${g.category} / ${g.echelon} ?`) && remove.mutate(g.id)}
                            >
                              <Trash2 />
                            </Button>
                          </span>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
          </QueryState>
        </Card>
        <QueryState query={settings}>{(s) => <SettingsForm s={s} readOnly={!write} />}</QueryState>
      </div>
      {editing && <GradeDialog grade={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function SettingsForm({ s, readOnly }: { s: PaySettingsView; readOnly: boolean }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ rendementLabel: s.rendementLabel, companyAddress: s.companyAddress ?? '', companyCnss: s.companyCnss ?? '', payDay: s.payDay });
  const save = useMutation({
    mutationFn: () => put<PaySettingsView>('/paie/settings', { ...f, companyAddress: f.companyAddress || null, companyCnss: f.companyCnss || null }),
    onSuccess: (r) => {
      qc.setQueryData(['pay-settings'], r);
      toast.success('Paramètres enregistrés (pour les prochains calculs)');
    },
  });
  const err = save.error instanceof ApiError ? save.error.fields : {};
  return (
    <Card>
      <CardHeader title="Bulletin de paie" description="Mentions de l’en-tête et libellé de la ligne de rendement versée après le net." />
      <CardBody>
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <FormError error={save.error} />
          <fieldset disabled={readOnly} className="contents">
            <Field label="Libellé de la prime de rendement" htmlFor="s-label" required error={err.rendementLabel} hint="Ligne *001 du bulletin, ex. « Prime de rendement ».">
              <Input id="s-label" value={f.rendementLabel} onChange={(e) => setF({ ...f, rendementLabel: e.target.value })} />
            </Field>
            <Field label="Jour de paie (mois suivant)" htmlFor="s-day" error={err.payDay} hint="Date de paie imprimée, ex. 11.">
              <Input id="s-day" type="number" min={1} max={28} value={f.payDay} onChange={(e) => setF({ ...f, payDay: Number(e.target.value) || 1 })} />
            </Field>
            <Field label="Adresse de la société" htmlFor="s-addr" error={err.companyAddress}>
              <Input id="s-addr" value={f.companyAddress} onChange={(e) => setF({ ...f, companyAddress: e.target.value })} />
            </Field>
            <Field label="N° CNSS employeur" htmlFor="s-cnss" error={err.companyCnss}>
              <Input id="s-cnss" value={f.companyCnss} onChange={(e) => setF({ ...f, companyCnss: e.target.value })} />
            </Field>
          </fieldset>
          {!readOnly && (
            <div className="sm:col-span-2">
              <Button type="submit" loading={save.isPending}>
                Enregistrer
              </Button>
            </div>
          )}
        </form>
      </CardBody>
    </Card>
  );
}

function GradeDialog({ grade, onClose }: { grade: Grade | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    category: grade?.category ?? '',
    echelon: grade ? String(grade.echelon) : '',
    baseSalary: grade?.baseSalary.replace('.', ',') ?? '',
    technicityPerDay: grade?.technicityPerDay.replace('.', ',') ?? '0',
    label: grade?.label ?? '',
  });
  const save = useMutation({
    mutationFn: () =>
      put<Grade[]>('/paie/grades', {
        category: f.category.trim().toUpperCase(),
        echelon: Number(f.echelon),
        baseSalary: m(f.baseSalary),
        technicityPerDay: m(f.technicityPerDay) || '0',
        label: f.label || null,
      }),
    onSuccess: (g) => {
      qc.setQueryData(['pay-grades'], g);
      toast.success('Grille enregistrée');
      onClose();
    },
  });
  const err = save.error instanceof ApiError ? save.error.fields : {};
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={grade ? `Grille ${grade.category} / ${grade.echelon}` : 'Nouvelle ligne de grille'}
      description="Une même catégorie / échelon existante est mise à jour."
      footer={
        <Button loading={save.isPending} disabled={!f.category || f.echelon === '' || !f.baseSalary} onClick={() => save.mutate()}>
          Enregistrer
        </Button>
      }
    >
      <FormError error={save.error} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Catégorie" htmlFor="g-cat" required error={err.category}>
          <Input id="g-cat" className="uppercase" disabled={!!grade} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} />
        </Field>
        <Field label="Échelon" htmlFor="g-ech" required error={err.echelon}>
          <Input id="g-ech" type="number" min={0} max={30} disabled={!!grade} value={f.echelon} onChange={(e) => setF({ ...f, echelon: e.target.value })} />
        </Field>
        <Field label="Salaire de base mensuel (DT)" htmlFor="g-base" required error={err.baseSalary}>
          <Input id="g-base" inputMode="decimal" placeholder="528,320" value={f.baseSalary} onChange={(e) => setF({ ...f, baseSalary: e.target.value })} />
        </Field>
        <Field label="Prime de technicité par jour (DT)" htmlFor="g-tech" error={err.technicityPerDay}>
          <Input id="g-tech" inputMode="decimal" placeholder="1,084" value={f.technicityPerDay} onChange={(e) => setF({ ...f, technicityPerDay: e.target.value })} />
        </Field>
        <Field label="Libellé" htmlFor="g-label" className="sm:col-span-2" error={err.label}>
          <Input id="g-label" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />
        </Field>
      </div>
    </Dialog>
  );
}
