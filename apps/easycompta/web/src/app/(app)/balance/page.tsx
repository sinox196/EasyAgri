'use client';

import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useState } from 'react';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState, QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, download } from '@/lib/api';
import { dt, todayIso } from '@/lib/format';
import type { TrialBalance } from '@/lib/types';
import { cn } from '@/lib/utils';

/** Solde affiché côté débit (positif) ou crédit (négatif). */
function Side({ v }: { v: string }) {
  const n = Number(v);
  return (
    <>
      <Td className="text-end tabular-nums">{n > 0 ? dt(n, false) : ''}</Td>
      <Td className="text-end tabular-nums">{n < 0 ? dt(-n, false) : ''}</Td>
    </>
  );
}

export default function BalancePage() {
  const [p, setP] = useState({ from: `${todayIso().slice(0, 4)}-01-01`, to: todayIso() });
  const qs = new URLSearchParams(p).toString();
  const q = useQuery({ queryKey: ['trial-balance', qs], queryFn: () => api<TrialBalance>(`/reports/trial-balance?${qs}`), enabled: !!p.from && !!p.to });
  return (
    <>
      <PageHeader
        title="Balance générale"
        description="Soldes d’ouverture, mouvements de la période et soldes de clôture par compte, regroupés par classe."
        actions={
          <Button variant="outline" onClick={() => void download(`/reports/trial-balance.csv?${qs}`)}>
            <Download className="size-4" aria-hidden /> Export CSV
          </Button>
        }
      />
      <Card className="mb-4 flex flex-wrap items-end gap-3 p-3">
        <label className="text-xs font-medium text-muted-foreground">
          Du
          <Input className="mt-1 w-40" type="date" value={p.from} onChange={(e) => setP({ ...p, from: e.target.value })} />
        </label>
        <label className="text-xs font-medium text-muted-foreground">
          Au
          <Input className="mt-1 w-40" type="date" value={p.to} onChange={(e) => setP({ ...p, to: e.target.value })} />
        </label>
      </Card>
      <QueryState query={q} isEmpty={(d) => d.lines.length === 0} empty={<EmptyState title="Balance vide" description="Aucun compte mouvementé jusqu’à cette date." />}>
        {(d) => (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Card className="p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Produits de la période</p>
                <p className="mt-1 text-xl font-bold tabular-nums">{dt(d.result.products)}</p>
              </Card>
              <Card className="p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Charges de la période</p>
                <p className="mt-1 text-xl font-bold tabular-nums">{dt(d.result.charges)}</p>
              </Card>
              <Card className="p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{Number(d.result.result) >= 0 ? 'Bénéfice' : 'Perte'}</p>
                <p className={cn('mt-1 text-xl font-bold tabular-nums', Number(d.result.result) < 0 && 'text-danger')}>{dt(d.result.result)}</p>
              </Card>
            </div>
            <Card>
              <Table>
                <THead>
                  <Tr>
                    <Th rowSpan={2}>Compte</Th>
                    <Th colSpan={2} className="text-center">
                      Ouverture
                    </Th>
                    <Th colSpan={2} className="text-center">
                      Mouvements
                    </Th>
                    <Th colSpan={2} className="text-center">
                      Clôture
                    </Th>
                  </Tr>
                  <Tr>
                    {['Débit', 'Crédit', 'Débit', 'Crédit', 'Débit', 'Crédit'].map((h, i) => (
                      <Th key={i} className="text-end">
                        {h}
                      </Th>
                    ))}
                  </Tr>
                </THead>
                <TBody>
                  {d.classes.map((c) => (
                    <Fragment key={c.cls}>
                      <Tr className="bg-muted/30">
                        <Td colSpan={7} className="py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          Classe {c.cls} · {c.label}
                        </Td>
                      </Tr>
                      {d.lines
                        .filter((l) => l.cls === c.cls)
                        .map((l) => (
                          <Tr key={l.account}>
                            <Td>
                              <Link href={`/grand-livre/${l.account}?from=${p.from}&to=${p.to}`} className="font-mono text-xs text-primary hover:underline">
                                {l.account}
                              </Link>
                              <span className="ms-2">{l.label}</span>
                            </Td>
                            <Side v={l.opening} />
                            <Td className="text-end tabular-nums">{Number(l.debit) ? dt(l.debit, false) : ''}</Td>
                            <Td className="text-end tabular-nums">{Number(l.credit) ? dt(l.credit, false) : ''}</Td>
                            <Side v={l.closing} />
                          </Tr>
                        ))}
                      <Tr className="font-semibold">
                        <Td className="text-xs text-muted-foreground">Total classe {c.cls}</Td>
                        <Side v={c.opening} />
                        <Td className="text-end tabular-nums">{dt(c.debit, false)}</Td>
                        <Td className="text-end tabular-nums">{dt(c.credit, false)}</Td>
                        <Side v={c.closing} />
                      </Tr>
                    </Fragment>
                  ))}
                  <Tr className="bg-muted/50 font-bold">
                    <Td>Total général</Td>
                    <Side v={d.total.opening} />
                    <Td className="text-end tabular-nums">{dt(d.total.debit, false)}</Td>
                    <Td className="text-end tabular-nums">{dt(d.total.credit, false)}</Td>
                    <Side v={d.total.closing} />
                  </Tr>
                </TBody>
              </Table>
              <p className={cn('border-t border-border px-4 py-2 text-xs', d.total.debit === d.total.credit ? 'text-success' : 'text-danger')}>
                {d.total.debit === d.total.credit ? 'Balance équilibrée : total des débits égal au total des crédits.' : 'Balance déséquilibrée : contactez le support.'}
              </p>
            </Card>
          </div>
        )}
      </QueryState>
    </>
  );
}
