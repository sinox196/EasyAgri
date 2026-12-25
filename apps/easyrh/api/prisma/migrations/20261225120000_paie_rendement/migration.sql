-- CreateEnum
CREATE TYPE "PayMode" AS ENUM ('MENSUEL', 'JOURNALIER', 'HORAIRE');

-- CreateEnum
CREATE TYPE "CnssRegime" AS ENUM ('RSNA', 'RSAA', 'RSA');

-- CreateEnum
CREATE TYPE "PeriodStatus" AS ENUM ('DRAFT', 'CALCULATED', 'PREPARED', 'APPROVED');

-- CreateEnum
CREATE TYPE "VariableSource" AS ENUM ('MANUEL', 'EASYAGRI');

-- CreateEnum
CREATE TYPE "MaritalStatus" AS ENUM ('CELIBATAIRE', 'MARIE', 'DIVORCE', 'VEUF');

-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('VIREMENT', 'ESPECES', 'CHEQUE');

-- CreateEnum
CREATE TYPE "RendementKind" AS ENUM ('HEBDO', 'NOTE_JOURS', 'CRITERES');

-- CreateEnum
CREATE TYPE "SheetStatus" AS ENUM ('DRAFT', 'SUBMITTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "UserRole" ADD VALUE 'PAIE_AGENT';
ALTER TYPE "UserRole" ADD VALUE 'CHEF_PRODUCTION';
ALTER TYPE "UserRole" ADD VALUE 'COMPTABLE';

-- CreateTable
CREATE TABLE "pay_employees" (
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
    "rhSyncedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pay_employees_pkey" PRIMARY KEY ("id")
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
    "category" TEXT,
    "echelon" INTEGER,
    "technicityPerDay" DECIMAL(12,3),
    "maritalStatus" "MaritalStatus" NOT NULL DEFAULT 'CELIBATAIRE',
    "department" TEXT,
    "service" TEXT,
    "fonction" TEXT,
    "paymentMode" "PaymentMode" NOT NULL DEFAULT 'VIREMENT',
    "cnssNumber" TEXT,
    "rib" TEXT,
    "bank" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedById" UUID,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pay_profiles_pkey" PRIMARY KEY ("employeeId")
);

-- CreateTable
CREATE TABLE "pay_grades" (
    "id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "echelon" INTEGER NOT NULL,
    "baseSalary" DECIMAL(12,3) NOT NULL,
    "technicityPerDay" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "label" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pay_grades_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pay_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "rendementLabel" TEXT NOT NULL DEFAULT 'Prime de rendement',
    "companyAddress" TEXT,
    "companyCnss" TEXT,
    "payDay" INTEGER NOT NULL DEFAULT 11,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pay_settings_pkey" PRIMARY KEY ("id")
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

-- CreateTable
CREATE TABLE "rendement_activities" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "kind" "RendementKind" NOT NULL,
    "params" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rendement_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rendement_sheets" (
    "id" UUID NOT NULL,
    "month" TEXT NOT NULL,
    "activityId" UUID NOT NULL,
    "status" "SheetStatus" NOT NULL DEFAULT 'DRAFT',
    "data" JSONB NOT NULL DEFAULT '{}',
    "total" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "createdById" UUID,
    "submittedById" UUID,
    "submittedAt" TIMESTAMPTZ(3),
    "returnReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rendement_sheets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rendement_lines" (
    "id" UUID NOT NULL,
    "sheetId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "data" JSONB NOT NULL,
    "amount" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "detail" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rendement_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pay_employees_matricule_key" ON "pay_employees"("matricule");

-- CreateIndex
CREATE INDEX "pay_employees_status_idx" ON "pay_employees"("status");

-- CreateIndex
CREATE UNIQUE INDEX "pay_grades_category_echelon_key" ON "pay_grades"("category", "echelon");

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

-- CreateIndex
CREATE UNIQUE INDEX "rendement_activities_code_key" ON "rendement_activities"("code");

-- CreateIndex
CREATE UNIQUE INDEX "rendement_sheets_month_activityId_key" ON "rendement_sheets"("month", "activityId");

-- CreateIndex
CREATE INDEX "rendement_lines_employeeId_idx" ON "rendement_lines"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "rendement_lines_sheetId_employeeId_key" ON "rendement_lines"("sheetId", "employeeId");

-- AddForeignKey
ALTER TABLE "pay_employees" ADD CONSTRAINT "pay_employees_id_fkey" FOREIGN KEY ("id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_profiles" ADD CONSTRAINT "pay_profiles_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "pay_employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_periods" ADD CONSTRAINT "pay_periods_baremeId_fkey" FOREIGN KEY ("baremeId") REFERENCES "baremes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_variables" ADD CONSTRAINT "pay_variables_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "pay_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_variables" ADD CONSTRAINT "pay_variables_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "pay_employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "pay_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "pay_employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_days" ADD CONSTRAINT "work_days_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "pay_employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rendement_sheets" ADD CONSTRAINT "rendement_sheets_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "rendement_activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rendement_lines" ADD CONSTRAINT "rendement_lines_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "rendement_sheets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rendement_lines" ADD CONSTRAINT "rendement_lines_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "pay_employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ───────────────────────── Règles d'intégrité de la paie (reprises d'EasyPaie) ─────────────────────────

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
-- Mensuel : salaire saisi ou grille (catégorie + échelon).
ALTER TABLE pay_profiles ADD CONSTRAINT pay_profiles_rate_for_mode CHECK (
  ("payMode" = 'MENSUEL' AND ("baseSalary" IS NOT NULL OR (category IS NOT NULL AND echelon IS NOT NULL)))
  OR ("payMode" = 'JOURNALIER' AND "dailyRate" IS NOT NULL)
  OR ("payMode" = 'HORAIRE' AND "hourlyRate" IS NOT NULL));
ALTER TABLE pay_profiles ADD CONSTRAINT pay_profiles_technicity CHECK ("technicityPerDay" IS NULL OR "technicityPerDay" >= 0);
ALTER TABLE pay_grades ADD CONSTRAINT pay_grades_amounts CHECK ("baseSalary" >= 0 AND "technicityPerDay" >= 0);
ALTER TABLE pay_settings ADD CONSTRAINT pay_settings_single CHECK (id = 1);
INSERT INTO pay_settings (id, "rendementLabel", "payDay", "updatedAt") VALUES (1, 'Prime de rendement', 11, now());
ALTER TABLE rendement_sheets ADD CONSTRAINT rendement_sheets_month CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$');
ALTER TABLE rendement_lines ADD CONSTRAINT rendement_lines_amount CHECK (amount >= 0);
ALTER TABLE pay_variables ADD CONSTRAINT pay_variables_non_negative CHECK (
  "daysWorked" >= 0 AND "hoursWorked" >= 0 AND "absenceDays" >= 0 AND "overtimeNormal" >= 0
  AND "overtimeSpecial" >= 0 AND advance >= 0);
ALTER TABLE pay_periods ADD CONSTRAINT pay_periods_month CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$');

-- Vue paie des salariés déjà présents dans EasyRH (ensuite tenue à jour par l'application).
INSERT INTO pay_employees (id, matricule, "displayName", status, "contractType", "payRegime", "siteCodes", "teamCode", "hiredOn", "leftOn", "rhSyncedAt", "updatedAt")
SELECT e.id, e.matricule, e."lastName" || ' ' || e."firstName", e.status::text,
       COALESCE(c.type::text, 'AUCUN'), COALESCE(c."payRegime"::text, 'AUCUN'),
       COALESCE((SELECT array_agg(s.code ORDER BY s.code) FROM employee_sites es JOIN sites s ON s.id = es."siteId" WHERE es."employeeId" = e.id), '{}'),
       t.code, e."hiredOn", e."leftOn", now(), now()
FROM employees e
LEFT JOIN teams t ON t.id = e."teamId"
LEFT JOIN LATERAL (
  SELECT type, "payRegime" FROM contracts
  WHERE "employeeId" = e.id
  ORDER BY ("startOn" <= CURRENT_DATE AND ("endOn" IS NULL OR "endOn" >= CURRENT_DATE)) DESC, "startOn" DESC
  LIMIT 1
) c ON true;
