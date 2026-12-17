import { validatePayload } from '@easy/contracts';
import { DEFAULT_BAREME } from '@easy/paie-shared';
import { API, createTestApp, employee, ensureBareme, mensuel, Session, TestApp, userWithRole } from './helpers';

describe('EasyPaie', () => {
  let t: TestApp;
  let admin: Session;
  let agent: Session;
  let direction: Session;
  let comptable: Session;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await userWithRole(t, 'PAIE_ADMIN');
    agent = await userWithRole(t, 'PAIE_AGENT');
    direction = await userWithRole(t, 'DIRECTION');
    comptable = await userWithRole(t, 'COMPTABLE');
  });

  afterAll(() => t.close());

  describe('barème', () => {
    it('seul l’administrateur publie une version', async () => {
      await t.http().post(`${API}/baremes`).set(agent.h).send({ ...DEFAULT_BAREME, effectiveFrom: '2024-01-01' }).expect(403);
      await t.http().post(`${API}/baremes`).set(admin.h).send({ ...DEFAULT_BAREME, regimes: { RSNA: {} } }).expect(400);
      await ensureBareme(t);
      const cur = await t.http().get(`${API}/baremes/current`).set(agent.h).expect(200);
      expect(cur.body.regimes.RSNA.employee).toBe('9.68');
    });

    it('simulateur : 1 000 DT → 843,579 DT net', async () => {
      const r = await t
        .http()
        .post(`${API}/simulate`)
        .set(comptable.h)
        .send({ profile: mensuel('1000'), variables: {} })
        .expect(201);
      expect(r.body.net).toBe('843.579');
      expect(r.body.employerCost).toBe('1195.700');
    });
  });

  describe('fiche paie', () => {
    it('enregistre, contrôle le RIB et la version, journalise la lecture', async () => {
      const e = await employee(t);
      await t.http().put(`${API}/employees/${e.id}/profile`).set(agent.h).send(mensuel('900', { rib: '123' })).expect(400);
      await t.http().put(`${API}/employees/${e.id}/profile`).set(agent.h).send({ ...mensuel('900'), baseSalary: null }).expect(422);
      const p = await t.http().put(`${API}/employees/${e.id}/profile`).set(agent.h).send(mensuel('900', { rib: '08006000123456789012' })).expect(200);
      expect(p.body.version).toBe(1);
      await t.http().put(`${API}/employees/${e.id}/profile`).set(agent.h).send(mensuel('950', { version: 0 })).expect(409);
      await t.http().put(`${API}/employees/${e.id}/profile`).set(agent.h).send(mensuel('950', { version: 1 })).expect(200);
      await t.http().put(`${API}/employees/${e.id}/profile`).set(comptable.h).send(mensuel('1')).expect(403);

      const full = await t.http().get(`${API}/employees/${e.id}`).set(agent.h).expect(200);
      expect(full.body.profile.baseSalary).toBe('950.000');
      const logs = await t.prisma.auditLog.findMany({ where: { entityId: e.id, action: 'profile.viewed' } });
      expect(logs).toHaveLength(1);

      // Le comptable voit la liste, pas les salaires.
      const list = await t.http().get(`${API}/employees`).set(comptable.h).expect(200);
      const row = list.body.find((x: { id: string }) => x.id === e.id);
      expect(row.payMode).toBe('MENSUEL');
      expect(row.rate).toBeUndefined();
      const one = await t.http().get(`${API}/employees/${e.id}`).set(comptable.h).expect(200);
      expect(one.body.profile).toBeUndefined();
    });

    it('salarié saisi à la main quand EasyRH n’est pas relié', async () => {
      const r = await t
        .http()
        .post(`${API}/employees`)
        .set(agent.h)
        .send({ matricule: 'MAN-001', displayName: 'Test Manuel', contractType: 'CDI', payRegime: 'NON_AGRICOLE', siteCodes: ['STATION'], hiredOn: '2025-02-01' })
        .expect(201);
      expect(r.body.source).toBe('MANUEL');
      await t
        .http()
        .post(`${API}/employees`)
        .set(agent.h)
        .send({ matricule: 'MAN-001', displayName: 'Doublon', contractType: 'CDI', payRegime: 'NON_AGRICOLE', siteCodes: ['STATION'], hiredOn: '2025-02-01' })
        .expect(409)
        .expect((x) => expect(x.body.code).toBe('MATRICULE_TAKEN'));
    });
  });

  describe('période de paie', () => {
    let periodId: string;
    let emp1: string;
    let emp2: string;
    let noProfile: string;

    beforeAll(async () => {
      await ensureBareme(t);
      const a = await employee(t, { displayName: 'Aaa Mensuel', teamCode: 'TRI' });
      const b = await employee(t, { displayName: 'Bbb Journalier', payRegime: 'AGRICOLE', teamCode: 'SERRE-1', siteCodes: ['FERME'] });
      const c = await employee(t, { displayName: 'Ccc Sans fiche' });
      await employee(t, { displayName: 'Ddd Embauché après', hiredOn: '2027-01-01' });
      emp1 = a.id;
      emp2 = b.id;
      noProfile = c.id;
      await t.http().put(`${API}/employees/${emp1}/profile`).set(agent.h).send(mensuel('1000', { rib: '08006000123456789012', cnssNumber: '1234567-89' })).expect(200);
      await t
        .http()
        .put(`${API}/employees/${emp2}/profile`)
        .set(agent.h)
        .send({ payMode: 'JOURNALIER', dailyRate: '22', weeklyHours: 48, cnssRegime: 'RSAA', headOfFamily: false, children: 0 })
        .expect(200);
    });

    it('création : salariés payables avec fiche, les autres signalés', async () => {
      const r = await t.http().post(`${API}/periods`).set(agent.h).send({ month: '2026-11' }).expect(201);
      periodId = r.body.id;
      expect(r.body.status).toBe('DRAFT');
      const ids = r.body.rows.map((x: { employeeId: string }) => x.employeeId);
      expect(ids).toEqual(expect.arrayContaining([emp1, emp2]));
      expect(r.body.missingProfiles.map((x: { id: string }) => x.id)).toContain(noProfile);
      expect(r.body.rows.find((x: { displayName: string }) => x.displayName === 'Ddd Embauché après')).toBeUndefined();
      await t.http().post(`${API}/periods`).set(agent.h).send({ month: '2026-11' }).expect(409);
      await t.http().post(`${API}/periods`).set(agent.h).send({ month: '2026-13' }).expect(400);
      await t.http().post(`${API}/periods`).set(direction.h).send({ month: '2026-10' }).expect(403);
    });

    it('variables, calcul, bulletin', async () => {
      await t
        .http()
        .put(`${API}/periods/${periodId}/variables/${emp1}`)
        .set(agent.h)
        .send({ items: [{ label: 'Prime de rendement', amount: '100', cnss: true, taxable: true }], advance: '50' })
        .expect(200);
      await t.http().put(`${API}/periods/${periodId}/variables/${emp2}`).set(agent.h).send({ daysWorked: '22', overtimeNormal: '3' }).expect(200);
      await t.http().put(`${API}/periods/${periodId}/variables/${emp2}`).set(agent.h).send({ daysWorked: '-1' }).expect(400);

      const c = await t.http().post(`${API}/periods/${periodId}/calculate`).set(agent.h).expect(201);
      expect(c.body.status).toBe('CALCULATED');
      expect(c.body.headcount).toBeGreaterThanOrEqual(2);
      const r1 = c.body.rows.find((x: { employeeId: string }) => x.employeeId === emp1);
      expect(r1.payslip.gross).toBe('1100.000');

      const slip = await t.http().get(`${API}/periods/${periodId}/payslips/${emp1}`).set(agent.h).expect(200);
      expect(slip.body.result.lines.map((l: { code: string }) => l.code)).toEqual(expect.arrayContaining(['BASE', 'P1', 'CNSS', 'IRPP', 'AVANCE']));
      expect(slip.body.snapshot.employee.cnssNumber).toBe('1234567-89');
      expect(slip.body.payment.ribEnd).toBe('9012');
      await t.http().get(`${API}/periods/${periodId}/payslips/${emp1}`).set(comptable.h).expect(403);

      // Modifier après calcul remet la période en saisie.
      await t.http().put(`${API}/periods/${periodId}/variables/${emp2}`).set(agent.h).send({ daysWorked: '21' }).expect(200);
      const back = await t.http().get(`${API}/periods/${periodId}`).set(agent.h).expect(200);
      expect(back.body.status).toBe('DRAFT');
      await t.http().post(`${API}/periods/${periodId}/calculate`).set(agent.h).expect(201);
    });

    it('double validation : préparer, puis approuver par une autre personne', async () => {
      await t.http().post(`${API}/periods/${periodId}/approve`).set(direction.h).send({}).expect(409);
      await t.http().post(`${API}/periods/${periodId}/prepare`).set(admin.h).expect(201);
      // celui qui prépare ne peut pas approuver
      await t
        .http()
        .post(`${API}/periods/${periodId}/approve`)
        .set(admin.h)
        .send({})
        .expect(403)
        .expect((x) => expect(x.body.code).toBe('SAME_PERSON'));
      await t.http().post(`${API}/periods/${periodId}/reopen`).set(agent.h).send({ reason: 'correction prime' }).expect(201);
      await t.http().post(`${API}/periods/${periodId}/calculate`).set(agent.h).expect(201);
      await t.http().post(`${API}/periods/${periodId}/prepare`).set(agent.h).expect(201);
      await t.http().post(`${API}/periods/${periodId}/approve`).set(agent.h).send({}).expect(403);
      const a = await t.http().post(`${API}/periods/${periodId}/approve`).set(direction.h).send({}).expect(201);
      expect(a.body.status).toBe('APPROVED');
      expect(a.body.preparedBy).toBe('PAIE_AGENT');
      expect(a.body.approvedBy).toBe('DIRECTION');
    });

    it('période approuvée figée, y compris en base', async () => {
      await t.http().put(`${API}/periods/${periodId}/variables/${emp1}`).set(agent.h).send({ advance: '0' }).expect(409);
      await t.http().post(`${API}/periods/${periodId}/reopen`).set(agent.h).send({ reason: 'x' }).expect(409);
      await expect(t.prisma.payslip.updateMany({ where: { periodId }, data: { net: 1 } })).rejects.toThrow(/period_frozen/);
      await expect(t.prisma.payPeriod.update({ where: { id: periodId }, data: { status: 'DRAFT' } })).rejects.toThrow(/period_frozen/);
      // le retour comptable reste possible
      await t.prisma.payPeriod.update({ where: { id: periodId }, data: { comptaStatus: 'ACCEPTED' } });
    });

    it('événement paie.period.approved : totaux seulement, conforme au contrat', async () => {
      const ev = await t.prisma.outboxEvent.findFirst({ where: { topic: 'paie.period.approved', subject: 'period:2026-11' } });
      expect(ev?.status).toBe('PENDING');
      const payload = ev!.payload as Record<string, unknown>;
      expect(validatePayload({ topic: ev!.topic, version: ev!.version, payload })).toEqual({ ok: true });
      expect(payload.externalKey).toBe('zina-fresh/PAIE/2026-11');
      const centers = (payload.costBreakdown as { costCenter: string }[]).map((b) => b.costCenter);
      expect(centers).toEqual(expect.arrayContaining(['SERRE-1', 'TRI']));
      expect(JSON.stringify(payload)).not.toMatch(/displayName|matricule|employeeId/);
    });

    it('états : livre de paie, virements, CNSS trimestrielle', async () => {
      const livre = await t.http().get(`${API}/periods/${periodId}/export/livre`).set(comptable.h).expect(200);
      expect(livre.headers['content-type']).toMatch(/text\/csv/);
      expect(livre.text).toMatch(/^\uFEFFMatricule;Nom;Régime;Brut/);
      expect(livre.text).toMatch(/TOTAL/);
      const vir = await t.http().get(`${API}/periods/${periodId}/export/virements`).set(comptable.h).expect(200);
      expect(vir.text).toMatch(/08006000123456789012/);
      expect(vir.text).toMatch(/RIB MANQUANT/);
      const cnss = await t.http().get(`${API}/declarations/cnss/2026/4`).set(direction.h).expect(200);
      expect(cnss.text).toMatch(/1234567-89/);
      expect(cnss.text).toMatch(/Salaire 2026-11/);
      await t.http().get(`${API}/declarations/cnss/2026/5`).set(direction.h).expect(422);
    });

    it('un nouveau barème ne peut pas remonter avant une période approuvée', async () => {
      await t
        .http()
        .post(`${API}/baremes`)
        .set(admin.h)
        .send({ ...DEFAULT_BAREME, effectiveFrom: '2026-11-15' })
        .expect(422)
        .expect((x) => expect(x.body.code).toBe('BAREME_BEFORE_APPROVED'));
      await t.http().post(`${API}/baremes`).set(admin.h).send({ ...DEFAULT_BAREME, effectiveFrom: '2027-01-01', label: 'LF 2027' }).expect(201);
    });

    it('tableau de bord et journal', async () => {
      const d = await t.http().get(`${API}/dashboard`).set(direction.h).expect(200);
      expect(d.body.trend.map((x: { month: string }) => x.month)).toContain('2026-11');
      expect(d.body.bySite.length).toBeGreaterThan(0);
      expect(d.body.employees.missingProfile).toBeGreaterThanOrEqual(1);
      const audit = await t.http().get(`${API}/audit`).set(admin.h).expect(200);
      expect(audit.body.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(['period.approved', 'period.prepared', 'payslip.viewed']));
      await t.http().get(`${API}/audit`).set(agent.h).expect(200);
      await t.http().get(`${API}/audit`).set(direction.h).expect(403);
    });
  });
});
