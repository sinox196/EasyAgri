import { Column, ImportRegistry, Issue, issue, Line } from '@easy/import-kit';
import { CONTRACT_LABELS, CONTRACT_TYPES, PAY_REGIMES, QUALIFICATION_PRESETS } from '@easy/rh-shared';
import { env } from '../../config/env';
import { AuthUser } from '../../common/context';
import { toDate } from '../../common/dates';
import { Prisma, PrismaService, Tx } from '../../prisma';
import { randomToken } from '../auth/tokens';
import { emitEmployeeUpserted } from '../employees/employee-event';

type S = string | null;
const CODE_RE = /^[A-Z0-9_-]{1,20}$/;
const codeCol = (key: string, header: string, required = true, extra: Partial<Column> = {}): Column => ({
  key,
  header,
  type: 'code',
  required,
  maxLength: 20,
  help: 'Majuscules, chiffres, - et _ (20 caractères au plus).',
  ...extra,
});

/** Les imports se font d'un bloc : tout ou rien, avec un délai adapté aux gros fichiers. */
function bulk<T>(prisma: PrismaService, fn: (tx: Tx) => Promise<T>) {
  return prisma.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 300_000, maxWait: 10_000 });
}

function badCodes(lines: Line[], key: string, header: string): Issue[] {
  return lines.flatMap((l) => {
    const v = l.data[key];
    const values = Array.isArray(v) ? v : v == null ? [] : [String(v)];
    return values.filter((x) => !CODE_RE.test(x)).map((x) => issue(l.line, header, 'majuscules, chiffres, - et _ uniquement (20 caractères au plus)', x));
  });
}

