import type { QueryInterface } from 'sequelize';

// "Schedule"."level" also accepts ALL: a schedule for every level, which can be linked to any classroom of its school.
export async function up(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.sequelize.query('ALTER TABLE "Schedule" DROP CONSTRAINT IF EXISTS "Schedule_level_check"', { transaction });
    await queryInterface.sequelize.query(
      `ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_level_check" CHECK ("level" IN ('PRESCHOOL', 'PRIMARY', 'SECONDARY', 'ALL'))`,
      { transaction },
    );
  });
}

// Fails while there are ALL schedules (the old constraint rejects them): change their level first.
export async function down(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.sequelize.query('ALTER TABLE "Schedule" DROP CONSTRAINT IF EXISTS "Schedule_level_check"', { transaction });
    await queryInterface.sequelize.query(
      `ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_level_check" CHECK ("level" IN ('PRESCHOOL', 'PRIMARY', 'SECONDARY'))`,
      { transaction },
    );
  });
}
