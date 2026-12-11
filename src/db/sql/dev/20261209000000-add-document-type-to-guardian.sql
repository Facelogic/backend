-- Same change as src/db/migrations/20261209000000-add-document-type-to-guardian.ts, to run by hand (dev or prod).
-- The SequelizeMeta row marks the migration as applied, so a later `npm run db:migrate` skips it instead of failing.
-- "Guardian"."nationalId" CHAR(8) -> "document" VARCHAR(12) + "documentTypeId" (FK "DocumentType"), both required.
BEGIN;

ALTER TABLE "Guardian" RENAME COLUMN "nationalId" TO "document";
ALTER TABLE "Guardian" ALTER COLUMN "document" TYPE VARCHAR(12) USING TRIM("document");
ALTER TABLE "Guardian" ADD COLUMN IF NOT EXISTS "documentTypeId" UUID;
ALTER TABLE "Guardian" ADD CONSTRAINT "Guardian_documentTypeId_fkey"
  FOREIGN KEY ("documentTypeId") REFERENCES "DocumentType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Legacy values were DNIs.
UPDATE "Guardian" SET "documentTypeId" = (SELECT "id" FROM "DocumentType" WHERE "name" = 'DNI' LIMIT 1)
 WHERE "documentTypeId" IS NULL;
ALTER TABLE "Guardian" ALTER COLUMN "documentTypeId" SET NOT NULL;

DROP INDEX IF EXISTS "Guardian_schoolId_nationalId_key";
CREATE UNIQUE INDEX IF NOT EXISTS "Guardian_schoolId_document_key" ON "Guardian"("schoolId", "document");
CREATE INDEX IF NOT EXISTS "Guardian_documentTypeId_idx" ON "Guardian"("documentTypeId");

INSERT INTO "SequelizeMeta" ("name")
VALUES ('20261209000000-add-document-type-to-guardian.ts')
ON CONFLICT ("name") DO NOTHING;

COMMIT;

-- Rollback:
-- DROP INDEX IF EXISTS "Guardian_documentTypeId_idx";
-- DROP INDEX IF EXISTS "Guardian_schoolId_document_key";
-- ALTER TABLE "Guardian" DROP COLUMN IF EXISTS "documentTypeId";
-- ALTER TABLE "Guardian" ALTER COLUMN "document" TYPE CHAR(8) USING LEFT("document", 8);
-- ALTER TABLE "Guardian" RENAME COLUMN "document" TO "nationalId";
-- CREATE UNIQUE INDEX "Guardian_schoolId_nationalId_key" ON "Guardian"("schoolId", "nationalId");
-- DELETE FROM "SequelizeMeta" WHERE "name" = '20261209000000-add-document-type-to-guardian.ts';
