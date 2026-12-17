'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, CheckCircle2, Siren } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/input';
import { FormError, QueryState } from '@/components/ui/states';
import { LotStatusBadge } from '@/components/ui/status';
import { api } from '@/lib/api';
import { fmtDate, fmtDateTime, kg } from '@/lib/format';
import type { LotDetail } from '@/lib/types';
import { useAuth } from '@/providers/auth';

type Target = 'RELEASED' | 'BLOCKED' | 'RECALLED';
const NEXT: Record<string, Target[]> = { PROVISIONAL: ['RELEASED', 'BLOCKED', 'RECALLED'], RELEASED: ['BLOCKED', 'RECALLED'], BLOCKED: ['RELEASED', 'RECALLED'], RECALLED: [] };
const ACTION: Record<Target, { label: string; icon: typeof Ban; variant: 'default' | 'outline' | 'danger'; hint: string }> = {
  RELEASED: { label: 'Libérer', icon: CheckCircle2, variant: 'default', hint: 'Le lot devient vendable ; EasyStock le débloque.' },
  BLOCKED: { label: 'Bloquer', icon: Ban, variant: 'outline', hint: 'Le lot reste en station sans pouvoir être expédié.' },
  RECALLED: { label: 'Rappeler', icon: Siren, variant: 'danger', hint: 'Décision définitive : EasyStock bloque le lot et ses descendants.' },
};

export default function LotPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['lot', id], queryFn: () => api<LotDetail>(`/lots/${id}`) });
  const [target, setTarget] = useState<Target | null>(null);
  return (
    <>
      <Link href="/recolte" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Récolte et qualité
      </Link>
      <QueryState query={q}>
        {(l) => (
          <>
            <PageHeader
              title={<span className="font-mono">{l.code}</span>}
              description={
                <span className="flex flex-wrap items-center gap-2">
                  <LotStatusBadge status={l.status} /> Serre {l.greenhouse} · cycle {l.cycle} · récolté le {fmtDate(l.harvestedOn)}
                </span>
              }
              actions={
                can('lots.quality') &&
                NEXT[l.status].map((t) => {
                  const a = ACTION[t];
                  return (
                    <Button key={t} variant={a.variant} onClick={() => setTarget(t)}>
                      <a.icon /> {a.label}
                    </Button>
                  );
                })
              }
            />
            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader title="Pesée" />
                <CardBody>
                  <dl className="grid grid-cols-2 gap-y-2 text-sm">
                    <dt className="text-muted-foreground">Article</dt>
                    <dd>
                      {l.sku} · {l.variety}
                    </dd>
                    <dt className="text-muted-foreground">Caisses</dt>
                    <dd className="tabular-nums">{l.crates}</dd>
                    <dt className="text-muted-foreground">Brut</dt>
                    <dd className="tabular-nums">{kg(l.grossKg)}</dd>
                    <dt className="text-muted-foreground">Tare</dt>
                    <dd className="tabular-nums">{kg(l.tareKg)}</dd>
                    <dt className="font-semibold">Net</dt>
                    <dd className="font-bold tabular-nums">{kg(l.netKg)}</dd>
                    <dt className="text-muted-foreground">Dépôt</dt>
                    <dd>{l.warehouseCode}</dd>
                    <dt className="text-muted-foreground">Balance</dt>
                    <dd>{l.scaleRef ?? '—'}</dd>
                    <dt className="text-muted-foreground">Pesé par</dt>
                    <dd>
                      {l.createdBy ?? '—'} · {fmtDateTime(l.createdAt)}
                    </dd>
                  </dl>
                </CardBody>
              </Card>
              <Card>
                <CardHeader title="Historique qualité" description="Chaque décision est transmise à EasyStock et EasyBI." />
                <CardBody>
                  <ol className="space-y-3">
                    {l.history.map((h, i) => (
                      <li key={i} className="flex gap-3 text-sm">
                        <LotStatusBadge status={h.status} />
                        <div>
                          <p>{h.reason}</p>
                          <p className="text-xs text-muted-foreground">
                            {h.by ?? 'système'} · {fmtDateTime(h.at)}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                </CardBody>
              </Card>
            </div>
            {target && <StatusDialog lot={l} target={target} onClose={() => setTarget(null)} />}
          </>
        )}
      </QueryState>
    </>
  );
}

function StatusDialog({ lot, target, onClose }: { lot: LotDetail; target: Target; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const a = ACTION[target];
  const m = useMutation({
    mutationFn: () => api<LotDetail>(`/lots/${lot.id}/status`, { method: 'POST', body: { status: target, reason } }),
    onSuccess: (l) => {
      qc.setQueryData(['lot', lot.id], l);
      qc.invalidateQueries({ queryKey: ['lots'] });
      toast.success(`Lot ${l.code} : ${a.label.toLowerCase()} — transmis à EasyStock`);
      onClose();
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${a.label} le lot ${lot.code}`}
      description={a.hint}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button variant={a.variant === 'outline' ? 'default' : a.variant} loading={m.isPending} disabled={reason.trim().length < 3} onClick={() => m.mutate()}>
            {a.label}
          </Button>
        </>
      }
    >
      <FormError error={m.error} />
      <Field label="Motif (contrôle, résultat d’analyse…)" htmlFor="r" required>
        <Textarea id="r" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Dialog>
  );
}
