import type { QueryInterface } from 'sequelize';

// Staff without access to the console (e.g. a teacher that only clocks in at the station):
//   - "Role" STAFF: role of those users; they can't log in anywhere and get no invitation.
//   - "User"."email" becomes optional (only required for users with access; the unique index allows many NULLs).
export async function up(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const run = (sql: string) => queryInterface.sequelize.query(sql, { transaction });
    await run(`ALTER TABLE "User" ALTER COLUMN "email" DROP NOT NULL`);
    await run(`INSERT INTO "Role" ("id", "name", "code", "status", "createdAt", "updatedAt")
               VALUES (gen_random_uuid(), 'Personal sin acceso', 'STAFF', 1, NOW(), NOW())
               ON CONFLICT ("code") DO NOTHING`);
  });
}

export async function down(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const run = (sql: string) => queryInterface.sequelize.query(sql, { transaction });
    // Fails while STAFF users exist ("User"."roleId" is ON DELETE RESTRICT) or users without email: fix them first.
    await run(`DELETE FROM "Role" WHERE "code" = 'STAFF'`);
    await run(`ALTER TABLE "User" ALTER COLUMN "email" SET NOT NULL`);
  });
}
