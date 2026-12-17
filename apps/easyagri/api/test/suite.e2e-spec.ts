import type { AddressInfo } from 'net';
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { HubClient, type AppId } from '@easy/contracts';
import { buildApp, createPool, migrate, parseKeys } from '@easy/hub';
import { addDays, todayTunis } from '../src/common/dates';
import { HubService } from '../src/modules/suite/suite.module';
import { API, createTestApp, Session, TestApp, userWithRole } from './helpers';

/**
 * EasyAgri dans la suite, sur un vrai EasyHub (dans le processus, même PostgreSQL) :
 * EasyRH → salarié ; journée validée → EasyPaie ; lot → EasyStock / EasyBI ; facture → EasyCompta ;
 * retours : coût de paie par cycle, intrants EasyStock, statut et encaissement EasyCompta.
 */
const KEYS: Partial<Record<AppId, string>> = {
  easyrh: 'rh-key-e2e-0123456789abcdef0',
  easypaie: 'paie-key-e2e-0123456789abcdef',
  easyagri: 'agri-key-e2e-0123456789abcdef',
  easystock: 'stock-key-e2e-0123456789abcd',
  easycompta: 'compta-key-e2e-0123456789abcd',
  easybi: 'bi-key-e2e-0123456789abcdef00',
};

function envelope(source: AppId, topic: string, subject: string, payload: Record<string, unknown>, occurredAt = new Date().toISOString()) {
  return { eventId: randomUUID(), topic, version: 1, source, companyId: 'zina-fresh', subject, occurredAt, payload };
}

