/**
 * Données FICTIVES pour l'essai en ligne de la suite (jamais sur le serveur de Zina Fresh).
 *
 * Sur la société créée par setup-zina : quatre fournisseurs « démo », quatre intrants de plus,
 * des prix et des seuils, puis deux mois et demi de réceptions et de consommations. Chaque
 * mouvement part vers la suite comme un vrai (EasyCompta en fait des écritures, EasyBI les compte).
 *
 *   EASY_DEMO=1 node dist/cli/demo-stock.js        (après setup-zina)
 *
 * Ne fait rien si la société a déjà des mouvements de stock.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ProductTracking } from '@prisma/client';
import { AppModule } from '../app.module';
import { InventoryEngine } from '../modules/inventory/inventory.engine';
import { PrismaService } from '../prisma/prisma.service';
/** Même identifiant que setup-zina (importer ce fichier lancerait la mise en service). */
const ZINA_SLUG = 'zina-fresh';

const SUPPLIERS = [
  { code: 'F-EMB', name: 'Emballages du Cap Bon (démo)', city: 'Nabeul', phone: '+216 72 000 101', paymentTermsDays: 60, leadTimeDays: 10 },
  { code: 'F-INT', name: 'Agri-Intrants du Sahel (démo)', city: 'Sousse', phone: '+216 73 000 202', paymentTermsDays: 45, leadTimeDays: 5 },
  { code: 'F-POL', name: 'Pollinisation du Nord (démo)', city: 'Bizerte', phone: '+216 72 000 303', paymentTermsDays: 30, leadTimeDays: 7 },
  { code: 'F-PAL', name: 'Palettes Ben Arous (démo)', city: 'Ben Arous', phone: '+216 71 000 404', paymentTermsDays: 30, leadTimeDays: 3 },
];

/** Intrants ajoutés au catalogue de départ. */
const EXTRA_PRODUCTS: { sku: string; name: string; category: string; baseUnit: string; tracking: ProductTracking; hasExpiry: boolean; allowFractionalQty: boolean }[] = [
  { sku: 'INT-NIT-K', name: 'Nitrate de potassium', category: 'Intrants — engrais', baseUnit: 'kg', tracking: 'LOT', hasExpiry: true, allowFractionalQty: true },
  { sku: 'INT-SUBSTRAT', name: 'Substrat fibre de coco (sac)', category: 'Semences & plants', baseUnit: 'pc', tracking: 'NONE', hasExpiry: false, allowFractionalQty: false },
  { sku: 'INT-BOURDON', name: 'Ruche de bourdons (pollinisation)', category: 'Intrants — phytosanitaires', baseUnit: 'pc', tracking: 'LOT', hasExpiry: true, allowFractionalQty: false },
  { sku: 'INT-FONGI', name: 'Fongicide homologué (démo)', category: 'Intrants — phytosanitaires', baseUnit: 'L', tracking: 'LOT', hasExpiry: true, allowFractionalQty: true },
];

/** Prix d'achat (DT), seuil d'alerte, dépôt, fournisseur. */
const SETTINGS: Record<string, { price: number; min: number; warehouse: string; supplier: string }> = {
  'EMB-BARQ-250': { price: 0.085, min: 20000, warehouse: 'MAG-EMB', supplier: 'F-EMB' },
  'EMB-CART-EXP': { price: 1.15, min: 800, warehouse: 'MAG-EMB', supplier: 'F-EMB' },
  'EMB-PAL-EUR': { price: 18.5, min: 100, warehouse: 'MAG-EMB', supplier: 'F-PAL' },
  'EMB-ETQ-PAL': { price: 0.12, min: 500, warehouse: 'MAG-EMB', supplier: 'F-EMB' },
  'EMB-FILM': { price: 35, min: 10, warehouse: 'MAG-EMB', supplier: 'F-EMB' },
  'INT-ENG-NPK': { price: 3.2, min: 500, warehouse: 'MAG-INT', supplier: 'F-INT' },
  'INT-NIT-K': { price: 4.1, min: 300, warehouse: 'MAG-INT', supplier: 'F-INT' },
  'INT-SUBSTRAT': { price: 9.5, min: 100, warehouse: 'MAG-INT', supplier: 'F-INT' },
  'INT-BOURDON': { price: 145, min: 8, warehouse: 'MAG-INT', supplier: 'F-POL' },
  'INT-FONGI': { price: 68, min: 10, warehouse: 'MAG-INT', supplier: 'F-INT' },
};

type Step =
  | { day: number; kind: 'in'; sku: string; qty: number; cost: number; lot?: string; expiryDays?: number; ref: string }
  | { day: number; kind: 'out'; sku: string; qty: number; why: string };

