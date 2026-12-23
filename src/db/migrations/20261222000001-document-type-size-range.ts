import type { DataTypes, QueryInterface } from 'sequelize';

// The document number gets a length range instead of a fixed length: new "DocumentType"."minSize" and "size" becomes
// the maximum (DNI 8–8, Pasaporte 6–12; any other type keeps minSize = size, its current fixed length).
export async function up(queryInterface: QueryInterface, Sequelize: typeof DataTypes) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const run = (sql: string) => queryInterface.sequelize.query(sql, { transaction });
    await queryInterface.addColumn('DocumentType', 'minSize', { type: Sequelize.SMALLINT }, { transaction });
    await run(`UPDATE "DocumentType" SET "minSize" = CASE WHEN "name" = 'Pasaporte' THEN 6 ELSE "size" END`);
    await run(`ALTER TABLE "DocumentType" ALTER COLUMN "minSize" SET NOT NULL`);
    await run(`ALTER TABLE "DocumentType" ADD CONSTRAINT "DocumentType_minSize_check" CHECK ("minSize" > 0 AND "minSize" <= "size")`);
  });
}

export async function down(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.sequelize.query('ALTER TABLE "DocumentType" DROP CONSTRAINT IF EXISTS "DocumentType_minSize_check"', { transaction });
    await queryInterface.removeColumn('DocumentType', 'minSize', { transaction });
  });
}
