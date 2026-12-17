import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { DEFAULT_BAREME, type Role } from '@easy/paie-shared';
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
  const c = list.find((x) => x.startsWith('epa_rt='));
  if (!c) throw new Error('cookie de session absent');
  return c.split(';')[0];
}

/** Barème 2025 (une seule fois par base de test). */
export async function ensureBareme(t: TestApp) {
  if ((await t.prisma.bareme.count()) === 0) {
    await t.prisma.bareme.create({
      data: { effectiveFrom: new Date('2025-01-01T00:00:00Z'), label: DEFAULT_BAREME.label, params: DEFAULT_BAREME as never },
    });
  }
}

let seq = 0;
/** Salarié tel qu'il arrive d'EasyRH (sans passer par le hub). */
export async function employee(t: TestApp, over: Partial<{ displayName: string; payRegime: string; teamCode: string | null; siteCodes: string[]; hiredOn: string }> = {}) {
  seq++;
  return t.prisma.employee.create({
    data: {
      id: randomUUID(),
      matricule: `T-${Date.now().toString(36)}-${seq}`,
      displayName: over.displayName ?? `Salarié ${seq}`,
      status: 'ACTIVE',
      contractType: 'CDD',
      payRegime: over.payRegime ?? 'NON_AGRICOLE',
      siteCodes: over.siteCodes ?? ['STATION'],
      teamCode: over.teamCode === undefined ? 'TRI' : over.teamCode,
      hiredOn: new Date(`${over.hiredOn ?? '2025-01-01'}T00:00:00Z`),
      source: 'EASYRH',
    },
  });
}

export const mensuel = (baseSalary: string, extra: Record<string, unknown> = {}) => ({
  payMode: 'MENSUEL',
  baseSalary,
  weeklyHours: 48,
  cnssRegime: 'RSNA',
  headOfFamily: true,
  children: 0,
  ...extra,
});
