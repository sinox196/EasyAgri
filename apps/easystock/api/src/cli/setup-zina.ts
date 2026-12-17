/**
 * Mise en service d'EasyStock pour Zina Fresh (données RÉELLES, pas de démo).
 *
 * Crée, une seule fois :
 * - le compte administrateur (ZINA_ADMIN_EMAIL / ZINA_ADMIN_PASSWORD) ;
 * - la société « Zina Fresh » (slug stable `zina-fresh`, identifiant commun à toute la suite),
 *   secteur agriculture, formule ENTERPRISE (aucun quota sur le serveur local) ;
 * - les dépôts : magasin intrants, magasin emballages, station, chambre froide ;
 * - un catalogue de départ SANS prix ni seuils : les achats et le magasin les renseignent.
 *
 *   développement : ZINA_ADMIN_EMAIL=… ZINA_ADMIN_PASSWORD=… pnpm stock:setup:zina
 *   serveur       : infra/install.sh (appelle node dist/cli/setup-zina.js dans le conteneur)
 *
 * Relancer le script ne modifie rien si la société existe déjà.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ProductTracking } from '@prisma/client';
import { AppModule } from '../app.module';
import { AuthService } from '../modules/auth/auth.service';
import { OrganizationsService } from '../modules/organizations/organizations.service';
import { PLAN_QUOTAS } from '../modules/organizations/sector-templates';
import { PrismaService } from '../prisma/prisma.service';

export const ZINA_SLUG = 'zina-fresh';

/** Dépôts physiques. Le premier remplace le dépôt créé par défaut. */
const WAREHOUSES = [
  { code: 'MAG-INT', name: 'Magasin intrants', city: null },
  { code: 'MAG-EMB', name: 'Magasin emballages', city: null },
  { code: 'STATION', name: 'Station de conditionnement', city: null },
  { code: 'FROID', name: 'Chambre froide', city: null },
] as const;

interface StarterProduct {
  sku: string;
  name: string;
  category: string;
  baseUnit: string;
  tracking: ProductTracking;
  hasExpiry: boolean;
  allowFractionalQty: boolean;
}

/** Articles de référence, à compléter (prix, seuils, fournisseurs) dans l'interface. */
const PRODUCTS: StarterProduct[] = [
  { sku: 'EMB-BARQ-250', name: 'Barquette 250 g', category: 'Emballages', baseUnit: 'pc', tracking: 'NONE', hasExpiry: false, allowFractionalQty: false },
  { sku: 'EMB-CART-EXP', name: 'Carton export', category: 'Emballages', baseUnit: 'pc', tracking: 'NONE', hasExpiry: false, allowFractionalQty: false },
  { sku: 'EMB-PAL-EUR', name: 'Palette Europe 80 × 120', category: 'Emballages', baseUnit: 'pc', tracking: 'NONE', hasExpiry: false, allowFractionalQty: false },
  { sku: 'EMB-ETQ-PAL', name: 'Étiquette palette', category: 'Emballages', baseUnit: 'pc', tracking: 'NONE', hasExpiry: false, allowFractionalQty: false },
  { sku: 'EMB-FILM', name: 'Film étirable', category: 'Emballages', baseUnit: 'pc', tracking: 'NONE', hasExpiry: false, allowFractionalQty: false },
  // Intrants : lot fournisseur et date de validité obligatoires (un intrant expiré est bloqué).
  { sku: 'INT-ENG-NPK', name: 'Engrais NPK', category: 'Intrants — engrais', baseUnit: 'kg', tracking: 'LOT', hasExpiry: true, allowFractionalQty: true },
  // Produits frais : un lot par récolte (vrac) ou par fabrication (conditionné), sortie FEFO.
  // Codes communs à la suite : EasyAgri déclare ses lots et facture avec ces mêmes sku.
  { sku: 'TC-VRAC', name: 'Tomate cerise en vrac (lot de récolte)', category: 'Produits frais', baseUnit: 'kg', tracking: 'LOT', hasExpiry: true, allowFractionalQty: true },
  { sku: 'TC-GRAPPE', name: 'Tomate cerise grappe', category: 'Produits frais', baseUnit: 'kg', tracking: 'LOT', hasExpiry: true, allowFractionalQty: true },
  { sku: 'TC-BARQ-250', name: 'Tomate cerise barquette 250 g', category: 'Produits frais', baseUnit: 'kg', tracking: 'LOT', hasExpiry: true, allowFractionalQty: true },
  { sku: 'TC-BARQ-500', name: 'Tomate cerise barquette 500 g', category: 'Produits frais', baseUnit: 'kg', tracking: 'LOT', hasExpiry: true, allowFractionalQty: true },
  { sku: 'TC-DECL', name: 'Tomate cerise — écart de tri', category: 'Produits frais', baseUnit: 'kg', tracking: 'LOT', hasExpiry: true, allowFractionalQty: true },
];

