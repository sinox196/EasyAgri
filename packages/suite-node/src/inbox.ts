import { HubError, validatePayload, type DeliveredEvent, type HubClient } from '@easy/contracts';
import type { RawDb, RawTx } from './outbox';

/**
 * Réception des événements EasyHub, identique pour tous les logiciels.
 *
 * Table attendue (modèle Prisma `InboxEvent`, voir docs/INTEGRATION.md) :
 *   inbox_events("eventId" uuid PK, seq bigint, topic, version, source, subject, payload jsonb,
 *                status APPLIED|IGNORED|REJECTED|FAILED, error, "receivedAt", "appliedAt")
 *
 * - Chaque événement est appliqué dans une transaction qui écrit aussi sa ligne inbox_events :
 *   un événement relu (hub redémarré, réponse perdue) n'est jamais appliqué deux fois.
 * - Payload hors contrat → REJECTED ; sujet sans traitement → IGNORED ; erreur du traitement → FAILED
 *   (payload gardé, rejouable depuis l'écran de liaison). Aucun cas ne bloque la file.
 * - Le curseur du hub n'avance qu'après écriture locale (ack en fin de lot).
 */
export type InboxHandler = (tx: RawTx, event: DeliveredEvent) => Promise<void>;

export interface InboxLogger {
  warn(msg: string): void;
  error(msg: string): void;
}

export interface InboxConsumerOptions {
  db: RawDb;
  handlers: Partial<Record<string, InboxHandler>>;
  client?: HubClient;
  logger?: InboxLogger;
  batchSize?: number;
}

export interface PollReport {
  applied: number;
  ignored: number;
  rejected: number;
  failed: number;
  duplicates: number;
  cursor: number;
}

type Status = 'APPLIED' | 'IGNORED' | 'REJECTED' | 'FAILED';

export class InboxConsumer {
  private client?: HubClient;
  private lastPollAt: Date | null = null;
  private lastPollError: string | null = null;

  constructor(private readonly opts: InboxConsumerOptions) {
    this.client = opts.client;
  }

  get configured(): boolean {
    return !!this.client;
  }

  configure(client: HubClient | undefined) {
    this.client = client;
  }

  /** Lit un lot d'événements après le curseur du logiciel, les applique, puis avance le curseur. */
  async poll(): Promise<PollReport> {
    const report: PollReport = { applied: 0, ignored: 0, rejected: 0, failed: 0, duplicates: 0, cursor: 0 };
    const client = this.client;
    if (!client) return report;
    let batch: { events: DeliveredEvent[]; cursor: number };
    try {
      batch = await client.pull({ limit: this.opts.batchSize ?? 100 });
    } catch (err) {
      this.lastPollError = err instanceof HubError ? `${err.message} ${JSON.stringify(err.body ?? '')}` : String(err);
      this.opts.logger?.warn(`EasyHub injoignable : ${this.lastPollError}`);
      throw err;
    }
    report.cursor = batch.cursor;
    for (const ev of batch.events) {
      const outcome = await this.applyOne(ev);
      report[outcome]++;
    }
    if (batch.events.length) await client.ack(batch.cursor);
    this.lastPollAt = new Date();
    this.lastPollError = null;
    return report;
  }

  /** Vide la file : lot après lot jusqu'à un lot incomplet. */
  async drain(): Promise<PollReport> {
    const total: PollReport = { applied: 0, ignored: 0, rejected: 0, failed: 0, duplicates: 0, cursor: 0 };
    const size = this.opts.batchSize ?? 100;
    for (;;) {
      const r = await this.poll();
      for (const k of ['applied', 'ignored', 'rejected', 'failed', 'duplicates'] as const) total[k] += r[k];
      total.cursor = r.cursor;
      const n = r.applied + r.ignored + r.rejected + r.failed + r.duplicates;
      if (n < size) return total;
    }
  }

