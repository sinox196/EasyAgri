/**
 * Mise en service d'EasyPaie pour Zina Fresh.
 *
 * Crée, une seule fois :
 * - le compte administrateur paie (ZINA_ADMIN_EMAIL / ZINA_ADMIN_PASSWORD, au moins 12 caractères) ;
 * - le barème 2025 (CNSS, IRPP, CSS, SMIG/SMAG) s'il n'existe encore aucun barème.
 * Le barème est à faire valider par le comptable avant la première paie réelle.
 *
 *   développement : ZINA_ADMIN_EMAIL=… ZINA_ADMIN_PASSWORD=… pnpm paie:setup:zina
 *   serveur       : infra/install.sh (node dist/cli/setup-paie.js dans le conteneur)
 *
 * Relancer le script ne modifie rien de ce qui existe déjà.
 */
import { DEFAULT_BAREME } from '@easy/paie-shared';
import { PrismaClient, Prisma } from '../../generated/prisma';
import { hashPassword } from '../modules/auth/auth.service';

async function main() {
  const email = process.env.ZINA_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ZINA_ADMIN_PASSWORD ?? '';
  if (!email || !/^[^@\s]+@[^@\s]+$/.test(email)) throw new Error('ZINA_ADMIN_EMAIL manquant ou invalide');
  if (password.length < 12) throw new Error('ZINA_ADMIN_PASSWORD : 12 caractères minimum');

  const prisma = new PrismaClient();
  try {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      console.log(`Compte ${email} déjà présent : inchangé.`);
    } else {
      await prisma.user.create({
        data: { email, fullName: 'Administrateur paie', role: 'PAIE_ADMIN', passwordHash: await hashPassword(password), mustChangePassword: false },
      });
      console.log(`Compte administrateur paie créé : ${email}`);
    }
    if ((await prisma.bareme.count()) === 0) {
      await prisma.bareme.create({
        data: {
          effectiveFrom: new Date(`${DEFAULT_BAREME.effectiveFrom}T00:00:00.000Z`),
          label: DEFAULT_BAREME.label,
          params: DEFAULT_BAREME as unknown as Prisma.InputJsonValue,
        },
      });
      console.log(`Barème « ${DEFAULT_BAREME.label} » installé (à faire valider par le comptable).`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
