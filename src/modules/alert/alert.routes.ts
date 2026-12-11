import { Router } from 'express';
import * as controller from './alert.controller.ts';
import { authenticate, authorize } from '../../middlewares/auth.ts';

const router = Router();

// SUPERADMIN sees every school; APP_ADMIN only its own (enforced in the service).
router.use(authenticate, authorize('SUPERADMIN', 'APP_ADMIN'));

router.get('/', controller.list);
router.put('/:id/resolve', controller.resolve);

export default router;
