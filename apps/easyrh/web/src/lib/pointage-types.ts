import type { AttendanceMonth, AttendanceSettings } from '@easy/rh-shared';

export interface ClockRow {
  id: string;
  serialNumber: string;
  label: string;
  siteCode: string | null;
  isActive: boolean;
  online: boolean;
  lastSeenAt: string | null;
  lastIp: string | null;
  firmware: string | null;
  punchesToday: number;
  lastPunchAt: string | null;
}

export interface PointageMonthRow {
  employeeId: string;
  matricule: string;
  displayName: string;
  teamCode: string | null;
  clockPin: string | null;
  effectivePin: string | null;
  covered: boolean;
  daysWorked: string | null;
  absenceDays: string | null;
  hoursWorked: string | null;
  overtimeNormal: string | null;
  overtimeSpecial: string | null;
  incompleteDays: number;
  punchCount: number;
}

export interface PointageMonth {
  month: string;
  asOf: string;
  settings: AttendanceSettings;
  clocks: Pick<ClockRow, 'id' | 'label' | 'isActive' | 'online' | 'lastSeenAt' | 'punchesToday'>[];
  rows: PointageMonthRow[];
  unknownPins: { pin: string; count: number; lastAt: string | null }[];
}

export interface PointageEmployee {
  employeeId: string;
  matricule: string;
  displayName: string;
  clockPin: string | null;
  effectivePin: string | null;
  covered: boolean;
  month: string;
  settings: AttendanceSettings;
  figures: AttendanceMonth | null;
}

export interface PunchFileReport {
  fileName: string;
  lines: number;
  errors: { line: number; text: string }[];
  errorCount: number;
  from: string | null;
  to: string | null;
  employees: number;
  unknownPins: string[];
  stored: number;
  duplicates: number;
  committed: boolean;
}
