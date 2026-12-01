import type { QueryInterface } from 'sequelize';

// "LearnedFaceTemplate": face descriptor captured while recognizing an enrolled person, saved with the attendance
// (staff) or the pickup (guardian) where it happened. Same descriptor storage as "FaceTemplate" (REAL[], 1024 values).
// Exactly one person and its matching event: staffId + attendanceId ("TimeEntry") or guardianId + pickupId.
// ON DELETE CASCADE from the enrollment: no biometric data is left once the person is no longer enrolled.
export async function up(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const run = (sql: string) => queryInterface.sequelize.query(sql, { transaction });

    await run(`CREATE TABLE IF NOT EXISTS "LearnedFaceTemplate" (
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
      CONSTRAINT "LearnedFaceTemplate_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "LearnedFaceTemplate_descriptor_check" CHECK (array_length("descriptor", 1) = 1024),
      CONSTRAINT "LearnedFaceTemplate_event_check" CHECK (
        ("staffId" IS NOT NULL AND "attendanceId" IS NOT NULL AND "guardianId" IS NULL AND "pickupId" IS NULL)
        OR ("guardianId" IS NOT NULL AND "pickupId" IS NOT NULL AND "staffId" IS NULL AND "attendanceId" IS NULL)
      ),
      CONSTRAINT "LearnedFaceTemplate_faceEnrollmentId_fkey" FOREIGN KEY ("faceEnrollmentId") REFERENCES "FaceEnrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "LearnedFaceTemplate_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff"("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "LearnedFaceTemplate_guardianId_fkey" FOREIGN KEY ("guardianId") REFERENCES "Guardian"("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "LearnedFaceTemplate_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
      CONSTRAINT "LearnedFaceTemplate_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "Station"("id") ON DELETE SET NULL ON UPDATE CASCADE,
      CONSTRAINT "LearnedFaceTemplate_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "TimeEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "LearnedFaceTemplate_pickupId_fkey" FOREIGN KEY ("pickupId") REFERENCES "Pickup"("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "LearnedFaceTemplate_parametersVersion_fkey" FOREIGN KEY ("parametersVersion") REFERENCES "FaceParameters"("version") ON DELETE RESTRICT ON UPDATE CASCADE
    )`);
    await run('CREATE INDEX IF NOT EXISTS "LearnedFaceTemplate_faceEnrollmentId_capturedAt_idx" ON "LearnedFaceTemplate"("faceEnrollmentId", "capturedAt")');
    for (const column of ['staffId', 'guardianId', 'schoolId', 'stationId', 'attendanceId', 'pickupId', 'parametersVersion']) {
      await run(`CREATE INDEX IF NOT EXISTS "LearnedFaceTemplate_${column}_idx" ON "LearnedFaceTemplate"("${column}")`);
    }
  });
}

export async function down(queryInterface: QueryInterface) {
  await queryInterface.sequelize.query('DROP TABLE IF EXISTS "LearnedFaceTemplate"');
}
