-- Same change as src/db/migrations/20261222000000-classroom-unique-level-grade-section.ts, to run by hand (dev or prod).
-- The SequelizeMeta row marks the migration as applied, so a later `npm run db:migrate` skips it instead of failing.
-- One classroom per level, grade and section in each school (grade and section ignoring case and outer spaces).

-- Duplicates that block the index (must return no rows; rename or delete them first):
-- SELECT "schoolId", "level", lower(trim("grade")), lower(trim("section")), string_agg("name", ', ')
--   FROM "Classroom" GROUP BY 1, 2, 3, 4 HAVING COUNT(*) > 1;
BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS "Classroom_schoolId_level_grade_section_key"
    ON "Classroom"("schoolId", "level", lower(trim("grade")), lower(trim("section")));

INSERT INTO "SequelizeMeta" ("name")
VALUES ('20261222000000-classroom-unique-level-grade-section.ts')
ON CONFLICT ("name") DO NOTHING;

COMMIT;

-- Rollback:
-- DROP INDEX IF EXISTS "Classroom_schoolId_level_grade_section_key";
-- DELETE FROM "SequelizeMeta" WHERE "name" = '20261222000000-classroom-unique-level-grade-section.ts';
