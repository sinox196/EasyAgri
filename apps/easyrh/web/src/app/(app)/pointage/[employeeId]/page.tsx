'use client';

import { DAY_STATUS_LABELS, type DayStatus } from '@easy/rh-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { toast } from 'sonner';
import { PayrollLink } from '@/components/shell/monthly-links';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { FormError, Loading, QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, put } from '@/lib/api';
import { currentMonth, monthLabel, n2, shiftMonth } from '@/lib/format';
import type { PointageEmployee } from '@/lib/pointage-types';
import { useAuth } from '@/providers/auth';

const WEEKDAYS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
const TONE: Record<DayStatus, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  PRESENT: 'success',
  INCOMPLET: 'warning',
  ABSENT: 'danger',
  REPOS: 'neutral',
  FERIE: 'info',
  A_VENIR: 'neutral',
  HORS_CONTRAT: 'neutral',
  NON_SUIVI: 'neutral',
};
const hm = (min: number) => (min ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : '—');

function Detail() {
  const { employeeId } = useParams<{ employeeId: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const month = /^\d{4}-\d{2}$/.test(sp.get('mois') ?? '') ? sp.get('mois')! : currentMonth();
  const { can } = useAuth();
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ['pointage-employee', employeeId, month], queryFn: () => api<PointageEmployee>(`/pointage/salaries/${employeeId}?month=${month}`) });
  const [pin, setPin] = useState<string | null>(null);
  const savePin = useMutation({
    mutationFn: (clockPin: string) => put<{ punchesRelinked: number }>(`/pointage/salaries/${employeeId}/numero`, { clockPin: clockPin.trim() || null }),
    onSuccess: (r) => {
      toast.success(r.punchesRelinked ? `Numéro enregistré : ${r.punchesRelinked} passage(s) rattaché(s).` : 'Numéro enregistré.');
      setPin(null);
      void qc.invalidateQueries({ queryKey: ['pointage-employee'] });
      void qc.invalidateQueries({ queryKey: ['pointage-month'] });
    },
  });
  const go = (m: string) => router.replace(`/pointage/${employeeId}?mois=${m}`);

  return (
    <QueryState query={data}>
      {(d) => {
        const f = d.figures;
        return (
          <>
            <PageHeader
              title={d.displayName}
              description={`${d.matricule} · pointage de ${monthLabel(month)}`}
              actions={
                <div className="flex flex-wrap items-center gap-1">
                  <PayrollLink month={month} />
                  <Button asChild variant="ghost" size="sm">
                    <Link href={`/pointage?mois=${month}`}>
                      <ArrowLeft /> Pointage
                    </Link>
                  </Button>
                  <Button variant="outline" size="sm" aria-label="Mois précédent" onClick={() => go(shiftMonth(month, -1))}>
                    <ChevronLeft />
                  </Button>
                  <Button variant="outline" size="sm" aria-label="Mois suivant" onClick={() => go(shiftMonth(month, 1))}>
                    <ChevronRight />
                  </Button>
                </div>
              }
            />
            <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
              <Card>
                <Table>
                  <THead>
                    <tr>
                      <Th>Jour</Th>
                      <Th>État</Th>
                      <Th>Passages</Th>
                      <Th className="text-end">Travaillé</Th>
                      <Th className="text-end">À 150 %</Th>
                    </tr>
                  </THead>
                  <TBody>
                    {f?.days.map((x) => (
                      <Tr key={x.date} className={x.kind !== 'TRAVAIL' ? 'bg-muted/30' : undefined}>
                        <Td className="whitespace-nowrap tabular-nums">
                          {WEEKDAYS[x.weekday]} {x.date.slice(8)}
                        </Td>
                        <Td>
                          <Badge tone={TONE[x.status]}>{DAY_STATUS_LABELS[x.status]}</Badge>
                        </Td>
                        <Td className="tabular-nums text-sm">{x.punches.length ? x.punches.join(' · ') : '—'}</Td>
                        <Td className="text-end tabular-nums">{hm(x.minutes)}</Td>
                        <Td className="text-end tabular-nums">{hm(x.specialMinutes)}</Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
              </Card>
              <div className="space-y-4">
                <Card className="space-y-2 p-4 text-sm">
                  <p className="text-xs font-semibold uppercase text-muted-foreground">Envoyé à la paie</p>
                  {d.covered && f ? (
                    <dl className="grid grid-cols-[1fr_auto] gap-y-1 tabular-nums">
                      <dt>Jours travaillés</dt>
                      <dd className="text-end font-semibold">{n2(f.daysWorked)}</dd>
                      <dt>Absences</dt>
                      <dd className="text-end font-semibold">{n2(f.absenceDays)}</dd>
                      <dt>Heures travaillées</dt>
                      <dd className="text-end">{n2(f.hoursWorked)}</dd>
                      <dt>Heures sup 125 %</dt>
                      <dd className="text-end font-semibold">{n2(f.overtimeNormal)}</dd>
                      <dt>Heures sup 150 %</dt>
                      <dd className="text-end font-semibold">{n2(f.overtimeSpecial)}</dd>
                    </dl>
                  ) : (
                    <p className="text-muted-foreground">Ce salarié n’est jamais passé à la pointeuse : la paie garde la saisie manuelle ou le pointage EasyAgri.</p>
                  )}
                  {f && f.incompleteDays > 0 && (
                    <p className="text-amber-700 dark:text-warning">
                      {f.incompleteDays} jour(s) avec un passage manquant : compté(s) comme journée normale, sans heures sup. Vérifiez avec le chef d’équipe.
                    </p>
                  )}
                </Card>
                {f && f.weeks.length > 0 && (
                  <Card className="p-4 text-sm">
                    <p className="mb-2 text-xs font-semibold uppercase text-muted-foreground">Semaines</p>
                    <ul className="space-y-1 tabular-nums">
                      {f.weeks.map((w) => (
                        <li key={w.monday} className="flex justify-between">
                          <span>du lun. {w.monday.slice(8)}/{w.monday.slice(5, 7)}</span>
                          <span>
                            {hm(w.minutes)} / {hm(w.thresholdMinutes)}
                            {w.overtimeMinutes > 0 && <strong className="ms-1">+{hm(w.overtimeMinutes)}</strong>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}
                <Card className="space-y-2 p-4 text-sm">
                  <p className="text-xs font-semibold uppercase text-muted-foreground">Numéro dans la pointeuse</p>
                  <p>
                    Actuel : <strong className="tabular-nums">{d.effectivePin ?? 'aucun'}</strong>
                    {!d.clockPin && d.effectivePin && <span className="text-muted-foreground"> (tiré du matricule)</span>}
                  </p>
                  {can('pointage.manage') && (
                    <form
                      className="space-y-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        savePin.mutate(pin ?? d.clockPin ?? '');
                      }}
                    >
                      <Field label="N° saisi sur la pointeuse" hint="Laissez vide pour reprendre le matricule sans les zéros.">
                        <Input inputMode="numeric" value={pin ?? d.clockPin ?? ''} onChange={(e) => setPin(e.target.value)} maxLength={20} />
                      </Field>
                      <FormError error={savePin.error} />
                      <Button size="sm" type="submit" loading={savePin.isPending} disabled={pin === null}>
                        Enregistrer
                      </Button>
                    </form>
                  )}
                </Card>
              </div>
            </div>
          </>
        );
      }}
    </QueryState>
  );
}

export default function PointageEmployeePage() {
  return (
    <Suspense fallback={<Loading />}>
      <Detail />
    </Suspense>
  );
}
