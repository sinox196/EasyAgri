/**
 * Mise en service d'EasyRH & Paie pour Zina Fresh (données RÉELLES, pas de démo).
 *
 * Crée, une seule fois :
 * - le compte administrateur RH (ZINA_ADMIN_EMAIL / ZINA_ADMIN_PASSWORD, au moins 12 caractères) ;
 * - les sites FERME (serres) et STATION (station de conditionnement) ;
 * - pour la paie : le barème légal 2025 et la ligne de grille A / 1 (voir paie-defaults.ts).
 * Les équipes, chefs d'équipe et salariés se saisissent ensuite dans l'interface.
 *
 *   développement : ZINA_ADMIN_EMAIL=… ZINA_ADMIN_PASSWORD=… pnpm rh:setup:zina
 *   serveur       : infra/install.sh (node dist/cli/setup-rh.js dans le conteneur)
 *
 * Relancer le script ne modifie rien de ce qui existe déjà.
 */
import { PrismaClient } from '../../generated/prisma';
import { hashPassword } from '../modules/auth/auth.service';
import { ensurePaieDefaults } from '../modules/paie/paie-defaults';

const SITES = [
  { code: 'FERME', name: 'Ferme — serres' },
  { code: 'STATION', name: 'Station de conditionnement' },
];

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
        data: { email, fullName: 'Administrateur RH & Paie', role: 'RH_ADMIN', passwordHash: await hashPassword(password), mustChangePassword: false },
      });
      console.log(`Compte administrateur RH créé : ${email}`);
    }
    for (const s of SITES) {
      const site = await prisma.site.upsert({ where: { code: s.code }, create: s, update: {} });
      console.log(`Site ${site.code} — ${site.name}`);
    }
    for (const msg of await ensurePaieDefaults(prisma)) console.log(`Paie : ${msg}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