async function main() {
  const email = process.env.ZINA_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ZINA_ADMIN_PASSWORD;
  const fullName = process.env.ZINA_ADMIN_NAME?.trim() || 'Administrateur Zina Fresh';
  if (!email || !password) throw new Error('ZINA_ADMIN_EMAIL et ZINA_ADMIN_PASSWORD sont obligatoires.');
  if (password.length < 12) throw new Error('ZINA_ADMIN_PASSWORD : 12 caractères minimum.');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const prisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const orgs = app.get(OrganizationsService);

    const existing = await prisma.organization.findUnique({ where: { slug: ZINA_SLUG } });
    if (existing) {
      console.log(`La société « ${existing.name} » existe déjà (${ZINA_SLUG}) : rien à faire.`);
      return;
    }

    const admin = await prisma.user.upsert({
      where: { email },
      create: { email, fullName, passwordHash: await auth.hashPassword(password), emailVerifiedAt: new Date(), locale: 'fr-TN' },
      update: {},
    });

    const { organization, warehouseId } = await orgs.create(
      { userId: admin.id, sessionId: '', isSuperAdmin: false },
      { name: 'Zina Fresh', sector: 'AGRICULTURE', currency: 'TND', firstWarehouseName: WAREHOUSES[0].name, withDemoData: false },
    );

    await prisma.$transaction(async (tx) => {
      await tx.organization.update({ where: { id: organization.id }, data: { slug: ZINA_SLUG } });
      await tx.subscription.update({ where: { organizationId: organization.id }, data: { plan: 'ENTERPRISE', status: 'ACTIVE', ...PLAN_QUOTAS.ENTERPRISE } });
      await tx.warehouse.update({ where: { id: warehouseId }, data: { code: WAREHOUSES[0].code, name: WAREHOUSES[0].name } });
      for (const w of WAREHOUSES.slice(1)) await tx.warehouse.create({ data: { organizationId: organization.id, code: w.code, name: w.name } });

      const categories = await tx.productCategory.findMany({ where: { organizationId: organization.id } });
      const categoryId = (name: string) => categories.find((c) => c.name === name)?.id ?? null;
      for (const p of PRODUCTS) {
        await tx.product.create({
          data: {
            organizationId: organization.id,
            sku: p.sku,
            name: p.name,
            categoryId: categoryId(p.category),
            baseUnit: p.baseUnit,
            tracking: p.tracking,
            hasExpiry: p.hasExpiry,
            allowFractionalQty: p.allowFractionalQty,
          },
        });
      }
    });

    console.log('\nEasyStock — Zina Fresh prêt.');
    console.log(`  Société      : Zina Fresh (${ZINA_SLUG}), secteur agriculture`);
    console.log(`  Dépôts       : ${WAREHOUSES.map((w) => w.code).join(', ')}`);
    console.log(`  Articles     : ${PRODUCTS.length} (prix et seuils à renseigner)`);
    console.log(`  Administrateur : ${email}\n`);
  } finally {
    await app.close();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
