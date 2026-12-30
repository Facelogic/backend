-- Same change as src/db/migrations/20261230000000-create-school-message.ts, to run by hand (dev or prod).
-- The SequelizeMeta row marks the migration as applied, so a later `npm run db:migrate` skips it instead of failing.
-- Messages from the school to the tutors (all the school or one classroom) and who received / read each one.
BEGIN;

CREATE TABLE "SchoolMessage" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "classroomId" UUID,
    "title" VARCHAR(100) NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "sentById" UUID,
    "sentAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SchoolMessage_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SchoolMessageRecipient" (
    "schoolMessageId" UUID NOT NULL,
    "guardianId" UUID NOT NULL,
    "readAt" TIMESTAMPTZ(3),

    CONSTRAINT "SchoolMessageRecipient_pkey" PRIMARY KEY ("schoolMessageId", "guardianId")
);

CREATE INDEX "SchoolMessage_schoolId_sentAt_idx" ON "SchoolMessage"("schoolId", "sentAt");

CREATE INDEX "SchoolMessageRecipient_guardianId_idx" ON "SchoolMessageRecipient"("guardianId");

ALTER TABLE "SchoolMessage" ADD CONSTRAINT "SchoolMessage_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SchoolMessage" ADD CONSTRAINT "SchoolMessage_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SchoolMessage" ADD CONSTRAINT "SchoolMessage_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SchoolMessageRecipient" ADD CONSTRAINT "SchoolMessageRecipient_schoolMessageId_fkey" FOREIGN KEY ("schoolMessageId") REFERENCES "SchoolMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SchoolMessageRecipient" ADD CONSTRAINT "SchoolMessageRecipient_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "Guardian"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "SequelizeMeta" ("name")
VALUES ('20261230000000-create-school-message.ts')
ON CONFLICT ("name") DO NOTHING;

COMMIT;

-- Rollback:
-- DROP TABLE IF EXISTS "SchoolMessageRecipient";
-- DROP TABLE IF EXISTS "SchoolMessage";
-- DELETE FROM "SequelizeMeta" WHERE "name" = '20261230000000-create-school-message.ts';
