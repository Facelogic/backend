import type { DataTypes, QueryInterface } from 'sequelize';

// Messages the school writes to the families (POST /api/school-messages):
//   - "SchoolMessage": title, body and audience ("classroomId" null = all the school). Deleting a classroom deletes its
//     messages: with SET NULL they would become messages to all the school.
//   - "SchoolMessageRecipient": tutors that received each message (fixed when it is sent) and when they read it.
export async function up(queryInterface: QueryInterface, Sequelize: typeof DataTypes) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const foreignKey = (model: string, onDelete: string) => ({
      type: Sequelize.UUID,
      references: { model, key: 'id' },
      onDelete,
      onUpdate: 'CASCADE',
    });

    await queryInterface.createTable('SchoolMessage', {
      id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      schoolId: { ...foreignKey('School', 'RESTRICT'), allowNull: false },
      classroomId: foreignKey('Classroom', 'CASCADE'),
      title: { type: Sequelize.STRING(100), allowNull: false },
      body: { type: Sequelize.STRING(2000), allowNull: false },
      sentById: foreignKey('User', 'SET NULL'),
      sentAt: { type: Sequelize.DATE(3), allowNull: false, defaultValue: Sequelize.NOW },
    }, { transaction });
    await queryInterface.addIndex('SchoolMessage', ['schoolId', 'sentAt'], { name: 'SchoolMessage_schoolId_sentAt_idx', transaction });

    await queryInterface.createTable('SchoolMessageRecipient', {
      schoolMessageId: { ...foreignKey('SchoolMessage', 'CASCADE'), primaryKey: true, allowNull: false },
      guardianId: { ...foreignKey('Guardian', 'CASCADE'), primaryKey: true, allowNull: false },
      readAt: { type: Sequelize.DATE(3) },
    }, { transaction });
    await queryInterface.addIndex('SchoolMessageRecipient', ['guardianId'], { name: 'SchoolMessageRecipient_guardianId_idx', transaction });
  });
}

export async function down(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.dropTable('SchoolMessageRecipient', { transaction });
    await queryInterface.dropTable('SchoolMessage', { transaction });
  });
}
