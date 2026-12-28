import { Router } from 'express';
import * as controller from './arrival.controller.ts';
import { authenticate, authorize } from '../../middlewares/auth.ts';

const router = Router();

// The station works with a panel session of its school (same as POST /api/pickups/station).
router.use(authenticate, authorize('SUPERADMIN', 'APP_ADMIN', 'DOOR_STAFF'));

router.post('/station', controller.createFromStation);

export default router;