describe('Easy Suite : EasyAgri ↔ EasyRH, EasyPaie, EasyStock, EasyCompta, EasyBI', () => {
  let t: TestApp;
  let admin: Session;
  let hubService: HubService;
  let hub: Awaited<ReturnType<typeof startHub>>;
  const employeeId = randomUUID();
  const today = todayTunis();

  async function startHub() {
    const url = process.env.DATABASE_URL!.replace(/\?.*$/, '');
    const schema = `hub_agri_e2e_${Date.now()}`;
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
    admin = await userWithRole(t, 'AGRI_ADMIN');
    hubService = t.app.get(HubService);
    hub = await startHub();
    hubService.configure(hub.client('easyagri'));
  });

  afterAll(async () => {
    hubService.configure(undefined);
    await hub.close();
    await t.close();
  });

  it('chaîne complète', async () => {
    // 1. EasyRH publie le salarié (habilité phyto) : il devient pointable.
    await hub.client('easyrh').publish([
      envelope('easyrh', 'rh.employee.upserted', `employee:${employeeId}`, {
        employeeId,
        matricule: 'ZF-07001',
        displayName: 'Hamdi Nadia',
        status: 'ACTIVE',
        contractType: 'SAISONNIER',
        payRegime: 'AGRICOLE',
        siteCodes: ['FERME'],
        teamCode: 'SERRE-2',
        hiredOn: '2026-01-05',
        leftOn: null,
        badgeToken: 'badge-hamdi-0123456789abcdef',
        qualifications: [{ code: 'APPLICATION_PHYTO', validUntil: '2030-12-31' }],
      }),
    ]);
    expect((await hubService.syncNow()).received.applied).toBe(1);
    const w = await t.http().get(`${API}/workers/by-badge/badge-hamdi-0123456789abcdef`).set(admin.h).expect(200);
    expect(w.body).toMatchObject({ matricule: 'ZF-07001', phyto: true, teamCode: 'SERRE-2' });

    // 2. Serre, cycle, pointage validé, pesée.
    const g = await t.http().post(`${API}/greenhouses`).set(admin.h).send({ code: 'S7', name: 'Serre 7', areaM2: 5000 }).expect(201);
    const c = await t.http().post(`${API}/cycles`).set(admin.h).send({ greenhouseId: g.body.id, variety: 'Cerise rouge', sku: 'TC-VRAC', campaign: '2026-2027', plantedOn: addDays(today, -100) }).expect(201);
    const day = addDays(today, -1);
    const sheet = await t.http().post(`${API}/sheets`).set(admin.h).send({ workDate: day, label: 'Équipe serre 2' }).expect(201);
    await t.http().put(`${API}/sheets/${sheet.body.id}/segments`).set(admin.h).send({
      version: 1,
      segments: [
        { workerId: employeeId, greenhouseId: g.body.id, activity: 'RECOLTE', hours: '5.5' },
        { workerId: employeeId, greenhouseId: g.body.id, activity: 'TRAITEMENT', hours: '2' },
      ],
    }).expect(200);
    await t.http().post(`${API}/lots`).set(admin.h).send({ greenhouseId: g.body.id, harvestedOn: day, crates: 30, grossKg: '185', tareKg: '15' }).expect(201);
    await t.http().post(`${API}/sheets/${sheet.body.id}/validate`).set(admin.h).expect(201);
    const sent = await hubService.syncNow();
    expect(sent.sent.failed).toBe(0);

    // 3. EasyPaie reçoit la journée (kilos attribués), EasyStock et EasyBI le lot, jamais EasyBI la journée.
    const paie = await hub.client('easypaie').pull({ limit: 500 });
    // (l'outbox peut contenir les événements d'autres fichiers de test : on cible ceux de ce test)
    const workday = paie.events.find((e) => e.topic === 'agri.work.validated' && (e.payload as { employeeId: string }).employeeId === employeeId)!;
    expect(workday.payload).toMatchObject({
      employeeId,
      matricule: 'ZF-07001',
      workDate: day,
      segments: [
        { cycleId: c.body.id, greenhouse: 'S7', activity: 'RECOLTE', hours: '5.50', netKgAttributed: '170.000' },
        { cycleId: c.body.id, greenhouse: 'S7', activity: 'TRAITEMENT', hours: '2.00', netKgAttributed: '0.000' },
      ],
    });
    const ours = (e: { payload: unknown }) => (e.payload as { greenhouse?: string }).greenhouse === 'S7';
    const stock = await hub.client('easystock').pull({ limit: 500 });
    expect(stock.events.filter(ours).map((e) => e.topic)).toEqual(['agri.harvest.lot.received']);
    const bi = await hub.client('easybi').pull({ limit: 500 });
    expect(bi.events.filter(ours).map((e) => e.topic)).toEqual(['agri.harvest.lot.received']);
    expect(bi.events.some((e) => e.topic === 'agri.work.validated')).toBe(false);

    // 4. Facture émise → EasyCompta.
    const cust = await t.http().post(`${API}/customers`).set(admin.h).send({ code: 'TN-MG', name: 'Monoprix Tunisie', country: 'TN', market: 'LOCAL', currency: 'TND' }).expect(201);
    const inv = await t.http().post(`${API}/invoices`).set(admin.h).send({
      customerId: cust.body.id, issuedOn: today, currency: 'TND', exchangeRate: '1', rateDate: today,
      lines: [{ sku: 'TC-VRAC', description: 'Tomate cerise vrac', quantityKg: '100', unitPrice: '6.500' }],
    }).expect(201);
    const issued = await t.http().post(`${API}/invoices/${inv.body.id}/issue`).set(admin.h).expect(201);
    await hubService.syncNow();
    const compta = await hub.client('easycompta').pull({ limit: 500 });
    const invEvent = compta.events.find((e) => e.topic === 'agri.invoice.issued' && (e.payload as { invoiceNumber: string }).invoiceNumber === issued.body.number)!;
    expect(invEvent.payload).toMatchObject({ invoiceNumber: issued.body.number, totalInclTax: '650.000', market: 'LOCAL' });

    // 5. Retours : coût de paie par cycle, intrant imputé au cycle, statut et encaissement comptables.
    await hub.client('easypaie').publish([
      envelope('easypaie', 'paie.period.approved', 'period:2026-11', {
        periodId: randomUUID(), period: '2026-11', externalKey: 'zina-fresh/PAIE/2026-11', headcount: 12,
        gross: '9000.000', net: '7600.000', employerCost: '10500.000', contributions: [{ code: 'CNSS_PATRONALE', amount: '1100.000' }],
        costBreakdown: [
          { costCenter: 'SERRE-2', cycleId: c.body.id, employerCost: '4200.500', hours: '520.00' },
          { costCenter: 'STATION', cycleId: null, employerCost: '6299.500', hours: '700.00' },
        ],
      }),
    ]);
    await hub.client('easystock').publish([
      envelope('easystock', 'stock.movement.posted', `movement:${randomUUID()}`, {
        movementId: randomUUID(), type: 'ISSUE', productId: randomUUID(), sku: 'ENG-NPK-20', productName: 'Engrais NPK 20-20-20', unit: 'kg',
        warehouseId: randomUUID(), warehouseCode: 'FERME', quantity: '-50.000', unitCost: '4.200', totalCost: '-210.000', currency: 'TND',
        balanceAfter: '450.000', lotNumber: null, expiryDate: null, referenceType: 'CYCLE', referenceId: c.body.code, reason: 'Fertigation S7',
      }),
      envelope('easystock', 'stock.movement.posted', `movement:${randomUUID()}`, {
        movementId: randomUUID(), type: 'RECEIPT', productId: randomUUID(), sku: 'CARTON', productName: 'Carton', unit: 'u',
        warehouseId: randomUUID(), warehouseCode: 'STATION', quantity: '100.000', unitCost: '0.500', totalCost: '50.000', currency: 'TND',
        balanceAfter: '100.000', lotNumber: null, expiryDate: null, referenceType: 'PURCHASE', referenceId: 'PO-1', reason: null,
      }),
    ]);
    await hub.client('easycompta').publish([
      envelope('easycompta', 'compta.document.status', `doc:${issued.body.number}`, {
        externalKey: issued.body.externalKey, sourceApp: 'easyagri', status: 'ACCEPTED', journal: 'VTE', comptaNumber: 'VTE-2026-0001', reason: null,
      }),
      envelope('easycompta', 'compta.payment.matched', `payment:${issued.body.number}:1`, {
        invoiceNumber: issued.body.number, amount: '400.000', currency: 'TND', amountTnd: '400.000', paidOn: today, fullyPaid: false,
      }),
      envelope('easycompta', 'compta.payment.matched', `payment:${issued.body.number}:2`, {
        invoiceNumber: issued.body.number, amount: '250.000', currency: 'TND', amountTnd: '250.000', paidOn: today, fullyPaid: true,
      }),
    ]);
    const r = await hubService.syncNow();
    expect(r.received).toMatchObject({ applied: 6, failed: 0 });

    const cycle = await t.http().get(`${API}/cycles/${c.body.id}`).set(admin.h).expect(200);
    expect(cycle.body.costs).toMatchObject({ labor: '4200.500', inputs: '210.000', total: '4410.500', laborMonths: ['2026-11'] });
    expect(cycle.body.harvest.netKg).toBe('170.000');
    expect(cycle.body.costs.perKg).toBe('25.944');
    const after = await t.http().get(`${API}/invoices/${inv.body.id}`).set(admin.h).expect(200);
    expect(after.body).toMatchObject({ comptaStatus: 'ACCEPTED', comptaNumber: 'VTE-2026-0001', paidAmount: '650.000', fullyPaid: true });

    // Rejouer le même lot du hub n'applique rien deux fois.
    const again = await hubService.syncNow();
    expect(again.received.applied).toBe(0);
    const status = await t.http().get(`${API}/suite/status`).set(admin.h).expect(200);
    expect(status.body.receives).toEqual(expect.arrayContaining(['rh.employee.upserted', 'paie.period.approved', 'stock.movement.posted']));
  });
});
