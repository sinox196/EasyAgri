'use client';

import { DEFAULT_SKUS } from '@easy/agri-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/input';
import { FormError } from '@/components/ui/states';
import { api, ApiError } from '@/lib/api';
import { kg, money, todayIso } from '@/lib/format';
import type { Customer, Invoice } from '@/lib/types';

interface Line {
  sku: string;
  description: string;
  quantityKg: string;
  unitPrice: string;
}

const num = (v: string) => Number(v.replace(',', '.')) || 0;
const skuLabel = (sku: string) => DEFAULT_SKUS.find((s) => s.sku === sku)?.label ?? sku;

/** Saisie d'une facture brouillon : totaux indicatifs à l'écran, recalculés au millime par le serveur. */
export function InvoiceEditor({ initial }: { initial?: Invoice }) {
  const router = useRouter();
  const qc = useQueryClient();
  const customers = useQuery({ queryKey: ['customers'], queryFn: () => api<Customer[]>('/customers') });
  const avail = useQuery({ queryKey: ['availability'], queryFn: () => api<{ sku: string; availableKg: string }[]>('/invoices/availability') });
  const [h, setH] = useState({
    customerId: initial?.customer.id ?? '',
    issuedOn: initial?.issuedOn ?? todayIso(),
    currency: initial?.currency ?? 'TND',
    exchangeRate: initial ? String(Number(initial.exchangeRate)) : '1',
    rateDate: initial?.rateDate ?? todayIso(),
    vatRate: initial ? String(Number(initial.vatRate)) : '0',
    deliveryNotes: initial?.deliveryNotes.join(', ') ?? '',
  });
  const [lines, setLines] = useState<Line[]>(
    initial?.lines.map((l) => ({ sku: l.sku, description: l.description, quantityKg: String(Number(l.quantityKg)), unitPrice: String(Number(l.unitPrice)) })) ?? [
      { sku: 'TC-VRAC', description: skuLabel('TC-VRAC'), quantityKg: '', unitPrice: '' },
    ],
  );
  const active = (customers.data ?? []).filter((c) => c.active || c.id === h.customerId);
  const pickCustomer = (id: string) => {
    const c = customers.data?.find((x) => x.id === id);
    setH({ ...h, customerId: id, ...(c ? { currency: c.currency, exchangeRate: c.currency === 'TND' ? '1' : h.currency === c.currency ? h.exchangeRate : '', vatRate: c.market === 'EXPORT' ? '0' : h.vatRate } : {}) });
  };
  const totals = useMemo(() => {
    const excl = lines.reduce((a, l) => a + num(l.quantityKg) * num(l.unitPrice), 0);
    const vat = (excl * num(h.vatRate)) / 100;
    return { excl, vat, incl: excl + vat, tnd: (excl + vat) * num(h.exchangeRate), kg: lines.reduce((a, l) => a + num(l.quantityKg), 0) };
  }, [lines, h.vatRate, h.exchangeRate]);

  const body = () => ({
    ...h,
    exchangeRate: h.exchangeRate.replace(',', '.'),
    vatRate: h.vatRate.replace(',', '.'),
    deliveryNotes: h.deliveryNotes.split(',').map((s) => s.trim()).filter(Boolean),
    lines: lines.map((l) => ({ ...l, quantityKg: l.quantityKg.replace(',', '.'), unitPrice: l.unitPrice.replace(',', '.') })),
  });
  const save = useMutation({
    mutationFn: () => (initial ? api<Invoice>(`/invoices/${initial.id}`, { method: 'PUT', body: body() }) : api<Invoice>('/invoices', { method: 'POST', body: body() })),
    onSuccess: (inv) => {
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.setQueryData(['invoice', inv.id], inv);
      toast.success('Brouillon enregistré');
      if (!initial) router.replace(`/ventes/${inv.id}`);
    },
  });
  const fe = save.error instanceof ApiError ? save.error.fields : {};
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const cur = h.currency || 'TND';

  return (
    <div className="space-y-5">
      <FormError error={save.error} />
      <Card>
        <CardHeader title="En-tête" />
        <CardBody className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Client" htmlFor="cu" error={fe.customerId} className="sm:col-span-2" required>
            <Select id="cu" value={h.customerId} onChange={(e) => pickCustomer(e.target.value)}>
              <option value="">— Choisir —</option>
              {active.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code}, {c.market === 'EXPORT' ? `export ${c.country}` : 'local'})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Date de facture" htmlFor="d" error={fe.issuedOn} required>
            <Input id="d" type="date" value={h.issuedOn} onChange={(e) => setH({ ...h, issuedOn: e.target.value })} />
          </Field>
          <Field label="Bons de livraison" htmlFor="bl" error={fe.deliveryNotes} hint="Séparés par des virgules">
            <Input id="bl" value={h.deliveryNotes} onChange={(e) => setH({ ...h, deliveryNotes: e.target.value })} />
          </Field>
          <Field label="Devise" htmlFor="cur" error={fe.currency} required>
            <Select id="cur" value={h.currency} onChange={(e) => setH({ ...h, currency: e.target.value, exchangeRate: e.target.value === 'TND' ? '1' : h.exchangeRate })}>
              {['TND', 'EUR', 'USD', 'GBP'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field label="Cours (TND pour 1)" htmlFor="r" error={fe.exchangeRate} hint={h.currency === 'TND' ? 'Toujours 1 en dinars' : 'Cours BCT du jour retenu'} required>
            <Input id="r" inputMode="decimal" disabled={h.currency === 'TND'} value={h.exchangeRate} onChange={(e) => setH({ ...h, exchangeRate: e.target.value })} />
          </Field>
          <Field label="Date du cours" htmlFor="rd" error={fe.rateDate} required>
            <Input id="rd" type="date" value={h.rateDate} onChange={(e) => setH({ ...h, rateDate: e.target.value })} />
          </Field>
          <Field label="TVA (%)" htmlFor="v" error={fe.vatRate} hint="0 à l’export (exonération)">
            <Input id="v" inputMode="decimal" value={h.vatRate} onChange={(e) => setH({ ...h, vatRate: e.target.value })} />
          </Field>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Lignes"
          description={
            avail.data?.length ? (
              <>Disponible (lots libérés non facturés) : {avail.data.map((a) => `${a.sku} ${kg(a.availableKg)}`).join(' · ')}</>
            ) : (
              'Aucun lot libéré en stock pour l’instant'
            )
          }
        />
        <CardBody className="space-y-3">
          {fe.lines && <p className="text-sm text-danger">{fe.lines}</p>}
          {lines.map((l, i) => (
            <div key={i} className="grid items-end gap-3 sm:grid-cols-[10rem_1fr_8rem_8rem_8rem_auto]">
              <Field label={i === 0 ? 'Article' : undefined} htmlFor={`s${i}`}>
                <Select id={`s${i}`} aria-label="Article" value={l.sku} onChange={(e) => setLine(i, { sku: e.target.value, description: skuLabel(e.target.value) })}>
                  {DEFAULT_SKUS.map((s) => (
                    <option key={s.sku}>{s.sku}</option>
                  ))}
                </Select>
              </Field>
              <Field label={i === 0 ? 'Désignation' : undefined} htmlFor={`d${i}`}>
                <Input id={`d${i}`} aria-label="Désignation" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
              </Field>
              <Field label={i === 0 ? 'Quantité (kg)' : undefined} htmlFor={`q${i}`}>
                <Input id={`q${i}`} aria-label="Quantité" inputMode="decimal" className="text-end" value={l.quantityKg} onChange={(e) => setLine(i, { quantityKg: e.target.value })} />
              </Field>
              <Field label={i === 0 ? `Prix / kg (${cur})` : undefined} htmlFor={`p${i}`}>
                <Input id={`p${i}`} aria-label="Prix unitaire" inputMode="decimal" className="text-end" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: e.target.value })} />
              </Field>
              <p className="pb-2 text-end text-sm font-medium tabular-nums">{money(num(l.quantityKg) * num(l.unitPrice), cur)}</p>
              <Button variant="ghost" size="icon" aria-label="Retirer la ligne" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                <Trash2 />
              </Button>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={() => setLines([...lines, { sku: 'TC-VRAC', description: skuLabel('TC-VRAC'), quantityKg: '', unitPrice: '' }])}>
            <Plus /> Ajouter une ligne
          </Button>
          <dl className="ms-auto grid max-w-xs grid-cols-2 gap-x-6 gap-y-1 border-t border-border pt-3 text-sm">
            <dt className="text-muted-foreground">Quantité</dt>
            <dd className="text-end tabular-nums">{kg(totals.kg)}</dd>
            <dt className="text-muted-foreground">Total HT</dt>
            <dd className="text-end tabular-nums">{money(totals.excl, cur)}</dd>
            <dt className="text-muted-foreground">TVA</dt>
            <dd className="text-end tabular-nums">{money(totals.vat, cur)}</dd>
            <dt className="font-semibold">Total TTC</dt>
            <dd className="text-end font-semibold tabular-nums">{money(totals.incl, cur)}</dd>
            {cur !== 'TND' && (
              <>
                <dt className="text-muted-foreground">Contre-valeur</dt>
                <dd className="text-end tabular-nums">{money(totals.tnd, 'TND')}</dd>
              </>
            )}
          </dl>
        </CardBody>
      </Card>
      <div className="flex justify-end gap-2">
        <Button loading={save.isPending} onClick={() => save.mutate()}>
          Enregistrer le brouillon
        </Button>
      </div>
    </div>
  );
}
