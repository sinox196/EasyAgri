import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { HubClient, HubError, type EventEnvelope } from '@easy/contracts';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';

interface OutboxRow {
  id: string;
  organizationId: string;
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

const BATCH = 200;
const RETENTION_DAYS = 30;

/** 5 s, 10 s, 20 s… capped at 10 min. */
export function retryDelayMs(attempts: number): number {
  return Math.min(5000 * 2 ** Math.max(attempts - 1, 0), 10 * 60_000);
}

/**
 * Relays the outbox to EasyHub. One relay per EasyStock instance; rows are claimed with
 * FOR UPDATE SKIP LOCKED so a second instance would never send the same batch twice.
 *
 * - accepted / duplicate → PUBLISHED (a duplicate means an earlier answer was lost);
 * - rejected / conflict   → FAILED with the hub's reason, never retried automatically;
 * - hub unreachable       → stays PENDING and is retried with back-off, in order.
 */
@Injectable()
export class HubRelayService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('HubRelay');
  private timer?: NodeJS.Timeout;
  private running = false;
  private lastPurge = 0;
  private readonly companyIds = new Map<string, string>();
  private client?: HubClient;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    const { HUB_URL, HUB_API_KEY, HUB_RELAY_INTERVAL_MS, NODE_ENV } = env();
    if (!HUB_URL || !HUB_API_KEY) {
      this.logger.warn('HUB_URL / HUB_API_KEY absents : les événements restent dans la table outbox_events');
      return;
    }
    this.configure(new HubClient({ baseUrl: HUB_URL, apiKey: HUB_API_KEY }));
    if (NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), HUB_RELAY_INTERVAL_MS);
    this.logger.log(`Relais vers EasyHub actif (${HUB_URL})`);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Test seam and late configuration. */
  configure(client: HubClient | undefined) {
    this.client = client;
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      // Drain everything that is due, batch after batch.
      for (;;) {
        const r = await this.flush();
        if (r.sent + r.failed < BATCH || r.retry > 0) break;
      }
      if (Date.now() - this.lastPurge > 3_600_000) {
        this.lastPurge = Date.now();
        await this.purgePublished();
      }
    } catch (err) {
      this.logger.error(`relais : ${String(err)}`);
    } finally {
      this.running = false;
    }
  }

  private async companyId(organizationId: string): Promise<string> {
    let slug = this.companyIds.get(organizationId);
    if (!slug) {
      const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { slug: true } });
      slug = org.slug;
      this.companyIds.set(organizationId, slug);
    }
    return slug;
  }

  /** Sends one batch of due events. Returns what happened to them. */
  async flush(): Promise<FlushReport> {
    const client = this.client;
    if (!client) return { sent: 0, failed: 0, retry: 0 };

    return this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<OutboxRow[]>`
          SELECT id, "organizationId", topic, version, subject, payload, "actorId", "occurredAt", attempts
          FROM outbox_events
          WHERE status = 'PENDING' AND "nextAttemptAt" <= now()
          ORDER BY "createdAt", id
          LIMIT ${BATCH}
          FOR UPDATE SKIP LOCKED`;
        if (!rows.length) return { sent: 0, failed: 0, retry: 0 };

        const envelopes: EventEnvelope[] = [];
        for (const r of rows) {
          envelopes.push({
            eventId: r.id,
            topic: r.topic,
            version: r.version,
            source: 'easystock',
            companyId: await this.companyId(r.organizationId),
            subject: r.subject,
            actor: r.actorId,
            occurredAt: r.occurredAt.toISOString(),
            payload: r.payload,
          });
        }

        let results;
        try {
          ({ results } = await client.publish(envelopes));
        } catch (err) {
          const reason = err instanceof HubError ? `${err.message} ${JSON.stringify(err.body ?? '')}` : String(err);
          for (const r of rows) {
            await tx.outboxEvent.update({
              where: { id: r.id },
              data: { attempts: { increment: 1 }, lastError: reason.slice(0, 500), nextAttemptAt: new Date(Date.now() + retryDelayMs(r.attempts + 1)) },
            });
          }
          this.logger.warn(`EasyHub injoignable, ${rows.length} événement(s) en attente : ${reason}`);
          return { sent: 0, failed: 0, retry: rows.length };
        }

        const byId = new Map(results.map((x) => [x.eventId, x]));
        let sent = 0;
        let failed = 0;
        let retry = 0;
        for (const r of rows) {
          const res = byId.get(r.id);
          if (res && (res.status === 'accepted' || res.status === 'duplicate')) {
            sent++;
            await tx.outboxEvent.update({
              where: { id: r.id },
              data: { status: 'PUBLISHED', publishedAt: new Date(), hubSeq: res.seq ?? null, attempts: { increment: 1 }, lastError: null },
            });
          } else if (res) {
            failed++;
            await tx.outboxEvent.update({
              where: { id: r.id },
              data: { status: 'FAILED', attempts: { increment: 1 }, lastError: `${res.status} : ${res.error ?? ''}`.slice(0, 500) },
            });
            this.logger.error(`événement ${r.id} (${r.topic}) refusé par le hub : ${res.status} ${res.error ?? ''}`);
          } else {
            retry++;
            await tx.outboxEvent.update({
              where: { id: r.id },
              data: { attempts: { increment: 1 }, lastError: 'absent de la réponse du hub', nextAttemptAt: new Date(Date.now() + retryDelayMs(r.attempts + 1)) },
            });
          }
        }
        return { sent, failed, retry };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 60_000, maxWait: 10_000 },
    );
  }

  /** Published events are kept 30 days locally (the hub keeps the full history). */
  async purgePublished() {
    const before = new Date(Date.now() - RETENTION_DAYS * 86_400_000);
    await this.prisma.outboxEvent.deleteMany({ where: { status: 'PUBLISHED', publishedAt: { lt: before } } });
  }

  /** Summary for the suite status page. */
  async status(organizationId: string) {
    const grouped = await this.prisma.outboxEvent.groupBy({ by: ['status'], where: { organizationId }, _count: { _all: true } });
    const count = (s: string) => grouped.find((g) => g.status === s)?._count._all ?? 0;
    const oldestPending = await this.prisma.outboxEvent.findFirst({
      where: { organizationId, status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true, attempts: true, lastError: true },
    });
    const failures = await this.prisma.outboxEvent.findMany({
      where: { organizationId, status: 'FAILED' },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, topic: true, subject: true, lastError: true, createdAt: true },
    });
    return {
      hubConfigured: !!this.client,
      pending: count('PENDING'),
      published: count('PUBLISHED'),
      failed: count('FAILED'),
      oldestPendingAt: oldestPending?.createdAt ?? null,
      lastError: oldestPending?.lastError ?? null,
      failures,
    };
  }
}
