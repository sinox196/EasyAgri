import { ImportRegistry, Issue, issue, LineError } from '@easy/import-kit';
import { Prisma } from '@prisma/client';
import { AppError } from '../../common/errors';
import { TenantContext } from '../../common/context';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { InventoryEngine } from '../inventory/inventory.engine';
import { OrganizationsService } from '../organizations/organizations.service';

type S = string | null;
const SKU_RE = /^[A-Z0-9._\-/]+$/;
const BARCODE_RE = /^[A-Za-z0-9\-.]{4,64}$/;
/** Unités vendues au poids ou au volume : quantités à virgule permises par défaut. */
const FRACTIONAL_UNITS = ['kg', 'g', 't', 'l', 'ml', 'm', 'm2', 'm3'];

/** Les imports se font d'un bloc : tout ou rien, avec un délai adapté aux gros fichiers. */
function bulk<T>(prisma: PrismaService, fn: (tx: Tx) => Promise<T>) {
  return prisma.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 300_000, maxWait: 10_000 });
}

export function stockImports(prisma: PrismaService, engine: InventoryEngine, orgs: OrganizationsService): ImportRegistry<TenantContext> {
  const reg = new ImportRegistry<TenantContext>('EasyStock');

  reg.register({
    spec: {
      kind: 'produits',
      title: 'Articles',
      description: 'Le catalogue : produits finis, emballages, intrants. Les codes articles sont communs à toute la suite (TC-VRAC, TC-BARQ-250…).',
      key: 'sku',
      columns: [
        { key: 'sku', header: 'Code article', type: 'code', required: true, maxLength: 64, example: 'CART-EXP', aliases: ['SKU', 'Référence', 'Code'] },
        { key: 'name', header: 'Désignation', type: 'text', required: true, maxLength: 200, example: 'Carton export 5 kg', aliases: ['Nom', 'Libellé'] },
        { key: 'barcode', header: 'Code-barres', type: 'text', maxLength: 64, help: 'Format Texte pour garder les zéros du début.' },
        { key: 'category', header: 'Catégorie', type: 'text', maxLength: 80, example: 'Emballages', help: 'Créée si elle n’existe pas.' },
        { key: 'brand', header: 'Marque', type: 'text', maxLength: 80 },
        { key: 'baseUnit', header: 'Unité', type: 'text', maxLength: 20, example: 'pc', help: 'pc, kg, l, carton… Vide = pc.' },
        { key: 'fractional', header: 'Quantités à virgule', type: 'bool', help: 'Vide = oui pour kg, g, l…, non sinon.' },
        { key: 'purchasePrice', header: 'Prix d’achat', type: 'decimal', decimals: 3, min: 0, example: '1.850', aliases: ["Prix d'achat", 'PA'] },
        { key: 'salePrice', header: 'Prix de vente', type: 'decimal', decimals: 3, min: 0, aliases: ['PV'] },
        { key: 'taxRate', header: 'TVA %', type: 'decimal', decimals: 2, min: 0, max: 100, example: '19', help: 'Vide = 19.', aliases: ['TVA'] },
        { key: 'minStock', header: 'Stock mini', type: 'decimal', decimals: 3, min: 0, example: '500' },
        { key: 'maxStock', header: 'Stock maxi', type: 'decimal', decimals: 3, min: 0 },
        { key: 'lots', header: 'Suivi par lot', type: 'bool', example: 'non', help: 'oui pour les produits suivis par lot (traçabilité).' },
        { key: 'hasExpiry', header: 'Date de péremption', type: 'bool', example: 'non', help: 'oui si chaque lot a une date de péremption (suppose le suivi par lot).' },
      ],
    },
    check: async (lines, ctx) => {
      const out: Issue[] = [];
      const codes = lines.filter((l) => l.data.barcode).map((l) => String(l.data.barcode));
      const taken = new Map(
        (await prisma.productBarcode.findMany({ where: { organizationId: ctx.organizationId, code: { in: codes } }, include: { product: { select: { sku: true } } } })).map((b) => [b.code, b.product.sku]),
      );
      const inFile = new Map<string, number>();
      for (const { line, data: d } of lines) {
        if (!SKU_RE.test(d.sku as string)) out.push(issue(line, 'Code article', 'lettres, chiffres et . _ - / uniquement', d.sku));
        if (String(d.name).length < 2) out.push(issue(line, 'Désignation', '2 caractères au moins', d.name));
        if (d.hasExpiry && d.lots === false) out.push(issue(line, 'Date de péremption', 'suppose le suivi par lot'));
        if (d.minStock && d.maxStock && Number(d.maxStock) < Number(d.minStock)) out.push(issue(line, 'Stock maxi', 'inférieur au stock mini', d.maxStock));
        if (d.barcode) {
          const code = String(d.barcode);
          if (!BARCODE_RE.test(code)) out.push(issue(line, 'Code-barres', '4 à 64 lettres ou chiffres', code));
          const owner = taken.get(code);
          if (owner && owner !== d.sku) out.push(issue(line, 'Code-barres', `déjà utilisé par l’article ${owner}`, code));
          if (inFile.has(code)) out.push(issue(line, 'Code-barres', `en double : déjà ligne ${inFile.get(code)}`, code));
          else inFile.set(code, line);
        }
      }
      return out;
    },
    commit: (lines, ctx) =>
      bulk(prisma, async (tx) => {
        const org = ctx.organizationId;
        const categories = new Map((await tx.productCategory.findMany({ where: { organizationId: org } })).map((c) => [c.name.toLowerCase(), c.id]));
        let created = 0, updated = 0;
        for (const { line, data: d } of lines) {
          let categoryId: string | null = null;
          if (d.category) {
            const name = d.category as string;
            categoryId = categories.get(name.toLowerCase()) ?? null;
            if (!categoryId) {
              categoryId = (await tx.productCategory.create({ data: { organizationId: org, name } })).id;
              categories.set(name.toLowerCase(), categoryId);
            }
          }
          const unit = (d.baseUnit as S) ?? 'pc';
          const lots = (d.lots as boolean | null) ?? !!d.hasExpiry;
          const fields = {
            name: d.name as string,
            brand: (d.brand as S) ?? null,
            baseUnit: unit,
            allowFractionalQty: (d.fractional as boolean | null) ?? FRACTIONAL_UNITS.includes(unit.toLowerCase()),
            purchasePrice: (d.purchasePrice as S) ?? '0',
            salePrice: (d.salePrice as S) ?? '0',
            taxRate: (d.taxRate as S) ?? '19',
            minStock: (d.minStock as S) ?? '0',
            maxStock: (d.maxStock as S) ?? null,
            tracking: lots ? ('LOT' as const) : ('NONE' as const),
            hasExpiry: !!d.hasExpiry,
            categoryId,
          };
          const sku = d.sku as string;
          const existing = await tx.product.findUnique({ where: { organizationId_sku: { organizationId: org, sku } } });
          let productId: string;
          if (existing) {
            await tx.product.update({ where: { id: existing.id }, data: { ...fields, version: { increment: 1 } } });
            productId = existing.id;
            updated++;
          } else {
            try {
              await orgs.assertQuota(org, 'products', tx);
            } catch (e) {
              if (e instanceof AppError) throw new LineError(line, 'nombre maximal d’articles de l’abonnement atteint');
              throw e;
            }
            productId = (await tx.product.create({ data: { ...fields, organizationId: org, sku, averageCost: fields.purchasePrice } })).id;
            created++;
          }
          if (d.barcode) {
            const code = String(d.barcode);
            const b = await tx.productBarcode.findUnique({ where: { organizationId_code: { organizationId: org, code } } });
            if (!b) await tx.productBarcode.create({ data: { organizationId: org, productId, code, isPrimary: !(await tx.productBarcode.count({ where: { productId } })) } });
          }
        }
        return { created, updated };
      }),
  });

  reg.register({
    spec: {
      kind: 'fournisseurs',
      title: 'Fournisseurs',
      description: 'Fournisseurs d’emballages, de plants, d’engrais… avec leurs délais. Le code fournisseur sert de clé : réimporter met à jour.',
      key: 'code',
      columns: [
        { key: 'code', header: 'Code fournisseur', type: 'code', required: true, maxLength: 30, example: 'SOTEMBAL', aliases: ['Code'] },
        { key: 'name', header: 'Nom', type: 'text', required: true, maxLength: 160, example: 'Sotembal SARL', aliases: ['Raison sociale'] },
        { key: 'contactName', header: 'Contact', type: 'text', maxLength: 120 },
        { key: 'phone', header: 'Téléphone', type: 'text', maxLength: 40, example: '+216 71 000 000' },
        { key: 'email', header: 'E-mail', type: 'email', maxLength: 254, aliases: ['Email', 'Mail'] },
        { key: 'address', header: 'Adresse', type: 'text', maxLength: 240 },
        { key: 'city', header: 'Ville', type: 'text', maxLength: 80, example: 'Sfax' },
        { key: 'taxId', header: 'Matricule fiscal', type: 'text', maxLength: 40, example: '1234567/A/M/000' },
        { key: 'paymentTermsDays', header: 'Délai de paiement (jours)', type: 'int', min: 0, max: 365, example: '60', aliases: ['Délai de paiement'] },
        { key: 'leadTimeDays', header: 'Délai de livraison (jours)', type: 'int', min: 0, max: 365, example: '7', help: 'Vide = 7.', aliases: ['Délai de livraison'] },
        { key: 'isActive', header: 'Actif', type: 'bool', help: 'Vide = oui.' },
      ],
    },
    check: async (lines) => lines.filter((l) => String(l.data.name).length < 2).map((l) => issue(l.line, 'Nom', '2 caractères au moins', l.data.name)),
    commit: (lines, ctx) =>
      bulk(prisma, async (tx) => {
        const org = ctx.organizationId;
        const all = await tx.supplier.findMany({ where: { organizationId: org } });
        let created = 0, updated = 0;
        for (const { data: d } of lines) {
          const code = d.code as string;
          const values = {
            code,
            name: d.name as string,
            contactName: (d.contactName as S) ?? null,
            phone: (d.phone as S) ?? null,
            email: (d.email as S) ?? null,
            address: (d.address as S) ?? null,
            city: (d.city as S) ?? null,
            taxId: (d.taxId as S) ?? null,
            paymentTermsDays: (d.paymentTermsDays as number | null) ?? 0,
            leadTimeDays: (d.leadTimeDays as number | null) ?? 7,
            isActive: (d.isActive as boolean | null) ?? true,
          };
          // Même code, ou à défaut même nom sans code : c'est le même fournisseur.
          const same =
            all.find((s) => s.code?.toUpperCase() === code) ?? all.find((s) => !s.code && s.name.trim().toLowerCase() === values.name.toLowerCase());
          if (same) {
            await tx.supplier.update({ where: { id: same.id }, data: values });
            updated++;
          } else {
            all.push(await tx.supplier.create({ data: { ...values, organizationId: org } }));
            created++;
          }
        }
        return { created, updated };
      }),
  });

  reg.register({
    spec: {
      kind: 'stock-initial',
      title: 'Stock initial',
      description:
        'Les quantités en stock le jour de la bascule, par dépôt (et par lot pour les articles suivis par lot), avec leur coût. Chaque ligne devient un mouvement « Stock initial » ; EasyCompta en reçoit la valeur.',
      after: ['produits'],
      columns: [
        { key: 'sku', header: 'Code article', type: 'code', required: true, maxLength: 64, example: 'CART-EXP' },
        { key: 'warehouse', header: 'Dépôt', type: 'code', required: true, maxLength: 30, example: 'STATION', help: 'Code du dépôt dans EasyStock.' },
        { key: 'quantity', header: 'Quantité', type: 'decimal', decimals: 3, required: true, min: 0, example: '800' },
        { key: 'unitCost', header: 'Coût unitaire', type: 'decimal', decimals: 3, min: 0, example: '1.850', help: 'Vide = prix d’achat de l’article.' },
        { key: 'lotNumber', header: 'N° lot', type: 'text', maxLength: 60, help: 'Obligatoire pour un article suivi par lot.' },
        { key: 'expiryDate', header: 'Date de péremption', type: 'date', help: 'Obligatoire pour un article avec date de péremption.' },
      ],
    },
    check: async (lines, ctx) => {
      const org = ctx.organizationId;
      const products = new Map((await prisma.product.findMany({ where: { organizationId: org, sku: { in: lines.map((l) => l.data.sku as string) } } })).map((p) => [p.sku, p]));
      const warehouses = new Map((await prisma.warehouse.findMany({ where: { organizationId: org } })).map((w) => [w.code.toUpperCase(), w]));
      const stocked = await prisma.inventoryBalance.findMany({ where: { organizationId: org, quantityOnHand: { not: 0 } }, select: { productId: true, warehouseId: true } });
      const hasStock = new Set(stocked.map((b) => `${b.productId}|${b.warehouseId}`));
      const out: Issue[] = [];
      const seen = new Map<string, number>();
      for (const { line, data: d } of lines) {
        const p = products.get(d.sku as string);
        const w = warehouses.get(d.warehouse as string);
        if (!p) out.push(issue(line, 'Code article', 'article inconnu : importez d’abord les articles', d.sku));
        if (!w) out.push(issue(line, 'Dépôt', `dépôt inconnu (dépôts : ${[...warehouses.keys()].join(', ') || 'aucun'})`, d.warehouse));
        else if (!w.isActive) out.push(issue(line, 'Dépôt', 'dépôt désactivé', d.warehouse));
        if (!(Number(d.quantity) > 0)) out.push(issue(line, 'Quantité', 'quantité positive attendue', d.quantity));
        if (p && !p.allowFractionalQty && !Number.isInteger(Number(d.quantity))) out.push(issue(line, 'Quantité', `l’article se compte en ${p.baseUnit} entiers`, d.quantity));
        if (p?.tracking === 'LOT' && !d.lotNumber) out.push(issue(line, 'N° lot', 'obligatoire : article suivi par lot'));
        if (p?.tracking === 'LOT' && p.hasExpiry && !d.expiryDate) out.push(issue(line, 'Date de péremption', 'obligatoire pour cet article'));
        if (p && w && hasStock.has(`${p.id}|${w.id}`))
          out.push(issue(line, 'Quantité', `l’article a déjà du stock dans le dépôt ${w.code} : le stock initial ne se reprend qu’une fois (corrigez ensuite par un inventaire)`));
        const k = `${d.sku}|${d.warehouse}|${d.lotNumber ?? ''}`;
        if (seen.has(k)) out.push(issue(line, 'N° lot', `même article, dépôt et lot que la ligne ${seen.get(k)}`));
        else seen.set(k, line);
      }
      return out;
    },
    commit: (lines, ctx) =>
      bulk(prisma, async (tx) => {
        const org = ctx.organizationId;
        const products = new Map((await tx.product.findMany({ where: { organizationId: org, sku: { in: lines.map((l) => l.data.sku as string) } } })).map((p) => [p.sku, p]));
        const warehouses = new Map((await tx.warehouse.findMany({ where: { organizationId: org } })).map((w) => [w.code.toUpperCase(), w.id]));
        const settings = await engine.orgSettings(tx, org);
        let value = 0;
        for (const { line, data: d } of lines) {
          const p = products.get(d.sku as string)!;
          const unitCost = (d.unitCost as S) ?? p.purchasePrice.toFixed(3);
          try {
            await engine.apply(
              tx,
              {
                organizationId: org,
                userId: ctx.userId,
                productId: p.id,
                warehouseId: warehouses.get(d.warehouse as string)!,
                type: 'OPENING',
                quantity: d.quantity as string,
                unitCost,
                note: 'Stock initial repris de l’ancien logiciel',
                referenceType: 'MIGRATION',
                lotNumber: p.tracking === 'LOT' ? (d.lotNumber as string) : null,
                expiryDate: d.expiryDate ? new Date(`${d.expiryDate}T00:00:00Z`) : null,
              },
              settings,
            );
          } catch (e) {
            if (e instanceof AppError) throw new LineError(line, `mouvement refusé (${e.code})`);
            throw e;
          }
          value += Number(d.quantity) * Number(unitCost);
        }
        return {
          created: lines.length,
          notes: [
            `Valeur du stock initial : ${value.toFixed(3)} ${settings.currency}.`,
            'EasyCompta reçoit cette valeur par EasyHub : ne la ressaisissez pas dans les à-nouveaux (comptes de stock 3x).',
          ],
        };
      }),
  });

  return reg;
}
