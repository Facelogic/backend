import { Router } from 'express';
import * as controller from './document-type.controller.ts';
import { authenticateAny } from '../../middlewares/auth.ts';

const router = Router();

// Shared by the panel and the parents' web (the guardian's own document and pickup recipients' documents).
router.get('/', authenticateAny, controller.list);

export default router;
