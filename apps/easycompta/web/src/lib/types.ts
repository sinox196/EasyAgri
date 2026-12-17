import type { Permission, Role } from '@easy/compta-shared';

export interface Me {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  mustChangePassword: boolean;
  permissions: Permission[];
}

export interface Account {
  code: string;
  label: string;
  active: boolean;
  debit: string;
  credit: string;
  balance: string;
  lines: number;
}

export interface Rule {
  id: string;
  operation: string;
  key: string;
  market: 'LOCAL' | 'EXPORT' | null;
  accountCode: string;
  accountLabel: string;
  priority: number;
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
}

export interface EntryLine {
  account: string;
  label: string | null;
  debit: string;
  credit: string;
  thirdParty: string | null;
}

export interface Entry {
  id: string;
  journal: string;
  number: string;
  entryDate: string;
  label: string;
  reference: string | null;
  origin: 'AUTO' | 'MANUAL' | 'REVERSAL';
  sourceApp: string;
  externalKey: string | null;
  total: string;
  createdAt: string;
  reversedBy: { id: string; number: string } | null;
  reversalOf: { id: string; number: string } | null;
  lines: EntryLine[];
  resolvedAnomaly?: { id: string; code: string; attempts: number } | null;
  /** Facture portée par la pièce (journal VT), ou facture encaissée (BQ). */
  invoice?: string | null;
  paymentOf?: string | null;
}

export interface Anomaly {
  id: string;
  sourceApp: string;
  topic: string;
  externalKey: string;
  code: string;
  message: string;
  occurredAt: string;
  documentDate: string;
  status: 'OPEN' | 'RESOLVED' | 'DISMISSED';
  attempts: number;
  updatedAt: string;
  resolvedAt: string | null;
  entry: { id: string; number: string } | null;
}

export interface Period {
  month: string;
  entries: number;
  total: string;
  locked: boolean;
  lockedAt: string | null;
  openAnomalies: number;
}

export interface TrialLine {
  account: string;
  label: string;
  cls: string;
  opening: string;
  debit: string;
  credit: string;
  closing: string;
}
export interface Totals {
  opening: string;
  debit: string;
  credit: string;
  closing: string;
}
export interface TrialBalance {
  from: string;
  to: string;
  lines: TrialLine[];
  classes: (Totals & { cls: string; label: string })[];
  total: Totals;
  result: { products: string; charges: string; result: string };
}

export interface Ledger {
  account: { code: string; label: string; active: boolean };
  from: string;
  to: string;
  opening: string;
  debit: string;
  credit: string;
  closing: string;
  lines: { entryId: string; number: string; journal: string; entryDate: string; label: string; thirdParty: string | null; debit: string; credit: string; balance: string }[];
}

export interface Receivable {
  invoiceNumber: string;
  customerCode: string;
  customerName: string;
  market: 'LOCAL' | 'EXPORT';
  currency: string;
  exchangeRate: string;
  issuedOn: string;
  dueOn: string;
  totalCurrency: string;
  totalTnd: string;
  paidCurrency: string;
  remainingCurrency: string;
  remainingTnd: string;
  fullyPaid: boolean;
  daysLate: number;
  bucket: 'PAID' | 'NOT_DUE' | 'D30' | 'D60' | 'D90' | 'D90P';
  payments: { id: string; paidOn: string; amount: string; exchangeRate: string; amountTnd: string; fxDifference: string; treasury: string; reference: string | null; entryId: string }[];
}

export interface Receivables {
  items: Receivable[];
  buckets: { bucket: string; tnd: string }[];
  byCustomer: { code: string; name: string; invoices: number; tnd: string; overdueTnd: string }[];
  totalTnd: string;
}

export interface Customer {
  code: string;
  name: string;
  market: 'LOCAL' | 'EXPORT' | null;
  openInvoices: number;
  balanceTnd: string;
}

export interface Dashboard {
  today: string;
  month: { revenue: string; charges: string; cashIn: string; payments: number };
  year: { revenue: string; charges: string; result: string };
  last12: { month: string; revenue: string; charges: string }[];
  receivables: { tnd: string; count: number; overdueTnd: string; overdueCount: number };
  anomalies: { open: number; bySource: Record<string, number> };
  entriesThisMonth: Record<string, number>;
  lastPayroll: { month: string; total: string; number: string } | null;
  suite: Record<string, number>;
}
