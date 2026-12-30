-- CURRENT schema: schema.initial.sql + every migration in src/db/migrations, as plain DDL.
-- Source for `npm run db:models` (scripts/generate-models.ts). It is NOT executed by the migrations:
-- when you add a migration, apply the same change here and regenerate the models.
-- English schema, owned by the Backend (originally from Administrador/database/esquema.sql).

-- CreateEnum
CREATE TYPE "PhotoServiceStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE');

-- CreateEnum
CREATE TYPE "Level" AS ENUM ('PRESCHOOL', 'PRIMARY', 'SECONDARY');

-- CreateEnum
CREATE TYPE "AppStatus" AS ENUM ('NOT_INVITED', 'INVITATION_SENT', 'INSTALLED', 'NOTIFICATIONS_ENABLED');

-- CreateEnum
CREATE TYPE "ArrivalMethod" AS ENUM ('QR', 'NATIONAL_ID', 'MANUAL');

-- CreateEnum
CREATE TYPE "ValidationMethod" AS ENUM ('FACE', 'CODE', 'NATIONAL_ID', 'UNACCOMPANIED', 'MANUAL');

-- CreateEnum
CREATE TYPE "PickupStatus" AS ENUM ('AUTHORIZED', 'DENIED', 'MANUAL');

-- CreateEnum
CREATE TYPE "PhotoType" AS ENUM ('FACE_VALIDATION', 'QR_SCAN', 'EXIT');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('ARRIVAL', 'EXIT', 'UNAUTHORIZED_ALERT', 'REMINDER');

-- CreateEnum
CREATE TYPE "AlertType" AS ENUM ('UNREGISTERED_FACE', 'POSSIBLE_FRAUD', 'CODE_REJECTED', 'GUARDIAN_DISPUTED');

-- CreateEnum
CREATE TYPE "ShiftType" AS ENUM ('FIXED', 'FLEXIBLE');

-- CreateEnum
CREATE TYPE "TimeEntrySource" AS ENUM ('STATION', 'MANUAL');

-- CreateEnum
CREATE TYPE "CodeStatus" AS ENUM ('VALID', 'USED', 'EXPIRED', 'REVOKED');

-- CreateEnum
CREATE TYPE "CodeValidity" AS ENUM ('UNTIL_18H', 'FOUR_HOURS');

-- CreateEnum
CREATE TYPE "CodeIssuer" AS ENUM ('PRIMARY_GUARDIANS', 'ALL_GUARDIANS');

-- CreateEnum
CREATE TYPE "ReportType" AS ENUM ('ATTENDANCE', 'PICKUPS');

-- CreateEnum
CREATE TYPE "FacePose" AS ENUM ('FRONT', 'RIGHT', 'LEFT');

-- CreateEnum (Sequelize-managed, media table)
CREATE TYPE "enum_media_kind" AS ENUM ('image', 'video');

-- CreateEnum (Sequelize-managed, media table)
CREATE TYPE "enum_media_status" AS ENUM ('pending', 'uploaded', 'processing', 'ready', 'failed');

-- CreateTable
CREATE TABLE "School" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(40) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "modularCode" CHAR(7) NOT NULL,
    "taxId" CHAR(11) NOT NULL,
    "address" VARCHAR(200),
    "region" VARCHAR(60) NOT NULL,
    "province" VARCHAR(60) NOT NULL,
    "district" VARCHAR(60) NOT NULL,
    "phone" VARCHAR(15),
    "photoService" "PhotoServiceStatus" NOT NULL DEFAULT 'PENDING',
    "photoServiceSince" TIMESTAMPTZ(3),
    "photoServiceCancelledAt" TIMESTAMPTZ(3),
    "photoServiceNote" VARCHAR(160),
    "appPublishedAt" TIMESTAMPTZ(3),
    "contractSignedAt" TIMESTAMPTZ(3),
    "status" SMALLINT NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "School_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LevelSchedule" (
    "schoolId" UUID NOT NULL,
    "level" "Level" NOT NULL,
    "dismissalFrom" CHAR(5) NOT NULL,
    "dismissalTo" CHAR(5) NOT NULL,

    CONSTRAINT "LevelSchedule_pkey" PRIMARY KEY ("schoolId","level")
);

