import { Column, ImportRegistry, Issue, issue, Line } from '@easy/import-kit';
import { DEFAULT_SKUS, MARKETS } from '@easy/agri-shared';
import { AuthUser } from '../../common/context';
import { toDate } from '../../common/dates';
import { Prisma, PrismaService, Tx } from '../../prisma';

type S = string | null;
const CODE_RE = /^[A-Z0-9-]+$/;

/** Les imports se font d'un bloc : tout ou rien, avec un délai adapté aux gros fichiers. */
function bulk<T>(prisma: PrismaService, fn: (tx: Tx) => Promise<T>) {
  return prisma.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 300_000, maxWait: 10_000 });
}

function badCodes(lines: Line[], key: string, header: string): Issue[] {
  return lines.filter((l) => l.data[key] && !CODE_RE.test(String(l.data[key]))).map((l) => issue(l.line, header, 'majuscules, chiffres et tirets uniquement', l.data[key]));
}

const codeCol = (key: string, header: string, maxLength: number, extra: Partial<Column> = {}): Column => ({
  key,
  header,
  type: 'code',
  required: true,
  maxLength,
  help: `Majuscules, chiffres et tirets (${maxLength} caractères au plus).`,
  ...extra,
});

export function agriImports(prisma: PrismaService): ImportRegistry<AuthUser> {
  const reg = new ImportRegistry<AuthUser>('EasyAgri');

  reg.register({
    spec: {
      kind: 'serres',
      title: 'Serres',
      description: 'Les serres et leur surface : base du suivi des cycles, des traitements et des récoltes.',
      key: 'code',
      columns: [
        codeCol('code', 'Code serre', 10, { example: 'S01', aliases: ['Serre', 'Code'] }),
        { key: 'name', header: 'Nom', type: 'text', required: true, maxLength: 80, example: 'Serre 1 — tunnel nord' },
        { key: 'siteCode', header: 'Site', type: 'code', maxLength: 20, example: 'FERME', help: 'Code du site (vide = FERME).' },
        { key: 'areaM2', header: 'Surface (m²)', type: 'int', required: true, min: 1, max: 1_000_000, example: '5000', aliases: ['Surface', 'Surface m2'] },
        { key: 'active', header: 'Active', type: 'bool', example: 'oui', help: 'Vide = oui.' },
      ],
    },
    check: async (lines) => [...badCodes(lines, 'code', 'Code serre'), ...badCodes(lines, 'siteCode', 'Site')],
    commit: (lines) =>
      bulk(prisma, async (tx) => {
        let created = 0, updated = 0;
        for (const { data: d } of lines) {
          const code = d.code as string;
          const values = { name: d.name as string, siteCode: (d.siteCode as S) ?? 'FERME', areaM2: d.areaM2 as number, active: (d.active as boolean | null) ?? true };
          const exists = await tx.greenhouse.findUnique({ where: { code } });
          await tx.greenhouse.upsert({ where: { code }, create: { code, ...values }, update: values });
          exists ? updated++ : created++;
        }
        return { created, updated };
      }),
  });

  reg.register({
    spec: {
      kind: 'cycles',
      title: 'Cycles de culture',
      description:
        'Un cycle par serre et par campagne (variété, article récolté, dates). Sans date de clôture, le cycle est en cours : un seul cycle en cours par serre. Les cycles passés peuvent être repris avec leur date de clôture.',
      after: ['serres'],
      columns: [
        { key: 'greenhouse', header: 'Serre', type: 'code', required: true, maxLength: 10, example: 'S01', help: 'Code d’une serre existante.' },
        { key: 'campaign', header: 'Campagne', type: 'text', required: true, maxLength: 9, example: '2026-2027', help: 'AAAA-AAAA.' },
        { key: 'variety', header: 'Variété', type: 'text', required: true, maxLength: 60, example: 'Sakura' },
        { key: 'sku', header: 'Article', type: 'code', required: true, maxLength: 30, example: 'TC-VRAC', help: `Code article récolté : ${DEFAULT_SKUS.map((s) => s.sku).join(', ')}.`, aliases: ['SKU', 'Code article'] },
        { key: 'plantedOn', header: 'Date de plantation', type: 'date', required: true, example: '15/09/2026', aliases: ['Plantation'] },
        { key: 'plannedEndOn', header: 'Fin prévue', type: 'date', example: '31/05/2027' },
        { key: 'targetKg', header: 'Objectif (kg)', type: 'decimal', decimals: 3, min: 0, example: '60000', aliases: ['Objectif'] },
        { key: 'closedOn', header: 'Date de clôture', type: 'date', help: 'Seulement pour un cycle terminé.' },
      ],
    },
    check: async (lines) => {
      const greenhouses = new Map((await prisma.greenhouse.findMany()).map((g) => [g.code, g]));
      const active = await prisma.cycle.findMany({ where: { status: 'ACTIVE' }, select: { code: true, greenhouse: { select: { code: true } } } });
      const out: Issue[] = [...badCodes(lines, 'sku', 'Article')];
      const seen = new Map<string, number>();
      const openInFile = new Map<string, number>();
      for (const { line, data: d } of lines) {
        const g = greenhouses.get(d.greenhouse as string);
        if (!g) out.push(issue(line, 'Serre', 'serre inconnue : importez d’abord les serres', d.greenhouse));
        else if (!g.active && !d.closedOn) out.push(issue(line, 'Serre', 'serre inactive : un cycle en cours y est impossible', d.greenhouse));
        if (!/^\d{4}-\d{4}$/.test(d.campaign as string)) out.push(issue(line, 'Campagne', 'AAAA-AAAA attendu, ex. 2026-2027', d.campaign));
        const code = `${d.greenhouse}-${d.campaign}`;
        if (seen.has(code)) out.push(issue(line, 'Campagne', `cycle en double pour cette serre : déjà ligne ${seen.get(code)}`, d.campaign));
        else seen.set(code, line);
        if (d.plannedEndOn && (d.plannedEndOn as string) <= (d.plantedOn as string)) out.push(issue(line, 'Fin prévue', 'après la date de plantation', d.plannedEndOn));
        if (d.closedOn && (d.closedOn as string) < (d.plantedOn as string)) out.push(issue(line, 'Date de clôture', 'avant la date de plantation', d.closedOn));
        if (!d.closedOn) {
          const prev = openInFile.get(d.greenhouse as string);
          if (prev) out.push(issue(line, 'Date de clôture', `un seul cycle en cours par serre (déjà ligne ${prev}) : indiquez la date de clôture de l’ancien`));
          else openInFile.set(d.greenhouse as string, line);
          const other = active.find((c) => c.greenhouse.code === d.greenhouse && c.code !== code);
          if (other) out.push(issue(line, 'Serre', `cycle ${other.code} déjà en cours dans EasyAgri : clôturez-le d’abord`, d.greenhouse));
        }
      }
      return out;
    },
    commit: (lines) =>
      bulk(prisma, async (tx) => {
        const greenhouses = new Map((await tx.greenhouse.findMany()).map((g) => [g.code, g.id]));
        let created = 0, updated = 0, closed = 0;
        for (const { data: d } of lines) {
          const code = `${d.greenhouse}-${d.campaign}`;
          const values = {
            greenhouseId: greenhouses.get(d.greenhouse as string)!,
            variety: d.variety as string,
            sku: d.sku as string,
            campaign: d.campaign as string,
            plantedOn: toDate(d.plantedOn as string),
            plannedEndOn: d.plannedEndOn ? toDate(d.plannedEndOn as string) : null,
            targetKg: (d.targetKg as S) ?? null,
            closedOn: d.closedOn ? toDate(d.closedOn as string) : null,
            status: d.closedOn ? ('CLOSED' as const) : ('ACTIVE' as const),
          };
          if (d.closedOn) closed++;
          const exists = await tx.cycle.findUnique({ where: { code } });
          await tx.cycle.upsert({ where: { code }, create: { code, ...values }, update: values });
          exists ? updated++ : created++;
        }
        return { created, updated, notes: closed ? [`${closed} cycle(s) repris comme clôturés.`] : [] };
      }),
  });

  reg.register({
    spec: {
      kind: 'clients',
      title: 'Clients',
      description: 'Clients locaux et export, avec leur devise et leur délai de paiement. Les factures ouvertes de l’ancien logiciel se reprennent dans EasyCompta (créances).',
      key: 'code',
      columns: [
        codeCol('code', 'Code client', 20, { example: 'FRESHEU', aliases: ['Client', 'Code'] }),
        { key: 'name', header: 'Nom', type: 'text', required: true, maxLength: 120, example: 'FreshEU GmbH', aliases: ['Raison sociale'] },
        { key: 'country', header: 'Pays', type: 'code', required: true, maxLength: 2, example: 'DE', help: 'Code ISO à 2 lettres : TN, FR, DE, IT…' },
        { key: 'market', header: 'Marché', type: 'enum', required: true, values: MARKETS, labels: { LOCAL: 'Local', EXPORT: 'Export' }, example: 'Export' },
        { key: 'currency', header: 'Devise', type: 'code', required: true, maxLength: 3, example: 'EUR', help: 'TND, EUR, USD…' },
        { key: 'paymentTermsDays', header: 'Délai de paiement (jours)', type: 'int', min: 0, max: 180, example: '60', help: 'Vide = 30.', aliases: ['Délai de paiement'] },
        { key: 'active', header: 'Actif', type: 'bool', example: 'oui', help: 'Vide = oui.' },
      ],
    },
    check: async (lines) => {
      const out = badCodes(lines, 'code', 'Code client');
      for (const { line, data: d } of lines) {
        if (!/^[A-Z]{2}$/.test(d.country as string)) out.push(issue(line, 'Pays', 'code ISO à 2 lettres attendu', d.country));
        if (!/^[A-Z]{3}$/.test(d.currency as string)) out.push(issue(line, 'Devise', 'code à 3 lettres attendu (TND, EUR…)', d.currency));
        if (d.market === 'LOCAL' && d.currency !== 'TND') out.push(issue(line, 'Devise', 'un client local est facturé en TND', d.currency));
      }
      return out;
    },
    commit: (lines) =>
      bulk(prisma, async (tx) => {
        let created = 0, updated = 0;
        for (const { data: d } of lines) {
          const code = d.code as string;
          const values = {
            name: d.name as string,
            country: d.country as string,
            market: d.market as (typeof MARKETS)[number],
            currency: d.currency as string,
            paymentTermsDays: (d.paymentTermsDays as number | null) ?? 30,
            active: (d.active as boolean | null) ?? true,
          };
          const exists = await tx.customer.findUnique({ where: { code } });
          await tx.customer.upsert({ where: { code }, create: { code, ...values }, update: values });
          exists ? updated++ : created++;
        }
        return { created, updated };
      }),
  });

  return reg;
}
