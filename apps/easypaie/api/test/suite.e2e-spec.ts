import type { AddressInfo } from 'net';
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { HubClient, type AppId } from '@easy/contracts';
import { buildApp, createPool, migrate, parseKeys } from '@easy/hub';
import { HubService } from '../src/modules/suite/suite.module';
import { API, createTestApp, ensureBareme, mensuel, Session, TestApp, userWithRole } from './helpers';

/**
 * Chaîne de la suite autour de la paie, sur un vrai EasyHub (dans le processus, même PostgreSQL) :
 * EasyRH envoie le salarié, EasyAgri ses journées validées → EasyPaie calcule, fait approuver,
 * publie les totaux → EasyCompta et EasyBI les lisent ; EasyCompta renvoie son statut.
 */
const KEYS: Partial<Record<AppId, string>> = {
  easyrh: 'rh-key-e2e-0123456789abcdef0',
  easypaie: 'paie-key-e2e-0123456789abcdef',
  easyagri: 'agri-key-e2e-0123456789abcdef',
  easycompta: 'compta-key-e2e-0123456789abcd',
  easybi: 'bi-key-e2e-0123456789abcdef00',
};

function envelope(source: AppId, topic: string, subject: string, payload: Record<string, unknown>, occurredAt = new Date().toISOString()) {
  return { eventId: randomUUID(), topic, version: 1, source, companyId: 'zina-fresh', subject, occurredAt, payload };
}

