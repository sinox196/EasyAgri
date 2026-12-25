import { defaultClockPin } from '@easy/rh-shared';
import { API, createTestApp, profileBody, rhEmployee, Session, sites, TestApp, userWithRole } from './helpers';

/**
 * Pointeuse ZKTeco (protocole ADMS / iclock) → présence du mois → paie, sans saisie.
 * Octobre 2026 : le 1er est un jeudi ; dimanches 4, 11, 18, 25 ; 15 octobre férié (Évacuation).
 * Données fictives.
 */
describe('Pointeuse ZKTeco', () => {
  let t: TestApp;
  let rh: Session;
  let agent: Session;
  let chef: Session;
  let a: { id: string; matricule: string };
  let b: { id: string; matricule: string };
  let pinA: string;
  const SN = 'CQZ7231560099';

  const iclock = () => t.http();
  const attlog = (lines: string[]) =>
    iclock().post(`/iclock/cdata?SN=${SN}&table=ATTLOG&Stamp=${Date.now()}`).set('Content-Type', 'text/plain').send(lines.map((l) => `${l}\t0\t1\t0\t0\t0`).join('\n'));
  const line = (pin: string, d: string, time: string) => `${pin}\t2026-10-${d} ${time}:00`;

  beforeAll(async () => {
    t = await createTestApp();
    rh = await userWithRole(t, 'RH_ADMIN', 'Admin RH');
    agent = await userWithRole(t, 'PAIE_AGENT', 'Agent paie');
    chef = await userWithRole(t, 'CHEF_PRODUCTION', 'Chef production');
    const f = await sites(t);
    a = await rhEmployee(t, rh, f, { firstName: 'Mongia', lastName: 'Test Pointeuse' });
    b = await rhEmployee(t, rh, f, { firstName: 'Lotfi', lastName: 'Test Fichier' });
    pinA = defaultClockPin(a.matricule)!;
    for (const e of [a, b]) await t.http().put(`${API}/paie/employees/${e.id}/profile`).set(agent.h).send(profileBody()).expect(200);
  });

  afterAll(async () => {
    // Les autres suites ne doivent pas voir ces salariés « suivis » par la pointeuse.
    await t.prisma.clockPunch.deleteMany({ where: { OR: [{ employeeId: { in: [a.id, b.id] } }, { pin: { in: ['777', '9001'] } }] } });
    await t.close();
  });

  it('pointeuse inconnue : présentation acceptée, données refusées tant qu’elle n’est pas autorisée', async () => {
    const h = await iclock().get(`/iclock/cdata?SN=${SN}&options=all&pushver=2.4.1`).expect(200);
    expect(h.text).toContain(`GET OPTION FROM: ${SN}`);
    expect(h.text).toContain('ATTLOGStamp=0');
    expect(h.text).toContain('Realtime=1');
    await attlog([line(pinA, '05', '06:00')]).expect(403);
    await iclock().get('/iclock/cdata?options=all').expect(400);
    await iclock().get(`/iclock/getrequest?SN=${SN}`).expect(200, 'OK');

    const list = await t.http().get(`${API}/pointage/pointeuses`).set(rh.h).expect(200);
    const c = list.body.find((x: { serialNumber: string }) => x.serialNumber === SN);
    expect(c).toMatchObject({ isActive: false, online: true, firmware: 'push 2.4.1' });
    await t.http().put(`${API}/pointage/pointeuses/${c.id}`).set(agent.h).send({ label: 'Entrée serres', siteCode: 'FERME', isActive: true }).expect(403);
    await t.http().put(`${API}/pointage/pointeuses/${c.id}`).set(rh.h).send({ label: 'Entrée serres', siteCode: 'FERME', isActive: true }).expect(200);
  });

  it('pointages envoyés en direct : doublons ignorés, numéro inconnu signalé', async () => {
    const week = ['05', '06', '07', '08', '09', '10'].flatMap((d) => [line(pinA, d, '06:00'), line(pinA, d, '15:00')]);
    const r = await attlog([
      ...week,
      line(pinA, '11', '07:00'), line(pinA, '11', '11:00'), // dimanche : 4 h à 150 %
      line(pinA, '13', '07:00'), // sortie oubliée
      line(pinA, '14', '07:00'), line(pinA, '14', '07:01'), line(pinA, '14', '15:00'), // double passage
      line('777', '14', '07:30'),
    ]).expect(200);
    expect(r.text).toBe('OK: 19');
    // La pointeuse renvoie les mêmes lignes (coupure réseau) : rien en double.
    await attlog(week).expect(200);
    expect(await t.prisma.clockPunch.count({ where: { employeeId: a.id } })).toBe(18);
    // Un pointage reçu ne se modifie pas.
    await expect(t.prisma.$executeRawUnsafe(`UPDATE clock_punches SET "punchedAt" = now() WHERE "employeeId" = '${a.id}'`)).rejects.toThrow(/clock_punch_immutable/);

    const m = await t.http().get(`${API}/pointage/mois?month=2026-10`).set(agent.h).expect(200);
    const row = m.body.rows.find((x: { employeeId: string }) => x.employeeId === a.id);
    // présent du 5 au 11 et les 13, 14 ; absent le 12 et du 16 au 31 (14 jours de travail) ; 15 férié ; avant le 5 : pas encore à la pointeuse
    expect(row).toMatchObject({ covered: true, effectivePin: pinA, daysWorked: '9.00', absenceDays: '15.00', overtimeNormal: '6.00', overtimeSpecial: '4.00', hoursWorked: '74.00', incompleteDays: 1 });
    expect(m.body.unknownPins).toEqual([expect.objectContaining({ pin: '777', count: 1 })]);

    const d = await t.http().get(`${API}/pointage/salaries/${a.id}?month=2026-10`).set(agent.h).expect(200);
    const day = (n: string) => d.body.figures.days.find((x: { date: string }) => x.date === `2026-10-${n}`);
    expect(day('14')).toMatchObject({ status: 'PRESENT', punches: ['07:00', '15:00'], minutes: 480 });
    expect(day('13').status).toBe('INCOMPLET');
    expect(day('15')).toMatchObject({ kind: 'FERIE', status: 'FERIE' });
    expect(day('02').status).toBe('NON_SUIVI');

    await t.http().get(`${API}/pointage/mois?month=2026-10`).set(chef.h).expect(403);
  });

  it('fichier de la clé USB : vérification, numéro associé au salarié, puis import', async () => {
    const file = `9001\t2026-10-05 07:00:00\t0\t1\n9001\t2026-10-05 15:00:00\t1\t1\nligne illisible\n`;
    const v = await t.http().post(`${API}/pointage/fichier/verifier`).set(rh.h).set('Content-Type', 'application/octet-stream').set('X-File-Name', 'attlog.dat').send(Buffer.from(file)).expect(200);
    expect(v.body).toMatchObject({ lines: 2, errorCount: 1, from: '2026-10-05', to: '2026-10-05', unknownPins: ['9001'], committed: false });
    const i = await t.http().post(`${API}/pointage/fichier/importer`).set(rh.h).set('Content-Type', 'application/octet-stream').send(Buffer.from(file)).expect(200);
    expect(i.body).toMatchObject({ stored: 2, committed: true });
    // Le numéro 9001 est celui de Lotfi dans la pointeuse : les pointages déjà reçus lui sont rattachés.
    const p = await t.http().put(`${API}/pointage/salaries/${b.id}/numero`).set(rh.h).send({ clockPin: '09001' }).expect(200);
    expect(p.body).toMatchObject({ clockPin: '9001', punchesRelinked: 2 });
    await t.http().put(`${API}/pointage/salaries/${a.id}/numero`).set(rh.h).send({ clockPin: '9001' }).expect(409);
    const m = await t.http().get(`${API}/pointage/mois?month=2026-10`).set(rh.h).expect(200);
    // 5 octobre présent ; 22 jours de travail sans pointage ensuite (15 férié)
    expect(m.body.rows.find((x: { employeeId: string }) => x.employeeId === b.id)).toMatchObject({ daysWorked: '1.00', absenceDays: '22.00' });
  });

  it('paie : présence, absences et heures sup reprises de la pointeuse, corrections du gestionnaire gardées', async () => {
    const period = (await t.http().post(`${API}/paie/periods`).set(agent.h).send({ month: '2026-10' }).expect(201)).body;
    type Row = { employeeId: string; source: string; variables: Record<string, string> };
    const rowOf = (p: { rows: Row[] }, id: string) => p.rows.find((x) => x.employeeId === id)!;
    expect(rowOf(period, a.id)).toMatchObject({ source: 'POINTEUSE', variables: expect.objectContaining({ daysWorked: '9.00', absenceDays: '15.00', overtimeNormal: '6.00', overtimeSpecial: '4.00' }) });

    // Avance seule : la ligne reste suivie par la pointeuse. Absence corrigée : la ligne devient manuelle.
    const va = rowOf(period, a.id).variables;
    await t.http().put(`${API}/paie/periods/${period.id}/variables/${a.id}`).set(agent.h).send({ ...va, advance: '50' }).expect(200);
    const vb = rowOf(period, b.id).variables;
    await t.http().put(`${API}/paie/periods/${period.id}/variables/${b.id}`).set(agent.h).send({ ...vb, absenceDays: '2' }).expect(200);

    // Nouveau pointage reçu après coup (16 octobre) : repris tout seul au calcul.
    // Certains firmwares annoncent un formulaire : le corps reste lu comme du texte.
    await iclock()
      .post(`/iclock/cdata?SN=${SN}&table=ATTLOG&Stamp=99`)
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send(`${line(pinA, '16', '07:00')}\t0\t1\n${line(pinA, '16', '15:00')}\t1\t1`)
      .expect(200, 'OK: 2');
    const c = await t.http().post(`${API}/paie/periods/${period.id}/calculate`).set(agent.h).expect(201);
    expect(rowOf(c.body, a.id)).toMatchObject({ source: 'POINTEUSE', variables: expect.objectContaining({ daysWorked: '10.00', absenceDays: '14.00', advance: '50.000' }) });
    expect(rowOf(c.body, b.id)).toMatchObject({ source: 'MANUEL', variables: expect.objectContaining({ absenceDays: '2.00' }) });

    const slip = await t.http().get(`${API}/paie/periods/${period.id}/payslips/${a.id}`).set(agent.h).expect(200);
    const by = (no: string) => slip.body.result.lines.find((l: { no: string }) => l.no === no);
    expect(by('36')).toMatchObject({ qty: '14.000' });
    // Heures sup affichées en journées comme sur le bulletin Sage : 6 h = 0,750 j × 20,320 × 125 %.
    expect(by('40')).toMatchObject({ qty: '0.750', rate: '125.000', amount: '19.050' });
    expect(by('41')).toMatchObject({ qty: '0.500', rate: '150.000', amount: '15.240' });
  });

  it('réglages du pointage : lecture pour la paie, modification pour l’administrateur', async () => {
    const s = await t.http().get(`${API}/pointage/reglages`).set(agent.h).expect(200);
    expect(s.body).toMatchObject({ dailyHours: 8, weeklyHours: 48, overtimeMode: 'SEMAINE', restDays: [0], utcOffset: '+01:00' });
    expect(s.body.holidays).toContain('2026-10-15');
    await t.http().put(`${API}/pointage/reglages`).set(agent.h).send(s.body).expect(403);
    await t.http().put(`${API}/pointage/reglages`).set(rh.h).send({ ...s.body, overtimeStepMinutes: 15 }).expect(200);
    await t.http().put(`${API}/pointage/reglages`).set(rh.h).send({ ...s.body, dailyHours: 30 }).expect(400);
    await t.http().put(`${API}/pointage/reglages`).set(rh.h).send(s.body).expect(200);
  });
});
