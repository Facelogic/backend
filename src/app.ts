import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import formData from 'express-form-data';
import helmet from 'helmet';
import morgan from 'morgan';
import os from 'os';
import config from './config/index.ts';
import openapi from './docs/openapi.ts';
import swaggerUiRouter from './docs/swagger-ui.ts';
import errorHandler from './middlewares/error-handler.ts';
import authRoutes from './modules/auth/auth.routes.ts';
import documentTypeRoutes from './modules/document-type/document-type.routes.ts';
import mediaRoutes from './modules/media/media.routes.ts';
import menuRoutes from './modules/menu/menu.routes.ts';
import schoolRoutes from './modules/school/school.routes.ts';
import userRoutes from './modules/user/user.routes.ts';
import scheduleRoutes from './modules/schedule/schedule.routes.ts';
import roleRoutes from './modules/role/role.routes.ts';
import dashboardRoutes from './modules/dashboard/dashboard.routes.ts';
import stationRoutes from './modules/station/station.routes.ts';
import studentRoutes from './modules/student/student.routes.ts';
import shiftRoutes from './modules/shift/shift.routes.ts';
import faceParametersRoutes from './modules/face-parameters/face-parameters.routes.ts';
import schoolSettingsRoutes from './modules/school-settings/school-settings.routes.ts';
import pickupRoutes from './modules/pickup/pickup.routes.ts';
import attendanceRoutes from './modules/attendance/attendance.routes.ts';
import staffRoutes from './modules/staff/staff.routes.ts';
import enrollmentRoutes from './modules/enrollment/enrollment.routes.ts';
import classroomRoutes from './modules/classroom/classroom.routes.ts';
import guardianRoutes from './modules/guardian/guardian.routes.ts';
import guardianPortalRoutes from './modules/guardian-portal/guardian-portal.routes.ts';
import alertRoutes from './modules/alert/alert.routes.ts';
import arrivalRoutes from './modules/arrival/arrival.routes.ts';
import internalRoutes from './modules/internal/internal.routes.ts';
import schoolMessageRoutes from './modules/school-message/school-message.routes.ts';
import reportRoutes from './modules/report/report.routes.ts';

const app = express();
const options = {
  uploadDir: os.tmpdir(),
  autoClean: true,
  maxFileSize: 120 * 1024 * 1024,
  maxFilesSize: 120 * 1024 * 1024
}

app.use(helmet());
app.use(
  cors({
    origin: config.cors.origins.length ? config.cors.origins : config.cors.allowAnyOrigin,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
  }),
);
app.use(morgan('dev'));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(formData.parse(options))
app.use(formData.stream());
app.use(express.urlencoded({ extended: true }))
app.use(express.json({ limit: 120 * 1024 * 1024 }))
app.use(morgan('tiny'));

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

if (config.docs.enabled) {
  app.get('/api/docs.json', (req, res) => {
    res.json(openapi);
  });
  app.use('/api/docs', swaggerUiRouter);
}
app.use('/api/auth', authRoutes);
app.use('/api/media', mediaRoutes);
app.use('/api/menus', menuRoutes);
app.use('/api/user', userRoutes);
app.use('/api/document-types', documentTypeRoutes);
app.use('/api/schools', schoolRoutes);
app.use('/api/schedules', scheduleRoutes);
app.use('/api/roles', roleRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/stations', stationRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/shifts', shiftRoutes);
app.use('/api/face-parameters', faceParametersRoutes);
app.use('/api/school-settings', schoolSettingsRoutes);
app.use('/api/pickups', pickupRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/classrooms', classroomRoutes);
app.use('/api/enrollments', enrollmentRoutes);
app.use('/api/guardians', guardianRoutes);
app.use('/api/guardian-portal', guardianPortalRoutes);
app.use('/api/alerts', alertRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/arrivals', arrivalRoutes);
app.use('/api/school-messages', schoolMessageRoutes);
app.use('/api/internal', internalRoutes);

app.use((req, res) => {
  res.status(404).json({ error: 'Recurso no encontrado' });
});
app.use(errorHandler);

export default app;
