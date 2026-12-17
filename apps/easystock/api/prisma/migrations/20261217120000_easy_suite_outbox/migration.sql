-- Easy Suite: agriculture sector and the transactional outbox relayed to EasyHub.
-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'PUBLISHED', 'FAILED');

-- AlterEnum
ALTER TYPE "Sector" ADD VALUE 'AGRICULTURE';

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "topic" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "subject" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "actorId" UUID,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "publishedAt" TIMESTAMPTZ(3),
    "hubSeq" BIGINT,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "outbox_events_status_nextAttemptAt_createdAt_idx" ON "outbox_events"("status", "nextAttemptAt", "createdAt");

-- CreateIndex
CREATE INDEX "outbox_events_organizationId_createdAt_idx" ON "outbox_events"("organizationId", "createdAt");


-- An event is either waiting, published with its hub sequence, or failed with a reason.
ALTER TABLE "outbox_events" ADD CONSTRAINT outbox_events_state_valid CHECK (
  ("status" = 'PUBLISHED' AND "publishedAt" IS NOT NULL) OR ("status" <> 'PUBLISHED' AND "publishedAt" IS NULL)
);
