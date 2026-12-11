-- Same change as src/db/migrations/20261212000000-pickup-code-recipient-document.ts, to run by hand (dev or prod).
-- The SequelizeMeta row marks the migration as applied, so a later `npm run db:migrate` skips it instead of failing.
-- "PickupCode"."recipientNationalId" CHAR(8) -> "recipientDocument" VARCHAR(12) + "recipientDocumentTypeId" (FK "DocumentType").
BEGIN;

ALTER TABLE "PickupCode" RENAME COLUMN "recipientNationalId" TO "recipientDocument";
ALTER TABLE "PickupCode" ALTER COLUMN "recipientDocument" TYPE VARCHAR(12) USING TRIM("recipientDocument");
ALTER TABLE "PickupCode" ADD COLUMN IF NOT EXISTS "recipientDocumentTypeId" UUID;
ALTER TABLE "PickupCode" ADD CONSTRAINT "PickupCode_recipientDocumentTypeId_fkey"
  FOREIGN KEY ("recipientDocumentTypeId") REFERENCES "DocumentType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Legacy values were DNIs.
UPDATE "PickupCode" SET "recipientDocumentTypeId" = (SELECT "id" FROM "DocumentType" WHERE "name" = 'DNI' LIMIT 1)
 WHERE "recipientDocumentTypeId" IS NULL;
ALTER TABLE "PickupCode" ALTER COLUMN "recipientDocumentTypeId" SET NOT NULL;

INSERT INTO "SequelizeMeta" ("name")
VALUES ('20261212000000-pickup-code-recipient-document.ts')
ON CONFLICT ("name") DO NOTHING;

COMMIT;

-- Rollback:
-- ALTER TABLE "PickupCode" DROP COLUMN IF EXISTS "recipientDocumentTypeId";
-- ALTER TABLE "PickupCode" ALTER COLUMN "recipientDocument" TYPE CHAR(8) USING LEFT("recipientDocument", 8);
-- ALTER TABLE "PickupCode" RENAME COLUMN "recipientDocument" TO "recipientNationalId";
-- DELETE FROM "SequelizeMeta" WHERE "name" = '20261212000000-pickup-code-recipient-document.ts';
