import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
} from 'lucide-react';
import { callProxy, cancelOfficerEvent } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester', 'Summer'];

const PENDING_STATUSES = new Set([
    'pending',
    'pending queue',
    'pending review',
]);

const CANCELLED_STATUSES = new Set([
    'cancelled',
    'canceled',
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
    'Project Proposal Approved': {
        badge: 'bg-teal-50 text-teal-800 border border-teal-200',
        dot: 'bg-teal-600',
        activeTab: 'bg-teal-50 text-teal-800 border border-teal-200',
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

function normalizeSchoolYear(sy = '') {
    return String(sy || '')
        .replace(/\s*[–—-]\s*/g, '-')
        .trim();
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

function resolveSemesterFromRecord(rowSem, dateStr) {
    const explicit = String(rowSem || '').trim();
    if (explicit) return explicit;

    if (!dateStr) return '';
    const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
        const month = Number(match[2]);
        if (month >= 8 && month <= 12) return '1st Semester';
        if (month >= 1 && month <= 5) return '2nd Semester';
        return 'Summer';
    }
    const dt = new Date(dateStr);
    if (Number.isNaN(dt.getTime())) return '';
    const month = dt.getMonth() + 1;
    if (month >= 8 && month <= 12) return '1st Semester';
    if (month >= 1 && month <= 5) return '2nd Semester';
    return 'Summer';
}

function formatDateShort(dateStr) {
    if (!dateStr) return 'Date TBA';
    const [y, m, d] = String(dateStr).split('-').map(Number);
    const dt = y && m && d ? new Date(y, m - 1, d) : new Date(dateStr);
    if (Number.isNaN(dt.getTime())) return dateStr;
    return dt.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    });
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
            text.startsWith(`EVENT_PROPOSAL_REJECTED|${ev?.event_id}|`)
        );
    });

    if (matched) {
        const parts = String(matched.action_performed).split('|');
        const reasonText = parts.slice(2).join('|').trim();
        if (reasonText) return reasonText;
    }

    return 'Reason required by Adviser (no reason text recorded).';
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

/**
 * Returns the exact status stored on events.approval_status in the database,
 * normalizing only spelling variants ('Canceled' -> 'Cancelled', 'Declined' -> 'Rejected').
 */
function resolveExactDbStatus(ev) {
    const raw = String(ev?.approval_status ?? '').trim();
    if (!raw) return 'Pending';

    const lower = raw.toLowerCase();
    if (CANCELLED_STATUSES.has(lower)) return 'Cancelled';
    if (lower === 'rejected' || lower === 'declined') return 'Rejected';
    if (PENDING_STATUSES.has(lower)) return 'Pending';
    if (lower === 'project proposal approved') return 'Project Proposal Approved';
    if (lower === 'approved') return 'Approved';
    if (lower === 'published') return 'Published';
    if (lower === 'completed') return 'Completed';
    if (lower === 'draft') return 'Draft';

    return raw;
}

