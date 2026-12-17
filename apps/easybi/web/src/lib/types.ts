import type { Permission, Role } from '@easy/bi-shared';

export interface Me {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  mustChangePassword: boolean;
  permissions: Permission[];
}

export interface Alert {
  code: string;
  severity: 'critical' | 'warning' | 'info';
  text: string;
  href: string;
}

export interface CostView {
  kg: string;
  lots: number;
  labour: string;
  inputs: string;
  direct: string;
  /** Coût direct par kilo (DT) ; null sans récolte. */
  perKg: string | null;
}

export interface Costs {
  months: (CostView & { month: string; payroll: string | null; headcount: number | null; provisional: boolean })[];
  greenhouses: (CostView & { greenhouse: string })[];
  total: CostView;
  labourOverhead: string;
}

export interface Harvest {
  months: string[];
  byStatus: { status: string; lots: number; kg: string }[];
  bySku: { sku: string; kg: string }[];
  matrix: { greenhouse: string; months: string[]; total: string }[];
  recent: { lotCode: string; greenhouse: string; sku: string; netKg: string; harvestedOn: string; status: string; reason: string | null }[];
}

export interface SalesMonth {
  month: string;
  revenue: string;
  kgSold: string;
  export: string;
  local: string;
  priceExport: string | null;
  priceLocal: string | null;
  direct: string;
  margin: string;
  marginRate: string | null;
  provisional: boolean;
}

export interface Sales {
  months: SalesMonth[];
  total: { revenue: string; export: string; local: string; kgSold: string; direct: string; margin: string; marginRate: string | null };
  customers: { code: string; name: string; market: string; invoices: number; revenue: string; kg: string; price: string | null; share: string }[];
}

export interface Cash {
  today: string;
  openTnd: string;
  openCount: number;
  overdueTnd: string;
  averageDelayDays: number;
  aging: { bucket: string; tnd: string }[];
  overdue: { invoiceNumber: string; customerName: string; dueOn: string; remainingTnd: string; daysLate: number }[];
  payrollEstimate: string;
  forecast: { week: string; inflow: string; outflow: string; net: string; cumulative: string }[];
}

export interface Dashboard {
  today: string;
  harvest: { monthKg: string; weekKg: string; weekLots: number };
  costPerKg: { month: string; perKg: string; labour: string; inputs: string } | null;
  sales: { month: string; revenue: string; margin: string; marginRate: string | null; yearRevenue: string; yearMargin: string } | null;
  cash: { openTnd: string; overdueTnd: string; next4Weeks: string } | null;
  last12: { month: string; kg: string; perKg: string | null; revenue: string | null; provisional: boolean }[];
  alerts: Alert[];
}

export interface Sources {
  topics: { topic: string; n: number; last: string }[];
  rejected: { externalKey: string; sourceApp: string; status: string; reason: string | null; updatedAt: string }[];
}

export interface SuiteStatus {
  companyId: string;
  receives: string[];
  inbox: {
    hubConfigured: boolean;
    applied: number;
    ignored: number;
    rejected: number;
    failed: number;
    lastSeq: number;
    lastReceivedAt: string | null;
    lastPollAt: string | null;
    lastPollError: string | null;
    problems: { eventId: string; topic: string; subject: string; status: string; error: string | null; receivedAt: string }[];
  };
}
