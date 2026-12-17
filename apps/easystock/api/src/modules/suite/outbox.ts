import { Logger } from '@nestjs/common';
import { enqueueSuiteEvent as enqueue, type SuiteEventInput } from '@easy/suite-node';
import { Tx } from '../../prisma/prisma.service';

const logger = new Logger('Outbox');

/**
 * Records an Easy Suite event in the caller's transaction (transactional outbox).
 * Shared implementation: @easy/suite-node. EasyStock is multi-company, so every event
 * carries its organizationId (resolved to the company slug by the relay).
 */
export function enqueueSuiteEvent(tx: Tx, e: SuiteEventInput & { organizationId: string }): Promise<void> {
  return enqueue(tx, e, (msg) => logger.error(msg));
}
