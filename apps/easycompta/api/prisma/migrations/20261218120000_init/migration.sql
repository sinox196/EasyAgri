-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('COMPTA_ADMIN', 'COMPTABLE', 'TRESORERIE', 'DIRECTION');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'PUBLISHED', 'FAILED');

-- CreateEnum
CREATE TYPE "Market" AS ENUM ('LOCAL', 'EXPORT');

-- CreateEnum
CREATE TYPE "EntryOrigin" AS ENUM ('AUTO', 'MANUAL', 'REVERSAL');

-- CreateEnum
CREATE TYPE "AnomalyStatus" AS ENUM ('OPEN', 'RESOLVED', 'DISMISSED');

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
CREATE TABLE "accounts" (
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "imputation_rules" (
    "id" UUID NOT NULL,
    "operation" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "market" "Market",
    "accountCode" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 50,
    "validFrom" DATE,
    "validTo" DATE,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "imputation_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entries" (
    "id" UUID NOT NULL,
    "journal" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "entryDate" DATE NOT NULL,
    "label" TEXT NOT NULL,
    "reference" TEXT,
    "origin" "EntryOrigin" NOT NULL,
    "sourceApp" TEXT NOT NULL,
    "externalKey" TEXT,
    "reversalOfId" UUID,
    "totalDebit" DECIMAL(15,3) NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entry_lines" (
    "id" UUID NOT NULL,
    "entryId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "accountCode" TEXT NOT NULL,
    "label" TEXT,
    "debit" DECIMAL(15,3) NOT NULL DEFAULT 0,
    "credit" DECIMAL(15,3) NOT NULL DEFAULT 0,
    "thirdParty" TEXT,

    CONSTRAINT "entry_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "counters" (
    "key" TEXT NOT NULL,
    "value" INTEGER NOT NULL,

    CONSTRAINT "counters_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "locked_months" (
    "month" TEXT NOT NULL,
    "lockedById" UUID,
    "lockedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "locked_months_pkey" PRIMARY KEY ("month")
);

-- CreateTable
CREATE TABLE "anomalies" (
    "id" UUID NOT NULL,
    "sourceApp" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "externalKey" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "documentDate" DATE NOT NULL,
    "status" "AnomalyStatus" NOT NULL DEFAULT 'OPEN',
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "entryId" UUID,
    "resolvedById" UUID,
    "resolvedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "anomalies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "market" "Market",
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "receivables" (
    "invoiceNumber" TEXT NOT NULL,
    "customerCode" TEXT NOT NULL,
    "market" "Market" NOT NULL,
    "currency" TEXT NOT NULL,
    "exchangeRate" DECIMAL(12,6) NOT NULL,
    "issuedOn" DATE NOT NULL,
    "dueOn" DATE NOT NULL,
    "totalCurrency" DECIMAL(15,3) NOT NULL,
    "totalTnd" DECIMAL(15,3) NOT NULL,
    "paidCurrency" DECIMAL(15,3) NOT NULL DEFAULT 0,
    "settledTnd" DECIMAL(15,3) NOT NULL DEFAULT 0,
    "fullyPaid" BOOLEAN NOT NULL DEFAULT false,
    "entryId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "receivables_pkey" PRIMARY KEY ("invoiceNumber")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "invoiceNumber" TEXT NOT NULL,
    "paidOn" DATE NOT NULL,
    "amount" DECIMAL(15,3) NOT NULL,
    "exchangeRate" DECIMAL(12,6) NOT NULL,
    "amountTnd" DECIMAL(15,3) NOT NULL,
    "fxDifference" DECIMAL(15,3) NOT NULL DEFAULT 0,
    "treasury" TEXT NOT NULL,
    "reference" TEXT,
    "entryId" UUID NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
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
CREATE INDEX "imputation_rules_operation_idx" ON "imputation_rules"("operation");

-- CreateIndex
CREATE UNIQUE INDEX "entries_number_key" ON "entries"("number");

-- CreateIndex
CREATE UNIQUE INDEX "entries_reversalOfId_key" ON "entries"("reversalOfId");

-- CreateIndex
CREATE INDEX "entries_journal_entryDate_idx" ON "entries"("journal", "entryDate");

-- CreateIndex
CREATE INDEX "entries_entryDate_idx" ON "entries"("entryDate");

-- CreateIndex
CREATE INDEX "entries_externalKey_idx" ON "entries"("externalKey");

-- CreateIndex
CREATE INDEX "entry_lines_entryId_idx" ON "entry_lines"("entryId");

-- CreateIndex
CREATE INDEX "entry_lines_accountCode_idx" ON "entry_lines"("accountCode");

-- CreateIndex
CREATE INDEX "entry_lines_thirdParty_idx" ON "entry_lines"("thirdParty");

-- CreateIndex
CREATE INDEX "anomalies_status_idx" ON "anomalies"("status");

-- CreateIndex
CREATE INDEX "anomalies_externalKey_idx" ON "anomalies"("externalKey");

-- CreateIndex
CREATE INDEX "receivables_customerCode_idx" ON "receivables"("customerCode");

-- CreateIndex
CREATE INDEX "payments_invoiceNumber_idx" ON "payments"("invoiceNumber");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imputation_rules" ADD CONSTRAINT "imputation_rules_accountCode_fkey" FOREIGN KEY ("accountCode") REFERENCES "accounts"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entries" ADD CONSTRAINT "entries_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entry_lines" ADD CONSTRAINT "entry_lines_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entry_lines" ADD CONSTRAINT "entry_lines_accountCode_fkey" FOREIGN KEY ("accountCode") REFERENCES "accounts"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoiceNumber_fkey" FOREIGN KEY ("invoiceNumber") REFERENCES "receivables"("invoiceNumber") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ───────── Règles garanties par la base (en plus des contrôles de l'API) ─────────

-- Une ligne porte un débit ou un crédit positif, jamais les deux.
ALTER TABLE "entry_lines" ADD CONSTRAINT "entry_lines_side_check" CHECK ("debit" >= 0 AND "credit" >= 0 AND (("debit" > 0) <> ("credit" > 0)));
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_code_check" CHECK ("code" ~ '^[1-7][0-9]{7}$');

-- Pièces et lignes définitives : ni modification ni suppression (correction par contrepassation).
CREATE FUNCTION ledger_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'écriture comptable définitive : non modifiable' USING ERRCODE = 'check_violation';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER entries_immutable BEFORE UPDATE OR DELETE ON "entries" FOR EACH ROW EXECUTE FUNCTION ledger_immutable();
CREATE TRIGGER entry_lines_immutable BEFORE UPDATE OR DELETE ON "entry_lines" FOR EACH ROW EXECUTE FUNCTION ledger_immutable();

-- Partie double : vérifiée en fin de transaction, pièce par pièce (débit = crédit = total de la pièce).
CREATE FUNCTION entry_balanced() RETURNS trigger AS $$
DECLARE d numeric; c numeric; t numeric; n int;
BEGIN
  SELECT COALESCE(SUM("debit"), 0), COALESCE(SUM("credit"), 0), COUNT(*) INTO d, c, n FROM "entry_lines" WHERE "entryId" = NEW."entryId";
  SELECT "totalDebit" INTO t FROM "entries" WHERE "id" = NEW."entryId";
  IF n < 2 OR d <> c OR d <> t THEN
    RAISE EXCEPTION 'pièce % déséquilibrée (débit %, crédit %)', NEW."entryId", d, c USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER entry_lines_balanced AFTER INSERT ON "entry_lines" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION entry_balanced();

-- ───────── Plan comptable et règles d'imputation de départ ─────────
INSERT INTO "accounts" ("code", "label") VALUES
  ('10100000', 'Capital social'),
  ('12000000', 'Résultats reportés'),
  ('31300003', 'Stocks d''approvisionnements (intrants, emballages)'),
  ('40100000', 'Fournisseurs d''exploitation'),
  ('40810000', 'Fournisseurs — factures non parvenues'),
  ('41100000', 'Clients'),
  ('42100000', 'Personnel — avances et acomptes'),
  ('42500000', 'Personnel — rémunérations dues'),
  ('43200000', 'État — impôts retenus à la source (IRPP)'),
  ('43280000', 'État — contribution sociale de solidarité'),
  ('43600000', 'État — TFP et FOPROLOS'),
  ('43660000', 'État — TVA collectée'),
  ('45311000', 'CNSS'),
  ('47100000', 'Compte d''attente'),
  ('53200000', 'Banque'),
  ('54000000', 'Caisse'),
  ('60300121', 'Variation des stocks d''approvisionnements'),
  ('64000000', 'Salaires et compléments de salaires'),
  ('64700000', 'Charges sociales légales'),
  ('65500000', 'Pertes de change'),
  ('66100000', 'Impôts et taxes sur rémunérations'),
  ('70700001', 'Ventes tomates cerises — marché local'),
  ('70700002', 'Ventes tomates cerises — export'),
  ('75500000', 'Gains de change');
INSERT INTO "imputation_rules" ("id", "operation", "key", "market", "accountCode", "priority", "updatedAt") VALUES
  (gen_random_uuid(), 'SALE_REVENUE', '*', 'LOCAL'::"Market", '70700001', 10, now()),
  (gen_random_uuid(), 'SALE_REVENUE', '*', 'EXPORT'::"Market", '70700002', 10, now()),
  (gen_random_uuid(), 'SALE_VAT', '*', NULL, '43660000', 10, now()),
  (gen_random_uuid(), 'CUSTOMER', '*', NULL, '41100000', 10, now()),
  (gen_random_uuid(), 'PAYROLL_GROSS', '*', NULL, '64000000', 10, now()),
  (gen_random_uuid(), 'PAYROLL_CHARGE', 'CNSS_PATRONALE', NULL, '64700000', 100, now()),
  (gen_random_uuid(), 'PAYROLL_CHARGE', 'AT', NULL, '64700000', 100, now()),
  (gen_random_uuid(), 'PAYROLL_CHARGE', 'TFP', NULL, '66100000', 100, now()),
  (gen_random_uuid(), 'PAYROLL_CHARGE', 'FOPROLOS', NULL, '66100000', 100, now()),
  (gen_random_uuid(), 'PAYROLL_DEBT', 'CNSS_SALARIALE', NULL, '45311000', 100, now()),
  (gen_random_uuid(), 'PAYROLL_DEBT', 'CNSS_PATRONALE', NULL, '45311000', 100, now()),
  (gen_random_uuid(), 'PAYROLL_DEBT', 'AT', NULL, '45311000', 100, now()),
  (gen_random_uuid(), 'PAYROLL_DEBT', 'IRPP', NULL, '43200000', 100, now()),
  (gen_random_uuid(), 'PAYROLL_DEBT', 'CSS', NULL, '43280000', 100, now()),
  (gen_random_uuid(), 'PAYROLL_DEBT', 'TFP', NULL, '43600000', 100, now()),
  (gen_random_uuid(), 'PAYROLL_DEBT', 'FOPROLOS', NULL, '43600000', 100, now()),
  (gen_random_uuid(), 'PAYROLL_NET', '*', NULL, '42500000', 10, now()),
  (gen_random_uuid(), 'PAYROLL_ADVANCE', '*', NULL, '42100000', 10, now()),
  (gen_random_uuid(), 'STOCK_ACCOUNT', '*', NULL, '31300003', 10, now()),
  (gen_random_uuid(), 'STOCK_IN', 'RECEIPT', NULL, '40810000', 100, now()),
  (gen_random_uuid(), 'STOCK_IN', 'OPENING', NULL, '47100000', 100, now()),
  (gen_random_uuid(), 'STOCK_IN', '*', NULL, '60300121', 10, now()),
  (gen_random_uuid(), 'STOCK_OUT', 'RECEIPT_REVERSAL', NULL, '40810000', 100, now()),
  (gen_random_uuid(), 'STOCK_OUT', 'SUPPLIER_RETURN', NULL, '40810000', 100, now()),
  (gen_random_uuid(), 'STOCK_OUT', '*', NULL, '60300121', 10, now()),
  (gen_random_uuid(), 'BANK', 'BANQUE', NULL, '53200000', 100, now()),
  (gen_random_uuid(), 'BANK', 'CAISSE', NULL, '54000000', 100, now()),
  (gen_random_uuid(), 'FX_LOSS', '*', NULL, '65500000', 10, now()),
  (gen_random_uuid(), 'FX_GAIN', '*', NULL, '75500000', 10, now());