describe('Easy Suite : EasyRH + EasyAgri → EasyPaie → EasyCompta / EasyBI', () => {
  let t: TestApp;
  let agent: Session;
  let direction: Session;
  let admin: Session;
  let hubService: HubService;
  let hub: Awaited<ReturnType<typeof startHub>>;
  const employeeId = randomUUID();
  const cycleA = randomUUID();
  const cycleB = randomUUID();

  async function startHub() {
    const url = process.env.DATABASE_URL!.replace(/\?.*$/, '');
    const schema = `hub_paie_e2e_${Date.now()}`;
    const adminPool = new Pool({ connectionString: url, max: 1 });
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    const pool = createPool(url, { options: `-c search_path=${schema}` });
    await migrate(pool);
    const keys = Object.entries(KEYS).map(([app, key]) => `${app}=${key}`).join(',');
    const app = buildApp({ port: 0, host: '127.0.0.1', databaseUrl: url, keys: parseKeys(keys), pullLimitMax: 500 }, pool, { logger: false });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    return {
      client: (k: AppId) => new HubClient({ baseUrl, apiKey: KEYS[k]! }),
      close: async () => {
        await app.close();
        await pool.end();
        await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
        await adminPool.end();
      },
    };
  }

  const rhPayload = (over: Record<string, unknown> = {}) => ({
    employeeId,
    matricule: 'ZF-09001',
    displayName: 'Ben Salah Amel',
    status: 'ACTIVE',
    contractType: 'SAISONNIER',
    payRegime: 'AGRICOLE',
    siteCodes: ['FERME'],
    teamCode: 'SERRE-1',
    hiredOn: '2026-03-01',
    leftOn: null,
    badgeToken: 'badge-token-0123456789abcdef',
    qualifications: [],
    ...over,
  });

  const work = (day: string) => ({
    employeeId,
    matricule: 'ZF-09001',
    workDate: day,
    segments: [
      { cycleId: cycleA, greenhouse: 'S1', activity: 'RECOLTE', hours: '6.00', netKgAttributed: '210.000' },
      { cycleId: cycleB, greenhouse: 'S2', activity: 'EFFEUILLAGE', hours: '2.00', netKgAttributed: '0' },
    ],
    validatedBy: 'chef-serre-1',
  });

  beforeAll(async () => {
    t = await createTestApp();
    await ensureBareme(t);
    agent = await userWithRole(t, 'PAIE_AGENT');
    direction = await userWithRole(t, 'DIRECTION');
    admin = await userWithRole(t, 'PAIE_ADMIN');
    hubService = t.app.get(HubService);
    hub = await startHub();
    hubService.configure(hub.client('easypaie'));
  });

  afterAll(async () => {
    hubService.configure(undefined);
    await hub.close();
    await t.close();
  });

  it('une journée reçue avant le salarié passe en échec, puis se rejoue', async () => {
    await hub.client('easyagri').publish([envelope('easyagri', 'agri.work.validated', 'work:early', work('2026-12-01'))]);
    const r1 = await hubService.syncNow();
    expect(r1.received.failed).toBe(1);

    await hub.client('easyrh').publish([envelope('easyrh', 'rh.employee.upserted', `employee:${employeeId}`, rhPayload())]);
    const r2 = await hubService.syncNow();
    expect(r2.received.applied).toBe(1);
    const e = await t.prisma.employee.findUnique({ where: { id: employeeId } });
    expect(e).toMatchObject({ matricule: 'ZF-09001', source: 'EASYRH', teamCode: 'SERRE-1' });

    expect(await hubService.inbox.retryFailed()).toEqual({ applied: 1, failed: 0 });
    expect(await t.prisma.workDay.count({ where: { employeeId } })).toBe(1);
  });

  it('un événement rejoué n’est jamais appliqué deux fois, un état plus ancien est ignoré', async () => {
    const ev = envelope('easyagri', 'agri.work.validated', 'work:2', work('2026-12-02'));
    await hub.client('easyagri').publish([ev, envelope('easyagri', 'agri.work.validated', 'work:3', work('2026-12-03'))]);
    await hubService.syncNow();
    // relecture forcée depuis le début : tout est déjà connu
    const again = await hub.client('easypaie').pull({ after: 0 });
    for (const x of again.events) await (hubService.inbox as unknown as { applyOne: (e: unknown) => Promise<string> }).applyOne(x);
    expect(await t.prisma.workDay.count({ where: { employeeId } })).toBe(3);

    // Fiche rouverte dans EasyAgri : la journée arrive vide et sort de la prépaie.
    await hub.client('easyagri').publish([envelope('easyagri', 'agri.work.validated', 'work:3b', { ...work('2026-12-03'), segments: [] })]);
    await hubService.syncNow();
    expect(await t.prisma.workDay.count({ where: { employeeId } })).toBe(2);
    await hub.client('easyagri').publish([envelope('easyagri', 'agri.work.validated', 'work:3c', work('2026-12-03'))]);
    await hubService.syncNow();
    expect(await t.prisma.workDay.count({ where: { employeeId } })).toBe(3);

    await hub.client('easyrh').publish([
      envelope('easyrh', 'rh.employee.upserted', `employee:${employeeId}`, rhPayload({ displayName: 'Ancien nom' }), '2020-01-01T00:00:00.000Z'),
    ]);
    await hubService.syncNow();
    expect((await t.prisma.employee.findUnique({ where: { id: employeeId } }))!.displayName).toBe('Ben Salah Amel');

    const status = await t.http().get(`${API}/suite/status`).set(admin.h).expect(200);
    expect(status.body.inbox.applied).toBeGreaterThanOrEqual(5);
    expect(status.body.receives).toEqual(expect.arrayContaining(['rh.employee.upserted', 'agri.work.validated', 'compta.document.status']));
  });

  it('la période reprend le pointage EasyAgri, puis part vers EasyCompta et EasyBI', async () => {
    await t
      .http()
      .put(`${API}/employees/${employeeId}/profile`)
      .set(agent.h)
      .send({ payMode: 'JOURNALIER', dailyRate: '22', weeklyHours: 48, cnssRegime: 'RSAA', headOfFamily: false, children: 0 })
      .expect(200);
    const p = await t.http().post(`${API}/periods`).set(agent.h).send({ month: '2026-12' }).expect(201);
    const row = p.body.rows.find((r: { employeeId: string }) => r.employeeId === employeeId);
    expect(row.source).toBe('EASYAGRI');
    expect(row.variables.daysWorked).toBe('3.00');
    expect(row.variables.hoursWorked).toBe('24.00');

    await t.http().post(`${API}/periods/${p.body.id}/calculate`).set(agent.h).expect(201);
    await t.http().post(`${API}/periods/${p.body.id}/prepare`).set(agent.h).expect(201);
    await t.http().post(`${API}/periods/${p.body.id}/approve`).set(direction.h).send({}).expect(201);
    const sync = await t.http().post(`${API}/suite/sync`).set(admin.h).expect(201);
    expect(sync.body.sent.sent).toBeGreaterThanOrEqual(1);

    const compta = await hub.client('easycompta').pull({ after: 0 });
    const approved = compta.events.find((e) => e.topic === 'paie.period.approved' && e.payload.period === '2026-12')!;
    expect(approved.payload).toMatchObject({ period: '2026-12', externalKey: 'zina-fresh/PAIE/2026-12' });
    expect(approved.payload.headcount).toBeGreaterThanOrEqual(1);
    const breakdown = approved.payload.costBreakdown as { costCenter: string; cycleId: string | null; employerCost: string; hours: string }[];
    // 18 h sur le cycle A, 6 h sur le cycle B : coût réparti 3/4 – 1/4, sans perte d'un millime
    expect(breakdown.map((b) => [b.costCenter, b.cycleId, b.hours])).toEqual(
      expect.arrayContaining([
        ['SERRE-1', cycleA, '18.00'],
        ['SERRE-1', cycleB, '6.00'],
      ]),
    );
    const sum = breakdown.reduce((a, b) => a + Math.round(Number(b.employerCost) * 1000), 0);
    expect(sum).toBe(Math.round(Number(approved.payload.employerCost) * 1000));

    // EasyBI reçoit les totaux de paie, jamais le dossier individuel du salarié.
    const bi = await hub.client('easybi').pull({ after: 0 });
    expect(bi.events.map((e) => e.topic)).toContain('paie.period.approved');
    expect(bi.events.map((e) => e.topic)).not.toContain('rh.employee.upserted');
    expect(bi.events.map((e) => e.topic)).not.toContain('agri.work.validated');

    // EasyCompta accepte l'écriture : le statut revient dans EasyPaie.
    await hub.client('easycompta').publish([
      envelope('easycompta', 'compta.document.status', 'doc:paie-2026-12', {
        externalKey: 'zina-fresh/PAIE/2026-12',
        sourceApp: 'easypaie',
        status: 'ACCEPTED',
        journal: 'PAIE',
        comptaNumber: 'OD-2026-0412',
        reason: null,
      }),
    ]);
    await hubService.syncNow();
    const after = await t.http().get(`${API}/periods/${p.body.id}`).set(agent.h).expect(200);
    expect(after.body).toMatchObject({ comptaStatus: 'ACCEPTED', comptaNumber: 'OD-2026-0412' });
  });
});
