-- Easy Suite : réception des événements EasyHub et lots de récolte reçus d'EasyAgri.

CREATE TABLE "inbox_events" (
    "eventId" UUID NOT NULL,
    "seq" BIGINT NOT NULL,
    "topic" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMPTZ(3),

    CONSTRAINT "inbox_events_pkey" PRIMARY KEY ("eventId")
);
CREATE INDEX "inbox_events_status_idx" ON "inbox_events"("status");
CREATE INDEX "inbox_events_seq_idx" ON "inbox_events"("seq");

CREATE TABLE "agri_lot_links" (
    "organizationId" UUID NOT NULL,
    "lotCode" TEXT NOT NULL,
    "productId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "blocked" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "harvestedOn" DATE NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "agri_lot_links_pkey" PRIMARY KEY ("organizationId","lotCode")
);
