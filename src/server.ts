import app from './app.ts';
import config from './config/index.ts';
import { sequelize } from './db/models/index.ts';
import { expireTemporary } from './modules/schedule/schedule.service.ts';
import { sendDueReminders } from './modules/pickup-reminder/pickup-reminder.service.ts';

// Temporary schedules whose endDate has passed are set to INACTIVE. The schedule and school reads also do it for
// the school they load, so this is only a sweep for long-running deployments (serverless ones rely on the reads).
const EXPIRE_SCHEDULES_EVERY_MS = 60 * 60 * 1000;
function expireSchedules() {
  expireTemporary().catch((err) => console.error('Failed to expire temporary schedules:', err));
}

// Reminders to the guardians of students not picked up after a schedule's pickup window (see pickup-reminder.service).
// Checked every minute; the reminders already sent are stored, so a missed tick only delays them.
const SEND_REMINDERS_EVERY_MS = 60 * 1000;
function sendReminders() {
  sendDueReminders().catch((err) => console.error('Failed to send pickup reminders:', err));
}

async function start() {
  await sequelize.authenticate();
  const server = app.listen(config.port, () => console.log(`API listening on http://localhost:${config.port}`));
  expireSchedules();
  const expireTimer = setInterval(expireSchedules, EXPIRE_SCHEDULES_EVERY_MS);
  expireTimer.unref();
  sendReminders();
  const reminderTimer = setInterval(sendReminders, SEND_REMINDERS_EVERY_MS);
  reminderTimer.unref();

  const shutdown = () => {
    clearInterval(expireTimer);
    clearInterval(reminderTimer);
    server.close(async () => {
      await sequelize.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
