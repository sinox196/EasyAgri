'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import type { Page } from '@/lib/types';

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

const TYPES = ['', 'Employee', 'Contract', 'Qualification', 'User', 'Team', 'Site', 'Session'];

export default function JournalPage() {
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (type) params.set('entityType', type);
  const q = useQuery({ queryKey: ['audit-all', params.toString()], queryFn: () => api<Page<Entry>>(`/audit?${params}`), placeholderData: keepPreviousData });
  return (
    <>
      <PageHeader title="Journal" description="Toutes les actions, y compris les consultations de données personnelles. Non modifiable." />
      <Card>
        <div className="border-b border-border p-3">
          <Select className="w-52" value={type} onChange={(e) => (setType(e.target.value), setPage(1))} aria-label="Type">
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
                  {d.items.map((a) => (
                    <Tr key={a.id}>
                      <Td className="whitespace-nowrap text-muted-foreground">{fmtDateTime(a.createdAt)}</Td>
                      <Td>
                        <span className="font-mono text-xs">{a.action}</span>
                        {a.entityType === 'Employee' && a.entityId && (
                          <Link href={`/salaries/${a.entityId}`} className="ms-2 text-xs text-secondary hover:underline">
                            dossier
                          </Link>
                        )}
                      </Td>
                      <Td>{a.userName ?? 'système'}</Td>
                      <Td className="hidden max-w-sm truncate font-mono text-xs text-muted-foreground md:table-cell">{a.data ? JSON.stringify(a.data) : ''}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
              <div className="flex items-center justify-end gap-2 border-t border-border p-3 text-sm">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Précédent
                </Button>
                <span>Page {d.page}</span>
                <Button variant="outline" size="sm" disabled={page * d.pageSize >= d.total} onClick={() => setPage((p) => p + 1)}>
                  Suivant
                </Button>
              </div>
            </>
          )}
        </QueryState>
      </Card>
    </>
  );
}
