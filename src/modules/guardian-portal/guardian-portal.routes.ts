import { Router } from 'express';
import * as controller from './guardian-portal.controller.ts';
import { authenticateGuardian } from '../../middlewares/auth.ts';

// Parents' web. Its sessions (GUARDIAN users) are not accepted by the panel routes, and panel users can't log in here.
const router = Router();

// Public: registration with the invitation code emailed when the school registered the guardian.
router.post('/invitation/validate', controller.validateInvitation);
router.post('/account', controller.createAccount);

router.post('/login', controller.login);
router.post('/logout', controller.logout);
router.get('/me', authenticateGuardian, controller.me);
router.put('/me', authenticateGuardian, controller.updateMe);

// The guardian's children and, for those it is tutor of, the adults who can pick them up.
router.get('/students', authenticateGuardian, controller.listStudents);
router.get('/students/:studentId/guardians', authenticateGuardian, controller.listStudentGuardians);
router.post('/students/:studentId/guardians', authenticateGuardian, controller.addStudentGuardian);
router.delete('/students/:studentId/guardians/:guardianId', authenticateGuardian, controller.removeStudentGuardian);

export default router;
