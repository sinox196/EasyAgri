import { API, createTestApp, profileBody, rhEmployee, Session, sites, TestApp, userWithRole } from './helpers';

/** Rendement et notes : saisis par le chef de production, calculés par le logiciel, envoyés à la paie. */
describe('Rendement et notes du chef de production', () => {
  let t: TestApp;
  let rh: Session;
  let chef: Session;
  let agent: Session;
  let direction: Session;
  let acts: { id: string; code: string; kind: string; params: Record<string, unknown> }[];
  let w1: string;
  let w2: string;

  beforeAll(async () => {
    t = await createTestApp();
    rh = await userWithRole(t, 'RH_ADMIN');
    chef = await userWithRole(t, 'CHEF_PRODUCTION', 'Chef production');
    agent = await userWithRole(t, 'PAIE_AGENT', 'Agent paie');
    direction = await userWithRole(t, 'DIRECTION');
    const f = await sites(t);
    w1 = (await rhEmployee(t, rh, f, { firstName: 'Ouvrier', lastName: 'Un' })).id;
    w2 = (await rhEmployee(t, rh, f, { firstName: 'Ouvrier', lastName: 'Deux' })).id;
    await t.http().put(`${API}/paie/employees/${w1}/profile`).set(agent.h).send(profileBody({ category: null, echelon: null, baseSalary: '1114.704' })).expect(200);
    acts = (await t.http().get(`${API}/rendement/activities`).set(chef.h).expect(200)).body;
  });

  afterAll(() => t.close());

  const id = (code: string) => acts.find((a) => a.code === code)!.id;

  it('activités de départ reprises des fichiers de novembre ; le chef ne voit aucun salaire', async () => {
    expect(acts.map((a) => a.code)).toEqual(expect.arrayContaining(['RECOLTE', 'PALISSAGE', 'EFFEUILLAGE', 'COUCHAGE', 'TAILLE_BG', 'TUTA', 'ASSISTANCE', 'ENTRETIEN', 'CHAUFFEUR']));
    const ws = await t.http().get(`${API}/rendement/employees`).set(chef.h).expect(200);
    expect(Object.keys(ws.body[0]).sort()).toEqual(['displayName', 'id', 'matricule', 'siteCodes', 'teamCode']);
    await t.http().get(`${API}/paie/employees`).set(chef.h).expect(403);
    await t.http().get(`${API}/paie/periods`).set(chef.h).expect(403);
    await t.http().get(`${API}/employees`).set(chef.h).expect(403);
    await t.http().post(`${API}/rendement/activities`).set(chef.h).send({ code: 'X1', label: 'x', kind: 'HEBDO', params: {} }).expect(403);
  });

  it('récolte : cadence et note par semaine → bonus calculé comme le fichier Excel', async () => {
    const s = (await t.http().post(`${API}/rendement/sheets`).set(chef.h).send({ month: '2026-03', activityId: id('RECOLTE') }).expect(201)).body;
    await t.http().post(`${API}/rendement/sheets`).set(chef.h).send({ month: '2026-03', activityId: id('RECOLTE') }).expect(409).expect((x) => expect(x.body.code).toBe('SHEET_EXISTS'));
    await t.http().put(`${API}/rendement/sheets/${s.id}`).set(chef.h).send({ data: { weeks: [{ week: 1, goal: '33' }, { week: 2, goal: '45' }, { week: 3, goal: '55' }] } }).expect(200);
    const r = await t
      .http()
      .put(`${API}/rendement/sheets/${s.id}/lines`)
      .set(chef.h)
      .send({
        lines: [
          { employeeId: w1, data: { weeks: [{ week: 1, value: '38.8', note: '9.5' }, { week: 2, value: '51', note: '10' }, { week: 3, value: '63.666666666666664', note: '10' }] } },
          // note hors barème : la ligne est en erreur, la fiche ne part pas
          { employeeId: w2, data: { weeks: [{ week: 1, value: '40', note: '11' }] } },
        ],
      })
      .expect(200);
    const l1 = r.body.lines.find((l: { employeeId: string }) => l.employeeId === w1);
    expect(l1.amount).toBe('78.915');
    expect(r.body.lines.find((l: { employeeId: string }) => l.employeeId === w2).error).toMatch(/note/);
    await t.http().post(`${API}/rendement/sheets/${s.id}/submit`).set(chef.h).expect(422).expect((x) => expect(x.body.code).toBe('SHEET_HAS_ERRORS'));

    const fixed = await t
      .http()
      .put(`${API}/rendement/sheets/${s.id}/lines`)
      .set(chef.h)
      .send({
        lines: [
          { employeeId: w1, data: { weeks: [{ week: 1, value: '38.8', note: '9.5' }, { week: 2, value: '51', note: '10' }, { week: 3, value: '63.666666666666664', note: '10' }] } },
          { employeeId: w2, data: { weeks: [{ week: 1, value: '40', note: '8' }] } },
        ],
      })
      .expect(200);
    // (40 − 33) ÷ 33 × 48 h × 110 % × 2,54 = 28,448
    expect(fixed.body.lines.find((l: { employeeId: string }) => l.employeeId === w2).amount).toBe('28.448');
    expect(fixed.body.total).toBe('107.363');
    const sub = await t.http().post(`${API}/rendement/sheets/${s.id}/submit`).set(chef.h).expect(201);
    expect(sub.body).toMatchObject({ status: 'SUBMITTED', submittedBy: 'Chef production' });
    await t.http().put(`${API}/rendement/sheets/${s.id}/lines`).set(chef.h).send({ lines: [] }).expect(409).expect((x) => expect(x.body.code).toBe('SHEET_SUBMITTED'));
  });

  it('entretien base fixe et % de prime saisi à la main, comme le fichier de novembre', async () => {
    expect(acts.find((a) => a.code === 'COUCHAGE')!.params.hourlyRate).toBe('2.540');
    const s = (await t.http().post(`${API}/rendement/sheets`).set(chef.h).send({ month: '2026-08', activityId: id('ENTRETIEN_FIXE') }).expect(201)).body;
    const r = await t
      .http()
      .put(`${API}/rendement/sheets/${s.id}/lines`)
      .set(chef.h)
      .send({ lines: [{ employeeId: w2, data: { note: '9', presenceDays: '26', pct: '22' } }, { employeeId: w1, data: { note: '8', presenceDays: '25' } }] })
      .expect(200);
    const l2 = r.body.lines.find((l: { employeeId: string }) => l.employeeId === w2);
    // 22 % × 26 j × 21,336 = 122,042 (et non 9 × 2 % = 18 %)
    expect(l2.amount).toBe('122.042');
    expect(l2.data.pct).toBe('22');
    // vide : note × 2 % → 16 % × 25 × 21,336 = 85,344
    expect(r.body.lines.find((l: { employeeId: string }) => l.employeeId === w1).amount).toBe('85.344');
    await t.http().put(`${API}/rendement/sheets/${s.id}/lines`).set(chef.h).send({ lines: [{ employeeId: w2, data: { note: '9', presenceDays: '26', pct: '120' } }] }).expect((res) => {
      const ok = res.status === 400 || (res.status === 200 && /100/.test(res.body.lines[0].error ?? ''));
      if (!ok) throw new Error(`% > 100 accepté : ${res.status} ${JSON.stringify(res.body)}`);
    });
    await t.http().delete(`${API}/rendement/sheets/${s.id}`).set(chef.h).expect(200);
  });

  it('entretien : note × jours × salaire ÷ 26, salaire lu dans la fiche paie (jamais par le chef)', async () => {
    const s = (await t.http().post(`${API}/rendement/sheets`).set(chef.h).send({ month: '2026-03', activityId: id('ENTRETIEN') }).expect(201)).body;
    const r = await t
      .http()
      .put(`${API}/rendement/sheets/${s.id}/lines`)
      .set(chef.h)
      .send({
        lines: [
          { employeeId: w1, data: { note: '8', presenceDays: '25', extras: [{ label: 'Prime risque', qty: '1', rate: '16' }, { label: 'Remplacement chauffeur', qty: '1', rate: '150' }] } },
          { employeeId: w2, data: { note: '8', presenceDays: '25' } },
        ],
      })
      .expect(200);
    expect(r.body.lines.find((l: { employeeId: string }) => l.employeeId === w1).amount).toBe('337.493');
    // w2 n'a pas de fiche paie : erreur lisible, pas de montant inventé
    expect(r.body.lines.find((l: { employeeId: string }) => l.employeeId === w2).error).toMatch(/salaire de base/);
    await t.http().put(`${API}/rendement/sheets/${s.id}/lines`).set(chef.h).send({ lines: r.body.lines.filter((l: { employeeId: string }) => l.employeeId === w1).map((l: { employeeId: string; data: unknown }) => ({ employeeId: l.employeeId, data: l.data })) }).expect(200);
    await t.http().post(`${API}/rendement/sheets/${s.id}/submit`).set(chef.h).expect(201);
  });

  it('la paie reprend les fiches envoyées ; un renvoi au chef remet la paie en saisie', async () => {
    const p = (await t.http().post(`${API}/paie/periods`).set(agent.h).send({ month: '2026-03' }).expect(201)).body;
    const c = await t.http().post(`${API}/paie/periods/${p.id}/calculate`).set(agent.h).expect(201);
    const row = c.body.rows.find((x: { employeeId: string }) => x.employeeId === w1);
    expect(row.rendement).toBe('416.408'); // 78,915 + 337,493
    const slip = await t.http().get(`${API}/paie/periods/${p.id}/payslips/${w1}`).set(agent.h).expect(200);
    expect(slip.body.result.lines.find((l: { no: string }) => l.no === '*001')).toMatchObject({ amount: '416.408' });

    const sheets = (await t.http().get(`${API}/rendement/sheets?month=2026-03`).set(agent.h).expect(200)).body.sheets as { id: string; activity: { code: string } }[];
    const recolte = sheets.find((s) => s.activity.code === 'RECOLTE')!;
    await t.http().post(`${API}/rendement/sheets/${recolte.id}/return`).set(chef.h).send({ reason: 'x' }).expect(403);
    await t.http().post(`${API}/rendement/sheets/${recolte.id}/return`).set(agent.h).send({ reason: 'Note semaine 2 à revoir' }).expect(201);
    const back = await t.http().get(`${API}/paie/periods/${p.id}`).set(agent.h).expect(200);
    expect(back.body.status).toBe('DRAFT');
    const again = await t.http().post(`${API}/paie/periods/${p.id}/calculate`).set(agent.h).expect(201);
    expect(again.body.rows.find((x: { employeeId: string }) => x.employeeId === w1).rendement).toBe('337.493');
    const s = await t.http().get(`${API}/rendement/sheets/${recolte.id}`).set(chef.h).expect(200);
    expect(s.body).toMatchObject({ status: 'DRAFT', returnReason: 'Note semaine 2 à revoir' });

    // Paie préparée : plus aucune fiche ne bouge pour ce mois.
    await t.http().post(`${API}/paie/periods/${p.id}/prepare`).set(agent.h).expect(201);
    await t.http().post(`${API}/rendement/sheets/${recolte.id}/submit`).set(chef.h).expect(409).expect((x) => expect(x.body.code).toBe('PERIOD_LOCKED'));
    await t.http().post(`${API}/rendement/sheets`).set(chef.h).send({ month: '2026-03', activityId: id('TUTA') }).expect(409).expect((x) => expect(x.body.code).toBe('PERIOD_LOCKED'));
    await t.http().post(`${API}/paie/periods/${p.id}/approve`).set(direction.h).send({}).expect(201);
  });

  it('chauffeurs : grille de critères × 25 % du salaire', async () => {
    const s = (await t.http().post(`${API}/rendement/sheets`).set(chef.h).send({ month: '2026-04', activityId: id('CHAUFFEUR') }).expect(201)).body;
    const answers = { ABSENCE: 1, AVERTISSEMENT: 1, RECLAM_PRINC: 1, RECLAM_SEC: 1, NOTE_DT: 5, NOTE_MAG: 5, GASOIL: 1, MAINTENANCE: 1, PROPRETE: 1, CONTROLE: 5 };
    const r = await t.http().put(`${API}/rendement/sheets/${s.id}/lines`).set(chef.h).send({ lines: [{ employeeId: w1, data: { answers } }] }).expect(200);
    // 100 % des points × 25 % × 1 114,704
    expect(r.body.lines[0].amount).toBe('278.676');
    await t.http().delete(`${API}/rendement/sheets/${s.id}`).set(chef.h).expect(200);
  });
});
