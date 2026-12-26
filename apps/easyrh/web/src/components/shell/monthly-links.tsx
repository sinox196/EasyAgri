'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { api } from '@/lib/api';
import { currentMonth, monthLabel } from '@/lib/format';
import type { PeriodSummary } from '@/lib/paie-types';
import { useAuth } from '@/providers/auth';
import { Button } from '@/components/ui/button';

export function usePeriods() {
  const { can } = useAuth();
  return useQuery({
    queryKey: ['periods'],
    queryFn: () => api<PeriodSummary[]>('/paie/periods'),
    enabled: can('periods.read'),
    staleTime: 30_000,
  });
}

export function payrollHref(list?: PeriodSummary[], month = currentMonth()) {
  const period = list?.find((p) => p.month === month);
  return period ? '/paie/periodes/' + period.id : '/paie/periodes?mois=' + month;
}

export function PayrollLink({ month }: { month: string }) {
  const { can } = useAuth();
  const list = usePeriods();
  if (!can('periods.read')) return null;
  return <Button asChild size="sm" variant="outline"><Link href={payrollHref(list.data, month)}>Paie · {monthLabel(month)}</Link></Button>;
}
