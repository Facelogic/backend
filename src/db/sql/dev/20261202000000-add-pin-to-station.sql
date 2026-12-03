-- Same change as src/db/migrations/20261202000000-add-pin-to-station.ts, to run by hand on the development DB.
-- The SequelizeMeta row marks the migration as applied, so a later `npm run db:migrate` skips it instead of failing.
BEGIN;

ALTER TABLE "Station" ADD COLUMN IF NOT EXISTS "pinHash" VARCHAR(200);

INSERT INTO "SequelizeMeta" ("name")
VALUES ('20261202000000-add-pin-to-station.ts')
ON CONFLICT ("name") DO NOTHING;

COMMIT;

-- Rollback:
-- ALTER TABLE "Station" DROP COLUMN IF EXISTS "pinHash";
-- DELETE FROM "SequelizeMeta" WHERE "name" = '20261202000000-add-pin-to-station.ts';
