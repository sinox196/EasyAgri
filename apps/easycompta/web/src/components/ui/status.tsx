import { SOURCE_LABELS } from '@easy/compta-shared';
import { Badge } from './badge';

export function OriginBadge({ origin, sourceApp }: { origin: 'AUTO' | 'MANUAL' | 'REVERSAL'; sourceApp: string }) {
  if (origin === 'REVERSAL') return <Badge tone="warning">Contrepassation</Badge>;
  if (origin === 'MANUAL') return <Badge tone="neutral">Saisie</Badge>;
  return <Badge tone="info">{SOURCE_LABELS[sourceApp] ?? sourceApp}</Badge>;
}

const ANOMALY_TONE = { OPEN: ['danger', 'À traiter'], RESOLVED: ['success', 'Comptabilisée'], DISMISSED: ['neutral', 'Classée'] } as const;
export function AnomalyStatusBadge({ status }: { status: keyof typeof ANOMALY_TONE }) {
  const [tone, label] = ANOMALY_TONE[status];
  return <Badge tone={tone}>{label}</Badge>;
}

const BUCKETS: Record<string, [string, 'success' | 'neutral' | 'warning' | 'danger' | 'info']> = {
  PAID: ['Soldée', 'success'],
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
