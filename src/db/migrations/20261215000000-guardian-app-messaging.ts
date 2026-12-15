import type { DataTypes, QueryInterface } from 'sequelize';

// Parents' app:
//   - "PushSubscription": Web Push subscriptions of each guardian (browser / installed PWA), used to send its messages.
//   - "Notification"."channel": channel the message went out through (WEB_PUSH), null if it couldn't be sent.
//   - "PickupReview": a guardian's answer to "¿lo reconoces?" about a pickup (confirmed or disputed), one per guardian.
//   - "PasswordReset": password recovery links (only their hash is stored).
//   Existing EXIT notices answered from the parents' web ("Notification"."response") are copied to "PickupReview".
export async function up(queryInterface: QueryInterface, Sequelize: typeof DataTypes) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const run = (sql: string) => queryInterface.sequelize.query(sql, { transaction });
    const now = { type: Sequelize.DATE(3), allowNull: false, defaultValue: Sequelize.NOW };

    await queryInterface.createTable('PushSubscription', {
      id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      guardianId: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'Guardian', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      endpoint: { type: Sequelize.STRING(1000), allowNull: false },
      p256dh: { type: Sequelize.STRING(200), allowNull: false },
      auth: { type: Sequelize.STRING(100), allowNull: false },
      userAgent: { type: Sequelize.STRING(300) },
      createdAt: now,
      lastSuccessAt: { type: Sequelize.DATE(3) },
    }, { transaction });
    await queryInterface.addIndex('PushSubscription', ['endpoint'], { name: 'PushSubscription_endpoint_key', unique: true, transaction });
    await queryInterface.addIndex('PushSubscription', ['guardianId'], { name: 'PushSubscription_guardianId_idx', transaction });

    await queryInterface.createTable('PickupReview', {
      id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      pickupId: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'Pickup', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      guardianId: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'Guardian', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      authorized: { type: Sequelize.BOOLEAN, allowNull: false },
      note: { type: Sequelize.STRING(150) },
      alertId: {
        type: Sequelize.UUID,
        references: { model: 'Alert', key: 'id' },
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      createdAt: now,
      updatedAt: { type: Sequelize.DATE(3), allowNull: false },
    }, { transaction });
    await queryInterface.addIndex('PickupReview', ['pickupId', 'guardianId'], {
      name: 'PickupReview_pickupId_guardianId_key',
      unique: true,
      transaction,
    });

    await queryInterface.createTable('PasswordReset', {
      id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      userId: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'User', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      tokenHash: { type: Sequelize.CHAR(64), allowNull: false },
      createdAt: now,
      expiresAt: { type: Sequelize.DATE(3), allowNull: false },
      usedAt: { type: Sequelize.DATE(3) },
    }, { transaction });
    await queryInterface.addIndex('PasswordReset', ['tokenHash'], { name: 'PasswordReset_tokenHash_key', unique: true, transaction });
    await queryInterface.addIndex('PasswordReset', ['userId'], { name: 'PasswordReset_userId_idx', transaction });

    const notification = await queryInterface.describeTable('Notification');
    if (!('channel' in notification)) {
      await queryInterface.addColumn('Notification', 'channel', { type: Sequelize.STRING(20) }, { transaction });
    }
    await queryInterface.addIndex('Notification', ['guardianId', 'sentAt'], { name: 'Notification_guardianId_sentAt_idx', transaction });

    await run(`INSERT INTO "PickupReview" ("id", "pickupId", "guardianId", "authorized", "createdAt", "updatedAt")
               SELECT DISTINCT ON (n."pickupId", n."guardianId") gen_random_uuid(), n."pickupId", n."guardianId",
                      n."response" = 'CONFIRMED', n."respondedAt", n."respondedAt"
                 FROM "Notification" n
                WHERE n."pickupId" IS NOT NULL AND n."response" IN ('CONFIRMED', 'DISPUTED') AND n."respondedAt" IS NOT NULL
                ORDER BY n."pickupId", n."guardianId", n."respondedAt" DESC
               ON CONFLICT DO NOTHING`);
  });
}

export async function down(queryInterface: QueryInterface) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.removeIndex('Notification', 'Notification_guardianId_sentAt_idx', { transaction });
    await queryInterface.removeColumn('Notification', 'channel', { transaction });
    await queryInterface.dropTable('PasswordReset', { transaction });
    await queryInterface.dropTable('PickupReview', { transaction });
    await queryInterface.dropTable('PushSubscription', { transaction });
  });
}
