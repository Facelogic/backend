-- Same change as src/db/migrations/20261202000001-add-days-and-dates-to-schedule.ts, to run by hand on the development DB.
-- The SequelizeMeta row marks the migration as applied, so a later `npm run db:migrate` skips it instead of failing.
BEGIN;

ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "days" SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5}';
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "startDate" DATE;
ALTER TABLE "Schedule" ADD COLUMN IF NOT EXISTS "endDate" DATE;
ALTER TABLE "Schedule" DROP CONSTRAINT IF EXISTS "Schedule_days_check";
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_days_check" CHECK (cardinality("days") > 0 AND "days" <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::SMALLINT[]);
ALTER TABLE "Schedule" DROP CONSTRAINT IF EXISTS "Schedule_dates_check";
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_dates_check" CHECK (("startDate" IS NULL) = ("endDate" IS NULL) AND ("startDate" IS NULL OR "startDate" <= "endDate"));
CREATE INDEX IF NOT EXISTS "Schedule_endDate_idx" ON "Schedule"("endDate");

INSERT INTO "SequelizeMeta" ("name")
VALUES ('20261202000001-add-days-and-dates-to-schedule.ts')
ON CONFLICT ("name") DO NOTHING;

COMMIT;

-- Rollback:
-- DROP INDEX IF EXISTS "Schedule_endDate_idx";
-- ALTER TABLE "Schedule" DROP CONSTRAINT IF EXISTS "Schedule_dates_check", DROP CONSTRAINT IF EXISTS "Schedule_days_check";
-- ALTER TABLE "Schedule" DROP COLUMN IF EXISTS "endDate", DROP COLUMN IF EXISTS "startDate", DROP COLUMN IF EXISTS "days";
-- DELETE FROM "SequelizeMeta" WHERE "name" = '20261202000001-add-days-and-dates-to-schedule.ts';
