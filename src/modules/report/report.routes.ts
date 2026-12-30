import { Router } from 'express';
import * as controller from './report.controller.ts';
import { authenticate, authorize } from '../../middlewares/auth.ts';

const router = Router();

// APP_ADMIN and DOOR_STAFF get their own school; a SUPERADMIN must send ?schoolId= (enforced in the service).
router.use(authenticate, authorize('SUPERADMIN', 'APP_ADMIN', 'DOOR_STAFF'));

router.get('/preview', controller.preview);
router.get('/export', controller.exportReport);

export default router;