/** Journal fictif, en jours avant aujourd'hui. Les palettes finissent sous leur seuil (alerte). */
const STEPS: Step[] = [
  { day: 75, kind: 'in', sku: 'INT-ENG-NPK', qty: 1000, cost: 3.15, lot: 'NPK-2609-A', expiryDays: 540, ref: 'BR-2026-101' },
  { day: 75, kind: 'in', sku: 'INT-SUBSTRAT', qty: 400, cost: 9.4, ref: 'BR-2026-102' },
  { day: 72, kind: 'in', sku: 'EMB-BARQ-250', qty: 40000, cost: 0.083, ref: 'BR-2026-103' },
  { day: 72, kind: 'in', sku: 'EMB-CART-EXP', qty: 3000, cost: 1.12, ref: 'BR-2026-103' },
  { day: 70, kind: 'in', sku: 'INT-BOURDON', qty: 12, cost: 145, lot: 'BRD-2610-01', expiryDays: 56, ref: 'BR-2026-104' },
  { day: 68, kind: 'in', sku: 'INT-FONGI', qty: 40, cost: 67.5, lot: 'FG-2609-778', expiryDays: 730, ref: 'BR-2026-105' },
  { day: 66, kind: 'in', sku: 'EMB-PAL-EUR', qty: 120, cost: 18.5, ref: 'BR-2026-106' },
  { day: 66, kind: 'in', sku: 'EMB-ETQ-PAL', qty: 2000, cost: 0.12, ref: 'BR-2026-106' },
  { day: 64, kind: 'in', sku: 'EMB-FILM', qty: 40, cost: 34, ref: 'BR-2026-107' },
  { day: 60, kind: 'out', sku: 'INT-ENG-NPK', qty: 320, why: 'Fertigation serres S01–S02' },
  { day: 58, kind: 'out', sku: 'INT-SUBSTRAT', qty: 180, why: 'Rempotage serre S03' },
  { day: 55, kind: 'out', sku: 'EMB-BARQ-250', qty: 14000, why: 'Conditionnement station (semaine 42)' },
  { day: 55, kind: 'out', sku: 'EMB-CART-EXP', qty: 1100, why: 'Conditionnement station (semaine 42)' },
  { day: 52, kind: 'in', sku: 'INT-NIT-K', qty: 800, cost: 4.05, lot: 'NK-2610-B', expiryDays: 540, ref: 'BR-2026-118' },
  { day: 50, kind: 'out', sku: 'INT-FONGI', qty: 12, why: 'Traitement préventif S01–S04' },
  { day: 45, kind: 'out', sku: 'EMB-PAL-EUR', qty: 22, why: 'Expédition export Rotterdam' },
  { day: 44, kind: 'in', sku: 'EMB-BARQ-250', qty: 40000, cost: 0.086, ref: 'BR-2026-124' },
  { day: 40, kind: 'out', sku: 'INT-ENG-NPK', qty: 300, why: 'Fertigation serres S03–S04' },
  { day: 38, kind: 'out', sku: 'EMB-BARQ-250', qty: 18000, why: 'Conditionnement station (semaine 45)' },
  { day: 38, kind: 'out', sku: 'EMB-CART-EXP', qty: 1300, why: 'Conditionnement station (semaine 45)' },
  { day: 36, kind: 'in', sku: 'INT-ENG-NPK', qty: 1000, cost: 3.25, lot: 'NPK-2611-C', expiryDays: 540, ref: 'BR-2026-131' },
  { day: 34, kind: 'out', sku: 'INT-BOURDON', qty: 8, why: 'Pose des ruches S01–S04' },
  { day: 30, kind: 'out', sku: 'EMB-PAL-EUR', qty: 18, why: 'Expédition export Marseille' },
  { day: 28, kind: 'in', sku: 'EMB-CART-EXP', qty: 2500, cost: 1.16, ref: 'BR-2026-140' },
  { day: 24, kind: 'out', sku: 'INT-NIT-K', qty: 260, why: 'Fertigation serres S01–S04' },
  { day: 21, kind: 'out', sku: 'EMB-BARQ-250', qty: 21000, why: 'Conditionnement station (semaine 48)' },
  { day: 21, kind: 'out', sku: 'EMB-CART-EXP', qty: 1500, why: 'Conditionnement station (semaine 48)' },
  { day: 18, kind: 'out', sku: 'EMB-ETQ-PAL', qty: 600, why: 'Étiquetage palettes export' },
  { day: 16, kind: 'in', sku: 'INT-BOURDON', qty: 12, cost: 148, lot: 'BRD-2612-02', expiryDays: 56, ref: 'BR-2026-152' },
  { day: 14, kind: 'out', sku: 'EMB-PAL-EUR', qty: 24, why: 'Expédition export Perpignan' },
  { day: 10, kind: 'out', sku: 'INT-ENG-NPK', qty: 350, why: 'Fertigation serres S01–S04' },
  { day: 9, kind: 'in', sku: 'EMB-BARQ-250', qty: 40000, cost: 0.087, ref: 'BR-2026-163' },
  { day: 7, kind: 'out', sku: 'EMB-BARQ-250', qty: 16000, why: 'Conditionnement station (semaine 50)' },
  { day: 7, kind: 'out', sku: 'EMB-CART-EXP', qty: 1100, why: 'Conditionnement station (semaine 50)' },
  { day: 6, kind: 'out', sku: 'EMB-FILM', qty: 22, why: 'Filmage palettes' },
  { day: 3, kind: 'out', sku: 'EMB-PAL-EUR', qty: 21, why: 'Expédition export Rotterdam' },
  { day: 2, kind: 'out', sku: 'INT-FONGI', qty: 9, why: 'Traitement S02 (registre phyto EasyAgri)' },
];

