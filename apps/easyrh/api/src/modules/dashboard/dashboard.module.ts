import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { ALERT_DAYS, CONTRACT_LABELS } from '@easy/rh-shared';
import { z } from 'zod';
import { AuthUser, can, CurrentUser, RequirePermission } from '../../common/context';
import { addDays, toDate, toDay, todayTunis } from '../../common/dates';
import { ZQuery } from '../../common/zod';
import { Prisma, PrismaService } from '../../prisma';
import { currentContract } from '../employees/employee-event';

export type AlertKind = 'QUALIFICATION_EXPIRED' | 'QUALIFICATION_EXPIRING' | 'CONTRACT_ENDING' | 'NO_CONTRACT';

export interface Alert {
  kind: AlertKind;
  /** Jours restants (négatif = dépassé). */
  days: number;
  dueOn: string;
  level: 'danger' | 'warning' | 'info';
  employee: { id: string; matricule: string; name: string; team: string | null };
  label: string;
}

const HORIZON = Math.max(...ALERT_DAYS);
const diffDays = (a: string, b: string) => Math.round((toDate(a).getTime() - toDate(b).getTime()) / 86400_000);
const levelFor = (days: number) => (days < 0 ? 'danger' : days <= Math.min(...ALERT_DAYS) ? 'warning' : 'info');

/** Échéances à surveiller (dossier : alertes J-30 et J-7), calculées à la demande. */
@Injectable()
export class AlertsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(u: AuthUser, today = todayTunis()): Promise<Alert[]> {
    const scope: Prisma.EmployeeWhereInput = { status: { not: 'LEFT' }, ...(u.teamScoped ? { teamId: { in: u.teamIds } } : {}) };
    const horizon = toDate(addDays(today, HORIZON));
    const alerts: Alert[] = [];
    const who = (e: { id: string; matricule: string; firstName: string; lastName: string; team: { name: string } | null }) => ({
      id: e.id,
      matricule: e.matricule,
      name: `${e.lastName} ${e.firstName}`,
      team: e.team?.name ?? null,
    });
    const person = { id: true, matricule: true, firstName: true, lastName: true, team: { select: { name: true } } } as const;

    if (can(u, 'qualifications.read')) {
      const quals = await this.prisma.qualification.findMany({
        where: { validUntil: { lte: horizon }, employee: scope },
        include: { employee: { select: person } },
      });
      for (const q of quals) {
        const due = toDay(q.validUntil)!;
        const days = diffDays(due, today);
        alerts.push({
          kind: days < 0 ? 'QUALIFICATION_EXPIRED' : 'QUALIFICATION_EXPIRING',
          days,
          dueOn: due,
          level: levelFor(days),
          employee: who(q.employee),
          label: q.label,
        });
      }
    }

    if (can(u, 'contracts.read')) {
      const employees = await this.prisma.employee.findMany({
        where: { ...scope, status: 'ACTIVE' },
        select: { ...person, contracts: { select: { id: true, type: true, payRegime: true, position: true, startOn: true, endOn: true } } },
      });
      for (const e of employees) {
        const c = currentContract(e.contracts, today);
        const end = c ? toDay(c.endOn) : null;
        const following = c && e.contracts.some((o) => o.id !== c.id && o.startOn > c.startOn);
        if (!c || (end && end < today && !following)) {
          alerts.push({ kind: 'NO_CONTRACT', days: end ? diffDays(end, today) : 0, dueOn: end ?? today, level: 'danger', employee: who(e), label: 'Aucun contrat en cours' });
        } else if (end && !following && end <= toDay(horizon)!) {
          const days = diffDays(end, today);
          alerts.push({ kind: 'CONTRACT_ENDING', days, dueOn: end, level: levelFor(days), employee: who(e), label: `${CONTRACT_LABELS[c.type]} — ${c.position}` });
        }
      }
    }
    return alerts.sort((a, b) => a.days - b.days || a.employee.name.localeCompare(b.employee.name));
  }
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alerts: AlertsService,
  ) {}

  async summary(u: AuthUser) {
    const today = todayTunis();
    const since = toDate(addDays(today, -30));
    const [byStatus, sites, hires, leaves, active, alerts] = await Promise.all([
      this.prisma.employee.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.site.findMany({
        where: { isActive: true },
        orderBy: { code: 'asc' },
        select: { id: true, code: true, name: true, _count: { select: { employees: { where: { employee: { status: 'ACTIVE' } } } } } },
      }),
      this.prisma.employee.count({ where: { hiredOn: { gte: since } } }),
      this.prisma.employee.count({ where: { leftOn: { gte: since } } }),
      this.prisma.employee.findMany({ where: { status: 'ACTIVE' }, select: { contracts: { select: { type: true, payRegime: true, startOn: true, endOn: true } } } }),
      this.alerts.list(u, today),
    ]);
    const byContract: Record<string, number> = {};
    for (const e of active) {
      const c = currentContract(e.contracts, today);
      const k = c?.type ?? 'AUCUN';
      byContract[k] = (byContract[k] ?? 0) + 1;
    }
    const count = (s: string) => byStatus.find((x) => x.status === s)?._count._all ?? 0;
    return {
      today,
      headcount: { active: count('ACTIVE'), suspended: count('SUSPENDED'), left: count('LEFT') },
      bySite: sites.map((s) => ({ id: s.id, code: s.code, name: s.name, active: s._count.employees })),
      byContract,
      last30Days: { hires, leaves },
      alerts: {
        danger: alerts.filter((a) => a.level === 'danger').length,
        warning: alerts.filter((a) => a.level === 'warning').length,
        info: alerts.filter((a) => a.level === 'info').length,
        top: alerts.slice(0, 8),
      },
    };
  }
}

const auditQuery = z.object({
  entityType: z.string().max(40).optional(),
  entityId: z.string().max(64).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

@Controller()
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly alerts: AlertsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('dashboard')
  @RequirePermission('dashboard.read')
  summary(@CurrentUser() u: AuthUser) {
    return this.dashboard.summary(u);
  }

  @Get('alerts')
  @RequirePermission('employees.read')
  list(@CurrentUser() u: AuthUser) {
    return this.alerts.list(u);
  }

  @Get('audit')
  @RequirePermission('audit.read')
  async audit(@ZQuery(auditQuery) q: z.infer<typeof auditQuery>) {
    const where: Prisma.AuditLogWhereInput = { entityType: q.entityType, entityId: q.entityId };
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ]);
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))] } },
      select: { id: true, fullName: true },
    });
    const names = new Map(users.map((x) => [x.id, x.fullName]));
    return { total, page: q.page, pageSize: q.pageSize, items: rows.map((r) => ({ ...r, userName: r.userId ? (names.get(r.userId) ?? null) : null })) };
  }
}

@Module({ controllers: [DashboardController], providers: [DashboardService, AlertsService] })
export class DashboardModule {}
