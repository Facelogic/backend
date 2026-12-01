import { Router } from 'express';
import * as controller from './dashboard.controller.ts';
import { authenticate, authorize } from '../../middlewares/auth.ts';

const router = Router();

router.use(authenticate);
const superadmin = authorize('SUPERADMIN');

// Provider console (superadmin).
router.get('/school-summary', superadmin, controller.schoolSummary);
router.get('/user-summary', superadmin, controller.userSummary);
router.get('/station-summary', superadmin, controller.stationSummary);

// School day: SUPERADMIN sees every school (or ?schoolId=); the other roles only their own (enforced in the service).
router.get('/pickup-summary', authorize('SUPERADMIN', 'APP_ADMIN', 'DOOR_STAFF'), controller.pickupSummary);

// Staff attendance of one school: SUPERADMIN must send ?schoolId=; the other roles get their own.
router.get('/attendance-summary', authorize('SUPERADMIN', 'APP_ADMIN', 'DOOR_STAFF'), controller.attendanceSummary);

export default router;
