import type { DataTypes, QueryInterface } from 'sequelize';

// Adds "SchoolSettings"."pickupTime": minutes after a schedule's endTime during which students are picked up
// (default 30, 0-720). While that window is open the schedule shows as IN_PROGRESS and can't be changed or deleted
// (see scheduleService.isInProgress).
export async function up(queryInterface: QueryInterface, Sequelize: typeof DataTypes) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.addColumn(
      'SchoolSettings',
      'pickupTime',
      { type: Sequelize.INTEGER, allowNull: false, defaultValue: 30 },
      { transaction },
    );
    await queryInterface.sequelize.query(
      'ALTER TABLE "SchoolSettings" ADD CONSTRAINT "SchoolSettings_pickupTime_check" CHECK ("pickupTime" BETWEEN 0 AND 720)',
      { transaction },
    );
  });
}

export async function down(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.sequelize.query(
      'ALTER TABLE "SchoolSettings" DROP CONSTRAINT IF EXISTS "SchoolSettings_pickupTime_check"',
      { transaction },
    );
    await queryInterface.removeColumn('SchoolSettings', 'pickupTime', { transaction });
  });
}
