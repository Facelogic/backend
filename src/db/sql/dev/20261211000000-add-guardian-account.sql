-- Same change as src/db/migrations/20261211000000-add-guardian-account.ts, to run by hand (dev or prod).
-- The SequelizeMeta row marks the migration as applied, so a later `npm run db:migrate` skips it instead of failing.
-- Guardian account for the parents' web: email + invitation code on "Guardian", link to its "User", and role GUARDIAN.
BEGIN;

ALTER TABLE "Guardian" ADD COLUMN IF NOT EXISTS "email" VARCHAR(160);
ALTER TABLE "Guardian" ADD COLUMN IF NOT EXISTS "userId" UUID;
ALTER TABLE "Guardian" ADD COLUMN IF NOT EXISTS "invitationCodeHash" CHAR(64);
ALTER TABLE "Guardian" ADD COLUMN IF NOT EXISTS "invitationExpiresAt" TIMESTAMPTZ(3);
ALTER TABLE "Guardian" ADD COLUMN IF NOT EXISTS "invitationFailedAttempts" SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE "Guardian" ADD CONSTRAINT "Guardian_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS "Guardian_userId_key" ON "Guardian"("userId");

INSERT INTO "Role" ("id", "name", "code", "status", "createdAt", "updatedAt")
VALUES (gen_random_uuid(), 'Tutor', 'GUARDIAN', 1, NOW(), NOW())
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "SequelizeMeta" ("name")
VALUES ('20261211000000-add-guardian-account.ts')
ON CONFLICT ("name") DO NOTHING;

COMMIT;

-- Rollback (delete the GUARDIAN users first):
-- DROP INDEX IF EXISTS "Guardian_userId_key";
-- ALTER TABLE "Guardian" DROP COLUMN IF EXISTS "invitationFailedAttempts";
-- ALTER TABLE "Guardian" DROP COLUMN IF EXISTS "invitationExpiresAt";
-- ALTER TABLE "Guardian" DROP COLUMN IF EXISTS "invitationCodeHash";
-- ALTER TABLE "Guardian" DROP COLUMN IF EXISTS "userId";
-- ALTER TABLE "Guardian" DROP COLUMN IF EXISTS "email";
-- DELETE FROM "Role" WHERE "code" = 'GUARDIAN';
-- DELETE FROM "SequelizeMeta" WHERE "name" = '20261211000000-add-guardian-account.ts';
