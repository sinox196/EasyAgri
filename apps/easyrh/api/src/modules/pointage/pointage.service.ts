import { Injectable, Logger } from '@nestjs/common';
import {
  attendanceSettingsSchema,
  computeAttendance,
  defaultClockPin,
  localToUtc,
  normalizePin,
  parseAttlogLine,
  parsePunchFile,
  utcToLocal,
  type AttendanceMonth,
  type AttendanceSettings,
} from '@easy/rh-shared';
import { AuditService } from '../../common/audit';
import { AuthUser } from '../../common/context';
import { toDate, toDay, todayTunis } from '../../common/dates';
import { AppError } from '../../common/errors';
import { monthEnd, monthStart } from '../../common/money';
import { Prisma, PrismaService, Tx } from '../../prisma';

/** Une pointeuse est « en ligne » si elle s'est présentée depuis moins de 5 minutes (elle appelle toutes les 10 s). */
const ONLINE_MS = 5 * 60_000;
/** Pointeuses inconnues gardées en attente au plus (protection contre un appareil qui change de numéro). */
const MAX_PENDING = 20;
const SN_RE = /^[A-Za-z0-9-]{4,40}$/;

type Db = PrismaService | Tx;

export interface PunchRow {
  pin: string;
  local: string;
  status: number | null;
  verify: number | null;
}

@Injectable()
export class PointageService {
  private readonly log = new Logger('Pointeuse');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ───────────── Réglages ─────────────

  async settings(db: Db = this.prisma): Promise<AttendanceSettings> {
    const row = await db.attendanceSettings.findUnique({ where: { id: 1 } });
    return attendanceSettingsSchema.parse(row?.params ?? {});
  }

  async saveSettings(u: AuthUser, input: AttendanceSettings) {
    const params = attendanceSettingsSchema.parse(input);
    await this.prisma.attendanceSettings.upsert({
      where: { id: 1 },
      create: { id: 1, params: params as unknown as Prisma.InputJsonValue },
      update: { params: params as unknown as Prisma.InputJsonValue },
    });
    await this.audit.log(u, { action: 'pointage.settings_updated', entityType: 'AttendanceSettings', entityId: '1', data: params });
    return params;
  }

  // ───────────── Pointeuses ─────────────

  /** Appel de la pointeuse : la note (dernier contact, adresse), et la crée « en attente » si elle est inconnue. */
  async touchClock(sn: string, ip: string | undefined, firmware?: string) {
    if (!SN_RE.test(sn)) return null;
    const cur = await this.prisma.timeClock.findUnique({ where: { serialNumber: sn } });
    if (cur) {
      return this.prisma.timeClock.update({
        where: { id: cur.id },
        data: { lastSeenAt: new Date(), lastIp: ip ?? null, ...(firmware ? { firmware: firmware.slice(0, 60) } : {}) },
      });
    }
    if ((await this.prisma.timeClock.count({ where: { isActive: false } })) >= MAX_PENDING) return null;
    this.log.warn(`Pointeuse inconnue ${sn} (${ip ?? '?'}) : en attente d'autorisation dans EasyRH & Paie → Pointeuses.`);
    return this.prisma.timeClock.create({
      data: { serialNumber: sn, label: `Pointeuse ${sn}`, lastSeenAt: new Date(), lastIp: ip ?? null, firmware: firmware?.slice(0, 60) ?? null },
    });
  }

  async clocks() {
    const rows = await this.prisma.timeClock.findMany({ orderBy: [{ isActive: 'desc' }, { label: 'asc' }] });
    const today = todayTunis();
    const counts = await this.prisma.clockPunch.groupBy({ by: ['clockId'], where: { workDate: toDate(today) }, _count: { _all: true } });
    const last = await this.prisma.clockPunch.groupBy({ by: ['clockId'], _max: { punchedAt: true } });
    return rows.map((c) => ({
      id: c.id,
      serialNumber: c.serialNumber,
      label: c.label,
      siteCode: c.siteCode,
      isActive: c.isActive,
      online: !!c.lastSeenAt && Date.now() - c.lastSeenAt.getTime() < ONLINE_MS,
      lastSeenAt: c.lastSeenAt,
      lastIp: c.lastIp,
      firmware: c.firmware,
      punchesToday: counts.find((x) => x.clockId === c.id)?._count._all ?? 0,
      lastPunchAt: last.find((x) => x.clockId === c.id)?._max.punchedAt ?? null,
    }));
  }

