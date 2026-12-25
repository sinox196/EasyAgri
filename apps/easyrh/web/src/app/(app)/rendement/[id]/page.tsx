'use client';

import { computeRendementLine, RENDEMENT_KIND_LABELS, type Extra, type LineData, type SheetData } from '@easy/rh-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Minus, Plus, RotateCcw, Save, Send, Trash2, UserPlus, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/input';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { SheetStatusBadge } from '@/components/ui/status';
import { api, del, post, put } from '@/lib/api';
import { dt, fmtDateTime, monthLabel } from '@/lib/format';
import type { Activity, Sheet, Worker } from '@/lib/paie-types';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth';

/** Saisie à la française : « 63,5 » → « 63.5 » ; vide → ''. */
const norm = (v: string) => v.trim().replace(/\s/g, '').replace(',', '.');
const isNum = (v: string) => /^\d+(\.\d+)?$/.test(v);

/** Ligne en cours de saisie : tout en texte, convertie à l'enregistrement. */
interface Draft {
  employeeId: string;
  matricule: string;
  displayName: string;
  teamCode: string | null;
  weeks: Record<number, { value: string; note: string }>;
  presenceDays: string;
  note: string;
  /** % de prime saisi (vide : note × % par point). */
  pct: string;
  answers: Record<string, number>;
  extras: Extra[];
  comment: string;
  /** Montant et erreur calculés par le serveur à la dernière sauvegarde. */
  serverAmount: string | null;
  serverError: string | null;
}

function toDraft(l: Sheet['lines'][number]): Draft {
  return {
    employeeId: l.employeeId,
    matricule: l.matricule,
    displayName: l.displayName,
    teamCode: l.teamCode,
    weeks: Object.fromEntries(l.data.weeks.map((w) => [w.week, { value: w.value.replace('.', ','), note: w.note.replace('.', ',') }])),
    presenceDays: l.data.presenceDays === '0' ? '' : l.data.presenceDays.replace('.', ','),
    note: l.data.note === '0' ? '' : l.data.note.replace('.', ','),
    pct: l.data.pct ? l.data.pct.replace('.', ',') : '',
    answers: l.data.answers,
    extras: l.data.extras,
    comment: l.data.comment ?? '',
    serverAmount: l.amount,
    serverError: l.error,
  };
}

function lineData(d: Draft, weeks: number[]): LineData {
  return {
    weeks: weeks
      .map((w) => ({ week: w, value: norm(d.weeks[w]?.value ?? ''), note: norm(d.weeks[w]?.note ?? '') }))
      .filter((w) => w.value !== '')
      .map((w) => ({ ...w, note: w.note || '0' })),
    presenceDays: norm(d.presenceDays) || '0',
    note: norm(d.note) || '0',
    pct: norm(d.pct) || null,
    answers: d.answers,
    extras: d.extras,
    comment: d.comment.trim() || null,
  };
}

/** Contrôle local avant envoi au serveur : message lisible pour le chef. */
function inputError(d: Draft, weeks: number[]): string | null {
  for (const w of weeks) {
    const c = d.weeks[w];
    if (!c) continue;
    const v = norm(c.value);
    const n = norm(c.note);
    if (v && !isNum(v)) return `S${w} : cadence invalide`;
    if (n && (!isNum(n) || Number(n) > 10)) return `S${w} : note entre 0 et 10`;
    if (!v && n) return `S${w} : cadence manquante`;
  }
  const p = norm(d.presenceDays);
  if (p && (!isNum(p) || Number(p) > 31)) return 'jours de présence invalides';
  const n = norm(d.note);
  if (n && (!isNum(n) || Number(n) > 10)) return 'note entre 0 et 10';
  const pc = norm(d.pct);
  if (pc && (!/^\d{1,3}(\.\d{1,4})?$/.test(pc) || Number(pc) > 100)) return '% de prime entre 0 et 100';
  return null;
}