-- CreateTable
CREATE TABLE "SchoolSettings" (
    "schoolId" UUID NOT NULL,
    "photoOnlyWithConsent" BOOLEAN NOT NULL DEFAULT true,
    "flagUnopened" BOOLEAN NOT NULL DEFAULT true,
    "unopenedMinutes" INTEGER NOT NULL DEFAULT 10,
    "disputeButtonEnabled" BOOLEAN NOT NULL DEFAULT true,
    "photoRetentionDays" INTEGER NOT NULL DEFAULT 30,
    "reminderEnabled" BOOLEAN NOT NULL DEFAULT true,
    "reminderMinutes" INTEGER NOT NULL DEFAULT 30,
    "reminderRepeats" INTEGER NOT NULL DEFAULT 2,
    "reminderIntervalMin" INTEGER NOT NULL DEFAULT 30,
    "codeEnabled" BOOLEAN NOT NULL DEFAULT true,
    "codeValidity" "CodeValidity" NOT NULL DEFAULT 'UNTIL_18H',
    "codesPerStudentPerDay" INTEGER NOT NULL DEFAULT 1,
    "codeIssuer" "CodeIssuer" NOT NULL DEFAULT 'PRIMARY_GUARDIANS',
    "attemptsBeforeLock" INTEGER NOT NULL DEFAULT 3,
    "validateFaceOnArrival" BOOLEAN NOT NULL DEFAULT true,
    "notifyArrival" BOOLEAN NOT NULL DEFAULT true,
    "allowNationalId" BOOLEAN NOT NULL DEFAULT true,
    "notificationShowsValidation" BOOLEAN NOT NULL DEFAULT true,
    "notificationShowsPhoto" BOOLEAN NOT NULL DEFAULT true,
    "pickupTime" INTEGER NOT NULL DEFAULT 30,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SchoolSettings_pkey" PRIMARY KEY ("schoolId")
);

-- CreateTable
CREATE TABLE "Station" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "version" VARCHAR(20),
    "serialNumber" VARCHAR(60),
    "lastSyncAt" TIMESTAMPTZ(3),
    "status" SMALLINT NOT NULL DEFAULT 1,
    "pinHash" VARCHAR(200),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Station_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "documentTypeId" UUID,
    "document" VARCHAR(12),
    "email" VARCHAR(160),
    "name" VARCHAR(120) NOT NULL,
    "phone" VARCHAR(15),
    "position" VARCHAR(80),
    "roleId" UUID NOT NULL,
    "schoolId" UUID,
    "status" SMALLINT NOT NULL DEFAULT 2,
    "passwordHash" VARCHAR(200),
    "pinHash" VARCHAR(200),
    "requireTwoFactor" BOOLEAN NOT NULL DEFAULT false,
    "twoFactorEnabledAt" TIMESTAMPTZ(3),
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3),
    "lastLoginAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "lastActivityAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invitation" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Student" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "firstName" VARCHAR(80) NOT NULL,
    "lastName" VARCHAR(80) NOT NULL,
    "documentTypeId" UUID,
    "document" VARCHAR(12),
    "level" "Level" NOT NULL,
    "birthDate" DATE,
    "address" VARCHAR(200),
    "classroomId" UUID,
    "badgeCode" VARCHAR(30) NOT NULL,
    "badgeVersion" INTEGER NOT NULL DEFAULT 1,
    "canLeaveAlone" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Student_pkey" PRIMARY KEY ("id")
);

-- CreateTable (20261123000002)
CREATE TABLE "Classroom" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "level" "Level" NOT NULL,
    "grade" VARCHAR(20) NOT NULL,
    "section" VARCHAR(10) NOT NULL,
    "staffId" UUID,
    "capacity" INTEGER,
    "status" SMALLINT NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Classroom_pkey" PRIMARY KEY ("id")
);

-- CreateTable (20261123000003)
CREATE TABLE "ClassroomSchedule" (
    "classroomId" UUID NOT NULL,
    "scheduleId" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ClassroomSchedule_pkey" PRIMARY KEY ("classroomId","scheduleId")
);

