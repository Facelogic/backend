import type { DataTypes, QueryInterface } from 'sequelize';

// Adds to "Schedule":
// - "days": ISO weekdays the schedule applies on (1 = Monday ... 7 = Sunday). Default Monday-Friday, which existing
//   schedules also get.
// - "startDate" / "endDate": both null = permanent schedule; both set = temporary schedule valid from startDate to
//   endDate (inclusive, Lima days). Once endDate has passed the app sets the schedule to status 0
//   (see scheduleService.expireTemporary).
export async function up(queryInterface: QueryInterface, Sequelize: typeof DataTypes) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.addColumn(
      'Schedule',
      'days',
      { type: Sequelize.ARRAY(Sequelize.SMALLINT), allowNull: false, defaultValue: [1, 2, 3, 4, 5] },
      { transaction },
    );
    await queryInterface.addColumn('Schedule', 'startDate', { type: Sequelize.DATEONLY, allowNull: true }, { transaction });
    await queryInterface.addColumn('Schedule', 'endDate', { type: Sequelize.DATEONLY, allowNull: true }, { transaction });
    await queryInterface.sequelize.query(
      `ALTER TABLE "Schedule"
         ADD CONSTRAINT "Schedule_days_check" CHECK (cardinality("days") > 0 AND "days" <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::SMALLINT[]),
         ADD CONSTRAINT "Schedule_dates_check" CHECK (("startDate" IS NULL) = ("endDate" IS NULL) AND ("startDate" IS NULL OR "startDate" <= "endDate"))`,
      { transaction },
    );
    await queryInterface.addIndex('Schedule', ['endDate'], { name: 'Schedule_endDate_idx', transaction });
  });
}

export async function down(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.removeIndex('Schedule', 'Schedule_endDate_idx', { transaction });
    await queryInterface.sequelize.query(
      'ALTER TABLE "Schedule" DROP CONSTRAINT IF EXISTS "Schedule_dates_check", DROP CONSTRAINT IF EXISTS "Schedule_days_check"',
      { transaction },
    );
    await queryInterface.removeColumn('Schedule', 'endDate', { transaction });
    await queryInterface.removeColumn('Schedule', 'startDate', { transaction });
    await queryInterface.removeColumn('Schedule', 'days', { transaction });
  });
}
