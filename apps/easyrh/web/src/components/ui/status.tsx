import { CONTRACT_LABELS, PERIOD_STATUS_LABELS, SHEET_STATUS_LABELS, STATUS_LABELS, type ContractType, type EmployeeStatus, type PeriodStatus, type SheetStatus } from '@easy/rh-shared';
import { Badge } from './badge';

const TONE = { ACTIVE: 'success', SUSPENDED: 'warning', LEFT: 'neutral' } as const;

export function StatusBadge({ status }: { status: EmployeeStatus }) {
  return <Badge tone={TONE[status]}>{STATUS_LABELS[status]}</Badge>;
}

export function ContractBadge({ type }: { type: ContractType | string }) {
  return <Badge tone="info">{CONTRACT_LABELS[type as ContractType] ?? type}</Badge>;
}

export function LevelBadge({ level, children }: { level: 'danger' | 'warning' | 'info'; children: React.ReactNode }) {
  return <Badge tone={level}>{children}</Badge>;
}

const PERIOD_TONE = { DRAFT: 'neutral', CALCULATED: 'info', PREPARED: 'warning', APPROVED: 'success' } as const;

export function PeriodStatusBadge({ status }: { status: PeriodStatus }) {
  return <Badge tone={PERIOD_TONE[status]}>{PERIOD_STATUS_LABELS[status]}</Badge>;
}

export function EmployeeStatusBadge({ status }: { status: EmployeeStatus }) {
  return <StatusBadge status={status} />;
}

export function SheetStatusBadge({ status }: { status: SheetStatus }) {
  return <Badge tone={status === 'SUBMITTED' ? 'success' : 'warning'}>{SHEET_STATUS_LABELS[status]}</Badge>;
}

const COMPTA: Record<string, { label: string; tone: 'neutral' | 'info' | 'success' | 'danger' }> = {
  ACCEPTED: { label: 'Comptabilisée (EasyCompta)', tone: 'success' },
  REJECTED: { label: 'Rejetée par la compta', tone: 'danger' },
};

export function ComptaBadge({ status }: { status: string | null }) {
  if (!status) return null;
  const c = COMPTA[status] ?? { label: status, tone: 'neutral' as const };
  return <Badge tone={c.tone}>{c.label}</Badge>;
}
