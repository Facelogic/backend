import type { ArrivalMethod } from "../db/models/enums.ts";

// Body of POST /api/arrivals/station.
export interface StationArrivalInput {
    stationId?: unknown; // required
    method?: unknown; // QR (default) | NATIONAL_ID
    badgeCode?: unknown; // required with QR: the code of the student's badge
    document?: unknown; // required with NATIONAL_ID: the student's document
    guardianId?: unknown; // who dropped the student off, when the station recognized an authorized adult
    droppedOffBy?: unknown; // or its name; by default the guardian's name
    occurredAt?: unknown; // ISO timestamp; defaults to now
}

// Response of POST /api/arrivals/station.
export interface StationArrival {
    id: string;
    alreadyRegistered: boolean; // true: the student was already in school; the existing arrival is returned
    occurredAt: string;
    time: string; // HH:mm (Lima)
    method: ArrivalMethod;
    droppedOffBy: string | null;
    student: { id: string; firstName: string; lastName: string; grade: string | null; section: string | null };
    notifiedGuardians: number;
}
