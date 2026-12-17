import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'crypto';
import type { Role } from '@easy/agri-shared';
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
  const c = list.find((x) => x.startsWith('eag_rt='));
  if (!c) throw new Error('cookie de session absent');
  return c.split(';')[0];
}

let seq = 0;
/** Salarié tel qu'il arrive d'EasyRH (sans passer par le hub). */
export async function worker(
  t: TestApp,
  over: Partial<{ displayName: string; teamCode: string | null; siteCodes: string[]; hiredOn: string; phyto: boolean; status: string }> = {},
) {
  seq++;
  return t.prisma.worker.create({
    data: {
      id: randomUUID(),
      matricule: `T-${Date.now().toString(36)}-${seq}`,
      displayName: over.displayName ?? `Salarié ${seq}`,
      status: over.status ?? 'ACTIVE',
      contractType: 'SAISONNIER',
      siteCodes: over.siteCodes ?? ['FERME'],
      teamCode: over.teamCode === undefined ? 'SERRE-1' : over.teamCode,
      hiredOn: new Date(`${over.hiredOn ?? '2025-01-01'}T00:00:00Z`),
      badgeToken: `badge-${randomUUID()}`,
      qualifications: over.phyto ? [{ code: 'APPLICATION_PHYTO', validUntil: null }] : [],
      source: 'EASYRH',
    },
  });
}

/** Serre + cycle actif (planté il y a 90 jours). */
export async function greenhouseWithCycle(t: TestApp, code = `S${Date.now().toString(36).slice(-4).toUpperCase()}${++seq}`) {
  const g = await t.prisma.greenhouse.create({ data: { code, name: `Serre ${code}`, areaM2: 4000 } });
  const planted = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  const c = await t.prisma.cycle.create({
    data: { code: `${code}-2026-2027`, greenhouseId: g.id, variety: 'Cerise rouge', sku: 'TC-VRAC', campaign: '2026-2027', plantedOn: new Date(`${planted}T00:00:00Z`) },
  });
  return { g, c };
}

/** Événements écrits dans l'outbox pour un sujet. */
export async function outbox(t: TestApp, topic: string) {
  return t.prisma.outboxEvent.findMany({ where: { topic }, orderBy: { createdAt: 'asc' } });
}
