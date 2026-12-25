import { addDays, todayTunis } from '../src/common/dates';
import { API, createTestApp, greenhouseWithCycle, outbox, Session, TestApp, userWithRole, worker } from './helpers';

/** Règles métier d'EasyAgri : serres, DAR, pointage, pesées, qualité, factures. */
describe('EasyAgri', () => {
  let t: TestApp;
  let admin: Session;
  let chef: Session;
  let agro: Session;
  let qualite: Session;
  let commercial: Session;
  const today = todayTunis();
  const d = (n: number) => addDays(today, n);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await userWithRole(t, 'AGRI_ADMIN');
    chef = await userWithRole(t, 'CHEF_CULTURE');
    agro = await userWithRole(t, 'AGRONOME');
    qualite = await userWithRole(t, 'QUALITE');
    commercial = await userWithRole(t, 'COMMERCIAL');
  });
  afterAll(() => t.close());

  describe('serres et cycles', () => {
    it("l'agronome crée une serre et un cycle ; un seul cycle actif par serre", async () => {
      const g = await t.http().post(`${API}/greenhouses`).set(agro.h).send({ code: 'S90', name: 'Serre 90', areaM2: 4200 }).expect(201);
      await t.http().post(`${API}/greenhouses`).set(chef.h).send({ code: 'S91', name: 'Serre 91', areaM2: 100 }).expect(403);
      const cycle = { greenhouseId: g.body.id, variety: 'Cerise rouge', sku: 'TC-VRAC', campaign: '2026-2027', plantedOn: d(-60) };
      const c = await t.http().post(`${API}/cycles`).set(agro.h).send(cycle).expect(201);
      expect(c.body.code).toBe('S90-2026-2027');
      const dup = await t.http().post(`${API}/cycles`).set(agro.h).send({ ...cycle, campaign: '2027-2028' }).expect(409);
      expect(dup.body.code).toBe('CYCLE_ACTIVE_EXISTS');
      const list = await t.http().get(`${API}/greenhouses`).set(chef.h).expect(200);
      expect(list.body.find((x: { code: string }) => x.code === 'S90').cycle.code).toBe('S90-2026-2027');
    });
  });

  describe('traitements et délai avant récolte (DAR)', () => {
    it("refuse un applicateur non habilité, bloque la récolte pendant le DAR puis l'autorise", async () => {
      const { g } = await greenhouseWithCycle(t);
      const novice = await worker(t);
      const pro = await worker(t, { phyto: true });
      const base = { greenhouseId: g.id, appliedOn: d(-2), product: 'Abamectine 18 EC', dose: '0,5 l/ha', darDays: 3, reentryHours: 12 };
      const r1 = await t.http().post(`${API}/treatments`).set(agro.h).send({ ...base, applicatorId: novice.id }).expect(422);
      expect(r1.body.code).toBe('QUALIFICATION_MISSING');
      await t.http().post(`${API}/treatments`).set(chef.h).send({ ...base, applicatorId: pro.id }).expect(403);
      const tr = await t.http().post(`${API}/treatments`).set(agro.h).send({ ...base, applicatorId: pro.id }).expect(201);
      expect(tr.body.harvestAllowedFrom).toBe(d(1));

      // Pesée aujourd'hui (J+2 après traitement, DAR 3 jours) : refusée.
      const lot = { greenhouseId: g.id, harvestedOn: today, crates: 10, grossKg: '60.000', tareKg: '10.000' };
      const r2 = await t.http().post(`${API}/lots`).set(chef.h).send(lot).expect(422);
      expect(r2.body).toMatchObject({ code: 'HARVEST_BLOCKED_DAR', details: { until: d(1) } });
      // La veille du traitement : autorisée.
      await t.http().post(`${API}/lots`).set(chef.h).send({ ...lot, harvestedOn: d(-3) }).expect(201);

      // Pointage : récolte refusée pendant le DAR, autre activité refusée pendant le délai de rentrée.
      const sheet = await t.http().post(`${API}/sheets`).set(chef.h).send({ workDate: d(-2), label: 'Équipe test DAR' }).expect(201);
      const s = await t.http().get(`${API}/sheets/${sheet.body.id}`).set(chef.h).expect(200);
      const saved = await t.http().put(`${API}/sheets/${sheet.body.id}/segments`).set(chef.h).send({
        version: s.body.version,
        segments: [
          { workerId: novice.id, greenhouseId: g.id, activity: 'RECOLTE', hours: '4' },
          { workerId: novice.id, greenhouseId: g.id, activity: 'TAILLE', hours: '2' },
          { workerId: pro.id, greenhouseId: g.id, activity: 'TRAITEMENT', hours: '3' },
        ],
      }).expect(200);
      expect(saved.body.issues.map((i: { code: string }) => i.code).sort()).toEqual(['HARVEST_BLOCKED_DAR', 'REENTRY_BLOCKED', 'REENTRY_BLOCKED'].sort());
      const v = await t.http().post(`${API}/sheets/${sheet.body.id}/validate`).set(chef.h).expect(422);
      expect(v.body.code).toBe('SEGMENT_ERRORS');

      // Une annulation (erreur de saisie) lève le blocage.
      await t.http().post(`${API}/treatments/${tr.body.id}/cancel`).set(agro.h).send({ reason: 'mauvaise serre' }).expect(201);
      await t.http().post(`${API}/lots`).set(chef.h).send(lot).expect(201);
    });
  });

  describe('pointage → paie', () => {
    it('contrôle les habilitations, la durée du jour, attribue les kilos et publie une journée par personne', async () => {
      const { g, c } = await greenhouseWithCycle(t);
      const a = await worker(t, { displayName: 'Ayari Sami' });
      const b = await worker(t, { displayName: 'Baccar Yassine' });
      const out = await worker(t, { displayName: 'Sorti', status: 'LEFT' });
      const day = d(-1);
      const sheet = await t.http().post(`${API}/sheets`).set(chef.h).send({ workDate: day, label: 'Serre — équipe A', teamCode: 'SERRE-1' }).expect(201);
      const id = sheet.body.id;
      let s = await t.http().get(`${API}/sheets/${id}`).set(chef.h).expect(200);

      s = await t.http().put(`${API}/sheets/${id}/segments`).set(chef.h).send({
        version: s.body.version,
        segments: [
          { workerId: a.id, greenhouseId: g.id, activity: 'RECOLTE', hours: '6' },
          { workerId: a.id, greenhouseId: g.id, activity: 'TAILLE', hours: '7' },
          { workerId: b.id, greenhouseId: g.id, activity: 'TRAITEMENT', hours: '2' },
          { workerId: b.id, greenhouseId: null, activity: 'RECOLTE', hours: '1' },
          { workerId: out.id, greenhouseId: g.id, activity: 'RECOLTE', hours: '2' },
        ],
      }).expect(200);
      const codes = s.body.issues.map((i: { code: string }) => i.code).sort();
      expect(codes).toEqual(['DAY_TOO_LONG', 'GREENHOUSE_REQUIRED', 'QUALIFICATION_MISSING', 'WORKER_INACTIVE']);

      // Version périmée : refus.
      await t.http().put(`${API}/sheets/${id}/segments`).set(chef.h).send({ version: 1, segments: [] }).expect(409);

      s = await t.http().put(`${API}/sheets/${id}/segments`).set(chef.h).send({
        version: s.body.version,
        segments: [
          { workerId: a.id, greenhouseId: g.id, activity: 'RECOLTE', hours: '6' },
          { workerId: a.id, greenhouseId: g.id, activity: 'TAILLE', hours: '2' },
          { workerId: b.id, greenhouseId: g.id, activity: 'RECOLTE', hours: '2' },
        ],
      }).expect(200);
      expect(s.body.issues).toEqual([]);
      expect(s.body.segments[0].cycle).toBe(c.code);

      // L'agronome ne valide pas le pointage.
      await t.http().post(`${API}/sheets/${id}/validate`).set(agro.h).expect(403);
      const before = (await outbox(t, 'agri.work.validated')).length;
      const v = await t.http().post(`${API}/sheets/${id}/validate`).set(chef.h).expect(201);
      expect(v.body.status).toBe('VALIDATED');
      let events = (await outbox(t, 'agri.work.validated')).slice(before);
      expect(events).toHaveLength(2);
      const pa = events.find((e) => (e.payload as { employeeId: string }).employeeId === a.id)!.payload as Record<string, unknown>;
      expect(pa).toMatchObject({ workDate: day, matricule: a.matricule });
      expect(pa.segments).toEqual([
        { cycleId: c.id, greenhouse: g.code, activity: 'RECOLTE', hours: '6.00', netKgAttributed: '0.000' },
        { cycleId: c.id, greenhouse: g.code, activity: 'TAILLE', hours: '2.00', netKgAttributed: '0.000' },
      ]);
      expect(events.every((e) => e.status === 'PENDING')).toBe(true);

      // Fiche validée : plus modifiable.
      await t.http().put(`${API}/sheets/${id}/segments`).set(chef.h).send({ version: v.body.version, segments: [] }).expect(409);

      // Pesée du jour après validation : 400 kg répartis 6 h / 2 h entre les cueilleurs, journées renvoyées.
      await t.http().post(`${API}/lots`).set(chef.h).send({ greenhouseId: g.id, harvestedOn: day, crates: 80, grossKg: '450.000', tareKg: '50.000' }).expect(201);
      events = (await outbox(t, 'agri.work.validated')).slice(before + 2);
      expect(events).toHaveLength(2);
      const kgOf = (wid: string) =>
        (events.find((e) => (e.payload as { employeeId: string }).employeeId === wid)!.payload as { segments: { activity: string; netKgAttributed: string }[] }).segments.find(
          (x) => x.activity === 'RECOLTE',
        )!.netKgAttributed;
      expect(kgOf(a.id)).toBe('300.000');
      expect(kgOf(b.id)).toBe('100.000');

      // Réouverture : les journées sont retirées de la paie (EasyRH & Paie) (envoi sans segment).
      await t.http().post(`${API}/sheets/${id}/reopen`).set(chef.h).send({ reason: 'heures de B corrigées' }).expect(201);
      events = (await outbox(t, 'agri.work.validated')).slice(before + 4);
      expect(events).toHaveLength(2);
      expect(events.every((e) => (e.payload as { segments: unknown[] }).segments.length === 0)).toBe(true);
      // Revalidée sans changement de contenu : renvoyée (l'état précédent était « vide »).
      await t.http().post(`${API}/sheets/${id}/validate`).set(chef.h).expect(201);
      expect((await outbox(t, 'agri.work.validated')).slice(before + 6)).toHaveLength(2);

      const w = await t.http().get(`${API}/workers/${a.id}`).set(chef.h).expect(200);
      expect(w.body.segments[0]).toMatchObject({ sheetStatus: 'VALIDATED' });
      const badge = await t.prisma.worker.findUniqueOrThrow({ where: { id: a.id } });
      const scanned = await t.http().get(`${API}/workers/by-badge/${badge.badgeToken}`).set(chef.h).expect(200);
      expect(scanned.body.id).toBe(a.id);
    });
  });

  describe('lots et qualité', () => {
    it('pèse un lot provisoire, le libère puis le rappelle ; un lot rappelé ne bouge plus', async () => {
      const { g } = await greenhouseWithCycle(t);
      const bad = await t.http().post(`${API}/lots`).set(chef.h).send({ greenhouseId: g.id, harvestedOn: today, crates: 2, grossKg: '10', tareKg: '12' }).expect(400);
      expect(bad.body.code).toBe('VALIDATION_FAILED');
      const lot = await t.http().post(`${API}/lots`).set(chef.h).send({ greenhouseId: g.id, harvestedOn: today, crates: 40, grossKg: '230.5', tareKg: '20.5' }).expect(201);
      expect(lot.body).toMatchObject({ netKg: '210.000', status: 'PROVISIONAL', code: `R-${today.slice(2).replaceAll('-', '')}-${g.code}-01` });
      const received = (await outbox(t, 'agri.harvest.lot.received')).find((e) => (e.payload as { lotCode: string }).lotCode === lot.body.code)!;
      expect(received.payload).toMatchObject({ netKg: '210.000', sku: 'TC-VRAC', greenhouse: g.code, status: 'PROVISIONAL', warehouseCode: 'STATION' });

      await t.http().post(`${API}/lots/${lot.body.id}/status`).set(chef.h).send({ status: 'RELEASED', reason: 'ok' }).expect(403);
      await t.http().post(`${API}/lots/${lot.body.id}/status`).set(qualite.h).send({ status: 'RELEASED', reason: 'Contrôle visuel et résidus conformes' }).expect(201);
      const r = await t.http().post(`${API}/lots/${lot.body.id}/status`).set(qualite.h).send({ status: 'RECALLED', reason: 'Alerte client' }).expect(201);
      expect(r.body.history.map((h: { status: string }) => h.status)).toEqual(['PROVISIONAL', 'RELEASED', 'RECALLED']);
      await t.http().post(`${API}/lots/${lot.body.id}/status`).set(qualite.h).send({ status: 'RELEASED', reason: 'erreur' }).expect(409);
      const changes = (await outbox(t, 'agri.lot.status_changed')).filter((e) => (e.payload as { lotCode: string }).lotCode === lot.body.code);
      expect(changes.map((e) => (e.payload as { status: string }).status)).toEqual(['RELEASED', 'RECALLED']);
    });
  });

  describe('factures', () => {
    it('calcule au millime, numérote à l’émission et fige la facture', async () => {
      const cust = await t.http().post(`${API}/customers`).set(commercial.h).send({ code: 'FR-RUNGIS', name: 'Primeurs de Rungis', country: 'fr', market: 'EXPORT', currency: 'eur', paymentTermsDays: 45 }).expect(201);
      expect(cust.body).toMatchObject({ country: 'FR', currency: 'EUR' });
      const body = {
        customerId: cust.body.id,
        issuedOn: today,
        currency: 'EUR',
        exchangeRate: '3.412500',
        rateDate: today,
        deliveryNotes: ['BL-2026-118'],
        lines: [
          { sku: 'TC-BARQ-250', description: 'Barquette 250 g', quantityKg: '1200', unitPrice: '2.850' },
          { sku: 'TC-GRAPPE', description: 'Grappe', quantityKg: '333.333', unitPrice: '1.999' },
        ],
      };
      await t.http().post(`${API}/invoices`).set(chef.h).send(body).expect(403);
      const draft = await t.http().post(`${API}/invoices`).set(commercial.h).send(body).expect(201);
      // 1200 × 2,850 = 3420,000 ; 333,333 × 1,999 = 666,333 (arrondi) ; total 4086,333.
      expect(draft.body).toMatchObject({ status: 'DRAFT', number: null, totalExclTax: '4086.333', totalInclTax: '4086.333', market: 'EXPORT', dueOn: addDays(today, 45) });
      const issued = await t.http().post(`${API}/invoices/${draft.body.id}/issue`).set(commercial.h).expect(201);
      expect(issued.body.number).toMatch(/^F-\d{4}-\d{4}$/);
      expect(issued.body.totalTnd).toBe('13944.611');
      const ev = (await outbox(t, 'agri.invoice.issued')).at(-1)!;
      expect(ev.status).toBe('PENDING');
      expect(ev.payload).toMatchObject({ invoiceNumber: issued.body.number, externalKey: `zina-fresh/VENTE/${issued.body.number}/V1`, customerCode: 'FR-RUNGIS', totalInclTax: '4086.333', exchangeRate: '3.412500' });
      const frozen = await t.http().put(`${API}/invoices/${draft.body.id}`).set(commercial.h).send(body).expect(409);
      expect(frozen.body.code).toBe('INVOICE_FROZEN');
      // La base refuse aussi toute modification directe.
      await expect(t.prisma.invoice.update({ where: { id: draft.body.id }, data: { totalInclTax: '1' } })).rejects.toThrow(/non modifiable/);
      const second = await t.http().post(`${API}/invoices`).set(commercial.h).send(body).expect(201);
      const n2 = await t.http().post(`${API}/invoices/${second.body.id}/issue`).set(commercial.h).expect(201);
      // Numérotation continue, sans trou.
      expect(Number(n2.body.number.slice(-4))).toBe(Number(issued.body.number.slice(-4)) + 1);
    });
  });

  it('tableau de bord et journal', async () => {
    const dash = await t.http().get(`${API}/dashboard`).set(admin.h).expect(200);
    expect(dash.body.harvest.last30).toHaveLength(30);
    expect(Number(dash.body.harvest.todayKg)).toBeGreaterThan(0);
    const audit = await t.http().get(`${API}/audit?limit=50`).set(admin.h).expect(200);
    expect(audit.body.some((a: { action: string }) => a.action === 'sheet.validated')).toBe(true);
    await t.http().get(`${API}/audit`).set(chef.h).expect(403);
  });
});
