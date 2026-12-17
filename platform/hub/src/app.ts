import { createHash, timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  APP_IDS,
  TOPICS,
  canProduce,
  eventEnvelopeSchema,
  eventFingerprint,
  topicsFor,
  validatePayload,
  type AppId,
  type DeliveredEvent,
  type PublishResult,
} from '@easy/contracts';
import type { HubConfig } from './config';
import { PUBLISH_LOCK_ID } from './db';

const MAX_BATCH = 500;

function sha256(s: string): Buffer {
  return createHash('sha256').update(s).digest();
}

/** Comparaison à temps constant de la clé reçue avec chaque clé connue. */
function resolveKey(keys: Map<string, AppId>, presented: string): AppId | undefined {
  const h = sha256(presented);
  let found: AppId | undefined;
  for (const [key, app] of keys) if (timingSafeEqual(sha256(key), h)) found = app;
  return found;
}

function bearer(req: FastifyRequest): string | undefined {
  const raw = req.headers.authorization;
  return raw?.startsWith('Bearer ') ? raw.slice(7).trim() : undefined;
}

interface EventRow {
  seq: string;
  event_id: string;
  topic: string;
  version: number;
  source: AppId;
  company_id: string;
  site_id: string | null;
  subject: string;
  correlation_id: string | null;
  actor: string | null;
  occurred_at: Date;
  received_at: Date;
  payload: Record<string, unknown>;
}

function toDelivered(r: EventRow): DeliveredEvent {
  return {
    seq: Number(r.seq),
    eventId: r.event_id,
    topic: r.topic,
    version: r.version,
    source: r.source,
    companyId: r.company_id,
    siteId: r.site_id,
    subject: r.subject,
    correlationId: r.correlation_id,
    actor: r.actor,
    occurredAt: r.occurred_at.toISOString(),
    receivedAt: r.received_at.toISOString(),
    payload: r.payload,
  };
}

declare module 'fastify' {
  interface FastifyRequest {
    caller?: AppId;
  }
}

