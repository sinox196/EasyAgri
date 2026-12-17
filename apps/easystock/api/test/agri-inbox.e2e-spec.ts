import type { AddressInfo } from 'net';
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { HubClient } from '@easy/contracts';
import { buildApp, createPool, migrate, parseKeys } from '@easy/hub';
import { HubInboxService } from '../src/modules/suite/hub-inbox.service';
import { API, createOrg, createProduct, createTestApp, OrgSession, stockOf, TestApp } from './helpers';

/**
 * Harvest lots from EasyAgri, through a real EasyHub: a lot enters the station warehouse at zero cost,
 * enters blocked while quality has not released it, and follows later release / block / recall
 * decisions. Missing warehouse or product: the event fails, then is replayed once the data exists.
 */
const STOCK_KEY = 'stock-key-agri-e2e-0123456789ab';
const AGRI_KEY = 'agri-key-agri-e2e-0123456789abc';

describe('Easy Suite: EasyAgri lots → EasyStock', () => {
  let t: TestApp;
  let org: OrgSession;
  let slug: string;
  let whCode: string;
  let product: { id: string; sku: string };
  let inbox: HubInboxService;
  let hub: Awaited<ReturnType<typeof startHub>>;
  const cycleId = randomUUID();

  async function startHub() {
    const url = process.env.DATABASE_URL!.replace(/\?.*$/, '');
    const schema = `hub_agri_e2e_${Date.now()}`;
    const admin = new Pool({ connectionString: url, max: 1 });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const pool = createPool(url, { options: `-c search_path=${schema}` });
    await migrate(pool);
    const app = buildApp(
      { port: 0, host: '127.0.0.1', databaseUrl: url, keys: parseKeys(`easystock=${STOCK_KEY},easyagri=${AGRI_KEY}`), pullLimitMax: 500 },
      pool,
      { logger: false },
    );
    await app.listen({ port: 0, host: '127.0.0.1' });
    const baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    return {
      stock: new HubClient({ baseUrl, apiKey: STOCK_KEY }),
      agri: new HubClient({ baseUrl, apiKey: AGRI_KEY }),
      close: async () => {
        await app.close();
        await pool.end();
        await admin.query(`DROP SCHEMA ${schema} CASCADE`);
        await admin.end();
      },
    };
  }

  const envelope = (topic: string, subject: string, payload: Record<string, unknown>) => ({
    eventId: randomUUID(),
    topic,
    version: 1,
    source: 'easyagri' as const,
    companyId: slug,
    subject,
    occurredAt: new Date().toISOString(),
    payload,
  });
  const lot = (lotCode: string, netKg: string, status: string, o: { sku?: string; warehouseCode?: string } = {}) =>
    envelope('agri.harvest.lot.received', `lot:${lotCode}`, {
      lotCode,
      cycleId,
      greenhouse: 'S01',
      variety: 'Cherry rouge',
      sku: o.sku ?? product.sku,
      netKg,
      crates: 10,
      harvestedOn: '2026-12-15',
      warehouseCode: o.warehouseCode ?? whCode,
      status,
    });
  const status = (lotCode: string, s: string, descendantLotCodes: string[] = []) =>
    envelope('agri.lot.status_changed', `lot:${lotCode}`, { lotCode, status: s, reason: 'contrôle qualité', descendantLotCodes });

  beforeAll(async () => {
    t = await createTestApp();
    org = await createOrg(t, 'Zina Agri Lots');
    slug = (await t.prisma.organization.findUniqueOrThrow({ where: { id: org.orgId } })).slug;
    whCode = (await t.prisma.warehouse.findUniqueOrThrow({ where: { id: org.warehouseId } })).code;
    product = await createProduct(t, org, { name: 'Tomate cerise vrac', baseUnit: 'kg', allowFractionalQty: true, tracking: 'LOT', hasExpiry: true, purchasePrice: '0' });
    inbox = t.app.get(HubInboxService);
    hub = await startHub();
    inbox.configure(hub.stock);
  });

  afterAll(async () => {
    inbox.configure(undefined);
    await hub.close();
    await t.close();
  });

  it('receives released and provisional lots; missing product or warehouse fails without blocking the queue', async () => {
    await hub.agri.publish([
      lot('R-A', '100.000', 'RELEASED'),
      lot('R-B', '50.500', 'PROVISIONAL'),
      lot('R-C', '20.000', 'RELEASED', { sku: 'TC-GRAPPE-E2E' }),
      lot('R-D', '10.000', 'RELEASED', { warehouseCode: 'STATION-E2E' }),
    ]);
    const r = await inbox.drain();
    expect(r).toMatchObject({ applied: 2, failed: 2 });
    expect(await stockOf(t, org, product.id)).toMatchObject({ onHand: 150.5, blocked: 50.5 });

    const receipts = await t.prisma.inventoryMovement.findMany({ where: { productId: product.id, type: 'RECEIPT' }, orderBy: { createdAt: 'asc' } });
    expect(receipts).toHaveLength(2);
    // Own production: zero cost, so EasyCompta records nothing for it.
    expect(receipts.every((m) => Number(m.totalCost) === 0 && m.referenceType === 'AGRI_LOT')).toBe(true);
    const lots = await t.prisma.inventoryLot.findMany({ where: { productId: product.id }, orderBy: { lotNumber: 'asc' } });
    expect(lots.map((l) => [l.lotNumber, Number(l.quantity), l.expiryDate?.toISOString().slice(0, 10)])).toEqual([
      ['R-A', 100, '2026-12-25'],
      ['R-B', 50.5, '2026-12-25'],
    ]);
    const posted = await t.prisma.outboxEvent.findMany({ where: { organizationId: org.orgId, topic: 'stock.movement.posted' } });
    expect(posted.map((e) => (e.payload as { type: string }).type).sort()).toEqual(['BLOCK', 'RECEIPT', 'RECEIPT']);

    const failed = await t.prisma.inboxEvent.findMany({ where: { status: 'FAILED' }, orderBy: { seq: 'asc' } });
    expect(failed.map((f) => f.error)).toEqual([
      expect.stringContaining('Article « TC-GRAPPE-E2E » absent'),
      expect.stringContaining('Dépôt « STATION-E2E » absent'),
    ]);
  });

  it('follows quality decisions without blocking twice', async () => {
    await hub.agri.publish([status('R-B', 'RELEASED'), status('R-A', 'BLOCKED'), status('R-A', 'RECALLED', ['F-UNKNOWN-1'])]);
    expect(await inbox.drain()).toMatchObject({ applied: 3, failed: 0 });
    expect(await stockOf(t, org, product.id)).toMatchObject({ onHand: 150.5, blocked: 100 });
    expect(await t.prisma.agriLotLink.findMany({ where: { organizationId: org.orgId }, orderBy: { lotCode: 'asc' } })).toEqual([
      expect.objectContaining({ lotCode: 'R-A', status: 'RECALLED' }),
      expect.objectContaining({ lotCode: 'R-B', status: 'RELEASED' }),
    ]);

    await hub.agri.publish([status('R-A', 'RELEASED')]);
    await inbox.drain();
    expect(await stockOf(t, org, product.id)).toMatchObject({ onHand: 150.5, blocked: 0 });
  });

  it('ignores a lot already received, and replays failures once the product exists', async () => {
    await hub.agri.publish([lot('R-A', '100.000', 'RELEASED')]);
    await inbox.drain();
    expect((await stockOf(t, org, product.id)).onHand).toBe(150.5);

    const grappe = await createProduct(t, org, { name: 'Tomate cerise grappe', sku: 'TC-GRAPPE-E2E', baseUnit: 'kg', allowFractionalQty: true });
    const res = await t.http().post(`${API}/suite/retry`).set(org.h).expect(200);
    expect(res.body).toMatchObject({ applied: 1, failed: 1 });
    expect((await stockOf(t, org, grappe.id)).onHand).toBe(20);

    const st = await t.http().get(`${API}/suite/status`).set(org.h).expect(200);
    expect(st.body.receives).toEqual(expect.arrayContaining(['agri.harvest.lot.received', 'agri.lot.status_changed']));
    expect(st.body.inbox).toMatchObject({ failed: 1 });
  });
});
