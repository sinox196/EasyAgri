import { Injectable } from '@nestjs/common';
import type { PayResult } from '@easy/paie-shared';
import { fromMillimes, toMillimes } from '@easy/paie-shared';
import { AuditService } from '../../common/audit';
import { AuthUser } from '../../common/context';
import { AppError } from '../../common/errors';
import { decOr0 } from '../../common/money';
import { PrismaService } from '../../prisma';

/** CSV pour Excel (France / Tunisie) : séparateur « ; », virgule décimale, BOM UTF-8. */
function csv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    if (v === null) return '';
    const s = typeof v === 'number' ? String(v) : /^-?\d+\.\d+$/.test(v) ? v.replace('.', ',') : v;
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + rows.map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}

interface Snap {
  employee: { matricule: string; displayName: string; cnssNumber: string | null };
}

@Injectable()
export class ExportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async period(id: string) {
    const p = await this.prisma.payPeriod.findUnique({ where: { id } });
    if (!p) throw AppError.notFound();
    if (p.status === 'DRAFT') throw AppError.invalidState({ status: p.status });
    return p;
  }

  /** Livre de paie du mois : une ligne par bulletin, totaux en bas. */
  async livre(u: AuthUser, id: string) {
    const p = await this.period(id);
    const slips = await this.prisma.payslip.findMany({ where: { periodId: id }, include: { employee: true }, orderBy: { employee: { displayName: 'asc' } } });
    const head = ['Matricule', 'Nom', 'Régime', 'Brut', 'CNSS salariale', 'Imposable', 'IRPP', 'CSS', 'Net à payer', 'CNSS patronale', 'Coût employeur', 'Heures'];
    const rows: (string | number | null)[][] = [head];
    for (const s of slips) {
      const r = s.result as unknown as PayResult;
      rows.push([s.employee.matricule, s.employee.displayName, s.regime, decOr0(s.gross), decOr0(s.cnssEmployee), r.taxableMonthly, decOr0(s.irpp), decOr0(s.css), decOr0(s.net), decOr0(s.cnssEmployer), decOr0(s.employerCost), decOr0(s.hours, 2)]);
    }
    const tot = (k: 'gross' | 'cnssEmployee' | 'irpp' | 'css' | 'net' | 'cnssEmployer' | 'employerCost') =>
      fromMillimes(slips.reduce((a, s) => a + toMillimes(decOr0(s[k])), 0));
    rows.push(['TOTAL', `${slips.length} bulletin(s)`, null, tot('gross'), tot('cnssEmployee'), null, tot('irpp'), tot('css'), tot('net'), tot('cnssEmployer'), tot('employerCost'), null]);
    await this.audit.log(u, { action: 'export.livre', entityType: 'PayPeriod', entityId: id });
    return { filename: `livre-de-paie-${p.month}.csv`, body: csv(rows) };
  }

  /** Ordre de virement des nets (période approuvée uniquement). */
  async virements(u: AuthUser, id: string) {
    const p = await this.period(id);
    if (p.status !== 'APPROVED') throw AppError.invalidState({ status: p.status, expected: 'APPROVED' });
    const slips = await this.prisma.payslip.findMany({ where: { periodId: id }, include: { employee: { include: { profile: true } } }, orderBy: { employee: { displayName: 'asc' } } });
    const rows: (string | number | null)[][] = [['Matricule', 'Nom', 'Banque', 'RIB', 'Montant net', 'Libellé']];
    const missing: string[] = [];
    for (const s of slips) {
      if (!s.employee.profile?.rib) missing.push(s.employee.matricule);
      rows.push([s.employee.matricule, s.employee.displayName, s.employee.profile?.bank ?? null, s.employee.profile?.rib ?? 'RIB MANQUANT', decOr0(s.net), `SALAIRE ${p.month}`]);
    }
    await this.audit.log(u, { action: 'export.virements', entityType: 'PayPeriod', entityId: id, data: { lines: slips.length, missingRib: missing.length } });
    return { filename: `virements-${p.month}.csv`, body: csv(rows) };
  }

  /** État préparatoire de la déclaration trimestrielle CNSS (périodes approuvées du trimestre). */
  async cnss(u: AuthUser, year: number, quarter: number) {
    if (quarter < 1 || quarter > 4) throw AppError.unprocessable('VALIDATION_FAILED');
    const months = [1, 2, 3].map((i) => `${year}-${String((quarter - 1) * 3 + i).padStart(2, '0')}`);
    const periods = await this.prisma.payPeriod.findMany({ where: { month: { in: months }, status: 'APPROVED' } });
    const slips = await this.prisma.payslip.findMany({ where: { periodId: { in: periods.map((p) => p.id) } }, include: { period: { select: { month: true } } } });
    const by = new Map<string, { snap: Snap; regime: string; m: number[] }>();
    for (const s of slips) {
      const snap = s.snapshot as unknown as Snap;
      const e = by.get(s.employeeId) ?? { snap, regime: s.regime, m: [0, 0, 0] };
      e.m[months.indexOf(s.period.month)] += toMillimes(decOr0(s.cnssBase));
      by.set(s.employeeId, e);
    }
    const rows: (string | number | null)[][] = [
      ['Matricule', 'N° CNSS', 'Nom', 'Régime', `Salaire ${months[0]}`, `Salaire ${months[1]}`, `Salaire ${months[2]}`, 'Total trimestre'],
    ];
    for (const e of [...by.values()].sort((a, b) => a.snap.employee.displayName.localeCompare(b.snap.employee.displayName))) {
      rows.push([e.snap.employee.matricule, e.snap.employee.cnssNumber ?? 'À COMPLÉTER', e.snap.employee.displayName, e.regime, ...e.m.map(fromMillimes), fromMillimes(e.m.reduce((a, b) => a + b, 0))]);
    }
    await this.audit.log(u, { action: 'export.cnss', entityType: 'Declaration', entityId: `${year}-T${quarter}`, data: { approvedMonths: periods.map((p) => p.month) } });
    return { filename: `cnss-${year}-T${quarter}.csv`, body: csv(rows), approvedMonths: periods.map((p) => p.month) };
  }
}
