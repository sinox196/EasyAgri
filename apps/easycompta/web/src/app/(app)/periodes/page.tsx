'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, LockOpen } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, del, post } from '@/lib/api';
import { currentMonth, dt, fmtDateTime, monthLabel } from '@/lib/format';
import type { Period } from '@/lib/types';
import { useAuth } from '@/providers/auth';

/** Dernier jour du mois « AAAA-MM ». */
function monthEnd(m: string): string {
  const [y, mm] = m.split('-').map(Number);
  return `${m}-${String(new Date(Date.UTC(y, mm, 0)).getUTCDate()).padStart(2, '0')}`;
}

export default function PeriodsPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [confirm, setConfirm] = useState<{ month: string; lock: boolean } | null>(null);
  const q = useQuery({ queryKey: ['periods'], queryFn: () => api<Period[]>('/periods') });
  const m = useMutation({
    mutationFn: (c: { month: string; lock: boolean }) => (c.lock ? post('/periods/lock', { month: c.month }) : del(`/periods/lock/${c.month}`)),
    onSuccess: (_, c) => {
      void qc.invalidateQueries({ queryKey: ['periods'] });
      toast.success(c.lock ? `${monthLabel(c.month)} clôturé.` : `${monthLabel(c.month)} rouvert.`);
      setConfirm(null);
    },
  });
  const manage = can('periods.close');
  const now = currentMonth();
  return (
    <>
      <PageHeader
        title="Périodes"
        description="Un mois clôturé n’accepte plus aucune écriture : les pièces qui y arriveraient deviennent des anomalies. La clôture exige un mois terminé et sans anomalie ouverte."
      />
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty={<EmptyState title="Aucune période" description="Les mois apparaissent avec leurs premières écritures." />}>
        {(list) => (
          <Card>
            <Table>
              <THead>
                <Tr>
                  <Th>Mois</Th>
                  <Th className="text-end">Pièces</Th>
                  <Th className="text-end">Total des débits</Th>
                  <Th>Anomalies</Th>
                  <Th>État</Th>
                  <Th className="text-end">
                    <span className="sr-only">Action</span>
                  </Th>
                </Tr>
              </THead>
              <TBody>
                {list.map((p) => (
                  <Tr key={p.month}>
                    <Td className="font-medium capitalize">{monthLabel(p.month)}</Td>
                    <Td className="text-end tabular-nums">
                      <Link href={`/ecritures?from=${p.month}-01&to=${monthEnd(p.month)}`} className="text-primary hover:underline">
                        {p.entries}
                      </Link>
                    </Td>
                    <Td className="text-end tabular-nums">{dt(p.total)}</Td>
                    <Td>
                      {p.openAnomalies ? (
                        <Link href="/anomalies" className="text-sm font-semibold text-danger hover:underline">
                          {p.openAnomalies} à traiter
                        </Link>
                      ) : (
                        <span className="text-sm text-muted-foreground">aucune</span>
                      )}
                    </Td>
                    <Td>
                      {p.locked ? (
                        <Badge tone="neutral">
                          <Lock className="me-1 size-3" aria-hidden /> clôturé {p.lockedAt ? `le ${fmtDateTime(p.lockedAt)}` : ''}
                        </Badge>
                      ) : p.month >= now ? (
                        <Badge tone="info">en cours</Badge>
                      ) : (
                        <Badge tone="warning">ouvert</Badge>
                      )}
                    </Td>
                    <Td className="text-end">
                      {manage &&
                        (p.locked ? (
                          <Button size="sm" variant="ghost" onClick={() => setConfirm({ month: p.month, lock: false })}>
                            <LockOpen className="size-4" aria-hidden /> Rouvrir
                          </Button>
                        ) : (
                          p.month < now && (
                            <Button size="sm" variant="outline" onClick={() => setConfirm({ month: p.month, lock: true })}>
                              <Lock className="size-4" aria-hidden /> Clôturer
                            </Button>
                          )
                        ))}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </Card>
        )}
      </QueryState>
      <Dialog
        open={!!confirm}
        onOpenChange={(o) => {
          if (!o) {
            setConfirm(null);
            m.reset();
          }
        }}
        title={confirm ? `${confirm.lock ? 'Clôturer' : 'Rouvrir'} ${monthLabel(confirm.month)} ?` : ''}
        description={
          confirm?.lock
            ? 'Plus aucune pièce ne pourra être datée de ce mois. Les envois tardifs des autres logiciels deviendront des anomalies.'
            : 'Le mois accepte à nouveau les écritures. La réouverture est tracée dans le journal d’audit.'
        }
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirm(null)}>
              Annuler
            </Button>
            <Button variant={confirm?.lock ? 'default' : 'danger'} loading={m.isPending} onClick={() => confirm && m.mutate(confirm)}>
              {confirm?.lock ? 'Clôturer' : 'Rouvrir'}
            </Button>
          </>
        }
      >
        <FormError error={m.error} />
      </Dialog>
    </>
  );
}
