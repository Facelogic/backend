import { Router } from 'express';
import * as controller from './face-parameters.controller.ts';
import { authenticate, authenticateAny, authorize } from '../../middlewares/auth.ts';

const router = Router();

// Face recognition parameters are managed from the provider console (SUPERADMIN); APP_ADMIN, DOOR_STAFF and the
// guardians (parents' web, with its own session) can only read them: they need them to enroll faces.
const readers = authorize('SUPERADMIN', 'APP_ADMIN', 'DOOR_STAFF', 'GUARDIAN');
const superadmin = authorize('SUPERADMIN');

router.get('/', authenticateAny, readers, controller.getLatest);
router.get('/:version', authenticateAny, readers, controller.getByVersion);
router.post('/', authenticate, superadmin, controller.create);
router.put('/:version', authenticate, superadmin, controller.update);

export default router;
