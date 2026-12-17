import { Controller, Get, Injectable, Module, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { type PayloadOf, type rhEmployeeUpserted } from '@easy/contracts';
import { defaultCnssRegime, employeeListQuery, manualEmployeeSchema, profileInputSchema, type ProfileInput } from '@easy/paie-shared';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { AuditService } from '../../common/audit';
import { AuthUser, can, CurrentUser, RequirePermission } from '../../common/context';
import { toDate, toDay } from '../../common/dates';
import { AppError } from '../../common/errors';
import { dec, decOr0 } from '../../common/money';
import { ZBody, ZQuery } from '../../common/zod';
import { Prisma, PrismaService, Tx } from '../../prisma';

type RhEmployee = PayloadOf<typeof rhEmployeeUpserted>;

const withProfile = { profile: true } satisfies Prisma.EmployeeInclude;
type EmployeeRow = Prisma.EmployeeGetPayload<{ include: typeof withProfile }>;

export function profileView(p: EmployeeRow['profile']) {
  if (!p) return null;
  return {
    payMode: p.payMode,
    baseSalary: dec(p.baseSalary),
    dailyRate: dec(p.dailyRate),
    hourlyRate: dec(p.hourlyRate),
    weeklyHours: p.weeklyHours as 48 | 40,
    cnssRegime: p.cnssRegime,
    headOfFamily: p.headOfFamily,
    children: p.children,
    cnssNumber: p.cnssNumber,
    rib: p.rib,
    bank: p.bank,
    version: p.version,
    updatedAt: p.updatedAt,
  };
}

function view(e: EmployeeRow, showProfile: boolean) {
  return {
    id: e.id,
    matricule: e.matricule,
    displayName: e.displayName,
    status: e.status,
    contractType: e.contractType,
    payRegime: e.payRegime,
    siteCodes: e.siteCodes,
    teamCode: e.teamCode,
    hiredOn: toDay(e.hiredOn),
    leftOn: toDay(e.leftOn),
    source: e.source,
    rhSyncedAt: e.rhSyncedAt,
    hasProfile: !!e.profile,
    suggestedRegime: defaultCnssRegime(e.payRegime),
    profile: showProfile ? profileView(e.profile) : undefined,
  };
}

@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(u: AuthUser, q: z.infer<typeof employeeListQuery>) {
    const where: Prisma.EmployeeWhereInput = {};
    if (q.status !== 'ALL') where.status = q.status;
    if (q.profile === 'MISSING') where.profile = { is: null };
    if (q.q) where.OR = [{ displayName: { contains: q.q, mode: 'insensitive' } }, { matricule: { contains: q.q, mode: 'insensitive' } }];
    const rows = await this.prisma.employee.findMany({ where, include: withProfile, orderBy: { displayName: 'asc' } });
    const show = can(u, 'profiles.read');
    return rows.map((r) => {
      const v = view(r, false);
      const p = r.profile;
      return {
        ...v,
        // Résumé seulement : mode et régime, et le salaire pour qui peut lire les fiches.
        payMode: p?.payMode ?? null,
        cnssRegime: p?.cnssRegime ?? null,
        rate: show && p ? (dec(p.baseSalary) ?? dec(p.dailyRate) ?? dec(p.hourlyRate)) : undefined,
      };
    });
  }

  async get(u: AuthUser, id: string) {
    const e = await this.prisma.employee.findUnique({ where: { id }, include: withProfile });
    if (!e) throw AppError.notFound();
    const show = can(u, 'profiles.read');
    if (show) await this.audit.log(u, { action: 'profile.viewed', entityType: 'Employee', entityId: id });
    const slips = can(u, 'payslips.read')
      ? await this.prisma.payslip.findMany({
          where: { employeeId: id },
          include: { period: { select: { id: true, month: true, status: true } } },
          orderBy: { period: { month: 'desc' } },
          take: 12,
        })
      : [];
    return {
      ...view(e, show),
      payslips: slips.map((s) => ({
        periodId: s.periodId,
        month: s.period.month,
        status: s.period.status,
        gross: decOr0(s.gross),
        net: decOr0(s.net),
        employerCost: decOr0(s.employerCost),
      })),
    };
  }

  /** Saisie directe quand EasyRH n'est pas relié (essai, petite structure). EasyRH reste la référence. */
  async createManual(u: AuthUser, input: z.infer<typeof manualEmployeeSchema>) {
    const e = await this.prisma.employee.create({
      data: {
        id: randomUUID(),
        matricule: input.matricule,
        displayName: input.displayName,
        status: 'ACTIVE',
        contractType: input.contractType,
        payRegime: input.payRegime,
        siteCodes: input.siteCodes,
        teamCode: input.teamCode,
        hiredOn: toDate(input.hiredOn),
        source: 'MANUEL',
      },
      include: withProfile,
    });
    await this.audit.log(u, { action: 'employee.created_manual', entityType: 'Employee', entityId: e.id });
    return view(e, true);
  }

  async saveProfile(u: AuthUser, id: string, input: ProfileInput) {
    const e = await this.prisma.employee.findUnique({ where: { id }, include: withProfile });
    if (!e) throw AppError.notFound();
    if (e.profile && input.version !== undefined && input.version !== e.profile.version) throw AppError.conflict('STALE_VERSION');
    if (input.payMode === 'MENSUEL' && !input.baseSalary) throw AppError.unprocessable('RATE_REQUIRED', { field: 'baseSalary' });
    if (input.payMode === 'JOURNALIER' && !input.dailyRate) throw AppError.unprocessable('RATE_REQUIRED', { field: 'dailyRate' });
    if (input.payMode === 'HORAIRE' && !input.hourlyRate) throw AppError.unprocessable('RATE_REQUIRED', { field: 'hourlyRate' });
    const data = {
      payMode: input.payMode,
      // Seul le taux du mode choisi est gardé : pas d'ambiguïté au calcul.
      baseSalary: input.payMode === 'MENSUEL' ? input.baseSalary : null,
      dailyRate: input.payMode === 'JOURNALIER' ? input.dailyRate : null,
      hourlyRate: input.payMode === 'HORAIRE' ? input.hourlyRate : null,
      weeklyHours: input.weeklyHours,
      cnssRegime: input.cnssRegime,
      headOfFamily: input.headOfFamily,
      children: input.children,
      cnssNumber: input.cnssNumber,
      rib: input.rib,
      bank: input.bank,
      updatedById: u.userId,
    };
    const p = await this.prisma.payProfile.upsert({
      where: { employeeId: id },
      create: { employeeId: id, ...data },
      update: { ...data, version: { increment: 1 } },
    });
    const changed = e.profile
      ? Object.keys(data).filter((k) => k !== 'updatedById' && String((e.profile as Record<string, unknown>)[k] ?? '') !== String((p as Record<string, unknown>)[k] ?? ''))
      : Object.keys(data).filter((k) => k !== 'updatedById');
    await this.audit.log(u, { action: e.profile ? 'profile.updated' : 'profile.created', entityType: 'Employee', entityId: id, data: { fields: changed } });
    return profileView(p);
  }
}

