import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'crypto';
import type { Role } from '@easy/compta-shared';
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
  const c = list.find((x) => x.startsWith('ecp_rt='));
  if (!c) throw new Error('cookie de session absent');
  return c.split(';')[0];
}

/** Événements écrits dans l'outbox pour un sujet. */
export async function outbox(t: TestApp, topic: string) {
  return t.prisma.outboxEvent.findMany({ where: { topic }, orderBy: { createdAt: 'asc' } });
}

let seq = 0;
/** Numéro de facture unique pour un test. */
export const nextInvoice = () => `F-T${Date.now().toString(36).toUpperCase()}-${++seq}`;

/** Facture EasyAgri telle qu'elle arrive par le hub. */
export function invoicePayload(over: Partial<{ number: string; market: 'LOCAL' | 'EXPORT'; currency: string; rate: string; issuedOn: string; customer: string; lines: { sku: string; quantityKg: string; unitPrice: string; amount: string }[]; vat: string }> = {}) {
  const number = over.number ?? nextInvoice();
  const lines = over.lines ?? [
    { sku: 'TC-VRAC', quantityKg: '200.000', unitPrice: '2.150', amount: '430.000' },
    { sku: 'TC-GRAPPE', quantityKg: '100.000', unitPrice: '5.700', amount: '570.000' },
  ];
  const excl = lines.reduce((a, l) => a + Number(l.amount), 0);
  const vat = Number(over.vat ?? 0);
  return {
    externalKey: `zina-fresh/VENTE/${number}/V1`,
    invoiceNumber: number,
    issuedOn: over.issuedOn ?? '2026-11-20',
    customerCode: over.customer ?? 'C-FEU',
    customerName: 'Fresh Europe SARL',
    market: over.market ?? 'EXPORT',
    currency: over.currency ?? 'EUR',
    exchangeRate: over.rate ?? '3.381200',
    rateDate: over.issuedOn ?? '2026-11-20',
    deliveryNotes: ['BL-1'],
    lines,
    totalExclTax: excl.toFixed(3),
    totalInclTax: (excl + vat).toFixed(3),
    dueOn: '2026-12-20',
  };
}
