import { DEFAULT_BAREME } from '@easy/rh-shared';
import { Prisma, PrismaClient } from '../../../generated/prisma';

/**
 * Paramètres de départ de la paie, posés seulement s'ils manquent (relancer ne change rien) :
 * - le barème légal 2025 (CNSS, IRPP, CSS, SMIG/SMAG), à faire valider par le comptable ;
 * - la ligne de grille A / 1 de Zina Fresh (26 jours × SMAG 20,320 = 528,320 DT, technicité 1,084 DT / jour).
 * Appelé au démarrage de l'API et par la mise en service (setup-rh).
 */
export async function ensurePaieDefaults(db: Pick<PrismaClient, 'bareme' | 'payGrade' | 'paySettings'>): Promise<string[]> {
  const done: string[] = [];
  if ((await db.bareme.count()) === 0) {
    await db.bareme.create({
      data: {
        effectiveFrom: new Date(`${DEFAULT_BAREME.effectiveFrom}T00:00:00.000Z`),
        label: DEFAULT_BAREME.label,
        params: DEFAULT_BAREME as unknown as Prisma.InputJsonValue,
      },
    });
    done.push(`barème « ${DEFAULT_BAREME.label} » installé (à faire valider par le comptable)`);
  }
  if ((await db.payGrade.count()) === 0) {
    await db.payGrade.create({ data: { category: 'A', echelon: 1, baseSalary: '528.320', technicityPerDay: '1.084', label: 'Ouvrier' } });
    done.push('grille A / 1 : 528,320 DT, technicité 1,084 DT / jour');
  }
  await db.paySettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  return done;
}
