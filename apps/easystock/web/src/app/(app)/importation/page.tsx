'use client';

import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, ChevronDown, Download, FileSpreadsheet, FileUp, Info, ShieldCheck, TriangleAlert, Upload } from 'lucide-react';
import { ChangeEvent, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Guard } from '@/components/shell/require-auth';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/misc';
import { QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { downloadFile, uploadFile } from '@/lib/files';
import { useErrorToast } from '@/lib/hooks';
import { cn } from '@/lib/utils';

/*
 * Reprise des données de l'ancien logiciel. Page identique dans chaque logiciel de la suite :
 * la liste des imports, leurs colonnes et leurs contrôles viennent de l'API (GET /imports).
 */

interface KindColumn {
  header: string;
  required: boolean;
  format: string;
  example: string;
  help: string;
}
interface Kind {
  kind: string;
  title: string;
  description: string;
  after: string[];
  columns: KindColumn[];
}
interface Issue {
  line: number;
  column?: string;
  value?: string;
  message: string;
}
interface Report {
  kind: string;
  fileName: string;
  total: number;
  valid: number;
  issues: Issue[];
  ignoredColumns: string[];
  committed: boolean;
  created: number;
  updated: number;
  unchanged: number;
  notes: string[];
}

const MAX_SIZE = 20 * 1024 * 1024;

export default function ImportationPage() {
  return (
    <Guard permission="settings.update">
      <Importation />
    </Guard>
  );
}

function Importation() {
  const q = useQuery({ queryKey: ['imports'], queryFn: () => api.get<{ app: string; kinds: Kind[] }>('/imports') });
  const [current, setCurrent] = useState<string | null>(null);
  return (
    <>
      <PageHeader
        title="Reprise des données"
        description="Importer les données de l’ancien logiciel à partir de fichiers Excel (.xlsx) ou CSV : télécharger le modèle, le remplir, vérifier, puis importer."
      />
      <QueryState query={q}>
        {(d) => {
          const active = d.kinds.find((k) => k.kind === current) ?? d.kinds[0];
          return (
            <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
              <div className="space-y-4">
                <Card>
                  <CardHeader title="Ordre conseillé" description={`Données reprises dans ${d.app}`} />
                  <nav className="flex flex-col gap-1 p-2">
                    {d.kinds.map((k, i) => (
                      <button
                        key={k.kind}
                        onClick={() => setCurrent(k.kind)}
                        className={cn(
                          'flex min-h-11 items-center gap-3 rounded-lg px-3 text-start text-sm font-medium transition-colors',
                          k.kind === active?.kind ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                        )}
                      >
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border text-xs">{i + 1}</span>
                        {k.title}
                      </button>
                    ))}
                  </nav>
                </Card>
                <Card>
                  <CardBody className="space-y-2 text-sm text-muted-foreground">
                    <p className="flex gap-2">
                      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                      Tout ou rien : si une seule ligne est fausse, rien n’est enregistré.
                    </p>
                    <p className="flex gap-2">
                      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                      Réimporter le même fichier met à jour les données sans créer de doublons.
                    </p>
                    <p className="flex gap-2">
                      <FileSpreadsheet className="mt-0.5 size-4 shrink-0" aria-hidden />
                      Un PDF ne se lit pas de façon fiable : exportez la liste en Excel depuis l’ancien logiciel, ou recopiez-la dans le modèle.
                    </p>
                  </CardBody>
                </Card>
              </div>
              {active && <KindPanel key={active.kind} kind={active} all={d.kinds} />}
            </div>
          );
        }}
      </QueryState>
    </>
  );
}

function KindPanel({ kind, all }: { kind: Kind; all: Kind[] }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState<'modele' | 'verifier' | 'importer' | null>(null);
  const [showColumns, setShowColumns] = useState(false);
  const onError = useErrorToast();
  const titleOf = (k: string) => all.find((x) => x.kind === k)?.title ?? k;

  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (f && f.size > MAX_SIZE) return toast.error('Fichier trop lourd (20 Mo au plus) : découpez-le en plusieurs fichiers.');
    setFile(f);
    setReport(null);
  };

  const template = async () => {
    setBusy('modele');
    try {
      await downloadFile(`/imports/${kind.kind}/modele`);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(null);
    }
  };

  const run = async (mode: 'verifier' | 'importer') => {
    if (!file) return;
    setBusy(mode);
    try {
      const r = await uploadFile<Report>(`/imports/${kind.kind}/${mode}`, file);
      setReport(r);
      if (r.committed) toast.success(`${kind.title} : import terminé.`);
      else if (mode === 'importer') toast.error('Rien n’a été enregistré : corrigez les erreurs signalées.');
    } catch (e) {
      onError(e);
    } finally {
      setBusy(null);
    }
  };

  const checkedOk = report && !report.committed && report.issues.length === 0 && report.total > 0 && report.fileName;

  return (
    <div className="min-w-0 space-y-5">
      <Card>
        <CardHeader
          title={kind.title}
          description={kind.description}
          actions={
            <Button variant="outline" onClick={template} loading={busy === 'modele'}>
              <Download /> Modèle Excel
            </Button>
          }
        />
        <CardBody className="space-y-4">
          {kind.after.length > 0 && (
            <p className="text-sm text-muted-foreground">
              À importer après : <span className="font-medium text-foreground">{kind.after.map(titleOf).join(', ')}</span>.
            </p>
          )}
          <div>
            <button className="flex items-center gap-1 text-sm font-semibold text-secondary" onClick={() => setShowColumns((s) => !s)} aria-expanded={showColumns}>
              <ChevronDown className={cn('size-4 transition-transform', showColumns && 'rotate-180')} aria-hidden />
              {kind.columns.length} colonnes ({kind.columns.filter((c) => c.required).length} obligatoires)
            </button>
            {showColumns && (
              <div className="mt-3 rounded-lg border border-border">
                <Table>
                  <THead>
                    <Tr>
                      <Th>Colonne</Th>
                      <Th>Format</Th>
                      <Th>Exemple</Th>
                      <Th>Remarque</Th>
                    </Tr>
                  </THead>
                  <TBody>
                    {kind.columns.map((c) => (
                      <Tr key={c.header}>
                        <Td className="font-medium">
                          {c.header}
                          {c.required && <span className="text-danger"> *</span>}
                        </Td>
                        <Td className="text-muted-foreground">{c.format}</Td>
                        <Td className="tabular-nums">{c.example}</Td>
                        <Td className="text-muted-foreground">{c.help}</Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-border p-4">
            <input ref={input} type="file" className="hidden" accept=".xlsx,.csv,.txt,.xls,.pdf" onChange={pick} />
            <Button variant="outline" onClick={() => input.current?.click()}>
              <FileUp /> {file ? 'Changer de fichier' : 'Choisir le fichier'}
            </Button>
            <span className="min-w-0 truncate text-sm text-muted-foreground">{file ? `${file.name} · ${Math.max(1, Math.round(file.size / 1024))} Ko` : 'Excel (.xlsx) ou CSV'}</span>
            <div className="ms-auto flex gap-2">
              <Button variant="secondary" disabled={!file} loading={busy === 'verifier'} onClick={() => run('verifier')}>
                <ShieldCheck /> Vérifier
              </Button>
              <Button disabled={!checkedOk} loading={busy === 'importer'} onClick={() => run('importer')} title={checkedOk ? undefined : 'Vérifiez d’abord le fichier'}>
                <Upload /> Importer
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>

      {report && <ReportCard report={report} />}
    </div>
  );
}

function ReportCard({ report: r }: { report: Report }) {
  const errors = r.issues.length;
  const tone = r.committed ? 'success' : errors ? 'danger' : 'info';
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            {r.committed ? <CheckCircle2 className="size-5 text-success" /> : errors ? <TriangleAlert className="size-5 text-danger" /> : <ShieldCheck className="size-5 text-info" />}
            {r.committed ? 'Import enregistré' : errors ? 'Le fichier contient des erreurs' : 'Fichier vérifié : prêt à importer'}
          </span>
        }
        description={r.fileName}
        actions={<Badge tone={tone}>{r.committed ? 'Enregistré' : 'Rien n’a été enregistré'}</Badge>}
      />
      <CardBody className="space-y-4">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Lignes lues" value={r.total} />
          <Stat label="Lignes correctes" value={r.valid} />
          {r.committed ? (
            <>
              <Stat label="Créées" value={r.created} />
              <Stat label="Mises à jour" value={r.updated} />
            </>
          ) : (
            <Stat label="Erreurs" value={errors >= 500 ? '500 et plus' : errors} danger={errors > 0} />
          )}
        </dl>
        {r.ignoredColumns.length > 0 && (
          <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm">
            Colonnes ignorées (absentes du modèle) : <span className="font-medium">{r.ignoredColumns.join(', ')}</span>. Vérifiez qu’il ne s’agit pas d’une colonne mal nommée.
          </p>
        )}
        {r.notes.length > 0 && (
          <ul className="space-y-1 text-sm">
            {r.notes.map((n) => (
              <li key={n} className="flex gap-2">
                <Info className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
                {n}
              </li>
            ))}
          </ul>
        )}
        {!r.committed && errors === 0 && r.total > 0 && <p className="text-sm text-muted-foreground">Aucune erreur trouvée. Cliquez sur « Importer » pour enregistrer ces {r.total} ligne(s).</p>}
        {errors > 0 && (
          <div className="rounded-lg border border-border">
            <Table>
              <THead>
                <Tr>
                  <Th className="w-20">Ligne</Th>
                  <Th>Colonne</Th>
                  <Th>Valeur</Th>
                  <Th>Problème</Th>
                </Tr>
              </THead>
              <TBody>
                {r.issues.map((i, n) => (
                  <Tr key={n}>
                    <Td className="tabular-nums">{i.line || '—'}</Td>
                    <Td className="font-medium">{i.column ?? '—'}</Td>
                    <Td className="max-w-48 truncate text-muted-foreground" title={i.value}>
                      {i.value ?? ''}
                    </Td>
                    <Td>{i.message}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function Stat({ label, value, danger }: { label: string; value: number | string; danger?: boolean }) {
  return (
    <div className="rounded-lg bg-muted/60 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn('text-xl font-bold tabular-nums', danger && 'text-danger')}>{value}</dd>
    </div>
  );
}