function matchesAcademicTerm(
    { schoolYear: rowSY, semester: rowSem, dateStr },
    selectedSY,
    selectedSem
) {
    const targetSY = normalizeSchoolYear(selectedSY);
    const targetSem = String(selectedSem || '').trim();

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

    const userSelectedSYRef = useRef(false);
    const userSelectedSemRef = useRef(false);

    // Academic term options and active top selection
    const [schoolYear, setSchoolYear] = useState('');
    const [semester, setSemester] = useState('');
    const [schoolYearOptions, setSchoolYearOptions] = useState(() =>
        readSharedSchoolYears()
    );
    const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);
    const [termsLoaded, setTermsLoaded] = useState(false);

    // Events State via Proxy
    const [events, setEvents] = useState([]);
    const [loading, setLoading] = useState(true);

    // Department Cancel Modal State
    const [cancelTarget, setCancelTarget] = useState(null);
    const [cancelReason, setCancelReason] = useState('');
    const [cancellingEventId, setCancellingEventId] = useState(null);
    const [actionError, setActionError] = useState('');

    // Filters
    const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'Published' | 'Approved' | 'Project Proposal Approved' | 'Pending' | 'Completed' | 'Rejected' | 'Cancelled'
    const [searchQuery, setSearchQuery] = useState('');

    const departmentName =
        profile?.departments?.department_name || 'Department Workspace';

    const handleSchoolYearChange = useCallback((val) => {
        userSelectedSYRef.current = true;
        setSchoolYear(normalizeSchoolYear(val));
        setStatusFilter('all');
    }, []);

    const handleSemesterChange = useCallback((val) => {
        userSelectedSemRef.current = true;
        setSemester(String(val || '').trim());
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
                const years = Array.isArray(termData.schoolYears)
                    ? termData.schoolYears.map(normalizeSchoolYear).filter(Boolean)
                    : [];
                const sems = Array.isArray(termData.semesters)
                    ? termData.semesters.map((s) => String(s || '').trim()).filter(Boolean)
                    : [];

                if (!active) return;
                setSchoolYearOptions((prev) =>
                    Array.from(
                        new Set([...years, ...prev, ...readSharedSchoolYears()])
                    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
                );
                if (sems.length > 0) {
                    setSemesterOptions(
                        Array.from(new Set([...DEFAULT_SEMESTERS, ...sems]))
                    );
                }

                if (!userSelectedSYRef.current) {
                    const nextSY = normalizeSchoolYear(
                        termData.activeSchoolYear || years[0] || ''
                    );
                    if (nextSY) {
                        setSchoolYear((prev) => prev || nextSY);
                    }
                }

                if (!userSelectedSemRef.current) {
                    const nextSem = String(termData.activeSemester || '').trim();
                    if (nextSem) {
                        setSemester((prev) => prev || nextSem);
                    }
                }
            } catch {
                if (!active) return;
                setSchoolYearOptions((prev) =>
                    Array.from(
                        new Set([...prev, ...readSharedSchoolYears()])
                    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
                );
            } finally {
                if (active) setTermsLoaded(true);
            }
        }

        loadAcademicTerms();
        return () => {
            active = false;
        };
    }, [profile?.department_id]);

    const fetchSemesterEvents = useCallback(async () => {
        if (!profile?.department_id) {
            setLoading(false);
            return;
        }
        setLoading(true);
        setActionError('');

        try {
            const targetSY = normalizeSchoolYear(schoolYear);
            const targetSem = String(semester || '').trim();

            const payload = await callProxy('getOfficerEventsDirectory', {
                departmentId: profile.department_id,
                department_id: profile.department_id,
                schoolYear: targetSY || undefined,
                school_year: targetSY || undefined,
                semester: targetSem || undefined,
            });

            const data = payload?.data || payload || {};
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
                const primaryFc =
                    clearances.find(
                        (c) => String(c.clearance_status || '').toLowerCase() === 'approved'
                    ) ||
                    clearances[0] ||
                    null;
                const venueObj = Array.isArray(primaryFc?.venues)
                    ? primaryFc.venues[0]
                    : primaryFc?.venues;

                const regCount = (ev.event_registrations || []).filter((r) =>
                    ['Registered', 'Walk-In Pre-Added'].includes(r.registration_status)
                ).length;
                const attCount = (ev.attendance_logs || []).length;

                const anchorDate =
                    primaryFc?.event_date || ev.registration_deadline || ev.created_at || null;

                // Exact status from database column events.approval_status
                const dbStatus = resolveExactDbStatus(ev);
                const isPublished = dbStatus === 'Published';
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
                    eventDate: primaryFc?.event_date || ev.event_date || null,
                    startTime: primaryFc?.start_time || null,
                    endTime: primaryFc?.end_time || null,
                    venueName: venueObj?.venue_name || 'Online / Campus TBA',
                    clearanceStatus: primaryFc?.clearance_status || null,
                    regCount,
                    attCount,
                    isPublished,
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
    }, [profile?.department_id, schoolYear, semester]);

    useEffect(() => {
        if (!termsLoaded) return;
        fetchSemesterEvents();
    }, [termsLoaded, fetchSemesterEvents]);

    const combinedSchoolYearOptions = useMemo(() => {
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
    }, [schoolYearOptions, events]);

    const combinedSemesterOptions = useMemo(() => {
        const derivedFromEvents = events
            .map((ev) => resolveSemesterFromRecord(ev.semester, ev.anchorDate))
            .filter(Boolean);
        return Array.from(
            new Set([...DEFAULT_SEMESTERS, ...semesterOptions, ...derivedFromEvents])
        );
    }, [semesterOptions, events]);

    // Filter by Selected School Year & Semester
    const semesterScopedEvents = useMemo(
        () =>
            events.filter((ev) =>
                matchesAcademicTerm(
                    {
                        schoolYear: ev.school_year,
                        semester: ev.semester,
                        dateStr: ev.anchorDate,
                    },
                    schoolYear,
                    semester
                )
            ),
        [events, schoolYear, semester]
    );

    // Filter by Status Pill & Search Query using exact database status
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
                ev.dbStatus.toLowerCase().includes(q) ||
                feeInfo.label.toLowerCase().includes(q) ||
                (feeInfo.isPaid ? 'paid' : 'free').includes(q) ||
                (ev.rejectionReason || '').toLowerCase().includes(q) ||
                (ev.cancellationReason || '').toLowerCase().includes(q)
            );
        });
    }, [semesterScopedEvents, statusFilter, searchQuery]);

    // Semester KPI & Filter Tab Counts based on exact database status
    const kpiCounts = useMemo(() => {
        let published = 0;
        let approved = 0;
        let proposalApproved = 0;
        let pending = 0;
        let completed = 0;
        let rejected = 0;
        let cancelled = 0;

        semesterScopedEvents.forEach((ev) => {
            if (ev.dbStatus === 'Published') published += 1;
            else if (ev.dbStatus === 'Approved') approved += 1;
            else if (ev.dbStatus === 'Project Proposal Approved') proposalApproved += 1;
            else if (ev.dbStatus === 'Pending') pending += 1;
            else if (ev.dbStatus === 'Completed') completed += 1;
            else if (ev.dbStatus === 'Rejected') rejected += 1;
            else if (ev.dbStatus === 'Cancelled') cancelled += 1;
        });

        return {
            total: semesterScopedEvents.length,
            published,
            approved,
            proposalApproved,
            pending,
            completed,
            rejected,
            cancelled,
        };
    }, [semesterScopedEvents]);

    const openCancelModal = (ev) => {
        setActionError('');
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
        if (!cancelTarget?.event_id) return;

        try {
            setCancellingEventId(cancelTarget.event_id);
            setActionError('');
            await cancelOfficerEvent({
                eventId: cancelTarget.event_id,
                departmentId: profile?.department_id,
                reason: cancelReason.trim(),
            });
            setCancelTarget(null);
            setCancelReason('');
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

    const getStatusBadgeStyle = (status) => getStatusColor(status).badge;

    const scopeSummaryLabel = useMemo(() => {
        const syPart = schoolYear
            ? formatDisplaySY(schoolYear)
            : 'All School Years';
        const semPart = semester || 'All Semesters';
        return `${semPart} · ${syPart}`;
    }, [schoolYear, semester]);

    const headerSelectors = (
        <div className="flex items-center gap-6">
            <div>
                <p className="text-[10px] font-medium text-gray-400 leading-none">
                    School Year
                </p>
                <select
                    value={normalizeSchoolYear(schoolYear)}
                    onChange={(e) => handleSchoolYearChange(e.target.value)}
                    className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
                >
                    <option value="">All School Years</option>
                    {combinedSchoolYearOptions.map((sy) => (
                        <option key={sy} value={sy}>
                            {formatDisplaySY(sy)}
                        </option>
                    ))}
                </select>
            </div>

            <div className="h-6 w-px bg-[#C6DFCF]/70" />

            <div>
                <p className="text-[10px] font-medium text-gray-400 leading-none">
                    Semester
                </p>
                <select
                    value={semester}
                    onChange={(e) => handleSemesterChange(e.target.value)}
                    className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
                >
                    <option value="">All Semesters</option>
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
        { id: 'Published', label: `Published (${kpiCounts.published})`, statusKey: 'Published' },
        { id: 'Approved', label: `Approved (${kpiCounts.approved})`, statusKey: 'Approved' },
        {
            id: 'Project Proposal Approved',
            label: `Proposal Approved (${kpiCounts.proposalApproved})`,
            statusKey: 'Project Proposal Approved',
        },
        { id: 'Pending', label: `Pending (${kpiCounts.pending})`, statusKey: 'Pending' },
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
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                    <div>
                        <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                            {departmentName}
                        </p>
                        <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
                            Department Events
                        </h1>
                        <p className="text-xs text-gray-500 mt-1">
                            View and manage all scheduled, approved, and pending events across {scopeSummaryLabel}.
                        </p>
                    </div>

                    <button
                        type="button"
                        onClick={() => navigate('/officers/events/create')}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors shadow-2xs shrink-0"
                    >
                        <Plus className="w-4 h-4" />
                        <span>Create Event</span>
                    </button>
                </div>

                {actionError && !cancelTarget && (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 font-medium">
                        {actionError}
                    </div>
                )}

                {/* SEMESTER SUMMARY KPI STRIP */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="rounded-2xl border border-[#C6DFCF]/70 bg-white p-5 shadow-2xs flex items-center justify-between">
                        <div>
                            <p className="text-xs font-medium text-gray-500">Total Events</p>
                            <p className="text-2xl font-bold text-gray-900 mt-1">
                                {loading ? '—' : kpiCounts.total}
                            </p>
                        </div>
                        <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center">
                            <Calendar className="w-4 h-4" />
                        </div>
                    </div>

                    <div className="rounded-2xl border border-emerald-200/80 bg-white p-5 shadow-2xs flex items-center justify-between">
                        <div>
                            <p className="text-xs font-medium text-gray-500">Published Live</p>
                            <p className="text-2xl font-bold text-emerald-700 mt-1">
                                {loading ? '—' : kpiCounts.published}
                            </p>
                        </div>
                        <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/70 flex items-center justify-center">
                            <CheckCircle2 className="w-4 h-4" />
                        </div>
                    </div>

                    <div className="rounded-2xl border border-[#C6DFCF]/70 bg-white p-5 shadow-2xs flex items-center justify-between">
                        <div>
                            <p className="text-xs font-medium text-gray-500">Ready to Publish</p>
                            <p className="text-2xl font-bold text-[#1D4B2C] mt-1">
                                {loading ? '—' : kpiCounts.approved}
                            </p>
                        </div>
                        <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]/60 flex items-center justify-center">
                            <ArrowUpRight className="w-4 h-4" />
                        </div>
                    </div>

                    <div className="rounded-2xl border border-amber-200/80 bg-white p-5 shadow-2xs flex items-center justify-between">
                        <div>
                            <p className="text-xs font-medium text-gray-500">Pending Approval</p>
                            <p className="text-2xl font-bold text-amber-700 mt-1">
                                {loading ? '—' : kpiCounts.pending}
                            </p>
                        </div>
                        <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 border border-amber-200/70 flex items-center justify-center">
                            <Clock className="w-4 h-4" />
                        </div>
                    </div>
                </div>

                {/* SEMESTER EVENTS DIRECTORY CARD */}
                <section className="rounded-2xl border border-[#C6DFCF]/70 bg-white p-6 shadow-2xs space-y-5">
                    {/* Filter Tabs + Search */}
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#E1EFE6]">
                        <div className="flex items-center gap-2 flex-wrap">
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
                                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                            isActive
                                                ? colorSpec
                                                    ? colorSpec.activeTab
                                                    : 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]'
                                                : 'text-gray-500 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] border border-transparent'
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

                        <div className="relative w-full md:w-64">
                            <Search className="w-3.5 h-3.5 text-[#1D4B2C]/60 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Search event title, ID, venue, or fee..."
                                className="w-full pl-8 pr-3 py-2 rounded-xl border border-[#C6DFCF] bg-[#FAFDFB] text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:border-[#1D4B2C]"
                            />
                        </div>
                    </div>

                    {/* Events Table */}
                    <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]/70 border-y border-[#E1EFE6]">
                                    <th className="py-3 px-4">EVENT</th>
                                    <th className="py-3 px-3">DATE &amp; TIME</th>
                                    <th className="py-3 px-3">VENUE</th>
                                    <th className="py-3 px-3">FEE</th>
                                    <th className="py-3 px-3">PARTICIPATION</th>
                                    <th className="py-3 px-3">STATUS</th>
                                    <th className="py-3 px-4 text-right">ACTIONS</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E1EFE6]/70 text-xs">
                                {loading ? (
                                    <tr>
                                        <td colSpan="7" className="py-10 text-center text-gray-400">
                                            Loading semester events...
                                        </td>
                                    </tr>
                                ) : filteredEvents.length === 0 ? (
                                    <tr>
                                        <td colSpan="7" className="py-10 text-center text-gray-400">
                                            No events found for {scopeSummaryLabel}. Click{' '}
                                            <button
                                                type="button"
                                                onClick={() => navigate('/officers/events/create')}
                                                className="font-bold text-[#1D4B2C] underline"
                                            >
                                                Create Event
                                            </button>{' '}
                                            to propose one.
                                        </td>
                                    </tr>
                                ) : (
                                    filteredEvents.map((ev) => {
                                        const feeInfo = formatFeeBadge(ev);
                                        const statusStyle = getStatusColor(ev.dbStatus);
                                        const canCancel =
                                            ev.dbStatus !== 'Rejected' &&
                                            ev.dbStatus !== 'Cancelled' &&
                                            ev.dbStatus !== 'Completed';

                                        return (
                                            <tr
                                                key={ev.event_id}
                                                className="hover:bg-[#F2F7F4]/70 transition-colors align-top"
                                            >
                                                <td className="py-4 px-4">
                                                    <p className="font-bold text-gray-900">{ev.title}</p>
                                                    <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                                                        {ev.event_id} · {ev.audience_scope}
                                                    </p>
                                                    {ev.dbStatus === 'Rejected' && (
                                                        <div className="mt-2 rounded-lg border border-red-200 bg-red-50/90 px-2.5 py-1.5 text-[11px] text-red-800 max-w-md">
                                                            <span className="font-semibold">Admin Rejection Reason: </span>
                                                            <span>{ev.rejectionReason}</span>
                                                        </div>
                                                    )}
                                                    {ev.dbStatus === 'Cancelled' && (
                                                        <div className="mt-2 rounded-lg border border-rose-200/80 bg-rose-50/70 px-2.5 py-1.5 text-[11px] text-rose-900 max-w-md">
                                                            <span className="font-semibold">Cancelled by Department</span>
                                                            {ev.cancellationReason ? ` · ${ev.cancellationReason}` : ''}
                                                        </div>
                                                    )}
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

                                                <td className="py-4 px-3 whitespace-nowrap">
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

                                                <td className="py-4 px-4 text-right whitespace-nowrap">
                                                    <div className="inline-flex items-center gap-2">
                                                        {ev.dbStatus === 'Published' ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => navigate('/officers/attendance')}
                                                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold transition-colors"
                                                            >
                                                                <ClipboardCheck className="w-3.5 h-3.5" />
                                                                <span>Attendance</span>
                                                            </button>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                disabled={ev.dbStatus !== 'Approved'}
                                                                onClick={() => navigate('/officers/publish-event')}
                                                                title={
                                                                    ev.dbStatus !== 'Approved'
                                                                        ? `Setup is locked because event status is ${ev.dbStatus}`
                                                                        : 'Configure event setup'
                                                                }
                                                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[#C6DFCF] bg-[#FAFDFB] hover:bg-[#E1EFE6]/60 hover:border-[#1D4B2C] text-[#1D4B2C] text-[11px] font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:border-[#C6DFCF] disabled:hover:bg-[#FAFDFB]"
                                                            >
                                                                <span>Setup</span>
                                                                <ArrowUpRight className="w-3.5 h-3.5" />
                                                            </button>
                                                        )}

                                                        {canCancel && (
                                                            <button
                                                                type="button"
                                                                onClick={() => openCancelModal(ev)}
                                                                disabled={cancellingEventId === ev.event_id}
                                                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100 hover:border-rose-300 text-rose-700 text-[11px] font-semibold transition-colors disabled:opacity-45"
                                                            >
                                                                <Ban className="w-3.5 h-3.5" />
                                                                <span>Cancel</span>
                                                            </button>
                                                        )}
                                                    </div>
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

            {/* DEPARTMENT CANCEL EVENT MODAL */}
            {cancelTarget && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
                    <div className="w-full max-w-md rounded-2xl border border-[#C6DFCF] bg-white p-6 shadow-xl space-y-4">
                        <div className="flex items-start justify-between gap-3">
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
                                className="p-1.5 rounded-lg text-gray-400 hover:bg-[#F2F7F4] hover:text-[#1D4B2C]"
                                aria-label="Close modal"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        <p className="text-xs text-gray-600 leading-relaxed">
                            This marks the event as <span className="font-semibold text-rose-700">Cancelled</span> by your department (separate from Admin Office rejections, which require a rejection reason).
                        </p>

                        <form onSubmit={handleConfirmCancelEvent} className="space-y-4">
                            <div>
                                <label
                                    htmlFor="dept-cancel-reason"
                                    className="block text-xs font-semibold text-[#1D4B2C] mb-1"
                                >
                                    Cancellation Note (Optional)
                                </label>
                                <textarea
                                    id="dept-cancel-reason"
                                    rows={3}
                                    value={cancelReason}
                                    onChange={(e) => setCancelReason(e.target.value)}
                                    placeholder="e.g., Postponed due to schedule conflict or speaker unavailability..."
                                    className="w-full rounded-xl border border-[#C6DFCF] bg-[#FAFDFB] px-3 py-2 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:border-[#1D4B2C]"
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
                                    className="px-4 py-2 rounded-xl border border-[#C6DFCF] bg-[#F2F7F4] hover:bg-[#E1EFE6] text-xs font-semibold text-[#1D4B2C] disabled:opacity-50"
                                >
                                    Keep Event
                                </button>
                                <button
                                    type="submit"
                                    disabled={Boolean(cancellingEventId)}
                                    className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors disabled:opacity-50"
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