  private async applyOne(ev: DeliveredEvent): Promise<'applied' | 'ignored' | 'rejected' | 'failed' | 'duplicates'> {
    const { db, handlers, logger } = this.opts;
    const check = validatePayload(ev);
    const handler = handlers[ev.topic];
    const first: Status = !check.ok ? 'REJECTED' : handler ? 'APPLIED' : 'IGNORED';
    try {
      return await db.$transaction(async (tx: RawTx) => {
        const inserted = await this.record(tx, ev, first, check.ok ? null : check.error);
        if (!inserted) return 'duplicates' as const;
        if (first !== 'APPLIED') return first === 'REJECTED' ? ('rejected' as const) : ('ignored' as const);
        await handler!(tx, ev);
        return 'applied' as const;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger?.error(`événement ${ev.eventId} (${ev.topic}) non appliqué : ${msg}`);
      await db.$transaction((tx: RawTx) => this.record(tx, ev, 'FAILED', msg));
      return 'failed';
    }
  }

  private async record(tx: RawTx, ev: DeliveredEvent, status: Status, error: string | null): Promise<boolean> {
    const n = await tx.$executeRawUnsafe(
      `INSERT INTO inbox_events ("eventId", seq, topic, version, source, subject, payload, status, error, "appliedAt")
       VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8::text, $9, CASE WHEN $8::text = 'APPLIED' THEN now() END)
       ON CONFLICT ("eventId") DO NOTHING`,
      ev.eventId,
      ev.seq,
      ev.topic,
      ev.version,
      ev.source,
      ev.subject,
      JSON.stringify(ev),
      status,
      error?.slice(0, 500) ?? null,
    );
    return n > 0;
  }

  /** Rejoue les événements en échec (après correction d'une donnée locale, par exemple). */
  async retryFailed(): Promise<{ applied: number; failed: number }> {
    const { db, handlers } = this.opts;
    const rows = await db.$queryRawUnsafe<{ eventId: string; payload: DeliveredEvent }[]>(
      `SELECT "eventId", payload FROM inbox_events WHERE status = 'FAILED' ORDER BY seq LIMIT 500`,
    );
    const r = { applied: 0, failed: 0 };
    for (const row of rows) {
      const handler = handlers[row.payload.topic];
      try {
        await db.$transaction(async (tx: RawTx) => {
          if (handler) await handler(tx, row.payload);
          await tx.$executeRawUnsafe(
            `UPDATE inbox_events SET status = $2, error = NULL, "appliedAt" = now() WHERE "eventId" = $1::uuid`,
            row.eventId,
            handler ? 'APPLIED' : 'IGNORED',
          );
        });
        r.applied++;
      } catch (err) {
        r.failed++;
        await db.$executeRawUnsafe(
          `UPDATE inbox_events SET error = $2 WHERE "eventId" = $1::uuid`,
          row.eventId,
          (err instanceof Error ? err.message : String(err)).slice(0, 500),
        );
      }
    }
    return r;
  }

  async status() {
    const db = this.opts.db;
    const counts = await db.$queryRawUnsafe<{ status: string; n: number }[]>(
      `SELECT status, count(*)::int AS n FROM inbox_events GROUP BY status`,
    );
    const last = await db.$queryRawUnsafe<{ seq: string | null; at: Date | null }[]>(
      `SELECT max(seq)::text AS seq, max("receivedAt") AS at FROM inbox_events`,
    );
    const problems = await db.$queryRawUnsafe<{ eventId: string; topic: string; subject: string; status: string; error: string | null; receivedAt: Date }[]>(
      `SELECT "eventId", topic, subject, status, error, "receivedAt" FROM inbox_events
       WHERE status IN ('FAILED', 'REJECTED') ORDER BY seq DESC LIMIT 20`,
    );
    const n = (s: string) => counts.find((c) => c.status === s)?.n ?? 0;
    return {
      hubConfigured: this.configured,
      applied: n('APPLIED'),
      ignored: n('IGNORED'),
      rejected: n('REJECTED'),
      failed: n('FAILED'),
      lastSeq: last[0]?.seq ? Number(last[0].seq) : 0,
      lastReceivedAt: last[0]?.at ?? null,
      lastPollAt: this.lastPollAt,
      lastPollError: this.lastPollError,
      problems,
    };
  }
}
