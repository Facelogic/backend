import { Router } from 'express';
import * as controller from './face-parameters.controller.ts';
import { authenticate, authorize } from '../../middlewares/auth.ts';

const router = Router();

// Face recognition parameters are managed from the provider console (SUPERADMIN); APP_ADMIN and DOOR_STAFF
// can only read them (DOOR_STAFF needs them to enroll faces).
router.use(authenticate);
const readers = authorize('SUPERADMIN', 'APP_ADMIN', 'DOOR_STAFF');
const superadmin = authorize('SUPERADMIN');

router.get('/', readers, controller.getLatest);
router.get('/:version', readers, controller.getByVersion);
router.post('/', superadmin, controller.create);
router.put('/:version', superadmin, controller.update);

export default router;
