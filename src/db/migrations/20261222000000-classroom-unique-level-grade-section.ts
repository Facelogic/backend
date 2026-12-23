import type { QueryInterface } from 'sequelize';

// One classroom per level, grade and section in each school: unique index on
// ("schoolId", "level", lower(trim("grade")), lower(trim("section"))), so "5.° qa" and "5.° QA " are the same classroom.
// Fails (listing them) while duplicated classrooms exist: rename or delete them first.
export async function up(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const [duplicates] = await queryInterface.sequelize.query(
      `SELECT "schoolId", "level", MIN("grade") AS "grade", MIN("section") AS "section", COUNT(*)::int AS "count",
              string_agg("name", ', ' ORDER BY "name") AS "names"
         FROM "Classroom"
        GROUP BY "schoolId", "level", lower(trim("grade")), lower(trim("section"))
       HAVING COUNT(*) > 1`,
      { transaction },
    ) as [{ schoolId: string; level: string; grade: string; section: string; count: number; names: string }[], unknown];
    if (duplicates.length) {
      const list = duplicates.map((d) => `colegio ${d.schoolId}, ${d.level} ${d.grade} ${d.section}: ${d.names}`).join('; ');
      throw new Error(`Hay aulas con el mismo nivel, grado y sección; renómbralas o elimínalas antes de migrar: ${list}`);
    }
    await queryInterface.sequelize.query(
      `CREATE UNIQUE INDEX "Classroom_schoolId_level_grade_section_key"
           ON "Classroom"("schoolId", "level", lower(trim("grade")), lower(trim("section")))`,
      { transaction },
    );
  });
}

export async function down(queryInterface: QueryInterface) {
  await queryInterface.sequelize.query('DROP INDEX IF EXISTS "Classroom_schoolId_level_grade_section_key"');
}
