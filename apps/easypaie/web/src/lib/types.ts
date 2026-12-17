import type { Bareme, CnssRegime, PayItem, PayMode, PayResult, PayVariables, PeriodStatus, Permission, Role } from '@easy/paie-shared';

export interface Me {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  mustChangePassword: boolean;
  permissions: Permission[];
}

export interface Profile {
  payMode: PayMode;
  baseSalary: string | null;
  dailyRate: string | null;
  hourlyRate: string | null;
  weeklyHours: 48 | 40;
  cnssRegime: CnssRegime;
  headOfFamily: boolean;
  children: number;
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
  source: 'EASYRH' | 'MANUEL';
  rhSyncedAt: string | null;
  hasProfile: boolean;
  suggestedRegime: CnssRegime;
}

export interface EmployeeRow extends EmployeeBase {
  payMode: PayMode | null;
  cnssRegime: CnssRegime | null;
  rate?: string | null;
}

export interface Employee extends EmployeeBase {
  profile?: Profile | null;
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
  employeeId: string;
  matricule: string;
  displayName: string;
  teamCode: string | null;
  siteCodes: string[];
  payMode: PayMode | null;
  cnssRegime: CnssRegime | null;
  source: 'MANUEL' | 'EASYAGRI';
  variables: PayVariables;
  payslip: { gross: string; net: string; employerCost: string; irpp: string; warnings: string[] } | null;
}

export interface Period extends PeriodSummary {
  preparedBy: string | null;
  approvedBy: string | null;
  preparedById: string | null;
  approvedById: string | null;
  baremeEffectiveFrom: string;
  rows: PeriodRow[];
  missingProfiles: { id: string; matricule: string; displayName: string }[];
}

export interface PayslipView {
  company: { name: string; cnssNumber: string | null; taxId: string | null };
  period: { id: string; month: string; status: PeriodStatus; approvedAt: string | null; bareme: string };
  snapshot: {
    profile: { payMode: PayMode; weeklyHours: number; cnssRegime: CnssRegime; headOfFamily: boolean; children: number };
    variables: PayVariables;
    employee: { matricule: string; displayName: string; contractType: string; siteCodes: string[]; teamCode: string | null; hiredOn: string; cnssNumber: string | null };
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
