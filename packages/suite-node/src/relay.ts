import { HubClient, HubError, type AppId, type EventEnvelope, type PublishResult } from '@easy/contracts';
import type { RawDb, RawTx } from './outbox';

export interface OutboxRow {
  id: string;
  organizationId?: string | null;
  topic: string;
  version: number;
  subject: string;
  payload: Record<string, unknown>;
  actorId: string | null;
  occurredAt: Date;
  attempts: number;
}

export interface FlushReport {
  sent: number;
  failed: number;
  retry: number;
}

export interface RelayLogger {
  warn(msg: string): void;
  error(msg: string): void;
}

export interface OutboxRelayOptions {
  db: RawDb;
  source: AppId;
  /** Société (slug) d'une ligne : fixe pour un logiciel mono-société, lu en base sinon. */
  companyIdFor: (row: OutboxRow) => Promise<string> | string;
  client?: HubClient;
  logger?: RelayLogger;
  batchSize?: number;
  retentionDays?: number;
}

/** 5 s, 10 s, 20 s… plafonné à 10 min. */
export function retryDelayMs(attempts: number): number {
  return Math.min(5000 * 2 ** Math.max(attempts - 1, 0), 10 * 60_000);
}

/**
 * Relais outbox → EasyHub, identique pour tous les logiciels.
 * - accepted / duplicate → PUBLISHED (un doublon signifie qu'une réponse précédente a été perdue) ;
 * - rejected / conflict   → FAILED avec le motif du hub, jamais renvoyé automatiquement ;
 * - hub injoignable       → reste PENDING, nouvel essai avec délai croissant, dans l'ordre.
 * Les lignes sont réservées par FOR UPDATE SKIP LOCKED : deux relais n'envoient jamais le même lot.
 */
export class OutboxRelay {
  private client?: HubClient;
  private readonly batch: number;

  constructor(private readonly opts: OutboxRelayOptions) {
    this.client = opts.client;
    this.batch = opts.batchSize ?? 200;
  }

  get configured(): boolean {
    return !!this.client;
  }

  get batchSize(): number {
    return this.batch;
  }

  configure(client: HubClient | undefined) {
    this.client = client;
  }

  async flush(): Promise<FlushReport> {
    const client = this.client;
    if (!client) return { sent: 0, failed: 0, retry: 0 };
    const { db, source, companyIdFor, logger } = this.opts;

    return db.$transaction(
      async (tx: RawTx) => {
        const rows = await tx.$queryRawUnsafe<OutboxRow[]>(
          `SELECT * FROM outbox_events WHERE status = 'PENDING' AND "nextAttemptAt" <= now()
           ORDER BY "createdAt", id LIMIT $1 FOR UPDATE SKIP LOCKED`,
          this.batch,
        );
        if (!rows.length) return { sent: 0, failed: 0, retry: 0 };

        const envelopes: EventEnvelope[] = [];
        for (const r of rows) {
          envelopes.push({
            eventId: r.id,
            topic: r.topic,
            version: r.version,
            source,
            companyId: await companyIdFor(r),
            subject: r.subject,
            actor: r.actorId,
            occurredAt: new Date(r.occurredAt).toISOString(),
            payload: r.payload,
          });
        }

        const later = (r: OutboxRow, reason: string) =>
          tx.$executeRawUnsafe(
            `UPDATE outbox_events SET attempts = attempts + 1, "lastError" = $2, "nextAttemptAt" = $3 WHERE id = $1::uuid`,
            r.id,
            reason.slice(0, 500),
            new Date(Date.now() + retryDelayMs(r.attempts + 1)),
          );

        let results: PublishResult[];
        try {
          ({ results } = await client.publish(envelopes));
        } catch (err) {
          const reason = err instanceof HubError ? `${err.message} ${JSON.stringify(err.body ?? '')}` : String(err);
          for (const r of rows) await later(r, reason);
          logger?.warn(`EasyHub injoignable, ${rows.length} événement(s) en attente : ${reason}`);
          return { sent: 0, failed: 0, retry: rows.length };
        }

        const byId = new Map(results.map((x) => [x.eventId, x]));
        const report: FlushReport = { sent: 0, failed: 0, retry: 0 };
        for (const r of rows) {
          const res = byId.get(r.id);
          if (res && (res.status === 'accepted' || res.status === 'duplicate')) {
            report.sent++;
            await tx.$executeRawUnsafe(
              `UPDATE outbox_events SET status = 'PUBLISHED', "publishedAt" = now(), "hubSeq" = $2, attempts = attempts + 1, "lastError" = NULL WHERE id = $1::uuid`,
              r.id,
              res.seq ?? null,
            );
          } else if (res) {
            report.failed++;
            await tx.$executeRawUnsafe(
              `UPDATE outbox_events SET status = 'FAILED', attempts = attempts + 1, "lastError" = $2 WHERE id = $1::uuid`,
              r.id,
              `${res.status} : ${res.error ?? ''}`.slice(0, 500),
            );
            logger?.error(`événement ${r.id} (${r.topic}) refusé par le hub : ${res.status} ${res.error ?? ''}`);
          } else {
            report.retry++;
            await later(r, 'absent de la réponse du hub');
          }
        }
        return report;
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  }

  /** Vide toute la file due, lot après lot (s'arrête au premier lot incomplet ou en erreur). */
  async drain(): Promise<FlushReport> {
    const total: FlushReport = { sent: 0, failed: 0, retry: 0 };
    for (;;) {
      const r = await this.flush();
      total.sent += r.sent;
      total.failed += r.failed;
      total.retry += r.retry;
      if (r.sent + r.failed < this.batch || r.retry > 0) return total;
    }
  }

  /** Les événements publiés sont gardés localement 30 jours (le hub garde tout l'historique). */
  async purgePublished(): Promise<number> {
    const days = this.opts.retentionDays ?? 30;
    return this.opts.db.$executeRawUnsafe(
      `DELETE FROM outbox_events WHERE status = 'PUBLISHED' AND "publishedAt" < now() - ($1 || ' days')::interval`,
      String(days),
    );
  }

  /** État de la liaison, filtré sur une société pour les logiciels multi-sociétés. */
  async status(organizationId?: string) {
    const db = this.opts.db;
    const where = organizationId ? `WHERE "organizationId" = $1::uuid` : '';
    const and = organizationId ? `AND "organizationId" = $1::uuid` : '';
    const args = organizationId ? [organizationId] : [];
    const counts = await db.$queryRawUnsafe<{ status: string; n: number }[]>(
      `SELECT status::text AS status, count(*)::int AS n FROM outbox_events ${where} GROUP BY status`,
      ...args,
    );
    const oldest = await db.$queryRawUnsafe<{ createdAt: Date; lastError: string | null }[]>(
      `SELECT "createdAt", "lastError" FROM outbox_events WHERE status = 'PENDING' ${and} ORDER BY "createdAt" LIMIT 1`,
      ...args,
    );
    const failures = await db.$queryRawUnsafe<{ id: string; topic: string; subject: string; lastError: string | null; createdAt: Date }[]>(
      `SELECT id, topic, subject, "lastError", "createdAt" FROM outbox_events WHERE status = 'FAILED' ${and} ORDER BY "createdAt" DESC LIMIT 20`,
      ...args,
    );
    const n = (s: string) => counts.find((c) => c.status === s)?.n ?? 0;
    return {
      hubConfigured: this.configured,
      pending: n('PENDING'),
      published: n('PUBLISHED'),
      failed: n('FAILED'),
      oldestPendingAt: oldest[0]?.createdAt ?? null,
      lastError: oldest[0]?.lastError ?? null,
      failures,
    };
  }
}
