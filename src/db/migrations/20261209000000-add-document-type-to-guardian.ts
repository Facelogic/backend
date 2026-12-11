import type { DataTypes, QueryInterface } from 'sequelize';

// "Guardian"."nationalId" (CHAR(8), DNI only) becomes "document" VARCHAR(12) + "documentTypeId" (DNI, Pasaporte, ...),
// like "Student" and "User". Both are required: the document identifies the person in the school. Existing values
// were DNIs. The unique (schoolId, document) index replaces (schoolId, nationalId).
export async function up(queryInterface: QueryInterface, Sequelize: typeof DataTypes) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const run = (sql: string) => queryInterface.sequelize.query(sql, { transaction });
    const columns = await queryInterface.describeTable('Guardian');

    if ('nationalId' in columns) {
      await queryInterface.renameColumn('Guardian', 'nationalId', 'document', { transaction });
      // CHAR(8) pads with spaces; trim them when widening to VARCHAR.
      await run('ALTER TABLE "Guardian" ALTER COLUMN "document" TYPE VARCHAR(12) USING TRIM("document")');
    }

    if (!('documentTypeId' in columns)) {
      await queryInterface.addColumn(
        'Guardian',
        'documentTypeId',
        {
          type: Sequelize.UUID,
          allowNull: true,
          references: { model: 'DocumentType', key: 'id' },
          onDelete: 'RESTRICT',
          onUpdate: 'CASCADE',
        },
        { transaction },
      );
    }
    // Legacy values were DNIs.
    await run(`UPDATE "Guardian" SET "documentTypeId" = (SELECT "id" FROM "DocumentType" WHERE "name" = 'DNI' LIMIT 1)
               WHERE "documentTypeId" IS NULL`);
    await run('ALTER TABLE "Guardian" ALTER COLUMN "documentTypeId" SET NOT NULL');

    await run('DROP INDEX IF EXISTS "Guardian_schoolId_nationalId_key"');
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "Guardian_schoolId_document_key" ON "Guardian"("schoolId", "document")');
    await run('CREATE INDEX IF NOT EXISTS "Guardian_documentTypeId_idx" ON "Guardian"("documentTypeId")');
  });
}

export async function down(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const run = (sql: string) => queryInterface.sequelize.query(sql, { transaction });
    await run('DROP INDEX IF EXISTS "Guardian_documentTypeId_idx"');
    await run('DROP INDEX IF EXISTS "Guardian_schoolId_document_key"');
    await queryInterface.removeColumn('Guardian', 'documentTypeId', { transaction });
    // Documents longer than 8 characters (Pasaporte, CE) don't fit back in CHAR(8): keep their first 8 characters.
    await run('ALTER TABLE "Guardian" ALTER COLUMN "document" TYPE CHAR(8) USING LEFT("document", 8)');
    await queryInterface.renameColumn('Guardian', 'document', 'nationalId', { transaction });
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "Guardian_schoolId_nationalId_key" ON "Guardian"("schoolId", "nationalId")');
  });
}
