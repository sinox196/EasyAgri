import { addDays, todayTunis } from '../src/common/dates';
import { hashPassword } from '../src/modules/auth/auth.service';
import { API, createTestApp, employeeBody, Fixtures, login, PASSWORD, refreshCookie, Session, sites, TestApp, userWithRole } from './helpers';

describe('EasyRH', () => {
  let t: TestApp;
  let admin: Session;
  let f: Fixtures;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await userWithRole(t, 'RH_ADMIN', 'Admin RH');
    f = await sites(t);
  });

  afterAll(() => t.close());

  const create = (s: Session, over: Record<string, unknown> = {}) => t.http().post(`${API}/employees`).set(s.h).send(employeeBody(f, over));

  describe('authentification', () => {
    it('refuse un mauvais mot de passe avec le même message qu’un compte inconnu', async () => {
      const a = await t.http().post(`${API}/auth/login`).send({ email: admin.email, password: 'faux-mot-de-passe' }).expect(401);
      const b = await t.http().post(`${API}/auth/login`).send({ email: 'personne@zina.test', password: 'faux-mot-de-passe' }).expect(401);
      expect(a.body.code).toBe('INVALID_CREDENTIALS');
      expect(b.body.code).toBe('INVALID_CREDENTIALS');
    });

    it('verrouille le compte après 5 échecs', async () => {
      const s = await userWithRole(t, 'RH_AGENT');
      for (let i = 0; i < 5; i++) await t.http().post(`${API}/auth/login`).send({ email: s.email, password: 'mauvais-123' }).expect(401);
      const res = await t.http().post(`${API}/auth/login`).send({ email: s.email, password: PASSWORD }).expect(429);
      expect(res.body.code).toBe('ACCOUNT_LOCKED');
    });

    it('impose le changement du mot de passe provisoire avant tout accès', async () => {
      const created = await t
        .http()
        .post(`${API}/users`)
        .set(admin.h)
        .send({ email: 'agent.rh@zina.test', fullName: 'Agent RH', role: 'RH_AGENT', temporaryPassword: 'Provisoire2026' })
        .expect(201);
      expect(created.body.mustChangePassword).toBe(true);
      const s = await login(t, 'agent.rh@zina.test', 'Provisoire2026');
      const blocked = await t.http().get(`${API}/employees`).set(s.h).expect(403);
      expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
      await t.http().get(`${API}/auth/me`).set(s.h).expect(200);
      await t.http().post(`${API}/auth/change-password`).set(s.h).send({ currentPassword: 'Provisoire2026', newPassword: 'court' }).expect(400);
      await t.http().post(`${API}/auth/change-password`).set(s.h).send({ currentPassword: 'Provisoire2026', newPassword: 'Definitif2026' }).expect(204);
      await t.http().get(`${API}/employees`).set(s.h).expect(200);
    });

    it('fait tourner le refresh token et révoque la session si un ancien token est rejoué', async () => {
      const s = await userWithRole(t, 'DIRECTION');
      const r1 = await t.http().post(`${API}/auth/refresh`).set('Cookie', s.cookie).expect(200);
      const next = refreshCookie(r1.headers['set-cookie']);
      expect(next).not.toBe(s.cookie);
      // Copie volée de l'ancien cookie : refusée, et toute la session tombe.
      const stolen = await t.http().post(`${API}/auth/refresh`).set('Cookie', s.cookie).expect(401);
      expect(stolen.body.code).toBe('SESSION_REVOKED');
      await t.http().post(`${API}/auth/refresh`).set('Cookie', next).expect(401);
      await t.http().get(`${API}/dashboard`).set({ Authorization: `Bearer ${r1.body.accessToken}` }).expect(401);
    });

    it('le refresh token reste dans un cookie httpOnly, jamais dans la réponse', async () => {
      const res = await t.http().post(`${API}/auth/login`).send({ email: admin.email, password: PASSWORD }).expect(200);
      expect(res.body.refreshToken).toBeUndefined();
      const raw = [res.headers['set-cookie']].flat().join(';');
      expect(raw).toMatch(/HttpOnly/i);
      expect(raw).toMatch(/SameSite=Strict/i);
      expect(raw).toMatch(/Path=\/api\/v1\/auth/);
    });

    it('un administrateur ne peut pas retirer son propre accès', async () => {
      const res = await t.http().patch(`${API}/users/${admin.userId}`).set(admin.h).send({ isActive: false }).expect(422);
      expect(res.body.code).toBe('CANNOT_CHANGE_OWN_ACCESS');
    });
  });

  describe('dossiers salariés', () => {
    it('crée un salarié avec matricule automatique, contrat et événement rh.employee.upserted dans la même transaction', async () => {
      const res = await create(admin).expect(201);
      expect(res.body.matricule).toMatch(/^ZF-\d{5}$/);
      expect(res.body.contracts).toHaveLength(1);
      expect(res.body.contracts[0]).toMatchObject({ type: 'SAISONNIER', current: true, endOn: '2027-02-28' });
      const events = await t.prisma.outboxEvent.findMany({ where: { subject: `employee:${res.body.id}` } });
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ topic: 'rh.employee.upserted', status: 'PENDING', actorId: admin.userId });
      expect(events[0].payload).toMatchObject({
        employeeId: res.body.id,
        matricule: res.body.matricule,
        status: 'ACTIVE',
        contractType: 'SAISONNIER',
        payRegime: 'AGRICOLE',
        siteCodes: ['FERME'],
        hiredOn: '2026-03-01',
        leftOn: null,
        qualifications: [],
      });
    });

    it('refuse un contrat à durée déterminée sans date de fin, et rien n’est écrit', async () => {
      const before = await t.prisma.employee.count();
      const res = await create(admin, { contract: { type: 'CDD', payRegime: 'NON_AGRICOLE', position: 'Magasinier', startOn: '2026-03-01' } }).expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await t.prisma.employee.count()).toBe(before);
    });

    it('refuse un matricule déjà pris', async () => {
      await create(admin, { matricule: 'ZF-TEST-1' }).expect(201);
      const res = await create(admin, { matricule: 'ZF-TEST-1' }).expect(409);
      expect(res.body.code).toBe('MATRICULE_TAKEN');
    });

    it('interdit deux contrats qui se chevauchent (contrainte en base)', async () => {
      const e = (await create(admin).expect(201)).body;
      const res = await t
        .http()
        .post(`${API}/employees/${e.id}/contracts`)
        .set(admin.h)
        .send({ type: 'CDD', payRegime: 'AGRICOLE', position: 'Chef de rang', startOn: '2027-01-01', endOn: '2027-06-30' })
        .expect(409);
      expect(res.body.code).toBe('CONTRACT_OVERLAP');
      const ok = await t
        .http()
        .post(`${API}/employees/${e.id}/contracts`)
        .set(admin.h)
        .send({ type: 'CDI', payRegime: 'AGRICOLE', position: 'Chef de rang', startOn: '2027-03-01' })
        .expect(201);
      expect(ok.body.contracts).toHaveLength(2);
    });

    it('refuse une modification faite sur une version périmée du dossier', async () => {
      const e = (await create(admin).expect(201)).body;
      await t.http().patch(`${API}/employees/${e.id}`).set(admin.h).send({ version: e.version, firstName: 'Amira' }).expect(200);
      const res = await t.http().patch(`${API}/employees/${e.id}`).set(admin.h).send({ version: e.version, firstName: 'Asma' }).expect(409);
      expect(res.body.code).toBe('STALE_VERSION');
      const now = await t.http().get(`${API}/employees/${e.id}`).set(admin.h).expect(200);
      expect(now.body.firstName).toBe('Amira');
    });

    it('enregistre une sortie : statut, date, contrat arrêté à la sortie, puis refuse une seconde sortie', async () => {
      const e = (await create(admin).expect(201)).body;
      const res = await t.http().post(`${API}/employees/${e.id}/leave`).set(admin.h).send({ leftOn: '2026-09-30', reason: 'Fin de saison' }).expect(201);
      expect(res.body).toMatchObject({ status: 'LEFT', leftOn: '2026-09-30', statusReason: 'Fin de saison' });
      expect(res.body.contracts[0].endOn).toBe('2026-09-30');
      await t.http().post(`${API}/employees/${e.id}/leave`).set(admin.h).send({ leftOn: '2026-10-01', reason: 'x' }).expect(409);
      const last = await t.prisma.outboxEvent.findFirstOrThrow({ where: { subject: `employee:${e.id}` }, orderBy: { createdAt: 'desc' } });
      expect(last.payload).toMatchObject({ status: 'LEFT', leftOn: '2026-09-30' });
    });

    it('suspend puis réactive', async () => {
      const e = (await create(admin).expect(201)).body;
      await t.http().post(`${API}/employees/${e.id}/suspend`).set(admin.h).send({ reason: 'Absence injustifiée' }).expect(201);
      await t.http().post(`${API}/employees/${e.id}/suspend`).set(admin.h).send({ reason: 'x' }).expect(409);
      const back = await t.http().post(`${API}/employees/${e.id}/reactivate`).set(admin.h).send({ reason: 'Reprise' }).expect(201);
      expect(back.body.status).toBe('ACTIVE');
    });

    it('cherche par nom ou matricule', async () => {
      const e = (await create(admin, { lastName: 'Trabelsi', firstName: 'Mounir' }).expect(201)).body;
      const byName = await t.http().get(`${API}/employees?search=trabel`).set(admin.h).expect(200);
      expect(byName.body.items.map((x: { id: string }) => x.id)).toContain(e.id);
      const byMat = await t.http().get(`${API}/employees?search=${e.matricule}`).set(admin.h).expect(200);
      expect(byMat.body.items).toHaveLength(1);
    });
  });

  describe('données sensibles et journal', () => {
    it('journalise chaque lecture de l’identité, sans recopier les valeurs', async () => {
      const e = (await create(admin).expect(201)).body;
      await t.http().put(`${API}/employees/${e.id}/identity`).set(admin.h).send({ cin: '01234567', cnssNumber: '123456-78' }).expect(200);
      const read = await t.http().get(`${API}/employees/${e.id}/identity`).set(admin.h).expect(200);
      expect(read.body.cin).toBe('01234567');
      const logs = await t.prisma.auditLog.findMany({ where: { entityId: e.id, action: { startsWith: 'identity.' } }, orderBy: { createdAt: 'asc' } });
      expect(logs.map((l) => l.action)).toEqual(['identity.updated', 'identity.read', 'identity.read']);
      expect(JSON.stringify(logs)).not.toContain('01234567');
      // Les événements vers les autres logiciels ne contiennent jamais la CIN.
      const events = await t.prisma.outboxEvent.findMany({ where: { subject: `employee:${e.id}` } });
      expect(JSON.stringify(events)).not.toContain('01234567');
    });

    it('refuse une CIN mal formée', async () => {
      const e = (await create(admin).expect(201)).body;
      await t.http().put(`${API}/employees/${e.id}/identity`).set(admin.h).send({ cin: '1234' }).expect(400);
    });

    it('le journal d’audit ne peut être ni modifié ni effacé', async () => {
      await expect(t.prisma.$executeRawUnsafe(`UPDATE audit_logs SET action = 'x'`)).rejects.toThrow(/append-only|ajout seul/i);
      await expect(t.prisma.$executeRawUnsafe(`DELETE FROM audit_logs`)).rejects.toThrow(/append-only|ajout seul/i);
    });
  });

  describe('rôles', () => {
    it('le chef d’équipe ne voit que son équipe, sans contrats ni identité', async () => {
      const chef = await userWithRole(t, 'CHEF_EQUIPE', 'Chef serre 1');
      const team = await t
        .http()
        .post(`${API}/teams`)
        .set(admin.h)
        .send({ code: 'SERRE-1', name: 'Serre 1', siteId: f.ferme, leaderUserId: chef.userId })
        .expect(201);
      const mine = (await create(admin, { teamId: team.body.id }).expect(201)).body;
      const other = (await create(admin).expect(201)).body;
      const relog = await login(t, chef.email, PASSWORD);

      const list = await t.http().get(`${API}/employees`).set(relog.h).expect(200);
      expect(list.body.items.map((x: { id: string }) => x.id)).toEqual([mine.id]);
      expect(list.body.items[0].contract).toBeNull();
      const detail = await t.http().get(`${API}/employees/${mine.id}`).set(relog.h).expect(200);
      expect(detail.body.contracts).toBeNull();
      expect(detail.body.qualifications).toEqual([]);
      await t.http().get(`${API}/employees/${other.id}`).set(relog.h).expect(404);
      await t.http().get(`${API}/employees/${mine.id}/identity`).set(relog.h).expect(403);
      await t.http().post(`${API}/employees`).set(relog.h).send(employeeBody(f)).expect(403);
      const teams = await t.http().get(`${API}/teams`).set(relog.h).expect(200);
      expect(teams.body.map((x: { code: string }) => x.code)).toEqual(['SERRE-1']);
    });

    it('seul un compte chef d’équipe peut encadrer une équipe', async () => {
      const dir = await userWithRole(t, 'DIRECTION');
      const res = await t.http().post(`${API}/teams`).set(admin.h).send({ code: 'SERRE-X', name: 'X', siteId: f.ferme, leaderUserId: dir.userId }).expect(422);
      expect(res.body.code).toBe('LEADER_NOT_CHEF');
    });

    it('la direction lit le tableau de bord mais ne modifie rien', async () => {
      const dir = await userWithRole(t, 'DIRECTION');
      const dash = await t.http().get(`${API}/dashboard`).set(dir.h).expect(200);
      expect(dash.body.headcount.active).toBeGreaterThan(0);
      await t.http().post(`${API}/employees`).set(dir.h).send(employeeBody(f)).expect(403);
      await t.http().get(`${API}/users`).set(dir.h).expect(403);
    });

    it('un compte désactivé perd immédiatement l’accès', async () => {
      const s = await userWithRole(t, 'RH_AGENT');
      await t.http().patch(`${API}/users/${s.userId}`).set(admin.h).send({ isActive: false }).expect(200);
      await t.http().get(`${API}/employees`).set(s.h).expect(401);
    });
  });

  describe('habilitations, badge et alertes', () => {
    it('alerte J-7 / dépassé pour les habilitations et J-30 pour les fins de contrat', async () => {
      const today = todayTunis();
      const e = (
        await create(admin, {
          lastName: 'Alerte',
          hiredOn: addDays(today, -60),
          contract: { type: 'CDD', payRegime: 'AGRICOLE', position: 'Ouvrier', startOn: addDays(today, -60), endOn: addDays(today, 20) },
        }).expect(201)
      ).body;
      await t
        .http()
        .post(`${API}/employees/${e.id}/qualifications`)
        .set(admin.h)
        .send({ code: 'APPLICATION_PHYTO', label: 'Application phyto', validUntil: addDays(today, 5) })
        .expect(201);
      await t
        .http()
        .post(`${API}/employees/${e.id}/qualifications`)
        .set(admin.h)
        .send({ code: 'APTITUDE_MEDICALE', label: 'Aptitude médicale', validUntil: addDays(today, -1) })
        .expect(201);

      const alerts = (await t.http().get(`${API}/alerts`).set(admin.h).expect(200)).body.filter(
        (a: { employee: { id: string } }) => a.employee.id === e.id,
      );
      expect(alerts.map((a: { kind: string; level: string; days: number }) => [a.kind, a.level, a.days])).toEqual([
        ['QUALIFICATION_EXPIRED', 'danger', -1],
        ['QUALIFICATION_EXPIRING', 'warning', 5],
        ['CONTRACT_ENDING', 'info', 20],
      ]);
      const last = await t.prisma.outboxEvent.findFirstOrThrow({ where: { subject: `employee:${e.id}` }, orderBy: { createdAt: 'desc' } });
      expect((last.payload as { qualifications: unknown[] }).qualifications).toEqual([
        { code: 'APPLICATION_PHYTO', validUntil: addDays(today, 5) },
        { code: 'APTITUDE_MEDICALE', validUntil: addDays(today, -1) },
      ]);
    });

    it('régénère le badge : nouveau jeton opaque, publié aux autres logiciels', async () => {
      const e = (await create(admin).expect(201)).body;
      const b1 = (await t.http().get(`${API}/employees/${e.id}/badge`).set(admin.h).expect(200)).body;
      expect(b1.qr).toMatch(/^EZRH1:[A-Za-z0-9_-]{32}$/);
      expect(b1.qr).not.toContain(e.matricule);
      const b2 = (await t.http().post(`${API}/employees/${e.id}/badge/regenerate`).set(admin.h).expect(201)).body;
      expect(b2.badgeToken).not.toBe(b1.badgeToken);
      const last = await t.prisma.outboxEvent.findFirstOrThrow({ where: { subject: `employee:${e.id}` }, orderBy: { createdAt: 'desc' } });
      expect(last.payload).toMatchObject({ badgeToken: b2.badgeToken });
    });
  });

  it('hashPassword produit un argon2id', async () => {
    expect(await hashPassword('x')).toMatch(/^\$argon2id\$/);
  });
});
