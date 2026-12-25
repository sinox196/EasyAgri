import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import type { EventEnvelope } from '@easy/contracts';
import { buildApp } from '../src/app';
import { parseKeys, type HubConfig } from '../src/config';
import { createPool, migrate } from '../src/db';

/**
 * Tests d'intégration sur un vrai PostgreSQL (HUB_DATABASE_URL_TEST).
 * Chaque exécution travaille dans un schéma jetable.
 */
const url = process.env.HUB_DATABASE_URL_TEST ?? 'postgresql://easy:easy@localhost:5432/postgres';
const schema = `hub_test_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;

const KEYS = {
  easystock: 'stock-key-0123456789abcdefghij',
  easycompta: 'compta-key-0123456789abcdefghij',
  easybi: 'bi-key-0123456789abcdefghijklmn',
  easyrh: 'rh-key-0123456789abcdefghijklmno',
};
const ADMIN = 'admin-key-0123456789abcdefghijk';

let admin: Pool;
let pool: Pool;
let app: FastifyInstance;

function movementEvent(overrides: Partial<EventEnvelope> = {}, payload: Record<string, unknown> = {}): EventEnvelope {
  const movementId = randomUUID();
  return {
    eventId: randomUUID(),
    topic: 'stock.movement.posted',
    version: 1,
    source: 'easystock',
    companyId: 'zina-fresh',
    subject: `movement:${movementId}`,
    occurredAt: new Date('2026-12-17T08:00:00Z').toISOString(),
    payload: {
      movementId,
      type: 'RECEIPT',
      productId: randomUUID(),
      sku: 'EMB-BARQ-250',
      productName: 'Barquette 250 g',
      unit: 'pc',
      warehouseId: randomUUID(),
      warehouseCode: 'MAG-EMB',
      quantity: '100.000',
      unitCost: '0.120000',
      totalCost: '12.000',
      currency: 'TND',
      balanceAfter: '100.000',
      lotNumber: null,
      expiryDate: null,
      referenceType: null,
      referenceId: null,
      reason: null,
      ...payload,
    },
    ...overrides,
  };
}

async function publish(key: string, events: unknown[]) {
  return app.inject({ method: 'POST', url: '/v1/events', headers: { authorization: `Bearer ${key}` }, payload: { events } });
}

beforeAll(async () => {
  admin = new Pool({ connectionString: url, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  pool = createPool(url, { options: `-c search_path=${schema}` });
  await migrate(pool);
  await migrate(pool); // idempotent
  const config: HubConfig = {
    port: 0,
    host: '127.0.0.1',
    databaseUrl: url,
    keys: parseKeys(Object.entries(KEYS).map(([a, k]) => `${a}=${k}`).join(',')),
    adminKey: ADMIN,
    pullLimitMax: 500,
  };
  app = buildApp(config, pool, { logger: false });
  await app.ready();
});

beforeEach(async () => {
  await pool.query('ALTER TABLE hub_events DISABLE TRIGGER hub_events_no_update');
  await pool.query('TRUNCATE hub_events, hub_cursors RESTART IDENTITY');
  await pool.query('ALTER TABLE hub_events ENABLE TRIGGER hub_events_no_update');
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
  await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await admin.end();
});

describe('configuration', () => {
  it('refuse les clés courtes, les logiciels inconnus et les clés partagées', () => {
    expect(() => parseKeys('easystock=court')).toThrow(/24/);
    expect(() => parseKeys('inconnu=0123456789abcdefghijklmnop')).toThrow(/inconnu/);
    // Ancienne clé EasyPaie (avant la fusion dans EasyRH & Paie) : ignorée, le hub démarre quand même.
    expect([...parseKeys('easypaie=0123456789abcdefghijklmnop,easyrh=zyxwvutsrqponmlkjihgfedcba').values()]).toEqual(['easyrh']);
    expect(() => parseKeys('easystock=0123456789abcdefghijklmnop,easyrh=0123456789abcdefghijklmnop')).toThrow(/deux/);
  });
});

describe('authentification', () => {
  it('exige une clé connue', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/topics' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/topics', headers: { authorization: 'Bearer faux' } })).statusCode).toBe(401);
    const ok = await app.inject({ method: 'GET', url: '/v1/topics', headers: { authorization: `Bearer ${KEYS.easycompta}` } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().caller).toBe('easycompta');
    expect(ok.json().receives).toContain('stock.movement.posted');
  });

  it('la santé ne demande pas de clé', async () => {
    const r = await app.inject({ method: 'GET', url: '/health' });
    expect(r.json()).toEqual({ status: 'ok' });
  });
});

describe('publication', () => {
  it('accepte, puis reconnaît un renvoi comme doublon (aucun double enregistrement)', async () => {
    const e = movementEvent();
    const first = await publish(KEYS.easystock, [e]);
    expect(first.json().results[0]).toMatchObject({ status: 'accepted', seq: 1 });
    const again = await publish(KEYS.easystock, [e, e]);
    expect(again.json().results.map((r: { status: string }) => r.status)).toEqual(['duplicate', 'duplicate']);
    const count = await pool.query('SELECT count(*)::int AS n FROM hub_events');
    expect(count.rows[0].n).toBe(1);
  });

  it('signale un conflit si le même eventId arrive avec un autre contenu', async () => {
    const e = movementEvent();
    await publish(KEYS.easystock, [e]);
    const r = await publish(KEYS.easystock, [{ ...e, payload: { ...e.payload, quantity: '99.000' } }]);
    expect(r.json().results[0].status).toBe('conflict');
  });

  it("refuse qu'un logiciel publie au nom d'un autre ou hors de son domaine", async () => {
    const asCompta = await publish(KEYS.easycompta, [movementEvent()]);
    expect(asCompta.json().results[0]).toMatchObject({ status: 'rejected' });
    expect(asCompta.json().results[0].error).toContain('source');

    const wrongTopic = await publish(KEYS.easystock, [movementEvent({ topic: 'compta.document.status' })]);
    expect(wrongTopic.json().results[0].error).toContain("n'est pas autorisé");
  });

  it('valide le payload selon le catalogue, sans bloquer le reste du lot', async () => {
    const bad = movementEvent({}, { quantity: 'beaucoup' });
    const good = movementEvent();
    const r = await publish(KEYS.easystock, [bad, good, { eventId: 'x' }]);
    expect(r.json().results.map((x: { status: string }) => x.status)).toEqual(['rejected', 'accepted', 'rejected']);
  });

  it('le journal est en ajout seul', async () => {
    await publish(KEYS.easystock, [movementEvent()]);
    await expect(pool.query(`UPDATE hub_events SET topic = 'x'`)).rejects.toThrow(/append-only/);
    await expect(pool.query('DELETE FROM hub_events')).rejects.toThrow(/append-only/);
  });
});

describe('lecture et curseurs', () => {
  it('chaque logiciel ne reçoit que ses sujets, dans l’ordre, et reprend à son curseur', async () => {
    const events = [movementEvent(), movementEvent(), movementEvent()];
    await publish(KEYS.easystock, events);

    // EasyRH & Paie n'est pas abonné aux mouvements de stock.
    const paie = await app.inject({ method: 'GET', url: '/v1/events', headers: { authorization: `Bearer ${KEYS.easyrh}` } });
    expect(paie.json().events).toHaveLength(0);

    const h = { authorization: `Bearer ${KEYS.easycompta}` };
    const page1 = (await app.inject({ method: 'GET', url: '/v1/events?limit=2', headers: h })).json();
    expect(page1.events.map((e: { eventId: string }) => e.eventId)).toEqual([events[0].eventId, events[1].eventId]);
    expect(page1.cursor).toBe(2);

    expect((await app.inject({ method: 'POST', url: '/v1/ack', headers: h, payload: { cursor: 2 } })).json()).toEqual({ cursor: 2 });
    // Un curseur ne recule pas.
    expect((await app.inject({ method: 'POST', url: '/v1/ack', headers: h, payload: { cursor: 1 } })).json()).toEqual({ cursor: 2 });
    // Ni ne dépasse le dernier événement.
    expect((await app.inject({ method: 'POST', url: '/v1/ack', headers: h, payload: { cursor: 99 } })).statusCode).toBe(409);

    const page2 = (await app.inject({ method: 'GET', url: '/v1/events', headers: h })).json();
    expect(page2.events.map((e: { eventId: string }) => e.eventId)).toEqual([events[2].eventId]);
    expect(page2.events[0].payload.sku).toBe('EMB-BARQ-250');
  });

  it('la supervision montre le retard de chaque consommateur', async () => {
    await publish(KEYS.easystock, [movementEvent(), movementEvent()]);
    expect((await app.inject({ method: 'GET', url: '/v1/status', headers: { authorization: `Bearer ${KEYS.easystock}` } })).statusCode).toBe(401);
    const s = (await app.inject({ method: 'GET', url: '/v1/status', headers: { authorization: `Bearer ${ADMIN}` } })).json();
    const compta = s.consumers.find((c: { app: string }) => c.app === 'easycompta');
    expect(compta.pending).toBe(2);
    expect(s.producers).toEqual([expect.objectContaining({ app: 'easystock', events: 2 })]);
  });
});
