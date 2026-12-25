'use client';

import { JOURNAL_CODES, JOURNALS } from '@easy/compta-shared';
import { useQuery } from '@tanstack/react-query';
import { Download, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { PageHeader } from '@/components/shell/app-shell';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { EmptyState, QueryState } from '@/components/ui/states';
import { OriginBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, download } from '@/lib/api';
import { dt, fmtDate, todayIso } from '@/lib/format';
import type { Entry } from '@/lib/types';
import { useAuth } from '@/providers/auth';

function monthStart(): string {
  return `${todayIso().slice(0, 7)}-01`;
}

function Entries() {
  const sp = useSearchParams();
  const router = useRouter();
  const { can } = useAuth();
  const [f, setF] = useState({ journal: sp.get('journal') ?? '', from: sp.get('from') ?? monthStart(), to: sp.get('to') ?? todayIso(), q: sp.get('q') ?? '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();
  const q = useQuery({ queryKey: ['entries', qs], queryFn: () => api<Entry[]>(`/entries?${qs}`) });
  const set = (k: keyof typeof f, v: string) => {
    const next = { ...f, [k]: v };
    setF(next);
    router.replace(`/ecritures?${new URLSearchParams(Object.entries(next).filter(([, x]) => x) as [string, string][]).toString()}`);
  };
  return (
    <>
      <PageHeader
        title="Écritures"
        description="Journal général : pièces reçues d’EasyAgri, EasyRH & Paie et EasyStock, encaissements et saisies. Une pièce validée ne se modifie plus : elle se contrepasse."
        actions={
          <>
            <Button variant="outline" onClick={() => void download(`/reports/journal.csv?${new URLSearchParams({ from: f.from, to: f.to, ...(f.journal ? { journal: f.journal } : {}) })}`)}>
              <Download className="size-4" aria-hidden /> Export CSV
            </Button>
            {can('entries.write') && (
              <Link href="/ecritures/nouvelle" className={buttonVariants()}>
                <Plus className="size-4" aria-hidden /> Saisir une pièce
              </Link>
            )}
          </>
        }
      />
      <Card className="mb-4 flex flex-wrap items-end gap-3 p-3">
        <label className="text-xs font-medium text-muted-foreground">
          Journal
          <Select className="mt-1 w-48" value={f.journal} onChange={(e) => set('journal', e.target.value)}>
            <option value="">Tous les journaux</option>
            {JOURNAL_CODES.map((j) => (
              <option key={j} value={j}>
                {j} · {JOURNALS[j].label}
              </option>
            ))}
          </Select>
        </label>
        <label className="text-xs font-medium text-muted-foreground">
          Du
          <Input className="mt-1 w-40" type="date" value={f.from} onChange={(e) => set('from', e.target.value)} />
        </label>
        <label className="text-xs font-medium text-muted-foreground">
          Au
          <Input className="mt-1 w-40" type="date" value={f.to} onChange={(e) => set('to', e.target.value)} />
        </label>
        <label className="flex-1 text-xs font-medium text-muted-foreground">
          Recherche
          <Input className="mt-1" placeholder="Numéro, libellé, référence ou compte…" value={f.q} onChange={(e) => set('q', e.target.value)} />
        </label>
      </Card>
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty={<EmptyState title="Aucune écriture" description="Aucune pièce ne correspond à ces critères sur la période." />}>
        {(list) => (
          <Card>
            <Table>
              <THead>
                <Tr>
                  <Th>Pièce</Th>
                  <Th>Date</Th>
                  <Th>Libellé</Th>
                  <Th>Origine</Th>
                  <Th className="text-end">Montant</Th>
                </Tr>
              </THead>
              <TBody>
                {list.map((e) => (
                  <Tr key={e.id} className={e.reversedBy ? 'text-muted-foreground' : undefined}>
                    <Td className="whitespace-nowrap font-mono text-xs">
                      <Link href={`/ecritures/${e.id}`} className="font-semibold text-primary hover:underline">
                        {e.number}
                      </Link>
                    </Td>
                    <Td className="whitespace-nowrap">{fmtDate(e.entryDate)}</Td>
                    <Td>
                      <span className={e.reversedBy ? 'line-through' : undefined}>{e.label}</span>
                      {e.reference && <span className="ms-2 text-xs text-muted-foreground">réf. {e.reference}</span>}
                      {e.reversedBy && <span className="ms-2 text-xs">contrepassée par {e.reversedBy.number}</span>}
                    </Td>
                    <Td>
                      <OriginBadge origin={e.origin} sourceApp={e.sourceApp} />
                    </Td>
                    <Td className="whitespace-nowrap text-end tabular-nums">{dt(e.total)}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
              {list.length} pièce(s){list.length >= 500 ? ' (500 premières : affinez la période)' : ''} · total des débits {dt(list.reduce((a, e) => a + Number(e.total), 0))}
            </p>
          </Card>
        )}
      </QueryState>
    </>
  );
}

export default function EntriesPage() {
  return (
    <Suspense>
      <Entries />
    </Suspense>
  );
}
