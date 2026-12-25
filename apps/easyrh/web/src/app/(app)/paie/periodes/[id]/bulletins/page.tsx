'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import Link from 'next/link';
import { use } from 'react';
import { Bulletin } from '@/components/paie/bulletin';
import { Button } from '@/components/ui/button';
import { EmptyState, QueryState } from '@/components/ui/states';
import { api } from '@/lib/api';
import { monthLabel } from '@/lib/format';
import type { PayslipView } from '@/lib/paie-types';

/** Tous les bulletins du mois, un par page A4, pour l'impression en lot. */
export default function AllPayslipsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useQuery({ queryKey: ['payslips', id], queryFn: () => api<{ slips: (PayslipView & { employeeId: string })[] }>(`/paie/periods/${id}/payslips`) });
  return (
    <>
      <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-2">
        <Link href={`/paie/periodes/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Retour à la paie
        </Link>
        <div className="flex items-center gap-3">
          {q.data && (
            <span className="text-sm text-muted-foreground">
              {q.data.slips.length} bulletin(s){q.data.slips[0] ? ` · ${monthLabel(q.data.slips[0].period.month)}` : ''}
            </span>
          )}
          <Button variant="outline" onClick={() => window.print()} disabled={!q.data?.slips.length}>
            <Printer /> Imprimer tout
          </Button>
        </div>
      </div>
      <QueryState query={q}>
        {(d) =>
          d.slips.length ? (
            <div className="space-y-6 print:space-y-0">
              {d.slips.map((b) => (
                <div key={b.employeeId} className="slip overflow-x-auto rounded-xl border border-border shadow-card print:overflow-visible print:rounded-none print:border-0 print:shadow-none">
                  <Bulletin b={b} />
                </div>
              ))}
            </div>
          ) : (
            <EmptyState title="Aucun bulletin" description="Calculez d’abord la paie du mois." />
          )
        }
      </QueryState>
    </>
  );
}
