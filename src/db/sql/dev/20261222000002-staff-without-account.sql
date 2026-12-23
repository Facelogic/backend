-- Same change as src/db/migrations/20261222000002-staff-without-account.ts, to run by hand (dev or prod).
-- The SequelizeMeta row marks the migration as applied, so a later `npm run db:migrate` skips it instead of failing.
-- Staff without console access: role STAFF (no login, no invitation) and optional "User"."email".
BEGIN;

ALTER TABLE "User" ALTER COLUMN "email" DROP NOT NULL;

INSERT INTO "Role" ("id", "name", "code", "status", "createdAt", "updatedAt")
VALUES (gen_random_uuid(), 'Personal sin acceso', 'STAFF', 1, NOW(), NOW())
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "SequelizeMeta" ("name")
VALUES ('20261222000002-staff-without-account.ts')
ON CONFLICT ("name") DO NOTHING;

COMMIT;

-- Rollback (move the STAFF users to another role and give every user an email first):
-- DELETE FROM "Role" WHERE "code" = 'STAFF';
-- ALTER TABLE "User" ALTER COLUMN "email" SET NOT NULL;
-- DELETE FROM "SequelizeMeta" WHERE "name" = '20261222000002-staff-without-account.ts';
