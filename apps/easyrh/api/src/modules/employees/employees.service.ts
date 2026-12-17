import { Injectable } from '@nestjs/common';
import {
  ContractInput,
  CreateEmployeeInput,
  employeeListQuery,
  identitySchema,
  qualificationSchema,
  updateEmployeeSchema,
} from '@easy/rh-shared';
import { z } from 'zod';
import { env } from '../../config/env';
import { AuditService } from '../../common/audit';
import { AuthUser, can } from '../../common/context';
import { toDate, toDay } from '../../common/dates';
import { AppError } from '../../common/errors';
import { Prisma, PrismaService, Tx } from '../../prisma';
import { randomToken } from '../auth/tokens';
import { currentContract, emitEmployeeUpserted } from './employee-event';

type ListQuery = z.infer<typeof employeeListQuery>;
type UpdateInput = z.infer<typeof updateEmployeeSchema>;
type IdentityInput = z.infer<typeof identitySchema>;
type QualificationInput = z.infer<typeof qualificationSchema>;

const contractData = (c: ContractInput) => ({
  type: c.type,
  payRegime: c.payRegime,
  position: c.position,
  startOn: toDate(c.startOn),
  endOn: c.endOn ? toDate(c.endOn) : null,
  weeklyHours: c.weeklyHours ?? null,
  note: c.note,
});

