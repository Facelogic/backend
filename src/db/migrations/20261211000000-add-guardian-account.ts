import type { DataTypes, QueryInterface } from 'sequelize';

// Account of a guardian (tutor / authorized adult) for the parents' web:
//   - "Guardian"."email": where the invitation code is sent (required by the API for new guardians; legacy rows have none).
//   - "Guardian"."invitationCodeHash" / "invitationExpiresAt" / "invitationFailedAttempts": pending invitation code
//     (only its SHA-256 is stored), valid 3 days, discarded after too many wrong attempts.
//   - "Guardian"."userId": the "User" created from the guardian once it accepts the invitation (one account per guardian).
//   - "Role" GUARDIAN: role of those users; they can only log in to the parents' web.
export async function up(queryInterface: QueryInterface, Sequelize: typeof DataTypes) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const run = (sql: string) => queryInterface.sequelize.query(sql, { transaction });
    const columns = await queryInterface.describeTable('Guardian');

    if (!('email' in columns)) {
      await queryInterface.addColumn('Guardian', 'email', { type: Sequelize.STRING(160), allowNull: true }, { transaction });
    }
    if (!('userId' in columns)) {
      await queryInterface.addColumn(
        'Guardian',
        'userId',
        {
          type: Sequelize.UUID,
          allowNull: true,
          references: { model: 'User', key: 'id' },
          onDelete: 'SET NULL',
          onUpdate: 'CASCADE',
        },
        { transaction },
      );
    }
    if (!('invitationCodeHash' in columns)) {
      await queryInterface.addColumn('Guardian', 'invitationCodeHash', { type: Sequelize.CHAR(64), allowNull: true }, { transaction });
    }
    if (!('invitationExpiresAt' in columns)) {
      await queryInterface.addColumn('Guardian', 'invitationExpiresAt', { type: Sequelize.DATE(3), allowNull: true }, { transaction });
    }
    if (!('invitationFailedAttempts' in columns)) {
      await queryInterface.addColumn(
        'Guardian',
        'invitationFailedAttempts',
        { type: Sequelize.SMALLINT, allowNull: false, defaultValue: 0 },
        { transaction },
      );
    }
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "Guardian_userId_key" ON "Guardian"("userId")');

    await run(`INSERT INTO "Role" ("id", "name", "code", "status", "createdAt", "updatedAt")
               VALUES (gen_random_uuid(), 'Tutor', 'GUARDIAN', 1, NOW(), NOW())
               ON CONFLICT ("code") DO NOTHING`);
  });
}

export async function down(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const run = (sql: string) => queryInterface.sequelize.query(sql, { transaction });
    await run('DROP INDEX IF EXISTS "Guardian_userId_key"');
    await queryInterface.removeColumn('Guardian', 'invitationFailedAttempts', { transaction });
    await queryInterface.removeColumn('Guardian', 'invitationExpiresAt', { transaction });
    await queryInterface.removeColumn('Guardian', 'invitationCodeHash', { transaction });
    await queryInterface.removeColumn('Guardian', 'userId', { transaction });
    await queryInterface.removeColumn('Guardian', 'email', { transaction });
    // Fails while GUARDIAN users exist ("User"."roleId" is ON DELETE RESTRICT): delete them first.
    await run(`DELETE FROM "Role" WHERE "code" = 'GUARDIAN'`);
  });
}
