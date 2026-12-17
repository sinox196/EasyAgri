'use client';

import { JOURNALS, SOURCE_LABELS } from '@easy/compta-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { FormError, QueryState } from '@/components/ui/states';
import { OriginBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError, post } from '@/lib/api';
import { dt, fmtDate, fmtDateTime, todayIso } from '@/lib/format';
import type { Entry } from '@/lib/types';
import { useAuth } from '@/providers/auth';

function ReverseDialog({ entry, open, onClose }: { entry: Entry; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [f, setF] = useState({ entryDate: todayIso() < entry.entryDate ? entry.entryDate : todayIso(), reason: '' });
  const m = useMutation({
    mutationFn: () => post<Entry>(`/entries/${entry.id}/reverse`, f),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['entries'] });
      void qc.invalidateQueries({ queryKey: ['entry'] });
      void qc.invalidateQueries({ queryKey: ['receivables'] });
      toast.success(`Contrepassation ${r.number} enregistrée.`);
      onClose();
      router.push(`/ecritures/${r.id}`);
    },
  });
  const errors = m.error instanceof ApiError ? m.error.fields : {};
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };
  const effects =
    entry.origin === 'AUTO' && entry.journal === 'VT'
      ? 'La facture sort des créances clients et EasyAgri est prévenue que la pièce est rejetée.'
      : entry.origin === 'AUTO'
        ? `${SOURCE_LABELS[entry.sourceApp] ?? entry.sourceApp} est prévenu que la pièce est rejetée ; un nouvel envoi corrigé sera comptabilisé.`
        : entry.paymentOf
          ? `L’encaissement est annulé : la facture ${entry.paymentOf} redevient due et EasyAgri en est informé.`
          : 'Une pièce inverse est créée ; la pièce d’origine reste visible, barrée.';
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Contrepasser ${entry.number}`}
      description={effects}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="danger" form="reverse" type="submit" loading={m.isPending}>
            Contrepasser
          </Button>
        </>
      }
    >
      <form id="reverse" onSubmit={submit} className="space-y-4">
        <Field label="Date de la contrepassation" htmlFor="rdate" required error={errors.entryDate} hint="Dans un mois ouvert, au plus tôt à la date de la pièce.">
          <Input id="rdate" type="date" min={entry.entryDate} value={f.entryDate} onChange={(e) => setF({ ...f, entryDate: e.target.value })} required />
        </Field>
        <Field label="Motif" htmlFor="reason" required error={errors.reason}>
          <Input id="reason" maxLength={200} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="ex. compte de charge erroné" required />
        </Field>
        <FormError error={m.error} />
      </form>
    </Dialog>
  );
}

export default function EntryPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const [rev, setRev] = useState(false);
  const q = useQuery({ queryKey: ['entry', id], queryFn: () => api<Entry>(`/entries/${id}`) });
  return (
    <QueryState query={q}>
      {(e) => {
        const debit = e.lines.reduce((a, l) => a + Number(l.debit), 0);
        const credit = e.lines.reduce((a, l) => a + Number(l.credit), 0);
        const canReverse = can('entries.write') && !e.reversedBy && e.origin !== 'REVERSAL';
        return (
          <>
            <PageHeader
              title={
                <span className="flex flex-wrap items-center gap-3">
                  <span className="font-mono">{e.number}</span>
                  <OriginBadge origin={e.origin} sourceApp={e.sourceApp} />
                </span>
              }
              description={e.label}
              actions={
                <>
                  <Link href="/ecritures" className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-semibold hover:bg-muted">
                    <ArrowLeft className="size-4" aria-hidden /> Journal
                  </Link>
                  {canReverse && (
                    <Button variant="outline" onClick={() => setRev(true)}>
                      <Undo2 className="size-4" aria-hidden /> Contrepasser
                    </Button>
                  )}
                </>
              }
            />
            {(e.reversedBy || e.reversalOf) && (
              <p className="mb-4 rounded-lg border border-amber-300 bg-amber-50/60 px-4 py-2.5 text-sm dark:border-amber-800 dark:bg-amber-950/30">
                {e.reversedBy ? (
                  <>
                    Pièce annulée par la contrepassation{' '}
                    <Link className="font-mono font-semibold underline" href={`/ecritures/${e.reversedBy.id}`}>
                      {e.reversedBy.number}
                    </Link>
                    .
                  </>
                ) : (
                  <>
                    Contrepassation de la pièce{' '}
                    <Link className="font-mono font-semibold underline" href={`/ecritures/${e.reversalOf!.id}`}>
                      {e.reversalOf!.number}
                    </Link>
                    .
                  </>
                )}
              </p>
            )}
            <div className="grid gap-5 lg:grid-cols-3">
              <Card className="lg:col-span-2">
                <CardHeader title="Lignes" description={`${JOURNALS[e.journal as keyof typeof JOURNALS]?.label ?? e.journal} · ${fmtDate(e.entryDate)}`} />
                <Table>
                  <THead>
                    <Tr>
                      <Th>Compte</Th>
                      <Th>Libellé</Th>
                      <Th>Tiers</Th>
                      <Th className="text-end">Débit</Th>
                      <Th className="text-end">Crédit</Th>
                    </Tr>
                  </THead>
                  <TBody>
                    {e.lines.map((l, i) => (
                      <Tr key={i}>
                        <Td className="font-mono text-xs">
                          <Link href={`/grand-livre/${l.account}`} className="text-primary hover:underline">
                            {l.account}
                          </Link>
                        </Td>
                        <Td>{l.label ?? e.label}</Td>
                        <Td className="text-xs">{l.thirdParty ?? ''}</Td>
                        <Td className="text-end tabular-nums">{Number(l.debit) ? dt(l.debit, false) : ''}</Td>
                        <Td className="text-end tabular-nums">{Number(l.credit) ? dt(l.credit, false) : ''}</Td>
                      </Tr>
                    ))}
                    <Tr className="bg-muted/40 font-semibold">
                      <Td colSpan={3}>Totaux</Td>
                      <Td className="text-end tabular-nums">{dt(debit, false)}</Td>
                      <Td className="text-end tabular-nums">{dt(credit, false)}</Td>
                    </Tr>
                  </TBody>
                </Table>
              </Card>
              <Card>
                <CardHeader title="Pièce" />
                <CardBody>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                    <dt className="text-muted-foreground">Journal</dt>
                    <dd>{e.journal}</dd>
                    <dt className="text-muted-foreground">Date</dt>
                    <dd>{fmtDate(e.entryDate)}</dd>
                    <dt className="text-muted-foreground">Référence</dt>
                    <dd>{e.reference ?? '—'}</dd>
                    <dt className="text-muted-foreground">Montant</dt>
                    <dd className="tabular-nums">{dt(e.total)}</dd>
                    <dt className="text-muted-foreground">Origine</dt>
                    <dd>{SOURCE_LABELS[e.sourceApp] ?? e.sourceApp}</dd>
                    {e.externalKey && (
                      <>
                        <dt className="text-muted-foreground">Clé</dt>
                        <dd className="break-all font-mono text-xs">{e.externalKey}</dd>
                      </>
                    )}
                    {(e.invoice || e.paymentOf) && (
                      <>
                        <dt className="text-muted-foreground">{e.invoice ? 'Facture' : 'Encaisse'}</dt>
                        <dd>
                          <Link className="font-mono text-primary hover:underline" href={`/clients?facture=${encodeURIComponent((e.invoice ?? e.paymentOf)!)}`}>
                            {e.invoice ?? e.paymentOf}
                          </Link>
                        </dd>
                      </>
                    )}
                    <dt className="text-muted-foreground">Enregistrée</dt>
                    <dd>{fmtDateTime(e.createdAt)}</dd>
                    {e.resolvedAnomaly && (
                      <>
                        <dt className="text-muted-foreground">Anomalie</dt>
                        <dd>
                          comptabilisée après {e.resolvedAnomaly.attempts} essai(s) ({e.resolvedAnomaly.code})
                        </dd>
                      </>
                    )}
                  </dl>
                </CardBody>
              </Card>
            </div>
            {canReverse && <ReverseDialog entry={e} open={rev} onClose={() => setRev(false)} />}
          </>
        );
      }}
    </QueryState>
  );
}
