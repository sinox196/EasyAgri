import type { AddressInfo } from 'net';
import { Pool } from 'pg';
import { HubClient } from '@easy/contracts';
import { buildApp, createPool, migrate, parseKeys } from '@easy/hub';
import { HubRelayService } from '../src/modules/suite/suite.module';
import { API, createTestApp, employeeBody, Session, sites, TestApp, userWithRole } from './helpers';

/**
 * Liaison Easy Suite de bout en bout : un dossier créé dans EasyRH part dans l'outbox,
 * le relais le publie sur un vrai EasyHub (dans le processus, même PostgreSQL),
 * EasyPaie et EasyAgri le lisent avec leur propre clé ; EasyBI n'y a pas accès (donnée restreinte).
 */
const KEYS = {
  easyrh: 'rh-key-e2e-0123456789abcdef0',
  easypaie: 'paie-key-e2e-0123456789abcdef',
  easyagri: 'agri-key-e2e-0123456789abcdef',
  easybi: 'bi-key-e2e-0123456789abcdef00',
};

describe('Easy Suite : EasyRH → EasyHub → EasyPaie / EasyAgri', () => {
  let t: TestApp;
  let admin: Session;
  let relay: HubRelayService;
  let hub: Awaited<ReturnType<typeof startHub>>;

  async function startHub() {
    const url = process.env.DATABASE_URL!.replace(/\?.*$/, '');
    const schema = `hub_rh_e2e_${Date.now()}`;
    const adminPool = new Pool({ connectionString: url, max: 1 });
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    const pool = createPool(url, { options: `-c search_path=${schema}` });
    await migrate(pool);
    const keys = Object.entries(KEYS).map(([app, key]) => `${app}=${key}`).join(',');
    const app = buildApp({ port: 0, host: '127.0.0.1', databaseUrl: url, keys: parseKeys(keys), pullLimitMax: 500 }, pool, { logger: false });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    return {
      baseUrl,
      client: (k: keyof typeof KEYS) => new HubClient({ baseUrl, apiKey: KEYS[k] }),
      close: async () => {
        await app.close();
        await pool.end();
        await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
        await adminPool.end();
      },
    };
  }

  beforeAll(async () => {
    t = await createTestApp();
    admin = await userWithRole(t, 'RH_ADMIN');
    relay = t.app.get(HubRelayService);
    hub = await startHub();
  });

  afterAll(async () => {
    relay.configure(undefined);
    await hub.close();
    await t.close();
  });

  it('publie le dossier vers le hub et le rend lisible par EasyPaie et EasyAgri, pas par EasyBI', async () => {
    const f = await sites(t);
    const e = (await t.http().post(`${API}/employees`).set(admin.h).send(employeeBody(f, { siteIds: [f.ferme, f.station] })).expect(201)).body;

    relay.configure(hub.client('easyrh'));
    const report = await relay.flush();
    expect(report.sent).toBeGreaterThanOrEqual(1);
    const row = await t.prisma.outboxEvent.findFirstOrThrow({ where: { subject: `employee:${e.id}` } });
    expect(row.status).toBe('PUBLISHED');
    expect(row.hubSeq).not.toBeNull();

    for (const consumer of ['easypaie', 'easyagri'] as const) {
      const { events } = await hub.client(consumer).pull();
      const mine = events.filter((x) => x.subject === `employee:${e.id}`);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ topic: 'rh.employee.upserted', source: 'easyrh', companyId: 'zina-fresh' });
      expect(mine[0].payload).toMatchObject({ matricule: e.matricule, siteCodes: ['FERME', 'STATION'] });
    }
    const bi = await hub.client('easybi').pull();
    expect(bi.events.filter((x) => x.topic.startsWith('rh.'))).toHaveLength(0);
  });

  it('garde les événements quand le hub est injoignable et les renvoie plus tard', async () => {
    const f = await sites(t);
    relay.configure(new HubClient({ baseUrl: 'http://127.0.0.1:9', apiKey: KEYS.easyrh, timeoutMs: 500 }));
    const e = (await t.http().post(`${API}/employees`).set(admin.h).send(employeeBody(f)).expect(201)).body;
    const r = await relay.flush();
    expect(r.retry).toBeGreaterThanOrEqual(1);
    const row = await t.prisma.outboxEvent.findFirstOrThrow({ where: { subject: `employee:${e.id}` } });
    expect(row).toMatchObject({ status: 'PENDING', attempts: 1 });
    expect(row.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

    await t.prisma.outboxEvent.updateMany({ where: { status: 'PENDING' }, data: { nextAttemptAt: new Date() } });
    relay.configure(hub.client('easyrh'));
    await relay.flush();
    expect((await t.prisma.outboxEvent.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('PUBLISHED');
  });

  it('expose l’état de la liaison à l’administrateur', async () => {
    const res = await t.http().get(`${API}/suite/status`).set(admin.h).expect(200);
    expect(res.body.app.id).toBe('easyrh');
    expect(res.body.companyId).toBe('zina-fresh');
    expect(res.body.outbox).toHaveProperty('pending');
  });
});
