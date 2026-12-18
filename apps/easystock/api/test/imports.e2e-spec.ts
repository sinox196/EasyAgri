import { addMember, API, createOrg, createTestApp, OrgSession, stockOf, TestApp } from './helpers';

/** Reprise des articles, fournisseurs et du stock initial de l'ancien logiciel. */
describe('EasyStock — imports de migration', () => {
  let t: TestApp;
  let org: OrgSession;
  let depot: string;

  beforeAll(async () => {
    t = await createTestApp();
    org = await createOrg(t, 'Reprise');
    depot = (await t.prisma.warehouse.findUniqueOrThrow({ where: { id: org.warehouseId } })).code.toUpperCase();
  });

  afterAll(() => t.close());

  const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.join(';')).join('\n'), 'utf8');
  const send = (kind: string, mode: 'verifier' | 'importer', body: Buffer, s: OrgSession = org) =>
    t.http().post(`${API}/imports/${kind}/${mode}`).set(s.h).set('Content-Type', 'application/octet-stream').set('X-File-Name', `${kind}.csv`).send(body);

  it('est réservé aux administrateurs de l’organisation', async () => {
    const clerk = await addMember(t, org, 'MANAGER');
    await t.http().get(`${API}/imports`).set(clerk.h).expect(403);
    const list = await t.http().get(`${API}/imports`).set(org.h).expect(200);
    expect(list.body).toMatchObject({ app: 'EasyStock' });
    expect(list.body.kinds.map((k: { kind: string }) => k.kind)).toEqual(['produits', 'fournisseurs', 'stock-initial']);
    const tpl = await t.http().get(`${API}/imports/stock-initial/modele`).set(org.h).expect(200);
    expect(tpl.headers['content-type']).toContain('spreadsheetml');
  });

  it('importe les articles puis le stock initial par lot, une seule fois', async () => {
    const products = await send(
      'produits',
      'importer',
      csv([
        ['Code article', 'Désignation', 'Catégorie', 'Unité', 'Prix d’achat', 'Stock mini', 'Suivi par lot', 'Date de péremption', 'Code-barres'],
        ['cart-exp', 'Carton export 5 kg', 'Emballages', 'pc', '1,850', '500', 'non', '', '6190000000017'],
        ['ENG-NPK', 'Engrais NPK 20-20-20', 'Intrants', 'kg', '4,200', '', 'oui', 'oui', ''],
      ]),
    ).expect(200);
    expect(products.body).toMatchObject({ committed: true, created: 2 });
    const npk = await t.prisma.product.findFirstOrThrow({ where: { organizationId: org.orgId, sku: 'ENG-NPK' } });
    expect(npk).toMatchObject({ tracking: 'LOT', hasExpiry: true, allowFractionalQty: true });

    const header = ['Code article', 'Dépôt', 'Quantité', 'Coût unitaire', 'N° lot', 'Date de péremption'];
    const bad = await send(
      'stock-initial',
      'verifier',
      csv([header, ['CART-EXP', depot, '10,5', '', '', ''], ['ENG-NPK', depot, '250', '4.1', '', ''], ['INCONNU', 'NULLEPART', '1', '', '', '']]),
    ).expect(200);
    const cols = bad.body.issues.map((i: { line: number; column: string }) => `${i.line}:${i.column}`);
    expect(cols).toEqual(expect.arrayContaining(['2:Quantité', '3:N° lot', '3:Date de péremption', '4:Code article', '4:Dépôt']));

    const rows = csv([header, ['CART-EXP', depot, '800', '', '', ''], ['ENG-NPK', depot, '250,5', '4.1', 'L2026-11', '30/06/2028']]);
    const ok = await send('stock-initial', 'importer', rows).expect(200);
    expect(ok.body).toMatchObject({ committed: true, created: 2 });
    const cart = await t.prisma.product.findFirstOrThrow({ where: { organizationId: org.orgId, sku: 'CART-EXP' } });
    expect(await stockOf(t, org, cart.id)).toMatchObject({ onHand: 800 });
    expect(await stockOf(t, org, npk.id)).toMatchObject({ onHand: 250.5 });
    const mv = await t.prisma.inventoryMovement.findFirstOrThrow({ where: { productId: cart.id } });
    expect(mv).toMatchObject({ type: 'OPENING', referenceType: 'MIGRATION' });
    expect(mv.unitCost?.toFixed(3)).toBe('1.850');

    const twice = await send('stock-initial', 'importer', rows).expect(200);
    expect(twice.body.committed).toBe(false);
    expect(twice.body.issues[0].message).toMatch(/déjà du stock/);
  });

  it('importe les fournisseurs et les met à jour par leur code', async () => {
    const header = ['Code fournisseur', 'Nom', 'Ville', 'E-mail', 'Délai de paiement (jours)'];
    const bad = await send('fournisseurs', 'importer', csv([header, ['SOTEMBAL', 'Sotembal', 'Sfax', 'pas-un-mail', '60']])).expect(200);
    expect(bad.body.issues[0]).toMatchObject({ column: 'E-mail' });
    const ok = await send('fournisseurs', 'importer', csv([header, ['SOTEMBAL', 'Sotembal', 'Sfax', 'achats@sotembal.test', '60']])).expect(200);
    expect(ok.body).toMatchObject({ committed: true, created: 1 });
    const again = await send('fournisseurs', 'importer', csv([header, ['sotembal', 'Sotembal SARL', 'Sfax', '', '90']])).expect(200);
    expect(again.body).toMatchObject({ committed: true, created: 0, updated: 1 });
    const s = await t.prisma.supplier.findMany({ where: { organizationId: org.orgId, code: 'SOTEMBAL' } });
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ name: 'Sotembal SARL', paymentTermsDays: 90 });
  });
});
