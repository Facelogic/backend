-- Same change as src/db/migrations/20261202000002-add-pickup-time-to-school-settings.ts, to run by hand on the development DB.
-- The SequelizeMeta row marks the migration as applied, so a later `npm run db:migrate` skips it instead of failing.
BEGIN;

ALTER TABLE "SchoolSettings" ADD COLUMN IF NOT EXISTS "pickupTime" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "SchoolSettings" DROP CONSTRAINT IF EXISTS "SchoolSettings_pickupTime_check";
ALTER TABLE "SchoolSettings" ADD CONSTRAINT "SchoolSettings_pickupTime_check" CHECK ("pickupTime" BETWEEN 0 AND 720);

INSERT INTO "SequelizeMeta" ("name")
VALUES ('20261202000002-add-pickup-time-to-school-settings.ts')
ON CONFLICT ("name") DO NOTHING;

COMMIT;

-- Rollback:
-- ALTER TABLE "SchoolSettings" DROP CONSTRAINT IF EXISTS "SchoolSettings_pickupTime_check";
-- ALTER TABLE "SchoolSettings" DROP COLUMN IF EXISTS "pickupTime";
-- DELETE FROM "SequelizeMeta" WHERE "name" = '20261202000002-add-pickup-time-to-school-settings.ts';
