import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { validatePayload } from '@easy/contracts';
import { Tx } from '../../prisma/prisma.service';

const logger = new Logger('Outbox');

export interface SuiteEventInput {
  organizationId: string;
  topic: string;
  version: number;
  /** Stable business key, e.g. `movement:<uuid>`. */
  subject: string;
  payload: Record<string, unknown>;
  actorId?: string | null;
  occurredAt: Date;
}

/**
 * Records an Easy Suite event in the caller's transaction (transactional outbox):
 * the business change and its event commit or roll back together, so another
 * application never hears about stock that does not exist, and never misses stock that does.
 *
 * The payload is checked against the shared contract here, at the source. A violation
 * never blocks the stock operation: the event is stored as FAILED with the reason, so it
 * shows up in the suite status instead of being silently lost.
 */
export async function enqueueSuiteEvent(tx: Tx, e: SuiteEventInput): Promise<void> {
  const check = validatePayload({ topic: e.topic, version: e.version, payload: e.payload });
  if (!check.ok) logger.error(`${e.topic} ${e.subject}: ${check.error}`);
  await tx.outboxEvent.create({
    data: {
      organizationId: e.organizationId,
      topic: e.topic,
      version: e.version,
      subject: e.subject,
      payload: e.payload as Prisma.InputJsonValue,
      actorId: e.actorId ?? null,
      occurredAt: e.occurredAt,
      ...(check.ok ? {} : { status: 'FAILED' as const, lastError: `contrat non respecté : ${check.error}` }),
    },
  });
}
