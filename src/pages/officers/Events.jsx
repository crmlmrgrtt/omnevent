import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
    Plus,
    Search,
    Calendar,
    MapPin,
    Users,
    ArrowUpRight,
    Clock,
    CheckCircle2,
    ClipboardCheck,
    Ticket,
    Ban,
    X,
    Pencil,
    AlertCircle,
    CalendarClock,
    FileText,
} from 'lucide-react';
import { callProxy, cancelOfficerEvent } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester'];
const MIN_FACILITY_MINUTES = 7 * 60; // 07:00
const MAX_FACILITY_MINUTES = 22 * 60; // 22:00

const PENDING_STATUSES = new Set([
    'pending',
    'pending queue',
    'pending review',
    'pending proposal',
    'unpublished',
]);

const CANCELLED_STATUSES = new Set([
    'cancelled',
    'canceled',
]);

const REJECTED_STATUSES = new Set([
    'rejected',
    'declined',
    'proposal rejected',
]);

const STATUS_COLOR_STYLES = {
    Published: {
        badge: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
        dot: 'bg-emerald-600',
        activeTab: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
    },
    Approved: {
        badge: 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]',
        dot: 'bg-[#1D4B2C]',
        activeTab: 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]',
    },
    Unpublished: {
        badge: 'bg-amber-50 text-amber-800 border border-amber-200',
        dot: 'bg-amber-500',
        activeTab: 'bg-amber-50 text-amber-800 border border-amber-200',
    },
    Pending: {
        badge: 'bg-amber-50 text-amber-800 border border-amber-200',
        dot: 'bg-amber-500',
        activeTab: 'bg-amber-50 text-amber-800 border border-amber-200',
    },
    Completed: {
        badge: 'bg-sky-50 text-sky-800 border border-sky-200',
        dot: 'bg-sky-600',
        activeTab: 'bg-sky-50 text-sky-800 border border-sky-200',
    },
    Rejected: {
        badge: 'bg-red-50 text-red-700 border border-red-200',
        dot: 'bg-red-600',
        activeTab: 'bg-red-50 text-red-700 border border-red-200',
    },
    Cancelled: {
        badge: 'bg-rose-50 text-rose-800 border border-rose-200',
        dot: 'bg-rose-600',
        activeTab: 'bg-rose-50 text-rose-800 border border-rose-200',
    },
    Draft: {
        badge: 'bg-gray-100 text-gray-700 border border-gray-200',
        dot: 'bg-gray-500',
        activeTab: 'bg-gray-100 text-gray-800 border border-gray-200',
    },
};

const DEFAULT_STATUS_STYLE = {
    badge: 'bg-gray-100 text-gray-700 border border-gray-200',
    dot: 'bg-gray-500',
    activeTab: 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]',
};

function getStatusColor(status) {
    return STATUS_COLOR_STYLES[status] || DEFAULT_STATUS_STYLE;
}

function getTodayDateString() {
    const dt = new Date();
    const year = dt.getFullYear();
    const month = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function parseTimeToMinutes(timeStr) {
    if (!timeStr) return null;
    const match = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})/);
    if (!match) return null;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (
        !Number.isInteger(hours) ||
        !Number.isInteger(minutes) ||
        hours < 0 ||
        hours > 24 ||
        minutes < 0 ||
        minutes > 59
    ) {
        return null;
    }
    return hours * 60 + minutes;
}

function formatMinutesAs12Hour(totalMinutes) {
    const mins = Math.max(0, Math.min(24 * 60, Number(totalMinutes) || 0));
    const h24 = Math.floor(mins / 60);
    const m = mins % 60;
    const suffix = h24 >= 12 && h24 < 24 ? 'PM' : 'AM';
    const h12 = h24 % 12 || 12;
    return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function normalizeSchoolYear(sy = '') {
    return String(sy || '')
        .replace(/\s*[–—-]\s*/g, '-')
        .trim();
}

function normalizeSemester(sem = '') {
    const clean = String(sem || '').trim();
    if (!clean) return '';
    const lower = clean.toLowerCase();
    if (lower === '1st semester' || lower === '1st') return '1st Semester';
    if (lower === '2nd semester' || lower === '2nd') return '2nd Semester';
    if (lower === 'summer') return 'Summer';
    return clean;
}

function formatDisplaySY(sy = '') {
    const clean = normalizeSchoolYear(sy);
    return clean.includes('-') ? clean.replace('-', ' – ') : clean;
}

function readSharedSchoolYears() {
    try {
        const years = new Set();
        const rawList = localStorage.getItem(SHARED_SY_STORAGE_KEY);
        if (rawList) {
            const parsed = JSON.parse(rawList);
            if (Array.isArray(parsed)) {
                parsed.forEach((y) => {
                    const norm = normalizeSchoolYear(y);
                    if (norm) years.add(norm);
                });
            }
        }
        const activeSY = normalizeSchoolYear(
            localStorage.getItem(SHARED_ACTIVE_SY_KEY) || ''
        );
        if (activeSY) years.add(activeSY);

        return Array.from(years).sort((a, b) =>
            b.localeCompare(a, undefined, { numeric: true })
        );
    } catch {
        return [];
    }
}

function getSchoolYearFromDate(dateStr) {
    if (!dateStr) return '';
    const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
        const year = Number(match[1]);
        const month = Number(match[2]);
        return month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
    }
    const dt = new Date(dateStr);
    if (Number.isNaN(dt.getTime())) return '';
    const year = dt.getFullYear();
    const month = dt.getMonth() + 1;
    return month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
}

function resolveAssignedOfficerSchoolYear(profile) {
    if (!profile || typeof profile !== 'object') return '';

    const explicitSY = normalizeSchoolYear(
        profile.school_year ??
            profile.schoolYear ??
            profile.academic_year ??
            profile.assigned_school_year ??
            profile.officer_school_year ??
            profile.term_school_year ??
            ''
    );
    if (explicitSY) return explicitSY;

    return getSchoolYearFromDate(profile.created_at || '');
}

function resolveSemesterFromRecord(rowSem, dateStr) {
    const explicit = normalizeSemester(rowSem);
    if (explicit) return explicit;

    if (!dateStr) return '';
    const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    const month = match
        ? Number(match[2])
        : (() => {
              const dt = new Date(dateStr);
              return Number.isNaN(dt.getTime()) ? 0 : dt.getMonth() + 1;
          })();

    if (month >= 8 && month <= 12) return '1st Semester';
    if (month >= 1 && month <= 5) return '2nd Semester';
    if (month >= 6 && month <= 7) return 'Summer';
    return '';
}

function formatDateShort(dateStr) {
    if (!dateStr) return 'Date TBA';
    const clean = String(dateStr).trim();
    const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const dt = match
        ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
        : new Date(clean);
    if (Number.isNaN(dt.getTime())) return clean;
    return dt.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    });
}

function formatDeadlineDisplay(val) {
    if (!val) return 'Not set';
    const str = String(val).trim();
    const dateOnlyMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
        const dt = new Date(
            Number(dateOnlyMatch[1]),
            Number(dateOnlyMatch[2]) - 1,
            Number(dateOnlyMatch[3])
        );
        if (!Number.isNaN(dt.getTime())) {
            return dt.toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
            });
        }
    }
    const dt = new Date(str);
    if (Number.isNaN(dt.getTime())) return str;
    return dt.toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
    });
}

function toDateInputValue(val) {
    if (!val) return '';
    const str = String(val).trim();
    const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
    const dt = new Date(str);
    if (Number.isNaN(dt.getTime())) return '';
    const year = dt.getFullYear();
    const month = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function toTimeInputValue(val) {
    if (!val) return '';
    const match = String(val).trim().match(/^(\d{1,2}):(\d{2})/);
    if (!match) return '';
    return `${String(match[1]).padStart(2, '0')}:${match[2]}`;
}

function normalizeModalityValue(raw = '') {
    const val = String(raw || '').trim().toLowerCase();
    if (
        val === 'online' ||
        val === 'virtual' ||
        val.includes('online') ||
        val.includes('virtual')
    ) {
        return 'Online';
    }
    return 'Campus Facility';
}

function extractModalityFromEv(ev) {
    const direct =
        ev?.modality || ev?.event_modality || ev?.delivery_mode || '';
    if (String(direct).trim()) return normalizeModalityValue(direct);
    return 'Campus Facility';
}

function isOnlineModality(ev) {
    return extractModalityFromEv(ev) === 'Online';
}

function getLatestActiveClearance(clearances = []) {
    const activeClearances = (Array.isArray(clearances) ? clearances : []).filter(
        (c) => String(c?.clearance_status || '').trim().toLowerCase() !== 'superseded'
    );
    if (activeClearances.length === 0) return null;

    const sorted = [...activeClearances].sort((a, b) => {
        const tA = a?.created_at ? new Date(a.created_at).getTime() : 0;
        const tB = b?.created_at ? new Date(b.created_at).getTime() : 0;
        return tB - tA || Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0);
    });

    return (
        sorted.find(
            (c) => String(c?.clearance_status || '').trim().toLowerCase() === 'approved'
        ) || sorted[0]
    );
}

