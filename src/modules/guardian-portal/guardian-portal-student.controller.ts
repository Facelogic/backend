import type { Request, Response } from 'express';
import * as studentService from './guardian-portal-student.service.ts';

type StudentParams = { studentId: string };

export async function getStatus(req: Request<StudentParams>, res: Response) {
    const data = await studentService.getStatus(req.params.studentId, req.user);
    res.status(200).json({ status: true, data });
}

export async function getStatusDetail(req: Request<StudentParams>, res: Response) {
    const data = await studentService.getStatusDetail(req.params.studentId, req.user);
    res.status(200).json({ status: true, data });
}

export async function rectifyPickup(req: Request<StudentParams & { pickupId: string }>, res: Response) {
    const data = await studentService.rectifyPickup(req.params.studentId, req.params.pickupId, req.body ?? {}, req.user);
    res.status(200).json({ status: true, data });
}

export async function createPickupCode(req: Request<StudentParams>, res: Response) {
    const data = await studentService.createPickupCode(req.params.studentId, req.body ?? {}, req.user);
    res.status(201).json({ status: true, data });
}

export async function saveOwnEnrollment(req: Request, res: Response) {
    const data = await studentService.saveOwnEnrollment(req.body ?? {}, req.user);
    res.status(data.created ? 201 : 200).json({ status: true, data });
}

export async function saveGuardianEnrollment(req: Request<StudentParams & { guardianId: string }>, res: Response) {
    const data = await studentService.saveGuardianEnrollment(req.params.studentId, req.params.guardianId, req.body ?? {}, req.user);
    res.status(data.created ? 201 : 200).json({ status: true, data });
}

export async function listPickupCodes(req: Request<StudentParams>, res: Response) {
    const data = await studentService.listPickupCodes(req.params.studentId, req.query, req.user);
    res.status(200).json({ status: true, data });
}

export async function revokePickupCode(req: Request<StudentParams & { codeId: string }>, res: Response) {
    const data = await studentService.revokePickupCode(req.params.studentId, req.params.codeId, req.user);
    res.status(200).json({ status: true, data });
}