/** Application de `rh.employee.upserted` (appelée par la réception EasyHub, dans sa transaction). */
export async function applyRhEmployee(tx: Tx, p: RhEmployee, occurredAt: string) {
  const data = {
    matricule: p.matricule,
    displayName: p.displayName,
    status: p.status,
    contractType: p.contractType,
    payRegime: p.payRegime,
    siteCodes: p.siteCodes,
    teamCode: p.teamCode,
    hiredOn: toDate(p.hiredOn),
    leftOn: p.leftOn ? toDate(p.leftOn) : null,
    source: 'EASYRH' as const,
    rhSyncedAt: new Date(occurredAt),
  };
  const existing = await tx.employee.findUnique({ where: { id: p.employeeId }, select: { rhSyncedAt: true } });
  // Le dernier état reçu fait foi ; un événement plus ancien rejoué arrive après coup : ignoré.
  if (existing?.rhSyncedAt && existing.rhSyncedAt > new Date(occurredAt)) return;
  await tx.employee.upsert({ where: { id: p.employeeId }, create: { id: p.employeeId, ...data }, update: data });
}

@Controller('employees')
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Get()
  @RequirePermission('employees.read')
  list(@CurrentUser() u: AuthUser, @ZQuery(employeeListQuery) q: z.infer<typeof employeeListQuery>) {
    return this.employees.list(u, q);
  }

  @Get(':id')
  @RequirePermission('employees.read')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.employees.get(u, id);
  }

  @Post()
  @RequirePermission('profiles.write')
  create(@CurrentUser() u: AuthUser, @ZBody(manualEmployeeSchema) body: z.infer<typeof manualEmployeeSchema>) {
    return this.employees.createManual(u, body);
  }

  @Put(':id/profile')
  @RequirePermission('profiles.write')
  saveProfile(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(profileInputSchema) body: ProfileInput) {
    return this.employees.saveProfile(u, id, body);
  }
}

@Module({ controllers: [EmployeesController], providers: [EmployeesService], exports: [EmployeesService] })
export class EmployeesModule {}
