import type { AddressInfo } from 'net';
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { HubClient, TOPICS, topicsFor, type AppId } from '@easy/contracts';
import { buildApp, createPool, migrate, parseKeys } from '@easy/hub';
import { addDays, todayTunis } from '../src/common/dates';
import { HubService } from '../src/modules/suite/suite.module';
import { API, createTestApp, Session, TestApp, userWithRole } from './helpers';

/**
 * EasyBI alimenté par un vrai EasyHub (dans le processus, même PostgreSQL) : lots, paie ventilée par
 * cycle, sorties d'intrants, factures (avec nouvelle version), encaissement arrivé avant sa facture,
 * statut rejeté → coût direct par kilo, marge, créances, prévision, alertes et droits.
 */
const KEYS: Partial<Record<AppId, string>> = {
  easyagri: 'agri-key-e2e-0123456789abcdef',
  easypaie: 'paie-key-e2e-0123456789abcdef',
  easystock: 'stock-key-e2e-0123456789abcd',
  easycompta: 'compta-key-e2e-0123456789abcd',
  easybi: 'bi-key-e2e-0123456789abcdef00',
};

function envelope(source: AppId, topic: string, subject: string, payload: Record<string, unknown>, occurredAt = new Date().toISOString()) {
  return { eventId: randomUUID(), topic, version: 1, source, companyId: 'zina-fresh', subject, occurredAt, payload };
}

