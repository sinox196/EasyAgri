import { Controller, Delete, Get, Injectable, Module, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { type PayloadOf, type rhEmployeeUpserted } from '@easy/contracts';
import {
  defaultCnssRegime,
  gradeInputSchema,
  payEmployeeListQuery,
  paySettingsSchema,
  profileInputSchema,
  type GradeInput,
  type PayProfile,
  type PaySettings,
  type ProfileInput,
} from '@easy/rh-shared';
import { z } from 'zod';
import { AuditService } from '../../common/audit';
import { AuthUser, can, CurrentUser, RequirePermission } from '../../common/context';
import { toDate, toDay } from '../../common/dates';
import { AppError } from '../../common/errors';
import { dec, decOr0 } from '../../common/money';
import { ZBody, ZQuery } from '../../common/zod';
import { Prisma, PrismaService, Tx } from '../../prisma';

type RhEmployee = PayloadOf<typeof rhEmployeeUpserted>;

const withProfile = { profile: true } satisfies Prisma.PayEmployeeInclude;
type EmployeeRow = Prisma.PayEmployeeGetPayload<{ include: typeof withProfile }>;
type ProfileRow = NonNullable<EmployeeRow['profile']>;
type GradeRow = { category: string; echelon: number; baseSalary: Prisma.Decimal; technicityPerDay: Prisma.Decimal };

export function profileView(p: ProfileRow | null) {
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
    category: p.category,
    echelon: p.echelon,
    technicityPerDay: dec(p.technicityPerDay),
    maritalStatus: p.maritalStatus,
    department: p.department,
    service: p.service,
    fonction: p.fonction,
    paymentMode: p.paymentMode,
    cnssNumber: p.cnssNumber,
    rib: p.rib,
    bank: p.bank,
    version: p.version,
    updatedAt: p.updatedAt,
  };
}

/**
 * Fiche → paramètres du moteur. Salaire de base « GRILLE » : si la fiche n'a pas de montant saisi,
 * on prend celui de la catégorie / échelon ; idem pour la prime de technicité par jour.
 */
export function engineProfile(p: ProfileRow, grades: GradeRow[]): PayProfile & { gradeUsed: boolean } {
  const grade = p.category && p.echelon !== null ? grades.find((g) => g.category === p.category && g.echelon === p.echelon) : undefined;
  let baseSalary = dec(p.baseSalary);
  let gradeUsed = false;
  if (p.payMode === 'MENSUEL' && !baseSalary) {
    if (!grade) throw new Error(`grille ${p.category ?? '?'} / échelon ${p.echelon ?? '?'} introuvable`);
    baseSalary = dec(grade.baseSalary);
    gradeUsed = true;
  }
  const technicity = dec(p.technicityPerDay) ?? (grade && !grade.technicityPerDay.isZero() ? dec(grade.technicityPerDay) : null);
  return {
    payMode: p.payMode,
    baseSalary,
    dailyRate: dec(p.dailyRate),
    hourlyRate: dec(p.hourlyRate),
    weeklyHours: p.weeklyHours as 48 | 40,
    cnssRegime: p.cnssRegime,
    headOfFamily: p.headOfFamily,
    children: p.children,
    technicityPerDay: technicity,
    gradeUsed,
  };
}

/** Salaire de base mensuel d'une fiche (saisi ou grille) ; null si la fiche n'en a pas. */
export function monthlyBaseOf(p: ProfileRow | null, grades: GradeRow[]): string | null {
  if (!p || p.payMode !== 'MENSUEL') return null;
  try {
    return engineProfile(p, grades).baseSalary;
  } catch {
    return null;
  }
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
    rhSyncedAt: e.rhSyncedAt,
    hasProfile: !!e.profile,
    suggestedRegime: defaultCnssRegime(e.payRegime),
    profile: showProfile ? profileView(e.profile) : undefined,
  };
}

