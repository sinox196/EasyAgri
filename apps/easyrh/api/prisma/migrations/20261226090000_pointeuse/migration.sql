-- AlterEnum
ALTER TYPE "VariableSource" ADD VALUE 'POINTEUSE';

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "clockPin" TEXT;

-- CreateTable
CREATE TABLE "time_clocks" (
    "id" UUID NOT NULL,
    "serialNumber" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "siteCode" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "lastSeenAt" TIMESTAMPTZ(3),
    "lastIp" TEXT,
    "attStamp" TEXT,
    "firmware" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "time_clocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clock_punches" (
    "id" UUID NOT NULL,
    "clockId" UUID,
    "pin" TEXT NOT NULL,
    "punchedAt" TIMESTAMPTZ(3) NOT NULL,
    "workDate" DATE NOT NULL,
    "status" INTEGER,
    "verify" INTEGER,
    "source" TEXT NOT NULL,
    "employeeId" UUID,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clock_punches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "params" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "attendance_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "time_clocks_serialNumber_key" ON "time_clocks"("serialNumber");

-- CreateIndex
CREATE INDEX "clock_punches_employeeId_workDate_idx" ON "clock_punches"("employeeId", "workDate");

-- CreateIndex
CREATE INDEX "clock_punches_workDate_idx" ON "clock_punches"("workDate");

-- CreateIndex
CREATE UNIQUE INDEX "clock_punches_pin_punchedAt_key" ON "clock_punches"("pin", "punchedAt");

-- CreateIndex
CREATE UNIQUE INDEX "employees_clockPin_key" ON "employees"("clockPin");

-- AddForeignKey
ALTER TABLE "clock_punches" ADD CONSTRAINT "clock_punches_clockId_fkey" FOREIGN KEY ("clockId") REFERENCES "time_clocks"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Un pointage reçu ne change jamais : seul le lien vers le salarié peut être complété
-- (numéro de pointeuse renseigné après coup).
CREATE FUNCTION clock_punch_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."pin" IS DISTINCT FROM OLD."pin" OR NEW."punchedAt" IS DISTINCT FROM OLD."punchedAt"
     OR NEW."workDate" IS DISTINCT FROM OLD."workDate" OR NEW."source" IS DISTINCT FROM OLD."source"
     OR NEW."clockId" IS DISTINCT FROM OLD."clockId" OR NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'clock_punch_immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER clock_punch_immutable BEFORE UPDATE ON "clock_punches"
  FOR EACH ROW EXECUTE FUNCTION clock_punch_immutable();