  async updateClock(u: AuthUser, id: string, input: { label: string; siteCode: string | null; isActive: boolean }) {
    const cur = await this.prisma.timeClock.findUnique({ where: { id } });
    if (!cur) throw AppError.notFound();
    const row = await this.prisma.timeClock.update({ where: { id }, data: { label: input.label, siteCode: input.siteCode, isActive: input.isActive } });
    await this.audit.log(u, {
      action: input.isActive && !cur.isActive ? 'pointage.clock_authorized' : 'pointage.clock_updated',
      entityType: 'TimeClock',
      entityId: id,
      data: { serialNumber: cur.serialNumber, label: input.label, isActive: input.isActive },
    });
    return row;
  }

  /** Pointeuse enregistrée à l'avance par l'administrateur (avant de la brancher). */
  async createClock(u: AuthUser, input: { serialNumber: string; label: string; siteCode: string | null }) {
    if (!SN_RE.test(input.serialNumber)) throw AppError.unprocessable('INVALID_SERIAL');
    const exists = await this.prisma.timeClock.findUnique({ where: { serialNumber: input.serialNumber } });
    if (exists) throw AppError.conflict('CLOCK_EXISTS');
    const row = await this.prisma.timeClock.create({ data: { ...input, isActive: true } });
    await this.audit.log(u, { action: 'pointage.clock_authorized', entityType: 'TimeClock', entityId: row.id, data: { serialNumber: row.serialNumber } });
    return row;
  }

  async clockBySerial(sn: string) {
    return this.prisma.timeClock.findUnique({ where: { serialNumber: sn } });
  }

  async saveStamp(clockId: string, stamp: string | undefined) {
    if (stamp && /^\d{1,20}$/.test(stamp)) await this.prisma.timeClock.update({ where: { id: clockId }, data: { attStamp: stamp } });
  }

  // ───────────── Numéros de pointeuse → salariés ─────────────

  /**
   * Numéro de pointeuse → salarié : le numéro saisi sur la fiche, sinon le matricule sans zéros
   * (« ZF-00012 » → 12). Un numéro par défaut partagé par deux salariés n'est pas utilisé.
   */
  async pinMap(db: Db = this.prisma): Promise<Map<string, string>> {
    const rows = await db.employee.findMany({ select: { id: true, matricule: true, clockPin: true } });
    const explicit = new Map<string, string>();
    const defaults = new Map<string, string | null>();
    for (const e of rows) {
      if (e.clockPin) explicit.set(normalizePin(e.clockPin), e.id);
      else {
        const d = defaultClockPin(e.matricule);
        if (d) defaults.set(d, defaults.has(d) ? null : e.id);
      }
    }
    const map = new Map<string, string>();
    for (const [pin, id] of defaults) if (id && !explicit.has(pin)) map.set(pin, id);
    for (const [pin, id] of explicit) map.set(pin, id);
    return map;
  }

  /** Recalcule le lien des pointages vers les salariés (après un changement de numéro). */
  async relink(db: Db = this.prisma) {
    const map = await this.pinMap(db);
    const pins = await db.clockPunch.groupBy({ by: ['pin', 'employeeId'] });
    let changed = 0;
    for (const p of pins) {
      const target = map.get(p.pin) ?? null;
      if (target !== p.employeeId) {
        const r = await db.clockPunch.updateMany({ where: { pin: p.pin, employeeId: p.employeeId }, data: { employeeId: target } });
        changed += r.count;
      }
    }
    return changed;
  }

