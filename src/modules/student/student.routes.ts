import { Router } from 'express';
import * as controller from './student.controller.ts';
import * as guardianController from './student-guardian.controller.ts';
import { authenticate, authorize } from '../../middlewares/auth.ts';

const router = Router();

// SUPERADMIN manages every school; APP_ADMIN only its own (enforced in the service).
router.use(authenticate, authorize('SUPERADMIN', 'APP_ADMIN'));

router.get('/', controller.list);
router.get('/export', controller.exportAll); // before '/:id'
router.get('/:id', controller.get);
router.post('/bulk', controller.bulkCreate); // import from plantilla-alumnos.xlsx
router.post('/', controller.create);
router.put('/:id', controller.update);
router.delete('/:id', controller.remove);

// Tutors and authorized adults of a student.
router.get('/:id/guardians', guardianController.list);
router.post('/:id/guardians', guardianController.create);
router.put('/:id/guardians/:guardianId', guardianController.update);
router.delete('/:id/guardians/:guardianId', guardianController.remove);

export default router;
