-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('BI_ADMIN', 'DIRECTION', 'LECTEUR');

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
CREATE TABLE "fact_lots" (
    "lotCode" TEXT NOT NULL,
    "cycleId" UUID NOT NULL,
    "greenhouse" TEXT NOT NULL,
    "variety" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "netKg" DECIMAL(14,3) NOT NULL,
    "crates" INTEGER NOT NULL,
    "harvestedOn" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fact_lots_pkey" PRIMARY KEY ("lotCode")
);

-- CreateTable
CREATE TABLE "fact_invoices" (
    "invoiceNumber" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "customerCode" TEXT NOT NULL,
    "customerName" TEXT NOT NULL,
    "market" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "exchangeRate" DECIMAL(12,6) NOT NULL,
    "issuedOn" DATE NOT NULL,
    "dueOn" DATE NOT NULL,
    "kg" DECIMAL(14,3) NOT NULL,
    "revenueTnd" DECIMAL(15,3) NOT NULL,
    "totalTnd" DECIMAL(15,3) NOT NULL,
    "totalCurrency" DECIMAL(15,3) NOT NULL,
    "paidCurrency" DECIMAL(15,3) NOT NULL DEFAULT 0,
    "paidTnd" DECIMAL(15,3) NOT NULL DEFAULT 0,
    "fullyPaid" BOOLEAN NOT NULL DEFAULT false,
    "lastPaidOn" DATE,
    "comptaStatus" TEXT,
    "comptaNumber" TEXT,
    "comptaReason" TEXT,

    CONSTRAINT "fact_invoices_pkey" PRIMARY KEY ("invoiceNumber")
);

-- CreateTable
CREATE TABLE "fact_invoice_lines" (
    "id" UUID NOT NULL,
    "invoiceNumber" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "kg" DECIMAL(14,3) NOT NULL,
    "revenueTnd" DECIMAL(15,3) NOT NULL,

    CONSTRAINT "fact_invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_payments" (
    "eventId" UUID NOT NULL,
    "invoiceNumber" TEXT NOT NULL,
    "paidOn" DATE NOT NULL,
    "amount" DECIMAL(15,3) NOT NULL,
    "amountTnd" DECIMAL(15,3) NOT NULL,
    "currency" TEXT NOT NULL,

    CONSTRAINT "fact_payments_pkey" PRIMARY KEY ("eventId")
);

-- CreateTable
CREATE TABLE "fact_payrolls" (
    "month" TEXT NOT NULL,
    "headcount" INTEGER NOT NULL,
    "gross" DECIMAL(15,3) NOT NULL,
    "net" DECIMAL(15,3) NOT NULL,
    "employerCost" DECIMAL(15,3) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fact_payrolls_pkey" PRIMARY KEY ("month")
);

-- CreateTable
CREATE TABLE "fact_labor_costs" (
    "id" UUID NOT NULL,
    "month" TEXT NOT NULL,
    "costCenter" TEXT NOT NULL,
    "cycleId" UUID,
    "employerCost" DECIMAL(15,3) NOT NULL,
    "hours" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "fact_labor_costs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fact_stock_movements" (
    "movementId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "type" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "warehouseCode" TEXT NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "totalCost" DECIMAL(15,3) NOT NULL,
    "currency" TEXT NOT NULL,
    "referenceType" TEXT,
    "referenceId" TEXT,

    CONSTRAINT "fact_stock_movements_pkey" PRIMARY KEY ("movementId")
);

-- CreateTable
CREATE TABLE "fact_document_statuses" (
    "externalKey" TEXT NOT NULL,
    "sourceApp" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "journal" TEXT,
    "comptaNumber" TEXT,
    "reason" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fact_document_statuses_pkey" PRIMARY KEY ("externalKey")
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
CREATE INDEX "inbox_events_status_idx" ON "inbox_events"("status");

-- CreateIndex
CREATE INDEX "inbox_events_seq_idx" ON "inbox_events"("seq");

-- CreateIndex
CREATE INDEX "fact_lots_harvestedOn_idx" ON "fact_lots"("harvestedOn");

-- CreateIndex
CREATE INDEX "fact_lots_cycleId_idx" ON "fact_lots"("cycleId");

-- CreateIndex
CREATE INDEX "fact_invoices_issuedOn_idx" ON "fact_invoices"("issuedOn");

-- CreateIndex
CREATE INDEX "fact_invoice_lines_invoiceNumber_idx" ON "fact_invoice_lines"("invoiceNumber");

-- CreateIndex
CREATE INDEX "fact_payments_paidOn_idx" ON "fact_payments"("paidOn");

-- CreateIndex
CREATE INDEX "fact_labor_costs_month_idx" ON "fact_labor_costs"("month");

-- CreateIndex
CREATE INDEX "fact_stock_movements_day_idx" ON "fact_stock_movements"("day");

-- CreateIndex
CREATE INDEX "fact_document_statuses_status_idx" ON "fact_document_statuses"("status");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fact_invoice_lines" ADD CONSTRAINT "fact_invoice_lines_invoiceNumber_fkey" FOREIGN KEY ("invoiceNumber") REFERENCES "fact_invoices"("invoiceNumber") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fact_labor_costs" ADD CONSTRAINT "fact_labor_costs_month_fkey" FOREIGN KEY ("month") REFERENCES "fact_payrolls"("month") ON DELETE CASCADE ON UPDATE CASCADE;

