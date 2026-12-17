'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select } from '@/components/ui/input';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { ComptaBadge, InvoiceStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { fmtDate, kg, money } from '@/lib/format';
import type { Customer, Invoice } from '@/lib/types';
import { useAuth } from '@/providers/auth';

export default function SalesPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'invoices' | 'customers'>('invoices');
  return (
    <>
      <PageHeader
        title="Ventes"
        description="Factures clients (local et export). À l’émission, la facture part vers EasyCompta qui la comptabilise et renvoie son statut et les règlements."
        actions={
          can('sales.write') &&
          tab === 'invoices' && (
            <Button asChild>
              <Link href="/ventes/nouvelle">
                <Plus /> Nouvelle facture
              </Link>
            </Button>
          )
        }
      />
      <div role="tablist" className="mb-4 flex gap-1 border-b border-border">
        {(
          [
            ['invoices', 'Factures'],
            ['customers', 'Clients'],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}
          >
            {l}
          </button>
        ))}
      </div>
      {tab === 'invoices' ? <Invoices /> : <Customers />}
    </>
  );
}

function Invoices() {
  const [status, setStatus] = useState('');
  const q = useQuery({ queryKey: ['invoices', status], queryFn: () => api<Invoice[]>(`/invoices${status ? `?status=${status}` : ''}`) });
  return (
    <>
      <div className="mb-4">
        <Select aria-label="Statut" value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
          <option value="">Toutes</option>
          <option value="DRAFT">Brouillons</option>
          <option value="ISSUED">Émises</option>
        </Select>
      </div>
      <Card>
        <QueryState query={q} isEmpty={(d) => d.length === 0} empty={<EmptyState title="Aucune facture" />}>
          {(rows) => (
            <Table>
              <THead>
                <tr>
                  <Th>Numéro</Th>
                  <Th>Client</Th>
                  <Th>Date · échéance</Th>
                  <Th className="text-end">Quantité</Th>
                  <Th className="text-end">Total TTC</Th>
                  <Th>Statut</Th>
                </tr>
              </THead>
              <TBody>
                {rows.map((i) => (
                  <Tr key={i.id}>
                    <Td>
                      <Link href={`/ventes/${i.id}`} className="font-mono text-xs font-semibold text-secondary hover:underline">
                        {i.number ?? 'Brouillon'}
                      </Link>
                    </Td>
                    <Td>
                      {i.customer.name}
                      <p className="text-xs text-muted-foreground">{i.market === 'EXPORT' ? `Export · ${i.customer.country}` : 'Local'}</p>
                    </Td>
                    <Td className="whitespace-nowrap text-sm">
                      {fmtDate(i.issuedOn)}
                      <p className={cn('text-xs', i.overdue ? 'text-danger' : 'text-muted-foreground')}>éch. {fmtDate(i.dueOn)}</p>
                    </Td>
                    <Td className="text-end tabular-nums">{kg(i.totalKg)}</Td>
                    <Td className="text-end tabular-nums">
                      {money(i.totalInclTax, i.currency)}
                      {i.currency !== 'TND' && <p className="text-xs text-muted-foreground">{money(i.totalTnd, 'TND')}</p>}
                    </Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        <InvoiceStatusBadge inv={i} />
                        <ComptaBadge status={i.comptaStatus} />
                      </div>
                    </Td>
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

function Customers() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['customers'], queryFn: () => api<Customer[]>('/customers') });
  const [edit, setEdit] = useState<Customer | 'new' | null>(null);
  return (
    <>
      {can('sales.write') && (
        <div className="mb-4">
          <Button variant="outline" onClick={() => setEdit('new')}>
            <Plus /> Nouveau client
          </Button>
        </div>
      )}
      <Card>
        <QueryState query={q} isEmpty={(d) => d.length === 0} empty={<EmptyState title="Aucun client" />}>
          {(rows) => (
            <Table>
              <THead>
                <tr>
                  <Th>Client</Th>
                  <Th>Marché</Th>
                  <Th>Devise</Th>
                  <Th>Paiement</Th>
                  <Th />
                </tr>
              </THead>
              <TBody>
                {rows.map((c) => (
                  <Tr key={c.id} className={c.active ? '' : 'opacity-60'}>
                    <Td>
                      <p className="font-medium">{c.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {c.code} · {c.country}
                        {!c.active && ' · désactivé'}
                      </p>
                    </Td>
                    <Td>{c.market === 'EXPORT' ? <Badge tone="info">Export</Badge> : <Badge>Local</Badge>}</Td>
                    <Td>{c.currency}</Td>
                    <Td>{c.paymentTermsDays} jours</Td>
                    <Td className="text-end">
                      {can('sales.write') && (
                        <Button size="icon" variant="ghost" aria-label={`Modifier ${c.name}`} onClick={() => setEdit(c)}>
                          <Pencil />
                        </Button>
                      )}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </QueryState>
      </Card>
      {edit && <CustomerDialog customer={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function CustomerDialog({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    code: customer?.code ?? '',
    name: customer?.name ?? '',
    country: customer?.country ?? 'TN',
    market: customer?.market ?? 'LOCAL',
    currency: customer?.currency ?? 'TND',
    paymentTermsDays: String(customer?.paymentTermsDays ?? 30),
    active: customer?.active ?? true,
  });
  const m = useMutation({
    mutationFn: () => {
      const { code, ...rest } = f;
      return customer ? api(`/customers/${customer.id}`, { method: 'PATCH', body: rest }) : api('/customers', { method: 'POST', body: { ...rest, code: code.toUpperCase() } });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customers'] });
      toast.success(customer ? 'Client modifié' : 'Client créé');
      onClose();
    },
  });
  const fe = m.error instanceof ApiError ? m.error.fields : {};
  const set = (k: 'code' | 'name' | 'country' | 'currency' | 'paymentTermsDays') => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={customer ? `Modifier ${customer.name}` : 'Nouveau client'}
      description="Le code client est la clé partagée avec EasyCompta (compte auxiliaire) : il ne change plus après création."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button loading={m.isPending} onClick={() => m.mutate()}>
            Enregistrer
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <FormError error={m.error} />
        </div>
        <Field label="Code" htmlFor="c" error={fe.code} required>
          <Input id="c" value={f.code} disabled={!!customer} onChange={set('code')} />
        </Field>
        <Field label="Raison sociale" htmlFor="n" error={fe.name} required>
          <Input id="n" value={f.name} onChange={set('name')} />
        </Field>
        <Field label="Marché" htmlFor="m" error={fe.market}>
          <Select
            id="m"
            value={f.market}
            onChange={(e) => {
              const market = e.target.value as Customer['market'];
              setF({ ...f, market, ...(market === 'LOCAL' ? { currency: 'TND', country: 'TN' } : f.currency === 'TND' ? { currency: 'EUR' } : {}) });
            }}
          >
            <option value="LOCAL">Local</option>
            <option value="EXPORT">Export</option>
          </Select>
        </Field>
        <Field label="Pays (ISO)" htmlFor="p" error={fe.country}>
          <Input id="p" maxLength={2} value={f.country} onChange={set('country')} />
        </Field>
        <Field label="Devise" htmlFor="d" error={fe.currency}>
          <Input id="d" maxLength={3} value={f.currency} onChange={set('currency')} />
        </Field>
        <Field label="Délai de paiement (jours)" htmlFor="t" error={fe.paymentTermsDays}>
          <Input id="t" inputMode="numeric" value={f.paymentTermsDays} onChange={set('paymentTermsDays')} />
        </Field>
        {customer && <Checkbox label="Client actif" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />}
      </div>
    </Dialog>
  );
}
