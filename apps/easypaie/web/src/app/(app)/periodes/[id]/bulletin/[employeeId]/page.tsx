'use client';

import { CNSS_REGIME_LABELS, CONTRACT_LABELS, PAY_MODE_LABELS, PERIOD_STATUS_LABELS } from '@easy/paie-shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import Link from 'next/link';
import { use } from 'react';
import { ResultLines, Warnings } from '@/components/paie/result';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { QueryState } from '@/components/ui/states';
import { api } from '@/lib/api';
import { dt, fmtDate, monthLabel, n2 } from '@/lib/format';
import type { PayslipView } from '@/lib/types';

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="font-medium">{value}</p>
    </div>
  );
}

export default function PayslipPage({ params }: { params: Promise<{ id: string; employeeId: string }> }) {
  const { id, employeeId } = use(params);
  const q = useQuery({ queryKey: ['payslip', id, employeeId], queryFn: () => api<PayslipView>(`/periods/${id}/payslips/${employeeId}`) });
  return (
    <>
      <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-2">
        <Link href={`/periodes/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Retour à la paie
        </Link>
        <Button variant="outline" onClick={() => window.print()}>
          <Printer /> Imprimer
        </Button>
      </div>
      <QueryState query={q}>
        {(b) => {
          const e = b.snapshot.employee;
          const pr = b.snapshot.profile;
          const r = b.result;
          return (
            <Card className="print-sheet mx-auto max-w-3xl space-y-5 p-6 text-sm">
              <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
                <div>
                  <p className="text-lg font-bold">{b.company.name}</p>
                  {b.company.cnssNumber && <p className="text-xs text-muted-foreground">N° employeur CNSS : {b.company.cnssNumber}</p>}
                  {b.company.taxId && <p className="text-xs text-muted-foreground">Matricule fiscal : {b.company.taxId}</p>}
                </div>
                <div className="text-end">
                  <p className="text-lg font-bold">Bulletin de paie</p>
                  <p className="capitalize">{monthLabel(b.period.month)}</p>
                  {b.period.status !== 'APPROVED' && <p className="mt-1 text-xs font-semibold text-amber-700">Provisoire — {PERIOD_STATUS_LABELS[b.period.status]}</p>}
                </div>
              </header>
              <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Info label="Salarié" value={e.displayName} />
                <Info label="Matricule" value={<span className="font-mono">{e.matricule}</span>} />
                <Info label="N° CNSS" value={e.cnssNumber ?? '—'} />
                <Info label="Embauche" value={fmtDate(e.hiredOn)} />
                <Info label="Contrat" value={CONTRACT_LABELS[e.contractType] ?? e.contractType} />
                <Info label="Mode de paie" value={`${PAY_MODE_LABELS[pr.payMode]} · ${pr.weeklyHours} h`} />
                <Info label="Régime CNSS" value={<span title={CNSS_REGIME_LABELS[pr.cnssRegime]}>{pr.cnssRegime}</span>} />
                <Info label="Situation" value={`${pr.headOfFamily ? 'Chef de famille' : 'Non chef de famille'} · ${pr.children} enf.`} />
                <Info label="Affectation" value={<span className="font-mono text-xs">{[e.teamCode, ...e.siteCodes].filter(Boolean).join(' · ') || '—'}</span>} />
                <Info label="Jours / heures" value={`${n2(b.snapshot.variables.daysWorked)} j · ${n2(r.hours)} h`} />
              </section>
              <ResultLines r={r} />
              <section className="grid grid-cols-2 gap-3 rounded-lg bg-muted/50 p-3 sm:grid-cols-4">
                <Info label="Brut" value={dt(r.gross)} />
                <Info label="Imposable annuel" value={dt(r.taxableAnnual)} />
                <Info label="Net à payer" value={<span className="text-base font-bold">{dt(r.net)}</span>} />
                <Info label="Paiement" value={b.payment.ribEnd ? `Virement ${b.payment.bank ?? ''} ···${b.payment.ribEnd}` : 'RIB non renseigné'} />
              </section>
              <div className="no-print">
                <Warnings list={r.warnings} />
              </div>
              <footer className="border-t border-border pt-3 text-xs text-muted-foreground">
                Barème : {b.period.bareme}. Bulletin établi selon le Code du travail tunisien ; à conserver sans limitation de durée.
              </footer>
            </Card>
          );
        }}
      </QueryState>
    </>
  );
}
