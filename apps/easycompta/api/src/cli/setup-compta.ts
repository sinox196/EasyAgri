/**
 * Mise en service d'EasyCompta pour Zina Fresh.
 *
 * Crée, une seule fois :
 * - le compte administrateur (ZINA_ADMIN_EMAIL / ZINA_ADMIN_PASSWORD, au moins 12 caractères).
 * Le plan comptable et les règles d'imputation de départ sont posés par la première migration.
 *
 *   développement : ZINA_ADMIN_EMAIL=… ZINA_ADMIN_PASSWORD=… pnpm --filter @easy/compta-api setup:zina
 *   serveur       : infra/install.sh (node dist/cli/setup-compta.js dans le conteneur)
 *
 * Relancer le script ne modifie rien de ce qui existe déjà.
 */
import { PrismaClient } from '../../generated/prisma';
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
        data: { email, fullName: 'Administrateur EasyCompta', role: 'COMPTA_ADMIN', passwordHash: await hashPassword(password), mustChangePassword: false },
      });
      console.log(`Compte administrateur EasyCompta créé : ${email}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