  async setEmployeePin(u: AuthUser, employeeId: string, pin: string | null) {
    const e = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true, matricule: true, clockPin: true } });
    if (!e) throw AppError.notFound();
    const value = pin ? normalizePin(pin) : null;
    if (value !== null && !/^[A-Za-z0-9]{1,20}$/.test(value)) throw AppError.unprocessable('INVALID_PIN');
    if (value) {
      const other = await this.prisma.employee.findFirst({ where: { clockPin: value, NOT: { id: employeeId } }, select: { matricule: true } });
      if (other) throw AppError.conflict('PIN_TAKEN', { matricule: other.matricule });
    }
    const changed = await this.prisma.tx(async (tx) => {
      await tx.employee.update({ where: { id: employeeId }, data: { clockPin: value } });
      return this.relink(tx);
    });
    await this.audit.log(u, { action: 'pointage.pin_updated', entityType: 'Employee', entityId: employeeId, data: { from: e.clockPin, to: value, punchesRelinked: changed } });
    return { clockPin: value, effectivePin: value ?? defaultClockPin(e.matricule), punchesRelinked: changed };
  }

  // ───────────── Réception des pointages ─────────────

  /** Enregistre des pointages (doublons ignorés). Heure locale de la pointeuse → UTC selon les réglages. */
  async ingest(rows: PunchRow[], clockId: string | null, source: 'ADMS' | 'FICHIER') {
    if (!rows.length) return { received: 0, stored: 0, unknownPins: [] as string[] };
    const settings = await this.settings();
    const map = await this.pinMap();
    const data: Prisma.ClockPunchCreateManyInput[] = [];
    const unknown = new Set<string>();
    for (const r of rows) {
      const at = localToUtc(r.local, settings.utcOffset);
      if (Number.isNaN(at.getTime())) continue;
      const employeeId = map.get(r.pin) ?? null;
      if (!employeeId) unknown.add(r.pin);
      data.push({ clockId, pin: r.pin, punchedAt: at, workDate: toDate(r.local.slice(0, 10)), status: r.status, verify: r.verify, source, employeeId });
    }
    const res = await this.prisma.clockPunch.createMany({ data, skipDuplicates: true });
    return { received: rows.length, stored: res.count, unknownPins: [...unknown].sort() };
  }

  /** Corps ATTLOG envoyé par la pointeuse (une ligne par passage). */
  async ingestAttlog(clockId: string, body: string) {
    const rows = body
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map(parseAttlogLine)
      .filter((r): r is NonNullable<typeof r> => !!r);
    return this.ingest(rows, clockId, 'ADMS');
  }

  /** Fichier de la clé USB ou export CSV : vérification seule, ou enregistrement. */
  async importFile(u: AuthUser, text: string, fileName: string, commit: boolean) {
    const { rows, errors } = parsePunchFile(text);
    const map = await this.pinMap();
    const dates = rows.map((r) => r.local.slice(0, 10)).sort();
    const unknownPins = [...new Set(rows.map((r) => r.pin).filter((p) => !map.has(p)))].sort();
    const report = {
      fileName,
      lines: rows.length,
      errors: errors.slice(0, 50),
      errorCount: errors.length,
      from: dates[0] ?? null,
      to: dates[dates.length - 1] ?? null,
      employees: new Set(rows.map((r) => map.get(r.pin)).filter(Boolean)).size,
      unknownPins,
      stored: 0,
      duplicates: 0,
      committed: false,
    };
    if (!commit) return report;
    if (!rows.length) throw AppError.unprocessable('FILE_EMPTY', { errors: report.errors });
    const r = await this.ingest(rows, null, 'FICHIER');
    await this.audit.log(u, { action: 'pointage.file_imported', entityType: 'ClockPunch', data: { fileName, lines: rows.length, stored: r.stored, from: report.from, to: report.to } });
    return { ...report, stored: r.stored, duplicates: rows.length - r.stored, committed: true };
  }

  // ───────────── Calcul du mois ─────────────

  /** Jusqu'où compter les absences : aujourd'hui pour le mois en cours, la fin du mois pour un mois passé. */
  private asOf(month: string) {
    const today = todayTunis();
    const end = toDay(monthEnd(month))!;
    return today < end ? today : end;
  }

  /**
   * Salariés suivis par la pointeuse : au moins un pointage relié, à n'importe quelle date.
   * Les autres (pas encore enrôlés) gardent la saisie ou le pointage EasyAgri.
   */
  async coveredEmployees(db: Db = this.prisma, ids?: string[]): Promise<Set<string>> {
    const rows = await db.clockPunch.groupBy({ by: ['employeeId'], where: { employeeId: ids ? { in: ids } : { not: null } } });
    return new Set(rows.map((r) => r.employeeId).filter((x): x is string => !!x));
  }

  /** Calcul du mois pour les salariés donnés (tous les salariés suivis si absent). */
  async monthFigures(month: string, db: Db = this.prisma, ids?: string[]): Promise<Map<string, AttendanceMonth & { punchCount: number }>> {
    const settings = await this.settings(db);
    const covered = await this.coveredEmployees(db, ids);
    if (!covered.size) return new Map();
    const emps = await db.employee.findMany({ where: { id: { in: [...covered] } }, select: { id: true, hiredOn: true, leftOn: true } });
    const firsts = await db.clockPunch.groupBy({ by: ['employeeId'], where: { employeeId: { in: [...covered] } }, _min: { punchedAt: true } });
    const firstDay = new Map(firsts.map((f) => [f.employeeId!, f._min.punchedAt ? utcToLocal(f._min.punchedAt, settings.utcOffset).slice(0, 10) : null]));
    // Marge d'un jour : une heure locale du 1er à 00 h 30 est enregistrée la veille en UTC.
    const from = new Date(monthStart(month).getTime() - 86_400_000);
    const to = new Date(monthEnd(month).getTime() + 2 * 86_400_000);
    const punches = await db.clockPunch.findMany({
      where: { employeeId: { in: [...covered] }, punchedAt: { gte: from, lt: to } },
      select: { employeeId: true, punchedAt: true },
      orderBy: { punchedAt: 'asc' },
    });
    const by = new Map<string, string[]>();
    for (const p of punches) {
      const local = utcToLocal(p.punchedAt, settings.utcOffset);
      if (!local.startsWith(month)) continue;
      (by.get(p.employeeId!) ?? by.set(p.employeeId!, []).get(p.employeeId!)!).push(local);
    }
    const asOf = this.asOf(month);
    const out = new Map<string, AttendanceMonth & { punchCount: number }>();
    for (const e of emps) {
      const list = by.get(e.id) ?? [];
      out.set(e.id, {
        ...computeAttendance({ month, punches: list, settings, asOf, employedFrom: toDay(e.hiredOn), employedTo: toDay(e.leftOn), trackedFrom: firstDay.get(e.id) ?? null }),
        punchCount: list.length,
      });
    }
    return out;
  }

  /** Écran « Pointage du mois ». */
  async month(month: string) {
    const figures = await this.monthFigures(month);
    const employees = await this.prisma.employee.findMany({
      where: { hiredOn: { lte: monthEnd(month) }, OR: [{ leftOn: null }, { leftOn: { gte: monthStart(month) } }] },
      select: { id: true, matricule: true, firstName: true, lastName: true, clockPin: true, status: true, team: { select: { code: true } } },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    const map = await this.pinMap();
    const pinOf = new Map([...map].map(([pin, id]) => [id, pin]));
    const unknown = await this.prisma.clockPunch.groupBy({
      by: ['pin'],
      where: { employeeId: null, workDate: { gte: monthStart(month), lte: monthEnd(month) } },
      _count: { _all: true },
      _max: { punchedAt: true },
      orderBy: { pin: 'asc' },
    });
    const clocks = await this.clocks();
    return {
      month,
      asOf: this.asOf(month),
      settings: await this.settings(),
      clocks: clocks.map((c) => ({ id: c.id, label: c.label, isActive: c.isActive, online: c.online, lastSeenAt: c.lastSeenAt, punchesToday: c.punchesToday })),
      rows: employees.map((e) => {
        const f = figures.get(e.id);
        return {
          employeeId: e.id,
          matricule: e.matricule,
          displayName: `${e.lastName} ${e.firstName}`,
          teamCode: e.team?.code ?? null,
          clockPin: e.clockPin,
          effectivePin: pinOf.get(e.id) ?? null,
          covered: !!f,
          daysWorked: f?.daysWorked ?? null,
          absenceDays: f?.absenceDays ?? null,
          hoursWorked: f?.hoursWorked ?? null,
          overtimeNormal: f?.overtimeNormal ?? null,
          overtimeSpecial: f?.overtimeSpecial ?? null,
          incompleteDays: f?.incompleteDays ?? 0,
          punchCount: f?.punchCount ?? 0,
        };
      }),
      unknownPins: unknown.map((x) => ({ pin: x.pin, count: x._count._all, lastAt: x._max.punchedAt })),
    };
  }

  /** Détail jour par jour d'un salarié. */
  async employeeMonth(employeeId: string, month: string) {
    const e = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, matricule: true, firstName: true, lastName: true, clockPin: true, hiredOn: true, leftOn: true },
    });
    if (!e) throw AppError.notFound();
    const settings = await this.settings();
    const covered = (await this.coveredEmployees(this.prisma, [employeeId])).has(employeeId);
    let figures: AttendanceMonth | null = null;
    if (covered) figures = (await this.monthFigures(month, this.prisma, [employeeId])).get(employeeId) ?? null;
    else figures = computeAttendance({ month, punches: [], settings, asOf: this.asOf(month), employedFrom: toDay(e.hiredOn), employedTo: toDay(e.leftOn) });
    return {
      employeeId: e.id,
      matricule: e.matricule,
      displayName: `${e.lastName} ${e.firstName}`,
      clockPin: e.clockPin,
      effectivePin: [...(await this.pinMap())].find(([, id]) => id === e.id)?.[0] ?? null,
      covered,
      month,
      settings,
      figures,
    };
  }
}
