'use client';

import { variablesInputSchema, PAY_MODE_LABELS, type PayItem, type PayVariables } from '@easy/rh-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UsersRound, AlertTriangle, Calculator, CheckCheck, Download, FileText, Fingerprint, Printer, RefreshCw, RotateCcw, Save, ShieldCheck, Tractor } from 'lucide-react';
import Link from 'next/link';
import { memo, use, useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { GroupEntry, type Change } from '@/components/paie/group-entry';
import { InlineProfile } from '@/components/paie/inline-profile';
import type { PointageMonth } from '@/lib/pointage-types';
import { ItemsDialog } from '@/components/paie/items-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { ComptaBadge, PeriodStatusBadge, SheetStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError, download, post, put } from '@/lib/api';
import { dt, fmtDate, fmtDateTime, monthLabel } from '@/lib/format';
import type { Period, PeriodRow } from '@/lib/paie-types';
import { useAuth } from '@/providers/auth';

type NumKey = 'daysWorked' | 'hoursWorked' | 'absenceDays' | 'overtimeNormal' | 'overtimeSpecial' | 'advance';
const COLS: { key: NumKey; label: string; title: string }[] = [
  { key: 'daysWorked', label: 'Jours', title: 'Jours travaillés' },
  { key: 'hoursWorked', label: 'Heures', title: 'Heures travaillées' },
  { key: 'absenceDays', label: 'Abs.', title: 'Jours d’absence non payés (mensuels)' },
  { key: 'overtimeNormal', label: 'HS 25 %', title: 'Heures supplémentaires normales (+25 %)' },
  { key: 'overtimeSpecial', label: 'HS 50 %', title: 'Heures de nuit, repos, fériés (+50 %)' },
  { key: 'advance', label: 'Avance', title: 'Avance sur salaire à retenir (DT)' },
];

const norm = (v: string) => v.trim().replace(',', '.') || '0';
const same = (a: PayVariables, b: PayVariables) => COLS.every((c) => Number(norm(a[c.key])) === Number(norm(b[c.key]))) && JSON.stringify(a.items) === JSON.stringify(b.items);

type Draft = { base: PayVariables; value: PayVariables; source: PeriodRow['source']; name: string };
type Drafts = Record<string, Draft>;
function payload(v: PayVariables) {
  return variablesInputSchema.safeParse({
    ...Object.fromEntries(COLS.map((c) => [c.key, norm(v[c.key])])),
    items: v.items,
  });
}

const VariablesRow = memo(function VariablesRow({ periodId, row, editable, canSlip, draft, onChange, locked, issue }: {
  periodId: string;
  row: PeriodRow;
  editable: boolean;
  canSlip: boolean;
  draft?: Draft;
  onChange: (r: PeriodRow, v: PayVariables | null) => void;
  locked: boolean;
  issue?: string;
}) {
  const [itemsOpen, setItemsOpen] = useState(false);
  const [typing, setTyping] = useState<{ key: string; value: string } | null>(null);
  const v = draft?.value ?? row.variables;
  const dirty = !!draft;
  const setV = (next: PayVariables) => onChange(row, next);
  const itemsTotal = v.items.reduce((a, x) => a + Number(x.amount || 0), 0);
  return (
    <Tr className={dirty ? 'bg-amber-50/60 dark:bg-amber-950/20' : undefined}>
      <Td className="min-w-44 max-w-60 break-words sm:sticky sm:start-0 sm:z-10 sm:bg-surface">
        <p className="font-semibold leading-tight">{row.displayName}</p>
        <p className="text-xs text-muted-foreground">
          <span className="font-mono">{row.matricule}</span> · {row.payMode ? PAY_MODE_LABELS[row.payMode] : '—'} · {row.cnssRegime}
          {row.source === 'EASYAGRI' && (
            <span className="ms-1 inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-400" title="Jours et heures repris du pointage EasyAgri">
              <Tractor className="size-3" /> EasyAgri
            </span>
          )}
          {row.source === 'POINTEUSE' && (
            <span className="ms-1 inline-flex items-center gap-0.5 text-sky-700 dark:text-sky-400" title="Jours, absences et heures sup repris de la pointeuse ZKTeco (mis à jour à chaque calcul)">
              <Fingerprint className="size-3" /> Pointeuse
            </span>
          )}
        </p>
        {issue && <p className="mt-1 text-xs font-medium text-amber-700 dark:text-warning">{issue}</p>}
        {row.payslip?.warnings.map((warning, i) => <p key={i} className="mt-1 text-xs text-amber-700 dark:text-warning">{warning}</p>)}
      </Td>
      {COLS.map((c) => (
        <Td key={c.key} className="px-1.5 py-2">
          {editable ? (
            <Input
              aria-label={`${c.title} — ${row.displayName}`}
              className={`h-9 scroll-mt-44 scroll-ms-64 px-1.5 text-end tabular-nums ${c.key === 'advance' ? 'w-24' : 'w-20'}`}
              inputMode="decimal"
              disabled={locked}
              data-variable={c.key}
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                const tr = e.currentTarget.closest('tr');
                const next = e.shiftKey ? tr?.previousElementSibling : tr?.nextElementSibling;
                next?.querySelector<HTMLInputElement>('[data-variable="' + c.key + '"]')?.focus();
              }}
              value={typing?.key === c.key ? typing.value : v[c.key]}
              onBlur={() => setTyping(null)}
              onChange={(e) => {
                setTyping({ key: c.key, value: e.target.value });
                setV({ ...v, [c.key]: e.target.value });
              }}
            />
          ) : (
            <span className="block text-end tabular-nums">{Number(v[c.key]) ? v[c.key] : '—'}</span>
          )}
        </Td>
      ))}
      <Td className="px-1.5 py-2">
        <Button size="sm" variant="ghost" disabled={locked || (!editable && !v.items.length)} onClick={() => setItemsOpen(true)} title={v.items.map((x) => `${x.label} : ${x.amount}`).join('\n')}>
          {v.items.length ? `${v.items.length} · ${dt(String(itemsTotal), false)}` : editable ? '+ prime' : '—'}
        </Button>
      </Td>
      <Td className="px-1.5 text-end tabular-nums">{row.rendement && Number(row.rendement) ? dt(row.rendement, false) : '—'}</Td>
      <Td className="text-end tabular-nums">
        {!dirty && row.payslip ? (
          <span className="inline-flex items-center gap-1">
            {row.payslip.warnings.length > 0 && (
              <span title={row.payslip.warnings.join('\n')}>
                <AlertTriangle className="size-4 text-amber-600" />
              </span>
            )}
            <span className="font-semibold">{dt(row.payslip.net, false)}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </Td>
      <Td className="text-end">
        {dirty ? (
          <Button variant="ghost" size="sm" disabled={locked} aria-label={'Annuler la saisie de ' + row.displayName} onClick={() => onChange(row, null)}>
            <RotateCcw /> Annuler
          </Button>
        ) : row.payslip && canSlip ? (
          <Link href={`/paie/periodes/${periodId}/bulletin/${row.employeeId}`} className="inline-flex rounded-md p-2 hover:bg-muted" aria-label={`Bulletin de ${row.displayName}`}>
            <FileText className="size-4" />
          </Link>
        ) : null}
      </Td>
      {itemsOpen && <ItemsDialog
        open={itemsOpen}
        name={row.displayName}
        items={v.items}
        onClose={() => setItemsOpen(false)}
        onSave={(items: PayItem[]) => {
          if (editable && !locked) setV({ ...v, items });
          setItemsOpen(false);
        }}
      />}
    </Tr>
  );
});

const STEPS = [
  { s: 'DRAFT', label: 'Variables' },
  { s: 'CALCULATED', label: 'Calcul' },
  { s: 'PREPARED', label: 'Préparation' },
  { s: 'APPROVED', label: 'Approbation' },
] as const;

function Stepper({ status }: { status: Period['status'] }) {
  const idx = STEPS.findIndex((x) => x.s === status);
  return (
    <ol className="flex flex-wrap gap-2 text-sm">
      {STEPS.map((st, i) => (
        <li
          key={st.s}
          className={`flex items-center gap-2 rounded-full border px-3 py-1 ${
            i < idx || status === 'APPROVED' ? 'border-success/40 bg-success-soft text-success' : i === idx ? 'border-sky-400 bg-sky-50 font-semibold text-sky-800 dark:bg-sky-950 dark:text-sky-300' : 'border-border text-muted-foreground'
          }`}
        >
          <span className="tabular-nums">{i + 1}</span> {st.label}
        </li>
      ))}
    </ol>
  );
}

export default function PeriodPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <PeriodEditor key={id} id={id} />;
}