-- CreateTable
CREATE TABLE "Guardian" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "documentTypeId" UUID NOT NULL,
    "document" VARCHAR(12) NOT NULL,
    "email" VARCHAR(160),
    "phone" VARCHAR(16),
    "userId" UUID,
    "invitationCodeHash" CHAR(64),
    "invitationExpiresAt" TIMESTAMPTZ(3),
    "invitationFailedAttempts" SMALLINT NOT NULL DEFAULT 0,
    "appStatus" "AppStatus" NOT NULL DEFAULT 'NOT_INVITED',
    "appInvitedAt" TIMESTAMPTZ(3),
    "receivesPhotos" BOOLEAN NOT NULL DEFAULT true,
    "consentSignedAt" TIMESTAMPTZ(3),
    "imageUseAuthorized" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Guardian_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Authorization" (
    "id" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "guardianId" UUID NOT NULL,
    "relationship" VARCHAR(40) NOT NULL,
    "canPickUp" BOOLEAN NOT NULL DEFAULT true,
    "receivesNotifications" BOOLEAN NOT NULL DEFAULT false,
    "isPrimaryGuardian" BOOLEAN NOT NULL DEFAULT false,
    "validUntil" DATE,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Authorization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shift" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "type" "ShiftType" NOT NULL,
    "startTime" CHAR(5),
    "endTime" CHAR(5),
    "breakStart" CHAR(5),
    "breakEnd" CHAR(5),
    "breakDeductionMin" INTEGER NOT NULL DEFAULT 0,
    "graceMin" INTEGER NOT NULL DEFAULT 0,
    "countOvertime" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Staff" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "department" VARCHAR(60) NOT NULL,
    "shiftId" UUID,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeEntry" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "staffId" UUID NOT NULL,
    "stationId" UUID,
    "shiftId" UUID,
    "date" DATE NOT NULL,
    "clockInAt" TIMESTAMPTZ(3) NOT NULL,
    "clockOutAt" TIMESTAMPTZ(3),
    "shiftName" VARCHAR(60) NOT NULL,
    "lateMin" INTEGER NOT NULL DEFAULT 0,
    "workedMin" INTEGER,
    "overtimeMin" INTEGER NOT NULL DEFAULT 0,
    "source" "TimeEntrySource" NOT NULL DEFAULT 'STATION',
    "manualReason" VARCHAR(120),
    "remarks" VARCHAR(300),
    "autoClosed" BOOLEAN NOT NULL DEFAULT false,
    "confidence" DOUBLE PRECISION,
    "recordedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "TimeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FaceEnrollment" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "staffId" UUID,
    "guardianId" UUID,
    "poses" INTEGER NOT NULL,
    "enrolledAt" TIMESTAMPTZ(3) NOT NULL,
    "consentAt" TIMESTAMPTZ(3) NOT NULL,
    "learnedTemplates" INTEGER NOT NULL DEFAULT 0,
    "lastTemplateAt" TIMESTAMPTZ(3),
    "engineName" VARCHAR(40),
    "engineVersion" VARCHAR(20),
    "parametersVersion" INTEGER,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FaceEnrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FaceTemplate" (
    "id" UUID NOT NULL,
    "faceEnrollmentId" UUID NOT NULL,
    "pose" "FacePose" NOT NULL,
    "descriptor" REAL[] NOT NULL,
    "detectionScore" DOUBLE PRECISION NOT NULL,
    "yaw" DOUBLE PRECISION NOT NULL,
    "faceWidth" DOUBLE PRECISION NOT NULL,
    "brightness" DOUBLE PRECISION NOT NULL,
    "real" DOUBLE PRECISION NOT NULL,
    "live" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FaceTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LearnedFaceTemplate" (
    "id" UUID NOT NULL,
    "faceEnrollmentId" UUID NOT NULL,
    "staffId" UUID,
    "guardianId" UUID,
    "schoolId" UUID NOT NULL,
    "stationId" UUID,
    "attendanceId" UUID,
    "pickupId" UUID,
    "capturedAt" TIMESTAMPTZ(3) NOT NULL,
    "engineName" VARCHAR(40) NOT NULL,
    "engineVersion" VARCHAR(20) NOT NULL,
    "parametersVersion" INTEGER NOT NULL,
    "descriptor" REAL[] NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "margin" DOUBLE PRECISION NOT NULL,
    "poseSimilarity" DOUBLE PRECISION NOT NULL,
    "detectionScore" DOUBLE PRECISION NOT NULL,
    "yaw" DOUBLE PRECISION NOT NULL,
    "faceWidth" DOUBLE PRECISION NOT NULL,
    "brightness" DOUBLE PRECISION NOT NULL,
    "real" DOUBLE PRECISION NOT NULL,
    "live" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LearnedFaceTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Arrival" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "stationId" UUID,
    "studentId" UUID NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "method" "ArrivalMethod" NOT NULL,
    "droppedOffBy" VARCHAR(120),

    CONSTRAINT "Arrival_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Pickup" (
    "id" UUID NOT NULL,
    "code" VARCHAR(24) NOT NULL,
    "schoolId" UUID NOT NULL,
    "stationId" UUID,
    "studentId" UUID NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "status" "PickupStatus" NOT NULL,
    "method" "ValidationMethod" NOT NULL,
    "guardianId" UUID,
    "pickedUpBy" VARCHAR(120) NOT NULL,
    "confidence" DOUBLE PRECISION,
    "recordedById" UUID,
    "manualReason" VARCHAR(160),
    "noPhotoReason" VARCHAR(160),
    "photosExpireAt" TIMESTAMPTZ(3),
    "pickupCodeId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Pickup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PickupPhoto" (
    "id" UUID NOT NULL,
    "pickupId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "type" "PhotoType" NOT NULL,
    "takenAt" TIMESTAMPTZ(3) NOT NULL,
    "storageKey" VARCHAR(200),
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PickupPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PickupCounter" (
    "date" CHAR(8) NOT NULL,
    "value" INTEGER NOT NULL,

    CONSTRAINT "PickupCounter_pkey" PRIMARY KEY ("date")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "guardianId" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "pickupId" UUID,
    "attemptNumber" INTEGER NOT NULL DEFAULT 1,
    "sentAt" TIMESTAMPTZ(3) NOT NULL,
    "delivered" BOOLEAN NOT NULL DEFAULT true,
    "undeliveredReason" VARCHAR(120),
    "withPhoto" BOOLEAN NOT NULL DEFAULT false,
    "openedAt" TIMESTAMPTZ(3),
    "response" VARCHAR(200),
    "respondedAt" TIMESTAMPTZ(3),
    "channel" VARCHAR(20),

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Alert" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "type" "AlertType" NOT NULL,
    "studentId" UUID,
    "pickupId" UUID,
    "detail" VARCHAR(300) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMPTZ(3),
    "resolvedById" UUID,
    "note" VARCHAR(300),

    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PickupCode" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "studentId" UUID NOT NULL,
    "requestedById" UUID NOT NULL,
    "recipientName" VARCHAR(120) NOT NULL,
    "recipientDocumentTypeId" UUID NOT NULL,
    "recipientDocument" VARCHAR(12) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "status" "CodeStatus" NOT NULL DEFAULT 'VALID',
    "usedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PickupCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PushSubscription" (
    "id" UUID NOT NULL,
    "guardianId" UUID NOT NULL,
    "endpoint" VARCHAR(1000) NOT NULL,
    "p256dh" VARCHAR(200) NOT NULL,
    "auth" VARCHAR(100) NOT NULL,
    "userAgent" VARCHAR(300),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSuccessAt" TIMESTAMPTZ(3),

    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PickupReview" (
    "id" UUID NOT NULL,
    "pickupId" UUID NOT NULL,
    "guardianId" UUID NOT NULL,
    "authorized" BOOLEAN NOT NULL,
    "note" VARCHAR(150),
    "alertId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PickupReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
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

-- CreateTable
CREATE TABLE "SchoolMessageRecipient" (
    "schoolMessageId" UUID NOT NULL,
    "guardianId" UUID NOT NULL,
    "readAt" TIMESTAMPTZ(3),

    CONSTRAINT "SchoolMessageRecipient_pkey" PRIMARY KEY ("schoolMessageId", "guardianId")
);

-- CreateTable
CREATE TABLE "PasswordReset" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PasswordReset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FaceParameters" (
    "version" SERIAL NOT NULL,
    "recongnitionMinimumSimilarityStudent" NUMERIC(12,4) NOT NULL,
    "recongnitionMinimalLeadStudent" NUMERIC(12,4) NOT NULL,
    "recognitionConsecutiveMatchStudent" NUMERIC(12,4) NOT NULL,
    "recongnitionMinimumAntiFraudStudent" NUMERIC(12,4) NOT NULL,
    "recongnitionMinimumSimilarityStaff" NUMERIC(12,4) NOT NULL,
    "recongnitionMinimalLeadStaff" NUMERIC(12,4) NOT NULL,
    "recognitionConsecutiveMatchStaff" NUMERIC(12,4) NOT NULL,
    "recongnitionMinimumAntiFraudStaff" NUMERIC(12,4) NOT NULL,
    "enrollHeadOn" NUMERIC(12,4) NOT NULL,
    "enrollMinimalLateral" NUMERIC(12,4) NOT NULL,
    "enrollMaximumLateral" NUMERIC(12,4) NOT NULL,
    "learningTemplatePerPerson" NUMERIC(12,4) NOT NULL,
    "learningMinimumConfidence" NUMERIC(12,4) NOT NULL,
    "learningAdvantageOnSecondPlace" NUMERIC(12,4) NOT NULL,
    "learningMinimumSimilarityThreePoses" NUMERIC(12,4) NOT NULL,
    "learningMaximumSimilarityTemplates" NUMERIC(12,4) NOT NULL,
    "learningMinimumAntiFraud" NUMERIC(12,4) NOT NULL,
    "learningMaximumHeadRotation" NUMERIC(12,4) NOT NULL,
    "learningMinimumFaceSize" NUMERIC(12,4) NOT NULL,
    "learningFrequencyPerPerson" NUMERIC(12,4) NOT NULL,
    "autoLearning" BOOLEAN NOT NULL DEFAULT true,
    "learOnlyPersonnelRecognitions" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "FaceParameters_pkey" PRIMARY KEY ("version")
);

-- CreateTable
CREATE TABLE "ReportDownload" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "userId" UUID,
    "type" "ReportType" NOT NULL,
    "description" VARCHAR(160) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportDownload_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" UUID,
    "schoolId" UUID,
    "action" VARCHAR(60) NOT NULL,
    "detail" JSONB,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable (20261101043004-Add_role_table)
CREATE TABLE "Role" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "code" VARCHAR(10) NOT NULL,
    "status" SMALLINT NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

-- CreateTable (20261101050450-Add-menu-logic-tables)
CREATE TABLE "Menu" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "code" VARCHAR(10) NOT NULL,
    "title" VARCHAR(60) NOT NULL,
    "description" VARCHAR(120),
    "path" VARCHAR(120) NOT NULL,
    "status" SMALLINT NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Menu_pkey" PRIMARY KEY ("id")
);

-- CreateTable (20261101050450-Add-menu-logic-tables; menuId/roleId have no FK constraints)
CREATE TABLE "MenuRole" (
    "id" UUID NOT NULL,
    "menuId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "MenuRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable (20261105040451-add-document-type-table)
CREATE TABLE "DocumentType" (
    "id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "minSize" SMALLINT NOT NULL,
    "size" SMALLINT NOT NULL,
    "description" VARCHAR(255),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DocumentType_pkey" PRIMARY KEY ("id")
);

-- CreateTable (20261110000000-create-schedule-table)
CREATE TABLE "Schedule" (
    "id" UUID NOT NULL,
    "schoolId" UUID NOT NULL,
    "level" VARCHAR(10) NOT NULL,
    "startTime" TIME NOT NULL,
    "endTime" TIME NOT NULL,
    "status" SMALLINT NOT NULL DEFAULT 1,
    "days" SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5}',
    "startDate" DATE,
    "endDate" DATE,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Schedule_pkey" PRIMARY KEY ("id")
);

-- CreateSequence (20261119000000; ###### part of media.serial_code)
CREATE SEQUENCE "media_serial_code_seq" MINVALUE 1 MAXVALUE 999999 NO CYCLE;

-- CreateTable (20261029000000-create-media, 20261115000000, 20261115000001, 20261119000000; snake_case, hand-written model media.ts)
CREATE TABLE "media" (
    "id" UUID NOT NULL,
    "kind" "enum_media_kind" NOT NULL,
    "status" "enum_media_status" NOT NULL DEFAULT 'pending',
    "bucket" VARCHAR(255) NOT NULL,
    "storage_key" VARCHAR(512) NOT NULL,
    "original_name" VARCHAR(255),
    "mime_type" VARCHAR(127) NOT NULL,
    "size_bytes" BIGINT,
    "checksum_sha256" VARCHAR(64),
    "width" INTEGER,
    "height" INTEGER,
    "duration_ms" INTEGER,
    "variants" JSONB NOT NULL DEFAULT '{}',
    "owner_id" UUID NOT NULL,
    "school_id" UUID NOT NULL,
    "station_id" UUID,
    "serial_code" VARCHAR(20) NOT NULL DEFAULT 'RC-' || to_char(now() AT TIME ZONE 'America/Lima', 'YYYYMMDD') || '-' || lpad(nextval('media_serial_code_seq')::text, 6, '0'),
    "created_at" TIMESTAMPTZ NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "media_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "School_slug_key" ON "School"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "School_modularCode_key" ON "School"("modularCode");

-- CreateIndex
CREATE UNIQUE INDEX "Station_code_key" ON "Station"("code");

-- CreateIndex
CREATE INDEX "Station_schoolId_idx" ON "Station"("schoolId");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_schoolId_idx" ON "User"("schoolId");

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Invitation_tokenHash_key" ON "Invitation"("tokenHash");

-- CreateIndex
CREATE INDEX "Invitation_userId_idx" ON "Invitation"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Student_badgeCode_key" ON "Student"("badgeCode");

-- CreateIndex
CREATE INDEX "Student_schoolId_lastName_idx" ON "Student"("schoolId", "lastName");

-- CreateIndex
CREATE UNIQUE INDEX "Student_schoolId_document_key" ON "Student"("schoolId", "document");

-- CreateIndex (20261123000002)
CREATE INDEX "Student_classroomId_idx" ON "Student"("classroomId");

-- CreateIndex (20261123000002)
CREATE UNIQUE INDEX "Classroom_schoolId_name_key" ON "Classroom"("schoolId", "name");

-- CreateIndex (20261222000000; one classroom per level, grade and section, ignoring case and outer spaces)
CREATE UNIQUE INDEX "Classroom_schoolId_level_grade_section_key" ON "Classroom"("schoolId", "level", lower(trim("grade")), lower(trim("section")));

-- CreateIndex (20261123000002)
CREATE INDEX "Classroom_staffId_idx" ON "Classroom"("staffId");

-- CreateIndex (20261123000003)
CREATE INDEX "ClassroomSchedule_scheduleId_idx" ON "ClassroomSchedule"("scheduleId");

-- CreateIndex (20261124000000; target of the composite FK that keeps ClassroomSchedule in one school)
CREATE UNIQUE INDEX "Classroom_id_schoolId_key" ON "Classroom"("id", "schoolId");

-- CreateIndex (20261124000000; target of the composite FK that keeps ClassroomSchedule in one school)
CREATE UNIQUE INDEX "Schedule_id_schoolId_key" ON "Schedule"("id", "schoolId");

-- CreateIndex
CREATE UNIQUE INDEX "Guardian_schoolId_document_key" ON "Guardian"("schoolId", "document");

-- CreateIndex
CREATE INDEX "Guardian_documentTypeId_idx" ON "Guardian"("documentTypeId");

-- CreateIndex
CREATE UNIQUE INDEX "Guardian_userId_key" ON "Guardian"("userId");

-- CreateIndex
CREATE INDEX "Authorization_guardianId_idx" ON "Authorization"("guardianId");

-- CreateIndex
CREATE UNIQUE INDEX "Authorization_studentId_guardianId_key" ON "Authorization"("studentId", "guardianId");

-- CreateIndex
CREATE UNIQUE INDEX "Shift_schoolId_name_key" ON "Shift"("schoolId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Staff_userId_key" ON "Staff"("userId");

-- CreateIndex
CREATE INDEX "TimeEntry_schoolId_date_idx" ON "TimeEntry"("schoolId", "date");

-- CreateIndex
CREATE INDEX "TimeEntry_staffId_date_idx" ON "TimeEntry"("staffId", "date");

-- CreateIndex (20261123000000)
CREATE INDEX "TimeEntry_shiftId_idx" ON "TimeEntry"("shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "FaceEnrollment_staffId_key" ON "FaceEnrollment"("staffId");

-- CreateIndex
CREATE UNIQUE INDEX "FaceEnrollment_guardianId_key" ON "FaceEnrollment"("guardianId");

-- CreateIndex
CREATE INDEX "FaceEnrollment_schoolId_idx" ON "FaceEnrollment"("schoolId");

-- CreateIndex
CREATE INDEX "FaceEnrollment_parametersVersion_idx" ON "FaceEnrollment"("parametersVersion");

-- CreateIndex
CREATE UNIQUE INDEX "FaceTemplate_faceEnrollmentId_pose_key" ON "FaceTemplate"("faceEnrollmentId", "pose");

-- CreateIndex
CREATE INDEX "LearnedFaceTemplate_faceEnrollmentId_capturedAt_idx" ON "LearnedFaceTemplate"("faceEnrollmentId", "capturedAt");

-- CreateIndex
CREATE INDEX "LearnedFaceTemplate_staffId_idx" ON "LearnedFaceTemplate"("staffId");

-- CreateIndex
CREATE INDEX "LearnedFaceTemplate_guardianId_idx" ON "LearnedFaceTemplate"("guardianId");

-- CreateIndex
CREATE INDEX "LearnedFaceTemplate_schoolId_idx" ON "LearnedFaceTemplate"("schoolId");

-- CreateIndex
CREATE INDEX "LearnedFaceTemplate_stationId_idx" ON "LearnedFaceTemplate"("stationId");

-- CreateIndex
CREATE INDEX "LearnedFaceTemplate_attendanceId_idx" ON "LearnedFaceTemplate"("attendanceId");

-- CreateIndex
CREATE INDEX "LearnedFaceTemplate_pickupId_idx" ON "LearnedFaceTemplate"("pickupId");

-- CreateIndex
CREATE INDEX "LearnedFaceTemplate_parametersVersion_idx" ON "LearnedFaceTemplate"("parametersVersion");

-- CreateIndex
CREATE INDEX "Arrival_schoolId_occurredAt_idx" ON "Arrival"("schoolId", "occurredAt");

-- CreateIndex
CREATE INDEX "Arrival_studentId_occurredAt_idx" ON "Arrival"("studentId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "Pickup_code_key" ON "Pickup"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Pickup_pickupCodeId_key" ON "Pickup"("pickupCodeId");

-- CreateIndex
CREATE INDEX "Pickup_schoolId_occurredAt_idx" ON "Pickup"("schoolId", "occurredAt");

-- CreateIndex
CREATE INDEX "Pickup_studentId_occurredAt_idx" ON "Pickup"("studentId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "PickupPhoto_pickupId_sequence_key" ON "PickupPhoto"("pickupId", "sequence");

-- CreateIndex
CREATE INDEX "Notification_schoolId_sentAt_idx" ON "Notification"("schoolId", "sentAt");

-- CreateIndex
CREATE INDEX "Notification_studentId_sentAt_idx" ON "Notification"("studentId", "sentAt");

-- CreateIndex
CREATE INDEX "Notification_pickupId_idx" ON "Notification"("pickupId");

-- CreateIndex
CREATE INDEX "Alert_schoolId_resolvedAt_idx" ON "Alert"("schoolId", "resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PickupCode_fingerprint_key" ON "PickupCode"("fingerprint");

-- CreateIndex
CREATE INDEX "PickupCode_studentId_createdAt_idx" ON "PickupCode"("studentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");

-- CreateIndex
CREATE INDEX "PushSubscription_guardianId_idx" ON "PushSubscription"("guardianId");

-- CreateIndex
CREATE UNIQUE INDEX "PickupReview_pickupId_guardianId_key" ON "PickupReview"("pickupId", "guardianId");

-- CreateIndex
CREATE INDEX "SchoolMessage_schoolId_sentAt_idx" ON "SchoolMessage"("schoolId", "sentAt");

-- CreateIndex
CREATE INDEX "SchoolMessageRecipient_guardianId_idx" ON "SchoolMessageRecipient"("guardianId");

-- CreateIndex
CREATE UNIQUE INDEX "PasswordReset_tokenHash_key" ON "PasswordReset"("tokenHash");

-- CreateIndex
CREATE INDEX "PasswordReset_userId_idx" ON "PasswordReset"("userId");

-- CreateIndex
CREATE INDEX "Notification_guardianId_sentAt_idx" ON "Notification"("guardianId", "sentAt");

-- CreateIndex
CREATE INDEX "ReportDownload_schoolId_createdAt_idx" ON "ReportDownload"("schoolId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_schoolId_occurredAt_idx" ON "AuditLog"("schoolId", "occurredAt");

-- CreateIndex
CREATE INDEX "AuditLog_action_occurredAt_idx" ON "AuditLog"("action", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "User_document_key" ON "User"("document");

-- CreateIndex
CREATE INDEX "User_roleId_idx" ON "User"("roleId");

-- CreateIndex
CREATE INDEX "User_documentTypeId_idx" ON "User"("documentTypeId");

-- CreateIndex
CREATE UNIQUE INDEX "Role_code_key" ON "Role"("code");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentType_name_key" ON "DocumentType"("name");

-- CreateIndex
CREATE INDEX "Schedule_schoolId_idx" ON "Schedule"("schoolId");

-- CreateIndex (20261202000001)
CREATE INDEX "Schedule_endDate_idx" ON "Schedule"("endDate");

-- CreateIndex
CREATE UNIQUE INDEX "media_storage_key_key" ON "media"("storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "media_serial_code_key" ON "media"("serial_code");

-- CreateIndex
CREATE INDEX "media_owner_id_created_at" ON "media"("owner_id", "created_at");

-- CreateIndex
CREATE INDEX "media_school_id_created_at" ON "media"("school_id", "created_at");

-- CreateIndex
CREATE INDEX "media_station_id_created_at" ON "media"("station_id", "created_at");

-- CreateIndex
CREATE INDEX "media_status" ON "media"("status");

-- AddCheck
ALTER TABLE "School" ADD CONSTRAINT "School_status_check" CHECK ("status" IN (0, 1));

-- AddCheck
ALTER TABLE "Station" ADD CONSTRAINT "Station_status_check" CHECK ("status" IN (0, 1));

-- AddCheck
ALTER TABLE "User" ADD CONSTRAINT "User_status_check" CHECK ("status" IN (0, 1, 2));

-- AddCheck
ALTER TABLE "DocumentType" ADD CONSTRAINT "DocumentType_size_check" CHECK ("size" > 0);

-- AddCheck (20261222000001; "size" is the maximum length)
ALTER TABLE "DocumentType" ADD CONSTRAINT "DocumentType_minSize_check" CHECK ("minSize" > 0 AND "minSize" <= "size");

-- AddCheck
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_level_check" CHECK ("level" IN ('PRESCHOOL', 'PRIMARY', 'SECONDARY', 'ALL'));

-- AddCheck
ALTER TABLE "FaceTemplate" ADD CONSTRAINT "FaceTemplate_descriptor_check" CHECK (array_length("descriptor", 1) = 1024);

-- AddCheck
ALTER TABLE "LearnedFaceTemplate" ADD CONSTRAINT "LearnedFaceTemplate_descriptor_check" CHECK (array_length("descriptor", 1) = 1024);

-- AddCheck
ALTER TABLE "LearnedFaceTemplate" ADD CONSTRAINT "LearnedFaceTemplate_event_check" CHECK (
    ("staffId" IS NOT NULL AND "attendanceId" IS NOT NULL AND "guardianId" IS NULL AND "pickupId" IS NULL)
    OR ("guardianId" IS NOT NULL AND "pickupId" IS NOT NULL AND "staffId" IS NULL AND "attendanceId" IS NULL)
);

-- AddCheck
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_status_check" CHECK ("status" IN (0, 1));

-- AddCheck
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_time_check" CHECK ("startTime" < "endTime");

-- AddCheck (20261202000002): minutes of the pickup window after a schedule's endTime.
ALTER TABLE "SchoolSettings" ADD CONSTRAINT "SchoolSettings_pickupTime_check" CHECK ("pickupTime" BETWEEN 0 AND 720);

-- AddCheck (20261202000001): ISO weekdays 1 = Monday ... 7 = Sunday; temporary schedules have both dates.
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_days_check" CHECK (cardinality("days") > 0 AND "days" <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::SMALLINT[]);
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_dates_check" CHECK (("startDate" IS NULL) = ("endDate" IS NULL) AND ("startDate" IS NULL OR "startDate" <= "endDate"));

-- AddCheck (20261123000002)
ALTER TABLE "Classroom" ADD CONSTRAINT "Classroom_status_check" CHECK ("status" IN (0, 1));

-- AddCheck (20261123000002)
ALTER TABLE "Classroom" ADD CONSTRAINT "Classroom_capacity_check" CHECK ("capacity" IS NULL OR "capacity" > 0);

-- AddForeignKey
ALTER TABLE "LevelSchedule" ADD CONSTRAINT "LevelSchedule_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchoolSettings" ADD CONSTRAINT "SchoolSettings_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Station" ADD CONSTRAINT "Station_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey (20261123000002)
ALTER TABLE "Student" ADD CONSTRAINT "Student_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey (20261123000002)
ALTER TABLE "Classroom" ADD CONSTRAINT "Classroom_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey (20261123000002)
ALTER TABLE "Classroom" ADD CONSTRAINT "Classroom_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey (20261123000003)
ALTER TABLE "ClassroomSchedule" ADD CONSTRAINT "ClassroomSchedule_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey (20261123000003)
ALTER TABLE "ClassroomSchedule" ADD CONSTRAINT "ClassroomSchedule_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "Schedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey (20261124000000; same school: the classroom and the schedule must both belong to "schoolId")
ALTER TABLE "ClassroomSchedule" ADD CONSTRAINT "ClassroomSchedule_classroom_school_fkey" FOREIGN KEY ("classroomId", "schoolId") REFERENCES "Classroom"("id", "schoolId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey (20261124000000)
ALTER TABLE "ClassroomSchedule" ADD CONSTRAINT "ClassroomSchedule_schedule_school_fkey" FOREIGN KEY ("scheduleId", "schoolId") REFERENCES "Schedule"("id", "schoolId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Guardian" ADD CONSTRAINT "Guardian_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Guardian" ADD CONSTRAINT "Guardian_documentTypeId_fkey" FOREIGN KEY ("documentTypeId") REFERENCES "DocumentType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Guardian" ADD CONSTRAINT "Guardian_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Authorization" ADD CONSTRAINT "Authorization_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Authorization" ADD CONSTRAINT "Authorization_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "Guardian"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Staff" ADD CONSTRAINT "Staff_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey (20261123000001)
ALTER TABLE "Staff" ADD CONSTRAINT "Staff_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "Station"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey (20261123000000)
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FaceEnrollment" ADD CONSTRAINT "FaceEnrollment_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FaceEnrollment" ADD CONSTRAINT "FaceEnrollment_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FaceEnrollment" ADD CONSTRAINT "FaceEnrollment_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "Guardian"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FaceEnrollment" ADD CONSTRAINT "FaceEnrollment_parametersVersion_fkey" FOREIGN KEY ("parametersVersion") REFERENCES "FaceParameters"("version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FaceTemplate" ADD CONSTRAINT "FaceTemplate_faceEnrollmentId_fkey" FOREIGN KEY ("faceEnrollmentId") REFERENCES "FaceEnrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearnedFaceTemplate" ADD CONSTRAINT "LearnedFaceTemplate_faceEnrollmentId_fkey" FOREIGN KEY ("faceEnrollmentId") REFERENCES "FaceEnrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearnedFaceTemplate" ADD CONSTRAINT "LearnedFaceTemplate_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearnedFaceTemplate" ADD CONSTRAINT "LearnedFaceTemplate_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "Guardian"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearnedFaceTemplate" ADD CONSTRAINT "LearnedFaceTemplate_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearnedFaceTemplate" ADD CONSTRAINT "LearnedFaceTemplate_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "Station"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearnedFaceTemplate" ADD CONSTRAINT "LearnedFaceTemplate_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "TimeEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearnedFaceTemplate" ADD CONSTRAINT "LearnedFaceTemplate_pickupId_fkey" FOREIGN KEY ("pickupId") REFERENCES "Pickup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearnedFaceTemplate" ADD CONSTRAINT "LearnedFaceTemplate_parametersVersion_fkey" FOREIGN KEY ("parametersVersion") REFERENCES "FaceParameters"("version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Arrival" ADD CONSTRAINT "Arrival_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Arrival" ADD CONSTRAINT "Arrival_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "Station"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Arrival" ADD CONSTRAINT "Arrival_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pickup" ADD CONSTRAINT "Pickup_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pickup" ADD CONSTRAINT "Pickup_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "Station"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pickup" ADD CONSTRAINT "Pickup_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pickup" ADD CONSTRAINT "Pickup_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "Guardian"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pickup" ADD CONSTRAINT "Pickup_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pickup" ADD CONSTRAINT "Pickup_pickupCodeId_fkey" FOREIGN KEY ("pickupCodeId") REFERENCES "PickupCode"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupPhoto" ADD CONSTRAINT "PickupPhoto_pickupId_fkey" FOREIGN KEY ("pickupId") REFERENCES "Pickup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "Guardian"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_pickupId_fkey" FOREIGN KEY ("pickupId") REFERENCES "Pickup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_pickupId_fkey" FOREIGN KEY ("pickupId") REFERENCES "Pickup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupCode" ADD CONSTRAINT "PickupCode_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupCode" ADD CONSTRAINT "PickupCode_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupCode" ADD CONSTRAINT "PickupCode_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "Guardian"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupCode" ADD CONSTRAINT "PickupCode_recipientDocumentTypeId_fkey" FOREIGN KEY ("recipientDocumentTypeId") REFERENCES "DocumentType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FaceParameters" ADD CONSTRAINT "FaceParameters_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportDownload" ADD CONSTRAINT "ReportDownload_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportDownload" ADD CONSTRAINT "ReportDownload_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_documentTypeId_fkey" FOREIGN KEY ("documentTypeId") REFERENCES "DocumentType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_documentTypeId_fkey" FOREIGN KEY ("documentTypeId") REFERENCES "DocumentType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media" ADD CONSTRAINT "media_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media" ADD CONSTRAINT "media_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media" ADD CONSTRAINT "media_station_id_fkey" FOREIGN KEY ("station_id") REFERENCES "Station"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "Guardian"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupReview" ADD CONSTRAINT "PickupReview_pickupId_fkey" FOREIGN KEY ("pickupId") REFERENCES "Pickup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupReview" ADD CONSTRAINT "PickupReview_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "Guardian"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupReview" ADD CONSTRAINT "PickupReview_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "Alert"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordReset" ADD CONSTRAINT "PasswordReset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchoolMessage" ADD CONSTRAINT "SchoolMessage_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchoolMessage" ADD CONSTRAINT "SchoolMessage_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchoolMessage" ADD CONSTRAINT "SchoolMessage_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchoolMessageRecipient" ADD CONSTRAINT "SchoolMessageRecipient_schoolMessageId_fkey" FOREIGN KEY ("schoolMessageId") REFERENCES "SchoolMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchoolMessageRecipient" ADD CONSTRAINT "SchoolMessageRecipient_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "Guardian"("id") ON DELETE CASCADE ON UPDATE CASCADE;
