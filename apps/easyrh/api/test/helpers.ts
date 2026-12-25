import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'crypto';
import type { Role } from '@easy/rh-shared';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { hashPassword } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/prisma';

export const API = '/api/v1';
export const PASSWORD = 'MotDePasse2026';

export interface TestApp {
  app: INestApplication;
  http: () => ReturnType<typeof request>;
  prisma: PrismaService;
  close: () => Promise<void>;
}

export async function createTestApp(): Promise<TestApp> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(app);
  await app.init();
  return { app, http: () => request(app.getHttpServer()), prisma: app.get(PrismaService), close: () => app.close() };
}

export interface Session {
  userId: string;
  email: string;
  token: string;
  cookie: string;
  h: { Authorization: string };
}

/** Compte prêt à l'emploi (mot de passe déjà changé), puis connexion. */
export async function userWithRole(t: TestApp, role: Role, name: string = role): Promise<Session> {
  const email = `${role.toLowerCase()}-${randomUUID().slice(0, 8)}@zina.test`;
  const user = await t.prisma.user.create({
    data: { email, fullName: name, role, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
  });
  return login(t, email, PASSWORD, user.id);
}

export async function login(t: TestApp, email: string, password: string, userId?: string): Promise<Session> {
  const res = await t.http().post(`${API}/auth/login`).send({ email, password }).expect(200);
  const cookie = refreshCookie(res.headers['set-cookie']);
  return { userId: userId ?? res.body.user.id, email, token: res.body.accessToken, cookie, h: { Authorization: `Bearer ${res.body.accessToken}` } };
}

export function refreshCookie(header: string | string[] | undefined): string {
  const list = Array.isArray(header) ? header : header ? [header] : [];
  const c = list.find((x) => x.startsWith('erh_rt='));
  if (!c) throw new Error('cookie de session absent');
  return c.split(';')[0];
}

export interface Fixtures {
  ferme: string;
  station: string;
}

export async function sites(t: TestApp): Promise<Fixtures> {
  const up = (code: string, name: string) => t.prisma.site.upsert({ where: { code }, create: { code, name }, update: {} });
  return { ferme: (await up('FERME', 'Ferme')).id, station: (await up('STATION', 'Station')).id };
}

export function employeeBody(f: Fixtures, over: Record<string, unknown> = {}) {
  return {
    firstName: 'Amel',
    lastName: `Ben Salah ${randomUUID().slice(0, 4)}`,
    siteIds: [f.ferme],
    hiredOn: '2026-03-01',
    contract: { type: 'SAISONNIER', payRegime: 'AGRICOLE', position: 'Cueilleuse', startOn: '2026-03-01', endOn: '2027-02-28' },
    ...over,
  };
}

/** Salarié créé par l'API RH (la fiche paie est un prolongement du dossier, même logiciel). */
export async function rhEmployee(t: TestApp, admin: Session, f: Fixtures, over: Record<string, unknown> = {}): Promise<{ id: string; matricule: string }> {
  const body = employeeBody(f, {
    hiredOn: '2025-01-01',
    contract: { type: 'CDI', payRegime: 'AGRICOLE', position: 'Ouvrier agricole', startOn: '2025-01-01' },
    ...over,
  });
  const r = await t.http().post(`${API}/employees`).set(admin.h).send(body).expect(201);
  return { id: r.body.id, matricule: r.body.matricule };
}

/** Fiche paie mensuelle. Sans montant : salaire de la grille (catégorie / échelon). */
export function profileBody(over: Record<string, unknown> = {}) {
  return {
    payMode: 'MENSUEL',
    baseSalary: null,
    dailyRate: null,
    hourlyRate: null,
    weeklyHours: 48,
    cnssRegime: 'RSAA',
    headOfFamily: false,
    children: 0,
    technicityPerDay: null,
    category: 'A',
    echelon: 1,
    maritalStatus: 'MARIE',
    department: 'ZINA FRESH',
    service: 'Palissage',
    fonction: 'Ouvrier',
    paymentMode: 'VIREMENT',
    ...over,
  };
}
