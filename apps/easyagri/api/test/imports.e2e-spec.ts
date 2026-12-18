import { API, createTestApp, Session, TestApp, userWithRole } from './helpers';

/** Reprise des serres, cycles et clients de l'ancien logiciel. */
describe('EasyAgri — imports de migration', () => {
  let t: TestApp;
  let admin: Session;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await userWithRole(t, 'AGRI_ADMIN', 'Admin agri');
  });

  afterAll(() => t.close());

  const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.join(';')).join('\n'), 'utf8');
  const send = (kind: string, mode: 'verifier' | 'importer', body: Buffer, s: Session = admin) =>
    t.http().post(`${API}/imports/${kind}/${mode}`).set(s.h).set('Content-Type', 'application/octet-stream').set('X-File-Name', `${kind}.csv`).send(body);

  it('est réservé à l’administrateur', async () => {
    const chef = await userWithRole(t, 'CHEF_CULTURE');
    await t.http().get(`${API}/imports`).set(chef.h).expect(403);
    const list = await t.http().get(`${API}/imports`).set(admin.h).expect(200);
    expect(list.body.kinds.map((k: { kind: string }) => k.kind)).toEqual(['serres', 'cycles', 'clients']);
  });

  it('importe serres puis cycles (en cours et clôturés)', async () => {
    const s = await send('serres', 'importer', csv([['Code serre', 'Nom', 'Surface (m²)'], ['IM1', 'Serre import 1', '5 000'], ['IM2', 'Serre import 2', '4200']])).expect(200);
    expect(s.body).toMatchObject({ committed: true, created: 2 });

    const header = ['Serre', 'Campagne', 'Variété', 'Article', 'Date de plantation', 'Fin prévue', 'Objectif (kg)', 'Date de clôture'];
    const bad = await send(
      'cycles',
      'verifier',
      csv([
        header,
        ['IM1', '2026-2027', 'Sakura', 'TC-VRAC', '15/09/2026', '31/05/2027', '60000', ''],
        ['IM1', '2027-2028', 'Sakura', 'TC-VRAC', '15/09/2027', '', '', ''],
        ['IMX', '2026-2027', 'Sakura', 'TC-VRAC', '15/09/2026', '', '', ''],
        ['IM2', '26-27', 'Sakura', 'TC-VRAC', '15/09/2026', '01/09/2026', '', ''],
      ]),
    ).expect(200);
    const found = bad.body.issues.map((i: { line: number; column: string }) => `${i.line}:${i.column}`);
    expect(found).toEqual(expect.arrayContaining(['3:Date de clôture', '4:Serre', '5:Campagne', '5:Fin prévue']));

    const rows = [
      header,
      ['IM1', '2025-2026', 'Sakura', 'TC-VRAC', '10/09/2025', '31/05/2026', '55000', '30/05/2026'],
      ['IM1', '2026-2027', 'Sakura', 'TC-VRAC', '15/09/2026', '31/05/2027', '60 000', ''],
      ['IM2', '2026-2027', 'Juanita', 'TC-GRAPPE', '20/09/2026', '', '', ''],
    ];
    const ok = await send('cycles', 'importer', csv(rows)).expect(200);
    expect(ok.body).toMatchObject({ committed: true, created: 3 });
    const old = await t.prisma.cycle.findUniqueOrThrow({ where: { code: 'IM1-2025-2026' } });
    expect(old.status).toBe('CLOSED');
    const cur = await t.prisma.cycle.findUniqueOrThrow({ where: { code: 'IM1-2026-2027' } });
    expect(cur.status).toBe('ACTIVE');
    expect(cur.targetKg?.toFixed(0)).toBe('60000');

    rows[3][2] = 'Sakura';
    const again = await send('cycles', 'importer', csv(rows)).expect(200);
    expect(again.body).toMatchObject({ committed: true, created: 0, updated: 3 });
    expect((await t.prisma.cycle.findUniqueOrThrow({ where: { code: 'IM2-2026-2027' } })).variety).toBe('Sakura');
  });

  it('importe les clients et contrôle devise et pays', async () => {
    const header = ['Code client', 'Nom', 'Pays', 'Marché', 'Devise', 'Délai de paiement (jours)'];
    const bad = await send('clients', 'importer', csv([header, ['MGROS', 'Magasin Général', 'TN', 'Local', 'EUR', ''], ['FRESHX', 'FreshX', 'D1', 'Export', 'EUR', '60']])).expect(200);
    expect(bad.body.committed).toBe(false);
    expect(bad.body.issues.map((i: { column: string }) => i.column)).toEqual(expect.arrayContaining(['Devise', 'Pays']));
    const ok = await send('clients', 'importer', csv([header, ['MGROS', 'Magasin Général', 'tn', 'local', 'tnd', ''], ['FRESHX', 'FreshX GmbH', 'DE', 'Export', 'EUR', '60']])).expect(200);
    expect(ok.body).toMatchObject({ committed: true, created: 2 });
    expect(await t.prisma.customer.findUniqueOrThrow({ where: { code: 'MGROS' } })).toMatchObject({ country: 'TN', market: 'LOCAL', currency: 'TND', paymentTermsDays: 30 });
  });
});
