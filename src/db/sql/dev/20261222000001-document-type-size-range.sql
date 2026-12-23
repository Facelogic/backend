-- Same change as src/db/migrations/20261222000001-document-type-size-range.ts, to run by hand (dev or prod).
-- The SequelizeMeta row marks the migration as applied, so a later `npm run db:migrate` skips it instead of failing.
-- Document numbers get a length range: "minSize" (new) to "size" (now the maximum). DNI 8–8, Pasaporte 6–12.
BEGIN;

ALTER TABLE "DocumentType" ADD COLUMN IF NOT EXISTS "minSize" SMALLINT;
UPDATE "DocumentType" SET "minSize" = CASE WHEN "name" = 'Pasaporte' THEN 6 ELSE "size" END WHERE "minSize" IS NULL;
ALTER TABLE "DocumentType" ALTER COLUMN "minSize" SET NOT NULL;
ALTER TABLE "DocumentType" DROP CONSTRAINT IF EXISTS "DocumentType_minSize_check";
ALTER TABLE "DocumentType" ADD CONSTRAINT "DocumentType_minSize_check" CHECK ("minSize" > 0 AND "minSize" <= "size");

INSERT INTO "SequelizeMeta" ("name")
VALUES ('20261222000001-document-type-size-range.ts')
ON CONFLICT ("name") DO NOTHING;

COMMIT;

-- Rollback:
-- ALTER TABLE "DocumentType" DROP CONSTRAINT IF EXISTS "DocumentType_minSize_check";
-- ALTER TABLE "DocumentType" DROP COLUMN IF EXISTS "minSize";
-- DELETE FROM "SequelizeMeta" WHERE "name" = '20261222000001-document-type-size-range.ts';
