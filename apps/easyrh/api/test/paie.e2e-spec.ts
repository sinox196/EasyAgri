import { validatePayload } from '@easy/contracts';
import { DEFAULT_BAREME } from '@easy/rh-shared';
import { API, createTestApp, profileBody, rhEmployee, Session, sites, TestApp, userWithRole } from './helpers';

/**
 * Paie dans EasyRH & Paie (un seul logiciel, une seule base) : grille, bulletin au format de l'ancien
 * logiciel, double validation, événement vers EasyCompta. Données fictives.
 */
describe('Paie', () => {
  let t: TestApp;
  let rh: Session;
  let agent: Session;
  let direction: Session;
  let comptable: Session;
  let chef: Session;

  beforeAll(async () => {
    t = await createTestApp();
    rh = await userWithRole(t, 'RH_ADMIN', 'Admin RH');
    agent = await userWithRole(t, 'PAIE_AGENT', 'Agent paie');
    direction = await userWithRole(t, 'DIRECTION', 'Direction');
    comptable = await userWithRole(t, 'COMPTABLE', 'Comptable');
    chef = await userWithRole(t, 'CHEF_PRODUCTION', 'Chef production');
  });

  afterAll(() => t.close());

  it('au démarrage : barème légal, grille A / 1 et paramètres du bulletin', async () => {
    const cur = await t.http().get(`${API}/paie/baremes/current`).set(agent.h).expect(200);
    expect(cur.body.regimes.RSAA.employee).toBe('7.49');
    const g = await t.http().get(`${API}/paie/grades`).set(agent.h).expect(200);
    expect(g.body).toEqual([expect.objectContaining({ category: 'A', echelon: 1, baseSalary: '528.320', technicityPerDay: '1.084' })]);
    await t.http().put(`${API}/paie/grades`).set(agent.h).send({ category: 'B', echelon: 1, baseSalary: '600' }).expect(403);
    await t.http().get(`${API}/paie/grades`).set(chef.h).expect(403);
    const s = await t.http().get(`${API}/paie/settings`).set(agent.h).expect(200);
    expect(s.body.rendementLabel).toBe('Prime de rendement');
  });

  it('chaque salarié RH a sa fiche paie, sans saisie en double', async () => {
    const f = await sites(t);
    const e = await rhEmployee(t, rh, f);
    const list = await t.http().get(`${API}/paie/employees?profile=MISSING`).set(agent.h).expect(200);
    expect(list.body.map((x: { id: string }) => x.id)).toContain(e.id);
    // Grille inconnue refusée ; grille connue : salaire repris de la grille.
    await t.http().put(`${API}/paie/employees/${e.id}/profile`).set(agent.h).send(profileBody({ category: 'Z' })).expect(422);
    await t.http().put(`${API}/paie/employees/${e.id}/profile`).set(agent.h).send(profileBody({ category: null, echelon: null })).expect(422);
    await t.http().put(`${API}/paie/employees/${e.id}/profile`).set(agent.h).send(profileBody({ rib: '123' })).expect(400);
    await t.http().put(`${API}/paie/employees/${e.id}/profile`).set(agent.h).send(profileBody()).expect(200);
    const one = await t.http().get(`${API}/paie/employees/${e.id}`).set(agent.h).expect(200);
    expect(one.body.resolvedBase).toBe('528.320');
    // Le comptable n'ouvre pas les fiches paie individuelles (il a le livre de paie et les virements).
    await t.http().get(`${API}/paie/employees/${e.id}`).set(comptable.h).expect(403);
    // Un changement dans le dossier RH (sortie) se voit tout de suite dans la paie.
    const g = await t.http().get(`${API}/paie/grades`).set(agent.h).expect(200);
    expect(g.body[0].employees).toBeGreaterThanOrEqual(1);
    await t.http().delete(`${API}/paie/grades/${g.body[0].id}`).set(rh.h).expect(409);
  });

  describe('bulletin de février (exemple fictif aux règles de Zina Fresh)', () => {
    let periodId: string;
    let empId: string;

    beforeAll(async () => {
      const f = await sites(t);
      const e = await rhEmployee(t, rh, f, { firstName: 'Salah', lastName: 'Test Bulletin' });
      empId = e.id;
      await t.http().put(`${API}/paie/employees/${e.id}/profile`).set(agent.h).send(profileBody({ rib: '08006000123456789012', bank: 'STB', cnssNumber: '1234567-89' })).expect(200);
      await t.http().put(`${API}/paie/settings`).set(rh.h).send({ rendementLabel: 'Prime sanitaire', companyAddress: 'Route fictive, Gabès', companyCnss: '00000000', payDay: 11 }).expect(200);
      // Prime de 181,291 DT saisie par le chef de production et envoyée à la paie.
      const acts = (await t.http().get(`${API}/rendement/activities`).set(chef.h).expect(200)).body as { id: string; code: string }[];
      const sheet = (await t.http().post(`${API}/rendement/sheets`).set(chef.h).send({ month: '2026-02', activityId: acts.find((a) => a.code === 'ASSISTANCE')!.id }).expect(201)).body;
      const lines = await t
        .http()
        .put(`${API}/rendement/sheets/${sheet.id}/lines`)
        .set(chef.h)
        .send({ lines: [{ employeeId: e.id, data: { note: '0', presenceDays: '0', extras: [{ label: 'Prime', qty: '1', rate: '181.291' }] } }] })
        .expect(200);
      expect(lines.body.total).toBe('181.291');
      await t.http().post(`${API}/rendement/sheets/${sheet.id}/submit`).set(chef.h).expect(201);
    });

    it('calcule le bulletin ligne par ligne au millime', async () => {
      periodId = (await t.http().post(`${API}/paie/periods`).set(agent.h).send({ month: '2026-02' }).expect(201)).body.id;
      await t.http().put(`${API}/paie/periods/${periodId}/variables/${empId}`).set(agent.h).send({ absenceDays: '3', overtimeNormal: '3' }).expect(200);
      const c = await t.http().post(`${API}/paie/periods/${periodId}/calculate`).set(agent.h).expect(201);
      const row = c.body.rows.find((x: { employeeId: string }) => x.employeeId === empId);
      expect(row.rendement).toBe('181.291');
      expect(row.payslip.gross).toBe('501.817');
      expect(row.payslip.net).toBe('643.262');
      expect(c.body.rendementSheets).toEqual([expect.objectContaining({ activity: 'Assistance + traitement', status: 'SUBMITTED', total: '181.291' })]);

      const b = await t.http().get(`${API}/paie/periods/${periodId}/payslips/${empId}`).set(agent.h).expect(200);
      const by = (no: string) => b.body.result.lines.find((l: { no: string }) => l.no === no);
      expect(by('10')).toMatchObject({ base: '528.320', amount: '528.320' });
      expect(by('20')).toMatchObject({ label: 'Prime Technicité', qty: '23.000', amount: '24.932' });
      expect(by('36')).toMatchObject({ qty: '3.000', amount: '-60.960' });
      expect(by('40')).toMatchObject({ rate: '125.000', amount: '9.525' });
      expect(by('1000')).toMatchObject({ rate: '7.490', amount: '-37.586' });
      expect(by('*000').amount).toBe('461.971');
      expect(by('*001')).toMatchObject({ label: 'Prime sanitaire', amount: '181.291' });
      expect(by('*553').amount).toBe('643.262');
      // En-tête du bulletin
      expect(b.body.company).toMatchObject({ name: 'Zina Fresh', address: 'Route fictive, Gabès', cnssNumber: '00000000' });
      expect(b.body.period.payDate).toBe('2026-03-11');
      expect(b.body.snapshot.employee).toMatchObject({ maritalStatus: 'MARIE', category: 'A', echelon: 1, service: 'Palissage', department: 'ZINA FRESH', fonction: 'Ouvrier', paymentMode: 'VIREMENT', cnssNumber: '1234567-89' });
      expect(b.body.payment.ribEnd).toBe('9012');
      await t.http().get(`${API}/paie/periods/${periodId}/payslips/${empId}`).set(comptable.h).expect(403);

      const all = await t.http().get(`${API}/paie/periods/${periodId}/payslips`).set(agent.h).expect(200);
      expect(all.body.slips.map((s: { employeeId: string }) => s.employeeId)).toContain(empId);
    });

    it('double validation, période figée, événement vers EasyCompta sans donnée individuelle', async () => {
      await t.http().post(`${API}/paie/periods/${periodId}/prepare`).set(agent.h).expect(201);
      await t.http().post(`${API}/paie/periods/${periodId}/approve`).set(agent.h).send({}).expect(403);
      const a = await t.http().post(`${API}/paie/periods/${periodId}/approve`).set(direction.h).send({}).expect(201);
      expect(a.body.status).toBe('APPROVED');
      await t.http().put(`${API}/paie/periods/${periodId}/variables/${empId}`).set(agent.h).send({ advance: '10' }).expect(409);
      await expect(t.prisma.payslip.updateMany({ where: { periodId }, data: { net: 1 } })).rejects.toThrow(/period_frozen/);

      const ev = await t.prisma.outboxEvent.findFirstOrThrow({ where: { topic: 'paie.period.approved', subject: 'period:2026-02' } });
      const payload = ev.payload as Record<string, unknown>;
      expect(validatePayload({ topic: ev.topic, version: ev.version, payload })).toEqual({ ok: true });
      expect(JSON.stringify(payload)).not.toMatch(/displayName|matricule|employeeId/);

      const livre = await t.http().get(`${API}/paie/periods/${periodId}/export/livre`).set(comptable.h).expect(200);
      expect(livre.text).toMatch(/TOTAL/);
      const vir = await t.http().get(`${API}/paie/periods/${periodId}/export/virements`).set(comptable.h).expect(200);
      expect(vir.text).toMatch(/08006000123456789012/);
    });

    it('un barème ne remonte pas avant une paie approuvée', async () => {
      await t
        .http()
        .post(`${API}/paie/baremes`)
        .set(rh.h)
        .send({ ...DEFAULT_BAREME, effectiveFrom: '2026-02-15' })
        .expect(422)
        .expect((x) => expect(x.body.code).toBe('BAREME_BEFORE_APPROVED'));
    });
  });

  it('simulateur et tableau de bord paie', async () => {
    const r = await t
      .http()
      .post(`${API}/paie/simulate`)
      .set(comptable.h)
      .send({ profile: { payMode: 'MENSUEL', baseSalary: '1000', dailyRate: null, hourlyRate: null, weeklyHours: 48, cnssRegime: 'RSNA', headOfFamily: true, children: 0 }, variables: {} })
      .expect(201);
    expect(r.body.net).toBe('843.579');
    const d = await t.http().get(`${API}/paie/dashboard`).set(direction.h).expect(200);
    expect(d.body.trend.map((x: { month: string }) => x.month)).toContain('2026-02');
    await t.http().get(`${API}/paie/dashboard`).set(chef.h).expect(403);
  });

  it('saisie groupée atomique, permissions, version de chaque ligne et remise en brouillon', async () => {
    const p = (await t.http().post(API + '/paie/periods').set(agent.h).send({ month: '2026-04' }).expect(201)).body;
    const url = API + '/paie/periods/' + p.id;
    const before = (await t.http().post(url + '/calculate').set(agent.h).expect(201)).body;
    const rows = before.rows.map((r: { employeeId: string; revision: string }) => ({
      employeeId: r.employeeId, revision: r.revision, variables: { advance: '15.500' },
    }));
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const save = (data: typeof rows, user = agent) =>
      t.http().put(url + '/variables').set(user.h).send({ revision: before.revision, rows: data });
    await save(rows, comptable).expect(403);
    await save([rows[0], rows[0]]).expect(400);
    await save([rows[0], { ...rows[1], revision: '2000-01-01T00:00:00.000Z' }]).expect(409);
    const unchanged = (await t.http().get(url).set(agent.h).expect(200)).body;
    expect(unchanged.status).toBe('CALCULATED');
    expect(unchanged.rows).toEqual(before.rows);
    const saved = (await save(rows).expect(200)).body;
    expect(saved.status).toBe('DRAFT');
    expect(saved.rows.every((r: { variables: { advance: string } }) => r.variables.advance === '15.500')).toBe(true);
    await save(rows).expect(409);
  });
});
