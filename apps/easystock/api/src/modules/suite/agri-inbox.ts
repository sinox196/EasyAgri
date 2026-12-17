import type { agriHarvestLotReceived, agriLotStatusChanged, DeliveredEvent, PayloadOf } from '@easy/contracts';
import { d, Decimal } from '@easy/shared';
import type { Tx } from '../../prisma/prisma.service';
import type { InventoryEngine } from '../inventory/inventory.engine';

/** Fresh cherry tomatoes kept this many days after harvest when the product requires an expiry date. */
const SHELF_LIFE_DAYS = 10;

/**
 * Harvest lots coming from EasyAgri (through EasyHub):
 * - `agri.harvest.lot.received`: the raw lot enters the station warehouse (RECEIPT at zero cost: own
 *   production is not a purchase, so EasyCompta records nothing for it). A lot that is not RELEASED
 *   enters blocked.
 * - `agri.lot.status_changed`: release unblocks what EasyStock blocked for the lot; block or recall
 *   blocks what is left of it. Finished lots unknown to EasyStock (descendants packed at the station)
 *   are skipped.
 *
 * A missing company, warehouse or product makes the event FAILED with a message saying what to create;
 * it is replayed from the link screen once fixed. Nothing is ever created implicitly.
 */
export class AgriInbox {
  constructor(private readonly engine: InventoryEngine) {}

  private async organizationId(tx: Tx, companyId: string) {
    const org = await tx.organization.findUnique({ where: { slug: companyId }, select: { id: true } });
    if (!org) throw new Error(`Société « ${companyId} » inconnue d’EasyStock`);
    return org.id;
  }

  async lotReceived(tx: Tx, ev: DeliveredEvent) {
    const p = ev.payload as PayloadOf<typeof agriHarvestLotReceived>;
    const organizationId = await this.organizationId(tx, ev.companyId);
    if (await tx.agriLotLink.findUnique({ where: { organizationId_lotCode: { organizationId, lotCode: p.lotCode } } })) return; // déjà reçu
    const warehouse = await tx.warehouse.findFirst({ where: { organizationId, code: p.warehouseCode }, select: { id: true } });
    if (!warehouse) throw new Error(`Dépôt « ${p.warehouseCode} » absent d’EasyStock : créez-le puis rejouez l’événement`);
    const product = await tx.product.findFirst({ where: { organizationId, sku: p.sku }, select: { id: true, hasExpiry: true } });
    if (!product) throw new Error(`Article « ${p.sku} » absent d’EasyStock : créez-le puis rejouez l’événement`);
    const harvestedOn = new Date(`${p.harvestedOn}T00:00:00Z`);
    const expiryDate = product.hasExpiry ? new Date(harvestedOn.getTime() + SHELF_LIFE_DAYS * 86_400_000) : null;
    await this.engine.apply(tx, {
      organizationId,
      productId: product.id,
      warehouseId: warehouse.id,
      type: 'RECEIPT',
      quantity: p.netKg,
      unitCost: 0,
      lotNumber: p.lotCode,
      expiryDate,
      reason: 'Récolte reçue d’EasyAgri',
      note: `Serre ${p.greenhouse} · ${p.variety} · récolté le ${p.harvestedOn}`,
      referenceType: 'AGRI_LOT',
      occurredAt: new Date(ev.occurredAt),
    });
    let blocked = new Decimal(0);
    if (p.status !== 'RELEASED') {
      const reason = p.status === 'PROVISIONAL' ? 'Lot en attente de libération qualité (EasyAgri)' : 'Lot bloqué par la qualité (EasyAgri)';
      blocked = await this.block(tx, organizationId, product.id, warehouse.id, d(p.netKg), p.lotCode, reason, ev.occurredAt);
    }
    await tx.agriLotLink.create({
      data: { organizationId, lotCode: p.lotCode, productId: product.id, warehouseId: warehouse.id, quantity: p.netKg, blocked: blocked.toFixed(3), status: p.status, harvestedOn },
    });
  }

  async lotStatus(tx: Tx, ev: DeliveredEvent) {
    const p = ev.payload as PayloadOf<typeof agriLotStatusChanged>;
    const organizationId = await this.organizationId(tx, ev.companyId);
    for (const lotCode of [p.lotCode, ...p.descendantLotCodes]) {
      const link = await tx.agriLotLink.findUnique({ where: { organizationId_lotCode: { organizationId, lotCode } } });
      if (!link) continue;
      let blocked = d(link.blocked);
      if (p.status === 'RELEASED') {
        if (blocked.gt(0)) {
          const balance = await tx.inventoryBalance.findUnique({ where: { productId_warehouseId: { productId: link.productId, warehouseId: link.warehouseId } } });
          const qty = Decimal.min(blocked, d(balance?.quantityBlocked ?? 0));
          if (qty.gt(0))
            await this.engine.apply(tx, {
              organizationId,
              productId: link.productId,
              warehouseId: link.warehouseId,
              type: 'UNBLOCK',
              quantity: qty,
              lotNumber: lotCode,
              reason: `Lot libéré par la qualité (EasyAgri) : ${p.reason}`,
              referenceType: 'AGRI_LOT',
              occurredAt: new Date(ev.occurredAt),
            });
          blocked = new Decimal(0);
        }
      } else {
        // Ce qui reste du lot (les ventes FEFO ont pu en consommer une partie) et qui n'est pas déjà bloqué.
        const lot = await tx.inventoryLot.findUnique({ where: { productId_warehouseId_lotNumber: { productId: link.productId, warehouseId: link.warehouseId, lotNumber: lotCode } } });
        const remaining = lot ? d(lot.quantity) : d(link.quantity);
        const target = remaining.minus(blocked);
        if (target.gt(0)) {
          const reason = `${p.status === 'RECALLED' ? 'Lot rappelé' : 'Lot bloqué'} par la qualité (EasyAgri) : ${p.reason}`;
          blocked = blocked.plus(await this.block(tx, organizationId, link.productId, link.warehouseId, target, lotCode, reason, ev.occurredAt));
        }
      }
      await tx.agriLotLink.update({
        where: { organizationId_lotCode: { organizationId, lotCode } },
        data: { status: p.status, blocked: blocked.toFixed(3) },
      });
    }
  }

  /** Blocks up to `wanted` (never more than what is available); returns what was blocked. */
  private async block(tx: Tx, organizationId: string, productId: string, warehouseId: string, wanted: Decimal, lotCode: string, reason: string, occurredAt: string) {
    const b = await tx.inventoryBalance.findUnique({ where: { productId_warehouseId: { productId, warehouseId } } });
    const available = b ? d(b.quantityOnHand).minus(d(b.quantityReserved)).minus(d(b.quantityBlocked)) : new Decimal(0);
    const qty = Decimal.min(wanted, available);
    if (qty.lte(0)) return new Decimal(0);
    await this.engine.apply(tx, { organizationId, productId, warehouseId, type: 'BLOCK', quantity: qty, lotNumber: lotCode, reason, referenceType: 'AGRI_LOT', occurredAt: new Date(occurredAt) });
    return qty;
  }
}
