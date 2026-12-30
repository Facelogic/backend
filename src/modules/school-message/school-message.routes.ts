import { Router } from 'express';
import * as controller from './school-message.controller.ts';
import { authenticate, authorize } from '../../middlewares/auth.ts';

const router = Router();

// Only the school's administrator writes to the families; the school is always the one of the session.
router.use(authenticate, authorize('APP_ADMIN'));

router.get('/', controller.list);
router.post('/', controller.create);
router.delete('/:id', controller.remove);

export default router;