export function rhImports(prisma: PrismaService): ImportRegistry<AuthUser> {
  const reg = new ImportRegistry<AuthUser>('EasyRH');

  reg.register({
    spec: {
      kind: 'sites',
      title: 'Sites',
      description: 'Lieux de travail (ferme, station…). FERME et STATION existent déjà : à importer seulement s’il y en a d’autres.',
      key: 'code',
      columns: [codeCol('code', 'Code site', true, { example: 'FERME', aliases: ['Site', 'Code'] }), { key: 'name', header: 'Nom', type: 'text', required: true, maxLength: 120, example: 'Ferme de Menzel Bouzelfa' }],
    },
    check: async (lines) => badCodes(lines, 'code', 'Code site'),
    commit: (lines) =>
      bulk(prisma, async (tx) => {
        let created = 0, updated = 0;
        for (const { data } of lines) {
          const exists = await tx.site.findUnique({ where: { code: data.code as string } });
          await tx.site.upsert({ where: { code: data.code as string }, create: { code: data.code as string, name: data.name as string }, update: { name: data.name as string, isActive: true } });
          exists ? updated++ : created++;
        }
        return { created, updated };
      }),
  });

  reg.register({
    spec: {
      kind: 'equipes',
      title: 'Équipes',
      description: 'Équipes de travail, rattachées à un site. Le chef d’équipe (compte utilisateur) se choisit ensuite dans EasyRH.',
      key: 'code',
      after: ['sites'],
      columns: [
        codeCol('code', 'Code équipe', true, { example: 'SERRE-1', aliases: ['Équipe', 'Code'] }),
        { key: 'name', header: 'Nom', type: 'text', required: true, maxLength: 120, example: 'Serre 1' },
        codeCol('site', 'Site', true, { example: 'FERME', help: 'Code d’un site existant (FERME, STATION…).' }),
      ],
    },
    check: async (lines) => {
      const sites = new Set((await prisma.site.findMany({ where: { isActive: true }, select: { code: true } })).map((s) => s.code));
      return [
        ...badCodes(lines, 'code', 'Code équipe'),
        ...lines.filter((l) => !sites.has(l.data.site as string)).map((l) => issue(l.line, 'Site', 'site inconnu dans EasyRH', l.data.site)),
      ];
    },
    commit: (lines) =>
      bulk(prisma, async (tx) => {
        const sites = new Map((await tx.site.findMany()).map((s) => [s.code, s.id]));
        let created = 0, updated = 0;
        for (const { data } of lines) {
          const code = data.code as string;
          const values = { name: data.name as string, siteId: sites.get(data.site as string)!, isActive: true };
          const exists = await tx.team.findUnique({ where: { code } });
          await tx.team.upsert({ where: { code }, create: { code, ...values }, update: values });
          exists ? updated++ : created++;
        }
        return { created, updated };
      }),
  });

  const employeeColumns: Column[] = [
    { key: 'matricule', header: 'Matricule', type: 'code', required: true, maxLength: 30, example: 'ZF-00012', help: 'Le matricule de l’ancien logiciel : il relie le salarié à sa paie. Ne pas le changer.', aliases: ['Mat', 'N° matricule', 'Code salarié'] },
    { key: 'lastName', header: 'Nom', type: 'text', required: true, maxLength: 80, example: 'Ben Salah' },
    { key: 'firstName', header: 'Prénom', type: 'text', required: true, maxLength: 80, example: 'Amel' },
    { key: 'sites', header: 'Sites', type: 'list', required: true, maxLength: 20, example: 'FERME', help: 'Un ou plusieurs codes de site, séparés par une virgule (FERME, STATION).' },
    { key: 'team', header: 'Équipe', type: 'code', maxLength: 20, example: 'SERRE-1', help: 'Code d’une équipe existante (vide si aucune).' },
    { key: 'hiredOn', header: "Date d'embauche", type: 'date', required: true, example: '01/09/2024', aliases: ['Date entrée', "Date d'entrée", 'Embauche'] },
    { key: 'contractType', header: 'Type de contrat', type: 'enum', required: true, values: CONTRACT_TYPES, labels: CONTRACT_LABELS, example: 'Saisonnier', aliases: ['Contrat'] },
    { key: 'payRegime', header: 'Régime CNSS', type: 'enum', required: true, values: PAY_REGIMES, labels: { AGRICOLE: 'Agricole', NON_AGRICOLE: 'Non agricole' }, example: 'Agricole', aliases: ['Régime'] },
    { key: 'position', header: 'Poste', type: 'text', required: true, maxLength: 120, example: 'Cueilleuse', aliases: ['Fonction', 'Emploi'] },
    { key: 'contractStart', header: 'Début du contrat', type: 'date', example: '01/09/2026', help: 'Contrat en cours. Vide = date d’embauche.' },
    { key: 'contractEnd', header: 'Fin du contrat', type: 'date', example: '31/05/2027', help: 'Obligatoire sauf CDI.' },
    { key: 'weeklyHours', header: 'Heures par semaine', type: 'decimal', decimals: 2, min: 1, max: 60, example: '48' },
    { key: 'cin', header: 'CIN', type: 'text', maxLength: 8, example: '01234567', help: '8 chiffres. Donnée sensible : seuls les agents RH la voient.' },
    { key: 'cnssNumber', header: 'N° CNSS', type: 'text', maxLength: 20, example: '12345678-01' },
    { key: 'birthDate', header: 'Date de naissance', type: 'date', example: '14/03/1990' },
    { key: 'phone', header: 'Téléphone', type: 'text', maxLength: 30, example: '+216 20 123 456' },
    { key: 'address', header: 'Adresse', type: 'text', maxLength: 300 },
    { key: 'leftOn', header: 'Date de sortie', type: 'date', help: 'Pour un salarié parti : il est repris comme « Sorti ».' },
    { key: 'leftReason', header: 'Motif de sortie', type: 'text', maxLength: 300, example: 'Fin de saison' },
  ];

  reg.register({
    spec: {
      kind: 'salaries',
      title: 'Salariés',
      description: 'Un salarié par ligne, avec son contrat en cours et son identité. Les salariés sont ensuite envoyés à EasyAgri et EasyPaie.',
      key: 'matricule',
      after: ['sites', 'equipes'],
      columns: employeeColumns,
    },
    check: async (lines) => {
      const sites = new Set((await prisma.site.findMany({ where: { isActive: true }, select: { code: true } })).map((s) => s.code));
      const teams = new Set((await prisma.team.findMany({ where: { isActive: true }, select: { code: true } })).map((t) => t.code));
      const out: Issue[] = [];
      for (const { line, data: d } of lines) {
        for (const s of d.sites as string[]) if (!sites.has(s)) out.push(issue(line, 'Sites', 'site inconnu dans EasyRH', s));
        if (d.team && !teams.has(d.team as string)) out.push(issue(line, 'Équipe', 'équipe inconnue : importez d’abord les équipes', d.team));
        if (!/^[A-Z0-9_./-]+$/.test(d.matricule as string)) out.push(issue(line, 'Matricule', 'lettres, chiffres, - . / et _ uniquement', d.matricule));
        const start = (d.contractStart as S) ?? (d.hiredOn as string);
        if (start < (d.hiredOn as string)) out.push(issue(line, 'Début du contrat', 'avant la date d’embauche', d.contractStart));
        if (d.contractEnd && (d.contractEnd as string) < start) out.push(issue(line, 'Fin du contrat', 'avant le début du contrat', d.contractEnd));
        if (d.contractType !== 'CDI' && !d.contractEnd) out.push(issue(line, 'Fin du contrat', 'obligatoire hors CDI'));
        if (d.cin && !/^\d{8}$/.test(d.cin as string)) out.push(issue(line, 'CIN', '8 chiffres attendus', d.cin));
        if (d.leftOn && (d.leftOn as string) < (d.hiredOn as string)) out.push(issue(line, 'Date de sortie', 'avant la date d’embauche', d.leftOn));
        if (d.leftOn && !d.leftReason) out.push(issue(line, 'Motif de sortie', 'obligatoire avec une date de sortie'));
      }
      return out;
    },
    commit: (lines, u) =>
      bulk(prisma, async (tx) => {
        const sites = new Map((await tx.site.findMany()).map((s) => [s.code, s.id]));
        const teams = new Map((await tx.team.findMany()).map((t) => [t.code, t.id]));
        let created = 0, updated = 0, left = 0;
        for (const { data: d } of lines) {
          const matricule = d.matricule as string;
          const hiredOn = toDate(d.hiredOn as string);
          const siteIds = [...new Set((d.sites as string[]).map((c) => sites.get(c)!))];
          const teamId = d.team ? teams.get(d.team as string)! : null;
          const contract = {
            type: d.contractType as (typeof CONTRACT_TYPES)[number],
            payRegime: d.payRegime as (typeof PAY_REGIMES)[number],
            position: d.position as string,
            startOn: toDate((d.contractStart as S) ?? (d.hiredOn as string)),
            endOn: d.contractEnd ? toDate(d.contractEnd as string) : null,
            weeklyHours: (d.weeklyHours as S) ?? null,
          };
          let e = await tx.employee.findUnique({ where: { matricule } });
          if (!e) {
            e = await tx.employee.create({
              data: {
                matricule,
                firstName: d.firstName as string,
                lastName: d.lastName as string,
                teamId,
                hiredOn,
                badgeToken: randomToken(24),
                sites: { create: siteIds.map((siteId) => ({ siteId })) },
                contracts: { create: { ...contract, note: 'Repris de l’ancien logiciel', createdById: u.userId } },
              },
            });
            created++;
          } else {
            await tx.employee.update({
              where: { id: e.id },
              data: { firstName: d.firstName as string, lastName: d.lastName as string, teamId, hiredOn, version: { increment: 1 } },
            });
            await tx.employeeSite.deleteMany({ where: { employeeId: e.id } });
            await tx.employeeSite.createMany({ data: siteIds.map((siteId) => ({ employeeId: e!.id, siteId })) });
            // Même date de début : on corrige ce contrat ; sinon c'est un nouveau contrat.
            const same = await tx.contract.findFirst({ where: { employeeId: e.id, startOn: contract.startOn } });
            if (same) await tx.contract.update({ where: { id: same.id }, data: contract });
            else await tx.contract.create({ data: { employeeId: e.id, ...contract, createdById: u.userId } });
            updated++;
          }
          const identity = {
            cin: (d.cin as S) ?? undefined,
            cnssNumber: (d.cnssNumber as S) ?? undefined,
            birthDate: d.birthDate ? toDate(d.birthDate as string) : undefined,
            phone: (d.phone as S) ?? undefined,
            address: (d.address as S) ?? undefined,
          };
          if (Object.values(identity).some((v) => v !== undefined))
            await tx.identity.upsert({ where: { employeeId: e.id }, create: { employeeId: e.id, ...identity }, update: identity });
          if (d.leftOn) {
            const leftOn = toDate(d.leftOn as string);
            await tx.employee.update({ where: { id: e.id }, data: { status: 'LEFT', leftOn, statusReason: d.leftReason as string } });
            await tx.contract.updateMany({ where: { employeeId: e.id, startOn: { lte: leftOn }, OR: [{ endOn: null }, { endOn: { gt: leftOn } }] }, data: { endOn: leftOn } });
            left++;
          } else if (e.status === 'LEFT') {
            await tx.employee.update({ where: { id: e.id }, data: { status: 'ACTIVE', leftOn: null, statusReason: null } });
          }
          await emitEmployeeUpserted(tx, e.id, u.userId);
        }
        // Les prochains matricules automatiques (ZF-00042) ne doivent pas reprendre un matricule importé.
        const prefix = `${env().MATRICULE_PREFIX}-`;
        const top = Math.max(0, ...lines.map((l) => String(l.data.matricule)).filter((m) => m.startsWith(prefix) && /^\d+$/.test(m.slice(prefix.length))).map((m) => Number(m.slice(prefix.length))));
        if (top > 0) await tx.$executeRawUnsafe(`SELECT setval('employee_matricule_seq', GREATEST((SELECT last_value FROM employee_matricule_seq), ${top}))`);
        const notes = [`${created + updated} salarié(s) envoyé(s) à EasyAgri et EasyPaie par EasyHub.`];
        if (left) notes.push(`${left} salarié(s) repris comme sortis.`);
        return { created, updated, notes };
      }),
  });

  reg.register({
    spec: {
      kind: 'habilitations',
      title: 'Habilitations et aptitudes',
      description: 'Visite médicale, produits phytosanitaires, chariot élévateur… avec leur date de validité : les alertes d’échéance partent de là.',
      after: ['salaries'],
      columns: [
        { key: 'matricule', header: 'Matricule', type: 'code', required: true, maxLength: 30, example: 'ZF-00012' },
        codeCol('code', 'Code', true, { example: 'APTITUDE_MEDICALE', help: `Codes usuels : ${QUALIFICATION_PRESETS.map((q) => q.code).join(', ')}. D’autres codes sont possibles.` }),
        { key: 'label', header: 'Libellé', type: 'text', maxLength: 120, example: 'Aptitude médicale', help: 'Vide = libellé usuel du code.' },
        { key: 'issuedOn', header: 'Délivrée le', type: 'date', example: '15/01/2026' },
        { key: 'validUntil', header: "Valable jusqu'au", type: 'date', example: '14/01/2027' },
        { key: 'note', header: 'Remarque', type: 'text', maxLength: 500 },
      ],
    },
    check: async (lines) => {
      const known = new Set((await prisma.employee.findMany({ select: { matricule: true } })).map((e) => e.matricule));
      const seen = new Map<string, number>();
      const out = badCodes(lines, 'code', 'Code');
      for (const { line, data: d } of lines) {
        if (!known.has(d.matricule as string)) out.push(issue(line, 'Matricule', 'salarié inconnu : importez d’abord les salariés', d.matricule));
        const k = `${d.matricule}|${d.code}`;
        if (seen.has(k)) out.push(issue(line, 'Code', `en double pour ce salarié : déjà ligne ${seen.get(k)}`, d.code));
        else seen.set(k, line);
        if (!d.label && !QUALIFICATION_PRESETS.some((q) => q.code === d.code)) out.push(issue(line, 'Libellé', 'obligatoire pour un code qui n’est pas usuel'));
        if (d.issuedOn && d.validUntil && (d.validUntil as string) < (d.issuedOn as string)) out.push(issue(line, "Valable jusqu'au", 'avant la date de délivrance', d.validUntil));
      }
      return out;
    },
    commit: (lines, u) =>
      bulk(prisma, async (tx) => {
        const ids = new Map((await tx.employee.findMany({ select: { id: true, matricule: true } })).map((e) => [e.matricule, e.id]));
        let created = 0, updated = 0;
        const touched = new Set<string>();
        for (const { data: d } of lines) {
          const employeeId = ids.get(d.matricule as string)!;
          const values = {
            label: (d.label as S) ?? QUALIFICATION_PRESETS.find((q) => q.code === d.code)!.label,
            issuedOn: d.issuedOn ? toDate(d.issuedOn as string) : null,
            validUntil: d.validUntil ? toDate(d.validUntil as string) : null,
            note: (d.note as S) ?? null,
          };
          const existing = await tx.qualification.findFirst({ where: { employeeId, code: d.code as string } });
          if (existing) {
            await tx.qualification.update({ where: { id: existing.id }, data: values });
            updated++;
          } else {
            await tx.qualification.create({ data: { employeeId, code: d.code as string, ...values } });
            created++;
          }
          touched.add(employeeId);
        }
        for (const id of touched) await emitEmployeeUpserted(tx, id, u.userId);
        return { created, updated };
      }),
  });

  return reg;
}

