'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { BarList } from '@/components/charts';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { EmptyState, FormError, QueryState } from '@/components/ui/states';
import { BUCKET_LABELS, BucketBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError, patch, post } from '@/lib/api';
import { dt, fmtDate, money, todayIso } from '@/lib/format';
import type { Customer, Receivable, Receivables } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth';

const mil = (v: string) => Math.round(Number((v || '0').replace(',', '.')) * 1000) || 0;

function InvoiceDialog({ number, onClose }: { number: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['receivable', number], queryFn: () => api<Receivable>(`/receivables/${encodeURIComponent(number!)}`), enabled: !!number });
  const r = q.data;
  const [f, setF] = useState({ paidOn: todayIso(), amount: '', exchangeRate: '1', treasury: 'BANQUE', reference: '' });
  useEffect(() => {
    if (r) setF({ paidOn: todayIso(), amount: r.remainingCurrency, exchangeRate: r.currency === 'TND' ? '1' : r.exchangeRate.replace(/0+$/, '').replace(/\.$/, ''), treasury: 'BANQUE', reference: '' });
  }, [r]);
  const m = useMutation({
    mutationFn: () => post<Receivable>('/payments', { ...f, invoiceNumber: number, reference: f.reference || null }),
    onSuccess: (x) => {
      void qc.invalidateQueries({ queryKey: ['receivables'] });
      void qc.invalidateQueries({ queryKey: ['receivable'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      void qc.invalidateQueries({ queryKey: ['entries'] });
      toast.success(x.fullyPaid ? `Facture ${x.invoiceNumber} soldée.` : `Encaissement enregistré : reste ${money(x.remainingCurrency, x.currency)}.`);
    },
  });
  const errors = m.error instanceof ApiError ? m.error.fields : {};
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };
  // Aperçu de l'écart de change : contre-valeur au cours du jour moins contre-valeur au cours de la facture.
  const fx = r && r.currency !== 'TND' ? Math.round((mil(f.amount) * Number(f.exchangeRate.replace(',', '.'))) - mil(f.amount) * Number(r.exchangeRate)) : 0;
  return (
    <Dialog open={!!number} onOpenChange={(o) => !o && onClose()} title={`Facture ${number ?? ''}`} description={r ? `${r.customerName} · ${r.market === 'EXPORT' ? 'export' : 'marché local'}` : undefined} size="lg">
      {q.isLoading || !r ? (
        <p className="text-sm text-muted-foreground">Chargement…</p>
      ) : (
        <div className="space-y-5">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs text-muted-foreground">Émise le</dt>
              <dd>{fmtDate(r.issuedOn)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Échéance</dt>
              <dd>
                {fmtDate(r.dueOn)} {r.daysLate > 0 && <span className="text-danger">({r.daysLate} j de retard)</span>}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Montant TTC</dt>
              <dd className="tabular-nums">{money(r.totalCurrency, r.currency)}</dd>
              {r.currency !== 'TND' && <dd className="text-xs text-muted-foreground">{dt(r.totalTnd)} au cours {r.exchangeRate.replace('.', ',')}</dd>}
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Reste à encaisser</dt>
              <dd className="font-semibold tabular-nums">{money(r.remainingCurrency, r.currency)}</dd>
              <dd>
                <BucketBadge bucket={r.bucket} />
              </dd>
            </div>
          </dl>
          {r.payments.length > 0 && (
            <Table>
              <THead>
                <Tr>
                  <Th>Encaissé le</Th>
                  <Th className="text-end">Montant</Th>
                  <Th className="text-end">En dinars</Th>
                  <Th className="text-end">Écart de change</Th>
                  <Th>Pièce</Th>
                </Tr>
              </THead>
              <TBody>
                {r.payments.map((p) => (
                  <Tr key={p.id}>
                    <Td>
                      {fmtDate(p.paidOn)} <span className="text-xs text-muted-foreground">{p.treasury === 'CAISSE' ? 'caisse' : 'banque'}</span>
                    </Td>
                    <Td className="text-end tabular-nums">{money(p.amount, r.currency)}</Td>
                    <Td className="text-end tabular-nums">{dt(p.amountTnd)}</Td>
                    <Td className={cn('text-end tabular-nums', Number(p.fxDifference) < 0 && 'text-danger')}>{Number(p.fxDifference) ? dt(p.fxDifference) : '—'}</Td>
                    <Td>
                      <Link href={`/ecritures/${p.entryId}`} className="text-xs text-primary hover:underline" onClick={onClose}>
                        voir
                      </Link>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
          {!r.fullyPaid && can('payments.write') && (
            <form onSubmit={submit} className="space-y-3 rounded-lg border border-border p-4">
              <p className="text-sm font-semibold">Enregistrer un encaissement</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Date" htmlFor="paidOn" required error={errors.paidOn}>
                  <Input id="paidOn" type="date" min={r.issuedOn} value={f.paidOn} onChange={(e) => setF({ ...f, paidOn: e.target.value })} required />
                </Field>
                <Field label={`Montant reçu (${r.currency === 'TND' ? 'DT' : r.currency})`} htmlFor="amount" required error={errors.amount}>
                  <Input id="amount" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required />
                </Field>
                <Field label="Cours du jour (DT)" htmlFor="rate" required error={errors.exchangeRate} hint={r.currency === 'TND' ? 'Facture en dinars : 1.' : `Cours de la facture : ${r.exchangeRate.replace('.', ',')}`}>
                  <Input id="rate" inputMode="decimal" value={f.exchangeRate} disabled={r.currency === 'TND'} onChange={(e) => setF({ ...f, exchangeRate: e.target.value })} required />
                </Field>
                <Field label="Trésorerie" htmlFor="treasury">
                  <Select id="treasury" value={f.treasury} onChange={(e) => setF({ ...f, treasury: e.target.value })}>
                    <option value="BANQUE">Banque</option>
                    <option value="CAISSE">Caisse</option>
                  </Select>
                </Field>
                <Field label="Référence" htmlFor="pref" error={errors.reference} className="sm:col-span-2">
                  <Input id="pref" maxLength={40} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} placeholder="ex. virement 0042" />
                </Field>
              </div>
              {fx !== 0 && (
                <p className="text-sm">
                  {fx > 0 ? 'Gain' : 'Perte'} de change estimé : <span className="font-semibold tabular-nums">{dt(Math.abs(fx) / 1000)}</span>
                </p>
              )}
              <FormError error={m.error} />
              <div className="flex justify-end">
                <Button type="submit" loading={m.isPending}>
                  <Wallet className="size-4" aria-hidden /> Encaisser
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </Dialog>
  );
}

function RenameDialog({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  useEffect(() => setName(customer?.name ?? ''), [customer]);
  const m = useMutation({
    mutationFn: () => patch(`/customers/${encodeURIComponent(customer!.code)}`, { name }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['customers'] });
      void qc.invalidateQueries({ queryKey: ['receivables'] });
      toast.success('Client renommé.');
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };
  return (
    <Dialog
      open={!!customer}
      onOpenChange={(o) => !o && onClose()}
      title={`Client ${customer?.code ?? ''}`}
      description="Le nom vient d’EasyAgri à chaque facture ; corrigez-le ici seulement pour la comptabilité."
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="rename" loading={m.isPending}>
            Enregistrer
          </Button>
        </>
      }
    >
      <form id="rename" onSubmit={submit} className="space-y-3">
        <Field label="Raison sociale" htmlFor="cname" required error={m.error instanceof ApiError ? m.error.fields.name : undefined}>
          <Input id="cname" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} required />
        </Field>
        <FormError error={m.error} />
      </form>
    </Dialog>
  );
}

function Clients() {
  const sp = useSearchParams();
  const router = useRouter();
  const { can } = useAuth();
  const [tab, setTab] = useState<'creances' | 'clients'>('creances');
  const [filter, setFilter] = useState({ customer: '', state: 'OPEN' });
  const [rename, setRename] = useState<Customer | null>(null);
  const invoice = sp.get('facture');
  const q = useQuery({ queryKey: ['receivables'], queryFn: () => api<Receivables>('/receivables') });
  const customers = useQuery({ queryKey: ['customers'], queryFn: () => api<Customer[]>('/customers'), enabled: tab === 'clients' });
  const open = (n: string | null) => router.replace(n ? `/clients?facture=${encodeURIComponent(n)}` : '/clients');
  return (
    <>
      <PageHeader title="Clients et encaissements" description="Créances issues des factures d’EasyAgri, ancienneté, encaissements en dinars ou en devises avec écart de change." />
      <div role="tablist" aria-label="Vue" className="mb-4 inline-flex rounded-lg border border-border bg-surface p-1">
        {(
          [
            ['creances', 'Créances'],
            ['clients', 'Clients'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn('rounded-md px-3 py-1.5 text-sm font-medium', tab === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'creances' ? (
        <QueryState query={q}>
          {(d) => {
            const items = d.items.filter((i) => (filter.state === 'OPEN' ? !i.fullyPaid : filter.state === 'LATE' ? i.daysLate > 0 : true) && (!filter.customer || i.customerCode === filter.customer));
            return (
              <div className="space-y-5">
                <div className="grid gap-5 lg:grid-cols-2">
                  <Card>
                    <CardHeader title="Ancienneté des créances" description={`Reste à encaisser : ${dt(d.totalTnd)}`} />
                    <CardBody>
                      <BarList caption="Reste dû en dinars, par retard" items={d.buckets.map((b) => ({ label: BUCKET_LABELS[b.bucket] ?? b.bucket, value: Number(b.tnd) }))} format={(v) => dt(v)} />
                    </CardBody>
                  </Card>
                  <Card>
                    <CardHeader title="Par client" description="Reste dû et part échue" />
                    <CardBody>
                      {d.byCustomer.length ? (
                        <BarList
                          caption="Reste dû en dinars"
                          series="var(--series-2)"
                          items={d.byCustomer.slice(0, 8).map((c) => ({ label: c.code, value: Number(c.tnd), hint: Number(c.overdueTnd) ? `${dt(c.overdueTnd)} échu` : `${c.invoices} facture(s)` }))}
                          format={(v) => dt(v)}
                        />
                      ) : (
                        <p className="text-sm text-muted-foreground">Aucune créance ouverte.</p>
                      )}
                    </CardBody>
                  </Card>
                </div>
                <Card>
                  <div className="flex flex-wrap items-end gap-3 border-b border-border p-3">
                    <label className="text-xs font-medium text-muted-foreground">
                      Factures
                      <Select className="mt-1 w-44" value={filter.state} onChange={(e) => setFilter({ ...filter, state: e.target.value })}>
                        <option value="OPEN">À encaisser</option>
                        <option value="LATE">Échues</option>
                        <option value="ALL">Toutes</option>
                      </Select>
                    </label>
                    <label className="text-xs font-medium text-muted-foreground">
                      Client
                      <Select className="mt-1 w-56" value={filter.customer} onChange={(e) => setFilter({ ...filter, customer: e.target.value })}>
                        <option value="">Tous les clients</option>
                        {[...new Map(d.items.map((i) => [i.customerCode, i.customerName])).entries()].map(([c, n]) => (
                          <option key={c} value={c}>
                            {n}
                          </option>
                        ))}
                      </Select>
                    </label>
                  </div>
                  {items.length === 0 ? (
                    <EmptyState title="Aucune facture" description="Aucune facture ne correspond à ce filtre." />
                  ) : (
                    <Table>
                      <THead>
                        <Tr>
                          <Th>Facture</Th>
                          <Th>Client</Th>
                          <Th>Échéance</Th>
                          <Th className="text-end">Montant</Th>
                          <Th className="text-end">Reste dû</Th>
                          <Th>Retard</Th>
                        </Tr>
                      </THead>
                      <TBody>
                        {items.map((i) => (
                          <Tr key={i.invoiceNumber} className="cursor-pointer" onClick={() => open(i.invoiceNumber)}>
                            <Td className="font-mono text-xs">
                              <button type="button" className="font-semibold text-primary hover:underline" onClick={() => open(i.invoiceNumber)}>
                                {i.invoiceNumber}
                              </button>
                            </Td>
                            <Td>
                              {i.customerName} {i.market === 'EXPORT' && <Badge tone="info">export</Badge>}
                            </Td>
                            <Td className="whitespace-nowrap">{fmtDate(i.dueOn)}</Td>
                            <Td className="whitespace-nowrap text-end tabular-nums">{money(i.totalCurrency, i.currency)}</Td>
                            <Td className="whitespace-nowrap text-end tabular-nums">
                              {money(i.remainingCurrency, i.currency)}
                              {i.currency !== 'TND' && !i.fullyPaid && <p className="text-xs text-muted-foreground">{dt(i.remainingTnd)}</p>}
                            </Td>
                            <Td>
                              <BucketBadge bucket={i.bucket} />
                            </Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  )}
                </Card>
              </div>
            );
          }}
        </QueryState>
      ) : (
        <QueryState query={customers} isEmpty={(d) => d.length === 0} empty={<EmptyState title="Aucun client" description="Les clients arrivent avec la première facture d’EasyAgri." />}>
          {(list) => (
            <Card>
              <Table>
                <THead>
                  <Tr>
                    <Th>Code</Th>
                    <Th>Raison sociale</Th>
                    <Th>Marché</Th>
                    <Th className="text-end">Factures ouvertes</Th>
                    <Th className="text-end">Solde</Th>
                    <Th className="text-end">
                      <span className="sr-only">Actions</span>
                    </Th>
                  </Tr>
                </THead>
                <TBody>
                  {list.map((c) => (
                    <Tr key={c.code}>
                      <Td className="font-mono text-xs">{c.code}</Td>
                      <Td className="font-medium">{c.name}</Td>
                      <Td>{c.market === 'EXPORT' ? 'Export' : c.market === 'LOCAL' ? 'Local' : '—'}</Td>
                      <Td className="text-end tabular-nums">{c.openInvoices}</Td>
                      <Td className="text-end tabular-nums">{dt(c.balanceTnd)}</Td>
                      <Td className="text-end">
                        {can('payments.write') && (
                          <Button size="sm" variant="ghost" onClick={() => setRename(c)} aria-label={`Renommer ${c.name}`}>
                            <Pencil className="size-4" aria-hidden />
                          </Button>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            </Card>
          )}
        </QueryState>
      )}
      <InvoiceDialog number={invoice} onClose={() => open(null)} />
      <RenameDialog customer={rename} onClose={() => setRename(null)} />
    </>
  );
}

export default function ClientsPage() {
  return (
    <Suspense>
      <Clients />
    </Suspense>
  );
}
