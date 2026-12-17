'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { PageHeader } from '@/components/shell/app-shell';
import { Card } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';

interface Entry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  userName: string | null;
  ip: string | null;
  createdAt: string;
  data: unknown;
}

const TYPES = ['', 'WorkSheet', 'HarvestLot', 'Treatment', 'Cycle', 'Greenhouse', 'Worker', 'Invoice', 'Customer', 'User', 'Suite', 'Session'];
const LINKS: Record<string, [string, string]> = {
  WorkSheet: ['/pointage/', 'fiche'],
  HarvestLot: ['/recolte/', 'lot'],
  Cycle: ['/cycles/', 'cycle'],
  Worker: ['/salaries/', 'salarié'],
  Invoice: ['/ventes/', 'facture'],
};

export default function JournalPage() {
  const [type, setType] = useState('');
  const params = new URLSearchParams({ limit: '200' });
  if (type) params.set('entityType', type);
  const q = useQuery({ queryKey: ['audit-all', params.toString()], queryFn: () => api<Entry[]>(`/audit?${params}`), placeholderData: keepPreviousData });
  return (
    <>
      <PageHeader title="Journal" description="Toutes les actions, y compris les consultations de données personnelles. Non modifiable." />
      <Card>
        <div className="border-b border-border p-3">
          <Select className="w-52" value={type} onChange={(e) => setType(e.target.value)} aria-label="Type">
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {t || 'Tous les objets'}
              </option>
            ))}
          </Select>
        </div>
        <QueryState query={q}>
          {(d) => (
            <>
              <Table>
                <THead>
                  <tr>
                    <Th>Date</Th>
                    <Th>Action</Th>
                    <Th>Par</Th>
                    <Th className="hidden md:table-cell">Détail</Th>
                  </tr>
                </THead>
                <TBody>
                  {d.map((a) => (
                    <Tr key={a.id}>
                      <Td className="whitespace-nowrap text-muted-foreground">{fmtDateTime(a.createdAt)}</Td>
                      <Td>
                        <span className="font-mono text-xs">{a.action}</span>
                        {a.entityId && LINKS[a.entityType] && (
                          <Link href={`${LINKS[a.entityType][0]}${a.entityId}`} className="ms-2 text-xs text-secondary hover:underline">
                            {LINKS[a.entityType][1]}
                          </Link>
                        )}
                      </Td>
                      <Td>{a.userName ?? 'système'}</Td>
                      <Td className="hidden max-w-sm truncate font-mono text-xs text-muted-foreground md:table-cell">{a.data ? JSON.stringify(a.data) : ''}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
              <p className="border-t border-border p-3 text-xs text-muted-foreground">200 dernières entrées.</p>
            </>
          )}
        </QueryState>
      </Card>
    </>
  );
}
