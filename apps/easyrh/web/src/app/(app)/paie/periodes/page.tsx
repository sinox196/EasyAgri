'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/input';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { ComptaBadge, PeriodStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, download, post } from '@/lib/api';
import { currentMonth, dt, monthLabel } from '@/lib/format';
import type { Period, PeriodSummary } from '@/lib/paie-types';
import { useAuth } from '@/providers/auth';

function CnssExport() {
  const year = Number(currentMonth().slice(0, 4));
  const [y, setY] = useState(year);
  const [qt, setQt] = useState(Math.ceil(Number(currentMonth().slice(5)) / 3));
  const [busy, setBusy] = useState(false);
  return (
    <Card>
      <CardHeader title="Déclaration CNSS trimestrielle" description="Salaires soumis par salarié et par mois, pour les paies approuvées du trimestre (CSV pour Excel)." />
      <CardBody className="flex flex-wrap items-end gap-3">
        <Field label="Année" htmlFor="c-y">
          <Input id="c-y" type="number" className="w-28" value={y} onChange={(e) => setY(Number(e.target.value))} />
        </Field>
        <Field label="Trimestre" htmlFor="c-q">
          <Select id="c-q" className="w-32" value={qt} onChange={(e) => setQt(Number(e.target.value))}>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                T{n}
              </option>
            ))}
          </Select>
        </Field>
        <Button
          variant="outline"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await download(`/paie/declarations/cnss/${y}/${qt}`);
            } catch (e) {
              toast.error(e instanceof Error ? e.message : 'Erreur');
            } finally {
              setBusy(false);
            }
          }}
        >
          <Download /> Télécharger
        </Button>
      </CardBody>
    </Card>
  );
}

export default function PeriodsPage() {
  return <Suspense><PeriodsView /></Suspense>;
}

function PeriodsView() {
  const selected = useSearchParams().get('mois');
  const initial = selected && /^\d{4}-(0[1-9]|1[0-2])$/.test(selected) ? selected : currentMonth();
  return <PeriodsList key={initial} initial={initial} />;
}

function PeriodsList({ initial }: { initial: string }) {
  const { can } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['periods'], queryFn: () => api<PeriodSummary[]>('/paie/periods') });
  const [month, setMonth] = useState(initial);
  const existing = list.data?.find((p) => p.month === month);
  const create = useMutation({
    mutationFn: () => post<Period>('/paie/periods', { month }),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: ['periods'] });
      void qc.invalidateQueries({ queryKey: ['pay-dashboard'] });
      router.push(`/paie/periodes/${p.id}`);
    },
  });
  return (
    <>
      <PageHeader title="Périodes de paie" description="Saisie des variables → calcul → préparation → approbation par une autre personne. Une paie approuvée est figée et part vers EasyCompta." />
      <div className="space-y-5">
        {can('periods.prepare') && (
          <Card>
            <CardBody>
              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  if (existing) router.push('/paie/periodes/' + existing.id);
                  else if (month && list.data) create.mutate();
                }}
              >
                <Field label="Ouvrir la paie du mois" htmlFor="p-month">
                  <Input required id="p-month" type="month" className="w-48" value={month} onChange={(e) => setMonth(e.target.value)} />
                </Field>
                <Button type="submit" disabled={!month || !list.data} loading={create.isPending}>
                  {existing ? 'Reprendre la paie' : <><Plus /> Créer la paie</>}
                </Button>
                <p className="text-xs text-muted-foreground">Les salariés avec fiche paie sont repris automatiquement, avec le pointage disponible.</p>
                <div className="w-full">
                  <FormError error={create.error} />
                </div>
              </form>
            </CardBody>
          </Card>
        )}
        <Card>
          <QueryState query={list} isEmpty={(d) => !d.length} empty={<EmptyState title="Aucune paie" description="Ouvrez le premier mois ci-dessus." />}>
            {(d) => (
              <Table>
                <THead>
                  <tr>
                    <Th>Mois</Th>
                    <Th>État</Th>
                    <Th className="text-end">Effectif</Th>
                    <Th className="hidden text-end sm:table-cell">Net</Th>
                    <Th className="hidden text-end md:table-cell">Coût employeur</Th>
                  </tr>
                </THead>
                <TBody>
                  {d.map((p) => (
                    <Tr key={p.id} className="cursor-pointer" onClick={() => router.push(`/paie/periodes/${p.id}`)}>
                      <Td>
                        <Link href={`/paie/periodes/${p.id}`} className="font-semibold capitalize hover:underline">
                          {monthLabel(p.month)}
                        </Link>
                        <p className="text-xs text-muted-foreground">{p.bareme}</p>
                      </Td>
                      <Td>
                        <div className="flex flex-wrap gap-1">
                          <PeriodStatusBadge status={p.status} />
                          <ComptaBadge status={p.comptaStatus} />
                        </div>
                      </Td>
                      <Td className="text-end tabular-nums">{p.headcount || '—'}</Td>
                      <Td className="hidden text-end tabular-nums sm:table-cell">{p.status === 'DRAFT' ? '—' : dt(p.net)}</Td>
                      <Td className="hidden text-end tabular-nums md:table-cell">{p.status === 'DRAFT' ? '—' : dt(p.employerCost)}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
          </QueryState>
        </Card>
        {can('exports.read') && <CnssExport />}
      </div>
    </>
  );
}