@Injectable()
export class PayEmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(u: AuthUser, q: z.infer<typeof payEmployeeListQuery>) {
    const where: Prisma.PayEmployeeWhereInput = {};
    if (q.status !== 'ALL') where.status = q.status;
    if (q.profile === 'MISSING') where.profile = { is: null };
    if (q.q) where.OR = [{ displayName: { contains: q.q, mode: 'insensitive' } }, { matricule: { contains: q.q, mode: 'insensitive' } }];
    const [rows, grades] = await Promise.all([
      this.prisma.payEmployee.findMany({ where, include: withProfile, orderBy: { displayName: 'asc' } }),
      this.prisma.payGrade.findMany(),
    ]);
    const show = can(u, 'profiles.read');
    return rows.map((r) => {
      const v = view(r, false);
      const p = r.profile;
      return {
        ...v,
        // Résumé seulement : mode et régime, et le salaire pour qui peut lire les fiches.
        payMode: p?.payMode ?? null,
        cnssRegime: p?.cnssRegime ?? null,
        grade: p?.category ? `${p.category}/${p.echelon ?? '?'}` : null,
        rate: show && p ? (monthlyBaseOf(p, grades) ?? dec(p.dailyRate) ?? dec(p.hourlyRate)) : undefined,
      };
    });
  }

  async get(u: AuthUser, id: string) {
    const e = await this.prisma.payEmployee.findUnique({ where: { id }, include: withProfile });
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
    const grades = await this.prisma.payGrade.findMany();
    return {
      ...view(e, show),
      resolvedBase: show ? monthlyBaseOf(e.profile, grades) : undefined,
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

  async saveProfile(u: AuthUser, id: string, input: ProfileInput) {
    const e = await this.prisma.payEmployee.findUnique({ where: { id }, include: withProfile });
    if (!e) throw AppError.notFound();
    if (e.profile && input.version !== undefined && input.version !== e.profile.version) throw AppError.conflict('STALE_VERSION');
    if (input.payMode === 'MENSUEL' && !input.baseSalary) {
      if (!input.category || input.echelon === null) throw AppError.unprocessable('RATE_REQUIRED', { field: 'baseSalary' });
      const g = await this.prisma.payGrade.findUnique({ where: { category_echelon: { category: input.category, echelon: input.echelon } } });
      if (!g) throw AppError.unprocessable('GRADE_UNKNOWN', { category: input.category, echelon: input.echelon });
    }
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
      category: input.category,
      echelon: input.echelon,
      technicityPerDay: input.technicityPerDay,
      maritalStatus: input.maritalStatus,
      department: input.department,
      service: input.service,
      fonction: input.fonction,
      paymentMode: input.paymentMode,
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
    // Champs seulement, jamais les montants ni le RIB dans le journal.
    await this.audit.log(u, { action: e.profile ? 'profile.updated' : 'profile.created', entityType: 'Employee', entityId: id, data: { fields: changed } });
    return profileView(p);
  }

  // ── Grille de salaire ──

  async grades() {
    const rows = await this.prisma.payGrade.findMany({ orderBy: [{ category: 'asc' }, { echelon: 'asc' }] });
    const used = await this.prisma.payProfile.groupBy({ by: ['category', 'echelon'], _count: { _all: true }, where: { category: { not: null } } });
    return rows.map((g) => ({
      id: g.id,
      category: g.category,
      echelon: g.echelon,
      baseSalary: decOr0(g.baseSalary),
      technicityPerDay: decOr0(g.technicityPerDay),
      label: g.label,
      employees: used.find((x) => x.category === g.category && x.echelon === g.echelon)?._count._all ?? 0,
    }));
  }

  async saveGrade(u: AuthUser, input: GradeInput) {
    const g = await this.prisma.payGrade.upsert({
      where: { category_echelon: { category: input.category, echelon: input.echelon } },
      create: input,
      update: { baseSalary: input.baseSalary, technicityPerDay: input.technicityPerDay, label: input.label },
    });
    await this.audit.log(u, { action: 'grade.saved', entityType: 'PayGrade', entityId: g.id, data: { category: g.category, echelon: g.echelon } });
    return this.grades();
  }

  async deleteGrade(u: AuthUser, id: string) {
    const g = await this.prisma.payGrade.findUnique({ where: { id } });
    if (!g) throw AppError.notFound();
    const used = await this.prisma.payProfile.count({ where: { category: g.category, echelon: g.echelon } });
    if (used) throw AppError.conflict('GRADE_IN_USE');
    await this.prisma.payGrade.delete({ where: { id } });
    await this.audit.log(u, { action: 'grade.deleted', entityType: 'PayGrade', entityId: id });
    return this.grades();
  }

  // ── Paramètres ──

  async settings() {
    const s = await this.prisma.paySettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
    return { rendementLabel: s.rendementLabel, companyAddress: s.companyAddress, companyCnss: s.companyCnss, payDay: s.payDay };
  }

  async saveSettings(u: AuthUser, input: PaySettings) {
    await this.prisma.paySettings.upsert({ where: { id: 1 }, create: { id: 1, ...input }, update: input });
    await this.audit.log(u, { action: 'paie.settings_updated', entityType: 'PaySettings', entityId: '1' });
    return this.settings();
  }
}

/**
 * Vue paie du dossier : appelée dans la transaction de chaque modification RH (même logiciel),
 * avec l'état complet publié vers les autres logiciels dans `rh.employee.upserted`.
 */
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
    rhSyncedAt: new Date(occurredAt),
  };
  await tx.payEmployee.upsert({ where: { id: p.employeeId }, create: { id: p.employeeId, ...data }, update: data });
}

@Controller('paie')
export class PayEmployeesController {
  constructor(private readonly employees: PayEmployeesService) {}

  @Get('employees')
  @RequirePermission('profiles.read')
  list(@CurrentUser() u: AuthUser, @ZQuery(payEmployeeListQuery) q: z.infer<typeof payEmployeeListQuery>) {
    return this.employees.list(u, q);
  }

  @Get('employees/:id')
  @RequirePermission('profiles.read')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.employees.get(u, id);
  }

  @Put('employees/:id/profile')
  @RequirePermission('profiles.write')
  saveProfile(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(profileInputSchema) body: ProfileInput) {
    return this.employees.saveProfile(u, id, body);
  }

  @Get('grades')
  @RequirePermission('periods.read')
  grades() {
    return this.employees.grades();
  }

  @Put('grades')
  @RequirePermission('bareme.write')
  saveGrade(@CurrentUser() u: AuthUser, @ZBody(gradeInputSchema) body: GradeInput) {
    return this.employees.saveGrade(u, body);
  }

  @Delete('grades/:id')
  @RequirePermission('bareme.write')
  deleteGrade(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.employees.deleteGrade(u, id);
  }

  @Get('settings')
  @RequirePermission('periods.read')
  settings() {
    return this.employees.settings();
  }

  @Put('settings')
  @RequirePermission('bareme.write')
  saveSettings(@CurrentUser() u: AuthUser, @ZBody(paySettingsSchema) body: PaySettings) {
    return this.employees.saveSettings(u, body);
  }
}

@Module({ controllers: [PayEmployeesController], providers: [PayEmployeesService], exports: [PayEmployeesService] })
export class PayEmployeesModule {}
