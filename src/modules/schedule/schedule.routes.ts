import { Router } from 'express';
import * as controller from './schedule.controller.ts';
import { authenticate, authorize } from '../../middlewares/auth.ts';

const router = Router();

router.use(authenticate);
const manager = authorize('SUPERADMIN', 'APP_ADMIN');

// SUPERADMIN must send the schoolId (query or body); APP_ADMIN / DOOR_STAFF work on their own school
// (enforced in the service).
router.get('/', authorize('SUPERADMIN', 'APP_ADMIN', 'DOOR_STAFF'), controller.list);
router.get('/simple', authorize('SUPERADMIN', 'APP_ADMIN', 'DOOR_STAFF'), controller.listSimple);
router.get('/:id', authorize('SUPERADMIN', 'APP_ADMIN', 'DOOR_STAFF'), controller.get);
router.post('/bulk', manager, controller.bulkCreate);
router.post('/', manager, controller.create);
router.put('/:id', manager, controller.update);
router.patch('/:id/status', manager, controller.changeStatus);
router.delete('/:id', manager, controller.remove);

export default router;
