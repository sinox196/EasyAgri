import type { LotStatus, Market, Permission, Role } from '@easy/agri-shared';

export interface Me {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  mustChangePassword: boolean;
  permissions: Permission[];
}

export interface GreenhouseRow {
  id: string;
  code: string;
  name: string;
  siteCode: string;
  areaM2: number;
  active: boolean;
  cycle: { id: string; code: string; variety: string; sku: string; campaign: string; plantedOn: string } | null;
  harvestBlockedUntil: string | null;
  harvestBlockedBy: string | null;
  reentryBlockedBy: string | null;
}

export interface CycleRow {
  id: string;
  code: string;
  greenhouseId: string;
  greenhouse: { code: string; name: string; areaM2: number };
  variety: string;
  sku: string;
  campaign: string;
  plantedOn: string;
  plannedEndOn: string | null;
  closedOn: string | null;
  status: 'ACTIVE' | 'CLOSED';
  targetKg: string | null;
  harvestedKg?: string;
}

export interface TreatmentRow {
  id: string;
  greenhouseId: string;
  greenhouse: { code: string; name: string } | null;
  cycleId: string | null;
  appliedOn: string;
  product: string;
  activeSubstance: string | null;
  dose: string;
  target: string | null;
  darDays: number;
  reentryHours: number;
  harvestAllowedFrom: string;
  applicator: string | null;
  notes: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
}

export interface LotRow {
  id: string;
  code: string;
  harvestedOn: string;
  greenhouseId: string;
  greenhouse: string;
  greenhouseName: string;
  cycleId: string;
  cycle: string;
  variety: string;
  sku: string;
  crates: number;
  grossKg: string;
  tareKg: string;
  netKg: string;
  scaleRef: string | null;
  warehouseCode: string;
  status: LotStatus;
  statusReason: string | null;
  createdAt: string;
}

export interface LotDetail extends LotRow {
  createdBy: string | null;
  history: { status: LotStatus; reason: string; by: string | null; at: string }[];
}

export interface CycleDetail {
  cycle: CycleRow;
  harvest: { netKg: string; crates: number; kgPerM2: string | null; progress: number | null };
  work: { hours: string; kgPerHour: string | null; byActivity: { activity: string; hours: string }[] };
  costs: { labor: string; laborMonths: string[]; inputs: string; total: string; perKg: string | null };
  inputs: { movementId: string; sku: string; productName: string; unit: string; quantity: string; totalCost: string; postedAt: string }[];
  lots: { id: string; code: string; harvestedOn: string; netKg: string; crates: number; status: LotStatus }[];
  treatments: TreatmentRow[];
}

export interface WorkerRow {
  id: string;
  matricule: string;
  displayName: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'LEFT';
  contractType: string;
  siteCodes: string[];
  teamCode: string | null;
  hiredOn: string;
  leftOn: string | null;
  source: 'EASYRH' | 'MANUEL';
  hasBadge: boolean;
  qualifications: { code: string; validUntil: string | null; valid: boolean }[];
  phyto: boolean;
}

export interface WorkerDetail {
  worker: WorkerRow;
  month: { month: string; days: number; hours: string; netKg: string };
  segments: { id: string; sheetId: string; sheetLabel: string; workDate: string; sheetStatus: 'DRAFT' | 'VALIDATED'; greenhouse: string | null; activity: string; hours: string; netKgAttributed: string }[];
}

export interface SheetRow {
  id: string;
  workDate: string;
  label: string;
  teamCode: string | null;
  status: 'DRAFT' | 'VALIDATED';
  validatedAt: string | null;
  workers: number;
  hours: string;
  netKg: string;
}

export interface SegmentIssue {
  index: number;
  code: string;
  worker?: string;
  details?: Record<string, unknown>;
}

export interface Sheet {
  id: string;
  workDate: string;
  label: string;
  teamCode: string | null;
  status: 'DRAFT' | 'VALIDATED';
  version: number;
  createdBy: string | null;
  validatedBy: string | null;
  validatedAt: string | null;
  segments: {
    id: string;
    workerId: string;
    worker: string;
    matricule: string;
    greenhouseId: string | null;
    greenhouse: string | null;
    cycle: string | null;
    activity: string;
    hours: string;
    netKgAttributed: string;
    note: string | null;
  }[];
  issues: SegmentIssue[];
}

export interface Customer {
  id: string;
  code: string;
  name: string;
  country: string;
  market: Market;
  currency: string;
  paymentTermsDays: number;
  active: boolean;
}

export interface Invoice {
  id: string;
  number: string | null;
  status: 'DRAFT' | 'ISSUED';
  customer: { id: string; code: string; name: string; country: string };
  market: Market;
  issuedOn: string;
  dueOn: string;
  overdue: boolean;
  currency: string;
  exchangeRate: string;
  rateDate: string;
  vatRate: string;
  deliveryNotes: string[];
  totalExclTax: string;
  vatAmount: string;
  totalInclTax: string;
  totalTnd: string;
  totalKg: string;
  lines: { sku: string; description: string; quantityKg: string; unitPrice: string; amount: string }[];
  comptaStatus: string | null;
  comptaNumber: string | null;
  comptaReason: string | null;
  paidAmount: string;
  fullyPaid: boolean;
  issuedAt: string | null;
  externalKey: string | null;
  company?: { name: string };
}

export interface Dashboard {
  today: string;
  harvest: {
    todayKg: string;
    todayLots: number;
    monthKg: string;
    last30: { day: string; kg: string }[];
    weekByGreenhouse: { code: string; name: string; kg: string; kgPerM2: string | null }[];
  };
  quality: { provisional: number; blocked: number };
  work: { draftSheets: number; hoursToday: string };
  farm: { greenhouses: number; activeCycles: number; darBlocks: { greenhouse: string; product: string; until: string }[] };
  sales: { receivableTnd: string; overdueTnd: string; overdueCount: number };
  payroll: { month: string; employerCost: string; headcount: number } | null;
  suite: Record<string, number>;
}
