-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('AGRI_ADMIN', 'CHEF_CULTURE', 'AGRONOME', 'QUALITE', 'COMMERCIAL', 'DIRECTION');

-- CreateEnum
CREATE TYPE "WorkerSource" AS ENUM ('EASYRH', 'MANUEL');

-- CreateEnum
CREATE TYPE "CycleStatus" AS ENUM ('ACTIVE', 'CLOSED');

-- CreateEnum
CREATE TYPE "SheetStatus" AS ENUM ('DRAFT', 'VALIDATED');

-- CreateEnum
CREATE TYPE "LotStatus" AS ENUM ('PROVISIONAL', 'RELEASED', 'BLOCKED', 'RECALLED');

-- CreateEnum
CREATE TYPE "Market" AS ENUM ('LOCAL', 'EXPORT');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'ISSUED');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'PUBLISHED', 'FAILED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT true,
    "failedLogins" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3),
    "lastLoginAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "refreshHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rotatedAt" TIMESTAMPTZ(3),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "used_refresh_tokens" (
    "hash" TEXT NOT NULL,
    "sessionId" UUID NOT NULL,
    "usedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "used_refresh_tokens_pkey" PRIMARY KEY ("hash")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "data" JSONB,
    "ip" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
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

-- CreateTable
CREATE TABLE "workers" (
    "id" UUID NOT NULL,
    "matricule" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "contractType" TEXT NOT NULL,
    "siteCodes" TEXT[],
    "teamCode" TEXT,
    "hiredOn" DATE NOT NULL,
    "leftOn" DATE,
    "badgeToken" TEXT,
    "qualifications" JSONB NOT NULL DEFAULT '[]',
    "source" "WorkerSource" NOT NULL,
    "rhSyncedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "workers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "greenhouses" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "siteCode" TEXT NOT NULL DEFAULT 'FERME',
    "areaM2" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "greenhouses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cycles" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "greenhouseId" UUID NOT NULL,
    "variety" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "campaign" TEXT NOT NULL,
    "plantedOn" DATE NOT NULL,
    "plannedEndOn" DATE,
    "closedOn" DATE,
    "status" "CycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "targetKg" DECIMAL(14,3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treatments" (
    "id" UUID NOT NULL,
    "greenhouseId" UUID NOT NULL,
    "cycleId" UUID,
    "appliedOn" DATE NOT NULL,
    "product" TEXT NOT NULL,
    "activeSubstance" TEXT,
    "dose" TEXT NOT NULL,
    "target" TEXT,
    "darDays" INTEGER NOT NULL,
    "reentryHours" INTEGER NOT NULL DEFAULT 0,
    "harvestAllowedFrom" DATE NOT NULL,
    "applicatorId" UUID,
    "notes" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,

    CONSTRAINT "treatments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_sheets" (
    "id" UUID NOT NULL,
    "workDate" DATE NOT NULL,
    "label" TEXT NOT NULL,
    "teamCode" TEXT,
    "status" "SheetStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" UUID NOT NULL,
    "validatedById" UUID,
    "validatedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "work_sheets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_segments" (
    "id" UUID NOT NULL,
    "sheetId" UUID NOT NULL,
    "workerId" UUID NOT NULL,
    "greenhouseId" UUID,
    "cycleId" UUID,
    "activity" TEXT NOT NULL,
    "hours" DECIMAL(5,2) NOT NULL,
    "netKgAttributed" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "note" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "work_segments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "harvest_lots" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "cycleId" UUID NOT NULL,
    "greenhouseId" UUID NOT NULL,
    "harvestedOn" DATE NOT NULL,
    "crates" INTEGER NOT NULL,
    "grossKg" DECIMAL(12,3) NOT NULL,
    "tareKg" DECIMAL(12,3) NOT NULL,
    "netKg" DECIMAL(12,3) NOT NULL,
    "scaleRef" TEXT,
    "warehouseCode" TEXT NOT NULL DEFAULT 'STATION',
    "status" "LotStatus" NOT NULL DEFAULT 'PROVISIONAL',
    "statusReason" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "harvest_lots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lot_events" (
    "id" UUID NOT NULL,
    "lotId" UUID NOT NULL,
    "status" "LotStatus" NOT NULL,
    "reason" TEXT NOT NULL,
    "userId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lot_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "market" "Market" NOT NULL,
    "currency" TEXT NOT NULL,
    "paymentTermsDays" INTEGER NOT NULL DEFAULT 30,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "number" TEXT,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "customerId" UUID NOT NULL,
    "market" "Market" NOT NULL,
    "issuedOn" DATE NOT NULL,
    "dueOn" DATE NOT NULL,
    "currency" TEXT NOT NULL,
    "exchangeRate" DECIMAL(12,6) NOT NULL,
    "rateDate" DATE NOT NULL,
    "vatRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "deliveryNotes" TEXT[],
    "totalExclTax" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "vatAmount" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "totalInclTax" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "comptaStatus" TEXT,
    "comptaNumber" TEXT,
    "comptaReason" TEXT,
    "paidAmount" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "fullyPaid" BOOLEAN NOT NULL DEFAULT false,
    "createdById" UUID NOT NULL,
    "issuedById" UUID,
    "issuedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_lines" (
    "id" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantityKg" DECIMAL(12,3) NOT NULL,
    "unitPrice" DECIMAL(12,3) NOT NULL,
    "amount" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "counters" (
    "key" TEXT NOT NULL,
    "value" INTEGER NOT NULL,

    CONSTRAINT "counters_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "labor_costs" (
    "id" UUID NOT NULL,
    "month" TEXT NOT NULL,
    "costCenter" TEXT NOT NULL,
    "cycleId" UUID,
    "employerCost" DECIMAL(14,3) NOT NULL,
    "hours" DECIMAL(10,2) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "labor_costs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_periods" (
    "month" TEXT NOT NULL,
    "headcount" INTEGER NOT NULL,
    "gross" DECIMAL(14,3) NOT NULL,
    "employerCost" DECIMAL(14,3) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_periods_pkey" PRIMARY KEY ("month")
);

-- CreateTable
CREATE TABLE "cycle_inputs" (
    "movementId" UUID NOT NULL,
    "cycleId" UUID NOT NULL,
    "sku" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "totalCost" DECIMAL(14,3) NOT NULL,
    "postedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cycle_inputs_pkey" PRIMARY KEY ("movementId")
);

-- CreateTable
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

-- CreateTable
CREATE TABLE "published_work_days" (
    "workerId" UUID NOT NULL,
    "workDate" DATE NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "segments" INTEGER NOT NULL,
    "publishedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "published_work_days_pkey" PRIMARY KEY ("workerId","workDate")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_refreshHash_key" ON "sessions"("refreshHash");

-- CreateIndex
CREATE INDEX "sessions_userId_idx" ON "sessions"("userId");

-- CreateIndex
CREATE INDEX "used_refresh_tokens_sessionId_idx" ON "used_refresh_tokens"("sessionId");

-- CreateIndex
CREATE INDEX "audit_logs_entityType_entityId_idx" ON "audit_logs"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "audit_logs_createdAt_idx" ON "audit_logs"("createdAt");

-- CreateIndex
CREATE INDEX "outbox_events_status_nextAttemptAt_createdAt_idx" ON "outbox_events"("status", "nextAttemptAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "workers_matricule_key" ON "workers"("matricule");

-- CreateIndex
CREATE UNIQUE INDEX "workers_badgeToken_key" ON "workers"("badgeToken");

-- CreateIndex
CREATE INDEX "workers_status_idx" ON "workers"("status");

-- CreateIndex
CREATE INDEX "workers_teamCode_idx" ON "workers"("teamCode");

-- CreateIndex
CREATE UNIQUE INDEX "greenhouses_code_key" ON "greenhouses"("code");

-- CreateIndex
CREATE UNIQUE INDEX "cycles_code_key" ON "cycles"("code");

-- CreateIndex
CREATE INDEX "cycles_greenhouseId_status_idx" ON "cycles"("greenhouseId", "status");

-- CreateIndex
CREATE INDEX "treatments_greenhouseId_harvestAllowedFrom_idx" ON "treatments"("greenhouseId", "harvestAllowedFrom");

-- CreateIndex
CREATE INDEX "work_sheets_workDate_idx" ON "work_sheets"("workDate");

-- CreateIndex
CREATE INDEX "work_segments_sheetId_idx" ON "work_segments"("sheetId");

-- CreateIndex
CREATE INDEX "work_segments_workerId_idx" ON "work_segments"("workerId");

-- CreateIndex
CREATE INDEX "work_segments_greenhouseId_idx" ON "work_segments"("greenhouseId");

-- CreateIndex
CREATE UNIQUE INDEX "harvest_lots_code_key" ON "harvest_lots"("code");

-- CreateIndex
CREATE INDEX "harvest_lots_harvestedOn_idx" ON "harvest_lots"("harvestedOn");

-- CreateIndex
CREATE INDEX "harvest_lots_greenhouseId_harvestedOn_idx" ON "harvest_lots"("greenhouseId", "harvestedOn");

-- CreateIndex
CREATE INDEX "harvest_lots_status_idx" ON "harvest_lots"("status");

-- CreateIndex
CREATE INDEX "lot_events_lotId_idx" ON "lot_events"("lotId");

-- CreateIndex
CREATE UNIQUE INDEX "customers_code_key" ON "customers"("code");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");

-- CreateIndex
CREATE INDEX "invoices_status_issuedOn_idx" ON "invoices"("status", "issuedOn");

-- CreateIndex
CREATE INDEX "invoice_lines_invoiceId_idx" ON "invoice_lines"("invoiceId");

-- CreateIndex
CREATE INDEX "labor_costs_month_idx" ON "labor_costs"("month");

-- CreateIndex
CREATE INDEX "labor_costs_cycleId_idx" ON "labor_costs"("cycleId");

-- CreateIndex
CREATE INDEX "cycle_inputs_cycleId_idx" ON "cycle_inputs"("cycleId");

-- CreateIndex
CREATE INDEX "inbox_events_status_idx" ON "inbox_events"("status");

-- CreateIndex
CREATE INDEX "inbox_events_seq_idx" ON "inbox_events"("seq");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cycles" ADD CONSTRAINT "cycles_greenhouseId_fkey" FOREIGN KEY ("greenhouseId") REFERENCES "greenhouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatments" ADD CONSTRAINT "treatments_greenhouseId_fkey" FOREIGN KEY ("greenhouseId") REFERENCES "greenhouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatments" ADD CONSTRAINT "treatments_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "cycles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatments" ADD CONSTRAINT "treatments_applicatorId_fkey" FOREIGN KEY ("applicatorId") REFERENCES "workers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_segments" ADD CONSTRAINT "work_segments_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "work_sheets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_segments" ADD CONSTRAINT "work_segments_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_segments" ADD CONSTRAINT "work_segments_greenhouseId_fkey" FOREIGN KEY ("greenhouseId") REFERENCES "greenhouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_segments" ADD CONSTRAINT "work_segments_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "cycles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "harvest_lots" ADD CONSTRAINT "harvest_lots_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "harvest_lots" ADD CONSTRAINT "harvest_lots_greenhouseId_fkey" FOREIGN KEY ("greenhouseId") REFERENCES "greenhouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lot_events" ADD CONSTRAINT "lot_events_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "harvest_lots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cycle_inputs" ADD CONSTRAINT "cycle_inputs_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Règles garanties par la base (en plus des contrôles de l'API).
-- Un seul cycle actif par serre.
CREATE UNIQUE INDEX "cycles_one_active_per_greenhouse" ON "cycles"("greenhouseId") WHERE "status" = 'ACTIVE';
-- Pesée : net = brut − tare, strictement positif.
ALTER TABLE "harvest_lots" ADD CONSTRAINT "harvest_lots_net_check" CHECK ("netKg" > 0 AND "netKg" = "grossKg" - "tareKg");
-- Segment : entre 0 et 12 heures.
ALTER TABLE "work_segments" ADD CONSTRAINT "work_segments_hours_check" CHECK ("hours" > 0 AND "hours" <= 12);

-- Facture émise : contenu figé (seuls les retours d'EasyCompta et les encaissements changent).
CREATE FUNCTION invoice_issued_frozen() RETURNS trigger AS $$
BEGIN
  IF OLD."status" = 'ISSUED' AND (
       NEW."status" IS DISTINCT FROM OLD."status" OR NEW."number" IS DISTINCT FROM OLD."number"
    OR NEW."customerId" IS DISTINCT FROM OLD."customerId" OR NEW."totalInclTax" IS DISTINCT FROM OLD."totalInclTax"
    OR NEW."totalExclTax" IS DISTINCT FROM OLD."totalExclTax" OR NEW."issuedOn" IS DISTINCT FROM OLD."issuedOn"
    OR NEW."currency" IS DISTINCT FROM OLD."currency" OR NEW."exchangeRate" IS DISTINCT FROM OLD."exchangeRate") THEN
    RAISE EXCEPTION 'facture % émise : non modifiable', OLD."number" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER invoices_issued_frozen BEFORE UPDATE ON "invoices" FOR EACH ROW EXECUTE FUNCTION invoice_issued_frozen();

CREATE FUNCTION invoice_lines_frozen() RETURNS trigger AS $$
DECLARE st "InvoiceStatus";
BEGIN
  SELECT "status" INTO st FROM "invoices" WHERE "id" = COALESCE(NEW."invoiceId", OLD."invoiceId");
  IF st = 'ISSUED' THEN
    RAISE EXCEPTION 'facture émise : lignes non modifiables' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$ LANGUAGE plpgsql;
CREATE TRIGGER invoice_lines_frozen BEFORE INSERT OR UPDATE OR DELETE ON "invoice_lines" FOR EACH ROW EXECUTE FUNCTION invoice_lines_frozen();
