'use client';

import { OVERTIME_MODE_LABELS, type AttendanceSettings, type OvertimeMode } from '@easy/rh-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileUp, Plus, Router, TriangleAlert } from 'lucide-react';
import { ChangeEvent, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError, post, put, upload } from '@/lib/api';
import { fmtDate, fmtDateTime } from '@/lib/format';
import type { ClockRow, PunchFileReport } from '@/lib/pointage-types';
import { useAuth } from '@/providers/auth';

const WEEKDAYS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];

export default function PointeusesPage() {
  const { can } = useAuth();
  const manage = can('pointage.manage');
  return (
    <>
      <PageHeader
        title="Pointeuses"
        description="Les pointeuses ZKTeco envoient chaque passage au serveur de l’entreprise. Autorisez-les ici, réglez le calcul des heures, ou importez le fichier de la clé USB."
      />
      <div className="space-y-6">
        <Clocks manage={manage} />
        <Setup />
        {manage && <PunchFile />}
        <Settings manage={manage} />
      </div>
    </>
  );
}

function Clocks({ manage }: { manage: boolean }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['clocks'], queryFn: () => api<ClockRow[]>('/pointage/pointeuses'), refetchInterval: 15_000 });
  const [edit, setEdit] = useState<ClockRow | 'new' | null>(null);
  const toggle = useMutation({
    mutationFn: (c: ClockRow) => put(`/pointage/pointeuses/${c.id}`, { label: c.label, siteCode: c.siteCode, isActive: !c.isActive }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['clocks'] }),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Échec.'),
  });
  return (
    <Card>
      <CardHeader
        title="Appareils"
        description="Une pointeuse branchée apparaît ici toute seule, « en attente ». Rien n’est lu tant qu’elle n’est pas autorisée : elle garde ses passages et les renvoie ensuite."
        actions={
          manage && (
            <Button size="sm" variant="outline" onClick={() => setEdit('new')}>
              <Plus /> Ajouter par n° de série
            </Button>
          )
        }
      />
      <QueryState query={list}>
        {(rows) =>
          rows.length === 0 ? (
            <EmptyState title="Aucune pointeuse" description="Réglez la pointeuse comme indiqué ci-dessous : elle se présentera au serveur en moins d’une minute." />
          ) : (
            <Table>
              <THead>
                <tr>
                  <Th>Pointeuse</Th>
                  <Th>État</Th>
                  <Th className="hidden md:table-cell">Dernier contact</Th>
                  <Th className="text-end">Passages du jour</Th>
                  <Th />
                </tr>
              </THead>
              <TBody>
                {rows.map((c) => (
                  <Tr key={c.id}>
                    <Td>
                      <p className="font-semibold">{c.label}</p>
                      <p className="text-xs text-muted-foreground">
                        N° de série {c.serialNumber}
                        {c.siteCode ? ` · ${c.siteCode}` : ''}
                        {c.firmware ? ` · ${c.firmware}` : ''}
                      </p>
                    </Td>
                    <Td>
                      <span className="flex flex-col items-start gap-1">
                        {c.isActive ? <Badge tone="success">Autorisée</Badge> : <Badge tone="warning">En attente</Badge>}
                        {c.online ? <Badge tone="info">En ligne</Badge> : <Badge tone="danger">Hors ligne</Badge>}
                      </span>
                    </Td>
                    <Td className="hidden text-sm md:table-cell">
                      {c.lastSeenAt ? fmtDateTime(c.lastSeenAt) : 'jamais'}
                      {c.lastIp && <p className="text-xs text-muted-foreground">{c.lastIp}</p>}
                    </Td>
                    <Td className="text-end tabular-nums">{c.punchesToday}</Td>
                    <Td className="space-x-1 text-end whitespace-nowrap">
                      {manage && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setEdit(c)}>
                            Modifier
                          </Button>
                          <Button size="sm" variant={c.isActive ? 'outline' : 'default'} loading={toggle.isPending && toggle.variables?.id === c.id} onClick={() => toggle.mutate(c)}>
                            {c.isActive ? 'Suspendre' : 'Autoriser'}
                          </Button>
                        </>
                      )}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )
        }
      </QueryState>
      {edit && <ClockDialog clock={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Card>
  );
}

function ClockDialog({ clock, onClose }: { clock: ClockRow | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [serial, setSerial] = useState('');
  const [label, setLabel] = useState(clock?.label ?? '');
  const [site, setSite] = useState(clock?.siteCode ?? '');
  const save = useMutation({
    mutationFn: () =>
      clock
        ? put(`/pointage/pointeuses/${clock.id}`, { label, siteCode: site || null, isActive: clock.isActive })
        : post('/pointage/pointeuses', { serialNumber: serial.trim(), label, siteCode: site || null }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['clocks'] });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={clock ? 'Modifier la pointeuse' : 'Ajouter une pointeuse'}
      description={clock ? `N° de série ${clock.serialNumber}` : 'Le n° de série est sur l’étiquette au dos, ou dans Menu → Info système.'}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button loading={save.isPending} disabled={!label.trim() || (!clock && serial.trim().length < 4)} onClick={() => save.mutate()}>
            Enregistrer
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {!clock && (
          <Field label="N° de série" required>
            <Input value={serial} onChange={(e) => setSerial(e.target.value)} maxLength={40} />
          </Field>
        )}
        <Field label="Nom" required hint="Ex. : Entrée serres, Station de conditionnement">
          <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} />
        </Field>
        <Field label="Site (code)">
          <Input value={site} onChange={(e) => setSite(e.target.value)} maxLength={20} />
        </Field>
        <FormError error={save.error} />
      </div>
    </Dialog>
  );
}

function Setup() {
  const [host, setHost] = useState('');
  useEffect(() => setHost(window.location.hostname), []);
  return (
    <Card>
      <CardHeader title="Brancher une pointeuse ZKTeco" description="À faire une fois sur chaque appareil (modèles avec « Serveur cloud » ou « ADMS » : MB, SpeedFace, K40, iClock, uFace…)." />
      <CardBody className="grid gap-4 text-sm md:grid-cols-2">
        <ol className="list-decimal space-y-1 ps-5">
          <li>Reliez la pointeuse au réseau de l’entreprise (câble ou Wi-Fi) : Menu → Communication → Ethernet.</li>
          <li>
            Menu → Communication → <strong>Serveur cloud</strong> (ou « Paramètres ADMS »).
          </li>
          <li>
            Adresse du serveur : <strong className="tabular-nums">{host || 'adresse du serveur'}</strong> · Port : <strong>8107</strong> · Nom de domaine : non · Proxy : non.
          </li>
          <li>Redémarrez la pointeuse. Elle apparaît ci-dessus « en attente » : cliquez sur « Autoriser ».</li>
          <li>Tous ses passages en mémoire sont alors envoyés (les doublons sont ignorés), puis chaque nouveau passage en quelques secondes.</li>
        </ol>
        <div className="space-y-2 rounded-lg bg-muted/50 p-3">
          <p className="flex gap-2">
            <Router className="mt-0.5 size-4 shrink-0" aria-hidden />
            Le port 8107 n’est ouvert qu’aux appareils du réseau de l’entreprise : il ne doit pas être ouvert sur Internet.
          </p>
          <p>
            Le <strong>n° d’utilisateur</strong> saisi sur la pointeuse doit être le matricule sans les zéros (ZF-00012 → 12), ou le numéro enregistré sur la page du salarié dans « Pointage ».
          </p>
          <p>Vérifiez que la date et l’heure de la pointeuse sont justes (Menu → Système → Date/heure) : c’est l’heure de la pointeuse qui compte.</p>
        </div>
      </CardBody>
    </Card>
  );
}

function PunchFile() {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<PunchFileReport | null>(null);
  const [busy, setBusy] = useState<'verifier' | 'importer' | null>(null);
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (f && f.size > 20 * 1024 * 1024) return toast.error('Fichier trop lourd (20 Mo au plus).');
    setFile(f);
    setReport(null);
  };
  const send = async (mode: 'verifier' | 'importer') => {
    if (!file) return;
    setBusy(mode);
    try {
      const r = await upload<PunchFileReport>(`/pointage/fichier/${mode}`, file);
      setReport(r);
      if (r.committed) {
        toast.success(`${r.stored} passage(s) ajouté(s).`);
        void qc.invalidateQueries({ queryKey: ['pointage-month'] });
      }
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Échec de l’envoi.');
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card>
      <CardHeader
        title="Fichier de la clé USB"
        description="Pour une pointeuse sans réseau : Menu → Clé USB → Télécharger → Pointages, puis envoyez le fichier attlog.dat (ou un export CSV / TXT du logiciel de pointage)."
      />
      <CardBody className="space-y-3">
        <input ref={input} type="file" className="hidden" accept=".dat,.txt,.csv,text/plain,text/csv" onChange={pick} />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => input.current?.click()}>
            <FileUp /> {file ? 'Changer de fichier' : 'Choisir le fichier'}
          </Button>
          {file && <span className="text-sm">{file.name}</span>}
          <Button variant="outline" disabled={!file} loading={busy === 'verifier'} onClick={() => send('verifier')}>
            Vérifier
          </Button>
          <Button disabled={!file || !report || report.committed || report.lines === 0} loading={busy === 'importer'} onClick={() => send('importer')}>
            Importer
          </Button>
        </div>
        {report && (
          <div className="space-y-1 rounded-lg border border-border p-3 text-sm">
            <p className="flex items-center gap-2 font-semibold">
              {report.committed ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : null}
              {report.lines} passage(s) lu(s){report.from ? ` du ${fmtDate(report.from)} au ${fmtDate(report.to)}` : ''} · {report.employees} salarié(s) reconnu(s)
            </p>
            {report.committed && <p>{report.stored} ajouté(s), {report.duplicates} déjà reçu(s).</p>}
            {report.unknownPins.length > 0 && (
              <p className="flex gap-2 text-amber-700 dark:text-warning">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                Numéros sans salarié : {report.unknownPins.slice(0, 30).join(', ')}
                {report.unknownPins.length > 30 ? '…' : ''} (enregistrés quand même, rattachés dès que le numéro est saisi).
              </p>
            )}
            {report.errorCount > 0 && (
              <details>
                <summary className="cursor-pointer text-danger">{report.errorCount} ligne(s) illisible(s), ignorée(s)</summary>
                <ul className="mt-1 text-xs text-muted-foreground">
                  {report.errors.map((e) => (
                    <li key={e.line}>
                      ligne {e.line} : {e.text}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function Settings({ manage }: { manage: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['pointage-settings'], queryFn: () => api<AttendanceSettings>('/pointage/reglages') });
  const [s, setS] = useState<AttendanceSettings | null>(null);
  const [holidays, setHolidays] = useState('');
  useEffect(() => {
    if (q.data) {
      setS(q.data);
      setHolidays(q.data.holidays.join('\n'));
    }
  }, [q.data]);
  const save = useMutation({
    mutationFn: (v: AttendanceSettings) => put<AttendanceSettings>('/pointage/reglages', v),
    onSuccess: () => {
      toast.success('Règles enregistrées : le pointage et la paie du mois sont recalculés.');
      void qc.invalidateQueries({ queryKey: ['pointage-settings'] });
      void qc.invalidateQueries({ queryKey: ['pointage-month'] });
    },
  });
  const num = (k: keyof AttendanceSettings) => (e: ChangeEvent<HTMLInputElement>) => setS((x) => (x ? { ...x, [k]: Number(e.target.value) } : x));
  const submit = () => {
    if (!s) return;
    const list = holidays
      .split(/[\s,;]+/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (list.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))) return toast.error('Jours fériés : une date AAAA-MM-JJ par ligne.');
    save.mutate({ ...s, holidays: [...new Set(list)].sort() });
  };
  return (
    <Card id="reglages">
      <CardHeader title="Calcul des heures" description="Ces règles s’appliquent à tous les salariés suivis par la pointeuse." />
      <QueryState query={q}>
        {() =>
          s && (
            <CardBody className="space-y-4">
              <fieldset disabled={!manage} className="grid gap-4 md:grid-cols-3">
                <Field label="Heures sup à 125 %">
                  <Select value={s.overtimeMode} onChange={(e) => setS({ ...s, overtimeMode: e.target.value as OvertimeMode })}>
                    {Object.entries(OVERTIME_MODE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Heures par semaine">
                  <Input type="number" min={1} max={72} value={s.weeklyHours} onChange={num('weeklyHours')} />
                </Field>
                <Field label="Heures par jour">
                  <Input type="number" min={1} max={12} step="0.5" value={s.dailyHours} onChange={num('dailyHours')} />
                </Field>
                <Field label="Arrondi des heures sup (minutes)" hint="30 : une heure sup se compte par demi-heure entière.">
                  <Input type="number" min={1} max={60} value={s.overtimeStepMinutes} onChange={num('overtimeStepMinutes')} />
                </Field>
                <Field label="Pause déduite (minutes)" hint="Quand le salarié ne pointe pas la pause.">
                  <Input type="number" min={0} max={180} value={s.breakMinutes} onChange={num('breakMinutes')} />
                </Field>
                <Field label="… si la journée dépasse (heures)">
                  <Input type="number" min={0} max={12} step="0.5" value={s.breakAfterHours} onChange={num('breakAfterHours')} />
                </Field>
                <Field label="Double passage ignoré (minutes)" hint="Deux passages rapprochés comptent pour un.">
                  <Input type="number" min={0} max={30} value={s.doublePunchMinutes} onChange={num('doublePunchMinutes')} />
                </Field>
                <Field label="Jours de repos (150 %)">
                  <div className="flex flex-wrap gap-2 text-sm">
                    {WEEKDAYS.map((w, i) => (
                      <label key={w} className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={s.restDays.includes(i)}
                          onChange={(e) => setS({ ...s, restDays: e.target.checked ? [...s.restDays, i].sort() : s.restDays.filter((d) => d !== i) })}
                        />
                        {w.slice(0, 3)}
                      </label>
                    ))}
                  </div>
                </Field>
                <Field label="Passage manquant">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={s.incompleteAsStandardDay} onChange={(e) => setS({ ...s, incompleteAsStandardDay: e.target.checked })} />
                    Compter une journée normale (sinon : rien)
                  </label>
                </Field>
              </fieldset>
              <Field
                label="Jours fériés payés (150 % si travaillés)"
                hint="Une date AAAA-MM-JJ par ligne. Les fêtes religieuses (Aïd, Mouled, Ras el Am el Hijri) changent chaque année : ajoutez-les dès qu’elles sont annoncées."
              >
                <textarea
                  disabled={!manage}
                  className="h-40 w-full rounded-lg border border-border bg-surface p-2 font-mono text-sm"
                  value={holidays}
                  onChange={(e) => setHolidays(e.target.value)}
                />
              </Field>
              <FormError error={save.error} />
              {manage && (
                <Button loading={save.isPending} onClick={submit}>
                  Enregistrer les règles
                </Button>
              )}
            </CardBody>
          )
        }
      </QueryState>
    </Card>
  );
}
