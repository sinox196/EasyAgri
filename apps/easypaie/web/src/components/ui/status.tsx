import { EMPLOYEE_STATUS_LABELS, PERIOD_STATUS_LABELS, type PeriodStatus } from '@easy/paie-shared';
import { Badge } from './badge';

const PERIOD_TONE = { DRAFT: 'neutral', CALCULATED: 'info', PREPARED: 'warning', APPROVED: 'success' } as const;
const EMP_TONE = { ACTIVE: 'success', SUSPENDED: 'warning', LEFT: 'neutral' } as const;

export function PeriodStatusBadge({ status }: { status: PeriodStatus }) {
  return <Badge tone={PERIOD_TONE[status]}>{PERIOD_STATUS_LABELS[status]}</Badge>;
}

export function EmployeeStatusBadge({ status }: { status: keyof typeof EMP_TONE }) {
  return <Badge tone={EMP_TONE[status]}>{EMPLOYEE_STATUS_LABELS[status]}</Badge>;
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
