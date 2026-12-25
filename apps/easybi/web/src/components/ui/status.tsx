import { LOT_STATUS_LABELS } from '@easy/bi-shared';
import { AlertOctagon, AlertTriangle, Info } from 'lucide-react';
import { Badge } from './badge';

const LOT_TONE: Record<string, 'success' | 'neutral' | 'warning' | 'danger' | 'info'> = {
  RELEASED: 'success',
  PROVISIONAL: 'warning',
  BLOCKED: 'danger',
  RECALLED: 'danger',
};
export function LotStatusBadge({ status }: { status: string }) {
  return <Badge tone={LOT_TONE[status] ?? 'neutral'}>{LOT_STATUS_LABELS[status] ?? status}</Badge>;
}

/** Chiffres d'un mois encore ouvert ou sans paie approuvée. */
export function ProvisionalBadge() {
  return (
    <Badge tone="warning" title="Mois en cours ou paie pas encore approuvée dans EasyRH & Paie">
      provisoire
    </Badge>
  );
}

const BUCKETS: Record<string, [string, 'success' | 'neutral' | 'warning' | 'danger' | 'info']> = {
  NOT_DUE: ['Non échue', 'neutral'],
  D30: ['1 à 30 j', 'warning'],
  D60: ['31 à 60 j', 'warning'],
  D90: ['61 à 90 j', 'danger'],
  D90P: ['+ 90 j', 'danger'],
};
export const BUCKET_LABELS = Object.fromEntries(Object.entries(BUCKETS).map(([k, [l]]) => [k, l]));
export function BucketBadge({ bucket }: { bucket: string }) {
  const [label, tone] = BUCKETS[bucket] ?? [bucket, 'neutral'];
  return <Badge tone={tone}>{label}</Badge>;
}

/** Icône + libellé de gravité (jamais la couleur seule). */
export function SeverityIcon({ severity }: { severity: 'critical' | 'warning' | 'info' }) {
  if (severity === 'critical') return <AlertOctagon className="size-4 shrink-0 text-danger" aria-label="Critique" />;
  if (severity === 'warning') return <AlertTriangle className="size-4 shrink-0 text-amber-600" aria-label="Attention" />;
  return <Info className="size-4 shrink-0 text-info" aria-label="Information" />;
}
