import { Router } from 'express';
import * as controller from './guardian-portal.controller.ts';
import * as studentController from './guardian-portal-student.controller.ts';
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
// Own face enrollment (create or re-enroll).
router.put('/me/enrollment', authenticateGuardian, studentController.saveOwnEnrollment);

// The guardian's children and, for those it is tutor of, the adults who can pick them up.
router.get('/students', authenticateGuardian, controller.listStudents);
router.get('/students/:studentId/guardians', authenticateGuardian, controller.listStudentGuardians);
router.post('/students/:studentId/guardians', authenticateGuardian, controller.addStudentGuardian);
router.delete('/students/:studentId/guardians/:guardianId', authenticateGuardian, controller.removeStudentGuardian);
router.put('/students/:studentId/guardians/:guardianId/enrollment', authenticateGuardian, studentController.saveGuardianEnrollment);

// Today's status of a student, the detail of its pickup, and confirming or disputing who picked it up.
router.get('/students/:studentId/status', authenticateGuardian, studentController.getStatus);
router.get('/students/:studentId/status/detail', authenticateGuardian, studentController.getStatusDetail);
router.post('/students/:studentId/pickups/:pickupId/rectify', authenticateGuardian, studentController.rectifyPickup);

// Temporary pickup code (12 h) for someone else when none of the authorized adults can go.
router.post('/students/:studentId/pickup-codes', authenticateGuardian, studentController.createPickupCode);

export default router;
