import { API, createTestApp, Session, sites, TestApp, userWithRole } from './helpers';

/** Reprise des données de l'ancien logiciel : vérification sans écriture, puis import tout ou rien. */
describe('EasyRH — imports de migration', () => {
  let t: TestApp;
  let admin: Session;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await userWithRole(t, 'RH_ADMIN', 'Admin RH');
    await sites(t);
  });

  afterAll(() => t.close());

  const csv = (rows: string[][]) => Buffer.from('\uFEFF' + rows.map((r) => r.join(';')).join('\r\n'), 'utf8');
  const send = (kind: string, mode: 'verifier' | 'importer', body: Buffer, s: Session = admin, name = `${kind}.csv`) =>
    t.http().post(`${API}/imports/${kind}/${mode}`).set(s.h).set('Content-Type', 'application/octet-stream').set('X-File-Name', encodeURIComponent(name)).send(body);

  const header = ['Matricule', 'Nom', 'Prénom', 'Sites', 'Équipe', "Date d'embauche", 'Type de contrat', 'Régime CNSS', 'Poste', 'Fin du contrat', 'CIN', 'Date de sortie', 'Motif de sortie'];

  it('liste les imports et fournit le modèle Excel', async () => {
    const list = await t.http().get(`${API}/imports`).set(admin.h).expect(200);
    expect(list.body.app).toBe('EasyRH');
    expect(list.body.kinds.map((k: { kind: string }) => k.kind)).toEqual(['sites', 'equipes', 'salaries', 'habilitations', 'grille', 'profils']);
    const tpl = await t
      .http()
      .get(`${API}/imports/salaries/modele`)
      .set(admin.h)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(tpl.headers['content-type']).toContain('spreadsheetml');
    expect(tpl.headers['content-disposition']).toContain('modele-easyrh-salaries.xlsx');
    expect((tpl.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    await t.http().get(`${API}/imports/inconnu/modele`).set(admin.h).expect(404);
  });

  it('réserve les imports à l’administrateur', async () => {
    const agent = await userWithRole(t, 'RH_AGENT');
    await t.http().get(`${API}/imports`).set(agent.h).expect(403);
    await send('sites', 'verifier', csv([['Code site', 'Nom'], ['SERRES', 'Serres']]), agent).expect(403);
  });

  it('refuse un PDF avec une explication et exige un fichier', async () => {
    const pdf = await send('salaries', 'verifier', Buffer.from('%PDF-1.7\n1 0 obj'), admin, 'liste.pdf').expect(200);
    expect(pdf.body.committed).toBe(false);
    expect(pdf.body.issues[0].message).toMatch(/PDF/);
    await t.http().post(`${API}/imports/sites/verifier`).set(admin.h).set('Content-Type', 'application/octet-stream').expect(422);
  });

  it('importe sites et équipes, puis salariés : vérification sans écriture, puis tout ou rien', async () => {
    const s = await send('sites', 'importer', csv([['Code site', 'Nom'], ['SERRES', 'Serres de Bouficha']])).expect(200);
    expect(s.body).toMatchObject({ committed: true, created: 1 });
    const e = await send('equipes', 'importer', csv([['Code équipe', 'Nom', 'Site'], ['SERRE-9', 'Serre 9', 'SERRES'], ['EMBAL-9', 'Emballage', 'STATION']])).expect(200);
    expect(e.body).toMatchObject({ committed: true, created: 2 });

    const bad = csv([
      header,
      ['ZF-00510', 'Trabelsi', 'Sonia', 'FERME', 'SERRE-9', '01/09/2024', 'Saisonnier', 'Agricole', 'Cueilleuse', '31/05/2027', '01234567', '', ''],
      ['ZF-00511', 'Jlassi', 'Karim', 'NULLEPART', '', '2025-01-15', 'CDI', 'Non agricole', 'Magasinier', '', '123', '', ''],
      ['ZF-00510', 'Doublon', 'X', 'FERME', '', '01/01/2025', 'CDD', 'Agricole', 'Ouvrier', '', '', '', ''],
    ]);
    const checked = await send('salaries', 'verifier', bad).expect(200);
    expect(checked.body.committed).toBe(false);
    const msgs = checked.body.issues.map((i: { line: number; column?: string; message: string }) => `${i.line}|${i.column}|${i.message}`);
    expect(msgs).toEqual(expect.arrayContaining([expect.stringMatching(/^4\|Matricule\|en double/)]));
    // L'import refuse aussi : rien n'est écrit.
    const refused = await send('salaries', 'importer', bad).expect(200);
    expect(refused.body.committed).toBe(false);
    expect(await t.prisma.employee.count({ where: { matricule: { in: ['ZF-00510', 'ZF-00511'] } } })).toBe(0);

    // Une fois le doublon retiré, les contrôles métier signalent le site inconnu et le CIN invalide.
    const rows = [
      header,
      ['ZF-00511', 'Jlassi', 'Karim', 'NULLEPART', '', '2025-01-15', 'CDI', 'Non agricole', 'Magasinier', '', '123', '', ''],
    ];
    const business = await send('salaries', 'verifier', csv(rows)).expect(200);
    expect(business.body.issues.map((i: { column?: string }) => i.column)).toEqual(expect.arrayContaining(['Sites', 'CIN']));

    const good = csv([
      header,
      ['ZF-00510', 'Trabelsi', 'Sonia', 'FERME', 'SERRE-9', '01/09/2024', 'Saisonnier', 'Agricole', 'Cueilleuse', '31/05/2027', '01234567', '', ''],
      ['ZF-00511', 'Jlassi', 'Karim', 'STATION, FERME', 'EMBAL-9', '2025-01-15', 'CDI', 'Non agricole', 'Magasinier', '', '', '', ''],
      ['ZF-00512', 'Mansour', 'Hela', 'FERME', '', '01/03/2025', 'Saisonnier', 'Agricole', 'Cueilleuse', '30/11/2025', '', '30/11/2025', 'Fin de saison'],
    ]);
    const ok = await send('salaries', 'verifier', good).expect(200);
    expect(ok.body).toMatchObject({ total: 3, valid: 3, committed: false, issues: [] });
    expect(await t.prisma.employee.count({ where: { matricule: 'ZF-00510' } })).toBe(0);

    const done = await send('salaries', 'importer', good).expect(200);
    expect(done.body).toMatchObject({ committed: true, created: 3, updated: 0 });

    const sonia = await t.prisma.employee.findUniqueOrThrow({ where: { matricule: 'ZF-00510' }, include: { contracts: true, identity: true, team: true } });
    expect(sonia.team?.code).toBe('SERRE-9');
    expect(sonia.contracts).toHaveLength(1);
    expect(sonia.contracts[0].type).toBe('SAISONNIER');
    expect(sonia.identity?.cin).toBe('01234567');
    const karim = await t.prisma.employee.findUniqueOrThrow({ where: { matricule: 'ZF-00511' }, include: { sites: true } });
    expect(karim.sites).toHaveLength(2);
    const hela = await t.prisma.employee.findUniqueOrThrow({ where: { matricule: 'ZF-00512' } });
    expect(hela.status).toBe('LEFT');

    const events = await t.prisma.outboxEvent.findMany({ where: { topic: 'rh.employee.upserted', subject: { in: [sonia.id, karim.id, hela.id].map((id) => `employee:${id}`) } } });
    expect(events.length).toBeGreaterThanOrEqual(3);
    const audit = await t.prisma.auditLog.findFirst({ where: { action: 'import.salaries' } });
    expect(audit).not.toBeNull();

    // Le prochain matricule automatique passe après le plus grand matricule importé.
    const created = await t
      .http()
      .post(`${API}/employees`)
      .set(admin.h)
      .send({
        firstName: 'Nouveau',
        lastName: 'Salarié',
        siteIds: [(await t.prisma.site.findUniqueOrThrow({ where: { code: 'FERME' } })).id],
        hiredOn: '2026-03-01',
        contract: { type: 'CDI', payRegime: 'AGRICOLE', position: 'Ouvrier', startOn: '2026-03-01' },
      })
      .expect(201);
    expect(Number(String(created.body.matricule).split('-')[1])).toBeGreaterThan(512);

    // Réimporter met à jour sans doublon.
    const again = await send('salaries', 'importer', csv([header, ['ZF-00510', 'Trabelsi', 'Sonia', 'FERME', 'SERRE-9', '01/09/2024', 'Saisonnier', 'Agricole', 'Cheffe de rang', '31/05/2027', '01234567', '', '']])).expect(200);
    expect(again.body).toMatchObject({ committed: true, created: 0, updated: 1 });
    const after = await t.prisma.employee.findUniqueOrThrow({ where: { matricule: 'ZF-00510' }, include: { contracts: true } });
    expect(after.contracts).toHaveLength(1);
    expect(after.contracts[0].position).toBe('Cheffe de rang');
  });

  it('importe les habilitations d’un salarié connu', async () => {
    const h = csv([
      ['Matricule', 'Code', 'Libellé', 'Délivrée le', "Valable jusqu'au"],
      ['ZF-00510', 'APTITUDE_MEDICALE', '', '15/01/2026', '14/01/2027'],
      ['ZF-99999', 'CACES', 'Chariot', '', ''],
    ]);
    const res = await send('habilitations', 'importer', h).expect(200);
    expect(res.body.committed).toBe(false);
    expect(res.body.issues).toEqual([expect.objectContaining({ line: 3, column: 'Matricule' })]);
    const ok = await send('habilitations', 'importer', csv([['Matricule', 'Code', 'Libellé', 'Délivrée le', "Valable jusqu'au"], ['ZF-00510', 'APTITUDE_MEDICALE', '', '15/01/2026', '14/01/2027']])).expect(200);
    expect(ok.body).toMatchObject({ committed: true, created: 1 });
  });
});
