import { API, createTestApp, employee, Session, TestApp, userWithRole } from './helpers';

/** Reprise des fiches paie de l'ancien logiciel. */
describe('EasyPaie — imports de migration', () => {
  let t: TestApp;
  let admin: Session;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await userWithRole(t, 'PAIE_ADMIN', 'Admin paie');
    const a = await employee(t, { payRegime: 'AGRICOLE' });
    const b = await employee(t, { payRegime: 'NON_AGRICOLE' });
    await t.prisma.employee.update({ where: { id: a.id }, data: { matricule: 'ZF-00700' } });
    await t.prisma.employee.update({ where: { id: b.id }, data: { matricule: 'ZF-00701' } });
  });

  afterAll(() => t.close());

  const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.join(';')).join('\n'), 'utf8');
  const send = (mode: 'verifier' | 'importer', body: Buffer, s: Session = admin) =>
    t.http().post(`${API}/imports/profils/${mode}`).set(s.h).set('Content-Type', 'application/octet-stream').set('X-File-Name', 'profils.csv').send(body);
  const header = ['Matricule', 'Mode de paie', 'Salaire de base', 'Taux journalier', 'Heures par semaine', 'Régime CNSS', 'Chef de famille', 'Enfants', 'RIB', 'Banque'];

  it('est réservé à l’administrateur de la paie', async () => {
    const agent = await userWithRole(t, 'PAIE_AGENT');
    await t.http().get(`${API}/imports`).set(agent.h).expect(403);
    const list = await t.http().get(`${API}/imports`).set(admin.h).expect(200);
    expect(list.body.kinds.map((k: { kind: string }) => k.kind)).toEqual(['profils']);
  });

  it('signale salarié inconnu, taux manquant et RIB invalide sans rien écrire', async () => {
    const res = await send(
      'importer',
      csv([
        header,
        ['ZF-00700', 'Journalier', '', '', '48', '', 'oui', '2', '', ''],
        ['ZF-09999', 'Mensuel', '1 200,000', '', '', '', '', '', '', ''],
        ['ZF-00701', 'Mensuel', '950', '', '', 'RSNA', 'non', '0', '0800 6012', 'BNA'],
      ]),
    ).expect(200);
    expect(res.body.committed).toBe(false);
    const cols = res.body.issues.map((i: { line: number; column: string }) => `${i.line}:${i.column}`);
    expect(cols).toEqual(expect.arrayContaining(['2:Taux journalier', '3:Matricule', '4:RIB']));
    expect(await t.prisma.payProfile.count()).toBe(0);
  });

  it('importe les fiches, déduit le régime CNSS, puis met à jour sans doublon', async () => {
    const rows = [
      header,
      ['ZF-00700', 'Journalier', '', '18,500', '48', '', 'oui', '2', '', ''],
      ['ZF-00701', 'Mensuel', '1 250,000', '', '40', 'RSNA', 'non', '0', '08 006 0123456789012 34', 'BNA'],
    ];
    const ok = await send('importer', csv(rows)).expect(200);
    expect(ok.body).toMatchObject({ committed: true, created: 2, updated: 0 });
    const a = await t.prisma.payProfile.findFirstOrThrow({ where: { employee: { matricule: 'ZF-00700' } } });
    expect(a).toMatchObject({ payMode: 'JOURNALIER', cnssRegime: 'RSAA', headOfFamily: true, children: 2, baseSalary: null });
    expect(a.dailyRate?.toFixed(3)).toBe('18.500');
    const b = await t.prisma.payProfile.findFirstOrThrow({ where: { employee: { matricule: 'ZF-00701' } } });
    expect(b).toMatchObject({ payMode: 'MENSUEL', cnssRegime: 'RSNA', weeklyHours: 40, rib: '08006012345678901234', bank: 'BNA' });
    expect(b.baseSalary?.toFixed(3)).toBe('1250.000');

    rows[2][2] = '1 300,000';
    const again = await send('importer', csv(rows)).expect(200);
    expect(again.body).toMatchObject({ committed: true, created: 0, updated: 2 });
    const b2 = await t.prisma.payProfile.findFirstOrThrow({ where: { employee: { matricule: 'ZF-00701' } } });
    expect(b2.baseSalary?.toFixed(3)).toBe('1300.000');
    expect(b2.version).toBe(2);
    expect(await t.prisma.payProfile.count()).toBe(2);
  });
});
