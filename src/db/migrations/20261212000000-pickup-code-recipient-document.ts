import type { DataTypes, QueryInterface } from 'sequelize';

// Temporary pickup codes (created by a guardian from the parents' web when none of the authorized adults can pick the
// student up): "PickupCode"."recipientNationalId" (CHAR(8), DNI only) becomes "recipientDocument" VARCHAR(12) +
// "recipientDocumentTypeId" (DNI, Pasaporte, ...), like "Guardian". Existing values were DNIs.
export async function up(queryInterface: QueryInterface, Sequelize: typeof DataTypes) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const run = (sql: string) => queryInterface.sequelize.query(sql, { transaction });
    const columns = await queryInterface.describeTable('PickupCode');

    if ('recipientNationalId' in columns) {
      await queryInterface.renameColumn('PickupCode', 'recipientNationalId', 'recipientDocument', { transaction });
      await run('ALTER TABLE "PickupCode" ALTER COLUMN "recipientDocument" TYPE VARCHAR(12) USING TRIM("recipientDocument")');
    }
    if (!('recipientDocumentTypeId' in columns)) {
      await queryInterface.addColumn(
        'PickupCode',
        'recipientDocumentTypeId',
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
    await run(`UPDATE "PickupCode" SET "recipientDocumentTypeId" = (SELECT "id" FROM "DocumentType" WHERE "name" = 'DNI' LIMIT 1)
               WHERE "recipientDocumentTypeId" IS NULL`);
    await run('ALTER TABLE "PickupCode" ALTER COLUMN "recipientDocumentTypeId" SET NOT NULL');
  });
}

export async function down(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const run = (sql: string) => queryInterface.sequelize.query(sql, { transaction });
    await queryInterface.removeColumn('PickupCode', 'recipientDocumentTypeId', { transaction });
    await run('ALTER TABLE "PickupCode" ALTER COLUMN "recipientDocument" TYPE CHAR(8) USING LEFT("recipientDocument", 8)');
    await queryInterface.renameColumn('PickupCode', 'recipientDocument', 'recipientNationalId', { transaction });
  });
}
