import type { AlertType } from "../db/models/enums.ts";
import type { PaginationQuery } from "../utils/pagination.util.ts";

// Item of GET /api/alerts.
export interface AlertItem {
    id: string;
    type: AlertType;
    detail: string;
    createdAt: string;
    resolvedAt: string | null;
    note: string | null;
    student: { id: string; firstName: string; lastName: string } | null;
    pickup: {
        id: string;
        code: string;
        pickedUpBy: string;
        occurredAt: string;
        photoUrl: string | null; // temporary URL of the pickup photo; null without photo or once expired
    } | null;
    // GUARDIAN_DISPUTED: tutors who said, after the report, that they do know the person. The alert stays open.
    corrections: { name: string; answeredAt: string; note: string | null; message: string }[];
}

// Query string of GET /api/alerts.
export interface AlertListFilters extends PaginationQuery {
    schoolId?: unknown; // SUPERADMIN only
    type?: unknown;
    resolved?: unknown; // true / false
}
