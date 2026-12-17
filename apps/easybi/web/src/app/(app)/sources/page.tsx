'use client';

import { SOURCE_LABELS, TOPIC_LABELS } from '@easy/bi-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, post } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import type { Sources, SuiteStatus } from '@/lib/types';
import { useAuth } from '@/providers/auth';

/** Âge d'une donnée, en mots. */
function age(iso: string) {
  const h = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  if (h < 1) return 'il y a moins d’une heure';
  if (h < 48) return `il y a ${Math.round(h)} h`;
  return `il y a ${Math.round(h / 24)} j`;
}

export default function SourcesPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const manage = can('suite.manage');
  const q = useQuery({ queryKey: ['sources'], queryFn: () => api<Sources>('/sources'), refetchInterval: 30_000 });
  const suite = useQuery({ queryKey: ['suite'], queryFn: () => api<SuiteStatus>('/suite/status'), refetchInterval: 15_000, enabled: manage });
  const sync = useMutation({
    mutationFn: () => post<{ received: { applied: number } }>('/suite/sync'),
    onSuccess: (r) => {
      void qc.invalidateQueries();
      toast.success(`${r.received.applied} événement(s) reçu(s)`);
    },
    onError: (e) => toast.error(e.message),
  });
  const retry = useMutation({
    mutationFn: () => post('/suite/retry'),
    onSuccess: () => void qc.invalidateQueries(),
    onError: (e) => toast.error(e.message),
  });

  return (
    <>
      <PageHeader title="Sources des données" description="EasyBI ne saisit rien : tout vient des autres logiciels par EasyHub. Cette page dit d’où vient chaque chiffre et s’il est à jour." />
      <div className="space-y-5">
        <Card>
          <CardHeader title="Flux reçus" description="Nombre d’événements appliqués et date du dernier, par sujet" />
          <QueryState query={q}>
            {(d) => {
              const by = new Map(d.topics.map((t) => [t.topic, t]));
              return (
                <Table>
                  <THead>
                    <tr>
                      <Th>Flux</Th>
                      <Th className="text-end">Événements</Th>
                      <Th>Dernier reçu</Th>
                    </tr>
                  </THead>
                  <TBody>
                    {Object.keys(TOPIC_LABELS).map((topic) => {
                      const t = by.get(topic);
                      return (
                        <Tr key={topic}>
                          <Td>
                            <p className="font-medium">{TOPIC_LABELS[topic]}</p>
                            <p className="font-mono text-xs text-muted-foreground">{topic}</p>
                          </Td>
                          <Td className="text-end tabular-nums">{t ? t.n.toLocaleString('fr-FR') : '—'}</Td>
                          <Td>{t ? <span title={fmtDateTime(t.last)}>{age(t.last)}</span> : <Badge tone="warning">rien reçu</Badge>}</Td>
                        </Tr>
                      );
                    })}
                  </TBody>
                </Table>
              );
            }}
          </QueryState>
        </Card>

        <Card>
          <CardHeader title="Pièces rejetées par la comptabilité" description="Tant qu’elles ne sont pas corrigées dans EasyCompta, les chiffres qui en dépendent sont provisoires" />
          <QueryState query={q}>
            {(d) =>
              d.rejected.length === 0 ? (
                <CardBody className="text-sm text-muted-foreground">Aucune pièce rejetée.</CardBody>
              ) : (
                <Table>
                  <THead>
                    <tr>
                      <Th>Logiciel</Th>
                      <Th>Pièce</Th>
                      <Th>Motif</Th>
                      <Th>Depuis</Th>
                    </tr>
                  </THead>
                  <TBody>
                    {d.rejected.map((r) => (
                      <Tr key={r.externalKey}>
                        <Td>{SOURCE_LABELS[r.sourceApp] ?? r.sourceApp}</Td>
                        <Td className="max-w-56 truncate font-mono text-xs" title={r.externalKey}>
                          {r.externalKey.split('/').slice(1).join('/')}
                        </Td>
                        <Td>{r.reason ?? '—'}</Td>
                        <Td className="whitespace-nowrap">{fmtDateTime(r.updatedAt)}</Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
              )
            }
          </QueryState>
        </Card>

        {manage && (
          <Card>
            <CardHeader
              title="Liaison EasyHub"
              description="Lecture seule : EasyBI reçoit, n’envoie rien. Les fiches salariés et les journées de travail ne lui sont jamais transmises."
              actions={
                <>
                  <Button size="sm" variant="outline" loading={sync.isPending} onClick={() => sync.mutate()}>
                    <RefreshCw /> Synchroniser
                  </Button>
                  {suite.data && suite.data.inbox.failed > 0 && (
                    <Button size="sm" variant="ghost" loading={retry.isPending} onClick={() => retry.mutate()}>
                      Réessayer les échecs
                    </Button>
                  )}
                </>
              }
            />
            <CardBody>
              <QueryState query={suite}>
                {(s) => (
                  <div className="space-y-2 text-sm">
                    <div className="flex flex-wrap items-center gap-3">
                      {s.inbox.hubConfigured ? <Badge tone="success">EasyHub configuré</Badge> : <Badge tone="warning">EasyHub non configuré : aucune donnée nouvelle</Badge>}
                      <span>
                        Société <span className="font-mono">{s.companyId}</span>
                      </span>
                    </div>
                    <p>
                      {s.inbox.applied} appliqué(s) · {s.inbox.ignored} ignoré(s)
                      {s.inbox.rejected > 0 && <span className="text-danger"> · {s.inbox.rejected} rejeté(s)</span>}
                      {s.inbox.failed > 0 && <span className="font-semibold text-danger"> · {s.inbox.failed} en échec</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Dernière interrogation : {fmtDateTime(s.inbox.lastPollAt)} · dernière réception : {fmtDateTime(s.inbox.lastReceivedAt)}
                    </p>
                    {s.inbox.lastPollError && <p className="text-xs text-danger">Erreur : {s.inbox.lastPollError}</p>}
                    {s.inbox.problems.length > 0 && (
                      <ul className="space-y-1 text-xs">
                        {s.inbox.problems.map((p) => (
                          <li key={p.eventId} className="text-danger">
                            {fmtDateTime(p.receivedAt)} · {TOPIC_LABELS[p.topic] ?? p.topic} · {p.subject} · {p.status} — {p.error}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </QueryState>
            </CardBody>
          </Card>
        )}
      </div>
    </>
  );
}
