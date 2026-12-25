import { describe, expect, it } from 'vitest';
import {
  APP_IDS,
  APPS,
  TOPICS,
  canConsume,
  canProduce,
  canonicalJson,
  eventEnvelopeSchema,
  eventFingerprint,
  topicsFor,
  validatePayload,
  type EventEnvelope,
} from '../src';

const movement = {
  movementId: '6f1c0d3e-6a7b-4c1d-9e2f-0a1b2c3d4e5f',
  type: 'RECEIPT',
  productId: '0b8e7a52-1c3d-4e5f-8a9b-1c2d3e4f5a6b',
  sku: 'EMB-BARQ-250',
  productName: 'Barquette 250 g',
  unit: 'pc',
  warehouseId: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
  warehouseCode: 'MAG-EMB',
  quantity: '3600.000',
  unitCost: '0.120000',
  totalCost: '432.000',
  currency: 'TND',
  balanceAfter: '3600.000',
  lotNumber: null,
  expiryDate: null,
  referenceType: 'PURCHASE_ORDER',
  referenceId: null,
  reason: null,
};

const envelope: EventEnvelope = {
  eventId: '2d7c1f9a-3b4e-4c5d-8e6f-7a8b9c0d1e2f',
  topic: 'stock.movement.posted',
  version: 1,
  source: 'easystock',
  companyId: 'zina-fresh',
  subject: `movement:${movement.movementId}`,
  occurredAt: '2026-12-17T08:30:00.000+01:00',
  payload: movement,
};

describe('catalogue des sujets', () => {
  it('chaque sujet est publié par le bon logiciel, avec son préfixe', () => {
    for (const t of TOPICS) {
      expect(APPS[t.producer].topicPrefixes.some((p) => t.topic.startsWith(p))).toBe(true);
      expect(canProduce(t.producer, t.topic)).toBe(true);
      for (const other of APP_IDS.filter((a) => a !== t.producer)) expect(canProduce(other, t.topic)).toBe(false);
    }
  });

  it('un logiciel ne se reçoit jamais lui-même et les noms sont uniques', () => {
    expect(new Set(TOPICS.map((t) => t.topic)).size).toBe(TOPICS.length);
    for (const t of TOPICS) expect(t.consumers).not.toContain(t.producer);
  });

  it("les données individuelles (restricted) ne vont jamais à EasyBI", () => {
    for (const t of TOPICS.filter((x) => x.sensitivity === 'restricted')) expect(t.consumers).not.toContain('easybi');
    expect(canConsume('easybi', 'agri.work.validated')).toBe(false);
    expect(canConsume('easyrh', 'agri.work.validated')).toBe(true);
  });

  it('EasyStock reçoit les lots de récolte et les retours comptables', () => {
    expect(topicsFor('easystock')).toEqual(
      expect.arrayContaining(['agri.harvest.lot.received', 'agri.lot.status_changed', 'compta.document.status']),
    );
  });
});

describe('validation', () => {
  it('accepte une enveloppe et un payload conformes', () => {
    expect(eventEnvelopeSchema.safeParse(envelope).success).toBe(true);
    expect(validatePayload(envelope)).toEqual({ ok: true });
  });

  it('refuse un sujet inconnu, une mauvaise version ou un payload incomplet', () => {
    expect(validatePayload({ ...envelope, topic: 'stock.inconnu' }).ok).toBe(false);
    expect(validatePayload({ ...envelope, version: 2 }).ok).toBe(false);
    const r = validatePayload({ ...envelope, payload: { ...movement, quantity: 12.5 } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('quantity');
  });
});

describe('empreinte', () => {
  it("ne dépend ni de l'ordre des clés ni du fuseau d'écriture de la date", () => {
    const reordered = { ...envelope, payload: Object.fromEntries(Object.entries(movement).reverse()), occurredAt: '2026-12-17T07:30:00.000Z' };
    expect(eventFingerprint(reordered)).toBe(eventFingerprint(envelope));
  });

  it('change si le contenu métier change', () => {
    expect(eventFingerprint({ ...envelope, payload: { ...movement, quantity: '3500.000' } })).not.toBe(eventFingerprint(envelope));
  });

  it('JSON canonique trié', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe('{"a":[{"c":2,"d":1}],"b":1}');
  });
});
