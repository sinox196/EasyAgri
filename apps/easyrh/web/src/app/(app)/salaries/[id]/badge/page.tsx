'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Printer, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import QRCode from 'qrcode';
import { use, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ErrorState, Loading } from '@/components/ui/states';
import { api, post } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';

interface BadgeData {
  matricule: string;
  firstName: string;
  lastName: string;
  qr: string;
  badgeIssuedAt: string;
  team: string | null;
}

/** Badge à imprimer (format carte 85,6 × 54 mm). Le QR ne contient qu'un jeton opaque. */
export default function BadgePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['badge', id], queryFn: () => api<BadgeData>(`/employees/${id}/badge`), staleTime: 0 });
  const [svg, setSvg] = useState('');
  const regen = useMutation({
    mutationFn: () => post<BadgeData>(`/employees/${id}/badge/regenerate`),
    onSuccess: (b) => {
      qc.setQueryData(['badge', id], b);
      void qc.invalidateQueries({ queryKey: ['employee', id] });
      toast.success('Nouveau badge : l’ancien n’est plus reconnu.');
    },
  });

  useEffect(() => {
    if (q.data) void QRCode.toString(q.data.qr, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }).then(setSvg);
  }, [q.data]);

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const b = q.data;

  return (
    <div className="space-y-5">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link href={`/salaries/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Retour au dossier
        </Link>
        <div className="flex gap-2">
          <Button
            variant="outline"
            loading={regen.isPending}
            onClick={() => confirm('Badge perdu ou volé ? Un nouveau QR sera créé et l’ancien badge ne fonctionnera plus.') && regen.mutate()}
          >
            <RefreshCw /> Remplacer le badge
          </Button>
          <Button onClick={() => window.print()}>
            <Printer /> Imprimer
          </Button>
        </div>
      </div>
      <div className="grid place-items-center py-6">
        <div className="flex h-[54mm] w-[85.6mm] overflow-hidden rounded-[3mm] border border-slate-300 bg-white text-slate-900 shadow-card print:shadow-none">
          <div className="flex flex-1 flex-col justify-between p-[3.5mm]">
            <div>
              <p className="text-[8pt] font-bold uppercase tracking-wider text-emerald-700">Zina Fresh</p>
              <p className="mt-[2mm] text-[12pt] font-bold leading-tight">{b.lastName}</p>
              <p className="text-[11pt] leading-tight">{b.firstName}</p>
              {b.team && <p className="mt-[1mm] text-[8pt] text-slate-500">{b.team}</p>}
            </div>
            <p className="font-mono text-[10pt] font-semibold">{b.matricule}</p>
          </div>
          <div className="grid w-[32mm] place-items-center bg-slate-50 p-[2.5mm]">
            <div className="size-[27mm]" dangerouslySetInnerHTML={{ __html: svg }} aria-label="QR du badge" />
          </div>
        </div>
      </div>
      <p className="no-print text-center text-xs text-muted-foreground">Émis le {fmtDateTime(b.badgeIssuedAt)} · lu par EasyAgri terrain pour pointer et affecter.</p>
    </div>
  );
}