@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Périmètre : un chef d'équipe ne voit que les personnes de ses équipes. */
  private scope(u: AuthUser): Prisma.EmployeeWhereInput {
    return u.teamScoped ? { teamId: { in: u.teamIds } } : {};
  }

  private async load(u: AuthUser, id: string) {
    const e = await this.prisma.employee.findFirst({ where: { id, ...this.scope(u) }, select: { id: true, status: true, hiredOn: true, version: true } });
    if (!e) throw AppError.notFound();
    return e;
  }

  async list(u: AuthUser, q: ListQuery) {
    const where: Prisma.EmployeeWhereInput = { ...this.scope(u) };
    if (q.status) where.status = q.status;
    if (q.teamId) where.teamId = q.teamId;
    if (q.siteId) where.sites = { some: { siteId: q.siteId } };
    if (q.search) {
      where.OR = [
        { matricule: { contains: q.search, mode: 'insensitive' } },
        { lastName: { contains: q.search, mode: 'insensitive' } },
        { firstName: { contains: q.search, mode: 'insensitive' } },
      ];
    }
    const [total, rows] = await Promise.all([
      this.prisma.employee.count({ where }),
      this.prisma.employee.findMany({
        where,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          team: { select: { id: true, code: true, name: true } },
          sites: { select: { site: { select: { id: true, code: true } } } },
          contracts: { select: { type: true, payRegime: true, position: true, startOn: true, endOn: true } },
          qualifications: { select: { validUntil: true } },
        },
      }),
    ]);
    const showContract = can(u, 'contracts.read');
    return {
      total,
      page: q.page,
      pageSize: q.pageSize,
      items: rows.map((e) => {
        const c = currentContract(e.contracts);
        const nextExpiry = e.qualifications
          .map((x) => x.validUntil)
          .filter((d): d is Date => !!d)
          .sort((a, b) => a.getTime() - b.getTime())[0];
        return {
          id: e.id,
          matricule: e.matricule,
          firstName: e.firstName,
          lastName: e.lastName,
          status: e.status,
          hiredOn: toDay(e.hiredOn),
          leftOn: toDay(e.leftOn),
          team: e.team,
          sites: e.sites.map((s) => s.site),
          contract: showContract && c ? { type: c.type, position: c.position, endOn: toDay(c.endOn) } : null,
          nextQualificationExpiry: toDay(nextExpiry),
        };
      }),
    };
  }

  async get(u: AuthUser, id: string) {
    const e = await this.prisma.employee.findFirst({
      where: { id, ...this.scope(u) },
      include: {
        team: { select: { id: true, code: true, name: true } },
        sites: { select: { site: { select: { id: true, code: true, name: true } } } },
        contracts: { orderBy: { startOn: 'desc' } },
        qualifications: { orderBy: [{ validUntil: 'asc' }, { code: 'asc' }] },
        identity: { select: { updatedAt: true } },
      },
    });
    if (!e) throw AppError.notFound();
    const current = currentContract(e.contracts);
    return {
      id: e.id,
      matricule: e.matricule,
      firstName: e.firstName,
      lastName: e.lastName,
      status: e.status,
      statusReason: e.statusReason,
      hiredOn: toDay(e.hiredOn),
      leftOn: toDay(e.leftOn),
      version: e.version,
      team: e.team,
      sites: e.sites.map((s) => s.site),
      badgeIssuedAt: e.badgeIssuedAt,
      hasIdentity: !!e.identity,
      contracts: can(u, 'contracts.read')
        ? e.contracts.map((c) => ({
            id: c.id,
            type: c.type,
            payRegime: c.payRegime,
            position: c.position,
            startOn: toDay(c.startOn),
            endOn: toDay(c.endOn),
            weeklyHours: c.weeklyHours?.toString() ?? null,
            note: c.note,
            current: c.id === current?.id,
          }))
        : null,
      qualifications: can(u, 'qualifications.read')
        ? e.qualifications.map((q) => ({ id: q.id, code: q.code, label: q.label, issuedOn: toDay(q.issuedOn), validUntil: toDay(q.validUntil), note: q.note }))
        : null,
    };
  }

  private async nextMatricule(tx: Tx) {
    const [{ n }] = await tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT nextval('employee_matricule_seq') AS n`);
    return `${env().MATRICULE_PREFIX}-${String(n).padStart(5, '0')}`;
  }

  private async checkRefs(tx: Tx, teamId: string | null | undefined, siteIds: string[] | undefined) {
    if (teamId) {
      const team = await tx.team.findUnique({ where: { id: teamId }, select: { isActive: true } });
      if (!team?.isActive) throw AppError.unprocessable('TEAM_NOT_FOUND');
    }
    if (siteIds) {
      const n = await tx.site.count({ where: { id: { in: siteIds }, isActive: true } });
      if (n !== new Set(siteIds).size) throw AppError.unprocessable('SITE_NOT_FOUND');
    }
  }

  async create(u: AuthUser, input: CreateEmployeeInput) {
    if (input.contract.startOn < input.hiredOn) throw AppError.unprocessable('CONTRACT_BEFORE_HIRE');
    const id = await this.prisma.tx(async (tx) => {
      await this.checkRefs(tx, input.teamId, input.siteIds);
      const matricule = input.matricule ?? (await this.nextMatricule(tx));
      const e = await tx.employee.create({
        data: {
          matricule,
          firstName: input.firstName,
          lastName: input.lastName,
          teamId: input.teamId ?? null,
          hiredOn: toDate(input.hiredOn),
          badgeToken: randomToken(24),
          sites: { create: [...new Set(input.siteIds)].map((siteId) => ({ siteId })) },
          contracts: { create: { ...contractData(input.contract), createdById: u.userId } },
        },
      });
      await this.audit.log(u, { action: 'employee.created', entityType: 'Employee', entityId: e.id, data: { matricule } }, tx);
      await emitEmployeeUpserted(tx, e.id, u.userId);
      return e.id;
    });
    return this.get(u, id);
  }

  async update(u: AuthUser, id: string, input: UpdateInput) {
    await this.load(u, id);
    const { version, siteIds, hiredOn, ...rest } = input;
    await this.prisma.tx(async (tx) => {
      await this.checkRefs(tx, rest.teamId, siteIds);
      // Verrou optimiste : si quelqu'un a modifié le dossier entre-temps, on refuse plutôt que d'écraser.
      const res = await tx.employee.updateMany({
        where: { id, version },
        data: { ...rest, ...(hiredOn ? { hiredOn: toDate(hiredOn) } : {}), version: { increment: 1 } },
      });
      if (res.count !== 1) throw AppError.conflict('STALE_VERSION');
      if (siteIds) {
        await tx.employeeSite.deleteMany({ where: { employeeId: id } });
        await tx.employeeSite.createMany({ data: [...new Set(siteIds)].map((siteId) => ({ employeeId: id, siteId })) });
      }
      await this.audit.log(u, { action: 'employee.updated', entityType: 'Employee', entityId: id, data: { fields: Object.keys(input).filter((k) => k !== 'version') } }, tx);
      await emitEmployeeUpserted(tx, id, u.userId);
    });
    return this.get(u, id);
  }

  async setStatus(u: AuthUser, id: string, action: 'suspend' | 'reactivate' | 'leave', reason: string, leftOn?: string) {
    const e = await this.load(u, id);
    const allowed = { suspend: ['ACTIVE'], reactivate: ['SUSPENDED'], leave: ['ACTIVE', 'SUSPENDED'] }[action];
    if (!allowed.includes(e.status)) throw AppError.invalidState({ status: e.status, action });
    if (leftOn && leftOn < toDay(e.hiredOn)!) throw AppError.unprocessable('LEFT_BEFORE_HIRE');
    await this.prisma.tx(async (tx) => {
      const status = action === 'suspend' ? 'SUSPENDED' : action === 'reactivate' ? 'ACTIVE' : 'LEFT';
      const res = await tx.employee.updateMany({
        where: { id, status: e.status },
        data: { status, statusReason: reason, leftOn: leftOn ? toDate(leftOn) : null, version: { increment: 1 } },
      });
      if (res.count !== 1) throw AppError.conflict('STALE_VERSION');
      if (leftOn) {
        // Sortie : les contrats encore ouverts après la date de sortie s'arrêtent à cette date.
        await tx.contract.updateMany({
          where: { employeeId: id, startOn: { lte: toDate(leftOn) }, OR: [{ endOn: null }, { endOn: { gt: toDate(leftOn) } }] },
          data: { endOn: toDate(leftOn) },
        });
        await tx.contract.deleteMany({ where: { employeeId: id, startOn: { gt: toDate(leftOn) } } });
      }
      await this.audit.log(u, { action: `employee.${action}`, entityType: 'Employee', entityId: id, data: { reason, leftOn } }, tx);
      await emitEmployeeUpserted(tx, id, u.userId);
    });
    return this.get(u, id);
  }

  async addContract(u: AuthUser, id: string, input: ContractInput) {
    const e = await this.load(u, id);
    if (e.status === 'LEFT') throw AppError.invalidState({ status: e.status });
    if (input.startOn < toDay(e.hiredOn)!) throw AppError.unprocessable('CONTRACT_BEFORE_HIRE');
    await this.prisma.tx(async (tx) => {
      const c = await tx.contract.create({ data: { employeeId: id, ...contractData(input), createdById: u.userId } });
      await this.audit.log(u, { action: 'contract.created', entityType: 'Contract', entityId: c.id, data: { employeeId: id, type: input.type } }, tx);
      await emitEmployeeUpserted(tx, id, u.userId);
    });
    return this.get(u, id);
  }

  async upsertQualification(u: AuthUser, id: string, input: QualificationInput, qualificationId?: string) {
    await this.load(u, id);
    const data = {
      code: input.code,
      label: input.label,
      issuedOn: input.issuedOn ? toDate(input.issuedOn) : null,
      validUntil: input.validUntil ? toDate(input.validUntil) : null,
      note: input.note,
    };
    await this.prisma.tx(async (tx) => {
      let qid = qualificationId;
      if (qid) {
        const res = await tx.qualification.updateMany({ where: { id: qid, employeeId: id }, data });
        if (res.count !== 1) throw AppError.notFound();
      } else {
        qid = (await tx.qualification.create({ data: { employeeId: id, ...data } })).id;
      }
      await this.audit.log(u, { action: qualificationId ? 'qualification.updated' : 'qualification.created', entityType: 'Qualification', entityId: qid, data: { employeeId: id, code: input.code } }, tx);
      await emitEmployeeUpserted(tx, id, u.userId);
    });
    return this.get(u, id);
  }

  async deleteQualification(u: AuthUser, id: string, qualificationId: string) {
    await this.load(u, id);
    await this.prisma.tx(async (tx) => {
      const res = await tx.qualification.deleteMany({ where: { id: qualificationId, employeeId: id } });
      if (res.count !== 1) throw AppError.notFound();
      await this.audit.log(u, { action: 'qualification.deleted', entityType: 'Qualification', entityId: qualificationId, data: { employeeId: id } }, tx);
      await emitEmployeeUpserted(tx, id, u.userId);
    });
    return this.get(u, id);
  }

  /** Données sensibles : chaque lecture est inscrite au journal (qui, quand). */
  async getIdentity(u: AuthUser, id: string) {
    await this.load(u, id);
    const i = await this.prisma.identity.findUnique({ where: { employeeId: id } });
    await this.audit.log(u, { action: 'identity.read', entityType: 'Employee', entityId: id });
    return {
      cin: i?.cin ?? null,
      cnssNumber: i?.cnssNumber ?? null,
      birthDate: toDay(i?.birthDate),
      phone: i?.phone ?? null,
      address: i?.address ?? null,
      emergencyContact: i?.emergencyContact ?? null,
      updatedAt: i?.updatedAt ?? null,
    };
  }

  async putIdentity(u: AuthUser, id: string, input: IdentityInput) {
    await this.load(u, id);
    const data = { ...input, birthDate: input.birthDate === undefined ? undefined : input.birthDate ? toDate(input.birthDate) : null };
    await this.prisma.tx(async (tx) => {
      await tx.identity.upsert({ where: { employeeId: id }, create: { employeeId: id, ...data }, update: data });
      // Le journal garde les noms des champs, jamais les valeurs.
      await this.audit.log(u, { action: 'identity.updated', entityType: 'Employee', entityId: id, data: { fields: Object.keys(input) } }, tx);
    });
    return this.getIdentity(u, id);
  }

  /** Contenu du badge à imprimer : le QR ne contient qu'un jeton opaque, sans donnée personnelle. */
  async badge(u: AuthUser, id: string) {
    await this.load(u, id);
    const e = await this.prisma.employee.findUniqueOrThrow({
      where: { id },
      select: { matricule: true, firstName: true, lastName: true, badgeToken: true, badgeIssuedAt: true, team: { select: { name: true } } },
    });
    await this.audit.log(u, { action: 'badge.viewed', entityType: 'Employee', entityId: id });
    return { ...e, qr: `EZRH1:${e.badgeToken}`, team: e.team?.name ?? null };
  }

  /** Badge perdu ou volé : nouveau jeton, l'ancien ne sera plus reconnu par EasyAgri terrain. */
  async regenerateBadge(u: AuthUser, id: string) {
    await this.load(u, id);
    await this.prisma.tx(async (tx) => {
      await tx.employee.update({ where: { id }, data: { badgeToken: randomToken(24), badgeIssuedAt: new Date(), version: { increment: 1 } } });
      await this.audit.log(u, { action: 'badge.regenerated', entityType: 'Employee', entityId: id }, tx);
      await emitEmployeeUpserted(tx, id, u.userId);
    });
    return this.badge(u, id);
  }
}
