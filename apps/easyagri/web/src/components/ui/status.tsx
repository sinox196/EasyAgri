import { LOT_STATUS_LABELS, WORKER_STATUS_LABELS, type LotStatus } from '@easy/agri-shared';
import { Badge } from './badge';

const LOT_TONE = { PROVISIONAL: 'warning', RELEASED: 'success', BLOCKED: 'danger', RECALLED: 'danger' } as const;
const WORKER_TONE = { ACTIVE: 'success', SUSPENDED: 'warning', LEFT: 'neutral' } as const;

export function LotStatusBadge({ status }: { status: LotStatus }) {
  return <Badge tone={LOT_TONE[status]}>{LOT_STATUS_LABELS[status]}</Badge>;
}

export function WorkerStatusBadge({ status }: { status: keyof typeof WORKER_TONE }) {
  return <Badge tone={WORKER_TONE[status]}>{WORKER_STATUS_LABELS[status]}</Badge>;
}

export function SheetStatusBadge({ status }: { status: 'DRAFT' | 'VALIDATED' }) {
  return status === 'VALIDATED' ? <Badge tone="success">Validée → EasyPaie</Badge> : <Badge tone="neutral">En saisie</Badge>;
}

const COMPTA: Record<string, { label: string; tone: 'neutral' | 'info' | 'success' | 'danger' }> = {
  ACCEPTED: { label: 'Comptabilisée', tone: 'success' },
  REJECTED: { label: 'Rejetée par la compta', tone: 'danger' },
};

export function ComptaBadge({ status }: { status: string | null }) {
  if (!status) return null;
  const c = COMPTA[status] ?? { label: status, tone: 'neutral' as const };
  return <Badge tone={c.tone}>{c.label}</Badge>;
}

export function InvoiceStatusBadge({ inv }: { inv: { status: 'DRAFT' | 'ISSUED'; fullyPaid: boolean; overdue: boolean; paidAmount: string } }) {
  if (inv.status === 'DRAFT') return <Badge tone="neutral">Brouillon</Badge>;
  if (inv.fullyPaid) return <Badge tone="success">Payée</Badge>;
  if (inv.overdue) return <Badge tone="danger">Échue</Badge>;
  if (Number(inv.paidAmount) > 0) return <Badge tone="info">Payée en partie</Badge>;
  return <Badge tone="warning">Émise</Badge>;
}
