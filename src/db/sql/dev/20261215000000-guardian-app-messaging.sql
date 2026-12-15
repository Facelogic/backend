-- Same change as src/db/migrations/20261215000000-guardian-app-messaging.ts, to run by hand (dev or prod).
-- The SequelizeMeta row marks the migration as applied, so a later `npm run db:migrate` skips it instead of failing.
-- Parents' app: Web Push subscriptions, "Notification"."channel", answers to "¿lo reconoces?" and password recovery.
BEGIN;

CREATE TABLE IF NOT EXISTS "PushSubscription" (
    "id" UUID NOT NULL,
    "guardianId" UUID NOT NULL,
    "endpoint" VARCHAR(1000) NOT NULL,
    "p256dh" VARCHAR(200) NOT NULL,
    "auth" VARCHAR(100) NOT NULL,
    "userAgent" VARCHAR(300),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSuccessAt" TIMESTAMPTZ(3),
    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PushSubscription_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "Guardian"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");
CREATE INDEX IF NOT EXISTS "PushSubscription_guardianId_idx" ON "PushSubscription"("guardianId");

CREATE TABLE IF NOT EXISTS "PickupReview" (
    "id" UUID NOT NULL,
    "pickupId" UUID NOT NULL,
    "guardianId" UUID NOT NULL,
    "authorized" BOOLEAN NOT NULL,
    "note" VARCHAR(150),
    "alertId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "PickupReview_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PickupReview_pickupId_fkey" FOREIGN KEY ("pickupId") REFERENCES "Pickup"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PickupReview_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "Guardian"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PickupReview_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "Alert"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "PickupReview_pickupId_guardianId_key" ON "PickupReview"("pickupId", "guardianId");

CREATE TABLE IF NOT EXISTS "PasswordReset" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    CONSTRAINT "PasswordReset_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PasswordReset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "PasswordReset_tokenHash_key" ON "PasswordReset"("tokenHash");
CREATE INDEX IF NOT EXISTS "PasswordReset_userId_idx" ON "PasswordReset"("userId");

ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "channel" VARCHAR(20);
CREATE INDEX IF NOT EXISTS "Notification_guardianId_sentAt_idx" ON "Notification"("guardianId", "sentAt");

-- Answers already given from the parents' web (saved until now only in the EXIT notice).
INSERT INTO "PickupReview" ("id", "pickupId", "guardianId", "authorized", "createdAt", "updatedAt")
SELECT DISTINCT ON (n."pickupId", n."guardianId") gen_random_uuid(), n."pickupId", n."guardianId",
       n."response" = 'CONFIRMED', n."respondedAt", n."respondedAt"
  FROM "Notification" n
 WHERE n."pickupId" IS NOT NULL AND n."response" IN ('CONFIRMED', 'DISPUTED') AND n."respondedAt" IS NOT NULL
 ORDER BY n."pickupId", n."guardianId", n."respondedAt" DESC
ON CONFLICT DO NOTHING;

INSERT INTO "SequelizeMeta" ("name")
VALUES ('20261215000000-guardian-app-messaging.ts')
ON CONFLICT ("name") DO NOTHING;

COMMIT;

-- Rollback:
-- DROP INDEX IF EXISTS "Notification_guardianId_sentAt_idx";
-- ALTER TABLE "Notification" DROP COLUMN IF EXISTS "channel";
-- DROP TABLE IF EXISTS "PasswordReset";
-- DROP TABLE IF EXISTS "PickupReview";
-- DROP TABLE IF EXISTS "PushSubscription";
-- DELETE FROM "SequelizeMeta" WHERE "name" = '20261215000000-guardian-app-messaging.ts';
