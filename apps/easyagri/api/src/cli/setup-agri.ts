/**
 * Mise en service d'EasyAgri pour Zina Fresh.
 *
 * Crée, une seule fois :
 * - le compte administrateur (ZINA_ADMIN_EMAIL / ZINA_ADMIN_PASSWORD, au moins 12 caractères) ;
 * - les serres de départ si aucune serre n'existe (AGRI_GREENHOUSES="S01:Serre 1:4000,S02:Serre 2:4000").
 *
 *   développement : ZINA_ADMIN_EMAIL=… ZINA_ADMIN_PASSWORD=… pnpm agri:setup:zina
 *   serveur       : infra/install.sh (node dist/cli/setup-agri.js dans le conteneur)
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
        data: { email, fullName: 'Administrateur EasyAgri', role: 'AGRI_ADMIN', passwordHash: await hashPassword(password), mustChangePassword: false },
      });
      console.log(`Compte administrateur EasyAgri créé : ${email}`);
    }
    const spec = process.env.AGRI_GREENHOUSES?.trim();
    if (spec && (await prisma.greenhouse.count()) === 0) {
      for (const item of spec.split(',')) {
        const [code, name, area] = item.split(':').map((s) => s.trim());
        if (!code || !name || !Number(area)) throw new Error(`AGRI_GREENHOUSES : élément invalide « ${item} » (CODE:Nom:surface m²)`);
        await prisma.greenhouse.create({ data: { code: code.toUpperCase(), name, areaM2: Math.round(Number(area)) } });
      }
      console.log(`${spec.split(',').length} serre(s) créée(s).`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