function daysAgo(n: number, hour = 9): Date {
  const t = new Date();
  t.setUTCHours(hour - 1, 0, 0, 0); // heure de Tunis (UTC+1)
  t.setUTCDate(t.getUTCDate() - n);
  return t;
}

async function main() {
  if (process.env.EASY_DEMO !== '1') throw new Error('Données fictives : lancez avec EASY_DEMO=1 (jamais sur le serveur de production).');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const prisma = app.get(PrismaService);
    const engine = app.get(InventoryEngine);
    const org = await prisma.organization.findUnique({ where: { slug: ZINA_SLUG } });
    if (!org) {
      console.log('Société Zina Fresh absente : lancez setup-zina avant les données fictives.');
      return;
    }
    if (await prisma.inventoryMovement.count({ where: { organizationId: org.id } })) {
      console.log('Le stock contient déjà des mouvements : rien à faire.');
      return;
    }
    const owner = await prisma.organizationMember.findFirst({ where: { organizationId: org.id }, orderBy: { createdAt: 'asc' } });

    await prisma.tx(async (tx) => {
      const categories = await tx.productCategory.findMany({ where: { organizationId: org.id } });
      for (const p of EXTRA_PRODUCTS) {
        if (await tx.product.findFirst({ where: { organizationId: org.id, sku: p.sku } })) continue;
        const { category, ...rest } = p;
        await tx.product.create({ data: { organizationId: org.id, ...rest, categoryId: categories.find((c) => c.name === category)?.id ?? null } });
      }
      const suppliers: Record<string, string> = {};
      for (const s of SUPPLIERS) {
        const row =
          (await tx.supplier.findFirst({ where: { organizationId: org.id, code: s.code } })) ??
          (await tx.supplier.create({ data: { organizationId: org.id, ...s, isDemo: true, notes: 'Fournisseur fictif (essai en ligne).' } }));
        suppliers[s.code] = row.id;
      }
      for (const [sku, s] of Object.entries(SETTINGS)) {
        await tx.product.updateMany({
          where: { organizationId: org.id, sku },
          data: { purchasePrice: s.price, minStock: s.min, preferredSupplierId: suppliers[s.supplier] },
        });
      }
    });

    const products = new Map((await prisma.product.findMany({ where: { organizationId: org.id } })).map((p) => [p.sku, p]));
    const warehouses = new Map((await prisma.warehouse.findMany({ where: { organizationId: org.id } })).map((w) => [w.code, w]));
    const supplierName = (sku: string) => SUPPLIERS.find((s) => s.code === SETTINGS[sku]!.supplier)!.name;

    let ins = 0;
    let outs = 0;
    for (const step of [...STEPS].sort((a, b) => b.day - a.day)) {
      const product = products.get(step.sku);
      const warehouse = warehouses.get(SETTINGS[step.sku]!.warehouse);
      if (!product || !warehouse) throw new Error(`Article ${step.sku} ou son dépôt introuvable : lancez setup-zina d'abord.`);
      const occurredAt = daysAgo(step.day, step.kind === 'in' ? 9 : 15);
      await prisma.tx((tx) =>
        step.kind === 'in'
          ? engine.apply(tx, {
              organizationId: org.id,
              userId: owner?.userId ?? null,
              productId: product.id,
              warehouseId: warehouse.id,
              type: 'RECEIPT',
              quantity: step.qty,
              unitCost: step.cost,
              lotNumber: step.lot ?? null,
              expiryDate: step.expiryDays ? new Date(occurredAt.getTime() + step.expiryDays * 86_400_000) : null,
              reason: `Réception ${supplierName(step.sku)}`,
              note: `Bon de réception ${step.ref}`, // referenceId attend l'identifiant d'un document EasyStock
              occurredAt,
            })
          : engine.apply(tx, {
              organizationId: org.id,
              userId: owner?.userId ?? null,
              productId: product.id,
              warehouseId: warehouse.id,
              type: 'ADJUSTMENT_OUT',
              quantity: step.qty,
              reason: step.why,
              occurredAt,
            }),
      );
      if (step.kind === 'in') ins++;
      else outs++;
    }
    console.log(`Démonstration EasyStock prête : ${SUPPLIERS.length} fournisseurs fictifs, ${ins} réceptions, ${outs} consommations.`);
  } finally {
    await app.close();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
