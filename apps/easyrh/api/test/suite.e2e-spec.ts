import type { AddressInfo } from 'net';
import { Pool } from 'pg';
import { randomUUID } from 'crypto';
import { HubClient, type AppId } from '@easy/contracts';
import { buildApp, createPool, migrate, parseKeys } from '@easy/hub';
import { HubRelayService } from '../src/modules/suite/suite.module';
import { API, createTestApp, employeeBody, profileBody, rhEmployee, Session, sites, TestApp, userWithRole } from './helpers';

/**
 * Liaison Easy Suite de bout en bout : un dossier créé dans EasyRH & Paie part dans l'outbox,
 * le relais le publie sur un vrai EasyHub (dans le processus, même PostgreSQL),
 * EasyAgri le lit avec sa propre clé ; EasyBI n'y a pas accès (donnée restreinte).
 * En retour : journées validées d'EasyAgri → paie ; statut comptable de la paie ← EasyCompta.
 */
function envelope(source: AppId, topic: string, subject: string, payload: Record<string, unknown>) {
  return { eventId: randomUUID(), topic, version: 1, source, companyId: 'zina-fresh', subject, occurredAt: new Date().toISOString(), payload };
}

const KEYS = {
  easyrh: 'rh-key-e2e-0123456789abcdef0',
  easyagri: 'agri-key-e2e-0123456789abcdef',
  easycompta: 'compta-key-e2e-0123456789abcd',
  easybi: 'bi-key-e2e-0123456789abcdef00',
};

describe('Easy Suite : EasyRH & Paie ↔ EasyHub ↔ EasyAgri / EasyCompta', () => {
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

  it('publie le dossier vers le hub et le rend lisible par EasyAgri, pas par EasyBI', async () => {
    const f = await sites(t);
    const e = (await t.http().post(`${API}/employees`).set(admin.h).send(employeeBody(f, { siteIds: [f.ferme, f.station] })).expect(201)).body;

    relay.configure(hub.client('easyrh'));
    const report = await relay.flush();
    expect(report.sent).toBeGreaterThanOrEqual(1);
    const row = await t.prisma.outboxEvent.findFirstOrThrow({ where: { subject: `employee:${e.id}` } });
    expect(row.status).toBe('PUBLISHED');
    expect(row.hubSeq).not.toBeNull();

    const { events } = await hub.client('easyagri').pull();
    const mine = events.filter((x) => x.subject === `employee:${e.id}`);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ topic: 'rh.employee.upserted', source: 'easyrh', companyId: 'zina-fresh' });
    expect(mine[0].payload).toMatchObject({ matricule: e.matricule, siteCodes: ['FERME', 'STATION'] });
    // La paie est dans le même logiciel : sa fiche existe déjà, sans passer par le hub.
    expect(await t.prisma.payEmployee.findUnique({ where: { id: e.id } })).toMatchObject({ matricule: e.matricule, siteCodes: ['FERME', 'STATION'] });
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

  it('reçoit les journées validées d’EasyAgri pour la paie, puis le statut comptable de la paie approuvée', async () => {
    const f = await sites(t);
    const agent = await userWithRole(t, 'PAIE_AGENT');
    const direction = await userWithRole(t, 'DIRECTION');
    const w = await rhEmployee(t, admin, f);
    await t.http().put(`${API}/paie/employees/${w.id}/profile`).set(agent.h).send(profileBody({ payMode: 'JOURNALIER', dailyRate: '20.320', category: null, echelon: null })).expect(200);

    relay.configure(hub.client('easyrh'));
    await hub.client('easyagri').publish(
      ['2026-05-04', '2026-05-05'].map((d) =>
        envelope('easyagri', 'agri.work.validated', `work:${w.id}:${d}`, {
          employeeId: w.id,
          matricule: w.matricule,
          workDate: d,
          segments: [{ cycleId: randomUUID(), greenhouse: 'S01', activity: 'RECOLTE', hours: '8', netKgAttributed: '120' }],
          validatedBy: 'Chef de culture',
        }),
      ),
    );
    await relay.syncNow();
    expect(await t.prisma.workDay.count({ where: { employeeId: w.id } })).toBe(2);

    const p = (await t.http().post(`${API}/paie/periods`).set(agent.h).send({ month: '2026-05' }).expect(201)).body;
    const row = p.rows.find((x: { employeeId: string }) => x.employeeId === w.id);
    expect(row).toMatchObject({ source: 'EASYAGRI' });
    expect(Number(row.variables.daysWorked)).toBe(2);
    await t.http().post(`${API}/paie/periods/${p.id}/calculate`).set(agent.h).expect(201);
    await t.http().post(`${API}/paie/periods/${p.id}/prepare`).set(agent.h).expect(201);
    await t.http().post(`${API}/paie/periods/${p.id}/approve`).set(direction.h).send({}).expect(201);
    await relay.flush();
    const compta = (await hub.client('easycompta').pull()).events.find((x) => x.topic === 'paie.period.approved' && x.subject === 'period:2026-05');
    expect(compta).toMatchObject({ source: 'easyrh' });
    const key = (compta!.payload as { externalKey: string }).externalKey;

    await hub.client('easycompta').publish([
      envelope('easycompta', 'compta.document.status', `doc:${key}`, { sourceApp: 'easyrh', externalKey: key, status: 'ACCEPTED', journal: 'PA', comptaNumber: 'PA-2026-0005', reason: null }),
    ]);
    await relay.syncNow();
    const after = await t.http().get(`${API}/paie/periods/${p.id}`).set(agent.h).expect(200);
    expect(after.body).toMatchObject({ comptaStatus: 'ACCEPTED', comptaNumber: 'PA-2026-0005' });
  });

  it('expose l’état de la liaison à l’administrateur', async () => {
    const res = await t.http().get(`${API}/suite/status`).set(admin.h).expect(200);
    expect(res.body.app.id).toBe('easyrh');
    expect(res.body.companyId).toBe('zina-fresh');
    expect(res.body.outbox).toHaveProperty('pending');
  });
});
