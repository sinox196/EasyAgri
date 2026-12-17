'use client';

import { ANOMALY_LABELS, SOURCE_LABELS } from '@easy/compta-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, RefreshCw, X } from 'lucide-react';
import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { AnomalyStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { fmtDate, fmtDateTime } from '@/lib/format';
import type { Anomaly } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth';

const TABS = [
  ['OPEN', 'À traiter'],
  ['RESOLVED', 'Comptabilisées'],
  ['DISMISSED', 'Classées'],
] as const;

/** Où corriger la cause d'une anomalie. */
const FIX: Record<string, { href: string; text: string }> = {
  RULE_MISSING: { href: '/plan?onglet=regles', text: 'Ajouter une règle' },
  RULE_AMBIGUOUS: { href: '/plan?onglet=regles', text: 'Départager les règles' },
  ACCOUNT_INACTIVE: { href: '/plan', text: 'Créer ou réactiver le compte' },
  MONTH_LOCKED: { href: '/periodes', text: 'Rouvrir le mois' },
  DUPLICATE: { href: '/ecritures', text: 'Contrepasser l’ancienne pièce' },
};

function DismissDialog({ anomaly, onClose }: { anomaly: Anomaly | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => post(`/anomalies/${anomaly!.id}/dismiss`, { reason }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['anomalies'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success('Anomalie classée sans écriture.');
      setReason('');
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };
  return (
    <Dialog
      open={!!anomaly}
      onOpenChange={(o) => !o && onClose()}
      title="Classer sans écriture"
      description="La pièce ne sera pas comptabilisée et le logiciel d’origine en est informé (statut rejeté). À réserver aux envois erronés."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="danger" type="submit" form="dismiss" loading={m.isPending}>
            Classer
          </Button>
        </>
      }
    >
      <form id="dismiss" onSubmit={submit} className="space-y-4">
        <Field label="Motif" htmlFor="dreason" required error={m.error instanceof ApiError ? m.error.fields.reason : undefined}>
          <Input id="dreason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="ex. facture de test envoyée par erreur" required />
        </Field>
        <FormError error={m.error} />
      </form>
    </Dialog>
  );
}

export default function AnomaliesPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [status, setStatus] = useState<'OPEN' | 'RESOLVED' | 'DISMISSED'>('OPEN');
  const [dismiss, setDismiss] = useState<Anomaly | null>(null);
  const q = useQuery({ queryKey: ['anomalies', status], queryFn: () => api<Anomaly[]>(`/anomalies?status=${status}`) });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['anomalies'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
    void qc.invalidateQueries({ queryKey: ['entries'] });
  };
  const retryAll = useMutation({
    mutationFn: () => post<{ tried: number; posted: number; remaining: number }>('/anomalies/retry'),
    onSuccess: (r) => {
      refresh();
      if (r.posted) toast.success(`${r.posted} pièce(s) comptabilisée(s) sur ${r.tried}.`);
      else toast.info(`Aucune pièce comptabilisée : ${r.remaining} anomalie(s) restent à corriger.`);
    },
  });
  const retry = useMutation({
    mutationFn: (id: string) => post<{ status: 'POSTED' | 'ANOMALY' | 'IGNORED'; number?: string; message?: string }>(`/anomalies/${id}/retry`),
    onSuccess: (r) => {
      refresh();
      if (r.status === 'POSTED') toast.success(`Pièce ${r.number} comptabilisée.`);
      else if (r.status === 'ANOMALY') toast.error(`Toujours en anomalie : ${r.message}`);
      else toast.info('Pièce sans incidence comptable.');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : errorMessage('UNKNOWN')),
  });
  const manage = can('anomalies.resolve');
  return (
    <>
      <PageHeader
        title="Anomalies"
        description="Pièces reçues des autres logiciels et non comptabilisées. Corrigez la cause (règle, compte, période), puis relancez : rien n’est deviné."
        actions={
          manage &&
          status === 'OPEN' && (
            <Button onClick={() => retryAll.mutate()} loading={retryAll.isPending}>
              <RefreshCw className="size-4" aria-hidden /> Tout relancer
            </Button>
          )
        }
      />
      <div role="tablist" aria-label="Statut" className="mb-4 inline-flex rounded-lg border border-border bg-surface p-1">
        {TABS.map(([k, label]) => (
          <button
            key={k}
            role="tab"
            aria-selected={status === k}
            onClick={() => setStatus(k)}
            className={cn('rounded-md px-3 py-1.5 text-sm font-medium', status === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}
          >
            {label}
          </button>
        ))}
      </div>
      <QueryState
        query={q}
        isEmpty={(d) => d.length === 0}
        empty={
          <EmptyState
            title={status === 'OPEN' ? 'Aucune anomalie' : 'Rien ici'}
            description={status === 'OPEN' ? 'Toutes les pièces reçues sont comptabilisées.' : 'Aucune anomalie dans cet état.'}
            action={status === 'OPEN' ? <CheckCircle2 className="mx-auto size-8 text-success" aria-hidden /> : undefined}
          />
        }
      >
        {(list) => (
          <Card>
            <Table>
              <THead>
                <Tr>
                  <Th>Pièce reçue</Th>
                  <Th>Problème</Th>
                  <Th>Essais</Th>
                  <Th>État</Th>
                  <Th className="text-end">Action</Th>
                </Tr>
              </THead>
              <TBody>
                {list.map((a) => {
                  const fix = FIX[a.code];
                  return (
                    <Tr key={a.id}>
                      <Td>
                        <p className="font-medium">{SOURCE_LABELS[a.sourceApp] ?? a.sourceApp}</p>
                        <p className="break-all font-mono text-xs text-muted-foreground">{a.externalKey}</p>
                        <p className="text-xs text-muted-foreground">
                          pièce du {fmtDate(a.documentDate)} · reçue le {fmtDateTime(a.occurredAt)}
                        </p>
                      </Td>
                      <Td className="max-w-md">
                        <p className="font-medium">{ANOMALY_LABELS[a.code] ?? a.code}</p>
                        <p className="text-sm text-muted-foreground">{a.message}</p>
                        {a.status === 'OPEN' && fix && (
                          <Link href={fix.href} className="text-xs font-semibold text-primary hover:underline">
                            {fix.text} →
                          </Link>
                        )}
                      </Td>
                      <Td className="tabular-nums">{a.attempts}</Td>
                      <Td>
                        <AnomalyStatusBadge status={a.status} />
                        {a.entry && (
                          <Link href={`/ecritures/${a.entry.id}`} className="mt-1 block font-mono text-xs text-primary hover:underline">
                            {a.entry.number}
                          </Link>
                        )}
                      </Td>
                      <Td className="whitespace-nowrap text-end">
                        {manage && a.status === 'OPEN' && (
                          <div className="flex justify-end gap-2">
                            <Button size="sm" variant="outline" onClick={() => retry.mutate(a.id)} loading={retry.isPending && retry.variables === a.id}>
                              <RefreshCw className="size-4" aria-hidden /> Relancer
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setDismiss(a)} aria-label={`Classer ${a.externalKey}`}>
                              <X className="size-4" aria-hidden />
                            </Button>
                          </div>
                        )}
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
          </Card>
        )}
      </QueryState>
      <DismissDialog anomaly={dismiss} onClose={() => setDismiss(null)} />
    </>
  );
}
