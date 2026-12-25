import type { AddressInfo } from 'net';
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { HubClient, type AppId } from '@easy/contracts';
import { buildApp, createPool, migrate, parseKeys } from '@easy/hub';
import { HubService } from '../src/modules/suite/suite.module';
import { API, createTestApp, invoicePayload, Session, TestApp, userWithRole } from './helpers';

/**
 * EasyCompta dans la suite, sur un vrai EasyHub (dans le processus, même PostgreSQL) :
 * facture EasyAgri et paie (EasyRH & Paie) → pièces ; statut et encaissement → EasyAgri (et EasyBI) ;
 * EasyBI ne reçoit jamais de données individuelles.
 */
const KEYS: Partial<Record<AppId, string>> = {
  easyagri: 'agri-key-e2e-0123456789abcdef',
  easyrh: 'rh-key-e2e-0123456789abcdef0',
  easystock: 'stock-key-e2e-0123456789abcd',
  easycompta: 'compta-key-e2e-0123456789abcd',
  easybi: 'bi-key-e2e-0123456789abcdef00',
};

function envelope(source: AppId, topic: string, subject: string, payload: Record<string, unknown>) {
  return { eventId: randomUUID(), topic, version: 1, source, companyId: 'zina-fresh', subject, occurredAt: new Date().toISOString(), payload };
}

describe('Easy Suite : EasyCompta ↔ EasyAgri, EasyRH & Paie, EasyBI', () => {
  let t: TestApp;
  let admin: Session;
  let hubService: HubService;
  let hub: Awaited<ReturnType<typeof startHub>>;

  async function startHub() {
    const url = process.env.DATABASE_URL!.replace(/\?.*$/, '');
    const schema = `hub_compta_e2e_${Date.now()}`;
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

  beforeAll(async () => {
    t = await createTestApp();
    admin = await userWithRole(t, 'COMPTA_ADMIN');
    hubService = t.app.get(HubService);
    hub = await startHub();
    hubService.configure(hub.client('easycompta'));
  });

  afterAll(async () => {
    hubService.configure(undefined);
    await hub.close();
    await t.close();
  });

  it('facture et paie reçues, pièces passées, statuts et encaissement renvoyés', async () => {
    const inv = invoicePayload({ number: `F-HUB-${Date.now().toString(36)}`, lines: [{ sku: 'TC-VRAC', quantityKg: '100.000', unitPrice: '2.000', amount: '200.000' }] });
    const paieKey = `zina-fresh/PAIE/2026-09-${randomUUID().slice(0, 4)}`;
    await hub.client('easyagri').publish([envelope('easyagri', 'agri.invoice.issued', `invoice:${inv.invoiceNumber}`, inv)]);
    await hub.client('easyrh').publish([
      envelope('easyrh', 'paie.period.approved', 'period:2026-09', {
        periodId: randomUUID(),
        period: '2026-09',
        externalKey: paieKey,
        headcount: 2,
        gross: '1000.000',
        net: '800.000',
        employerCost: '1200.000',
        contributions: [
          { code: 'CNSS_SALARIALE', amount: '91.800' },
          { code: 'IRPP', amount: '100.000' },
          { code: 'CNSS_PATRONALE', amount: '165.700' },
          { code: 'TFP', amount: '10.000' },
          { code: 'FOPROLOS', amount: '10.000' },
          { code: 'AT', amount: '5.000' },
        ],
        costBreakdown: [{ costCenter: 'FERME', cycleId: null, employerCost: '1200.000', hours: '416.00' }],
      }),
    ]);
    const r = await hubService.syncNow();
    expect(r.received.applied).toBe(2);
    const vt = await t.prisma.entry.findFirstOrThrow({ where: { externalKey: inv.externalKey } });
    const pa = await t.prisma.entry.findFirstOrThrow({ where: { externalKey: paieKey } });
    expect(vt.totalDebit.toFixed(3)).toBe('676.240');
    expect(pa.totalDebit.toFixed(3)).toBe('1200.000');

    await t.http().post(`${API}/payments`).set(admin.h).send({ invoiceNumber: inv.invoiceNumber, paidOn: '2026-11-28', amount: '200', exchangeRate: '3.3812' }).expect(201);
    await hubService.syncNow();

    const agri = (await hub.client('easyagri').pull({ after: 0, limit: 500 })).events;
    const status = agri.filter((e) => e.topic === 'compta.document.status').map((e) => e.payload as { externalKey: string; status: string; comptaNumber: string });
    expect(status.find((s) => s.externalKey === inv.externalKey)).toMatchObject({ status: 'ACCEPTED', comptaNumber: vt.number });
    expect(agri.find((e) => e.topic === 'compta.payment.matched' && (e.payload as { invoiceNumber: string }).invoiceNumber === inv.invoiceNumber)?.payload).toMatchObject({ invoiceNumber: inv.invoiceNumber, amount: '200.000', fullyPaid: true });
    // La paie (EasyRH & Paie) reçoit le statut de sa paie ; EasyBI reçoit statuts et encaissements (données non individuelles).
    const paie = (await hub.client('easyrh').pull({ after: 0, limit: 500 })).events.filter((e) => e.topic === 'compta.document.status');
    expect(paie.map((e) => (e.payload as { externalKey: string }).externalKey)).toContain(paieKey);
    const bi = (await hub.client('easybi').pull({ after: 0, limit: 500 })).events.map((e) => e.topic);
    expect(bi).toEqual(expect.arrayContaining(['compta.document.status', 'compta.payment.matched']));
  });
});