describe('EasyBI', () => {
  let t: TestApp;
  let admin: Session;
  let lecteur: Session;
  let hubService: HubService;
  let hub: Awaited<ReturnType<typeof startHub>>;
  const today = todayTunis();
  const C1 = randomUUID();
  const C2 = randomUUID();

  async function startHub() {
    const url = process.env.DATABASE_URL!.replace(/\?.*$/, '');
    const schema = `hub_bi_e2e_${Date.now()}`;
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

  const lot = (lotCode: string, cycleId: string, greenhouse: string, netKg: string, harvestedOn: string, status = 'RELEASED') =>
    envelope('easyagri', 'agri.harvest.lot.received', `lot:${lotCode}`, { lotCode, cycleId, greenhouse, variety: 'Cherry', sku: 'TC-VRAC', netKg, crates: 10, harvestedOn, warehouseCode: 'STATION', status });
  const invoice = (number: string, v: number, o: { market: string; currency: string; rate: string; issuedOn: string; dueOn: string; kg: string; amount: string }) =>
    envelope('easyagri', 'agri.invoice.issued', `invoice:${number}`, {
      externalKey: `zina-fresh/VENTE/${number}/V${v}`,
      invoiceNumber: number,
      issuedOn: o.issuedOn,
      customerCode: o.market === 'EXPORT' ? 'C-FEU' : 'C-BSL',
      customerName: o.market === 'EXPORT' ? 'Fresh Europe SARL' : 'Grossiste Ben Salah',
      market: o.market,
      currency: o.currency,
      exchangeRate: o.rate,
      rateDate: o.issuedOn,
      deliveryNotes: [],
      lines: [{ sku: 'TC-VRAC', quantityKg: o.kg, unitPrice: '1.000', amount: o.amount }],
      totalExclTax: o.amount,
      totalInclTax: o.amount,
      dueOn: o.dueOn,
    });
  const exit = (ref: string, cost: string, currency = 'TND') => {
    const movementId = randomUUID();
    return envelope(
      'easystock',
      'stock.movement.posted',
      `movement:${movementId}`,
      { movementId, type: 'ADJUSTMENT_OUT', productId: randomUUID(), sku: 'ENG-NPK', productName: 'Engrais', unit: 'kg', warehouseId: randomUUID(), warehouseCode: 'MAG-FERME', quantity: '-10.000', unitCost: '1.000', totalCost: `-${cost}`, currency, balanceAfter: '0.000', lotNumber: null, expiryDate: null, referenceType: 'CYCLE', referenceId: ref, reason: null },
      '2026-11-12T10:00:00.000Z',
    );
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await userWithRole(t, 'BI_ADMIN');
    lecteur = await userWithRole(t, 'LECTEUR');
    hubService = t.app.get(HubService);
    hub = await startHub();
    hubService.configure(hub.client('easybi'));

    // L'encaissement part d'EasyCompta avant que la facture n'arrive à EasyBI.
    await hub.client('easycompta').publish([
      envelope('easycompta', 'compta.payment.matched', 'invoice:F-BI-1', { invoiceNumber: 'F-BI-1', amount: '500.000', currency: 'EUR', amountTnd: '1700.000', paidOn: '2026-11-30', fullyPaid: false }),
      envelope('easycompta', 'compta.document.status', 'document:x', { externalKey: 'zina-fresh/STOCK/abc', sourceApp: 'easystock', status: 'REJECTED', journal: null, comptaNumber: null, reason: 'Aucune règle' }),
    ]);
    await hub.client('easyagri').publish([
      lot('R-1', C1, 'S01', '1000.000', '2026-11-05'),
      lot('R-2', C1, 'S01', '500.000', '2026-11-20', 'PROVISIONAL'),
      lot('R-3', C2, 'S02', '800.000', '2026-11-10'),
      lot('R-4', C2, 'S02', '400.000', '2026-10-15'),
      lot('R-5', C2, 'S02', '20.000', addDays(today, -3)),
      envelope('easyagri', 'agri.lot.status_changed', 'lot:R-5', { lotCode: 'R-5', status: 'BLOCKED', reason: 'résidu', descendantLotCodes: [] }),
      invoice('F-BI-1', 1, { market: 'EXPORT', currency: 'EUR', rate: '3.400000', issuedOn: '2026-11-15', dueOn: addDays(today, 10), kg: '1000.000', amount: '1500.000' }),
      invoice('F-BI-1', 2, { market: 'EXPORT', currency: 'EUR', rate: '3.400000', issuedOn: '2026-11-15', dueOn: addDays(today, 10), kg: '1000.000', amount: '1600.000' }),
      invoice('F-BI-2', 1, { market: 'LOCAL', currency: 'TND', rate: '1.000000', issuedOn: '2026-11-20', dueOn: '2026-11-30', kg: '500.000', amount: '1250.000' }),
      invoice('F-BI-3', 1, { market: 'LOCAL', currency: 'TND', rate: '1.000000', issuedOn: today, dueOn: addDays(today, 20), kg: '400.000', amount: '1000.000' }),
    ]);
    await hub.client('easypaie').publish([
      envelope('easypaie', 'paie.period.approved', 'period:2026-11', {
        periodId: randomUUID(),
        period: '2026-11',
        externalKey: 'zina-fresh/PAIE/2026-11',
        headcount: 5,
        gross: '1000.000',
        net: '800.000',
        employerCost: '1300.000',
        contributions: [],
        costBreakdown: [
          { costCenter: 'FERME', cycleId: C1, employerCost: '600.000', hours: '200.00' },
          { costCenter: 'FERME', cycleId: C2, employerCost: '400.000', hours: '130.00' },
          { costCenter: 'STATION', cycleId: null, employerCost: '300.000', hours: '100.00' },
        ],
      }),
    ]);
    await hub.client('easystock').publish([exit(C1, '250.000'), exit('S02-2026-2027', '120.000'), exit(C1, '999.000', 'EUR')]);
    const r = await hubService.syncNow();
    expect(r.received.failed).toBe(0);
  });

  afterAll(async () => {
    hubService.configure(undefined);
    await hub.close();
    await t.close();
  });

  it('ne reçoit que des sujets non restreints', () => {
    const restricted = TOPICS.filter((x) => x.sensitivity === 'restricted').map((x) => x.topic);
    expect(topicsFor('easybi').filter((x) => restricted.includes(x))).toEqual([]);
  });

  it('coût direct par kilo par mois et par serre ; main-d’œuvre hors cycle à part', async () => {
    const c = (await t.http().get(`${API}/costs?from=2026-10&to=2026-11`).set(lecteur.h).expect(200)).body;
    const nov = c.months.find((x: { month: string }) => x.month === '2026-11');
    expect(nov).toMatchObject({ kg: '2300.000', lots: 3, labour: '1000.000', inputs: '370.000', direct: '1370.000', perKg: '0.596', payroll: '1300.000', provisional: false });
    expect(c.months.find((x: { month: string }) => x.month === '2026-10')).toMatchObject({ kg: '400.000', perKg: '0.000', provisional: true });
    expect(c.greenhouses).toEqual([
      expect.objectContaining({ greenhouse: 'S01', kg: '1500.000', labour: '600.000', inputs: '250.000', perKg: '0.567' }),
      expect.objectContaining({ greenhouse: 'S02', kg: '1200.000', labour: '400.000', inputs: '120.000', perKg: '0.433' }),
    ]);
    expect(c.labourOverhead).toBe('300.000');
    await t.http().get(`${API}/costs?from=2026-12&to=2026-11`).set(lecteur.h).expect(400);
  });

  it('ventes : nouvelle version de facture, encaissement arrivé avant, marge', async () => {
    const s = (await t.http().get(`${API}/sales?from=2026-11&to=2026-11`).set(admin.h).expect(200)).body;
    expect(s.months[0]).toMatchObject({ revenue: '6690.000', export: '5440.000', local: '1250.000', priceExport: '5.440', priceLocal: '2.500', direct: '1370.000', margin: '5320.000' });
    expect(s.customers[0]).toMatchObject({ code: 'C-FEU', name: 'Fresh Europe SARL', revenue: '5440.000' });
    const inv = await t.prisma.factInvoice.findUniqueOrThrow({ where: { invoiceNumber: 'F-BI-1' } });
    expect(inv).toMatchObject({ version: 2 });
    expect(inv.paidTnd.toFixed(3)).toBe('1700.000');
    expect(inv.fullyPaid).toBe(false);
    // Le lecteur n'a pas accès à la finance.
    await t.http().get(`${API}/sales?from=2026-11&to=2026-11`).set(lecteur.h).expect(403);
    await t.http().get(`${API}/cash`).set(lecteur.h).expect(403);
  });

  it('trésorerie : créances, échues, encaissements attendus sur 13 semaines', async () => {
    const c = (await t.http().get(`${API}/cash`).set(admin.h).expect(200)).body;
    expect(c).toMatchObject({ openTnd: '5990.000', openCount: 3, overdueTnd: '1250.000', averageDelayDays: 0, payrollEstimate: '1300.000' });
    expect(c.forecast).toHaveLength(13);
    expect(c.forecast.reduce((a: number, w: { inflow: string }) => a + Number(w.inflow), 0)).toBeCloseTo(4740, 3);
    expect(c.overdue).toEqual([expect.objectContaining({ invoiceNumber: 'F-BI-2', remainingTnd: '1250.000' })]);
  });

  it('tableau de bord et alertes ; finance masquée au lecteur', async () => {
    const d = (await t.http().get(`${API}/dashboard`).set(admin.h).expect(200)).body;
    const codes = d.alerts.map((a: { code: string }) => a.code);
    expect(codes).toEqual(expect.arrayContaining(['LOT_BLOCKED', 'LOT_PROVISIONAL', 'DOC_REJECTED', 'OVERDUE']));
    expect(d.last12).toHaveLength(12);
    expect(d.cash.openTnd).toBe('5990.000');
    const l = (await t.http().get(`${API}/dashboard`).set(lecteur.h).expect(200)).body;
    expect(l.sales).toBeNull();
    expect(l.cash).toBeNull();
    expect(l.alerts.map((a: { code: string }) => a.code)).not.toContain('OVERDUE');
    const src = (await t.http().get(`${API}/sources`).set(admin.h).expect(200)).body;
    expect(src.rejected).toEqual([expect.objectContaining({ externalKey: 'zina-fresh/STOCK/abc', reason: 'Aucune règle' })]);
    // Rejouer la synchronisation ne double rien.
    await hubService.syncNow();
    const again = (await t.http().get(`${API}/costs?from=2026-11&to=2026-11`).set(admin.h).expect(200)).body;
    expect(again.months[0].kg).toBe('2300.000');
  });
});