function hasApprovedFacilityForPublish(ev, clearances = []) {
    if (isOnlineModality(ev)) {
        return true;
    }

    const latest = getLatestActiveClearance(clearances);
    if (!latest) return false;

    const statusLower = String(latest?.clearance_status || '')
        .trim()
        .toLowerCase();
    return statusLower === 'approved';
}

function formatTimeRange(start, end) {
    if (!start || !end) return 'Schedule TBA';
    const fmt = (t) => {
        const [h, m] = String(t).split(':');
        const hour = Number(h);
        const suffix = hour >= 12 ? 'PM' : 'AM';
        const h12 = hour % 12 || 12;
        return `${h12}:${m} ${suffix}`;
    };
    return `${fmt(start)} – ${fmt(end)}`;
}

function formatFeeBadge(ev) {
    const isPaid = Boolean(ev?.is_paid_event);
    const feeNum = Number(ev?.registration_fee);
    if (!isPaid || !Number.isFinite(feeNum) || feeNum <= 0) {
        return { isPaid: false, label: 'Free' };
    }
    return {
        isPaid: true,
        label: `₱${feeNum.toLocaleString('en-PH', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        })}`,
    };
}

function extractRejectionReason(ev, logs = []) {
    const direct =
        ev?.rejection_reason ??
        ev?.admin_rejection_reason ??
        ev?.rejectionReason ??
        ev?.remarks ??
        '';
    if (String(direct).trim()) {
        return String(direct).trim();
    }

    const matched = (logs || []).find((log) => {
        const text = String(log?.action_performed || '');
        return (
            text.startsWith(`EVENT_REJECTED|${ev?.event_id}|`) ||
            text.startsWith(`EVENT_PROPOSAL_REJECTED|${ev?.event_id}|`) ||
            text.startsWith(`ADMIN_OFFICE_EVENT_REJECTED|${ev?.event_id}|`) ||
            text.startsWith(`ADVISER_EVENT_REJECTED|${ev?.event_id}|`)
        );
    });

    if (matched) {
        const parts = String(matched.action_performed).split('|');
        const reasonText = parts.slice(2).join('|').trim();
        if (reasonText) return reasonText;
    }

    return 'Reason required by Admin Office (no reason text recorded).';
}

function extractCancellationReason(ev, logs = []) {
    const direct = ev?.cancellation_reason ?? ev?.cancel_reason ?? '';
    if (String(direct).trim()) {
        return String(direct).trim();
    }

    const matched = (logs || []).find((log) => {
        const text = String(log?.action_performed || '');
        return text.startsWith(`EVENT_CANCELLED_BY_DEPT|${ev?.event_id}|`);
    });

    if (matched) {
        const parts = String(matched.action_performed).split('|');
        const reasonText = parts.slice(3).join('|').trim();
        if (reasonText) return reasonText;
    }

    return '';
}

function resolveExactDbStatus(ev, clearances = []) {
    const rawApproval = String(ev?.approval_status ?? '').trim();
    const rawEventStatus = String(ev?.event_status ?? '').trim();
    const approvalLower = rawApproval.toLowerCase();
    const eventStatusLower = rawEventStatus.toLowerCase();

    if (
        CANCELLED_STATUSES.has(eventStatusLower) ||
        CANCELLED_STATUSES.has(approvalLower)
    ) {
        return 'Cancelled';
    }
    if (
        REJECTED_STATUSES.has(approvalLower) ||
        REJECTED_STATUSES.has(eventStatusLower)
    ) {
        return 'Rejected';
    }
    if (eventStatusLower === 'completed' || approvalLower === 'completed') {
        return 'Completed';
    }
    if (eventStatusLower === 'published' || approvalLower === 'published') {
        return 'Published';
    }

    if (approvalLower === 'approved') {
        const isCampus = extractModalityFromEv(ev) === 'Campus Facility';
        if (isCampus && !hasApprovedFacilityForPublish(ev, clearances)) {
            return 'Pending';
        }
        return 'Approved';
    }

    const raw = rawApproval || rawEventStatus;
    if (!raw) return 'Pending';

    const lower = raw.toLowerCase();
    if (PENDING_STATUSES.has(lower)) {
        return 'Pending';
    }

    return raw;
}

function matchesAcademicTerm(
    { schoolYear: rowSY, semester: rowSem, dateStr },
    selectedSY,
    selectedSem
) {
    const targetSY = normalizeSchoolYear(selectedSY);
    const targetSem = normalizeSemester(selectedSem);

    if (!targetSY && !targetSem) return true;

    const cleanRowSY =
        normalizeSchoolYear(rowSY) || getSchoolYearFromDate(dateStr);
    const cleanRowSem = resolveSemesterFromRecord(rowSem, dateStr);

    if (targetSY && cleanRowSY && cleanRowSY !== targetSY) {
        return false;
    }

    if (
        targetSem &&
        cleanRowSem &&
        cleanRowSem.toLowerCase() !== targetSem.toLowerCase()
    ) {
        return false;
    }

    return true;
}

