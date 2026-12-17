'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { InvoiceEditor } from '@/components/invoice-editor';
import { PageHeader } from '@/components/shell/app-shell';

export default function NewInvoicePage() {
  return (
    <>
      <Link href="/ventes" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Ventes
      </Link>
      <PageHeader title="Nouvelle facture" description="Brouillon modifiable ; le numéro définitif est attribué à l’émission, qui envoie la facture à EasyCompta." />
      <InvoiceEditor />
    </>
  );
}
