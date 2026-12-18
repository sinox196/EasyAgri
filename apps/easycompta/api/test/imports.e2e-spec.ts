import { API, createTestApp, Session, TestApp, userWithRole } from './helpers';

/** Reprise du plan comptable, des à-nouveaux et des créances ouvertes de l'ancien logiciel. */
describe('EasyCompta — imports de migration', () => {
  let t: TestApp;
  let admin: Session;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await userWithRole(t, 'COMPTA_ADMIN', 'Admin compta');
  });

  afterAll(() => t.close());

  const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.join(';')).join('\n'), 'utf8');
  const send = (kind: string, mode: 'verifier' | 'importer', body: Buffer, s: Session = admin) =>
    t.http().post(`${API}/imports/${kind}/${mode}`).set(s.h).set('Content-Type', 'application/octet-stream').set('X-File-Name', `${kind}.csv`).send(body);

  const anHeader = ['Date d’ouverture', 'Compte', 'Libellé', 'Tiers', 'Débit', 'Crédit'];
  const crHeader = ['N° facture', 'Code client', 'Nom du client', 'Marché', 'Devise', 'Taux de change', 'Date facture', 'Échéance', 'Montant facture', 'Déjà encaissé'];

  it('est réservé à l’administrateur et propose trois imports', async () => {
    const c = await userWithRole(t, 'COMPTABLE');
    await t.http().get(`${API}/imports`).set(c.h).expect(403);
    const list = await t.http().get(`${API}/imports`).set(admin.h).expect(200);
    expect(list.body.kinds.map((k: { kind: string }) => k.kind)).toEqual(['plan-comptable', 'a-nouveaux', 'creances']);
  });

  it('importe le plan comptable', async () => {
    const bad = await send('plan-comptable', 'verifier', csv([['Compte', 'Libellé'], ['8100000', 'Trop court'], ['89999999', 'Classe 8']])).expect(200);
    expect(bad.body.issues).toHaveLength(2);
    const ok = await send('plan-comptable', 'importer', csv([['Compte', 'Libellé'], ['10100000', 'Capital social'], ['41100099', 'Clients repris'], ['53200099', 'Banque reprise'], ['60100099', 'Achats repris']])).expect(200);
    expect(ok.body).toMatchObject({ committed: true });
    expect(ok.body.created + ok.body.updated).toBe(4);
  });

  it('refuse les créances avant les à-nouveaux', async () => {
    const res = await send('creances', 'verifier', csv([crHeader, ['F-OLD-1', 'MGROS', 'Magasin Général', 'Local', '', '', '01/12/2026', '31/12/2026', '1000', '']])).expect(200);
    expect(res.body.issues[0].message).toMatch(/à-nouveaux/);
  });

  it('passe les à-nouveaux en une pièce équilibrée, une seule fois', async () => {
    const unbalanced = await send(
      'a-nouveaux',
      'importer',
      csv([anHeader, ['01/01/2027', '53200099', 'Banque', '', '50000', ''], ['01/01/2027', '10100000', 'Capital', '', '', '40000'], ['01/01/2027', '60100099', 'Achats', '', '10', '']]),
    ).expect(200);
    expect(unbalanced.body.committed).toBe(false);
    const msgs = unbalanced.body.issues.map((i: { message: string }) => i.message).join(' | ');
    expect(msgs).toMatch(/déséquilibrée/);
    expect(msgs).toMatch(/classes 6 et 7/);

    const rows = [
      anHeader,
      ['01/01/2027', '53200099', 'Banque', '', '50 000,000', ''],
      ['01/01/2027', '41100099', 'Client local', 'MGROS', '1 500,000', ''],
      ['01/01/2027', '41100099', 'Client export', 'FRESHX', '6 770,000', ''],
      ['01/01/2027', '10100000', 'Capital', '', '', '58 270,000'],
    ];
    const ok = await send('a-nouveaux', 'importer', csv(rows)).expect(200);
    expect(ok.body).toMatchObject({ committed: true, created: 4 });
    const e = await t.prisma.entry.findFirstOrThrow({ where: { externalKey: 'migration:a-nouveaux' }, include: { lines: true } });
    expect(e.journal).toBe('AN');
    expect(e.number).toBe('AN-2027-00001');
    expect(e.totalDebit.toFixed(3)).toBe('58270.000');
    expect(e.lines).toHaveLength(4);

    const twice = await send('a-nouveaux', 'importer', csv(rows)).expect(200);
    expect(twice.body.committed).toBe(false);
    expect(twice.body.issues[0].message).toMatch(/déjà importés/);
  });

  it('importe les créances ouvertes, rapprochées du solde clients', async () => {
    const bad = await send(
      'creances',
      'verifier',
      csv([crHeader, ['F-OLD-1', 'MGROS', 'Magasin Général', 'Local', 'EUR', '3.3', '01/12/2026', '31/12/2026', '1000', ''], ['F-OLD-2', 'FRESHX', 'FreshX', 'Export', 'EUR', '', '01/12/2026', '30/11/2026', '2000', '2000']]),
    ).expect(200);
    const cols = bad.body.issues.map((i: { line: number; column: string }) => `${i.line}:${i.column}`);
    expect(cols).toEqual(expect.arrayContaining(['2:Devise', '3:Taux de change', '3:Échéance', '3:Déjà encaissé']));

    const ok = await send(
      'creances',
      'importer',
      csv([
        crHeader,
        ['F-OLD-1', 'MGROS', 'Magasin Général', 'Local', '', '', '01/12/2026', '31/12/2026', '1500', ''],
        ['F-OLD-2', 'FRESHX', 'FreshX GmbH', 'Export', 'EUR', '3,385', '20/11/2026', '19/01/2027', '2500', '500'],
      ]),
    ).expect(200);
    expect(ok.body).toMatchObject({ committed: true, created: 2 });
    expect(ok.body.notes.join(' ')).toContain('correspondent au solde clients');
    const r = await t.prisma.receivable.findUniqueOrThrow({ where: { invoiceNumber: 'F-OLD-2' } });
    expect(r.totalTnd.toFixed(3)).toBe('8462.500');
    expect(r.settledTnd.toFixed(3)).toBe('1692.500');
    expect(await t.prisma.customer.findUnique({ where: { code: 'FRESHX' } })).toMatchObject({ name: 'FreshX GmbH', market: 'EXPORT' });

    // Réimport : mise à jour, pas de doublon.
    const again = await send('creances', 'importer', csv([crHeader, ['F-OLD-1', 'MGROS', 'Magasin Général', 'Local', '', '', '01/12/2026', '15/01/2027', '1500', '']])).expect(200);
    expect(again.body).toMatchObject({ committed: true, created: 0, updated: 1 });
    expect(await t.prisma.receivable.count({ where: { invoiceNumber: { startsWith: 'F-OLD-' } } })).toBe(2);
  });

  it('contrepasser les à-nouveaux retire les créances reprises et permet de recommencer', async () => {
    const e = await t.prisma.entry.findFirstOrThrow({ where: { externalKey: 'migration:a-nouveaux' } });
    await t.http().post(`${API}/entries/${e.id}/reverse`).set(admin.h).send({ entryDate: '2027-01-01', reason: 'reprise à refaire' }).expect(201);
    expect(await t.prisma.receivable.count({ where: { invoiceNumber: { startsWith: 'F-OLD-' } } })).toBe(0);
    const check = await send('a-nouveaux', 'verifier', csv([anHeader, ['01/01/2027', '53200099', 'Banque', '', '100', ''], ['01/01/2027', '10100000', 'Capital', '', '', '100']])).expect(200);
    expect(check.body.issues).toEqual([]);
  });
});
