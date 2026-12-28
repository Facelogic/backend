// Response of GET /api/dashboard/school-summary.
export interface SchoolSummary {
    totalSchools: number;
    photoNotifications: number;
    inactiveStations: number;
    stationsNeedingAttention: number;
}

// Response of GET /api/dashboard/user-summary (same accounts as GET /api/user).
export interface UserSummary {
    total: number;
    active: number;
    pending: number;
    inactive: number;
}

// Response of GET /api/dashboard/station-summary.
export interface StationSummary {
    total: number;
    active: number;
    inactive: number;
}

// Response of GET /api/dashboard/pickup-summary: today (Lima), counting each student once per number.
export interface PickupSummary {
    date: string; // dd/mm/yyyy (Lima)
    updatedAt: string; // ISO timestamp of the calculation
    arrivals: number;
    exits: number; // includes manualExits
    inSchool: number;
    manualExits: number;
}

// Response of GET /api/dashboard/attendance-summary: active staff of one school today (Lima), each person once.
// totalStaff = arrivals + pending + absences; arrivals = onTime + late.
export interface AttendanceSummary {
    date: string; // dd/mm/yyyy (Lima)
    updatedAt: string; // ISO timestamp of the calculation
    schoolId: string;
    totalStaff: number;
    arrivals: number;
    onTime: number;
    late: number;
    pending: number; // no arrival, but the start of their shift (plus its tolerance) hasn't passed yet
    absences: number; // no arrival and already past it (or without a shift / start time)
}
