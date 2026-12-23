import { Router } from 'express';
import * as controller from './pickup.controller.ts';
import { authenticate, authorize } from '../../middlewares/auth.ts';

const router = Router();

// SUPERADMIN sees every school; APP_ADMIN and DOOR_STAFF only their own (enforced in the service).
router.use(authenticate, authorize('SUPERADMIN', 'APP_ADMIN', 'DOOR_STAFF'));

router.get('/', controller.list);
// Students that arrived today, whose exit time passed and that have no pickup yet (?schoolId= for SUPERADMIN).
router.get('/uncollected', controller.uncollected);
// JSON, or multipart/form-data with a `photo` file.
router.post('/', controller.create);
router.post('/station', controller.createFromStation); // authorized by face recognition, with its template
// Checks a temporary pickup code (read-only; the pickup with method CODE uses it up).
router.post('/code/validate', controller.checkCode);

export default router;