function PeriodEditor({ id }: { id: string }) {
  const [drafts, setDrafts] = useState<Drafts>({});
  const [groupOpen, setGroupOpen] = useState(false);
  const [profileId, setProfileId] = useState('');
  const [search, setSearch] = useState('');
  const [team, setTeam] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const dirtyCount = Object.keys(drafts).length;
  const onChange = useCallback((r: PeriodRow, value: PayVariables | null) => {
    setSaveError('');
    setDrafts((current) => {
      const copy = { ...current };
      const base = copy[r.employeeId]?.base ?? r.variables;
      const source = copy[r.employeeId]?.source ?? r.source;
      if (!value || same(base, value)) delete copy[r.employeeId];
      else copy[r.employeeId] = { base, value, source, name: r.displayName };
      return copy;
    });
  }, []);

  useEffect(() => {
    if (!dirtyCount && !saving) return;
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = true; }
    function guard(e: MouseEvent) {
      if (!(e.target instanceof Element) || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (!e.target.closest('a[href],button[data-logout]')) return;
      if (saving || !confirm('Quitter la paie et perdre les modifications non enregistrées ?')) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', guard, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', guard, true);
    };
  }, [dirtyCount, saving]);
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['period', id], refetchOnWindowFocus: !dirtyCount && !saving, refetchOnReconnect: !dirtyCount && !saving, queryFn: () => api<Period>(`/paie/periods/${id}`) });
  const month = q.data?.month;
  const pointage = useQuery({
    queryKey: ['pointage-month', month],
    queryFn: () => api<PointageMonth>('/pointage/mois?month=' + month),
    enabled: !!month && can('pointage.read') && can('periods.prepare') && ['DRAFT', 'CALCULATED'].includes(q.data?.status ?? ''),
  });
  const [calcErrors, setCalcErrors] = useState<{ employeeId: string; displayName: string; message: string }[]>([]);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [dl, setDl] = useState<string | null>(null);

  const setPeriod = (p: Period) => {
    qc.setQueryData(['period', id], p);
    void qc.invalidateQueries({ queryKey: ['periods'] });
    void qc.invalidateQueries({ queryKey: ['pay-dashboard'] });
  };
  const applyGroup = (changes: Change[]) => {
    setDrafts((current) => {
      const next = { ...current };
      for (const { row, value } of changes) {
        const existing = current[row.employeeId];
        const base = existing?.base ?? row.variables;
        if (same(value, base)) delete next[row.employeeId];
        else next[row.employeeId] = { base, value, source: existing?.source ?? row.source, name: row.displayName };
      }
      return next;
    });
    setSaveError('');
    setSearch('');
    setTeam('');
    setFilter('changed');
    setPage(0);
    setGroupOpen(false);
    toast.success(changes.length + ' ligne(s) ajoutée(s) au brouillon. Vérifiez avant de sauvegarder.');
  };

  const saveAll = async (calculate = false) => {
    if (saving || !dirtyCount) return;
    setSaving(true);
    setSaveError('');
    const left = { ...drafts };
    let name = '';
    try {
      const edits = Object.entries(drafts).map(([employeeId, edit]) => {
        const parsed = payload(edit.value);
        if (!parsed.success) throw new Error(edit.name + ' · ' + parsed.error.issues.map((i) => i.path.join('.') + ' : ' + i.message).join(', '));
        return { employeeId, edit, data: parsed.data };
      });
      await qc.cancelQueries({ queryKey: ['period', id] });
      let latest = await api<Period>('/paie/periods/' + id);
      const check = (employeeId: string, edit: Draft) => {
        const line = latest.rows.find((r) => r.employeeId === employeeId);
        if (!line || !['DRAFT', 'CALCULATED'].includes(latest.status) || line.source !== edit.source || !same(line.variables, edit.base))
          throw new Error('Données modifiées pour ' + edit.name + '. Vérifiez la période avant de reprendre.');
      };
      if (latest.status !== q.data?.status || latest.calculatedAt !== q.data?.calculatedAt)
        throw new Error('La période a changé. Actualisez-la avant de reprendre.');
      for (const { employeeId, edit } of edits) check(employeeId, edit);
      // Plafonner aussi la taille pour les salariés ayant de nombreuses primes.
      let cursor = 0;
      while (cursor < edits.length) {
        const batch: { employeeId: string; revision: string; variables: PayVariables }[] = [];
        let bytes = 0;
        if (latest.revision) {
          for (const next of edits.slice(cursor, cursor + 200)) {
            check(next.employeeId, next.edit);
            const revision = latest.rows.find(r => r.employeeId === next.employeeId)?.revision;
            if (!revision) break;
            const item = { employeeId: next.employeeId, revision, variables: next.data };
            bytes += new TextEncoder().encode(JSON.stringify(item)).length + 1;
            if (bytes > 85000) break;
            batch.push(item);
          }
        }
        if (batch.length) {
          name = '';
          latest = await put<Period>('/paie/periods/' + id + '/variables', { revision: latest.revision, rows: batch });
          for (const r of batch) delete left[r.employeeId];
          cursor += batch.length;
        } else {
          // Ancienne API pendant une mise à jour progressive.
          const { employeeId, edit, data } = edits[cursor];
          name = edit.name;
          check(employeeId, edit);
          latest = await put<Period>('/paie/periods/' + id + '/variables/' + employeeId, data);
          delete left[employeeId];
          cursor++;
        }
        qc.setQueryData(['period', id], latest);
      }
      setCalcErrors([]);
      setPeriod(latest);
      if (filter === 'changed') { setFilter('all'); setPage(0); }
      if (calculate) calc.mutate();
      else toast.success(edits.length + ' ligne(s) enregistrée(s). Vous pouvez lancer le calcul.');
    } catch (error) {
      const saved = dirtyCount - Object.keys(left).length;
      if (saved) {
        void qc.invalidateQueries({ queryKey: ['periods'] });
        void qc.invalidateQueries({ queryKey: ['pay-dashboard'] });
      }
      setSaveError(saved + '/' + dirtyCount + ' confirmée(s). ' + (name ? name + ' · ' : '') + (error instanceof Error ? error.message : 'Vérifiez les lignes restantes.'));
    } finally {
      setDrafts(left);
      setSaving(false);
    }
  };
  const useAction = (path: string, ok: string, body: unknown = {}) =>
    useMutation({
      mutationFn: () => post<Period>(`/paie/periods/${id}/${path}`, body),
      onSuccess: (p) => {
        setCalcErrors([]);
        setPeriod(p);
        toast.success(ok);
      },
      onError: (e) => {
        if (e instanceof ApiError && e.code === 'CALCULATION_ERRORS' && Array.isArray(e.details)) setCalcErrors(e.details as typeof calcErrors);
        toast.error(e.message);
      },
    });
  const calc = useAction('calculate', 'Bulletins calculés');
  const prepare = useAction('prepare', 'Paie préparée : en attente d’approbation');
  const approve = useAction('approve', 'Paie approuvée et envoyée à EasyCompta');
  const reopen = useMutation({
    mutationFn: () => post<Period>(`/paie/periods/${id}/reopen`, { reason }),
    onSuccess: (p) => {
      setPeriod(p);
      setReopenOpen(false);
      setReason('');
      toast.success('Paie rouverte');
    },
  });
  const importWork = useMutation({
    mutationFn: () => post<{ added: number; imported: number }>(`/paie/periods/${id}/import-work`),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['period', id] });
      void qc.invalidateQueries({ queryKey: ['periods'] });
      void qc.invalidateQueries({ queryKey: ['pay-dashboard'] });
      toast.success(`${r.added} salarié(s) ajouté(s), ${r.imported} pointage(s) actualisé(s)`);
    },
    onError: (e) => toast.error('Actualisation impossible. Relancez « Actualiser les salariés ». ' + e.message),
  });
  const dlFile = async (path: string) => {
    setDl(path);
    try {
      await download(path);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erreur');
    } finally {
      setDl(null);
    }
  };

  const totals = useMemo(() => {
    const rows = q.data?.rows ?? [];
    const withSlip = rows.filter((r) => r.payslip);
    const warn = withSlip.filter((r) => r.payslip!.warnings.length).length;
    return { n: rows.length, slips: withSlip.length, warn };
  }, [q.data]);

  return (
    <>

      <QueryState query={q}>
        {(p) => {
          const editable = can('periods.prepare') && (p.status === 'DRAFT' || p.status === 'CALCULATED');
          const locked = saving || calc.isPending || prepare.isPending || approve.isPending || importWork.isPending || reopen.isPending;
          const busy = locked || dirtyCount > 0;
          const issues = new Map<string, string>();
          if (editable) {
            const clockRows = new Map(pointage.data?.rows.map(r => [r.employeeId, r]));
            for (const r of p.rows) {
              const v = drafts[r.employeeId]?.value ?? r.variables;
              const clock = clockRows.get(r.employeeId);
              if (clock?.incompleteDays) issues.set(r.employeeId, clock.incompleteDays + ' jour(s) incomplet(s) à la pointeuse');
              else if ((r.payMode === 'JOURNALIER' && !Number(norm(v.daysWorked))) || (r.payMode === 'HORAIRE' && !Number(norm(v.hoursWorked)))) {
                issues.set(r.employeeId, r.payMode === 'JOURNALIER' ? 'Aucun jour saisi' : 'Aucune heure saisie');
              }
            }
          }
          const needsReview = (r: PeriodRow) => issues.has(r.employeeId) || !!r.payslip?.warnings.length || calcErrors.some(e => e.employeeId === r.employeeId);
          const reviewCount = p.rows.filter(needsReview).length;
          const teams = [...new Set(p.rows.flatMap((r) => r.teamCode ? [r.teamCode] : []))].sort();
          const needle = search.trim().toLocaleLowerCase('fr');
          const filtered = p.rows.filter((r) =>
            (!needle || [r.displayName, r.matricule, r.teamCode, ...r.siteCodes].join(' ').toLocaleLowerCase('fr').includes(needle)) &&
            (!team || r.teamCode === team) &&
            (filter === 'all' || (filter === 'warnings' && needsReview(r)) ||
              (filter === 'changed' && drafts[r.employeeId]) || filter === r.source));
          const last = Math.max(0, Math.ceil(filtered.length / 50) - 1);
          const current = Math.min(last, page);
          const visible = filtered.slice(current * 50, (current + 1) * 50);
          return (
            <>
              <PageHeader
                actions={<>
                  {can('pointage.read') && <Button variant="outline" size="sm" asChild><Link href={'/pointage?mois=' + p.month}>Pointage du mois</Link></Button>}
                  {can('rendement.read') && <Button variant="outline" size="sm" asChild><Link href={'/rendement?mois=' + p.month}>Rendement du mois</Link></Button>}
                </>}
                title={`Paie de ${monthLabel(p.month)}`}
                description={
                  <span className="flex flex-wrap items-center gap-2">
                    <PeriodStatusBadge status={p.status} />
                    <ComptaBadge status={p.comptaStatus} />
                    <span>
                      Barème : {p.bareme} (en vigueur depuis le {fmtDate(p.baremeEffectiveFrom)})
                    </span>
                  </span>
                }
              />
              <div className="space-y-5">
                <Card>
                  <CardBody className="space-y-4">
                    <Stepper status={p.status} />
                    {p.status !== 'DRAFT' && <div className="grid gap-3 text-sm sm:grid-cols-3">
                      <div>
                        <p className="text-muted-foreground">Net à payer</p>
                        <p className="text-xl font-bold tabular-nums">{dt(p.net)}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Brut</p>
                        <p className="text-xl font-bold tabular-nums">{dt(p.gross)}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Coût employeur</p>
                        <p className="text-xl font-bold tabular-nums">{dt(p.employerCost)}</p>
                      </div>
                    </div>}
                    <div className="space-y-1 text-xs text-muted-foreground empty:hidden">
                      {p.preparedAt && (
                        <p>
                          Préparée par <strong>{p.preparedBy ?? '—'}</strong> le {fmtDateTime(p.preparedAt)}
                        </p>
                      )}
                      {p.approvedAt && (
                        <p>
                          Approuvée par <strong>{p.approvedBy ?? '—'}</strong> le {fmtDateTime(p.approvedAt)} — figée, envoyée à EasyCompta, EasyAgri et EasyBI (totaux et coûts par équipe uniquement).
                        </p>
                      )}
                      {p.comptaStatus === 'REJECTED' && <p className="text-danger">Motif du rejet comptable : {p.comptaReason}</p>}
                      {p.comptaNumber && <p>Pièce comptable : {p.comptaNumber}</p>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {editable && (
                        <>
                          <Button variant="outline" loading={importWork.isPending} disabled={busy} onClick={() => importWork.mutate()}>
                            <RefreshCw /> Actualiser les salariés
                          </Button>
                          <Button loading={calc.isPending} disabled={busy} onClick={() => calc.mutate()}>
                            <Calculator /> {p.status === 'CALCULATED' ? 'Recalculer' : 'Calculer les bulletins'}
                          </Button>
                        </>
                      )}
                      {p.status === 'CALCULATED' && can('periods.prepare') && (
                        <Button variant="secondary" loading={prepare.isPending} disabled={busy} onClick={() => prepare.mutate()}>
                          <CheckCheck /> Préparer (1re validation)
                        </Button>
                      )}
                      {p.status === 'PREPARED' && can('periods.approve') && (
                        <Button
                          variant="secondary"
                          loading={approve.isPending}
                          disabled={busy || p.preparedById === me?.id}
                          title={p.preparedById === me?.id ? 'Une autre personne doit approuver' : undefined}
                          onClick={() => confirm(`Approuver la paie de ${monthLabel(p.month)} ? Elle sera figée et transmise à EasyCompta.`) && approve.mutate()}
                        >
                          <ShieldCheck /> Approuver (2e validation)
                        </Button>
                      )}
                      {(p.status === 'PREPARED' || p.status === 'CALCULATED') && can('periods.prepare') && (
                        <Button variant="ghost" disabled={busy} onClick={() => setReopenOpen(true)}>
                          <RotateCcw /> Rouvrir
                        </Button>
                      )}
                      {!busy && p.status !== 'DRAFT' && can('payslips.read') && (
                        <Button asChild variant="outline">
                          <Link href={`/paie/periodes/${id}/bulletins`}>
                            <Printer /> Imprimer les bulletins
                          </Link>
                        </Button>
                      )}
                      {!busy && p.status !== 'DRAFT' && can('exports.read') && (
                        <Button variant="outline" loading={dl === `/paie/periods/${id}/export/livre`} onClick={() => dlFile(`/paie/periods/${id}/export/livre`)}>
                          <Download /> Livre de paie
                        </Button>
                      )}
                      {p.status === 'APPROVED' && can('exports.read') && (
                        <Button variant="outline" loading={dl === `/paie/periods/${id}/export/virements`} onClick={() => dlFile(`/paie/periods/${id}/export/virements`)}>
                          <Download /> Ordre de virement
                        </Button>
                      )}
                    </div>
                    {p.status === 'PREPARED' && p.preparedById === me?.id && (
                      <p className="text-sm text-muted-foreground">Vous avez préparé cette paie : une autre personne (direction ou administrateur paie) doit l’approuver.</p>
                    )}
                  </CardBody>
                </Card>

                {calcErrors.length > 0 && (
                  <Card className="border-danger/40">
                    <CardHeader title="Calcul impossible pour :" />
                    <CardBody>
                      <ul className="space-y-1 text-sm">
                        {calcErrors.map((e) => (
                          <li key={e.employeeId}>
                            {can('profiles.read') ? <Link className="font-semibold underline" href={`/paie/salaries/${e.employeeId}`}>
                              {e.displayName}
                            </Link> : e.displayName}{' '}
                            — {e.message}
                          </li>
                        ))}
                      </ul>
                    </CardBody>
                  </Card>
                )}

                {p.rendementSheets.length > 0 && (
                  <details className="rounded-xl border border-border bg-surface px-4 py-3 text-sm">
                    <summary className="cursor-pointer font-medium">
                      Rendement · {p.rendementSheets.filter((sh) => sh.status === 'SUBMITTED').length}/{p.rendementSheets.length} fiche(s) envoyée(s)
                      {p.rendementSheets.some((sh) => sh.status !== 'SUBMITTED') &&
                        <span className="ms-2 text-amber-700 dark:text-warning">Brouillons exclus de la paie</span>}
                    </summary>
                    <ul className="mt-2 grid gap-2 md:grid-cols-2">
                      {p.rendementSheets.map((sh) => (
                        <li key={sh.id} className="flex items-center justify-between gap-2 rounded-lg border border-border p-2">
                          <span>
                            {can('rendement.read') ? <Link href={'/rendement/' + sh.id} className="underline">{sh.activity}</Link> : sh.activity}
                            {' · '}{sh.lines} employé(s) · {dt(sh.total)}
                          </span>
                          <SheetStatusBadge status={sh.status} />
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

                {p.missingProfiles.length > 0 && p.status !== 'APPROVED' && (
                  <Card className="border-amber-300 bg-amber-50 dark:bg-amber-950/30">
                    <CardBody className="text-sm">
                      <p className="mb-2 flex items-center gap-2 font-semibold">
                        <AlertTriangle className="size-4 text-amber-600" /> {p.missingProfiles.length} salarié(s) sans fiche paie, absents de cette paie :
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {p.missingProfiles.map((m) => (
                          !can('profiles.read') ? <span key={m.id}>{m.displayName}</span> : editable && can('profiles.write') ? (
                            <Button key={m.id} size="sm" variant="outline" disabled={busy} onClick={() => setProfileId(m.id)}>Compléter · {m.displayName}</Button>
                          ) : <Link key={m.id} href={`/paie/salaries/${m.id}`} className="rounded-full border border-amber-300 bg-surface px-3 py-1 hover:bg-muted">
                            {m.displayName}
                          </Link>
                        ))}
                      </div>
                      <p className="mt-2 text-xs text-muted-foreground">{dirtyCount ? "Enregistrez les variables avant de compléter une fiche." : "Vérifiez les fiches avant de calculer les bulletins."}</p>
                    </CardBody>
                  </Card>
                )}

                <Card>
                  <CardHeader
                    title="Variables du mois"
                    actions={<div className="flex flex-wrap gap-2">
                      {reviewCount > 0 && <Button size="sm" variant="outline" onClick={() => {setFilter(filter === 'warnings' ? 'all' : 'warnings'); setTeam(''); setSearch(''); setPage(0);}}>
                        <AlertTriangle /> {filter === 'warnings' ? 'Voir tout' : 'À vérifier (' + reviewCount + ')'}
                      </Button>}
                      {editable && p.rows.length > 0 && <Button variant="secondary" size="sm" disabled={locked} onClick={() => setGroupOpen(true)}>
                        <UsersRound /> Saisie groupée · Excel
                      </Button>}
                    </div>}
                    description={
                      <>
                        {totals.n} salarié(s)
                        {totals.slips > 0 && ` · ${totals.slips} bulletin(s)`}
                        {totals.warn > 0 && (
                          <Badge tone="warning" className="ms-2">
                            {totals.warn} à vérifier
                          </Badge>
                        )}
                        {editable && <span className="block">Entrée passe à la ligne suivante. Modifier les jours ou les heures bascule la ligne en saisie manuelle.</span>}
                      </>
                    }
                  />
                  <div className="flex flex-wrap items-center gap-2 border-b border-border p-3 text-sm">
                    <Input aria-label="Rechercher dans la paie" placeholder="Nom, matricule ou site" className="max-w-xs" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
                    <Select aria-label="Équipe" className="w-52" value={team} onChange={(e) => { setTeam(e.target.value); setPage(0); }}>
                      <option value="">Toutes les équipes</option>
                      {teams.map((t) => <option key={t}>{t}</option>)}
                    </Select>
                    <Select aria-label="Filtrer les variables" className="w-48" value={filter} onChange={(e) => { setFilter(e.target.value); setPage(0); }}>
                      <option value="all">Toutes les lignes</option>
                      <option value="warnings">À vérifier</option>
                      <option value="changed">Modifiées ({dirtyCount})</option>
                      <option value="MANUEL">Saisie manuelle</option>
                      <option value="POINTEUSE">Pointeuse</option>
                      <option value="EASYAGRI">EasyAgri</option>
                    </Select>
                    <span className="text-muted-foreground">{filtered.length} / {p.rows.length}</span>
                    {(search || team || filter !== 'all') && <Button variant="ghost" size="sm" onClick={() => {setSearch(''); setTeam(''); setFilter('all'); setPage(0);}}>Effacer les filtres</Button>}
                  </div>
                  {dirtyCount > 0 && (
                    <div className="sticky top-14 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:bg-amber-950">
                      <span>{dirtyCount} modification(s), y compris hors filtre. {p.status === 'CALCULATED' && 'Enregistrer remet la paie en saisie.'}</span>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="ghost" size="sm" disabled={locked} onClick={() => {
                          if (confirm('Annuler toutes les modifications non enregistrées ?')) { setDrafts({}); setSaveError(''); setFilter('all'); void q.refetch(); }
                        }}>Tout annuler</Button>
                        <Button size="sm" disabled={locked || !editable} loading={saving} variant="outline" onClick={() => void saveAll()}><Save /> Enregistrer tout ({dirtyCount})</Button>
                        <Button size="sm" disabled={locked || !editable} onClick={() => void saveAll(true)}><Calculator /> Enregistrer et calculer</Button>
                      </div>
                      {saveError && <p role="alert" className="w-full text-danger">{saveError}</p>}
                    </div>
                  )}
                  {visible.length ? (
                    <Table key={current} scrollClassName="max-h-[65vh]">
                      <THead className="sticky top-0 z-[11] bg-muted">
                        <tr>
                          <Th className="sm:sticky sm:start-0 sm:z-10 sm:bg-muted">Salarié</Th>
                          {COLS.map((c) => (
                            <Th key={c.key} className="px-1.5 text-end" title={c.title}>
                              {c.label}
                            </Th>
                          ))}
                          <Th className="px-1.5">Primes</Th>
                          <Th className="px-1.5 text-end" title="Total des fiches de rendement envoyées à la paie">
                            Rendement
                          </Th>
                          <Th className="text-end">Net</Th>
                          <Th />
                        </tr>
                      </THead>
                      <TBody>
                        {visible.map((r) => (
                          <VariablesRow key={r.employeeId} periodId={id} row={r} editable={editable} canSlip={!busy && can('payslips.read')} draft={drafts[r.employeeId]} issue={issues.get(r.employeeId)} locked={locked} onChange={onChange} />
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <EmptyState title={p.rows.length ? 'Aucune ligne pour ces filtres' : 'Aucun salarié dans cette paie'} />
                  )}
                  {last > 0 && <div className="flex items-center justify-end gap-3 border-t border-border p-3 text-sm">
                    <Button size="sm" variant="outline" disabled={!current} onClick={() => setPage(current - 1)}>Précédent</Button>
                    {current + 1} / {last + 1}
                    <Button size="sm" variant="outline" disabled={current === last} onClick={() => setPage(current + 1)}>Suivant</Button>
                  </div>}
                </Card>
              </div>

              {editable && groupOpen && <GroupEntry rows={p.rows} team={team} month={monthLabel(p.month)}
                current={r => drafts[r.employeeId]?.value ?? r.variables}
                close={() => setGroupOpen(false)} apply={applyGroup} />}
              {editable && profileId && can('profiles.write') && can('profiles.read') && (
                <InlineProfile id={profileId} close={() => setProfileId('')} saved={() => {
                  setProfileId('');
                  importWork.mutate();
                }} />
              )}
              <Dialog
                open={reopenOpen}
                onOpenChange={setReopenOpen}
                title="Rouvrir la paie"
                description="Les bulletins sont supprimés et la paie revient en saisie. Le motif est inscrit au journal."
                footer={
                  <Button variant="danger" disabled={!reason.trim()} loading={reopen.isPending} onClick={() => reopen.mutate()}>
                    Rouvrir
                  </Button>
                }
              >
                <FormError error={reopen.error} />
                <Field label="Motif" htmlFor="r-reason" required>
                  <Textarea id="r-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
                </Field>
              </Dialog>
            </>
          );
        }}
      </QueryState>
    </>
  );
}
