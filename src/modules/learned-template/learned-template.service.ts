import type { Transaction } from "sequelize";
import { FaceEnrollment, FaceParameters, LearnedFaceTemplate } from "../../db/models/index.ts";
import { faceSimilarity } from "../../helper/face.helper.ts";
import type {
    LearnedTemplateData,
    LearnedTemplateEvent,
    LearnedTemplateInput,
    LearnedTemplateMatch,
    LearnedTemplateResult,
    TemplateSkipReason,
} from "../../interfaces/learned-template.interface.ts";
import type { FaceParametersInstance } from "../../interfaces/models/face-parameters.interface.ts";
import type { LearnedFaceTemplateInstance } from "../../interfaces/models/learned-face-template.interface.ts";
import { limaIsoDate } from "../../utils/date.util.ts";
import HttpError from "../../utils/http-error.ts";
import {
    isBlank,
    isObject,
    parseDescriptor,
    parseEngine,
    parseInstant,
    parseNumber,
    parseParametersVersion,
    parsePerson,
    parseQuality,
} from "../enrollment/enrollment.service.ts";

const MATCH_FIELDS: readonly (keyof LearnedTemplateMatch)[] = ['confidence', 'margin', 'poseSimilarity'];

// Multipart bodies (pickup with photo) send the template as JSON text.
function parseJson(raw: unknown): unknown {
    if (typeof raw !== 'string') return raw;
    try {
        return JSON.parse(raw);
    } catch {
        throw new HttpError(400, 'template no es un JSON válido');
    }
}

// Validates the optional `template` of an attendance / pickup; null when it isn't sent.
// `person` is who the event recognized and `eventAt` the default capturedAt.
export async function parseTemplate(
    raw: unknown,
    person: LearnedTemplateData['person'],
    eventAt: Date,
): Promise<LearnedTemplateData | null> {
    if (isBlank(raw)) return null;
    const input = parseJson(raw);
    if (!isObject(input)) throw new HttpError(400, 'template debe ser un objeto');
    const template = input as LearnedTemplateInput;

    if (template.person !== undefined) {
        const sent = parsePerson(template.person, 'template.person');
        if (sent.kind !== person.kind || sent.id.toLowerCase() !== person.id.toLowerCase()) {
            throw new HttpError(400, 'template.person no coincide con la persona del registro');
        }
    }

    const { match } = template;
    if (!isObject(match)) throw new HttpError(400, 'template.match es obligatorio');
    const matchValues = {} as LearnedTemplateMatch;
    for (const key of MATCH_FIELDS) matchValues[key] = parseNumber(`template.match.${key}`, match[key], 0, 100);

    return {
        person,
        capturedAt: isBlank(template.capturedAt) ? eventAt : parseInstant('template.capturedAt', template.capturedAt),
        ...parseEngine(template.engine, 'template.engine'),
        descriptor: parseDescriptor('template.descriptor', template.descriptor),
        ...matchValues,
        ...parseQuality('template.quality', template.quality),
        parametersVersion: await parseParametersVersion(template.parametersVersion, 'template.parametersVersion'),
    };
}

const DAY_MS = 24 * 60 * 60 * 1000;

// Days between two instants, counting Lima calendar days.
const limaDaysBetween = (a: Date, b: Date) => Math.abs(Date.parse(limaIsoDate(a)) - Date.parse(limaIsoDate(b))) / DAY_MS;

// Learning limits that depend only on the capture. Units of the parameters: similarities, confidence and face size in
// % (0..100), margin in points, anti-fraud 0..1, head rotation in degrees.
function captureSkipReason(data: LearnedTemplateData, parameters: FaceParametersInstance | null): TemplateSkipReason | null {
    if (!parameters?.autoLearning || parameters.learningTemplatePerPerson < 1) return 'LEARNING_DISABLED';
    if (parameters.learOnlyPersonnelRecognitions && data.person.kind !== 'STAFF') return 'STAFF_ONLY';
    if (data.confidence < parameters.learningMinimumConfidence) return 'LOW_CONFIDENCE';
    if (data.margin < parameters.learningAdvantageOnSecondPlace) return 'LOW_MARGIN';
    if (data.poseSimilarity < parameters.learningMinimumSimilarityThreePoses) return 'LOW_POSE_SIMILARITY';
    if (Math.min(data.real, data.live) < parameters.learningMinimumAntiFraud) return 'LOW_ANTI_FRAUD';
    if (Math.abs(data.yaw) > parameters.learningMaximumHeadRotation) return 'HEAD_TURNED';
    if (data.faceWidth * 100 < parameters.learningMinimumFaceSize) return 'FACE_TOO_SMALL';
    return null;
}

