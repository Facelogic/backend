import type { QueryInterface } from 'sequelize';

// Face enrollment with descriptors. "FaceTemplate": one face descriptor per pose (FRONT / RIGHT / LEFT) of an
// enrollment, stored as REAL[] (float4, exactly 1024 values; no extension needed, and it converts to a pgvector
// column with a cast if it is ever needed), plus the capture quality the front measured. ON DELETE CASCADE: deleting the enrollment deletes its templates.
// "FaceEnrollment" gains the engine that produced the descriptors ("engineName"/"engineVersion", e.g. human 3.3.6)
// and the "FaceParameters" version used to capture them; nullable because rows enrolled before this have neither.
export async function up(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const run = (sql: string) => queryInterface.sequelize.query(sql, { transaction });

    await run(`DO $$ BEGIN
      CREATE TYPE "FacePose" AS ENUM ('FRONT', 'RIGHT', 'LEFT');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$`);

    await run('ALTER TABLE "FaceEnrollment" ADD COLUMN IF NOT EXISTS "engineName" VARCHAR(40)');
    await run('ALTER TABLE "FaceEnrollment" ADD COLUMN IF NOT EXISTS "engineVersion" VARCHAR(20)');
    await run('ALTER TABLE "FaceEnrollment" ADD COLUMN IF NOT EXISTS "parametersVersion" INTEGER');
    await run(`DO $$ BEGIN
      ALTER TABLE "FaceEnrollment" ADD CONSTRAINT "FaceEnrollment_parametersVersion_fkey" FOREIGN KEY ("parametersVersion")
        REFERENCES "FaceParameters"("version") ON DELETE RESTRICT ON UPDATE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
    await run('CREATE INDEX IF NOT EXISTS "FaceEnrollment_parametersVersion_idx" ON "FaceEnrollment"("parametersVersion")');

    await run(`CREATE TABLE IF NOT EXISTS "FaceTemplate" (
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
      CONSTRAINT "FaceTemplate_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "FaceTemplate_descriptor_check" CHECK (array_length("descriptor", 1) = 1024),
      CONSTRAINT "FaceTemplate_faceEnrollmentId_fkey" FOREIGN KEY ("faceEnrollmentId") REFERENCES "FaceEnrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE
    )`);
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "FaceTemplate_faceEnrollmentId_pose_key" ON "FaceTemplate"("faceEnrollmentId", "pose")');
  });
}

export async function down(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const run = (sql: string) => queryInterface.sequelize.query(sql, { transaction });
    await run('DROP TABLE IF EXISTS "FaceTemplate"');
    await run('DROP TYPE IF EXISTS "FacePose"');
    await run('DROP INDEX IF EXISTS "FaceEnrollment_parametersVersion_idx"');
    await run('ALTER TABLE "FaceEnrollment" DROP CONSTRAINT IF EXISTS "FaceEnrollment_parametersVersion_fkey"');
    await run('ALTER TABLE "FaceEnrollment" DROP COLUMN IF EXISTS "parametersVersion"');
    await run('ALTER TABLE "FaceEnrollment" DROP COLUMN IF EXISTS "engineVersion"');
    await run('ALTER TABLE "FaceEnrollment" DROP COLUMN IF EXISTS "engineName"');
  });
}
