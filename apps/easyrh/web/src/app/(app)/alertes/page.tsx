'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { PageHeader } from '@/components/shell/app-shell';
import { Card } from '@/components/ui/card';
import { EmptyState, QueryState } from '@/components/ui/states';
import { LevelBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { daysLabel, fmtDate } from '@/lib/format';
import type { Alert } from '@/lib/types';

const KINDS: Record<Alert['kind'], string> = {
  QUALIFICATION_EXPIRED: 'Habilitation expirée',
  QUALIFICATION_EXPIRING: 'Habilitation à renouveler',
  CONTRACT_ENDING: 'Fin de contrat',
  NO_CONTRACT: 'Sans contrat',
};

export default function AlertsPage() {
  const q = useQuery({ queryKey: ['alerts'], queryFn: () => api<Alert[]>('/alerts') });
  const [level, setLevel] = useState<'' | Alert['level']>('');
  const filters: { v: '' | Alert['level']; label: string }[] = [
    { v: '', label: 'Toutes' },
    { v: 'danger', label: 'Dépassées' },
    { v: 'warning', label: 'Sous 7 jours' },
    { v: 'info', label: 'Sous 30 jours' },
  ];
  return (
    <>
      <PageHeader title="Alertes" description="Habilitations et contrats arrivant à échéance (J-30, J-7), calculées chaque jour." />
      <div className="mb-3 flex flex-wrap gap-2">
        {filters.map((f) => (
          <button
            key={f.v}
            onClick={() => setLevel(f.v)}
            className={`min-h-9 rounded-full border px-4 text-sm ${level === f.v ? 'border-foreground bg-foreground text-background' : 'border-border hover:bg-muted'}`}
          >
            {f.label}
            {q.data && <span className="ms-1.5 opacity-70">{f.v ? q.data.filter((a) => a.level === f.v).length : q.data.length}</span>}
          </button>
        ))}
      </div>
      <Card>
        <QueryState query={q} isEmpty={(d) => d.length === 0} empty={<EmptyState title="Rien à signaler" description="Aucune échéance dans les 30 prochains jours." />}>
          {(d) => (
            <Table>
              <THead>
                <tr>
                  <Th>Échéance</Th>
                  <Th>Salarié</Th>
                  <Th>Objet</Th>
                  <Th className="hidden sm:table-cell">Équipe</Th>
                </tr>
              </THead>
              <TBody>
                {d
                  .filter((a) => !level || a.level === level)
                  .map((a, i) => (
                    <Tr key={i}>
                      <Td>
                        <LevelBadge level={a.level}>{daysLabel(a.days)}</LevelBadge>
                        <p className="mt-1 text-xs text-muted-foreground">{fmtDate(a.dueOn)}</p>
                      </Td>
                      <Td>
                        <Link href={`/salaries/${a.employee.id}`} className="font-semibold hover:underline">
                          {a.employee.name}
                        </Link>
                        <p className="font-mono text-xs text-muted-foreground">{a.employee.matricule}</p>
                      </Td>
                      <Td>
                        <p>{KINDS[a.kind]}</p>
                        <p className="text-xs text-muted-foreground">{a.label}</p>
                      </Td>
                      <Td className="hidden text-muted-foreground sm:table-cell">{a.employee.team ?? '—'}</Td>
                    </Tr>
                  ))}
              </TBody>
            </Table>
          )}
        </QueryState>
      </Card>
    </>
  );
}