// Learning limits against the templates the person already has.
// learningFrequencyPerPerson = minimum days between two templates (1 = daily, 7 = weekly).
function savedSkipReason(
    data: LearnedTemplateData,
    saved: LearnedFaceTemplateInstance[],
    parameters: FaceParametersInstance,
): TemplateSkipReason | null {
    if (saved.some((t) => limaDaysBetween(t.capturedAt, data.capturedAt) < parameters.learningFrequencyPerPerson)) return 'TOO_FREQUENT';
    const sameEngine = saved.filter((t) => t.engineName === data.engineName && t.engineVersion === data.engineVersion);
    if (sameEngine.some((t) => faceSimilarity(t.descriptor, data.descriptor) > parameters.learningMaximumSimilarityTemplates)) {
        return 'DUPLICATE';
    }
    return null;
}

const skipped = (templateSkipReason: TemplateSkipReason): LearnedTemplateResult => ({ templateId: null, templateSkipReason });

// Saves the template (null = none was sent) inside the transaction of its attendance / pickup, applying the learning
// limits of the latest "FaceParameters" version. A template that isn't saved never blocks the attendance / pickup.
// When the person is at learningTemplatePerPerson, the oldest ones are discarded. The enrollment is locked so two
// simultaneous events can't exceed the limits.
export async function saveTemplate(
    data: LearnedTemplateData | null,
    event: LearnedTemplateEvent,
    transaction: Transaction,
): Promise<LearnedTemplateResult> {
    if (!data) return { templateId: null, templateSkipReason: null };

    const parameters = await FaceParameters.findOne({ order: [['version', 'DESC']], transaction });
    const captureReason = captureSkipReason(data, parameters);
    if (captureReason || !parameters) return skipped(captureReason ?? 'LEARNING_DISABLED');

    const { person, ...values } = data;
    const owner = person.kind === 'STAFF' ? { staffId: person.id } : { guardianId: person.id };
    const enrollment = await FaceEnrollment.findOne({
        where: { ...owner, schoolId: event.schoolId },
        lock: transaction.LOCK.UPDATE,
        transaction,
    });
    if (!enrollment) return skipped('NOT_ENROLLED');

    const saved = await LearnedFaceTemplate.findAll({
        where: { faceEnrollmentId: enrollment.id },
        attributes: ['id', 'capturedAt', 'engineName', 'engineVersion', 'descriptor'],
        order: [['capturedAt', 'DESC'], ['id', 'ASC']],
        transaction,
    });
    const savedReason = savedSkipReason(data, saved, parameters);
    if (savedReason) return skipped(savedReason);

    // Room for the new one (more than one is discarded if the limit was lowered).
    const kept = saved.slice(0, Math.floor(parameters.learningTemplatePerPerson) - 1);
    const discarded = saved.slice(kept.length).map((t) => t.id);
    if (discarded.length) await LearnedFaceTemplate.destroy({ where: { id: discarded }, transaction });

    const template = await LearnedFaceTemplate.create({ ...values, ...owner, ...event, faceEnrollmentId: enrollment.id }, { transaction });
    const { lastTemplateAt } = enrollment;
    await enrollment.update(
        {
            learnedTemplates: kept.length + 1,
            lastTemplateAt: lastTemplateAt && lastTemplateAt > data.capturedAt ? lastTemplateAt : data.capturedAt,
        },
        { transaction },
    );
    return { templateId: template.id, templateSkipReason: null };
}
