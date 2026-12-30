import { Router } from 'express';
import * as controller from './guardian-portal.controller.ts';
import * as studentController from './guardian-portal-student.controller.ts';
import * as appController from './guardian-portal-app.controller.ts';
import * as schoolMessageController from '../school-message/school-message.controller.ts';
import { authenticateGuardian } from '../../middlewares/auth.ts';
import * as faceParametersController from '../face-parameters/face-parameters.controller.ts';

// Parents' web. Its sessions (GUARDIAN users) are not accepted by the panel routes, and panel users can't log in here.
const router = Router();

// Public: registration with the invitation code emailed when the school registered the guardian.
router.post('/invitation/validate', controller.validateInvitation);
router.post('/account', controller.createAccount);

// Public: password recovery by email (link to <GUARDIAN_PORTAL_URL>/recuperar#token=...).
router.post('/password/forgot', controller.forgotPassword);
router.post('/password/validate', controller.validatePasswordReset);
router.post('/password/reset', controller.resetPassword);

router.post('/login', controller.login);
router.post('/logout', controller.logout);
router.get('/me', authenticateGuardian, controller.me);
router.put('/me', authenticateGuardian, controller.updateMe);
// Face recognition parameters (read only), needed by the app to compute the descriptors when enrolling a face. Same
// data as GET /api/face-parameters, which also accepts this portal's session.
router.get('/face-parameters', authenticateGuardian, faceParametersController.getLatest);
router.get('/face-parameters/:version', authenticateGuardian, faceParametersController.getByVersion);
// Own face enrollment (create or re-enroll).
router.put('/me/enrollment', authenticateGuardian, studentController.saveOwnEnrollment);

// Web Push: VAPID public key (public) and the subscriptions of the logged-in guardian's devices.
router.get('/push/public-key', appController.getPushPublicKey);
router.get('/push/subscriptions', authenticateGuardian, appController.listPushSubscriptions);
router.post('/push/subscriptions', authenticateGuardian, appController.subscribePush);
router.delete('/push/subscriptions', authenticateGuardian, appController.unsubscribePush);
router.post('/push/test', authenticateGuardian, appController.sendTestPush);

// Messages received (exit notices, unauthorized attempts, reminders). read-all before :id.
router.get('/notifications', authenticateGuardian, appController.listMessages);
router.put('/notifications/read-all', authenticateGuardian, appController.markAllMessagesRead);
router.put('/notifications/:id/read', authenticateGuardian, appController.markMessageRead);

// Messages written by the school (POST /api/school-messages) that the guardian received as a tutor.
router.get('/school-messages', authenticateGuardian, schoolMessageController.listReceived);
router.put('/school-messages/:id/read', authenticateGuardian, schoolMessageController.markRead);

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

// Pickup history (by pickup, or by day with the arrivals), unauthorized attempts (DENIED pickups, tutors only), the
// reminders of a day and the answer "Ya voy en camino" to today's.
router.get('/students/:studentId/history', authenticateGuardian, appController.listHistory);
router.get('/students/:studentId/history/days', authenticateGuardian, appController.listHistoryDays);
router.get('/students/:studentId/unauthorized-attempts', authenticateGuardian, appController.listUnauthorizedAttempts);
router.get('/students/:studentId/reminders', authenticateGuardian, appController.listReminders);
router.post('/students/:studentId/reminders/on-my-way', authenticateGuardian, appController.answerOnMyWay);

// Temporary pickup code for someone else when none of the authorized adults can go; list and revoke them.
router.get('/students/:studentId/pickup-codes', authenticateGuardian, studentController.listPickupCodes);
router.post('/students/:studentId/pickup-codes', authenticateGuardian, studentController.createPickupCode);
router.delete('/students/:studentId/pickup-codes/:codeId', authenticateGuardian, studentController.revokePickupCode);

export default router;
