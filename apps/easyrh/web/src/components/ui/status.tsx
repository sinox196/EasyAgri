import { CONTRACT_LABELS, STATUS_LABELS, type ContractType, type EmployeeStatus } from '@easy/rh-shared';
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
