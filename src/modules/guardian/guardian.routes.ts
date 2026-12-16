import { Router } from 'express';
import * as controller from './guardian.controller.ts';
import { authenticate, authorize } from '../../middlewares/auth.ts';

const router = Router();

// Guardians (tutors / authorized adults) as persons, outside of a student. SUPERADMIN manages every school;
// APP_ADMIN only its own (enforced in the service).
router.use(authenticate, authorize('SUPERADMIN', 'APP_ADMIN'));

router.get('/search', controller.search); // ?document=4567 (prefix, at least 3 characters)
router.put('/:id', controller.update);
router.post('/:id/invitation', controller.resendInvitation);

export default router;
