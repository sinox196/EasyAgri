import type { ActivityParams, Bareme, CnssRegime, LineData, MaritalStatus, PayItem, PayMode, PaymentMode, PayResult, PayVariables, PeriodStatus, RendementKind, SheetData, SheetStatus } from '@easy/rh-shared';

export interface Profile {
  payMode: PayMode;
  baseSalary: string | null;
  dailyRate: string | null;
  hourlyRate: string | null;
  weeklyHours: 48 | 40;
  cnssRegime: CnssRegime;
  headOfFamily: boolean;
  children: number;
  category: string | null;
  echelon: number | null;
  technicityPerDay: string | null;
  maritalStatus: MaritalStatus;
  department: string | null;
  service: string | null;
  fonction: string | null;
  paymentMode: PaymentMode;
  cnssNumber: string | null;
  rib: string | null;
  bank: string | null;
  version: number;
  updatedAt: string;
}

interface EmployeeBase {
  id: string;
  matricule: string;
  displayName: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'LEFT';
  contractType: string;
  payRegime: 'AGRICOLE' | 'NON_AGRICOLE';
  siteCodes: string[];
  teamCode: string | null;
  hiredOn: string;
  leftOn: string | null;
  rhSyncedAt: string | null;
  hasProfile: boolean;
  suggestedRegime: CnssRegime;
}

export interface EmployeeRow extends EmployeeBase {
  payMode: PayMode | null;
  cnssRegime: CnssRegime | null;
  grade: string | null;
  rate?: string | null;
}

export interface Employee extends EmployeeBase {
  profile?: Profile | null;
  resolvedBase?: string | null;
  payslips: { periodId: string; month: string; status: PeriodStatus; gross: string; net: string; employerCost: string }[];
}

export interface PeriodSummary {
  id: string;
  month: string;
  status: PeriodStatus;
  bareme: string;
  headcount: number;
  gross: string;
  net: string;
  employerCost: string;
  calculatedAt: string | null;
  preparedAt: string | null;
  approvedAt: string | null;
  comptaStatus: string | null;
  comptaNumber: string | null;
  comptaReason: string | null;
}

export interface PeriodRow {
  revision?: string;
  employeeId: string;
  matricule: string;
  displayName: string;
  teamCode: string | null;
  siteCodes: string[];
  payMode: PayMode | null;
  cnssRegime: CnssRegime | null;
  source: 'MANUEL' | 'EASYAGRI' | 'POINTEUSE';
  variables: PayVariables;
  rendement: string | null;
  payslip: { gross: string; net: string; employerCost: string; irpp: string; warnings: string[] } | null;
}

export interface Period extends PeriodSummary {
  revision?: string;
  preparedBy: string | null;
  approvedBy: string | null;
  preparedById: string | null;
  approvedById: string | null;
  baremeEffectiveFrom: string;
  rows: PeriodRow[];
  missingProfiles: { id: string; matricule: string; displayName: string }[];
  rendementSheets: { id: string; activity: string; status: SheetStatus; lines: number; total: string }[];
}

export interface PayslipView {
  company: { name: string; cnssNumber: string | null; taxId: string | null; address: string | null };
  period: { id: string; month: string; status: PeriodStatus; approvedAt: string | null; bareme: string; payDate: string };
  snapshot: {
    profile: { payMode: PayMode; weeklyHours: number; cnssRegime: CnssRegime; headOfFamily: boolean; children: number };
    variables: PayVariables;
    employee: {
      matricule: string;
      displayName: string;
      contractType: string;
      siteCodes: string[];
      teamCode: string | null;
      hiredOn: string;
      cnssNumber: string | null;
      maritalStatus?: MaritalStatus | null;
      cin?: string | null;
      address?: string | null;
      fonction?: string | null;
      poste?: string | null;
      department?: string | null;
      service?: string | null;
      category?: string | null;
      echelon?: number | null;
      children?: number;
      paymentMode?: PaymentMode | null;
      bank?: string | null;
    };
  };
  result: PayResult;
  payment: { bank: string | null; ribEnd: string | null };
}

export interface Dashboard {
  employees: { active: number; missingProfile: number };
  hasBareme: boolean;
  current: { id: string; month: string; status: PeriodStatus } | null;
  last: { id: string; month: string; status: PeriodStatus; headcount: number; gross: string; net: string; employerCost: string; comptaStatus: string | null } | null;
  trend: { month: string; status: PeriodStatus; headcount: number; net: string; employerCost: string }[];
  bySite: { code: string; headcount: number; employerCost: string; hours: string; hourlyCost: string | null }[];
}

export interface BaremeRow {
  id: string;
  effectiveFrom: string;
  label: string;
  params: Bareme;
  periods: number;
  createdAt: string;
}

export type { PayItem, PayResult, PayVariables };

export interface Grade {
  id: string;
  category: string;
  echelon: number;
  baseSalary: string;
  technicityPerDay: string;
  label: string | null;
  employees: number;
}

export interface PaySettingsView {
  rendementLabel: string;
  companyAddress: string | null;
  companyCnss: string | null;
  payDay: number;
}

export interface Activity {
  id: string;
  code: string;
  label: string;
  kind: RendementKind;
  params: ActivityParams;
  isActive: boolean;
}

export interface SheetSummary {
  id: string;
  activity: Activity;
  status: SheetStatus;
  lines: number;
  errors: number;
  total: string;
  submittedAt: string | null;
  returnReason: string | null;
}

export interface SheetList {
  month: string;
  periodStatus: PeriodStatus | null;
  sheets: SheetSummary[];
}

export interface SheetLine {
  employeeId: string;
  matricule: string;
  displayName: string;
  teamCode: string | null;
  data: LineData;
  amount: string;
  detail: { label: string; value: number }[];
  error: string | null;
}

export interface Sheet {
  id: string;
  month: string;
  status: SheetStatus;
  activity: Activity;
  data: SheetData;
  total: string;
  createdBy: string | null;
  submittedBy: string | null;
  submittedAt: string | null;
  returnReason: string | null;
  lines: SheetLine[];
}

export interface Worker {
  id: string;
  matricule: string;
  displayName: string;
  teamCode: string | null;
  siteCodes: string[];
}
