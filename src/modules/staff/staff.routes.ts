import { Router } from 'express';
import * as controller from './staff.controller.ts';
import { authenticate, authorize } from '../../middlewares/auth.ts';

const router = Router();
const admins = authorize('SUPERADMIN', 'APP_ADMIN');

// SUPERADMIN sends schoolId; APP_ADMIN and DOOR_STAFF always get their own school (enforced in the service).
router.use(authenticate);

router.get('/', admins, controller.list);
router.post('/', admins, controller.create);
router.get('/simple', authorize('SUPERADMIN', 'APP_ADMIN', 'DOOR_STAFF'), controller.listSimple); // before '/:id'
router.get('/:id', admins, controller.get);
router.put('/:id', admins, controller.update);
router.delete('/:id', admins, controller.remove);

export default router;
