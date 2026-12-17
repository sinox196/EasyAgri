import type { AddressInfo } from 'net';
import { Pool } from 'pg';
import { HubClient } from '@easy/contracts';
import { buildApp, createPool, migrate, parseKeys } from '@easy/hub';
import { resetEnvCache } from '../src/config/env';
import { HubRelayService } from '../src/modules/suite/hub-relay.service';
import { adjust, API, createOrg, createProduct, createTestApp, OrgSession, TestApp } from './helpers';

/**
 * Easy Suite link, end to end: a stock movement in EasyStock is written to the outbox in
 * the same transaction, relayed to a real EasyHub (in-process, same PostgreSQL), and read
 * by EasyCompta with its own key.
 */
const STOCK_KEY = 'stock-key-e2e-0123456789abcdef';
const COMPTA_KEY = 'compta-key-e2e-0123456789abcdef';

describe('Easy Suite: outbox → EasyHub → other applications', () => {
  let t: TestApp;
  let org: OrgSession;
  let relay: HubRelayService;
  let hub: Awaited<ReturnType<typeof startHub>>;

  async function startHub() {
    const url = process.env.DATABASE_URL!.replace(/\?.*$/, '');
    const schema = `hub_e2e_${Date.now()}`;
    const admin = new Pool({ connectionString: url, max: 1 });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const pool = createPool(url, { options: `-c search_path=${schema}` });
    await migrate(pool);
    const app = buildApp(
      { port: 0, host: '127.0.0.1', databaseUrl: url, keys: parseKeys(`easystock=${STOCK_KEY},easycompta=${COMPTA_KEY}`), pullLimitMax: 500 },
      pool,
      { logger: false },
    );
    await app.listen({ port: 0, host: '127.0.0.1' });
    const baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    return {
      baseUrl,
      compta: new HubClient({ baseUrl, apiKey: COMPTA_KEY }),
      close: async () => {
        await app.close();
        await pool.end();
        await admin.query(`DROP SCHEMA ${schema} CASCADE`);
        await admin.end();
      },
    };
  }

  const outbox = (organizationId = org.orgId) => t.prisma.outboxEvent.findMany({ where: { organizationId }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    t = await createTestApp();
    org = await createOrg(t, 'Zina Suite');
    relay = t.app.get(HubRelayService);
    hub = await startHub();
  });

  afterAll(async () => {
    relay.configure(undefined);
    await hub.close();
    await t.close();
  });

  it('writes a stock.movement.posted event in the same transaction as the movement', async () => {
    const p = await createProduct(t, org, { name: 'Barquette 250 g', baseUnit: 'pc' });
    await adjust(t, org, p.id, '3600', 'IN', '0.12').expect(201);

    const events = await outbox();
    expect(events).toHaveLength(1);
    const [e] = events;
    const movement = await t.prisma.inventoryMovement.findFirstOrThrow({ where: { productId: p.id } });
    const wh = await t.prisma.warehouse.findUniqueOrThrow({ where: { id: org.warehouseId } });
    expect(e).toMatchObject({ topic: 'stock.movement.posted', version: 1, status: 'PENDING', subject: `movement:${movement.id}`, actorId: org.userId });
    expect(e.payload).toMatchObject({
      movementId: movement.id,
      type: 'ADJUSTMENT_IN',
      sku: p.sku,
      productName: 'Barquette 250 g',
      warehouseCode: wh.code,
      quantity: '3600.000',
      unitCost: '0.120000',
      totalCost: '432.000',
      currency: 'TND',
      balanceAfter: '3600.000',
      lotNumber: null,
    });
  });

  it('writes nothing when the stock operation is refused (no event for stock that does not exist)', async () => {
    const before = (await outbox()).length;
    const p = await createProduct(t, org);
    await adjust(t, org, p.id, '1', 'OUT').expect(422);
    expect(await outbox()).toHaveLength(before);
  });

  it('emits one event per lot when an exit is split FEFO across lots', async () => {
    const p = await createProduct(t, org, { name: 'Tomate cerise — lot fini', baseUnit: 'kg', tracking: 'LOT', hasExpiry: true });
    await t.http().post(`${API}/inventory/adjustments`).set(org.h)
      .send({ productId: p.id, warehouseId: org.warehouseId, direction: 'IN', quantity: '450', unitCost: '2.7', reason: 'CORRECTION', lotNumber: 'C17', expiryDate: '2026-12-24' }).expect(201);
    await t.http().post(`${API}/inventory/adjustments`).set(org.h)
      .send({ productId: p.id, warehouseId: org.warehouseId, direction: 'IN', quantity: '450', unitCost: '2.7', reason: 'CORRECTION', lotNumber: 'C18', expiryDate: '2026-12-26' }).expect(201);
    await adjust(t, org, p.id, '500', 'OUT').expect(201);

    const exits = (await outbox()).map((e) => e.payload as Record<string, unknown>).filter((x) => x.productId === p.id && x.type === 'ADJUSTMENT_OUT');
    expect(exits.map((x) => [x.lotNumber, x.quantity, x.expiryDate])).toEqual([
      ['C17', '-450.000', '2026-12-24'],
      ['C18', '-50.000', '2026-12-26'],
    ]);
  });

  it('relays the outbox to EasyHub; EasyCompta then reads the movements with its own key', async () => {
    relay.configure(new HubClient({ baseUrl: hub.baseUrl, apiKey: STOCK_KEY }));
    let report = await relay.flush();
    while (report.sent === 200) report = await relay.flush();

    const mine = await outbox();
    expect(mine.every((e) => e.status === 'PUBLISHED' && e.publishedAt && e.hubSeq)).toBe(true);
    expect(await relay.flush()).toEqual({ sent: 0, failed: 0, retry: 0 });

    const { events } = await hub.compta.pull({ limit: 500 });
    const ids = new Set(mine.map((m) => m.id));
    const received = events.filter((e) => ids.has(e.eventId));
    expect(received.map((e) => e.eventId)).toEqual(mine.map((m) => m.id));
    expect(received[0]).toMatchObject({ topic: 'stock.movement.posted', source: 'easystock', payload: { productName: 'Barquette 250 g' } });
    const slug = (await t.prisma.organization.findUniqueOrThrow({ where: { id: org.orgId } })).slug;
    expect(received.every((e) => e.companyId === slug)).toBe(true);
  });

  it('a resend after a lost answer is recognised as a duplicate, never recorded twice', async () => {
    const [first] = await outbox();
    await t.prisma.outboxEvent.update({ where: { id: first.id }, data: { status: 'PENDING', publishedAt: null } });
    expect(await relay.flush()).toMatchObject({ sent: 1, failed: 0 });
    const again = await t.prisma.outboxEvent.findUniqueOrThrow({ where: { id: first.id } });
    expect(again.status).toBe('PUBLISHED');
    const { events } = await hub.compta.pull({ limit: 500 });
    expect(events.filter((e) => e.eventId === first.id)).toHaveLength(1);
  });

  it('keeps events waiting, in order, while the hub is unreachable', async () => {
    relay.configure(new HubClient({ baseUrl: 'http://127.0.0.1:9', apiKey: STOCK_KEY, timeoutMs: 2000 }));
    const p = await createProduct(t, org);
    await adjust(t, org, p.id, '2', 'IN', '1').expect(201);
    expect(await relay.flush()).toMatchObject({ sent: 0, retry: 1 });
    const pending = (await outbox()).filter((e) => e.status === 'PENDING');
    expect(pending).toHaveLength(1);
    expect(pending[0].attempts).toBe(1);
    expect(pending[0].lastError).toBeTruthy();
    expect(pending[0].nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

    // Back online and due again: it goes through.
    relay.configure(new HubClient({ baseUrl: hub.baseUrl, apiKey: STOCK_KEY }));
    await t.prisma.outboxEvent.update({ where: { id: pending[0].id }, data: { nextAttemptAt: new Date() } });
    expect(await relay.flush()).toMatchObject({ sent: 1 });
  });

  it('shows the link status to administrators', async () => {
    const res = await t.http().get(`${API}/suite/status`).set(org.h).expect(200);
    expect(res.body.app).toMatchObject({ id: 'easystock', name: 'EasyStock' });
    expect(res.body.outbox).toMatchObject({ hubConfigured: true, pending: 0, failed: 0 });
    expect(res.body.outbox.published).toBeGreaterThanOrEqual(5);
  });

  it('refuses public sign-up on the local server (PUBLIC_SIGNUP=false)', async () => {
    process.env.PUBLIC_SIGNUP = 'false';
    resetEnvCache();
    try {
      const res = await t.http().post(`${API}/auth/register`).send({ fullName: 'Ouvrier Station', email: 'nouveau@example.com', password: 'Password123', acceptTerms: true }).expect(403);
      expect(res.body.code).toBe('SIGNUP_DISABLED');
    } finally {
      delete process.env.PUBLIC_SIGNUP;
      resetEnvCache();
    }
  });
});
