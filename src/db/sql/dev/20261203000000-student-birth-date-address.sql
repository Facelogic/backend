-- Same change as src/db/migrations/20261203000000-student-birth-date-address.ts, to run by hand (dev or prod).
-- The SequelizeMeta row marks the migration as applied, so a later `npm run db:migrate` skips it instead of failing.
-- "Student": drops "grade" / "section" (taken from its classroom) and adds "birthDate" and "address".
BEGIN;

-- Link students without a classroom to the one of their school with the same level, grade and section.
UPDATE "Student" s SET "classroomId" = c."id"
  FROM "Classroom" c
 WHERE s."classroomId" IS NULL AND c."schoolId" = s."schoolId" AND c."level" = s."level"
   AND c."grade" = s."grade" AND c."section" = COALESCE(s."section", '');

ALTER TABLE "Student" DROP COLUMN IF EXISTS "grade";
ALTER TABLE "Student" DROP COLUMN IF EXISTS "section";
ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "birthDate" DATE;
ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "address" VARCHAR(200);

INSERT INTO "SequelizeMeta" ("name")
VALUES ('20261203000000-student-birth-date-address.ts')
ON CONFLICT ("name") DO NOTHING;

COMMIT;

-- Students still without a classroom (they must be assigned one from the app):
-- SELECT "id", "firstName", "lastName" FROM "Student" WHERE "classroomId" IS NULL AND "active";

-- Rollback:
-- ALTER TABLE "Student" DROP COLUMN IF EXISTS "address";
-- ALTER TABLE "Student" DROP COLUMN IF EXISTS "birthDate";
-- ALTER TABLE "Student" ADD COLUMN "grade" VARCHAR(20), ADD COLUMN "section" VARCHAR(10);
-- UPDATE "Student" s SET "grade" = c."grade", "section" = c."section" FROM "Classroom" c WHERE c."id" = s."classroomId";
-- UPDATE "Student" SET "grade" = '' WHERE "grade" IS NULL;
-- ALTER TABLE "Student" ALTER COLUMN "grade" SET NOT NULL;
-- DELETE FROM "SequelizeMeta" WHERE "name" = '20261203000000-student-birth-date-address.ts';
