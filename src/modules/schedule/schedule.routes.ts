import { Router } from 'express';
import * as controller from './schedule.controller.ts';
import { authenticate, authorize } from '../../middlewares/auth.ts';

const router = Router();

router.use(authenticate);
const superadmin = authorize('SUPERADMIN');

// SUPERADMIN must send ?schoolId=; the other roles get the schedules of their own school (enforced in the service).
router.get('/', authorize('SUPERADMIN', 'APP_ADMIN', 'DOOR_STAFF'), controller.list);
router.post('/bulk', superadmin, controller.bulkCreate);
router.post('/', superadmin, controller.create);

export default router;
