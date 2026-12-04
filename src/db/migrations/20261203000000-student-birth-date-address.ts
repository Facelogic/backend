import type { DataTypes, QueryInterface } from 'sequelize';

// "Student": drops "grade" and "section" (they come from its classroom, "Student"."classroomId") and adds
// "birthDate" (the age is computed from it) and "address". Before dropping them, students without a classroom are
// linked to the classroom of their school with the same level, grade and section, when there is one.
// The columns stay nullable for legacy rows; the API requires them when creating a student.
export async function up(queryInterface: QueryInterface, Sequelize: typeof DataTypes) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const columns = await queryInterface.describeTable('Student');

    if ('grade' in columns && 'section' in columns) {
      await queryInterface.sequelize.query(
        `UPDATE "Student" s SET "classroomId" = c."id"
           FROM "Classroom" c
          WHERE s."classroomId" IS NULL AND c."schoolId" = s."schoolId" AND c."level" = s."level"
            AND c."grade" = s."grade" AND c."section" = COALESCE(s."section", '')`,
        { transaction },
      );
    }
    if ('grade' in columns) await queryInterface.removeColumn('Student', 'grade', { transaction });
    if ('section' in columns) await queryInterface.removeColumn('Student', 'section', { transaction });
    if (!('birthDate' in columns)) {
      await queryInterface.addColumn('Student', 'birthDate', { type: Sequelize.DATEONLY, allowNull: true }, { transaction });
    }
    if (!('address' in columns)) {
      await queryInterface.addColumn('Student', 'address', { type: Sequelize.STRING(200), allowNull: true }, { transaction });
    }
  });
}

export async function down(queryInterface: QueryInterface, Sequelize: typeof DataTypes) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.removeColumn('Student', 'address', { transaction });
    await queryInterface.removeColumn('Student', 'birthDate', { transaction });
    await queryInterface.addColumn('Student', 'grade', { type: Sequelize.STRING(20), allowNull: true }, { transaction });
    await queryInterface.addColumn('Student', 'section', { type: Sequelize.STRING(10), allowNull: true }, { transaction });
    // Restore them from the classroom; students without one get an empty grade.
    await queryInterface.sequelize.query(
      `UPDATE "Student" s SET "grade" = c."grade", "section" = c."section" FROM "Classroom" c WHERE c."id" = s."classroomId"`,
      { transaction },
    );
    await queryInterface.sequelize.query(`UPDATE "Student" SET "grade" = '' WHERE "grade" IS NULL`, { transaction });
    await queryInterface.changeColumn('Student', 'grade', { type: Sequelize.STRING(20), allowNull: false }, { transaction });
  });
}
