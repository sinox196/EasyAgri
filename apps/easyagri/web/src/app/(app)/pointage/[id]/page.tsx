'use client';

import { ACTIVITIES, ACTIVITY_CODES, type Activity } from '@easy/agri-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, CheckCheck, QrCode, RotateCcw, Save, Trash2, UserPlus, Users } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { ErrorState, FormError, Loading } from '@/components/ui/states';
import { SheetStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError } from '@/lib/api';
import { segmentIssueLabel } from '@/lib/errors';
import { fmtDate, fmtDateTime, kg } from '@/lib/format';
import type { GreenhouseRow, SegmentIssue, Sheet, WorkerRow } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth';

interface Row {
  key: string;
  workerId: string;
  worker: string;
  matricule: string;
  greenhouseId: string;
  activity: Activity;
  hours: string;
  note: string;
}

let k = 0;
const newKey = () => `r${++k}`;

export default function SheetPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ['sheet', id], queryFn: () => api<Sheet>(`/sheets/${id}`) });
  if (q.isLoading) return <Loading rows={8} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return <Editor sheet={q.data} />;
}

function Editor({ sheet }: { sheet: Sheet }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const router = useRouter();
  const editable = sheet.status === 'DRAFT' && can('work.write');
  const toRows = (s: Sheet): Row[] =>
    s.segments.map((x) => ({ key: newKey(), workerId: x.workerId, worker: x.worker, matricule: x.matricule, greenhouseId: x.greenhouseId ?? '', activity: x.activity as Activity, hours: x.hours, note: x.note ?? '' }));
  const [rows, setRows] = useState<Row[]>(() => toRows(sheet));
  const [dirty, setDirty] = useState(false);
  const [issues, setIssues] = useState<SegmentIssue[]>(sheet.issues);
  const [defaults, setDefaults] = useState({ greenhouseId: '', activity: 'RECOLTE' as Activity, hours: '8' });
  const [badge, setBadge] = useState('');
  const [reopen, setReopen] = useState(false);

  useEffect(() => {
    setRows(toRows(sheet));
    setIssues(sheet.issues);
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet.version, sheet.status]);

  const greenhouses = useQuery({ queryKey: ['greenhouses'], queryFn: () => api<GreenhouseRow[]>('/greenhouses') });
  const workers = useQuery({ queryKey: ['workers', 'ACTIVE'], queryFn: () => api<{ items: WorkerRow[]; teams: string[] }>('/workers?status=ACTIVE'), enabled: editable });
  const ghById = useMemo(() => new Map((greenhouses.data ?? []).map((g) => [g.id, g])), [greenhouses.data]);

  const refresh = (s: Sheet) => {
    qc.setQueryData(['sheet', sheet.id], s);
    qc.invalidateQueries({ queryKey: ['sheets'] });
  };

  const save = useMutation({
    mutationFn: () =>
      api<Sheet>(`/sheets/${sheet.id}/segments`, {
        method: 'PUT',
        body: { version: sheet.version, segments: rows.map((r) => ({ workerId: r.workerId, greenhouseId: r.greenhouseId || null, activity: r.activity, hours: r.hours, note: r.note || null })) },
      }),
    onSuccess: (s) => {
      refresh(s);
      toast.success(s.issues.length ? `Enregistrée — ${s.issues.length} point(s) à corriger avant validation` : 'Fiche enregistrée');
    },
  });
  const validate = useMutation({
    mutationFn: () => api<Sheet>(`/sheets/${sheet.id}/validate`, { method: 'POST' }),
    onSuccess: (s) => {
      refresh(s);
      toast.success('Fiche validée : journées transmises à la paie (EasyRH & Paie)');
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'SEGMENT_ERRORS') setIssues(e.details as SegmentIssue[]);
    },
  });
  const remove = useMutation({
    mutationFn: () => api(`/sheets/${sheet.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sheets'] });
      router.replace('/pointage');
    },
  });

  const update = (key: string, patch: Partial<Row>) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setDirty(true);
  };
  const add = (ws: Pick<WorkerRow, 'id' | 'displayName' | 'matricule'>[]) => {
    const fresh = ws.filter((w) => !rows.some((r) => r.workerId === w.id));
    if (!fresh.length) {
      toast.info('Déjà sur la fiche');
      return;
    }
    setRows((rs) => [
      ...rs,
      ...fresh.map((w) => ({ key: newKey(), workerId: w.id, worker: w.displayName, matricule: w.matricule, greenhouseId: defaults.greenhouseId, activity: defaults.activity, hours: defaults.hours, note: '' })),
    ]);
    setDirty(true);
  };
  const split = (r: Row) => {
    const i = rows.findIndex((x) => x.key === r.key);
    setRows((rs) => [...rs.slice(0, i + 1), { ...r, key: newKey(), hours: '1', note: '' }, ...rs.slice(i + 1)]);
    setDirty(true);
  };

  /** Lecteur de QR (douchette) : il tape le contenu du badge puis Entrée. */
  const scan = async () => {
    const token = badge.trim().replace(/^EZRH1:/, '');
    setBadge('');
    if (!token) return;
    try {
      add([await api<WorkerRow>(`/workers/by-badge/${encodeURIComponent(token)}`)]);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Badge illisible');
    }
  };

  const hoursByWorker = new Map<string, number>();
  for (const r of rows) hoursByWorker.set(r.workerId, (hoursByWorker.get(r.workerId) ?? 0) + (Number(r.hours.replace(',', '.')) || 0));
  const total = [...hoursByWorker.values()].reduce((a, b) => a + b, 0);
  const issuesByRow = new Map<number, SegmentIssue[]>();
  if (!dirty) for (const i of issues) issuesByRow.set(i.index, [...(issuesByRow.get(i.index) ?? []), i]);
  const team = sheet.teamCode ? (workers.data?.items ?? []).filter((w) => w.teamCode === sheet.teamCode) : [];

  return (
    <>
      <Link href="/pointage" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Pointage
      </Link>
      <PageHeader
        title={sheet.label}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {fmtDate(sheet.workDate)} {sheet.teamCode && <>· équipe {sheet.teamCode}</>} · <SheetStatusBadge status={sheet.status} />
            {sheet.validatedAt && (
              <span className="text-xs">
                validée par {sheet.validatedBy} le {fmtDateTime(sheet.validatedAt)}
              </span>
            )}
          </span>
        }
        actions={
          <>
            {editable && (
              <>
                <Button variant="outline" loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>
                  <Save /> Enregistrer
                </Button>
                {can('work.validate') && (
                  <Button loading={validate.isPending} disabled={dirty || rows.length === 0} onClick={() => validate.mutate()} title={dirty ? 'Enregistrez d’abord' : undefined}>
                    <CheckCheck /> Valider la journée
                  </Button>
                )}
                {rows.length === 0 && sheet.segments.length === 0 && (
                  <Button variant="ghost" loading={remove.isPending} onClick={() => remove.mutate()}>
                    <Trash2 /> Supprimer
                  </Button>
                )}
              </>
            )}
            {sheet.status === 'VALIDATED' && can('work.validate') && (
              <Button variant="outline" onClick={() => setReopen(true)}>
                <RotateCcw /> Rouvrir pour corriger
              </Button>
            )}
          </>
        }
      />

      <div className="space-y-4">
        <FormError error={save.error ?? (validate.error instanceof ApiError && validate.error.code !== 'SEGMENT_ERRORS' ? validate.error : null)} />
        {!dirty && issues.length > 0 && sheet.status === 'DRAFT' && (
          <Card className="border-danger/30 bg-danger-soft/60">
            <CardBody className="space-y-1 text-sm">
              <p className="flex items-center gap-2 font-semibold text-danger">
                <AlertTriangle className="size-4" /> {issues.length} point(s) bloquent la validation
              </p>
              <ul className="list-disc ps-6 text-danger">
                {issues.map((i, n) => (
                  <li key={n}>{segmentIssueLabel(i)}</li>
                ))}
              </ul>
            </CardBody>
          </Card>
        )}

        {editable && (
          <Card>
            <CardBody className="grid gap-3 md:grid-cols-[1fr_1fr_6rem_1.3fr]">
              <Field label="Serre par défaut" htmlFor="dg">
                <Select id="dg" value={defaults.greenhouseId} onChange={(e) => setDefaults({ ...defaults, greenhouseId: e.target.value })}>
                  <option value="">—</option>
                  {greenhouses.data?.filter((g) => g.active).map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.code} — {g.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Activité par défaut" htmlFor="da">
                <Select id="da" value={defaults.activity} onChange={(e) => setDefaults({ ...defaults, activity: e.target.value as Activity })}>
                  {ACTIVITY_CODES.map((a) => (
                    <option key={a} value={a}>
                      {ACTIVITIES[a].label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Heures" htmlFor="dh">
                <Input id="dh" inputMode="decimal" value={defaults.hours} onChange={(e) => setDefaults({ ...defaults, hours: e.target.value })} />
              </Field>
              <Field label="Badge (douchette QR)" htmlFor="bd" hint="Scanner le badge EasyRH ajoute la personne.">
                <div className="flex gap-2">
                  <Input
                    id="bd"
                    value={badge}
                    placeholder="Scanner…"
                    onChange={(e) => setBadge(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void scan();
                      }
                    }}
                  />
                  <Button variant="outline" size="icon" onClick={() => void scan()} aria-label="Ajouter par badge">
                    <QrCode />
                  </Button>
                </div>
              </Field>
              <div className="flex flex-wrap gap-2 md:col-span-4">
                {team.length > 0 && (
                  <Button variant="outline" size="sm" onClick={() => add(team)}>
                    <Users /> Ajouter l’équipe {sheet.teamCode} ({team.length})
                  </Button>
                )}
                <AddWorker workers={workers.data?.items ?? []} onPick={(w) => add([w])} />
              </div>
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader
            title="Segments de travail"
            description={`${hoursByWorker.size} personne(s) · ${total.toLocaleString('fr-FR')} h au total${dirty ? ' · modifications non enregistrées' : ''}`}
          />
          {rows.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">Aucune ligne. Ajoutez l’équipe, scannez des badges ou choisissez des salariés.</p>
          ) : (
            <Table>
              <THead>
                <tr>
                  <Th>Salarié</Th>
                  <Th>Serre</Th>
                  <Th>Activité</Th>
                  <Th className="w-24 text-end">Heures</Th>
                  {sheet.status === 'VALIDATED' ? <Th className="text-end">Kilos attribués</Th> : <Th className="hidden lg:table-cell">Note</Th>}
                  {editable && <Th className="w-24" />}
                </tr>
              </THead>
              <TBody>
                {rows.map((r, i) => {
                  const rowIssues = issuesByRow.get(i) ?? [];
                  const seg = sheet.segments[i];
                  const dayHours = hoursByWorker.get(r.workerId) ?? 0;
                  return (
                    <Tr key={r.key} className={cn(rowIssues.length > 0 && 'bg-danger-soft/50')}>
                      <Td>
                        <p className="font-medium">{r.worker}</p>
                        <p className="text-xs text-muted-foreground">
                          {r.matricule}
                          {dayHours > 0 && <span className={cn('ms-2', dayHours > 12 && 'font-semibold text-danger')}>{dayHours.toLocaleString('fr-FR')} h ce jour</span>}
                        </p>
                        {rowIssues.map((x, n) => (
                          <p key={n} className="text-xs text-danger">
                            {segmentIssueLabel({ ...x, worker: undefined })}
                          </p>
                        ))}
                      </Td>
                      <Td>
                        {editable ? (
                          <Select aria-label="Serre" className="min-w-28" value={r.greenhouseId} onChange={(e) => update(r.key, { greenhouseId: e.target.value })}>
                            <option value="">—</option>
                            {greenhouses.data?.filter((g) => g.active || g.id === r.greenhouseId).map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.code}
                                {g.harvestBlockedUntil ? ' ⚠ DAR' : ''}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <span>
                            {ghById.get(r.greenhouseId)?.code ?? '—'}
                            {seg?.cycle && <span className="ms-1 text-xs text-muted-foreground">{seg.cycle}</span>}
                          </span>
                        )}
                      </Td>
                      <Td>
                        {editable ? (
                          <Select aria-label="Activité" className="min-w-40" value={r.activity} onChange={(e) => update(r.key, { activity: e.target.value as Activity })}>
                            {ACTIVITY_CODES.map((a) => (
                              <option key={a} value={a}>
                                {ACTIVITIES[a].label}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          ACTIVITIES[r.activity]?.label ?? r.activity
                        )}
                      </Td>
                      <Td className="text-end">
                        {editable ? (
                          <Input aria-label="Heures" inputMode="decimal" className="w-20 text-end" value={r.hours} onChange={(e) => update(r.key, { hours: e.target.value.replace(',', '.') })} />
                        ) : (
                          <span className="tabular-nums">{r.hours.replace('.', ',')}</span>
                        )}
                      </Td>
                      {sheet.status === 'VALIDATED' ? (
                        <Td className="text-end tabular-nums">{seg && Number(seg.netKgAttributed) ? kg(seg.netKgAttributed) : '—'}</Td>
                      ) : (
                        <Td className="hidden lg:table-cell">
                          {editable ? <Input aria-label="Note" value={r.note} onChange={(e) => update(r.key, { note: e.target.value })} /> : r.note}
                        </Td>
                      )}
                      {editable && (
                        <Td className="whitespace-nowrap text-end">
                          <Button variant="ghost" size="sm" onClick={() => split(r)} title="Ajouter un segment (autre serre ou activité)">
                            +
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label="Retirer la ligne"
                            onClick={() => {
                              setRows((rs) => rs.filter((x) => x.key !== r.key));
                              setDirty(true);
                            }}
                          >
                            <Trash2 />
                          </Button>
                        </Td>
                      )}
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
          )}
          {sheet.status === 'VALIDATED' && (
            <p className="border-t border-border p-3 text-xs text-muted-foreground">
              Les kilos de chaque serre et du jour sont répartis entre les cueilleurs au prorata de leurs heures de récolte ; une pesée plus tardive met à jour la répartition et la paie (EasyRH & Paie).
            </p>
          )}
        </Card>
      </div>
      <ReopenDialog open={reopen} onClose={() => setReopen(false)} sheetId={sheet.id} onDone={refresh} />
    </>
  );
}

function AddWorker({ workers, onPick }: { workers: WorkerRow[]; onPick: (w: WorkerRow) => void }) {
  const [q, setQ] = useState('');
  const hits = q.length >= 2 ? workers.filter((w) => `${w.displayName} ${w.matricule}`.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : [];
  return (
    <div className="relative">
      <div className="flex items-center gap-2">
        <UserPlus className="size-4 text-muted-foreground" aria-hidden />
        <Input className="h-8 w-64" placeholder="Ajouter un salarié (nom, matricule)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher un salarié" />
      </div>
      {hits.length > 0 && (
        <ul className="absolute z-20 mt-1 w-80 overflow-hidden rounded-lg border border-border bg-surface shadow-lg">
          {hits.map((w) => (
            <li key={w.id}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start text-sm hover:bg-muted"
                onClick={() => {
                  onPick(w);
                  setQ('');
                }}
              >
                <span>
                  {w.displayName} <span className="text-xs text-muted-foreground">{w.matricule}</span>
                </span>
                <span className="flex gap-1">
                  {w.teamCode && <Badge>{w.teamCode}</Badge>}
                  {w.phyto && <Badge tone="info">phyto</Badge>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReopenDialog({ open, onClose, sheetId, onDone }: { open: boolean; onClose: () => void; sheetId: string; onDone: (s: Sheet) => void }) {
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => api<Sheet>(`/sheets/${sheetId}/reopen`, { method: 'POST', body: { reason } }),
    onSuccess: (s) => {
      onDone(s);
      onClose();
      toast.success('Fiche rouverte : ses journées sont retirées de la paie (EasyRH & Paie) jusqu’à la nouvelle validation');
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Rouvrir la fiche"
      description="Les journées de cette fiche sont retirées de la prépaie (EasyRH & Paie) jusqu’à ce qu’elle soit validée de nouveau."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="danger" loading={m.isPending} disabled={reason.trim().length < 3} onClick={() => m.mutate()}>
            Rouvrir
          </Button>
        </>
      }
    >
      <FormError error={m.error} />
      <Field label="Motif" htmlFor="r" required>
        <Textarea id="r" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex. heures de récolte de B. Yassine corrigées" />
      </Field>
    </Dialog>
  );
}
