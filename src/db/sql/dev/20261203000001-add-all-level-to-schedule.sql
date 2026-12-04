-- Same change as src/db/migrations/20261203000001-add-all-level-to-schedule.ts, to run by hand (dev or prod).
-- The SequelizeMeta row marks the migration as applied, so a later `npm run db:migrate` skips it instead of failing.
-- "Schedule"."level" also accepts ALL (a schedule for every level, linkable to any classroom of its school).
BEGIN;

ALTER TABLE "Schedule" DROP CONSTRAINT IF EXISTS "Schedule_level_check";
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_level_check" CHECK ("level" IN ('PRESCHOOL', 'PRIMARY', 'SECONDARY', 'ALL'));

INSERT INTO "SequelizeMeta" ("name")
VALUES ('20261203000001-add-all-level-to-schedule.ts')
ON CONFLICT ("name") DO NOTHING;

COMMIT;

-- Rollback (fails while there are ALL schedules):
-- ALTER TABLE "Schedule" DROP CONSTRAINT IF EXISTS "Schedule_level_check";
-- ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_level_check" CHECK ("level" IN ('PRESCHOOL', 'PRIMARY', 'SECONDARY'));
-- DELETE FROM "SequelizeMeta" WHERE "name" = '20261203000001-add-all-level-to-schedule.ts';
