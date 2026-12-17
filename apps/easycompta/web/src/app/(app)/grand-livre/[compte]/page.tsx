'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { dt, fmtDate, todayIso } from '@/lib/format';
import type { Ledger } from '@/lib/types';

/** Solde avec son sens : D (débiteur) ou C (créditeur). */
function bal(v: string): string {
  const n = Number(v);
  return n === 0 ? '0' : `${dt(Math.abs(n), false)} ${n > 0 ? 'D' : 'C'}`;
}

function GeneralLedger() {
  const { compte } = useParams<{ compte: string }>();
  const sp = useSearchParams();
  const [p, setP] = useState({ from: sp.get('from') ?? `${todayIso().slice(0, 4)}-01-01`, to: sp.get('to') ?? todayIso() });
  const qs = new URLSearchParams(p).toString();
  const q = useQuery({ queryKey: ['ledger', compte, qs], queryFn: () => api<Ledger>(`/reports/ledger/${compte}?${qs}`) });
  return (
    <QueryState query={q}>
      {(d) => (
        <>
          <PageHeader
            title={
              <span className="flex items-center gap-3">
                <span className="font-mono">{d.account.code}</span> {d.account.label}
                {!d.account.active && <Badge tone="neutral">désactivé</Badge>}
              </span>
            }
            description="Grand livre du compte : chaque ligne avec son solde progressif."
            actions={
              <Link href="/balance" className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-semibold hover:bg-muted">
                <ArrowLeft className="size-4" aria-hidden /> Balance
              </Link>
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
          <Card>
            <Table>
              <THead>
                <Tr>
                  <Th>Date</Th>
                  <Th>Pièce</Th>
                  <Th>Libellé</Th>
                  <Th>Tiers</Th>
                  <Th className="text-end">Débit</Th>
                  <Th className="text-end">Crédit</Th>
                  <Th className="text-end">Solde</Th>
                </Tr>
              </THead>
              <TBody>
                <Tr className="bg-muted/30 text-muted-foreground">
                  <Td colSpan={6}>Solde au {fmtDate(d.from)}</Td>
                  <Td className="text-end tabular-nums">{bal(d.opening)}</Td>
                </Tr>
                {d.lines.map((l, i) => (
                  <Tr key={`${l.entryId}-${i}`}>
                    <Td className="whitespace-nowrap">{fmtDate(l.entryDate)}</Td>
                    <Td className="whitespace-nowrap font-mono text-xs">
                      <Link href={`/ecritures/${l.entryId}`} className="text-primary hover:underline">
                        {l.number}
                      </Link>
                    </Td>
                    <Td>{l.label}</Td>
                    <Td className="text-xs">{l.thirdParty ?? ''}</Td>
                    <Td className="text-end tabular-nums">{Number(l.debit) ? dt(l.debit, false) : ''}</Td>
                    <Td className="text-end tabular-nums">{Number(l.credit) ? dt(l.credit, false) : ''}</Td>
                    <Td className="whitespace-nowrap text-end tabular-nums">{bal(l.balance)}</Td>
                  </Tr>
                ))}
                <Tr className="bg-muted/50 font-semibold">
                  <Td colSpan={4}>Totaux et solde au {fmtDate(d.to)}</Td>
                  <Td className="text-end tabular-nums">{dt(d.debit, false)}</Td>
                  <Td className="text-end tabular-nums">{dt(d.credit, false)}</Td>
                  <Td className="whitespace-nowrap text-end tabular-nums">{bal(d.closing)}</Td>
                </Tr>
              </TBody>
            </Table>
          </Card>
        </>
      )}
    </QueryState>
  );
}

export default function GeneralLedgerPage() {
  return (
    <Suspense>
      <GeneralLedger />
    </Suspense>
  );
}
