import { Router } from 'express';
import * as controller from './internal.controller.ts';

// Scheduled tasks (vercel.json), called by Vercel with `Authorization: Bearer <CRON_SECRET>`. No user session.
const router = Router();

router.use(controller.requireCronSecret);

router.post('/pickup-reminders', controller.sendPickupReminders);

export default router;
