import type { DataTypes, QueryInterface } from 'sequelize';

// Adds "Station"."pinHash": scrypt hash (src/utils/password.ts) of the station's 6-digit PIN, used to log in to
// station events. The PIN itself is never stored. New stations get one generated on create; stations that existed
// before this migration have none (null) until a SUPERADMIN or the school's APP_ADMIN sets it.
export async function up(queryInterface: QueryInterface, Sequelize: typeof DataTypes) {
  await queryInterface.addColumn('Station', 'pinHash', { type: Sequelize.STRING(200), allowNull: true });
}

export async function down(queryInterface: QueryInterface) {
  await queryInterface.removeColumn('Station', 'pinHash');
}
