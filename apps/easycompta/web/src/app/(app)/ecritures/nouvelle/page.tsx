'use client';

import { JOURNALS } from '@easy/compta-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/input';
import { FormError } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError, post } from '@/lib/api';
import { dt, todayIso } from '@/lib/format';
import type { Account, Entry } from '@/lib/types';

interface Line {
  account: string;
  label: string;
  debit: string;
  credit: string;
  thirdParty: string;
}
const blank = (): Line => ({ account: '', label: '', debit: '', credit: '', thirdParty: '' });
/** Saisie en millimes pour éviter les arrondis du flottant. */
const mil = (v: string) => Math.round(Number((v || '0').replace(',', '.')) * 1000) || 0;

export default function NewEntryPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<Account[]>('/accounts') });
  const [head, setHead] = useState({ journal: 'OD', entryDate: todayIso(), label: '', reference: '' });
  const [lines, setLines] = useState<Line[]>([blank(), blank()]);
  const debit = lines.reduce((a, l) => a + mil(l.debit), 0);
  const credit = lines.reduce((a, l) => a + mil(l.credit), 0);
  const gap = debit - credit;
  const setLine = (i: number, k: keyof Line, v: string) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v, ...(k === 'debit' && v ? { credit: '' } : k === 'credit' && v ? { debit: '' } : {}) } : l)));
  const m = useMutation({
    mutationFn: () =>
      post<Entry>('/entries', {
        ...head,
        reference: head.reference || null,
        lines: lines
          .filter((l) => l.account || l.debit || l.credit)
          .map((l) => ({ account: l.account, label: l.label || null, debit: l.debit || '0', credit: l.credit || '0', thirdParty: l.thirdParty || null })),
      }),
    onSuccess: (e) => {
      void qc.invalidateQueries({ queryKey: ['entries'] });
      toast.success(`Pièce ${e.number} enregistrée.`);
      router.push(`/ecritures/${e.id}`);
    },
  });
  const errors = m.error instanceof ApiError ? m.error.fields : {};
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    m.mutate();
  };
  const active = (accounts.data ?? []).filter((a) => a.active);
  return (
    <>
      <PageHeader title="Saisir une pièce" description="Banque (BQ) ou opérations diverses (OD). Les ventes, la paie et les stocks arrivent seuls des autres logiciels." />
      <form onSubmit={submit} className="space-y-4">
        <Card>
          <CardBody className="grid gap-4 sm:grid-cols-4">
            <Field label="Journal" htmlFor="journal" required>
              <Select id="journal" value={head.journal} onChange={(e) => setHead({ ...head, journal: e.target.value })}>
                {(['OD', 'BQ'] as const).map((j) => (
                  <option key={j} value={j}>
                    {j} · {JOURNALS[j].label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Date" htmlFor="entryDate" required error={errors.entryDate}>
              <Input id="entryDate" type="date" value={head.entryDate} onChange={(e) => setHead({ ...head, entryDate: e.target.value })} required />
            </Field>
            <Field label="Libellé" htmlFor="label" required error={errors.label} className="sm:col-span-2">
              <Input id="label" value={head.label} maxLength={160} onChange={(e) => setHead({ ...head, label: e.target.value })} placeholder="ex. Frais bancaires novembre" required />
            </Field>
            <Field label="Référence" htmlFor="reference" error={errors.reference}>
              <Input id="reference" value={head.reference} maxLength={40} onChange={(e) => setHead({ ...head, reference: e.target.value })} placeholder="ex. relevé 11/2026" />
            </Field>
          </CardBody>
        </Card>
        <Card>
          <Table>
            <THead>
              <Tr>
                <Th className="w-72">Compte</Th>
                <Th>Libellé de ligne</Th>
                <Th className="w-32">Tiers</Th>
                <Th className="w-36 text-end">Débit</Th>
                <Th className="w-36 text-end">Crédit</Th>
                <Th className="w-10">
                  <span className="sr-only">Retirer</span>
                </Th>
              </Tr>
            </THead>
            <TBody>
              {lines.map((l, i) => (
                <Tr key={i}>
                  <Td className="py-2">
                    <Select aria-label={`Compte, ligne ${i + 1}`} value={l.account} onChange={(e) => setLine(i, 'account', e.target.value)}>
                      <option value="">— choisir —</option>
                      {active.map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.code} · {a.label}
                        </option>
                      ))}
                    </Select>
                  </Td>
                  <Td className="py-2">
                    <Input aria-label={`Libellé, ligne ${i + 1}`} value={l.label} maxLength={120} onChange={(e) => setLine(i, 'label', e.target.value)} />
                  </Td>
                  <Td className="py-2">
                    <Input aria-label={`Tiers, ligne ${i + 1}`} value={l.thirdParty} maxLength={30} onChange={(e) => setLine(i, 'thirdParty', e.target.value)} />
                  </Td>
                  <Td className="py-2">
                    <Input aria-label={`Débit, ligne ${i + 1}`} inputMode="decimal" className="text-end tabular-nums" value={l.debit} onChange={(e) => setLine(i, 'debit', e.target.value)} />
                  </Td>
                  <Td className="py-2">
                    <Input aria-label={`Crédit, ligne ${i + 1}`} inputMode="decimal" className="text-end tabular-nums" value={l.credit} onChange={(e) => setLine(i, 'credit', e.target.value)} />
                  </Td>
                  <Td className="py-2">
                    <Button type="button" variant="ghost" size="icon" aria-label={`Retirer la ligne ${i + 1}`} disabled={lines.length <= 2} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </Td>
                </Tr>
              ))}
              <Tr className="bg-muted/40 font-semibold">
                <Td colSpan={3}>
                  <Button type="button" variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, blank()])}>
                    <Plus className="size-4" aria-hidden /> Ajouter une ligne
                  </Button>
                </Td>
                <Td className="text-end tabular-nums">{dt(debit / 1000)}</Td>
                <Td className="text-end tabular-nums">{dt(credit / 1000)}</Td>
                <Td />
              </Tr>
            </TBody>
          </Table>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
            <p className={gap === 0 && debit > 0 ? 'text-sm text-success' : 'text-sm text-danger'} role="status">
              {debit === 0 ? 'Saisissez au moins un débit et un crédit.' : gap === 0 ? 'Pièce équilibrée.' : `Écart : ${dt(Math.abs(gap) / 1000)} au ${gap > 0 ? 'crédit' : 'débit'} à ajouter.`}
            </p>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => router.back()}>
                Annuler
              </Button>
              <Button type="submit" loading={m.isPending} disabled={gap !== 0 || debit === 0}>
                Valider la pièce
              </Button>
            </div>
          </div>
        </Card>
        <FormError error={m.error} />
        <p className="text-xs text-muted-foreground">Une pièce validée est définitive : elle ne se modifie ni ne se supprime ; une erreur se corrige par contrepassation.</p>
      </form>
    </>
  );
}