export default function SheetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useQuery({ queryKey: ['rendement-sheet', id], queryFn: () => api<Sheet>(`/rendement/sheets/${id}`) });
  return (
    <>
      <Link href={q.data ? `/rendement?mois=${q.data.month}` : '/rendement'} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Rendement du mois
      </Link>
      <QueryState query={q}>{(s) => <SheetEditor key={`${s.id}-${s.status}`} sheet={s} />}</QueryState>
    </>
  );
}

function SheetEditor({ sheet }: { sheet: Sheet }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const router = useRouter();
  const a: Activity = sheet.activity;
  const kind = a.kind;
  const p = a.params;
  const readOnly = sheet.status !== 'DRAFT' || !can('rendement.write');

  const [goals, setGoals] = useState<Record<number, string>>(() => Object.fromEntries(sheet.data.weeks.map((w) => [w.week, w.goal.replace('.', ',')])));
  const [weekCount, setWeekCount] = useState(() => Math.max(4, ...sheet.data.weeks.map((w) => w.week), ...sheet.lines.flatMap((l) => l.data.weeks.map((w) => w.week))));
  const [rows, setRows] = useState<Draft[]>(() => sheet.lines.map(toDraft));
  const [dirty, setDirty] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [extrasFor, setExtrasFor] = useState<string | null>(null);
  const [returnOpen, setReturnOpen] = useState(false);
  const [reason, setReason] = useState('');
  const weeks = useMemo(() => Array.from({ length: weekCount }, (_, i) => i + 1), [weekCount]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const sheetData: SheetData = useMemo(
    () => ({ weeks: weeks.filter((w) => isNum(norm(goals[w] ?? ''))).map((w) => ({ week: w, goal: norm(goals[w]) })) }),
    [goals, weeks],
  );
  const showPresence = kind === 'NOTE_JOURS' || (kind === 'HEBDO' && Number(p.presencePerDay) > 0);

  /** Montant affiché : calcul local immédiat ; si le salaire de base est nécessaire, celui du serveur. */
  const preview = (d: Draft): { amount: string | null; error: string | null; pending: boolean } => {
    const bad = inputError(d, weeks);
    if (bad) return { amount: null, error: bad, pending: false };
    try {
      return { amount: computeRendementLine(kind, p, sheetData, lineData(d, weeks), null).amount, error: null, pending: false };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/salaire de base/.test(msg)) return dirty ? { amount: null, error: null, pending: true } : { amount: d.serverAmount, error: d.serverError, pending: false };
      return { amount: null, error: msg, pending: false };
    }
  };
  const previews = rows.map(preview);
  const total = previews.reduce((t, x) => t + (x.amount ? Number(x.amount) : 0), 0);
  const errors = previews.filter((x) => x.error).length;

  const edit = (employeeId: string, fn: (d: Draft) => Draft) => {
    setRows((rs) => rs.map((r) => (r.employeeId === employeeId ? fn(r) : r)));
    setDirty(true);
  };

  const done = (s: Sheet) => {
    qc.setQueryData(['rendement-sheet', s.id], s);
    void qc.invalidateQueries({ queryKey: ['rendement-sheets', s.month] });
    void qc.invalidateQueries({ queryKey: ['period'] });
  };
  const save = useMutation({
    mutationFn: async () => {
      const bad = rows.map((r) => [r, inputError(r, weeks)] as const).find(([, e]) => e);
      if (bad) throw new Error(`${bad[0].displayName} : ${bad[1]}`);
      const g = weeks.find((w) => goals[w] && !isNum(norm(goals[w])));
      if (g) throw new Error(`Objectif de la semaine ${g} invalide`);
      if (kind === 'HEBDO') await put<Sheet>(`/rendement/sheets/${sheet.id}`, { data: sheetData });
      return put<Sheet>(`/rendement/sheets/${sheet.id}/lines`, { lines: rows.map((r) => ({ employeeId: r.employeeId, data: lineData(r, weeks) })) });
    },
    onSuccess: (s) => {
      setRows(s.lines.map(toDraft));
      setDirty(false);
      done(s);
      toast.success('Fiche enregistrée');
    },
  });
  const submit = useMutation({
    mutationFn: async () => {
      if (dirty) await save.mutateAsync();
      return post<Sheet>(`/rendement/sheets/${sheet.id}/submit`);
    },
    onSuccess: (s) => {
      done(s);
      toast.success('Fiche envoyée à la paie');
    },
  });
  const giveBack = useMutation({
    mutationFn: () => post<Sheet>(`/rendement/sheets/${sheet.id}/return`, { reason }),
    onSuccess: (s) => {
      setReturnOpen(false);
      done(s);
      toast.success('Fiche renvoyée au chef de production');
    },
  });
  const remove = useMutation({
    mutationFn: () => del(`/rendement/sheets/${sheet.id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['rendement-sheets', sheet.month] });
      router.replace(`/rendement?mois=${sheet.month}`);
    },
  });
  const busy = save.isPending || submit.isPending || giveBack.isPending || remove.isPending;
  const extrasRow = rows.find((r) => r.employeeId === extrasFor);

  const cell = 'h-9 px-1.5 text-end tabular-nums';
  return (
    <>
      <PageHeader
        title={`${a.label} · ${monthLabel(sheet.month)}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <SheetStatusBadge status={sheet.status} />
            <span>{RENDEMENT_KIND_LABELS[kind]}</span>
            {sheet.submittedAt && (
              <span>
                · envoyée par {sheet.submittedBy ?? '—'} le {fmtDateTime(sheet.submittedAt)}
              </span>
            )}
          </span>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {!readOnly && (
              <>
                <Button variant="outline" onClick={() => setAddOpen(true)} disabled={busy}>
                  <UserPlus /> Ajouter des ouvriers
                </Button>
                <Button variant="outline" loading={save.isPending} disabled={busy || !dirty} onClick={() => save.mutate()}>
                  <Save /> Enregistrer
                </Button>
                <Button
                  loading={submit.isPending}
                  disabled={busy || !rows.length || errors > 0}
                  title={errors ? 'Corrigez les lignes en erreur' : undefined}
                  onClick={() => confirm(`Envoyer la fiche « ${a.label} » de ${monthLabel(sheet.month)} à la paie ? Elle ne pourra plus être modifiée, sauf renvoi par la paie.`) && submit.mutate()}
                >
                  <Send /> Envoyer à la paie
                </Button>
              </>
            )}
            {sheet.status === 'SUBMITTED' && can('rendement.review') && (
              <Button variant="outline" disabled={busy} onClick={() => setReturnOpen(true)}>
                <RotateCcw /> Renvoyer au chef
              </Button>
            )}
          </div>
        }
      />
      <div className="space-y-4">
        {sheet.returnReason && sheet.status === 'DRAFT' && (
          <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">Renvoyée par la paie : {sheet.returnReason}</p>
        )}
        <FormError error={save.error ?? submit.error ?? giveBack.error ?? remove.error} />

        {kind === 'HEBDO' && (
          <Card>
            <CardHeader
              title="Objectif de chaque semaine"
              description={`« But de semaine » en ${p.unitLabel}. Bonus = (cadence − objectif) ÷ objectif × ${p.hoursFactor} h × coefficient de la note × ${p.hourlyRate.replace('.', ',')} DT.`}
            />
            <CardBody className="flex flex-wrap items-end gap-3">
              {weeks.map((w) => (
                <Field key={w} label={`Semaine ${w}`} htmlFor={`g-${w}`} className="w-28">
                  <Input
                    id={`g-${w}`}
                    className="text-end tabular-nums"
                    inputMode="decimal"
                    disabled={readOnly}
                    value={goals[w] ?? ''}
                    onChange={(e) => {
                      setGoals({ ...goals, [w]: e.target.value });
                      setDirty(true);
                    }}
                  />
                </Field>
              ))}
              {!readOnly && (
                <div className="flex gap-1 pb-0.5">
                  <Button size="sm" variant="ghost" disabled={weekCount >= 6} onClick={() => setWeekCount(weekCount + 1)} aria-label="Ajouter une semaine">
                    <Plus />
                  </Button>
                  <Button size="sm" variant="ghost" disabled={weekCount <= 1} onClick={() => setWeekCount(weekCount - 1)} aria-label="Retirer la dernière semaine">
                    <Minus />
                  </Button>
                </div>
              )}
              <p className="w-full text-xs text-muted-foreground">Notes : 5 et moins → 0 % · 6 → 60 % · 7 → 85 % · 8 → 110 % · 9 → 120 % · 10 → 150 %.</p>
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader
            title={`${rows.length} ouvrier(s)`}
            description={
              kind === 'NOTE_JOURS'
                ? `Prime = note × ${p.pctPerPoint.replace('.', ',')} % (ou le % saisi) × jours × ${p.dailyBase === 'FIXE' ? `${p.dailyAmount.replace('.', ',')} DT` : 'salaire de base ÷ 26'}.`
                : kind === 'CRITERES'
                  ? `Prime = points obtenus × ${p.salaryPct} % du salaire de base (calculée par le logiciel : le salaire n’est pas affiché).`
                  : 'Laissez la cadence vide pour une semaine non travaillée.'
            }
            actions={
              <div className="text-end">
                <p className="text-xs text-muted-foreground">Total de la fiche</p>
                <p className="text-lg font-bold tabular-nums">{dt(total)}</p>
                {errors > 0 && <Badge tone="danger">{errors} ligne(s) en erreur</Badge>}
              </div>
            }
          />
          {rows.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-xs text-muted-foreground">
                  <tr>
                    <th className="sticky start-0 z-10 bg-muted px-3 py-2 text-start font-semibold">Ouvrier</th>
                    {kind === 'HEBDO' &&
                      weeks.map((w) => (
                        <th key={w} className="px-1 py-2 text-center font-semibold" colSpan={2}>
                          S{w}
                          <span className="block font-normal">cadence · note</span>
                        </th>
                      ))}
                    {showPresence && <th className="px-1 py-2 text-end font-semibold">Jours</th>}
                    {kind === 'NOTE_JOURS' && <th className="px-1 py-2 text-end font-semibold">Note /10</th>}
                    {kind === 'NOTE_JOURS' && (
                      <th className="px-1 py-2 text-end font-semibold" title="Vide : note × % par point. À remplir seulement si le % décidé est différent.">
                        % prime
                        <span className="block font-normal">si différent</span>
                      </th>
                    )}
                    {kind === 'CRITERES' &&
                      p.criteria.map((c) => (
                        <th key={c.code} className="max-w-28 px-1 py-2 text-center font-semibold" title={c.label}>
                          <span className="line-clamp-2">{c.label}</span>
                          <span className="block font-normal">{Math.round(Number(c.weight) * 100)} %</span>
                        </th>
                      ))}
                    <th className="px-1 py-2 text-end font-semibold">Autres</th>
                    <th className="px-3 py-2 text-end font-semibold">Prime</th>
                    {!readOnly && <th />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((r, i) => {
                    const pv = previews[i];
                    const extrasTotal = r.extras.reduce((t, x) => t + Number(x.qty) * Number(x.rate), 0);
                    return (
                      <tr key={r.employeeId} className="hover:bg-muted/40">
                        <td className="sticky start-0 z-10 bg-surface px-3 py-1.5">
                          <p className="font-medium">{r.displayName}</p>
                          <p className="font-mono text-xs text-muted-foreground">
                            {r.matricule}
                            {r.teamCode ? ` · ${r.teamCode}` : ''}
                          </p>
                        </td>
                        {kind === 'HEBDO' &&
                          weeks.flatMap((w) => [
                            <td key={`${w}v`} className="py-1.5 ps-1">
                              <Input
                                aria-label={`Cadence semaine ${w} — ${r.displayName}`}
                                className={cn(cell, 'w-20')}
                                inputMode="decimal"
                                disabled={readOnly}
                                value={r.weeks[w]?.value ?? ''}
                                onChange={(e) => edit(r.employeeId, (d) => ({ ...d, weeks: { ...d.weeks, [w]: { value: e.target.value, note: d.weeks[w]?.note ?? '' } } }))}
                              />
                            </td>,
                            <td key={`${w}n`} className="py-1.5 pe-1">
                              <Input
                                aria-label={`Note semaine ${w} — ${r.displayName}`}
                                className={cn(cell, 'w-12')}
                                inputMode="decimal"
                                disabled={readOnly}
                                value={r.weeks[w]?.note ?? ''}
                                onChange={(e) => edit(r.employeeId, (d) => ({ ...d, weeks: { ...d.weeks, [w]: { value: d.weeks[w]?.value ?? '', note: e.target.value } } }))}
                              />
                            </td>,
                          ])}
                        {showPresence && (
                          <td className="px-1 py-1.5">
                            <Input
                              aria-label={`Jours de présence — ${r.displayName}`}
                              className={cn(cell, 'ms-auto w-14')}
                              inputMode="decimal"
                              disabled={readOnly}
                              value={r.presenceDays}
                              onChange={(e) => edit(r.employeeId, (d) => ({ ...d, presenceDays: e.target.value }))}
                            />
                          </td>
                        )}
                        {kind === 'NOTE_JOURS' && (
                          <td className="px-1 py-1.5">
                            <Input
                              aria-label={`Note — ${r.displayName}`}
                              className={cn(cell, 'ms-auto w-14')}
                              inputMode="decimal"
                              disabled={readOnly}
                              value={r.note}
                              onChange={(e) => edit(r.employeeId, (d) => ({ ...d, note: e.target.value }))}
                            />
                          </td>
                        )}
                        {kind === 'NOTE_JOURS' && (
                          <td className="px-1 py-1.5">
                            <Input
                              aria-label={`% de prime — ${r.displayName}`}
                              className={cn(cell, 'ms-auto w-16')}
                              inputMode="decimal"
                              disabled={readOnly}
                              placeholder={isNum(norm(r.note)) && norm(r.note) ? String(Math.round(Number(norm(r.note)) * Number(p.pctPerPoint) * 1000) / 1000).replace('.', ',') : ''}
                              value={r.pct}
                              onChange={(e) => edit(r.employeeId, (d) => ({ ...d, pct: e.target.value }))}
                            />
                          </td>
                        )}
                        {kind === 'CRITERES' &&
                          p.criteria.map((c) => (
                            <td key={c.code} className="px-1 py-1.5 text-center">
                              {c.scale === 'OUI_NON' ? (
                                <input
                                  type="checkbox"
                                  aria-label={`${c.label} — ${r.displayName}`}
                                  className="size-5 accent-emerald-600"
                                  disabled={readOnly}
                                  checked={(r.answers[c.code] ?? 0) >= 1}
                                  onChange={(e) => edit(r.employeeId, (d) => ({ ...d, answers: { ...d.answers, [c.code]: e.target.checked ? 1 : 0 } }))}
                                />
                              ) : (
                                <Select
                                  aria-label={`${c.label} — ${r.displayName}`}
                                  className="h-9 w-16 px-1"
                                  disabled={readOnly}
                                  value={r.answers[c.code] ?? 0}
                                  onChange={(e) => edit(r.employeeId, (d) => ({ ...d, answers: { ...d.answers, [c.code]: Number(e.target.value) } }))}
                                >
                                  {[0, 1, 2, 3, 4, 5].map((n) => (
                                    <option key={n} value={n}>
                                      {n}
                                    </option>
                                  ))}
                                </Select>
                              )}
                            </td>
                          ))}
                        <td className="px-1 py-1.5 text-end">
                          <Button size="sm" variant="ghost" disabled={readOnly && !r.extras.length} onClick={() => setExtrasFor(r.employeeId)} title={r.extras.map((x) => `${x.label} : ${x.qty} × ${x.rate}`).join('\n')}>
                            {r.extras.length ? dt(extrasTotal, false) : readOnly ? '—' : '+'}
                          </Button>
                        </td>
                        <td className="px-3 py-1.5 text-end tabular-nums">
                          {pv.error ? (
                            <span className="inline-flex items-center gap-1 text-xs text-danger" title={pv.error}>
                              <AlertTriangle className="size-4" /> {pv.error}
                            </span>
                          ) : pv.pending ? (
                            <span className="text-xs text-muted-foreground">à l’enregistrement</span>
                          ) : (
                            <span className="font-semibold">{dt(pv.amount, false)}</span>
                          )}
                        </td>
                        {!readOnly && (
                          <td className="pe-2">
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`Retirer ${r.displayName}`}
                              onClick={() => {
                                setRows(rows.filter((x) => x.employeeId !== r.employeeId));
                                setDirty(true);
                              }}
                            >
                              <X />
                            </Button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="Aucun ouvrier dans la fiche"
              description={readOnly ? undefined : 'Ajoutez les ouvriers concernés (une équipe entière en un clic).'}
              action={
                !readOnly && (
                  <Button onClick={() => setAddOpen(true)}>
                    <UserPlus /> Ajouter des ouvriers
                  </Button>
                )
              }
            />
          )}
        </Card>

        {sheet.status === 'DRAFT' && can('rendement.write') && !dirty && (
          <div className="flex justify-end">
            <Button variant="ghost" className="text-danger" disabled={busy} onClick={() => confirm('Supprimer cette fiche et toutes ses lignes ?') && remove.mutate()}>
              <Trash2 /> Supprimer la fiche
            </Button>
          </div>
        )}
      </div>

      {addOpen && (
        <AddWorkers
          already={new Set(rows.map((r) => r.employeeId))}
          onClose={() => setAddOpen(false)}
          onAdd={(ws) => {
            setRows([
              ...rows,
              ...ws.map<Draft>((w) => ({
                employeeId: w.id,
                matricule: w.matricule,
                displayName: w.displayName,
                teamCode: w.teamCode,
                weeks: {},
                presenceDays: '',
                note: '',
                pct: '',
                answers: {},
                extras: [],
                comment: '',
                serverAmount: null,
                serverError: null,
              })),
            ]);
            setDirty(true);
            setAddOpen(false);
          }}
        />
      )}

      {extrasRow && (
        <ExtrasDialog
          name={extrasRow.displayName}
          readOnly={readOnly}
          extras={extrasRow.extras}
          comment={extrasRow.comment}
          onClose={() => setExtrasFor(null)}
          onSave={(extras, comment) => {
            edit(extrasRow.employeeId, (d) => ({ ...d, extras, comment }));
            setExtrasFor(null);
          }}
        />
      )}

      <Dialog
        open={returnOpen}
        onOpenChange={setReturnOpen}
        title="Renvoyer la fiche au chef de production"
        description="La fiche sort de la paie du mois et redevient modifiable. Le motif est affiché au chef."
        footer={
          <Button variant="danger" disabled={!reason.trim()} loading={giveBack.isPending} onClick={() => giveBack.mutate()}>
            Renvoyer
          </Button>
        }
      >
        <Field label="Motif" htmlFor="ret-reason" required>
          <Textarea id="ret-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </Dialog>
    </>
  );
}

function AddWorkers({ already, onClose, onAdd }: { already: Set<string>; onClose: () => void; onAdd: (w: Worker[]) => void }) {
  const q = useQuery({ queryKey: ['rendement-workers'], queryFn: () => api<Worker[]>('/rendement/employees') });
  const [search, setSearch] = useState('');
  const [team, setTeam] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const all = (q.data ?? []).filter((w) => !already.has(w.id));
  const teams = [...new Set(all.map((w) => w.teamCode).filter((t): t is string => !!t))].sort();
  const s = search.trim().toLowerCase();
  const shown = all.filter((w) => (!team || w.teamCode === team) && (!s || w.displayName.toLowerCase().includes(s) || w.matricule.toLowerCase().includes(s)));
  const toggle = (id: string, on: boolean) => {
    const n = new Set(picked);
    if (on) n.add(id);
    else n.delete(id);
    setPicked(n);
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title="Ajouter des ouvriers"
      description="Seuls le nom, le matricule et l’équipe sont visibles ici."
      footer={
        <Button disabled={!picked.size} onClick={() => onAdd(all.filter((w) => picked.has(w.id)))}>
          Ajouter {picked.size || ''}
        </Button>
      }
    >
      <div className="mb-3 flex flex-wrap gap-2">
        <Input className="min-w-48 flex-1" placeholder="Nom ou matricule" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher" />
        <Select className="w-44" value={team} onChange={(e) => setTeam(e.target.value)} aria-label="Équipe">
          <option value="">Toutes les équipes</option>
          {teams.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>
        <Button variant="outline" disabled={!shown.length} onClick={() => setPicked(new Set([...picked, ...shown.map((w) => w.id)]))}>
          Tout cocher ({shown.length})
        </Button>
      </div>
      <QueryState query={q}>
        {() =>
          shown.length ? (
            <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border">
              {shown.map((w) => (
                <li key={w.id} className="px-3 py-2">
                  <Checkbox
                    label={
                      <span>
                        {w.displayName} <span className="font-mono text-xs text-muted-foreground">{w.matricule}{w.teamCode ? ` · ${w.teamCode}` : ''}</span>
                      </span>
                    }
                    checked={picked.has(w.id)}
                    onChange={(e) => toggle(w.id, e.target.checked)}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Aucun ouvrier à ajouter.</p>
          )
        }
      </QueryState>
    </Dialog>
  );
}

function ExtrasDialog({
  name,
  readOnly,
  extras,
  comment,
  onClose,
  onSave,
}: {
  name: string;
  readOnly: boolean;
  extras: Extra[];
  comment: string;
  onClose: () => void;
  onSave: (e: Extra[], comment: string) => void;
}) {
  const [list, setList] = useState(() => extras.map((x) => ({ label: x.label, qty: x.qty.replace('.', ','), rate: x.rate.replace('.', ',') })));
  const [note, setNote] = useState(comment);
  const bad = list.some((x) => !x.label.trim() || !isNum(norm(x.qty)) || !/^\d+(\.\d{1,3})?$/.test(norm(x.rate)));
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={`Autres montants · ${name}`}
      description="Jours de traitement, majoration, prime de risque, autre prime… Montant = nombre × taux."
      footer={
        !readOnly && (
          <Button disabled={bad} onClick={() => onSave(list.map((x) => ({ label: x.label.trim(), qty: norm(x.qty), rate: norm(x.rate) })), note)}>
            Valider
          </Button>
        )
      }
    >
      <div className="space-y-2">
        {list.map((x, i) => (
          <div key={i} className="grid grid-cols-[1fr_5rem_6rem_auto] items-end gap-2">
            <Field label={i === 0 ? 'Libellé' : ''} htmlFor={`x-l-${i}`}>
              <Input id={`x-l-${i}`} disabled={readOnly} value={x.label} onChange={(e) => setList(list.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} />
            </Field>
            <Field label={i === 0 ? 'Nombre' : ''} htmlFor={`x-q-${i}`}>
              <Input id={`x-q-${i}`} className="text-end" inputMode="decimal" disabled={readOnly} value={x.qty} onChange={(e) => setList(list.map((y, j) => (j === i ? { ...y, qty: e.target.value } : y)))} />
            </Field>
            <Field label={i === 0 ? 'Taux (DT)' : ''} htmlFor={`x-r-${i}`}>
              <Input id={`x-r-${i}`} className="text-end" inputMode="decimal" disabled={readOnly} value={x.rate} onChange={(e) => setList(list.map((y, j) => (j === i ? { ...y, rate: e.target.value } : y)))} />
            </Field>
            {!readOnly && (
              <Button variant="ghost" aria-label="Retirer" onClick={() => setList(list.filter((_, j) => j !== i))}>
                <X />
              </Button>
            )}
          </div>
        ))}
        {!readOnly && list.length < 10 && (
          <Button variant="outline" size="sm" onClick={() => setList([...list, { label: '', qty: '1', rate: '' }])}>
            <Plus /> Ajouter une ligne
          </Button>
        )}
        <Field label="Commentaire" htmlFor="x-comment">
          <Input id="x-comment" maxLength={200} disabled={readOnly} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
