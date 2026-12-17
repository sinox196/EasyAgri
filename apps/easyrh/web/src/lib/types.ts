import type { ContractType, EmployeeStatus, PayRegime, Permission, Role } from '@easy/rh-shared';

export interface Me {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  mustChangePassword: boolean;
  permissions: Permission[];
}

export interface Ref {
  id: string;
  code: string;
  name?: string;
}

export interface EmployeeRow {
  id: string;
  matricule: string;
  firstName: string;
  lastName: string;
  status: EmployeeStatus;
  hiredOn: string;
  leftOn: string | null;
  team: Ref | null;
  sites: Ref[];
  contract: { type: ContractType; position: string; endOn: string | null } | null;
  nextQualificationExpiry: string | null;
}

export interface Page<T> {
  total: number;
  page: number;
  pageSize: number;
  items: T[];
}

export interface Contract {
  id: string;
  type: ContractType;
  payRegime: PayRegime;
  position: string;
  startOn: string;
  endOn: string | null;
  weeklyHours: string | null;
  note: string | null;
  current: boolean;
}

export interface Qualification {
  id: string;
  code: string;
  label: string;
  issuedOn: string | null;
  validUntil: string | null;
  note: string | null;
}

export interface Employee {
  id: string;
  matricule: string;
  firstName: string;
  lastName: string;
  status: EmployeeStatus;
  statusReason: string | null;
  hiredOn: string;
  leftOn: string | null;
  version: number;
  team: Ref | null;
  sites: Ref[];
  badgeIssuedAt: string;
  hasIdentity: boolean;
  contracts: Contract[] | null;
  qualifications: Qualification[] | null;
}

export interface Site {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  _count: { employees: number; teams: number };
}

export interface Team {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  site: Ref;
  leader: { id: string; fullName: string } | null;
  _count: { employees: number };
}

export interface Alert {
  kind: 'QUALIFICATION_EXPIRED' | 'QUALIFICATION_EXPIRING' | 'CONTRACT_ENDING' | 'NO_CONTRACT';
  days: number;
  dueOn: string;
  level: 'danger' | 'warning' | 'info';
  employee: { id: string; matricule: string; name: string; team: string | null };
  label: string;
}
