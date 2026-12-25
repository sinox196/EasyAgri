'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import Link from 'next/link';
import { use } from 'react';
import { Bulletin } from '@/components/paie/bulletin';
import { Warnings } from '@/components/paie/result';
import { Button } from '@/components/ui/button';
import { QueryState } from '@/components/ui/states';
import { api } from '@/lib/api';
import type { PayslipView } from '@/lib/paie-types';

export default function PayslipPage({ params }: { params: Promise<{ id: string; employeeId: string }> }) {
  const { id, employeeId } = use(params);
  const q = useQuery({ queryKey: ['payslip', id, employeeId], queryFn: () => api<PayslipView>(`/paie/periods/${id}/payslips/${employeeId}`) });
  return (
    <>
      <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-2">
        <Link href={`/paie/periodes/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Retour à la paie
        </Link>
        <Button variant="outline" onClick={() => window.print()}>
          <Printer /> Imprimer
        </Button>
      </div>
      <QueryState query={q}>
        {(b) => (
          <div className="space-y-3">
            <div className="overflow-x-auto rounded-xl border border-border shadow-card print:border-0 print:shadow-none">
              <Bulletin b={b} />
            </div>
            <div className="no-print">
              <Warnings list={b.result.warnings} />
            </div>
          </div>
        )}
      </QueryState>
    </>
  );
}
