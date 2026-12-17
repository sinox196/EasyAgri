import { randomUUID } from 'crypto';
import { processDocument } from '../src/modules/ledger/postings';
import { API, createTestApp, invoicePayload, nextInvoice, outbox, Session, TestApp, userWithRole } from './helpers';

const doc = (topic: string, sourceApp: string, externalKey: string, payload: object) => ({ topic, sourceApp, externalKey, payload, occurredAt: '2026-11-25T10:00:00.000Z' });

describe('EasyCompta', () => {
  let t: TestApp;
  let admin: Session;
  let direction: Session;
  let treso: Session;
  const run = (d: ReturnType<typeof doc>) => t.prisma.tx((tx) => processDocument(tx, d));
  const lines = async (number: string) => {
    const e = await t.prisma.entry.findUniqueOrThrow({ where: { number }, include: { lines: { orderBy: { position: 'asc' } } } });
    return e.lines.map((l) => [l.accountCode, l.debit.toFixed(3), l.credit.toFixed(3), l.thirdParty]);
  };
  const statuses = async (key: string) =>
    (await outbox(t, 'compta.document.status')).map((o) => o.payload as { externalKey: string; status: string; comptaNumber: string | null; reason: string | null }).filter((p) => p.externalKey === key);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await userWithRole(t, 'COMPTA_ADMIN');
    direction = await userWithRole(t, 'DIRECTION');
    treso = await userWithRole(t, 'TRESORERIE');
  });
  afterAll(() => t.close());

  it('facture export : D client / C ventes export au cours, créance, statut ACCEPTED', async () => {
    const p = invoicePayload();
    const r = await run(doc('agri.invoice.issued', 'easyagri', p.externalKey, p));
    expect(r.status).toBe('POSTED');
    const number = (r as { number: string }).number;
    expect(number).toMatch(/^VT-2026-\d{5}$/);
    // 430 × 3,3812 = 1453,916 ; 570 × 3,3812 = 1927,284 ; client = somme exacte.
    expect(await lines(number)).toEqual([
      ['41100000', '3381.200', '0.000', 'C-FEU'],
      ['70700002', '0.000', '1453.916', null],
      ['70700002', '0.000', '1927.284', null],
    ]);
    const rc = await t.prisma.receivable.findUniqueOrThrow({ where: { invoiceNumber: p.invoiceNumber } });
    expect(rc.totalTnd.toFixed(3)).toBe('3381.200');
    expect(await statuses(p.externalKey)).toEqual([expect.objectContaining({ status: 'ACCEPTED', comptaNumber: number, reason: null })]);

    // Facture locale avec TVA 7 % : crédit TVA collectée.
    const loc = invoicePayload({ market: 'LOCAL', currency: 'TND', rate: '1.000000', customer: 'C-MGD', lines: [{ sku: 'TC-VRAC', quantityKg: '850.000', unitPrice: '3.200', amount: '2720.000' }], vat: '190.400' });
    const r2 = (await run(doc('agri.invoice.issued', 'easyagri', loc.externalKey, loc))) as { number: string };
    expect(await lines(r2.number)).toEqual([
      ['41100000', '2910.400', '0.000', 'C-MGD'],
      ['70700001', '0.000', '2720.000', null],
      ['43660000', '0.000', '190.400', null],
    ]);
    // Raison sociale reprise d'EasyAgri ; un renommage comptable n'est pas écrasé par l'envoi suivant.
    expect((await t.prisma.customer.findUniqueOrThrow({ where: { code: 'C-MGD' } })).name).toBe('Fresh Europe SARL');
    await t.http().patch(`${API}/customers/C-MGD`).set(admin.h).send({ name: 'Grossiste Ben Salah' }).expect(200);
    const loc2 = invoicePayload({ market: 'LOCAL', currency: 'TND', rate: '1.000000', customer: 'C-MGD', lines: [{ sku: 'TC-VRAC', quantityKg: '10.000', unitPrice: '3.000', amount: '30.000' }] });
    await run(doc('agri.invoice.issued', 'easyagri', loc2.externalKey, loc2));
    expect((await t.prisma.customer.findUniqueOrThrow({ where: { code: 'C-MGD' } })).name).toBe('Grossiste Ben Salah');
  });

  it('règles à égalité → anomalie REJECTED ; règle corrigée → retraitement, pièce passée', async () => {
    const rule = await t.http().post(`${API}/rules`).set(admin.h).send({ operation: 'SALE_REVENUE', key: 'TC-BARQ*', market: 'EXPORT', account: '70700001', priority: 10 }).expect(201);
    const p = invoicePayload({ lines: [{ sku: 'TC-BARQ-250', quantityKg: '100.000', unitPrice: '3.400', amount: '340.000' }] });
    const r = await run(doc('agri.invoice.issued', 'easyagri', p.externalKey, p));
    expect(r).toMatchObject({ status: 'ANOMALY', code: 'RULE_AMBIGUOUS' });
    expect(await statuses(p.externalKey)).toEqual([expect.objectContaining({ status: 'REJECTED', comptaNumber: null })]);
    const list = (await t.http().get(`${API}/anomalies?status=OPEN`).set(admin.h).expect(200)).body;
    const a = list.find((x: { externalKey: string }) => x.externalKey === p.externalKey);
    expect(a).toMatchObject({ code: 'RULE_AMBIGUOUS', sourceApp: 'easyagri' });

    // Test d'une règle avant correction.
    expect((await t.http().get(`${API}/rules/resolve?operation=SALE_REVENUE&key=TC-BARQ-250&market=EXPORT`).set(admin.h).expect(200)).body).toMatchObject({ ok: false, code: 'RULE_AMBIGUOUS' });
    await t.http().patch(`${API}/rules/${rule.body.id}`).set(admin.h).send({ priority: 50, account: '70700002' }).expect(200);
    // Une modification partielle ne remet pas les autres champs à leur valeur par défaut.
    expect((await t.prisma.imputationRule.findUniqueOrThrow({ where: { id: rule.body.id } })).market).toBe('EXPORT');
    const retry = (await t.http().post(`${API}/anomalies/${a.id}/retry`).set(admin.h).expect(201)).body;
    expect(retry.status).toBe('POSTED');
    expect((await lines(retry.number))[1]).toEqual(['70700002', '0.000', '1149.608', null]);
    expect((await t.prisma.anomaly.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('RESOLVED');
    expect((await statuses(p.externalKey)).map((s) => s.status)).toEqual(['REJECTED', 'ACCEPTED']);
    // La direction lit mais ne corrige pas.
    await t.http().post(`${API}/anomalies/${a.id}/retry`).set(direction.h).expect(403);
  });

  it('paie : charges, organismes, net, avances ; un second envoi du même mois est un doublon', async () => {
    const key = `zina-fresh/PAIE/2026-10-${randomUUID().slice(0, 4)}`;
    const p = {
      periodId: randomUUID(),
      period: '2026-10',
      externalKey: key,
      headcount: 20,
      gross: '10000.000',
      net: '7500.000',
      employerCost: '12500.000',
      contributions: [
        { code: 'CNSS_SALARIALE', amount: '918.000' },
        { code: 'IRPP', amount: '1200.000' },
        { code: 'CSS', amount: '50.000' },
        { code: 'CNSS_PATRONALE', amount: '1657.000' },
        { code: 'AT', amount: '50.000' },
        { code: 'TFP', amount: '100.000' },
        { code: 'FOPROLOS', amount: '100.000' },
      ],
      costBreakdown: [],
    };
    const r = (await run(doc('paie.period.approved', 'easypaie', key, p))) as { status: string; number: string };
    expect(r.status).toBe('POSTED');
    const e = await t.prisma.entry.findUniqueOrThrow({ where: { number: r.number } });
    expect(e.entryDate.toISOString().slice(0, 10)).toBe('2026-10-31');
    expect(e.totalDebit.toFixed(3)).toBe('12500.000');
    const by = (acc: string, side: 1 | 2) => (async () => (await lines(r.number)).filter((l) => l[0] === acc).reduce((a, l) => a + Number(l[side]), 0))();
    expect(await by('64000000', 1)).toBeCloseTo(10593);
    expect(await by('64700000', 1)).toBeCloseTo(1707);
    expect(await by('66100000', 1)).toBeCloseTo(200);
    expect(await by('45311000', 2)).toBeCloseTo(2625);
    expect(await by('43200000', 2)).toBeCloseTo(1200);
    expect(await by('43280000', 2)).toBeCloseTo(50);
    expect(await by('43600000', 2)).toBeCloseTo(200);
    expect(await by('42500000', 2)).toBeCloseTo(7500);
    expect(await by('42100000', 2)).toBeCloseTo(925);

    const dup = await run(doc('paie.period.approved', 'easypaie', key, p));
    expect(dup).toMatchObject({ status: 'ANOMALY', code: 'DUPLICATE' });
    const a = await t.prisma.anomaly.findFirstOrThrow({ where: { externalKey: key, status: 'OPEN' } });
    await t.http().post(`${API}/anomalies/${a.id}/dismiss`).set(admin.h).send({ reason: 'renvoi technique' }).expect(201);
    expect((await t.prisma.anomaly.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('DISMISSED');
  });

  it('stock : réception, sortie valorisée, transfert sans écriture', async () => {
    const mv = (over: object) => ({
      movementId: randomUUID(),
      type: 'RECEIPT',
      productId: randomUUID(),
      sku: 'ENG-NPK',
      productName: 'Engrais NPK 20-20-20',
      unit: 'kg',
      warehouseId: randomUUID(),
      warehouseCode: 'MAG-FERME',
      quantity: '100.000',
      unitCost: '2.500',
      totalCost: '250.000',
      currency: 'TND',
      balanceAfter: '100.000',
      lotNumber: null,
      expiryDate: null,
      referenceType: null,
      referenceId: null,
      reason: null,
      ...over,
    });
    const rec = mv({});
    const r1 = (await run(doc('stock.movement.posted', 'easystock', `zina-fresh/STOCK/${rec.movementId}`, rec))) as { number: string };
    expect(await lines(r1.number)).toEqual([
      ['31300003', '250.000', '0.000', null],
      ['40810000', '0.000', '250.000', null],
    ]);
    const out = mv({ type: 'ADJUSTMENT_OUT', quantity: '-10.000', totalCost: '-25.000', referenceType: 'CYCLE', referenceId: 'S01-2026-2027' });
    const r2 = (await run(doc('stock.movement.posted', 'easystock', `zina-fresh/STOCK/${out.movementId}`, out))) as { number: string };
    expect(r2.number).toMatch(/^ST-/);
    expect(await lines(r2.number)).toEqual([
      ['60300121', '25.000', '0.000', null],
      ['31300003', '0.000', '25.000', null],
    ]);
    const tr = mv({ type: 'TRANSFER_OUT', quantity: '-5.000', totalCost: '-12.500' });
    expect(await run(doc('stock.movement.posted', 'easystock', `zina-fresh/STOCK/${tr.movementId}`, tr))).toEqual({ status: 'IGNORED' });
  });

  it('encaissements en devise : gain puis perte de change, solde exact, EasyAgri informé', async () => {
    const p = invoicePayload({ lines: [{ sku: 'TC-VRAC', quantityKg: '400.000', unitPrice: '2.500', amount: '1000.000' }] });
    await run(doc('agri.invoice.issued', 'easyagri', p.externalKey, p));
    await t.http().post(`${API}/payments`).set(treso.h).send({ invoiceNumber: p.invoiceNumber, paidOn: '2026-11-25', amount: '1000.001', exchangeRate: '3.4' }).expect(422);
    const a = (await t.http().post(`${API}/payments`).set(treso.h).send({ invoiceNumber: p.invoiceNumber, paidOn: '2026-11-25', amount: '400', exchangeRate: '3.4' }).expect(201)).body;
    expect(a).toMatchObject({ paidCurrency: '400.000', remainingCurrency: '600.000', remainingTnd: '2028.720', fullyPaid: false });
    const e1 = await t.prisma.entry.findUniqueOrThrow({ where: { id: a.payments[0].entryId } });
    expect(await lines(e1.number)).toEqual([
      ['53200000', '1360.000', '0.000', null],
      ['41100000', '0.000', '1352.480', 'C-FEU'],
      ['75500000', '0.000', '7.520', null],
    ]);
    const b = (await t.http().post(`${API}/payments`).set(treso.h).send({ invoiceNumber: p.invoiceNumber, paidOn: '2026-11-30', amount: '600', exchangeRate: '3.3' }).expect(201)).body;
    expect(b).toMatchObject({ fullyPaid: true, remainingTnd: '0.000' });
    const e2 = await t.prisma.entry.findUniqueOrThrow({ where: { id: b.payments[1].entryId } });
    expect(await lines(e2.number)).toEqual([
      ['53200000', '1980.000', '0.000', null],
      ['41100000', '0.000', '2028.720', 'C-FEU'],
      ['65500000', '48.720', '0.000', null],
    ]);
    const matched = (await outbox(t, 'compta.payment.matched')).map((o) => o.payload as { invoiceNumber: string; amount: string; fullyPaid: boolean }).filter((x) => x.invoiceNumber === p.invoiceNumber);
    expect(matched).toEqual([expect.objectContaining({ amount: '400.000', fullyPaid: false }), expect.objectContaining({ amount: '600.000', fullyPaid: true })]);
    await t.http().post(`${API}/payments`).set(treso.h).send({ invoiceNumber: p.invoiceNumber, paidOn: '2026-11-30', amount: '1', exchangeRate: '3.3' }).expect(409);
    // Facture réglée : pas de contrepassation tant que les encaissements existent.
    const inv = await t.prisma.receivable.findUniqueOrThrow({ where: { invoiceNumber: p.invoiceNumber } });
    expect((await t.http().post(`${API}/entries/${inv.entryId}/reverse`).set(admin.h).send({ entryDate: '2026-11-30', reason: 'test' }).expect(409)).body.code).toBe('RECEIVABLE_HAS_PAYMENTS');
    // Contrepasser le second encaissement le retire de la facture et informe EasyAgri (montant négatif).
    const rev = (await t.http().post(`${API}/entries/${e2.id}/reverse`).set(admin.h).send({ entryDate: '2026-11-30', reason: 'chèque impayé' }).expect(201)).body;
    expect(rev.reversalOf.number).toBe(e2.number);
    const after = (await t.http().get(`${API}/receivables/${p.invoiceNumber}`).set(admin.h).expect(200)).body;
    expect(after).toMatchObject({ fullyPaid: false, remainingCurrency: '600.000', remainingTnd: '2028.720' });
    const last = (await outbox(t, 'compta.payment.matched')).map((o) => o.payload as { invoiceNumber: string; amount: string }).filter((x) => x.invoiceNumber === p.invoiceNumber).pop();
    expect(last).toMatchObject({ amount: '-600.000' });
    // Balance âgée : facture échue le 20/12/2026 → pas encore en retard au 17/12.
    const rl = (await t.http().get(`${API}/receivables`).set(direction.h).expect(200)).body;
    expect(rl.items.find((i: { invoiceNumber: string }) => i.invoiceNumber === p.invoiceNumber)).toBeTruthy();
  });

  it('saisie manuelle, pièces définitives, contrepassation unique, droits', async () => {
    const ok = (await t.http()
      .post(`${API}/entries`)
      .set(admin.h)
      .send({ journal: 'OD', entryDate: '2026-11-28', label: 'Frais bancaires novembre', lines: [{ account: '65500000', debit: '12,5' }, { account: '53200000', credit: '12.500' }] })
      .expect(201)).body;
    expect(ok).toMatchObject({ journal: 'OD', total: '12.500', origin: 'MANUAL' });
    const unb = await t.http().post(`${API}/entries`).set(admin.h).send({ journal: 'OD', entryDate: '2026-11-28', label: 'x', lines: [{ account: '65500000', debit: '10' }, { account: '53200000', credit: '9' }] }).expect(422);
    expect(unb.body.code).toBe('UNBALANCED');
    expect((await t.http().post(`${API}/entries`).set(admin.h).send({ journal: 'VT', entryDate: '2026-11-28', label: 'x', lines: [{ account: '41100000', debit: '1' }, { account: '70700001', credit: '1' }] }).expect(422)).body.code).toBe('JOURNAL_RESERVED');
    expect((await t.http().post(`${API}/entries`).set(admin.h).send({ journal: 'OD', entryDate: '2026-11-28', label: 'x', lines: [{ account: '99999999', debit: '1' }, { account: '53200000', credit: '1' }] }).expect(400)).body.code).toBe('VALIDATION_FAILED');
    await t.http().post(`${API}/entries`).set(direction.h).send({ journal: 'OD', entryDate: '2026-11-28', label: 'x', lines: [] }).expect(403);

    // La base refuse toute modification d'une pièce passée.
    await expect(t.prisma.entry.update({ where: { id: ok.id }, data: { label: 'modifié' } })).rejects.toThrow(/définitive/);
    await expect(t.prisma.entryLine.deleteMany({ where: { entryId: ok.id } })).rejects.toThrow(/définitive/);

    const rev = (await t.http().post(`${API}/entries/${ok.id}/reverse`).set(admin.h).send({ entryDate: '2026-11-29', reason: 'doublon' }).expect(201)).body;
    expect(rev.lines).toEqual([expect.objectContaining({ account: '65500000', debit: '0.000', credit: '12.500' }), expect.objectContaining({ account: '53200000', debit: '12.500', credit: '0.000' })]);
    expect((await t.http().post(`${API}/entries/${ok.id}/reverse`).set(admin.h).send({ entryDate: '2026-11-29', reason: 'encore' }).expect(409)).body.code).toBe('ALREADY_REVERSED');
    expect((await t.http().get(`${API}/entries/${ok.id}`).set(direction.h).expect(200)).body.reversedBy.number).toBe(rev.number);
  });

  it('clôture mensuelle, balance équilibrée, grand livre, exports', async () => {
    expect((await t.http().post(`${API}/periods/lock`).set(admin.h).send({ month: '2026-01' }).expect(201)).body.find((p: { month: string }) => p.month === '2026-01').locked).toBe(true);
    const locked = await t.http().post(`${API}/entries`).set(admin.h).send({ journal: 'OD', entryDate: '2026-01-15', label: 'x', lines: [{ account: '65500000', debit: '1' }, { account: '53200000', credit: '1' }] }).expect(422);
    expect(locked.body.code).toBe('MONTH_LOCKED');
    await t.http().delete(`${API}/periods/lock/2026-01`).set(admin.h).expect(200);
    expect((await t.http().post(`${API}/periods/lock`).set(admin.h).send({ month: '2099-01' }).expect(422)).body.code).toBe('MONTH_NOT_OVER');

    // Une paie de février reçue en mars, en anomalie, bloque la clôture de février (mois de la pièce, pas de la réception).
    const key = `zina-fresh/PAIE/2026-02-${randomUUID().slice(0, 4)}`;
    const late = { ...doc('paie.period.approved', 'easypaie', key, { periodId: randomUUID(), period: '2026-02', externalKey: key, headcount: 1, gross: '100.000', net: '90.000', employerCost: '100.000', contributions: [{ code: 'INCONNUE', amount: '10.000' }], costBreakdown: [] }), occurredAt: '2026-03-05T10:00:00.000Z' };
    expect(await run(late)).toMatchObject({ status: 'ANOMALY', code: 'RULE_MISSING' });
    const feb = (await t.http().get(`${API}/periods`).set(admin.h).expect(200)).body.find((p: { month: string }) => p.month === '2026-02');
    expect(feb?.openAnomalies).toBe(1);
    expect((await t.http().post(`${API}/periods/lock`).set(admin.h).send({ month: '2026-02' }).expect(409)).body.code).toBe('ANOMALIES_OPEN');
    const an = await t.prisma.anomaly.findFirstOrThrow({ where: { externalKey: key } });
    await t.http().post(`${API}/anomalies/${an.id}/dismiss`).set(admin.h).send({ reason: 'test' }).expect(201);

    const tb = (await t.http().get(`${API}/reports/trial-balance?from=2026-01-01&to=2026-12-31`).set(direction.h).expect(200)).body;
    expect(tb.total.debit).toBe(tb.total.credit);
    expect(tb.total.closing).toBe('0.000');
    expect(tb.classes.map((c: { cls: string }) => c.cls)).toEqual(expect.arrayContaining(['3', '4', '5', '6', '7']));
    const gl = (await t.http().get(`${API}/reports/ledger/41100000?from=2026-01-01&to=2026-12-31`).set(direction.h).expect(200)).body;
    expect(gl.lines.length).toBeGreaterThan(3);
    expect(gl.lines[gl.lines.length - 1].balance).toBe(gl.closing);
    const csv = await t.http().get(`${API}/reports/trial-balance.csv?from=2026-01-01&to=2026-12-31`).set(direction.h).expect(200);
    expect(csv.headers['content-disposition']).toContain('balance_2026-01-01_2026-12-31.csv');
    expect(csv.text).toContain('41100000;Clients;');
    const j = await t.http().get(`${API}/reports/journal.csv?from=2026-11-01&to=2026-11-30&journal=VT`).set(direction.h).expect(200);
    expect(j.text.split('\r\n')[0]).toContain('Journal;Pièce;Date;Compte');

    const dash = (await t.http().get(`${API}/dashboard`).set(direction.h).expect(200)).body;
    expect(dash.last12).toHaveLength(12);
    expect(Number(dash.receivables.tnd)).toBeGreaterThan(0);
    expect(nextInvoice()).toMatch(/^F-T/);
  });
});