export function buildApp(config: HubConfig, pool: Pool, opts: { logger?: boolean } = {}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? true, bodyLimit: 5 * 1024 * 1024 });

  // Toutes les routes /v1 exigent la clé d'un logiciel (sauf /v1/status : clé d'exploitation).
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/v1/') || req.url.startsWith('/v1/status')) return;
    const key = bearer(req);
    const caller = key ? resolveKey(config.keys, key) : undefined;
    if (!caller) return reply.code(401).send({ error: 'UNAUTHORIZED', message: 'Clé de logiciel absente ou inconnue' });
    req.caller = caller;
  });

  app.get('/health', async (_req, reply) => {
    try {
      await pool.query('SELECT 1');
      return { status: 'ok' };
    } catch {
      return reply.code(503).send({ status: 'degraded', database: 'unreachable' });
    }
  });

  /** Catalogue des sujets (lecture) : utile pour vérifier ce qu'un logiciel reçoit. */
  app.get('/v1/topics', async (req) => ({
    caller: req.caller,
    receives: topicsFor(req.caller!),
    topics: TOPICS.map(({ payload: _payload, ...t }) => t),
  }));

  /** Publication par lot. Chaque événement reçoit son propre statut ; un rejet n'annule pas les autres. */
  app.post('/v1/events', async (req, reply) => {
    const caller = req.caller!;
    const body = req.body as { events?: unknown };
    if (!body || !Array.isArray(body.events)) return reply.code(400).send({ error: 'VALIDATION_FAILED', message: 'events[] attendu' });
    if (body.events.length > MAX_BATCH) return reply.code(413).send({ error: 'BATCH_TOO_LARGE', message: `au plus ${MAX_BATCH} événements par envoi` });

    const results: PublishResult[] = [];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1)', [PUBLISH_LOCK_ID]);
      for (const raw of body.events) {
        const eventId = typeof (raw as { eventId?: unknown })?.eventId === 'string' ? (raw as { eventId: string }).eventId : '';
        const parsed = eventEnvelopeSchema.safeParse(raw);
        if (!parsed.success) {
          const issue = parsed.error.issues[0];
          results.push({ eventId, status: 'rejected', error: `enveloppe invalide (${issue.path.join('.')}) : ${issue.message}` });
          continue;
        }
        const e = parsed.data;
        if (e.source !== caller) {
          results.push({ eventId, status: 'rejected', error: `source « ${e.source} » différente du logiciel authentifié « ${caller} »` });
          continue;
        }
        if (!canProduce(caller, e.topic)) {
          results.push({ eventId, status: 'rejected', error: `${caller} n'est pas autorisé à publier ${e.topic}` });
          continue;
        }
        const valid = validatePayload(e);
        if (!valid.ok) {
          results.push({ eventId, status: 'rejected', error: valid.error });
          continue;
        }
        const fp = eventFingerprint(e);
        const inserted = await client.query<{ seq: string }>(
          `INSERT INTO hub_events (event_id, topic, version, source, company_id, site_id, subject, correlation_id, actor, occurred_at, payload, fingerprint)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (event_id) DO NOTHING RETURNING seq`,
          [e.eventId, e.topic, e.version, e.source, e.companyId, e.siteId ?? null, e.subject, e.correlationId ?? null, e.actor ?? null, e.occurredAt, e.payload, fp],
        );
        if (inserted.rows[0]) {
          results.push({ eventId, status: 'accepted', seq: Number(inserted.rows[0].seq) });
          continue;
        }
        const existing = await client.query<{ seq: string; fingerprint: string }>('SELECT seq, fingerprint FROM hub_events WHERE event_id = $1', [e.eventId]);
        const row = existing.rows[0];
        results.push(
          row.fingerprint === fp
            ? { eventId, status: 'duplicate', seq: Number(row.seq) }
            : { eventId, status: 'conflict', seq: Number(row.seq), error: 'même eventId déjà reçu avec un contenu différent' },
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
    const rejected = results.filter((r) => r.status === 'rejected' || r.status === 'conflict').length;
    if (rejected) req.log.warn({ caller, rejected }, 'événements refusés');
    return { results };
  });

  /** Lecture des événements destinés au logiciel appelant, après `after` (ou son curseur enregistré). */
  app.get('/v1/events', async (req, reply) => {
    const caller = req.caller!;
    const q = req.query as { after?: string; limit?: string };
    const limit = Math.min(Math.max(Number(q.limit ?? 100) || 100, 1), config.pullLimitMax);
    let after: number;
    if (q.after !== undefined) {
      after = Number(q.after);
      if (!Number.isSafeInteger(after) || after < 0) return reply.code(400).send({ error: 'VALIDATION_FAILED', message: 'after doit être un entier ≥ 0' });
    } else {
      const c = await pool.query<{ last_seq: string }>('SELECT last_seq FROM hub_cursors WHERE consumer = $1', [caller]);
      after = Number(c.rows[0]?.last_seq ?? 0);
    }
    const topics = topicsFor(caller);
    const rows = await pool.query<EventRow>(
      `SELECT seq, event_id, topic, version, source, company_id, site_id, subject, correlation_id, actor, occurred_at, received_at, payload
       FROM hub_events WHERE seq > $1 AND topic = ANY($2::text[]) ORDER BY seq LIMIT $3`,
      [after, topics, limit],
    );
    const events = rows.rows.map(toDelivered);
    return { events, cursor: events.length ? events[events.length - 1].seq : after };
  });

  /** Le logiciel confirme avoir appliqué les événements jusqu'à `cursor` inclus. Le curseur n'avance que vers l'avant. */
  app.post('/v1/ack', async (req, reply) => {
    const caller = req.caller!;
    const cursor = Number((req.body as { cursor?: unknown })?.cursor);
    if (!Number.isSafeInteger(cursor) || cursor < 0) return reply.code(400).send({ error: 'VALIDATION_FAILED', message: 'cursor doit être un entier ≥ 0' });
    const max = await pool.query<{ max: string | null }>('SELECT max(seq) AS max FROM hub_events');
    if (cursor > Number(max.rows[0].max ?? 0)) return reply.code(409).send({ error: 'CURSOR_AHEAD', message: 'curseur au-delà du dernier événement' });
    const r = await pool.query<{ last_seq: string }>(
      `INSERT INTO hub_cursors (consumer, last_seq) VALUES ($1, $2)
       ON CONFLICT (consumer) DO UPDATE SET last_seq = GREATEST(hub_cursors.last_seq, EXCLUDED.last_seq), updated_at = now()
       RETURNING last_seq`,
      [caller, cursor],
    );
    return { cursor: Number(r.rows[0].last_seq) };
  });

  /** Supervision : retard de chaque logiciel consommateur. Clé d'exploitation requise. */
  app.get('/v1/status', async (req, reply) => {
    const key = bearer(req);
    if (!config.adminKey || !key || !timingSafeEqual(sha256(key), sha256(config.adminKey))) {
      return reply.code(401).send({ error: 'UNAUTHORIZED', message: "Clé d'exploitation requise" });
    }
    const cursors = await pool.query<{ consumer: string; last_seq: string; updated_at: Date }>('SELECT consumer, last_seq, updated_at FROM hub_cursors');
    const byApp = new Map(cursors.rows.map((c) => [c.consumer, c]));
    const consumers = [];
    for (const appId of APP_IDS) {
      const topics = topicsFor(appId);
      const c = byApp.get(appId);
      const pending = await pool.query<{ n: string; oldest: Date | null }>(
        'SELECT count(*) AS n, min(received_at) AS oldest FROM hub_events WHERE seq > $1 AND topic = ANY($2::text[])',
        [Number(c?.last_seq ?? 0), topics],
      );
      consumers.push({
        app: appId,
        cursor: Number(c?.last_seq ?? 0),
        lastAckAt: c?.updated_at?.toISOString() ?? null,
        pending: Number(pending.rows[0].n),
        oldestPendingAt: pending.rows[0].oldest?.toISOString() ?? null,
      });
    }
    const producers = await pool.query<{ source: string; n: string; last: Date }>(
      'SELECT source, count(*) AS n, max(received_at) AS last FROM hub_events GROUP BY source',
    );
    return {
      consumers,
      producers: producers.rows.map((p) => ({ app: p.source, events: Number(p.n), lastReceivedAt: p.last.toISOString() })),
    };
  });

  return app;
}
