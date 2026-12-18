import { ImportRegistry, Issue, issue } from '@easy/import-kit';
import { CNSS_REGIMES, defaultCnssRegime, PAY_MODES, PAY_MODE_LABELS } from '@easy/paie-shared';
import { AuthUser } from '../../common/context';
import { Prisma, PrismaService, Tx } from '../../prisma';

type S = string | null;

/** Les imports se font d'un bloc : tout ou rien, avec un délai adapté aux gros fichiers. */
function bulk<T>(prisma: PrismaService, fn: (tx: Tx) => Promise<T>) {
  return prisma.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 300_000, maxWait: 10_000 });
}

const RATE_COLUMN = { MENSUEL: 'Salaire de base', JOURNALIER: 'Taux journalier', HORAIRE: 'Taux horaire' } as const;
const RATE_KEY = { MENSUEL: 'baseSalary', JOURNALIER: 'dailyRate', HORAIRE: 'hourlyRate' } as const;

export function paieImports(prisma: PrismaService): ImportRegistry<AuthUser> {
  const reg = new ImportRegistry<AuthUser>('EasyPaie');

  reg.register({
    spec: {
      kind: 'profils',
      title: 'Fiches paie',
      description:
        'Rémunération, situation familiale, régime CNSS et RIB de chaque salarié. Les salariés eux-mêmes viennent d’EasyRH (par EasyHub) : importez-les d’abord dans EasyRH.',
      key: 'matricule',
      columns: [
        { key: 'matricule', header: 'Matricule', type: 'code', required: true, maxLength: 30, example: 'ZF-00012', help: 'Le même matricule que dans EasyRH.', aliases: ['Mat', 'Code salarié'] },
        { key: 'payMode', header: 'Mode de paie', type: 'enum', required: true, values: PAY_MODES, labels: PAY_MODE_LABELS, example: 'Journalier' },
        { key: 'baseSalary', header: 'Salaire de base', type: 'decimal', decimals: 3, min: 0, help: 'Mode mensuel : salaire de base du mois, en DT.' },
        { key: 'dailyRate', header: 'Taux journalier', type: 'decimal', decimals: 3, min: 0, example: '18.500', help: 'Mode journalier : salaire d’une journée, en DT.' },
        { key: 'hourlyRate', header: 'Taux horaire', type: 'decimal', decimals: 3, min: 0, help: 'Mode horaire : salaire d’une heure, en DT.' },
        { key: 'weeklyHours', header: 'Heures par semaine', type: 'int', min: 40, max: 48, example: '48', help: '48 ou 40. Vide = 48.' },
        {
          key: 'cnssRegime',
          header: 'Régime CNSS',
          type: 'enum',
          values: CNSS_REGIMES,
          labels: { RSNA: 'RSNA (non agricole)', RSAA: 'RSAA (agricole amélioré)', RSA: 'RSA (agricole de base)' },
          example: 'RSAA',
          help: 'Vide = RSAA pour un salarié agricole, RSNA sinon (d’après EasyRH).',
        },
        { key: 'headOfFamily', header: 'Chef de famille', type: 'bool', example: 'oui', help: 'oui / non. Vide = non.' },
        { key: 'children', header: 'Enfants à charge', type: 'int', min: 0, max: 15, example: '2', aliases: ['Enfants'] },
        { key: 'cnssNumber', header: 'N° CNSS', type: 'text', maxLength: 20, example: '12345678-01' },
        { key: 'rib', header: 'RIB', type: 'text', maxLength: 40, example: '08 006 0123456789012 34', help: '20 chiffres (les espaces sont retirés). Format Texte.' },
        { key: 'bank', header: 'Banque', type: 'text', maxLength: 60, example: 'BNA' },
      ],
    },
    check: async (lines) => {
      const known = new Set((await prisma.employee.findMany({ select: { matricule: true } })).map((e) => e.matricule));
      const out: Issue[] = [];
      for (const { line, data: d } of lines) {
        if (!known.has(d.matricule as string))
          out.push(issue(line, 'Matricule', 'salarié inconnu dans EasyPaie : importez-le d’abord dans EasyRH (il arrive par EasyHub)', d.matricule));
        const mode = d.payMode as keyof typeof RATE_KEY;
        const rate = d[RATE_KEY[mode]] as S;
        if (!rate || Number(rate) <= 0) out.push(issue(line, RATE_COLUMN[mode], `obligatoire en mode ${PAY_MODE_LABELS[mode].toLowerCase()}`));
        if (d.weeklyHours != null && d.weeklyHours !== 48 && d.weeklyHours !== 40) out.push(issue(line, 'Heures par semaine', '48 ou 40', d.weeklyHours));
        if (d.cnssNumber && !/^[0-9-]+$/.test(d.cnssNumber as string)) out.push(issue(line, 'N° CNSS', 'chiffres et tirets uniquement', d.cnssNumber));
        const rib = d.rib ? String(d.rib).replace(/\s+/g, '') : '';
        if (rib && !/^\d{20}$/.test(rib)) out.push(issue(line, 'RIB', '20 chiffres attendus', d.rib));
      }
      return out;
    },
    commit: (lines, u) =>
      bulk(prisma, async (tx) => {
        const employees = new Map((await tx.employee.findMany({ include: { profile: true } })).map((e) => [e.matricule, e]));
        let created = 0, updated = 0;
        let defaulted = 0;
        for (const { data: d } of lines) {
          const e = employees.get(d.matricule as string)!;
          const mode = d.payMode as (typeof PAY_MODES)[number];
          if (!d.cnssRegime) defaulted++;
          const data = {
            payMode: mode,
            // Seul le taux du mode choisi est gardé, comme à la saisie.
            baseSalary: mode === 'MENSUEL' ? (d.baseSalary as string) : null,
            dailyRate: mode === 'JOURNALIER' ? (d.dailyRate as string) : null,
            hourlyRate: mode === 'HORAIRE' ? (d.hourlyRate as string) : null,
            weeklyHours: (d.weeklyHours as number | null) ?? 48,
            cnssRegime: (d.cnssRegime as (typeof CNSS_REGIMES)[number] | null) ?? defaultCnssRegime(e.payRegime),
            headOfFamily: (d.headOfFamily as boolean | null) ?? false,
            children: (d.children as number | null) ?? 0,
            cnssNumber: (d.cnssNumber as S) ?? null,
            rib: d.rib ? String(d.rib).replace(/\s+/g, '') : null,
            bank: (d.bank as S) ?? null,
            updatedById: u.userId,
          };
          if (e.profile) {
            await tx.payProfile.update({ where: { employeeId: e.id }, data: { ...data, version: { increment: 1 } } });
            updated++;
          } else {
            await tx.payProfile.create({ data: { employeeId: e.id, ...data } });
            created++;
          }
        }
        const notes = ['Pas de cumuls annuels repris : commencez la paie dans EasyPaie au début d’un mois (idéalement en janvier).'];
        if (defaulted) notes.push(`${defaulted} régime(s) CNSS déduit(s) du régime de paie EasyRH.`);
        return { created, updated, notes };
      }),
  });

  return reg;
}
