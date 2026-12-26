'use client';

import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Fingerprint, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { PayrollLink } from '@/components/shell/monthly-links';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { EmptyState, Loading, QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { currentMonth, fmtDate, fmtDateTime, monthLabel, n2, shiftMonth } from '@/lib/format';
import type { PointageMonth } from '@/lib/pointage-types';
import { useAuth } from '@/providers/auth';

function PointageMonthView() {
  const router = useRouter();
  const sp = useSearchParams();
  const month = /^\d{4}-\d{2}$/.test(sp.get('mois') ?? '') ? sp.get('mois')! : currentMonth();
  const { can } = useAuth();
  const [q, setQ] = useState('');

  const data = useQuery({ queryKey: ['pointage-month', month], queryFn: () => api<PointageMonth>(`/pointage/mois?month=${month}`), refetchInterval: 60_000 });
  const go = (m: string) => router.replace(`/pointage?mois=${m}`);

  return (
    <>
      <PageHeader
        title="Pointage"
        description="Jours travaillés, absences et heures supplémentaires calculés à partir de la pointeuse ZKTeco. La paie du mois les reprend toute seule."
        actions={
          <div className="flex flex-wrap items-center gap-1">
            <PayrollLink month={month} />
            <Button variant="outline" size="sm" aria-label="Mois précédent" onClick={() => go(shiftMonth(month, -1))}>
              <ChevronLeft />
            </Button>
            <input type="month" aria-label="Mois" className="h-9 rounded-lg border border-border bg-surface px-2 text-sm" value={month} onChange={(e) => e.target.value && go(e.target.value)} />
            <Button variant="outline" size="sm" aria-label="Mois suivant" onClick={() => go(shiftMonth(month, 1))}>
              <ChevronRight />
            </Button>
          </div>
        }
      />
      <QueryState query={data}>
        {(d) => (
          <MonthBody initial={sp.get('vue') === 'incomplets' ? 'incomplete' : 'all'} d={d} q={q} setQ={setQ} canManage={can('pointage.manage')} />
        )}
      </QueryState>
    </>
  );
}

function MonthBody({
  initial,
  d,
  q,
  setQ,
  canManage,
}: {
  initial: string;
  d: PointageMonth;
  q: string;
  setQ: (s: string) => void;
  canManage: boolean;
}) {
  const [view, setView] = useState(initial);
  const [team, setTeam] = useState('');
  const teams = [...new Set(d.rows.flatMap((r) => r.teamCode ? [r.teamCode] : []))].sort();
  const selectedTeam = teams.includes(team) ? team : '';
  const incomplete = d.rows.filter((r) => r.incompleteDays > 0).length;
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return d.rows.filter((r) => (!selectedTeam || r.teamCode === selectedTeam) &&
      (view === 'all' || (view === 'missing' && !r.covered) || (view === 'incomplete' && r.incompleteDays > 0) || (view === 'absences' && Number(r.absenceDays) > 0)) && (!s || r.displayName.toLowerCase().includes(s) || r.matricule.toLowerCase().includes(s) || r.effectivePin === s));
  }, [d.rows, q, selectedTeam, view]);
  const covered = d.rows.filter((r) => r.covered).length;
  const active = d.clocks.filter((c) => c.isActive);
  const pending = d.clocks.filter((c) => !c.isActive);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs font-semibold uppercase text-muted-foreground">Pointeuses</p>
          {active.length === 0 ? (
            <p className="mt-1 text-sm">Aucune pointeuse autorisée.</p>
          ) : (
            <ul className="mt-1 space-y-1 text-sm">
              {active.map((c) => (
                <li key={c.id} className="flex items-center gap-2">
                  <span className={`size-2 rounded-full ${c.online ? 'bg-success' : 'bg-danger'}`} aria-hidden />
                  <span className="font-medium">{c.label}</span>
                  <span className="text-muted-foreground">{c.online ? `en ligne · ${c.punchesToday} passage(s) aujourd’hui` : `hors ligne depuis ${fmtDateTime(c.lastSeenAt)}`}</span>
                </li>
              ))}
            </ul>
          )}
          {pending.length > 0 && (
            <Link href="/pointage/pointeuses" className="mt-2 inline-flex">
              <Badge tone="warning">{pending.length} pointeuse(s) à autoriser</Badge>
            </Link>
          )}
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold uppercase text-muted-foreground">Salariés suivis</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {covered} <span className="text-base font-normal text-muted-foreground">/ {d.rows.length}</span>
          </p>
          <p className="text-xs text-muted-foreground">Les autres gardent la saisie de la paie ou le pointage EasyAgri.</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold uppercase text-muted-foreground">Calcul</p>
          <p className="mt-1 text-sm">
            Absences comptées jusqu’au <strong>{fmtDate(d.asOf)}</strong>. Heures sup à 125 % au-delà de{' '}
            {d.settings.overtimeMode === 'SEMAINE' ? `${d.settings.weeklyHours} h par semaine` : `${d.settings.dailyHours} h par jour`} ; repos et jours fériés à 150 %.
          </p>
          {canManage && (
            <Link className="text-sm text-secondary hover:underline" href="/pointage/pointeuses#reglages">
              Modifier les règles
            </Link>
          )}
        </Card>
      </div>

      {d.unknownPins.length > 0 && (
        <Card className="flex gap-3 border-warning p-4 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <div>
            <p className="font-semibold">Numéros de la pointeuse sans salarié : {d.unknownPins.map((p) => `${p.pin} (${p.count})`).join(', ')}</p>
            <p className="text-muted-foreground">
              Ces passages ne comptent pour personne. Ouvrez le salarié concerné et saisissez son numéro de pointeuse : ses passages déjà reçus lui seront rattachés.
            </p>
          </div>
        </Card>
      )}

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-3 text-sm">
          <span className="font-semibold capitalize">{monthLabel(d.month)}</span>
          <Input className="h-8 w-56" placeholder="Nom, matricule ou n° pointeuse" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
          <Select aria-label="Équipe" className="w-52" value={selectedTeam} onChange={(ev) => setTeam(ev.target.value)}>
            <option value="">Toutes les équipes</option>
            {teams.map((t) => <option key={t}>{t}</option>)}
          </Select>
          <Select aria-label="Filtrer les pointages" className="w-52" value={view} onChange={(ev) => setView(ev.target.value)}>
            <option value="all">Tous les pointages</option>
            <option value="incomplete">Incomplets ({incomplete})</option>
            <option value="missing">Sans pointage ({d.rows.length - covered})</option>
            <option value="absences">Avec absence</option>
          </Select>
          <span className="tabular-nums text-muted-foreground">{rows.length} / {d.rows.length}</span>
          {canManage && <Link className="font-medium text-secondary hover:underline" href="/pointage/pointeuses">Pointeuses</Link>}
        </div>
        {rows.length === 0 ? (
          <EmptyState title="Aucun salarié" description="Aucun salarié ne correspond à la recherche." />
        ) : (
          <Table>
            <THead>
              <tr>
                <Th>Salarié</Th>
                <Th className="hidden md:table-cell">N° pointeuse</Th>
                <Th className="text-end">Jours</Th>
                <Th className="text-end">Absences</Th>
                <Th className="hidden text-end md:table-cell">Heures</Th>
                <Th className="text-end">HS 125 %</Th>
                <Th className="text-end">HS 150 %</Th>
                <Th />
              </tr>
            </THead>
            <TBody>
              {rows.map((r) => (
                <Tr key={r.employeeId}>
                  <Td>
                    <Link className="font-semibold hover:underline" href={`/pointage/${r.employeeId}?mois=${d.month}`}>
                      {r.displayName}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {r.matricule}
                      {r.teamCode ? ` · ${r.teamCode}` : ''}
                    </p>
                  </Td>
                  <Td className="hidden tabular-nums md:table-cell">
                    {r.effectivePin ?? '—'}
                    {r.effectivePin && !r.clockPin && <span className="ms-1 text-xs text-muted-foreground">(matricule)</span>}
                  </Td>
                  {r.covered ? (
                    <>
                      <Td className="text-end tabular-nums">{n2(r.daysWorked)}</Td>
                      <Td className={`text-end tabular-nums ${Number(r.absenceDays) > 0 ? 'font-semibold text-danger' : ''}`}>{n2(r.absenceDays)}</Td>
                      <Td className="hidden text-end tabular-nums md:table-cell">{n2(r.hoursWorked)}</Td>
                      <Td className="text-end tabular-nums">{n2(r.overtimeNormal)}</Td>
                      <Td className="text-end tabular-nums">{n2(r.overtimeSpecial)}</Td>
                      <Td className="text-end">{r.incompleteDays > 0 && <Badge tone="warning">{r.incompleteDays} pointage(s) incomplet(s)</Badge>}</Td>
                    </>
                  ) : (
                    <Td colSpan={6} className="text-sm text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <Fingerprint className="size-4" aria-hidden /> Jamais passé à la pointeuse
                      </span>
                    </Td>
                  )}
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

export default function PointagePage() {
  return (
    <Suspense fallback={<Loading />}>
      <PointageMonthView />
    </Suspense>
  );
}