export default function Events() {
    const { profile } = useAuth();
    const navigate = useNavigate();
    const location = useLocation();

    const userSelectedSemRef = useRef(false);

    const assignedOfficerSY = useMemo(
        () => resolveAssignedOfficerSchoolYear(profile),
        [profile]
    );

    // Academic term options and officer-assigned school year
    const [schoolYear, setSchoolYear] = useState(() =>
        resolveAssignedOfficerSchoolYear(profile)
    );
    const [semester, setSemester] = useState('');
    const [activeAcademicYear, setActiveAcademicYear] = useState('');
    const [hasActiveAcademicYear, setHasActiveAcademicYear] = useState(false);
    const [schoolYearOptions, setSchoolYearOptions] = useState(() =>
        readSharedSchoolYears()
    );
    const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);
    const [termsLoaded, setTermsLoaded] = useState(false);

    // Events & Venues State via Proxy
    const [events, setEvents] = useState([]);
    const [venues, setVenues] = useState([]);
    const [loading, setLoading] = useState(true);

    // Read-only Event Details Modal State (for non-rejected events)
    const [detailTarget, setDetailTarget] = useState(null);

    // Inline Reschedule Modal State (no tab/page redirect)
    const [rescheduleTarget, setRescheduleTarget] = useState(null);
    const [rescheduleForm, setRescheduleForm] = useState({
        venueId: '',
        eventDate: '',
        startTime: '08:00',
        endTime: '10:00',
        reason: '',
    });
    const [reschedulingEventId, setReschedulingEventId] = useState(null);

    // Department Cancel Modal State
    const [cancelTarget, setCancelTarget] = useState(null);
    const [cancelReason, setCancelReason] = useState('');
    const [cancellingEventId, setCancellingEventId] = useState(null);

    const [actionError, setActionError] = useState('');
    const [actionNotice, setActionNotice] = useState('');

    // Filters
    const [statusFilter, setStatusFilter] = useState('all');
    const [searchQuery, setSearchQuery] = useState('');

    const departmentName =
        profile?.departments?.department_name || 'Department Workspace';

    useEffect(() => {
        if (location.state?.resubmitNotice) {
            setActionNotice(String(location.state.resubmitNotice));
        }
    }, [location.state?.resubmitNotice]);

    useEffect(() => {
        if (assignedOfficerSY) {
            setSchoolYear(assignedOfficerSY);
        }
    }, [assignedOfficerSY]);

    const effectiveOfficerSY = useMemo(
        () => normalizeSchoolYear(assignedOfficerSY || schoolYear),
        [assignedOfficerSY, schoolYear]
    );

    const isAcademicYearActive = useMemo(() => {
        const cleanActiveSY = normalizeSchoolYear(activeAcademicYear);
        return Boolean(hasActiveAcademicYear && cleanActiveSY);
    }, [hasActiveAcademicYear, activeAcademicYear]);

    const handleSchoolYearChange = useCallback(
        (val) => {
            const nextSY = normalizeSchoolYear(val);
            setSchoolYear(assignedOfficerSY || nextSY);
            setStatusFilter('all');
        },
        [assignedOfficerSY]
    );

    const handleSemesterChange = useCallback((val) => {
        userSelectedSemRef.current = true;
        setSemester(normalizeSemester(val));
        setStatusFilter('all');
    }, []);

    useEffect(() => {
        let active = true;

        async function loadAcademicTerms() {
            try {
                const res = await callProxy('getAcademicTerms', {
                    departmentId: profile?.department_id ?? 0,
                });
                const termData = res?.data || res || {};

                const ayRows = Array.isArray(termData.academicYears)
                    ? termData.academicYears
                    : [];
                const activeAyRow =
                    ayRows.find(
                        (r) => Boolean(r?.is_active) && !r?.closed_at
                    ) || null;

                const officerScopedSY = normalizeSchoolYear(
                    assignedOfficerSY ||
                        termData.officerSchoolYear ||
                        termData.officer_school_year ||
                        ''
                );

                const years = officerScopedSY
                    ? [officerScopedSY]
                    : Array.isArray(termData.schoolYears)
                        ? termData.schoolYears
                              .map(normalizeSchoolYear)
                              .filter(Boolean)
                        : [];
                const sems = Array.isArray(termData.semesters)
                    ? termData.semesters.map(normalizeSemester).filter(Boolean)
                    : [];

                const isTermActive =
                    termData?.termDeactivated !== true &&
                    termData?.hasActiveTerm !== false &&
                    Boolean(
                        activeAyRow ||
                            termData?.isActive === true ||
                            termData?.is_active === true ||
                            (termData?.hasActiveTerm === true &&
                                (termData.activeSchoolYear ||
                                    termData.active_school_year))
                    );

                const resolvedActiveSY = isTermActive
                    ? normalizeSchoolYear(
                          activeAyRow?.school_year ||
                              termData.activeSchoolYear ||
                              termData.active_school_year ||
                              ''
                      )
                    : '';

                if (!active) return;

                const confirmedActive = Boolean(isTermActive && resolvedActiveSY);
                setHasActiveAcademicYear(confirmedActive);
                setActiveAcademicYear(confirmedActive ? resolvedActiveSY : '');

                if (officerScopedSY) {
                    setSchoolYear(officerScopedSY);
                    setSchoolYearOptions([officerScopedSY]);
                } else {
                    setSchoolYearOptions((prev) =>
                        Array.from(
                            new Set([
                                ...(confirmedActive && resolvedActiveSY
                                    ? [resolvedActiveSY]
                                    : []),
                                ...years,
                                ...prev,
                                ...readSharedSchoolYears(),
                            ])
                        ).sort((a, b) =>
                            b.localeCompare(a, undefined, { numeric: true })
                        )
                    );
                }

                setSemesterOptions((prev) =>
                    Array.from(
                        new Set(
                            [
                                ...DEFAULT_SEMESTERS,
                                ...prev.map(normalizeSemester),
                                ...sems,
                            ].filter(Boolean)
                        )
                    )
                );

                if (
                    confirmedActive &&
                    !userSelectedSemRef.current &&
                    termData.activeSemester
                ) {
                    const nextSem = normalizeSemester(termData.activeSemester);
                    if (nextSem) {
                        setSemester((prev) => prev || nextSem);
                    }
                }
            } catch {
                if (!active) return;
                setHasActiveAcademicYear(false);
                setActiveAcademicYear('');
                if (assignedOfficerSY) {
                    setSchoolYear(assignedOfficerSY);
                    setSchoolYearOptions([assignedOfficerSY]);
                } else {
                    setSchoolYearOptions((prev) =>
                        Array.from(
                            new Set([...prev, ...readSharedSchoolYears()])
                        ).sort((a, b) =>
                            b.localeCompare(a, undefined, { numeric: true })
                        )
                    );
                }
            } finally {
                if (active) setTermsLoaded(true);
            }
        }

        loadAcademicTerms();
        return () => {
            active = false;
        };
    }, [profile?.department_id, assignedOfficerSY]);

    const fetchSemesterEvents = useCallback(async () => {
        if (!profile?.department_id) {
            setLoading(false);
            return;
        }
        setLoading(true);
        setActionError('');

        try {
            const targetSY = normalizeSchoolYear(
                effectiveOfficerSY || schoolYear
            );
            const targetSem = normalizeSemester(semester);
            const requestParams = {
                departmentId: profile.department_id,
                department_id: profile.department_id,
                schoolYear: targetSY || undefined,
                school_year: targetSY || undefined,
                semester: targetSem || undefined,
            };

            const [payload, facilityPayload] = await Promise.all([
                callProxy('getOfficerEventsDirectory', requestParams),
                callProxy('getFacilityScheduleAndRequests', {
                    departmentId: profile.department_id,
                }).catch(() => null),
            ]);

            const facilityData = facilityPayload?.data || facilityPayload || {};
            const venueList = Array.isArray(facilityData?.venues)
                ? facilityData.venues
                : [];
            setVenues(venueList);

            const data = payload?.data || payload || {};

            if (
                data?.hasActiveTerm === false ||
                data?.termDeactivated === true
            ) {
                setHasActiveAcademicYear(false);
                setActiveAcademicYear('');
            } else {
                const serverActiveSY = normalizeSchoolYear(
                    data?.activeSchoolYear || data?.active_school_year || ''
                );
                if (serverActiveSY) {
                    setHasActiveAcademicYear(true);
                    setActiveAcademicYear(serverActiveSY);
                }
            }

            const lockedSY = normalizeSchoolYear(
                assignedOfficerSY ||
                    data?.officerSchoolYear ||
                    data?.officer_school_year ||
                    ''
            );
            if (lockedSY) {
                setSchoolYear(lockedSY);
                setSchoolYearOptions([lockedSY]);
            }

            const deptEvents = Array.isArray(data?.events) ? data.events : [];
            const pubLogs = Array.isArray(data?.publishedLogs)
                ? data.publishedLogs
                : [];
            const allLogs = Array.isArray(data?.auditLogs)
                ? data.auditLogs
                : pubLogs;

            const mapped = deptEvents.map((ev) => {
                const clearances = Array.isArray(ev.facility_clearances)
                    ? ev.facility_clearances
                    : ev.facility_clearances
                        ? [ev.facility_clearances]
                        : [];
                const activeClearances = clearances.filter(
                    (c) =>
                        String(c?.clearance_status || '').trim().toLowerCase() !==
                        'superseded'
                );
                const primaryFc =
                    getLatestActiveClearance(clearances) || clearances[0] || null;
                const venueObj = Array.isArray(primaryFc?.venues)
                    ? primaryFc.venues[0]
                    : primaryFc?.venues;

                const regCount = (ev.event_registrations || []).filter((r) =>
                    ['Registered', 'Walk-In Pre-Added'].includes(
                        r.registration_status
                    )
                ).length;
                const attCount = (ev.attendance_logs || []).length;

                const resolvedEventDate =
                    primaryFc?.event_date ||
                    ev.proposed_event_date ||
                    ev.event_date ||
                    null;

                const anchorDate =
                    resolvedEventDate ||
                    ev.registration_deadline ||
                    ev.created_at ||
                    null;

                const modality = extractModalityFromEv(ev);
                const isOnline = modality === 'Online';
                const dbStatus = resolveExactDbStatus(
                    { ...ev, modality },
                    clearances
                );
                const isPublished = dbStatus === 'Published';
                const hasFacilityRequest = activeClearances.length > 0;
                const hasApprovedFacility = hasApprovedFacilityForPublish(
                    { ...ev, modality },
                    clearances
                );
                const rejectionReason =
                    dbStatus === 'Rejected'
                        ? extractRejectionReason(ev, allLogs)
                        : '';
                const cancellationReason =
                    dbStatus === 'Cancelled'
                        ? extractCancellationReason(ev, allLogs)
                        : '';

                return {
                    ...ev,
                    description: String(ev.description ?? ev.event_description ?? ''),
                    letter_of_intent_url: ev.letter_of_intent_url || '',
                    modality,
                    isOnline,
                    eventDate: resolvedEventDate,
                    startTime: primaryFc?.start_time || ev.start_time || null,
                    endTime: primaryFc?.end_time || ev.end_time || null,
                    venueId:
                        primaryFc?.venue_id ??
                        venueObj?.venue_id ??
                        ev.venue_id ??
                        '',
                    venueName:
                        venueObj?.venue_name ||
                        (isOnline ? 'Online / Virtual' : 'Campus Facility'),
                    clearanceId: primaryFc?.clearance_id ?? null,
                    clearanceStatus: primaryFc?.clearance_status || null,
                    regCount,
                    attCount,
                    isPublished,
                    hasFacilityRequest,
                    hasApprovedFacility,
                    anchorDate,
                    dbStatus,
                    displayStatus: dbStatus,
                    rejectionReason,
                    cancellationReason,
                };
            });

            setEvents(mapped);
        } catch {
            setEvents([]);
        } finally {
            setLoading(false);
        }
    }, [
        profile?.department_id,
        assignedOfficerSY,
        effectiveOfficerSY,
        schoolYear,
        semester,
    ]);

    useEffect(() => {
        if (!termsLoaded) return;
        fetchSemesterEvents();
    }, [termsLoaded, fetchSemesterEvents]);

    const combinedSchoolYearOptions = useMemo(() => {
        if (effectiveOfficerSY) {
            return [effectiveOfficerSY];
        }
        const derivedFromEvents = events
            .map((ev) =>
                normalizeSchoolYear(
                    ev.school_year || getSchoolYearFromDate(ev.anchorDate)
                )
            )
            .filter(Boolean);
        return Array.from(
            new Set([
                ...schoolYearOptions.map(normalizeSchoolYear).filter(Boolean),
                ...derivedFromEvents,
                ...readSharedSchoolYears(),
            ])
        ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    }, [effectiveOfficerSY, schoolYearOptions, events]);

    const combinedSemesterOptions = useMemo(() => {
        const derivedFromEvents = events
            .map((ev) => resolveSemesterFromRecord(ev.semester, ev.anchorDate))
            .filter(Boolean);
        return Array.from(
            new Set(
                [
                    ...DEFAULT_SEMESTERS,
                    ...semesterOptions.map(normalizeSemester).filter(Boolean),
                    ...derivedFromEvents,
                ].filter(Boolean)
            )
        );
    }, [semesterOptions, events]);

    const activeSchoolYear = normalizeSchoolYear(
        effectiveOfficerSY || schoolYear
    );

    const semesterScopedEvents = useMemo(
        () =>
            events.filter((ev) =>
                matchesAcademicTerm(
                    {
                        schoolYear: ev.school_year,
                        semester: ev.semester,
                        dateStr: ev.anchorDate,
                    },
                    activeSchoolYear,
                    semester
                )
            ),
        [events, activeSchoolYear, semester]
    );

    const filteredEvents = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return semesterScopedEvents.filter((ev) => {
            if (statusFilter !== 'all' && ev.dbStatus !== statusFilter) {
                return false;
            }

            if (!q) return true;
            const feeInfo = formatFeeBadge(ev);
            return (
                ev.title.toLowerCase().includes(q) ||
                String(ev.event_id).toLowerCase().includes(q) ||
                ev.venueName.toLowerCase().includes(q) ||
                ev.modality.toLowerCase().includes(q) ||
                ev.dbStatus.toLowerCase().includes(q) ||
                feeInfo.label.toLowerCase().includes(q) ||
                (feeInfo.isPaid ? 'paid' : 'free').includes(q) ||
                (ev.rejectionReason || '').toLowerCase().includes(q) ||
                (ev.cancellationReason || '').toLowerCase().includes(q)
            );
        });
    }, [semesterScopedEvents, statusFilter, searchQuery]);

    const kpiCounts = useMemo(() => {
        let published = 0;
        let approved = 0;
        let readyToPublish = 0;
        let pending = 0;
        let completed = 0;
        let rejected = 0;
        let cancelled = 0;

        semesterScopedEvents.forEach((ev) => {
            if (ev.dbStatus === 'Published') published += 1;
            else if (ev.dbStatus === 'Approved') {
                approved += 1;
                if (ev.hasApprovedFacility) readyToPublish += 1;
            } else if (ev.dbStatus === 'Pending') pending += 1;
            else if (ev.dbStatus === 'Completed') completed += 1;
            else if (ev.dbStatus === 'Rejected') rejected += 1;
            else if (ev.dbStatus === 'Cancelled') cancelled += 1;
        });

        return {
            total: semesterScopedEvents.length,
            published,
            approved,
            readyToPublish,
            pending,
            completed,
            rejected,
            cancelled,
        };
    }, [semesterScopedEvents]);

    const availableRescheduleVenues = useMemo(() => {
        const active = venues.filter((v) => v?.is_active !== false);
        return active.length > 0 ? active : venues;
    }, [venues]);

    const openDetailsModal = (ev) => {
        setActionError('');
        setDetailTarget(ev);
    };

    const closeDetailsModal = () => {
        setDetailTarget(null);
    };

    const openPublishPageForEvent = (ev) => {
        if (!isAcademicYearActive) return;
        if (!ev?.event_id) return;
        setActionError('');
        setActionNotice('');
        setDetailTarget(null);
        navigate(
            `/officers/events/publish?eventId=${encodeURIComponent(ev.event_id)}`,
            {
                state: {
                    event: ev,
                    eventId: ev.event_id,
                },
            }
        );
    };

    const openRescheduleModal = (ev) => {
        if (!isAcademicYearActive) return;
        setActionError('');
        setActionNotice('');
        setDetailTarget(null);
        setRescheduleTarget(ev);

        const defaultVenueId =
            ev.venueId ||
            availableRescheduleVenues[0]?.venue_id ||
            '';

        setRescheduleForm({
            venueId: defaultVenueId ? String(defaultVenueId) : '',
            eventDate: toDateInputValue(
                ev.eventDate || ev.proposed_event_date || ev.event_date
            ),
            startTime: toTimeInputValue(ev.startTime) || '08:00',
            endTime: toTimeInputValue(ev.endTime) || '10:00',
            reason: '',
        });
    };

    const closeRescheduleModal = () => {
        if (reschedulingEventId) return;
        setRescheduleTarget(null);
        setActionError('');
    };

    const handleConfirmReschedule = async (e) => {
        e.preventDefault();
        if (!isAcademicYearActive) {
            setActionError(
                'Actions are disabled because the academic year is not active.'
            );
            return;
        }
        if (!rescheduleTarget?.event_id) return;

        if (
            rescheduleTarget.dbStatus === 'Completed' ||
            rescheduleTarget.dbStatus === 'Cancelled'
        ) {
            setActionError(
                'Completed or cancelled events cannot be rescheduled.'
            );
            return;
        }

        const parsedVenueId = Number(rescheduleForm.venueId);
        const cleanDate = rescheduleForm.eventDate.trim();
        const cleanStart = rescheduleForm.startTime.trim();
        const cleanEnd = rescheduleForm.endTime.trim();
        const cleanReason = rescheduleForm.reason.trim();
        const todayStr = getTodayDateString();

        if (!Number.isInteger(parsedVenueId) || parsedVenueId <= 0) {
            setActionError('Please select a facility venue.');
            return;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
            setActionError('Please provide a valid new event date.');
            return;
        }
        if (cleanDate < todayStr) {
            setActionError('New event date cannot be in the past.');
            return;
        }

        const startMins = parseTimeToMinutes(cleanStart);
        const endMins = parseTimeToMinutes(cleanEnd);
        if (startMins === null || endMins === null) {
            setActionError('Please provide valid start and end times.');
            return;
        }
        if (endMins <= startMins) {
            setActionError('End time must be later than start time.');
            return;
        }
        if (
            startMins < MIN_FACILITY_MINUTES ||
            endMins > MAX_FACILITY_MINUTES
        ) {
            setActionError(
                `Campus facility schedules must be within ${formatMinutesAs12Hour(
                    MIN_FACILITY_MINUTES
                )} and ${formatMinutesAs12Hour(MAX_FACILITY_MINUTES)}.`
            );
            return;
        }

        const selectedVenue = availableRescheduleVenues.find(
            (v) => Number(v?.venue_id) === parsedVenueId
        );
        const venueOpenMins = parseTimeToMinutes(
            selectedVenue?.operating_hours_start
        );
        const venueCloseMins = parseTimeToMinutes(
            selectedVenue?.operating_hours_end
        );
        if (
            venueOpenMins !== null &&
            venueCloseMins !== null &&
            venueCloseMins > venueOpenMins &&
            (startMins < venueOpenMins || endMins > venueCloseMins)
        ) {
            setActionError(
                `${selectedVenue.venue_name} operates between ${formatMinutesAs12Hour(
                    venueOpenMins
                )} and ${formatMinutesAs12Hour(venueCloseMins)}.`
            );
            return;
        }

        if (!cleanReason) {
            setActionError('Please provide a reason for rescheduling.');
            return;
        }
        if (cleanReason.length < 5) {
            setActionError(
                'Please provide a more detailed reason (at least 5 characters).'
            );
            return;
        }

        try {
            setReschedulingEventId(rescheduleTarget.event_id);
            setActionError('');
            setActionNotice('');

            const res = await callProxy('requestFacilityReschedule', {
                eventId: rescheduleTarget.event_id,
                event_id: rescheduleTarget.event_id,
                previousClearanceId: rescheduleTarget.clearanceId ?? null,
                clearance_id: rescheduleTarget.clearanceId ?? null,
                venueId: parsedVenueId,
                venue_id: parsedVenueId,
                eventDate: cleanDate,
                event_date: cleanDate,
                startTime: cleanStart,
                start_time: cleanStart,
                endTime: cleanEnd,
                end_time: cleanEnd,
                reason: cleanReason,
                departmentId: profile?.department_id,
            });

            if (res?.error) {
                throw new Error(res.error);
            }

            const rescheduledTitle = rescheduleTarget.title;
            setRescheduleTarget(null);
            setActionNotice(
                `Reschedule request submitted for "${rescheduledTitle}". Event status is now Unpublished pending Admin Office approval.`
            );
            await fetchSemesterEvents();
        } catch (err) {
            setActionError(
                err instanceof Error
                    ? err.message
                    : 'Unable to submit reschedule request.'
            );
        } finally {
            setReschedulingEventId(null);
        }
    };

    const openCancelModal = (ev) => {
        if (!isAcademicYearActive) return;
        setActionError('');
        setActionNotice('');
        setDetailTarget(null);
        setCancelTarget(ev);
        setCancelReason('');
    };

    const closeCancelModal = () => {
        if (cancellingEventId) return;
        setCancelTarget(null);
        setCancelReason('');
    };

    const handleConfirmCancelEvent = async (e) => {
        e.preventDefault();
        if (!isAcademicYearActive) {
            setActionError(
                'Actions are disabled because the academic year is not active.'
            );
            return;
        }
        if (!cancelTarget?.event_id) return;

        if (
            cancelTarget.dbStatus === 'Completed' ||
            cancelTarget.dbStatus === 'Cancelled'
        ) {
            setActionError(
                'This event is already completed or cancelled.'
            );
            return;
        }

        const cleanReason = cancelReason.trim();
        if (cleanReason.length > 500) {
            setActionError(
                'Cancellation note cannot exceed 500 characters.'
            );
            return;
        }

        try {
            setCancellingEventId(cancelTarget.event_id);
            setActionError('');
            setActionNotice('');
            await cancelOfficerEvent({
                eventId: cancelTarget.event_id,
                departmentId: profile?.department_id,
                reason: cleanReason,
            });
            setCancelTarget(null);
            setCancelReason('');
            setActionNotice('Event has been cancelled.');
            await fetchSemesterEvents();
        } catch (err) {
            setActionError(
                err instanceof Error
                    ? err.message
                    : 'Unable to cancel this event.'
            );
        } finally {
            setCancellingEventId(null);
        }
    };

    const openEditResubmitPage = (ev) => {
        if (!isAcademicYearActive) {
            openDetailsModal(ev);
            return;
        }
        if (ev.dbStatus !== 'Rejected') {
            openDetailsModal(ev);
            return;
        }
        setActionError('');
        setActionNotice('');
        setDetailTarget(null);
        navigate('/officers/events/edit', {
            state: {
                event: ev,
                eventId: ev.event_id,
            },
        });
    };

    const getStatusBadgeStyle = (status) => getStatusColor(status).badge;

    const scopeSummaryLabel = useMemo(() => {
        const syPart = activeSchoolYear
            ? formatDisplaySY(activeSchoolYear)
            : 'All Academic Years';
        const semPart = semester || 'All Terms';
        return `${semPart} · ${syPart}`;
    }, [activeSchoolYear, semester]);

    const headerSelectors = (
        <div className="flex items-center gap-5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-3.5 py-1.5">
            <div>
                <label
                    htmlFor="events-sy-select"
                    className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
                >
                    Academic Year
                </label>
                {effectiveOfficerSY ? (
                    <div
                        id="events-sy-select"
                        className="text-xs font-bold text-gray-900 mt-1 pr-2 flex items-center gap-1.5"
                    >
                        <span>{formatDisplaySY(effectiveOfficerSY)}</span>
                        {isAcademicYearActive &&
                            effectiveOfficerSY === activeAcademicYear && (
                                <span className="text-[10px] font-semibold text-[#1D4B2C]">
                                    (Active)
                                </span>
                            )}
                    </div>
                ) : (
                    <select
                        id="events-sy-select"
                        value={normalizeSchoolYear(schoolYear)}
                        onChange={(e) => handleSchoolYearChange(e.target.value)}
                        className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
                    >
                        <option value="">All Academic Years</option>
                        {combinedSchoolYearOptions.map((sy) => (
                            <option key={sy} value={sy}>
                                {formatDisplaySY(sy)}
                            </option>
                        ))}
                    </select>
                )}
            </div>

            <div className="h-6 w-px bg-[#C6DFCF]" />

            <div>
                <label
                    htmlFor="events-sem-select"
                    className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
                >
                    Semester
                </label>
                <select
                    id="events-sem-select"
                    value={semester}
                    onChange={(e) => handleSemesterChange(e.target.value)}
                    className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
                >
                    <option value="">All Terms</option>
                    {combinedSemesterOptions.map((sem) => (
                        <option key={sem} value={sem}>
                            {sem}
                        </option>
                    ))}
                </select>
            </div>
        </div>
    );

    const filterTabs = [
        { id: 'all', label: `All (${kpiCounts.total})`, statusKey: null },
        { id: 'Pending', label: `Pending (${kpiCounts.pending})`, statusKey: 'Pending' },
        { id: 'Approved', label: `Approved (${kpiCounts.approved})`, statusKey: 'Approved' },
        { id: 'Published', label: `Published (${kpiCounts.published})`, statusKey: 'Published' },
        { id: 'Completed', label: `Completed (${kpiCounts.completed})`, statusKey: 'Completed' },
        { id: 'Rejected', label: `Rejected (${kpiCounts.rejected})`, statusKey: 'Rejected' },
        { id: 'Cancelled', label: `Cancelled (${kpiCounts.cancelled})`, statusKey: 'Cancelled' },
    ];

    return (
        <SidebarLayout
            portalLabel="OFFICER PORTAL"
            navItems={OFFICER_NAV_ITEMS}
            headerCenter={headerSelectors}
            footerTagline="DWCC · Campus management"
        >
            <div className="space-y-6">
                {/* PAGE HEADER WITH CREATE EVENT BUTTON */}
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 rounded-2xl border border-[#DCE8E0] bg-gradient-to-r from-[#F7FAF8] via-white to-white p-5 sm:p-6 shadow-2xs">
                    <div>
                        <div className="inline-flex items-center gap-2">
                            <span className="h-2 w-2 rounded-full bg-[#1D4B2C]" />
                            <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                                {departmentName}
                            </p>
                        </div>
                        <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
                            Department Events
                        </h1>
                        <p className="text-xs text-gray-500 mt-1">
                            Track facility request approvals, reschedule approved events, and publish ready events across {scopeSummaryLabel}. Click any row to inspect details.
                        </p>
                    </div>

                    <button
                        type="button"
                        disabled={!isAcademicYearActive}
                        onClick={() => navigate('/officers/events/create')}
                        className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold shadow-2xs transition-colors shrink-0 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                    >
                        <Plus className="w-4 h-4" />
                        <span>Create Event</span>
                    </button>
                </div>

                {termsLoaded && !isAcademicYearActive && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-900 font-medium flex items-start gap-2.5">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                        <span>
                            Actions are disabled because the academic year is not active. You can still view existing events, search/filter records, and inspect event details.
                        </span>
                    </div>
                )}

                {actionNotice && (
                    <div className="rounded-xl border border-[#C6DFCF] bg-[#F2F7F4] px-4 py-3 text-xs text-[#1D4B2C] font-medium">
                        {actionNotice}
                    </div>
                )}

                {actionError && !detailTarget && !rescheduleTarget && !cancelTarget && (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 font-medium">
                        {actionError}
                    </div>
                )}

                {/* TERM SUMMARY KPI STRIP */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                    <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-center justify-between">
                        <div>
                            <p className="text-xs font-medium text-gray-500">Total Events</p>
                            <p className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
                                {loading ? '—' : kpiCounts.total}
                            </p>
                        </div>
                        <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
                            <Calendar className="w-4 h-4" />
                        </div>
                    </div>

                    <div className="rounded-2xl border border-emerald-200/80 bg-white p-5 shadow-2xs flex items-center justify-between">
                        <div>
                            <p className="text-xs font-medium text-gray-500">Published Live</p>
                            <p className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
                                {loading ? '—' : kpiCounts.published}
                            </p>
                        </div>
                        <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/70 flex items-center justify-center shrink-0">
                            <CheckCircle2 className="w-4 h-4" />
                        </div>
                    </div>

                    <div className="rounded-2xl border border-[#DCE8E0] bg-white p-5 shadow-2xs flex items-center justify-between">
                        <div>
                            <p className="text-xs font-medium text-gray-500">Ready to Publish</p>
                            <p className="text-2xl font-bold text-[#1D4B2C] mt-1 tabular-nums">
                                {loading ? '—' : kpiCounts.readyToPublish}
                            </p>
                        </div>
                        <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]/60 flex items-center justify-center shrink-0">
                            <ArrowUpRight className="w-4 h-4" />
                        </div>
                    </div>

                    <div className="rounded-2xl border border-amber-200/80 bg-white p-5 shadow-2xs flex items-center justify-between">
                        <div>
                            <p className="text-xs font-medium text-gray-500">Awaiting Facility</p>
                            <p className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">
                                {loading ? '—' : kpiCounts.pending}
                            </p>
                        </div>
                        <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 border border-amber-200/70 flex items-center justify-center shrink-0">
                            <Clock className="w-4 h-4" />
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => setStatusFilter('Rejected')}
                        className="text-left rounded-2xl border border-red-200/80 bg-white hover:bg-red-50/30 p-5 shadow-2xs flex items-center justify-between transition-colors cursor-pointer"
                    >
                        <div>
                            <p className="text-xs font-medium text-gray-500">Rejected Events</p>
                            <p className="text-2xl font-bold text-red-700 mt-1 tabular-nums">
                                {loading ? '—' : kpiCounts.rejected}
                            </p>
                        </div>
                        <div className="w-9 h-9 rounded-xl bg-red-50 text-red-700 border border-red-200/70 flex items-center justify-center shrink-0">
                            <AlertCircle className="w-4 h-4" />
                        </div>
                    </button>
                </div>

                {/* EVENTS DIRECTORY CARD */}
                <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
                    {/* Filter Tabs + Search */}
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-gray-100">
                        <div className="flex items-center gap-1.5 flex-wrap">
                            {filterTabs.map((tab) => {
                                const isActive = statusFilter === tab.id;
                                const colorSpec = tab.statusKey
                                    ? getStatusColor(tab.statusKey)
                                    : null;

                                return (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        onClick={() => setStatusFilter(tab.id)}
                                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                                            isActive
                                                ? colorSpec
                                                    ? colorSpec.activeTab
                                                    : 'bg-[#E1EFE6] text-[#1D4B2C]'
                                                : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800 border border-transparent'
                                        }`}
                                    >
                                        {colorSpec && (
                                            <span
                                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${colorSpec.dot}`}
                                            />
                                        )}
                                        <span>{tab.label}</span>
                                    </button>
                                );
                            })}
                        </div>

                        <div className="relative w-full lg:w-72 shrink-0">
                            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Search event title, ID, venue, or fee..."
                                className="w-full pl-9 pr-3.5 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                            />
                        </div>
                    </div>

                    {/* Events Table */}
                    <div className="overflow-x-auto border border-gray-100 rounded-xl">
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                                    <th className="py-3 px-4">EVENT</th>
                                    <th className="py-3 px-3">DATE &amp; TIME</th>
                                    <th className="py-3 px-3">VENUE</th>
                                    <th className="py-3 px-3">FEE</th>
                                    <th className="py-3 px-3">PARTICIPATION</th>
                                    <th className="py-3 px-3">STATUS</th>
                                    <th className="py-3 px-4 text-right">ACTIONS</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 text-xs">
                                {loading ? (
                                    <tr>
                                        <td colSpan="7" className="py-10 text-center text-gray-400">
                                            Loading events...
                                        </td>
                                    </tr>
                                ) : filteredEvents.length === 0 ? (
                                    <tr>
                                        <td colSpan="7" className="py-10 text-center text-gray-400">
                                            No events found for {scopeSummaryLabel}. Click{' '}
                                            <button
                                                type="button"
                                                disabled={!isAcademicYearActive}
                                                onClick={() => navigate('/officers/events/create')}
                                                className="font-bold text-[#1D4B2C] underline disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                                            >
                                                Create Event
                                            </button>{' '}
                                            to create one.
                                        </td>
                                    </tr>
                                ) : (
                                    filteredEvents.map((ev, idx) => {
                                        const feeInfo = formatFeeBadge(ev);
                                        const statusStyle = getStatusColor(ev.dbStatus);
                                        const isLockedTerminal =
                                            ev.dbStatus === 'Completed' ||
                                            ev.dbStatus === 'Cancelled';
                                        const isRejected = ev.dbStatus === 'Rejected';
                                        const isPublished = ev.dbStatus === 'Published';
                                        const isApproved = ev.dbStatus === 'Approved';
                                        const isFacilityApproved =
                                            ev.isOnline || ev.hasApprovedFacility;
                                        const showPublishButton =
                                            isApproved || isPublished;
                                        const canPublishNow =
                                            isAcademicYearActive &&
                                            (isPublished ||
                                                (isApproved && isFacilityApproved));
                                        const canReschedule =
                                            !ev.isOnline &&
                                            (isFacilityApproved ||
                                                isApproved ||
                                                isPublished);

                                        return (
                                            <tr
                                                key={ev.event_id}
                                                onClick={() =>
                                                    isRejected && isAcademicYearActive
                                                        ? openEditResubmitPage(ev)
                                                        : openDetailsModal(ev)
                                                }
                                                className={`${
                                                    idx % 2 === 1 ? 'bg-[#FAFDFB]/70' : 'bg-white'
                                                } hover:bg-[#F2F7F4]/70 transition-colors align-top cursor-pointer`}
                                            >
                                                <td className="py-4 px-4">
                                                    <p className="font-bold text-gray-900">{ev.title}</p>
                                                    <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                                                        {ev.event_id} · {ev.audience_scope} · {ev.modality}
                                                    </p>
                                                </td>

                                                <td className="py-4 px-3 whitespace-nowrap">
                                                    <p className="font-semibold text-gray-800">
                                                        {formatDateShort(ev.eventDate)}
                                                    </p>
                                                    <p className="text-[11px] text-gray-400 mt-0.5">
                                                        {formatTimeRange(ev.startTime, ev.endTime)}
                                                    </p>
                                                </td>

                                                <td className="py-4 px-3">
                                                    <div className="flex items-center gap-1.5 text-gray-700 font-medium">
                                                        <MapPin className="w-3.5 h-3.5 text-[#1D4B2C]/70 shrink-0" />
                                                        <span>{ev.venueName}</span>
                                                    </div>
                                                    {!ev.isOnline && ev.clearanceStatus && (
                                                        <p className="text-[10px] text-gray-400 mt-0.5 pl-5">
                                                            Facility: {ev.clearanceStatus}
                                                        </p>
                                                    )}
                                                </td>

                                                <td className="py-4 px-3 whitespace-nowrap">
                                                    <span
                                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                                                            feeInfo.isPaid
                                                                ? 'bg-[#E1EFE6] text-[#1D4B2C] border-[#C6DFCF]'
                                                                : 'bg-[#FAFDFB] text-gray-600 border-gray-200'
                                                        }`}
                                                    >
                                                        <Ticket className="w-3 h-3" />
                                                        <span>{feeInfo.label}</span>
                                                    </span>
                                                </td>

                                                <td className="py-4 px-3 whitespace-nowrap tabular-nums">
                                                    <div className="flex items-center gap-1.5 text-gray-700">
                                                        <Users className="w-3.5 h-3.5 text-[#1D4B2C]/70" />
                                                        <span className="font-bold text-gray-900">
                                                            {ev.regCount}
                                                        </span>
                                                        <span className="text-gray-400">
                                                            / {ev.max_registration_limit || '∞'} reg
                                                        </span>
                                                    </div>
                                                    {ev.attCount > 0 && (
                                                        <p className="text-[11px] font-semibold text-[#1D4B2C] mt-0.5">
                                                            {ev.attCount} checked in
                                                        </p>
                                                    )}
                                                </td>

                                                <td className="py-4 px-3 whitespace-nowrap">
                                                    <span
                                                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold ${getStatusBadgeStyle(
                                                            ev.dbStatus
                                                        )}`}
                                                    >
                                                        <span
                                                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusStyle.dot}`}
                                                        />
                                                        <span>{ev.dbStatus}</span>
                                                    </span>
                                                </td>

                                                <td
                                                    className="py-4 px-4 text-right whitespace-nowrap"
                                                    onClick={(e) => e.stopPropagation()}
                                                >
                                                    {isLockedTerminal ? (
                                                        <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-gray-100 text-gray-400 text-[11px] font-medium">
                                                            Actions disabled
                                                        </span>
                                                    ) : isRejected ? (
                                                        <div className="inline-flex items-center gap-2">
                                                            <button
                                                                type="button"
                                                                disabled={!isAcademicYearActive}
                                                                onClick={() => openEditResubmitPage(ev)}
                                                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-[11px] font-semibold transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                                                            >
                                                                <Pencil className="w-3 h-3" />
                                                                <span>Edit</span>
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => openCancelModal(ev)}
                                                                disabled={
                                                                    !isAcademicYearActive ||
                                                                    cancellingEventId === ev.event_id
                                                                }
                                                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100 hover:border-rose-300 text-rose-700 text-[11px] font-semibold transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                                                            >
                                                                <Ban className="w-3.5 h-3.5" />
                                                                <span>Cancel</span>
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        <div className="inline-flex items-center gap-2 flex-wrap justify-end">
                                                            {isPublished && (
                                                                <button
                                                                    type="button"
                                                                    disabled={!isAcademicYearActive}
                                                                    onClick={() =>
                                                                        navigate(
                                                                            `/officers/attendance?attend=${encodeURIComponent(
                                                                                ev.event_id
                                                                            )}`
                                                                        )
                                                                    }
                                                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                                                                >
                                                                    <ClipboardCheck className="w-3.5 h-3.5" />
                                                                    <span>Attendance</span>
                                                                </button>
                                                            )}

                                                            {showPublishButton && (
                                                                <button
                                                                    type="button"
                                                                    disabled={!canPublishNow}
                                                                    onClick={() => openPublishPageForEvent(ev)}
                                                                    title={
                                                                        !isAcademicYearActive
                                                                            ? 'Actions are disabled because the academic year is not active'
                                                                            : !canPublishNow
                                                                                ? 'Publish unlocks once the facility request is approved by the Admin Office'
                                                                                : isPublished
                                                                                    ? 'Manage publish settings for this event'
                                                                                    : 'Set up and publish this event'
                                                                    }
                                                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[#C6DFCF] bg-[#F2F7F4] hover:bg-[#E1EFE6] hover:border-[#1D4B2C] text-[#1D4B2C] text-[11px] font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none disabled:border-gray-200 disabled:bg-white disabled:text-gray-400 cursor-pointer"
                                                                >
                                                                    <span>Publish</span>
                                                                    <ArrowUpRight className="w-3.5 h-3.5" />
                                                                </button>
                                                            )}

                                                            {canReschedule && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => openRescheduleModal(ev)}
                                                                    disabled={
                                                                        !isAcademicYearActive ||
                                                                        reschedulingEventId === ev.event_id
                                                                    }
                                                                    title="Request a schedule or venue change for this event"
                                                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-amber-200 bg-amber-50/80 hover:bg-amber-100 text-amber-800 text-[11px] font-semibold transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                                                                >
                                                                    <CalendarClock className="w-3.5 h-3.5" />
                                                                    <span>Reschedule</span>
                                                                </button>
                                                            )}

                                                            <button
                                                                type="button"
                                                                onClick={() => openCancelModal(ev)}
                                                                disabled={
                                                                    !isAcademicYearActive ||
                                                                    cancellingEventId === ev.event_id
                                                                }
                                                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100 hover:border-rose-300 text-rose-700 text-[11px] font-semibold transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                                                            >
                                                                <Ban className="w-3.5 h-3.5" />
                                                                <span>Cancel</span>
                                                            </button>
                                                        </div>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </section>
            </div>

            {/* READ-ONLY EVENT DETAILS MODAL (FOR NON-REJECTED EVENTS) */}
            {detailTarget && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4">
                    <div className="w-full max-w-lg rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl space-y-4 max-h-[88vh] overflow-y-auto">
                        <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-4">
                            <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-[11px] font-mono font-semibold text-gray-400">
                                        {detailTarget.event_id}
                                    </span>
                                    <span
                                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-semibold ${getStatusBadgeStyle(
                                            detailTarget.dbStatus
                                        )}`}
                                    >
                                        <span
                                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                                getStatusColor(detailTarget.dbStatus).dot
                                            }`}
                                        />
                                        <span>{detailTarget.dbStatus}</span>
                                    </span>
                                </div>
                                <h2 className="text-base font-bold text-gray-900 mt-1">
                                    {detailTarget.title}
                                </h2>
                            </div>
                            <button
                                type="button"
                                onClick={closeDetailsModal}
                                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer"
                                aria-label="Close modal"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        {detailTarget.dbStatus === 'Cancelled' && detailTarget.cancellationReason && (
                            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
                                <span className="font-semibold">Cancellation Note: </span>
                                <span>{detailTarget.cancellationReason}</span>
                            </div>
                        )}

                        {detailTarget.remarks && detailTarget.dbStatus !== 'Cancelled' && (
                            <div className="rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-4 py-2.5 text-xs text-gray-700">
                                <span className="font-semibold text-[#1D4B2C]">Remarks: </span>
                                <span>{detailTarget.remarks}</span>
                            </div>
                        )}

                        <div className="space-y-1">
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                                Description
                            </p>
                            <p className="text-xs text-gray-700 whitespace-pre-line rounded-xl border border-gray-100 bg-[#FAFDFB] p-3">
                                {detailTarget.description ||
                                    detailTarget.event_description ||
                                    'No description provided.'}
                            </p>
                        </div>

                        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                            <div className="rounded-xl border border-gray-100 bg-[#FAFDFB] p-3">
                                <dt className="text-[11px] font-medium text-gray-400">
                                    Event Date &amp; Time
                                </dt>
                                <dd className="font-semibold text-gray-900 mt-0.5">
                                    {formatDateShort(detailTarget.eventDate)} ·{' '}
                                    {formatTimeRange(detailTarget.startTime, detailTarget.endTime)}
                                </dd>
                            </div>

                            <div className="rounded-xl border border-gray-100 bg-[#FAFDFB] p-3">
                                <dt className="text-[11px] font-medium text-gray-400">
                                    Registration Deadline
                                </dt>
                                <dd className="font-semibold text-gray-900 mt-0.5">
                                    {formatDeadlineDisplay(detailTarget.registration_deadline)}
                                </dd>
                            </div>

                            <div className="rounded-xl border border-gray-100 bg-[#FAFDFB] p-3">
                                <dt className="text-[11px] font-medium text-gray-400">
                                    Modality
                                </dt>
                                <dd className="font-semibold text-gray-900 mt-0.5">
                                    {extractModalityFromEv(detailTarget)}
                                </dd>
                            </div>

                            <div className="rounded-xl border border-gray-100 bg-[#FAFDFB] p-3">
                                <dt className="text-[11px] font-medium text-gray-400">
                                    Venue &amp; Facility Status
                                </dt>
                                <dd className="font-semibold text-gray-900 mt-0.5">
                                    {detailTarget.venueName}
                                    {detailTarget.clearanceStatus
                                        ? ` (${detailTarget.clearanceStatus})`
                                        : ''}
                                </dd>
                            </div>

                            <div className="rounded-xl border border-gray-100 bg-[#FAFDFB] p-3">
                                <dt className="text-[11px] font-medium text-gray-400">
                                    Audience Scope
                                </dt>
                                <dd className="font-semibold text-gray-900 mt-0.5">
                                    {detailTarget.audience_scope || 'Not specified'}
                                </dd>
                            </div>

                            <div className="rounded-xl border border-gray-100 bg-[#FAFDFB] p-3">
                                <dt className="text-[11px] font-medium text-gray-400">
                                    Registration Fee
                                </dt>
                                <dd className="font-semibold text-gray-900 mt-0.5">
                                    {formatFeeBadge(detailTarget).label}
                                </dd>
                            </div>

                            <div className="rounded-xl border border-gray-100 bg-[#FAFDFB] p-3 sm:col-span-2">
                                <dt className="text-[11px] font-medium text-gray-400">
                                    Letter of Intent
                                </dt>
                                <dd className="font-semibold text-gray-900 mt-0.5 break-all">
                                    {detailTarget.letter_of_intent_url ? (
                                        <a
                                            href={detailTarget.letter_of_intent_url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1 text-[#1D4B2C] underline"
                                        >
                                            <FileText className="w-3.5 h-3.5 shrink-0" />
                                            <span>View Attached Letter of Intent</span>
                                        </a>
                                    ) : (
                                        <span className="text-gray-400 font-normal">
                                            No letter of intent URL attached
                                        </span>
                                    )}
                                </dd>
                            </div>

                            <div className="rounded-xl border border-gray-100 bg-[#FAFDFB] p-3 sm:col-span-2">
                                <dt className="text-[11px] font-medium text-gray-400">
                                    Participation
                                </dt>
                                <dd className="font-semibold text-gray-900 mt-0.5 tabular-nums">
                                    {detailTarget.regCount} /{' '}
                                    {detailTarget.max_registration_limit || '∞'} registered
                                    {detailTarget.attCount > 0
                                        ? ` · ${detailTarget.attCount} checked in`
                                        : ''}
                                </dd>
                            </div>
                        </dl>

                        <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100">
                            {(detailTarget.dbStatus === 'Approved' ||
                                detailTarget.dbStatus === 'Published') && (
                                <button
                                    type="button"
                                    disabled={
                                        !isAcademicYearActive ||
                                        !(
                                            detailTarget.dbStatus === 'Published' ||
                                            detailTarget.isOnline ||
                                            detailTarget.hasApprovedFacility
                                        )
                                    }
                                    onClick={() => openPublishPageForEvent(detailTarget)}
                                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#C6DFCF] bg-[#F2F7F4] hover:bg-[#E1EFE6] text-[#1D4B2C] text-xs font-semibold transition-colors disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
                                >
                                    <span>Publish</span>
                                    <ArrowUpRight className="w-3.5 h-3.5" />
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={closeDetailsModal}
                                className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors cursor-pointer"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* INLINE RESCHEDULE REQUEST MODAL */}
            {rescheduleTarget && isAcademicYearActive && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4">
                    <div className="w-full max-w-lg rounded-2xl border border-gray-200 bg-white p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
                        <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-3.5">
                            <div>
                                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                                    Reschedule Facility Request
                                </p>
                                <h2 className="text-base font-bold text-gray-900 mt-0.5">
                                    {rescheduleTarget.event_id} · {rescheduleTarget.title}
                                </h2>
                                <p className="text-[11px] text-gray-500 mt-0.5">
                                    Current: {rescheduleTarget.venueName} ·{' '}
                                    {formatDateShort(rescheduleTarget.eventDate)} ·{' '}
                                    {formatTimeRange(
                                        rescheduleTarget.startTime,
                                        rescheduleTarget.endTime
                                    )}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={closeRescheduleModal}
                                disabled={Boolean(reschedulingEventId)}
                                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer"
                                aria-label="Close modal"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        <p className="text-xs text-gray-600 leading-relaxed rounded-xl border border-amber-200/80 bg-amber-50/60 px-3.5 py-2.5">
                            Submitting a reschedule marks the current clearance as{' '}
                            <span className="font-semibold text-gray-900">Superseded</span>, sets the event to{' '}
                            <span className="font-semibold text-gray-900">Unpublished</span>, and queues the new schedule for Admin Office approval.
                        </p>

                        <form onSubmit={handleConfirmReschedule} className="space-y-3.5">
                            <div>
                                <label
                                    htmlFor="reschedule-venue-select"
                                    className="block text-xs font-semibold text-gray-700 mb-1"
                                >
                                    Facility Venue
                                </label>
                                <select
                                    id="reschedule-venue-select"
                                    required
                                    value={rescheduleForm.venueId}
                                    onChange={(e) =>
                                        setRescheduleForm((prev) => ({
                                            ...prev,
                                            venueId: e.target.value,
                                        }))
                                    }
                                    className="w-full rounded-xl border border-gray-200 bg-[#FAFDFB] px-3.5 py-2 text-xs text-gray-900 focus:outline-none focus:bg-white focus:border-[#1D4B2C]"
                                >
                                    <option value="">Select a venue...</option>
                                    {availableRescheduleVenues.map((v) => (
                                        <option key={v.venue_id} value={v.venue_id}>
                                            {v.venue_name}
                                            {v.max_capacity ? ` (Cap: ${v.max_capacity})` : ''}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div>
                                <label
                                    htmlFor="reschedule-event-date"
                                    className="block text-xs font-semibold text-gray-700 mb-1"
                                >
                                    New Event Date
                                </label>
                                <input
                                    id="reschedule-event-date"
                                    type="date"
                                    required
                                    min={getTodayDateString()}
                                    value={rescheduleForm.eventDate}
                                    onChange={(e) =>
                                        setRescheduleForm((prev) => ({
                                            ...prev,
                                            eventDate: e.target.value,
                                        }))
                                    }
                                    className="w-full rounded-xl border border-gray-200 bg-[#FAFDFB] px-3.5 py-2 text-xs text-gray-900 focus:outline-none focus:bg-white focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label
                                        htmlFor="reschedule-start-time"
                                        className="block text-xs font-semibold text-gray-700 mb-1"
                                    >
                                        Start Time
                                    </label>
                                    <input
                                        id="reschedule-start-time"
                                        type="time"
                                        required
                                        min="07:00"
                                        max="22:00"
                                        value={rescheduleForm.startTime}
                                        onChange={(e) =>
                                            setRescheduleForm((prev) => ({
                                                ...prev,
                                                startTime: e.target.value,
                                            }))
                                        }
                                        className="w-full rounded-xl border border-gray-200 bg-[#FAFDFB] px-3.5 py-2 text-xs text-gray-900 focus:outline-none focus:bg-white focus:border-[#1D4B2C]"
                                    />
                                </div>

                                <div>
                                    <label
                                        htmlFor="reschedule-end-time"
                                        className="block text-xs font-semibold text-gray-700 mb-1"
                                    >
                                        End Time
                                    </label>
                                    <input
                                        id="reschedule-end-time"
                                        type="time"
                                        required
                                        min="07:00"
                                        max="22:00"
                                        value={rescheduleForm.endTime}
                                        onChange={(e) =>
                                            setRescheduleForm((prev) => ({
                                                ...prev,
                                                endTime: e.target.value,
                                            }))
                                        }
                                        className="w-full rounded-xl border border-gray-200 bg-[#FAFDFB] px-3.5 py-2 text-xs text-gray-900 focus:outline-none focus:bg-white focus:border-[#1D4B2C]"
                                    />
                                </div>
                            </div>

                            <div>
                                <label
                                    htmlFor="reschedule-reason"
                                    className="block text-xs font-semibold text-gray-700 mb-1"
                                >
                                    Reason for Rescheduling
                                </label>
                                <textarea
                                    id="reschedule-reason"
                                    rows={3}
                                    required
                                    value={rescheduleForm.reason}
                                    onChange={(e) =>
                                        setRescheduleForm((prev) => ({
                                            ...prev,
                                            reason: e.target.value,
                                        }))
                                    }
                                    placeholder="Explain why the schedule or venue needs to change..."
                                    className="w-full rounded-xl border border-gray-200 bg-[#FAFDFB] px-3.5 py-2 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                />
                            </div>

                            {actionError && (
                                <p className="text-xs font-medium text-red-600">
                                    {actionError}
                                </p>
                            )}

                            <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
                                <button
                                    type="button"
                                    onClick={closeRescheduleModal}
                                    disabled={Boolean(reschedulingEventId)}
                                    className="px-4 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 disabled:opacity-50 cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={!isAcademicYearActive || Boolean(reschedulingEventId)}
                                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
                                >
                                    <CalendarClock className="w-3.5 h-3.5" />
                                    <span>
                                        {reschedulingEventId
                                            ? 'Submitting...'
                                            : 'Submit Reschedule'}
                                    </span>
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* DEPARTMENT CANCEL EVENT MODAL */}
            {cancelTarget && isAcademicYearActive && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4">
                    <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl space-y-4">
                        <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-4">
                            <div>
                                <p className="text-[11px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                                    Department Cancellation
                                </p>
                                <h2 className="text-base font-bold text-gray-900 mt-0.5">
                                    Cancel &ldquo;{cancelTarget.title}&rdquo;?
                                </h2>
                            </div>
                            <button
                                type="button"
                                onClick={closeCancelModal}
                                disabled={Boolean(cancellingEventId)}
                                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer"
                                aria-label="Close modal"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        <p className="text-xs text-gray-600 leading-relaxed">
                            This marks the event as <span className="font-semibold text-rose-700">Cancelled</span> by your department.
                        </p>

                        <form onSubmit={handleConfirmCancelEvent} className="space-y-4">
                            <div>
                                <label
                                    htmlFor="dept-cancel-reason"
                                    className="block text-xs font-semibold text-gray-700 mb-1.5"
                                >
                                    Cancellation Note (Optional)
                                </label>
                                <textarea
                                    id="dept-cancel-reason"
                                    rows={3}
                                    maxLength={500}
                                    value={cancelReason}
                                    onChange={(e) => setCancelReason(e.target.value)}
                                    placeholder="e.g., Postponed due to schedule conflict or speaker unavailability..."
                                    className="w-full rounded-xl border border-gray-200 bg-[#FAFDFB] px-3.5 py-2.5 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                />
                            </div>

                            {actionError && (
                                <p className="text-xs font-medium text-red-600">
                                    {actionError}
                                </p>
                            )}

                            <div className="flex items-center justify-end gap-2 pt-1">
                                <button
                                    type="button"
                                    onClick={closeCancelModal}
                                    disabled={Boolean(cancellingEventId)}
                                    className="px-4 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 disabled:opacity-50 cursor-pointer"
                                >
                                    Keep Event
                                </button>
                                <button
                                    type="submit"
                                    disabled={!isAcademicYearActive || Boolean(cancellingEventId)}
                                    className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
                                >
                                    {cancellingEventId ? 'Cancelling...' : 'Confirm Cancellation'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </SidebarLayout>
    );
}