'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { SheetStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError } from '@/lib/api';
import { fmtDate, kg, todayIso } from '@/lib/format';
import type { SheetRow, WorkerRow } from '@/lib/types';
import { useAuth } from '@/providers/auth';

export default function SheetsPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState<'ALL' | 'DRAFT' | 'VALIDATED'>('ALL');
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['sheets', status], queryFn: () => api<SheetRow[]>(`/sheets?status=${status}`) });
  return (
    <>
      <PageHeader
        title="Pointage"
        description="Une fiche par équipe et par jour : qui a travaillé, dans quelle serre, à quelle activité, combien d’heures (pauses exclues). Validée, elle part vers la paie (EasyRH & Paie)."
        actions={
          can('work.write') && (
            <Button onClick={() => setOpen(true)}>
              <Plus /> Nouvelle fiche
            </Button>
          )
        }
      />
      <Card>
        <div className="border-b border-border p-3">
          <Select className="w-52" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Statut">
            <option value="ALL">Toutes les fiches (30 j)</option>
            <option value="DRAFT">En saisie</option>
            <option value="VALIDATED">Validées</option>
          </Select>
        </div>
        <QueryState query={q} isEmpty={(d) => d.length === 0} empty={<EmptyState title="Aucune fiche sur la période" description="Créez la fiche du jour de chaque équipe." />}>
          {(rows) => (
            <Table>
              <THead>
                <tr>
                  <Th>Date</Th>
                  <Th>Fiche</Th>
                  <Th className="text-end">Personnes</Th>
                  <Th className="text-end">Heures</Th>
                  <Th className="hidden text-end sm:table-cell">Kilos attribués</Th>
                  <Th>Statut</Th>
                </tr>
              </THead>
              <TBody>
                {rows.map((s) => (
                  <Tr key={s.id}>
                    <Td className="whitespace-nowrap">{fmtDate(s.workDate)}</Td>
                    <Td>
                      <Link href={`/pointage/${s.id}`} className="font-medium text-secondary hover:underline">
                        {s.label}
                      </Link>
                      {s.teamCode && <span className="ms-2 text-xs text-muted-foreground">{s.teamCode}</span>}
                    </Td>
                    <Td className="text-end tabular-nums">{s.workers}</Td>
                    <Td className="text-end tabular-nums">{s.hours.replace('.', ',')} h</Td>
                    <Td className="hidden text-end tabular-nums sm:table-cell">{Number(s.netKg) ? kg(s.netKg) : '—'}</Td>
                    <Td>
                      <SheetStatusBadge status={s.status} />
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </QueryState>
      </Card>
      <NewSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function NewSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [f, setF] = useState({ workDate: todayIso(), label: '', teamCode: '' });
  const teams = useQuery({ queryKey: ['workers', 'teams'], queryFn: () => api<{ items: WorkerRow[]; teams: string[] }>('/workers'), enabled: open });
  const m = useMutation({
    mutationFn: () => api<{ id: string }>('/sheets', { method: 'POST', body: { workDate: f.workDate, label: f.label || (f.teamCode ? `Équipe ${f.teamCode}` : 'Fiche du jour'), teamCode: f.teamCode || null } }),
    onSuccess: (r) => router.push(`/pointage/${r.id}`),
  });
  const fe = m.error instanceof ApiError ? m.error.fields : {};
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Nouvelle fiche de pointage"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button loading={m.isPending} onClick={() => m.mutate()}>
            Créer et saisir
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError error={m.error} />
        <Field label="Date" htmlFor="d" error={fe.workDate} required>
          <Input id="d" type="date" max={todayIso()} value={f.workDate} onChange={(e) => setF({ ...f, workDate: e.target.value })} />
        </Field>
        <Field label="Équipe" htmlFor="t" hint="Les membres de l’équipe pourront être ajoutés d’un clic.">
          <Select id="t" value={f.teamCode} onChange={(e) => setF({ ...f, teamCode: e.target.value })}>
            <option value="">—</option>
            {teams.data?.teams.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Intitulé" htmlFor="l" error={fe.label} hint="Ex. « Serres 1-4 — équipe matin ».">
          <Input id="l" value={f.label} placeholder={f.teamCode ? `Équipe ${f.teamCode}` : 'Fiche du jour'} onChange={(e) => setF({ ...f, label: e.target.value })} />
        </Field>
      </div>
    </Dialog>
  );
}
