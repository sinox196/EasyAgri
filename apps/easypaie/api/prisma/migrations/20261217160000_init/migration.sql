-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('PAIE_ADMIN', 'PAIE_AGENT', 'DIRECTION', 'COMPTABLE');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'PUBLISHED', 'FAILED');

-- CreateEnum
CREATE TYPE "EmployeeSource" AS ENUM ('EASYRH', 'MANUEL');

-- CreateEnum
CREATE TYPE "PayMode" AS ENUM ('MENSUEL', 'JOURNALIER', 'HORAIRE');

-- CreateEnum
CREATE TYPE "CnssRegime" AS ENUM ('RSNA', 'RSAA', 'RSA');

-- CreateEnum
CREATE TYPE "PeriodStatus" AS ENUM ('DRAFT', 'CALCULATED', 'PREPARED', 'APPROVED');

-- CreateEnum
CREATE TYPE "VariableSource" AS ENUM ('MANUEL', 'EASYAGRI');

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
CREATE TABLE "employees" (
    "id" UUID NOT NULL,
    "matricule" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "contractType" TEXT NOT NULL,
    "payRegime" TEXT NOT NULL,
    "siteCodes" TEXT[],
    "teamCode" TEXT,
    "hiredOn" DATE NOT NULL,
    "leftOn" DATE,
    "source" "EmployeeSource" NOT NULL,
    "rhSyncedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pay_profiles" (
    "employeeId" UUID NOT NULL,
    "payMode" "PayMode" NOT NULL,
    "baseSalary" DECIMAL(12,3),
    "dailyRate" DECIMAL(12,3),
    "hourlyRate" DECIMAL(12,3),
    "weeklyHours" INTEGER NOT NULL DEFAULT 48,
    "cnssRegime" "CnssRegime" NOT NULL,
    "headOfFamily" BOOLEAN NOT NULL DEFAULT false,
    "children" INTEGER NOT NULL DEFAULT 0,
    "cnssNumber" TEXT,
    "rib" TEXT,
    "bank" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedById" UUID,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pay_profiles_pkey" PRIMARY KEY ("employeeId")
);

-- CreateTable
CREATE TABLE "baremes" (
    "id" UUID NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "label" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "baremes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pay_periods" (
    "id" UUID NOT NULL,
    "month" TEXT NOT NULL,
    "status" "PeriodStatus" NOT NULL DEFAULT 'DRAFT',
    "baremeId" UUID NOT NULL,
    "calculatedAt" TIMESTAMPTZ(3),
    "preparedById" UUID,
    "preparedAt" TIMESTAMPTZ(3),
    "approvedById" UUID,
    "approvedAt" TIMESTAMPTZ(3),
    "headcount" INTEGER NOT NULL DEFAULT 0,
    "gross" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "net" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "employerCost" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "comptaStatus" TEXT,
    "comptaNumber" TEXT,
    "comptaReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pay_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pay_variables" (
    "id" UUID NOT NULL,
    "periodId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "daysWorked" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "hoursWorked" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "absenceDays" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "overtimeNormal" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "overtimeSpecial" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "advance" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "items" JSONB NOT NULL DEFAULT '[]',
    "source" "VariableSource" NOT NULL DEFAULT 'MANUEL',
    "updatedById" UUID,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pay_variables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslips" (
    "id" UUID NOT NULL,
    "periodId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "regime" "CnssRegime" NOT NULL,
    "siteCode" TEXT,
    "teamCode" TEXT,
    "gross" DECIMAL(12,3) NOT NULL,
    "cnssBase" DECIMAL(12,3) NOT NULL,
    "cnssEmployee" DECIMAL(12,3) NOT NULL,
    "irpp" DECIMAL(12,3) NOT NULL,
    "css" DECIMAL(12,3) NOT NULL,
    "net" DECIMAL(12,3) NOT NULL,
    "cnssEmployer" DECIMAL(12,3) NOT NULL,
    "employerCost" DECIMAL(12,3) NOT NULL,
    "hours" DECIMAL(8,2) NOT NULL,
    "result" JSONB NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_days" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "workDate" DATE NOT NULL,
    "hours" DECIMAL(6,2) NOT NULL,
    "segments" JSONB NOT NULL,
    "validatedBy" TEXT NOT NULL,
    "eventId" UUID NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_days_pkey" PRIMARY KEY ("id")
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
CREATE UNIQUE INDEX "employees_matricule_key" ON "employees"("matricule");

-- CreateIndex
CREATE INDEX "employees_status_idx" ON "employees"("status");

-- CreateIndex
CREATE UNIQUE INDEX "baremes_effectiveFrom_key" ON "baremes"("effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "pay_periods_month_key" ON "pay_periods"("month");

-- CreateIndex
CREATE UNIQUE INDEX "pay_variables_periodId_employeeId_key" ON "pay_variables"("periodId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_periodId_employeeId_key" ON "payslips"("periodId", "employeeId");

-- CreateIndex
CREATE INDEX "work_days_workDate_idx" ON "work_days"("workDate");

-- CreateIndex
CREATE UNIQUE INDEX "work_days_employeeId_workDate_key" ON "work_days"("employeeId", "workDate");

-- CreateIndex
CREATE INDEX "inbox_events_status_idx" ON "inbox_events"("status");

-- CreateIndex
CREATE INDEX "inbox_events_seq_idx" ON "inbox_events"("seq");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_profiles" ADD CONSTRAINT "pay_profiles_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_periods" ADD CONSTRAINT "pay_periods_baremeId_fkey" FOREIGN KEY ("baremeId") REFERENCES "baremes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_variables" ADD CONSTRAINT "pay_variables_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "pay_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_variables" ADD CONSTRAINT "pay_variables_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "pay_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_days" ADD CONSTRAINT "work_days_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ───────────────────────── Règles d'intégrité propres à EasyPaie ─────────────────────────

-- Journal d'audit en ajout seul.
CREATE OR REPLACE FUNCTION audit_logs_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only();

-- Une période approuvée est figée : ni ses bulletins ni ses variables ne changent plus.
CREATE OR REPLACE FUNCTION paie_period_frozen() RETURNS trigger AS $$
DECLARE pid uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN pid := NEW."periodId"; ELSE pid := OLD."periodId"; END IF;
  IF EXISTS (SELECT 1 FROM pay_periods WHERE id = pid AND status = 'APPROVED') THEN
    RAISE EXCEPTION 'period_frozen';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER payslips_frozen BEFORE INSERT OR UPDATE OR DELETE ON payslips
  FOR EACH ROW EXECUTE FUNCTION paie_period_frozen();
CREATE TRIGGER pay_variables_frozen BEFORE INSERT OR UPDATE OR DELETE ON pay_variables
  FOR EACH ROW EXECUTE FUNCTION paie_period_frozen();

-- Une période approuvée ne revient jamais en arrière et ses totaux ne bougent plus
-- (seul le retour d'EasyCompta peut encore être enregistré).
CREATE OR REPLACE FUNCTION pay_periods_approved_final() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'APPROVED' THEN RAISE EXCEPTION 'period_frozen'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'APPROVED' AND (
       NEW.status <> 'APPROVED' OR NEW.gross <> OLD.gross OR NEW.net <> OLD.net
       OR NEW."employerCost" <> OLD."employerCost" OR NEW.headcount <> OLD.headcount
       OR NEW."baremeId" <> OLD."baremeId") THEN
    RAISE EXCEPTION 'period_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER pay_periods_final BEFORE UPDATE OR DELETE ON pay_periods
  FOR EACH ROW EXECUTE FUNCTION pay_periods_approved_final();

-- Double validation : l'approbateur n'est jamais celui qui a préparé.
ALTER TABLE pay_periods ADD CONSTRAINT pay_periods_two_people
  CHECK ("approvedById" IS NULL OR "approvedById" <> "preparedById");

ALTER TABLE pay_profiles ADD CONSTRAINT pay_profiles_hours CHECK ("weeklyHours" IN (40, 48));
ALTER TABLE pay_profiles ADD CONSTRAINT pay_profiles_children CHECK (children BETWEEN 0 AND 15);
ALTER TABLE pay_profiles ADD CONSTRAINT pay_profiles_amounts CHECK (
  ("baseSalary" IS NULL OR "baseSalary" >= 0) AND ("dailyRate" IS NULL OR "dailyRate" >= 0) AND ("hourlyRate" IS NULL OR "hourlyRate" >= 0));
ALTER TABLE pay_profiles ADD CONSTRAINT pay_profiles_rate_for_mode CHECK (
  ("payMode" = 'MENSUEL' AND "baseSalary" IS NOT NULL) OR ("payMode" = 'JOURNALIER' AND "dailyRate" IS NOT NULL)
  OR ("payMode" = 'HORAIRE' AND "hourlyRate" IS NOT NULL));
ALTER TABLE pay_variables ADD CONSTRAINT pay_variables_non_negative CHECK (
  "daysWorked" >= 0 AND "hoursWorked" >= 0 AND "absenceDays" >= 0 AND "overtimeNormal" >= 0
  AND "overtimeSpecial" >= 0 AND advance >= 0);
ALTER TABLE pay_periods ADD CONSTRAINT pay_periods_month CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$');
