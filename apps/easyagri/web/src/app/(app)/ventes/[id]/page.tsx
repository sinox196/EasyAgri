'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Printer, Send, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { InvoiceEditor } from '@/components/invoice-editor';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { FormError, QueryState } from '@/components/ui/states';
import { ComptaBadge, InvoiceStatusBadge } from '@/components/ui/status';
import { api } from '@/lib/api';
import { fmtDate, kg, money } from '@/lib/format';
import type { Invoice } from '@/lib/types';
import { useAuth } from '@/providers/auth';

export default function InvoicePage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['invoice', id], queryFn: () => api<Invoice>(`/invoices/${id}`) });
  const [confirm, setConfirm] = useState(false);
  const issue = useMutation({
    mutationFn: () => api<Invoice>(`/invoices/${id}/issue`, { method: 'POST' }),
    onSuccess: (inv) => {
      qc.setQueryData(['invoice', id], inv);
      qc.invalidateQueries({ queryKey: ['invoices'] });
      setConfirm(false);
      toast.success(`Facture ${inv.number} émise et transmise à la comptabilité`);
    },
  });
  const remove = useMutation({
    mutationFn: () => api(`/invoices/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['invoices'] });
      toast.success('Brouillon supprimé');
      router.replace('/ventes');
    },
  });
  return (
    <>
      <Link href="/ventes" className="no-print mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Ventes
      </Link>
      <QueryState query={q}>
        {(inv) =>
          inv.status === 'DRAFT' && can('sales.write') ? (
            <>
              <PageHeader
                title="Facture brouillon"
                description={`${inv.customer.name} · ${money(inv.totalInclTax, inv.currency)}`}
                actions={
                  <>
                    <Button variant="ghost" loading={remove.isPending} onClick={() => remove.mutate()}>
                      <Trash2 /> Supprimer
                    </Button>
                    <Button onClick={() => setConfirm(true)}>
                      <Send /> Émettre
                    </Button>
                  </>
                }
              />
              <InvoiceEditor key={inv.totalInclTax + inv.lines.length} initial={inv} />
              <Dialog
                open={confirm}
                onOpenChange={setConfirm}
                title="Émettre la facture ?"
                description="Le numéro définitif est attribué, le contenu est figé (une correction passera par un avoir) et la facture part vers EasyCompta. Enregistrez d’abord vos dernières modifications."
                footer={
                  <>
                    <Button variant="outline" onClick={() => setConfirm(false)}>
                      Annuler
                    </Button>
                    <Button loading={issue.isPending} onClick={() => issue.mutate()}>
                      Émettre {money(inv.totalInclTax, inv.currency)}
                    </Button>
                  </>
                }
              >
                <FormError error={issue.error} />
              </Dialog>
            </>
          ) : (
            <>
              <div className="no-print">
                <PageHeader
                  title={inv.number ? `Facture ${inv.number}` : 'Facture brouillon'}
                  description={
                    <span className="flex flex-wrap items-center gap-2">
                      <InvoiceStatusBadge inv={inv} />
                      <ComptaBadge status={inv.comptaStatus} />
                      {inv.comptaNumber && <span>pièce {inv.comptaNumber}</span>}
                      {inv.comptaReason && <span className="text-danger">{inv.comptaReason}</span>}
                      {Number(inv.paidAmount) > 0 && <span>réglé {money(inv.paidAmount, 'TND')}</span>}
                    </span>
                  }
                  actions={
                    <Button variant="outline" onClick={() => window.print()}>
                      <Printer /> Imprimer
                    </Button>
                  }
                />
              </div>
              <PrintableInvoice inv={inv} />
            </>
          )
        }
      </QueryState>
    </>
  );
}

function PrintableInvoice({ inv }: { inv: Invoice }) {
  return (
    <Card className="print-sheet mx-auto max-w-3xl p-8 text-sm">
      <div className="flex items-start justify-between gap-6">
        <div>
          <p className="text-lg font-bold">{inv.company?.name ?? 'Zina Fresh'}</p>
          <p className="text-muted-foreground">Tomates cerises — production et conditionnement</p>
        </div>
        <div className="text-end">
          <p className="text-xl font-bold">FACTURE</p>
          <p className="font-mono">{inv.number ?? 'BROUILLON'}</p>
          <p>Date : {fmtDate(inv.issuedOn)}</p>
          <p>Échéance : {fmtDate(inv.dueOn)}</p>
        </div>
      </div>
      <div className="mt-6 rounded-lg border border-border p-3">
        <p className="text-xs uppercase text-muted-foreground">Client</p>
        <p className="font-semibold">{inv.customer.name}</p>
        <p>
          {inv.customer.code} · {inv.customer.country} · {inv.market === 'EXPORT' ? 'Export' : 'Marché local'}
        </p>
        {inv.deliveryNotes.length > 0 && <p className="mt-1 text-xs">Bons de livraison : {inv.deliveryNotes.join(', ')}</p>}
      </div>
      <table className="mt-6 w-full">
        <thead className="border-b border-border text-xs uppercase text-muted-foreground">
          <tr>
            <th className="py-2 text-start">Article</th>
            <th className="py-2 text-start">Désignation</th>
            <th className="py-2 text-end">Quantité</th>
            <th className="py-2 text-end">Prix / kg</th>
            <th className="py-2 text-end">Montant</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {inv.lines.map((l, i) => (
            <tr key={i}>
              <td className="py-2 font-mono text-xs">{l.sku}</td>
              <td className="py-2">{l.description}</td>
              <td className="py-2 text-end tabular-nums">{kg(l.quantityKg)}</td>
              <td className="py-2 text-end tabular-nums">{money(l.unitPrice, inv.currency)}</td>
              <td className="py-2 text-end tabular-nums">{money(l.amount, inv.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="ms-auto mt-4 grid max-w-xs grid-cols-2 gap-x-6 gap-y-1 border-t border-border pt-3">
        <dt>Total HT</dt>
        <dd className="text-end tabular-nums">{money(inv.totalExclTax, inv.currency)}</dd>
        <dt>TVA {Number(inv.vatRate)} %</dt>
        <dd className="text-end tabular-nums">{money(inv.vatAmount, inv.currency)}</dd>
        <dt className="font-bold">Total TTC</dt>
        <dd className="text-end font-bold tabular-nums">{money(inv.totalInclTax, inv.currency)}</dd>
        {inv.currency !== 'TND' && (
          <>
            <dt className="text-xs text-muted-foreground">
              Contre-valeur (cours {Number(inv.exchangeRate).toLocaleString('fr-FR', { maximumFractionDigits: 6 })} du {fmtDate(inv.rateDate)})
            </dt>
            <dd className="text-end text-xs tabular-nums">{money(inv.totalTnd, 'TND')}</dd>
          </>
        )}
      </dl>
      {inv.market === 'EXPORT' && Number(inv.vatRate) === 0 && <p className="mt-6 text-xs text-muted-foreground">Exonération de TVA — exportation de marchandises.</p>}
    </Card>
  );
}
