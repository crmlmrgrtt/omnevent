import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  CheckCircle2,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Lock,
  Calendar,
  Clock,
  RefreshCw,
  AlertCircle,
  X,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import AdviserEventDetailsModal from './EventDetailsModal';
import {
  ADVISER_NAV_ITEMS,
  normalizeSchoolYear,
  formatDisplaySchoolYear,
} from './Overview';

const PAGE_SIZE = 8;
const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTER_OPTIONS = ['1st Semester', '2nd Semester'];

const DISABLED_ACTION_STATUSES = new Set(['Cancelled', 'Rejected']);

function isSummerSemester(sem) {
  return String(sem || '').trim().toLowerCase().includes('summer');
}

function sanitizeSemester(sem) {
  const clean = String(sem || '').trim();
  return isSummerSemester(clean) ? '' : clean;
}

function normalizeEventStatus(ev) {
  if (ev && typeof ev === 'object') {
    if (Boolean(ev.evaluation_unlocked) || Boolean(ev.is_completed)) {
      return 'Completed';
    }

    const candidates = [
      ev.status_label,
      ev.approval_status,
      ev.event_status,
      ev.oversight_status,
      ev.status,
    ]
      .map((v) => String(v || '').trim())
      .filter(Boolean);

    for (const raw of candidates) {
      const lower = raw.toLowerCase();
      if (lower === 'completed' || lower.startsWith('completed')) {
        return 'Completed';
      }
      if (lower === 'published') return 'Published';
      if (lower === 'approved') return 'Approved';
      if (lower === 'rejected' || lower === 'declined') return 'Rejected';
      if (lower === 'cancelled' || lower === 'canceled') return 'Cancelled';
      if (lower.includes('pending')) return 'Pending';
    }

    if (ev.metrics?.is_published) return 'Published';
    return 'Pending';
  }

  const raw = String(ev || '').trim();
  if (!raw) return 'Pending';
  const lower = raw.toLowerCase();
  if (lower === 'completed' || lower.startsWith('completed')) return 'Completed';
  if (lower === 'published') return 'Published';
  if (lower === 'approved') return 'Approved';
  if (lower === 'rejected' || lower.declined) return 'Rejected';
  if (lower === 'cancelled' || lower === 'canceled') return 'Cancelled';
  if (lower.includes('pending')) return 'Pending';
  return raw;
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

function isOnlineEventModality(ev) {
  const modality = String(
    ev?.modality ?? ev?.event_modality ?? ev?.venue_name ?? ''
  )
    .trim()
    .toLowerCase();
  return (
    modality === 'online' ||
    modality.includes('online') ||
    modality.includes('virtual')
  );
}

function getEventScheduleFields(ev) {
  const clearances = (
    Array.isArray(ev?.facility_clearances)
      ? ev.facility_clearances
      : ev?.facility_clearances
        ? [ev.facility_clearances]
        : []
  ).sort((a, b) => Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0));

  const activeClearances = clearances.filter(
    (c) => String(c?.clearance_status || '').trim().toLowerCase() !== 'superseded'
  );

  const clearance =
    ev?.active_clearance ||
    activeClearances.find(
      (c) => String(c?.clearance_status || '').trim().toLowerCase() === 'approved'
    ) ||
    activeClearances[0] ||
    null;

  const isOnline = isOnlineEventModality(ev);
  const resolvedDate = isOnline
    ? ev?.proposed_event_date ||
      ev?.event_date ||
      clearance?.event_date ||
      ev?.start_date ||
      ev?.created_at ||
      ''
    : clearance?.event_date ||
      ev?.proposed_event_date ||
      ev?.event_date ||
      ev?.start_date ||
      ev?.created_at ||
      '';

  const resolvedVenue = isOnline
    ? clearance?.venues?.venue_name || ev?.venue_name || 'Online'
    : clearance?.venues?.venue_name ||
      ev?.venue_name ||
      ev?.modality ||
      'Campus Facility';

  return {
    isOnline,
    eventDate: resolvedDate,
    startTime: clearance?.start_time || ev?.start_time || '',
    endTime: clearance?.end_time || ev?.end_time || '',
    venueName: resolvedVenue,
    clearanceStatus: clearance?.clearance_status || ev?.clearance_status || '',
  };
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

function resolveEventSemester(ev) {
  const explicit = sanitizeSemester(
    ev?.semester ?? ev?.term ?? ev?.active_semester ?? ''
  );
  if (explicit) return explicit;

  const { eventDate } = getEventScheduleFields(ev);
  if (!eventDate) return '';
  const match = String(eventDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const month = Number(match[2]);
    if (month >= 8 && month <= 12) return '1st Semester';
    if (month >= 1 && month <= 5) return '2nd Semester';
    return '';
  }
  const dt = new Date(eventDate);
  if (Number.isNaN(dt.getTime())) return '';
  const month = dt.getMonth() + 1;
  if (month >= 8 && month <= 12) return '1st Semester';
  if (month >= 1 && month <= 5) return '2nd Semester';
  return '';
}

function matchesEventTerm(ev, targetSY, targetSem) {
  if (!ev || typeof ev !== 'object') return true;

  if (targetSY) {
    const explicitSY = normalizeSchoolYear(
      ev.school_year ?? ev.schoolYear ?? ev.academic_year ?? ''
    );
    const { eventDate } = getEventScheduleFields(ev);
    const derivedSY = getSchoolYearFromDate(eventDate);
    const resolvedSY = explicitSY || derivedSY;
    if (resolvedSY && resolvedSY !== targetSY) {
      return false;
    }
  }

  if (targetSem) {
    const resolvedSem = resolveEventSemester(ev);
    if (resolvedSem && resolvedSem.toLowerCase() !== targetSem.toLowerCase()) {
      return false;
    }
  }

  return true;
}

function formatShortDate(dateStr) {
  if (!dateStr) return 'Date TBA';
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const dt = y && m && d ? new Date(y, m - 1, d) : new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return String(dateStr);
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatTimeAndVenue(startTime, endTime, venueName) {
  const fmt = (t) => {
    const [h, m] = String(t || '').split(':');
    const hour = Number(h);
    if (Number.isNaN(hour)) return '';
    const suffix = hour >= 12 ? 'PM' : 'AM';
    const h12 = hour % 12 || 12;
    return `${String(h12).padStart(2, '0')}:${m || '00'} ${suffix}`;
  };

  let timePart = '';
  if (startTime && endTime) {
    timePart = `${fmt(startTime)} – ${fmt(endTime)}`;
  } else if (startTime) {
    timePart = fmt(startTime);
  }

  const venuePart = venueName || 'Campus Facility';
  return timePart ? `${timePart} · ${venuePart}` : venuePart;
}

export default function Events() {
  const { profile } = useAuth();

  const departmentId = Number(profile?.department_id || 0);

  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);

  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [availableSchoolYears, setAvailableSchoolYears] = useState(() =>
    readSharedSchoolYears()
  );
  const [availableSemesters, setAvailableSemesters] = useState(
    DEFAULT_SEMESTER_OPTIONS
  );
  const [termsLoaded, setTermsLoaded] = useState(false);
  const [notifRefreshKey] = useState(0);

  const [departmentInfo, setDepartmentInfo] = useState(null);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedEvent, setSelectedEvent] = useState(null);

  const normalizedSchoolYear = useMemo(
    () => normalizeSchoolYear(schoolYear),
    [schoolYear]
  );

  const departmentName =
    departmentInfo?.department_name ||
    profile?.departments?.department_name ||
    'School of Information Technology';

  const departmentCode =
    departmentInfo?.department_code ||
    profile?.departments?.department_code ||
    'SIT';

  const handleSchoolYearFilterChange = useCallback((nextVal) => {
    userSelectedSYRef.current = true;
    const cleanSY = normalizeSchoolYear(nextVal);
    setSchoolYear(cleanSY);
  }, []);

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    setSemester(sanitizeSemester(val));
  }, []);

  useEffect(() => {
    let active = true;

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId,
        });
        const termData = res?.data || res || {};
        const years = Array.isArray(termData.schoolYears)
          ? termData.schoolYears.map(normalizeSchoolYear).filter(Boolean)
          : [];
        const sems = Array.isArray(termData.semesters)
          ? termData.semesters.map(sanitizeSemester).filter(Boolean)
          : [];

        if (!active) return;
        setAvailableSchoolYears((prev) =>
          Array.from(new Set([...years, ...prev, ...readSharedSchoolYears()])).sort(
            (a, b) => b.localeCompare(a, undefined, { numeric: true })
          )
        );
        if (sems.length > 0) {
          setAvailableSemesters(
            Array.from(new Set([...DEFAULT_SEMESTER_OPTIONS, ...sems]))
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
          const nextSem = sanitizeSemester(termData.activeSemester);
          if (nextSem) {
            setSemester((prev) => prev || nextSem);
          }
        }
      } catch {
        if (!active) return;
        setAvailableSchoolYears((prev) =>
          Array.from(new Set([...prev, ...readSharedSchoolYears()])).sort(
            (a, b) => b.localeCompare(a, undefined, { numeric: true })
          )
        );
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicTerms();
    return () => {
      active = false;
    };
  }, [departmentId]);

  const loadDepartmentEvents = useCallback(
    async (isManualRefresh = false) => {
      if (!departmentId) {
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);
      setErrorMsg('');

      try {
        const data = await callProxy('getAdviserDepartmentEvents', {
          department_id: departmentId,
          departmentId,
          school_year: normalizedSchoolYear || undefined,
          schoolYear: normalizedSchoolYear || undefined,
          semester: semester || undefined,
        });

        const payload = data?.data ?? data ?? {};

        setDepartmentInfo(payload?.department || null);
        setEvents(Array.isArray(payload?.events) ? payload.events : []);
        setLastUpdatedAt(new Date());

        if (
          Array.isArray(payload?.availableSemesters) &&
          payload.availableSemesters.length > 0
        ) {
          setAvailableSemesters((prev) =>
            Array.from(
              new Set(
                [
                  ...DEFAULT_SEMESTER_OPTIONS,
                  ...(Array.isArray(prev) ? prev : []).filter(
                    (s) => !isSummerSemester(s)
                  ),
                  ...payload.availableSemesters.map(sanitizeSemester),
                ].filter(Boolean)
              )
            )
          );
        }
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Failed to load department events.'
        );
        setEvents([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [departmentId, normalizedSchoolYear, semester]
  );

  useEffect(() => {
    if (!termsLoaded) return;
    loadDepartmentEvents(false);
  }, [termsLoaded, loadDepartmentEvents]);

  useEffect(() => {
    setCurrentPage(1);
  }, [normalizedSchoolYear, semester, statusFilter, searchQuery]);

  const combinedSchoolYearOptions = useMemo(() => {
    return Array.from(
      new Set([
        ...availableSchoolYears.map(normalizeSchoolYear).filter(Boolean),
        ...readSharedSchoolYears(),
      ])
    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [availableSchoolYears]);

  const semesterOptions = useMemo(() => {
    const base =
      availableSemesters.length > 0
        ? availableSemesters.filter((s) => !isSummerSemester(s))
        : DEFAULT_SEMESTER_OPTIONS;
    const cleanSem = sanitizeSemester(semester);
    return cleanSem && !base.includes(cleanSem) ? [cleanSem, ...base] : base;
  }, [availableSemesters, semester]);

  const termScopedEvents = useMemo(() => {
    const targetSY = normalizedSchoolYear;
    const targetSem = sanitizeSemester(semester);
    return events.filter((ev) => matchesEventTerm(ev, targetSY, targetSem));
  }, [events, normalizedSchoolYear, semester]);

  const handleOpenDetailsModal = (ev) => {
    const currentStatus = normalizeEventStatus(ev);
    if (DISABLED_ACTION_STATUSES.has(currentStatus)) return;

    const sched = getEventScheduleFields(ev);
    setSelectedEvent({
      ...ev,
      event_date: sched.eventDate || ev.event_date,
      start_time: ev.start_time || sched.startTime,
      end_time: ev.end_time || sched.endTime,
      venue_name: sched.venueName || ev.venue_name,
      clearance_status: ev.clearance_status || sched.clearanceStatus,
      status_label: currentStatus,
      is_completed: currentStatus === 'Completed',
      registered_count:
        ev.registered_count ?? ev.metrics?.registered_count ?? 0,
      attendance_count:
        ev.attendance_count ?? ev.metrics?.attendance_count ?? 0,
      organizer_label:
        ev.organizer_label ||
        ev.creator?.fullname ||
        `${departmentCode} Student Organization`,
    });
  };

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    let cancelled = 0;
    let published = 0;
    let completed = 0;

    termScopedEvents.forEach((ev) => {
      const status = normalizeEventStatus(ev);
      if (status === 'Pending') pending += 1;
      else if (status === 'Approved') approved += 1;
      else if (status === 'Rejected') rejected += 1;
      else if (status === 'Cancelled') cancelled += 1;
      else if (status === 'Published') published += 1;
      else if (status === 'Completed') completed += 1;
    });

    const upcoming = pending + approved + published;

    return {
      total: termScopedEvents.length,
      upcoming,
      pending,
      approved,
      rejected,
      cancelled,
      published,
      completed,
    };
  }, [termScopedEvents]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return termScopedEvents.filter((ev) => {
      const status = normalizeEventStatus(ev);

      if (statusFilter !== 'all' && status !== statusFilter) {
        return false;
      }

      if (!q) return true;

      const sched = getEventScheduleFields(ev);
      return (
        String(ev.event_id || '').toLowerCase().includes(q) ||
        String(ev.title || '').toLowerCase().includes(q) ||
        String(ev.description || '').toLowerCase().includes(q) ||
        String(sched.venueName || '').toLowerCase().includes(q) ||
        String(ev.creator?.fullname || '').toLowerCase().includes(q) ||
        String(ev.organizer_label || '').toLowerCase().includes(q)
      );
    });
  }, [termScopedEvents, statusFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredEvents.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedEvents = useMemo(() => {
    const startIdx = (safePage - 1) * PAGE_SIZE;
    return filteredEvents.slice(startIdx, startIdx + PAGE_SIZE);
  }, [filteredEvents, safePage]);

  const rangeStart =
    filteredEvents.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(filteredEvents.length, safePage * PAGE_SIZE);

  const displaySY = formatDisplaySchoolYear(normalizedSchoolYear);
  const displaySem = semester || 'All Semesters';
  const activeTermLabel = `${displaySY} · ${displaySem}`;

  const syncedTimestampText = useMemo(() => {
    if (!lastUpdatedAt) return 'Syncing...';
    return lastUpdatedAt.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [lastUpdatedAt]);

  const getStatusBadge = (status) => {
    const normalized = normalizeEventStatus(status);
    if (normalized === 'Published') {
      return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]';
    }
    if (normalized === 'Approved') {
      return 'bg-emerald-50 text-emerald-800 border border-emerald-200';
    }
    if (normalized === 'Pending') {
      return 'bg-amber-50 text-amber-800 border border-amber-200';
    }
    if (normalized === 'Rejected' || normalized === 'Cancelled') {
      return 'bg-red-50 text-red-700 border border-red-200';
    }
    if (normalized === 'Completed') {
      return 'bg-purple-50 text-purple-800 border border-purple-200';
    }
    return 'bg-gray-100 text-gray-600 border border-gray-200';
  };

  const headerSelectors = (
    <div className="flex items-center gap-4 lg:gap-5 flex-wrap">
            <div className="flex items-center gap-5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-3.5 py-1.5">
              <div>
                <label
                  htmlFor="adviser-school-year"
                  className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
                >
                  ACADEMIC YEAR
                </label>
                <select
                  id="adviser-school-year"
                  value={normalizedSchoolYear}
                  onChange={(e) => handleSchoolYearFilterChange(e.target.value)}
                  className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
                >
                  <option value="">All School Years</option>
                  {availableSchoolYears.map((yr) => {
                    const norm = normalizeSchoolYear(yr);
                    return (
                      <option key={norm} value={norm}>
                        {formatDisplaySchoolYear(norm)}
                      </option>
                    );
                  })}
                </select>
              </div>
    
              <div className="h-6 w-px bg-[#C6DFCF]" />
    
              <div>
                <label
                  htmlFor="adviser-semester"
                  className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
                >
                  SEMESTER
                </label>
                <select
                  id="adviser-semester"
                  value={semester}
                  onChange={(e) => handleSemesterFilterChange(e.target.value)}
                  className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
                >
                  <option value="">All Semesters</option>
                  {semesterOptions.map((sem) => (
                    <option key={sem} value={sem}>
                      {sem}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
  );

  return (
    <SidebarLayout
      key={notifRefreshKey}
      portalLabel="DEPARTMENT ADVISER"
      sectionLabel="WORKSPACE"
      navItems={ADVISER_NAV_ITEMS}
      headerTitle="Department Events"
      headerSubtitle="Department event proposals, clearances, and turnout oversight"
      headerCenter={headerSelectors}
      footerTagline={`Department-scoped access · ${departmentName}`}
    >
      <div className="space-y-6">
        {/* INSTITUTIONAL BANNER HEADER (Aligned with AdminReports) */}
        <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE8E0] pb-4">
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                DIVINE WORD COLLEGE OF CALAPAN · {departmentName.toUpperCase()}
              </p>
              <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 mt-1">
                Department Events
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Monitor department event proposals, Admin Office clearance statuses, turnout, and completion for{' '}
                <span className="font-semibold text-gray-900">
                  {activeTermLabel}
                </span>
                .
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => loadDepartmentEvents(true)}
                disabled={loading || refreshing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] text-xs font-semibold text-gray-700 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    loading || refreshing ? 'animate-spin' : ''
                  }`}
                />
                <span>Sync Data</span>
              </button>

              <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C5D9CE] bg-white text-xs font-semibold text-[#1D4B2C]">
                <Lock className="w-3.5 h-3.5" />
                <span>Read-only oversight</span>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 text-xs">
            <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  Academic Term
                </p>
                <p className="font-bold text-gray-900 mt-0.5">
                  {activeTermLabel}
                </p>
              </div>
              {!loading && counts.pending > 0 ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">
                  <AlertCircle className="w-3 h-3" />
                  {counts.pending} pending review
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]">
                  <CheckCircle2 className="w-3 h-3" />
                  No pending proposals
                </span>
              )}
            </div>

            <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                Last Synced
              </p>
              <p className="font-semibold text-gray-700 mt-0.5 tabular-nums">
                {syncedTimestampText}
              </p>
            </div>
          </div>
        </div>

        {/* ERROR BANNER */}
        {errorMsg && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        {/* 3-CARD KPI SUMMARY STRIP (Aligned with AdminReports) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Card 1: Total Department Events */}
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
              statusFilter === 'all'
                ? 'border-[#1D4B2C] bg-[#F7FAF8]'
                : 'border-gray-200/90 bg-white hover:border-[#1D4B2C]/50'
            }`}
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Total department events
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : counts.total}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1">
                {activeTermLabel}
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Calendar className="w-4 h-4" />
            </div>
          </button>

          {/* Card 2: Active & Upcoming Events */}
          <button
            type="button"
            onClick={() =>
              setStatusFilter((prev) =>
                prev === 'Published' ? 'all' : 'Published'
              )
            }
            className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
              statusFilter === 'Published'
                ? 'border-[#1D4B2C] bg-[#F7FAF8]'
                : 'border-gray-200/90 bg-white hover:border-[#1D4B2C]/50'
            }`}
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Active &amp; upcoming events
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : counts.upcoming}
              </p>
              <p className="text-[11px] text-amber-700 font-medium mt-1 tabular-nums">
                {counts.pending} pending · {counts.approved} approved ·{' '}
                {counts.published} published
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4" />
            </div>
          </button>

          {/* Card 3: Completed Events */}
          <button
            type="button"
            onClick={() =>
              setStatusFilter((prev) =>
                prev === 'Completed' ? 'all' : 'Completed'
              )
            }
            className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
              statusFilter === 'Completed'
                ? 'border-purple-400 bg-purple-50/40'
                : 'border-gray-200/90 bg-white hover:border-purple-300'
            }`}
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Completed events
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : counts.completed}
              </p>
              <p className="text-[11px] text-gray-400 mt-1 tabular-nums">
                {counts.rejected} rejected · {counts.cancelled} cancelled
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-700 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </button>
        </div>

        {/* EVENTS DIRECTORY CARD (Aligned with AdminReports) */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-gray-900">
                  Events Directory
                </h2>
                {!loading && (
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums">
                    {filteredEvents.length} records
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                All department events for {activeTermLabel}
              </p>
            </div>

            {(searchQuery || statusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('all');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-gray-50 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] text-xs font-semibold text-gray-600 transition-colors self-start sm:self-auto shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Reset Filters</span>
              </button>
            )}
          </div>

          {/* Search & Status Filter Pills Toolbar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative w-full lg:w-72">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by title, Event ID, venue, or officer..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C]"
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {[
                { id: 'all', label: 'All events', count: counts.total },
                { id: 'Pending', label: 'Pending', count: counts.pending },
                { id: 'Approved', label: 'Approved', count: counts.approved },
                { id: 'Rejected', label: 'Rejected', count: counts.rejected },
                { id: 'Cancelled', label: 'Cancelled', count: counts.cancelled },
                { id: 'Published', label: 'Published', count: counts.published },
                { id: 'Completed', label: 'Completed', count: counts.completed },
              ].map((pill) => {
                const isActive = statusFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setStatusFilter(pill.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors border cursor-pointer ${
                      isActive
                        ? 'bg-[#E1EFE6] text-[#1D4B2C] border-[#C5D9CE]'
                        : 'bg-white text-gray-600 border-gray-200 hover:bg-[#F2F7F4] hover:text-[#1D4B2C]'
                    }`}
                  >
                    <span>{pill.label}</span>
                    <span
                      className={`px-1.5 rounded-full text-[10.5px] font-bold tabular-nums ${
                        isActive
                          ? 'bg-white text-[#1D4B2C]'
                          : 'bg-gray-100 text-gray-600'
                      }`}
                    >
                      {pill.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Events Table (Aligned with AdminReports) */}
          <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                  <th className="py-3.5 px-4">Event ID</th>
                  <th className="py-3.5 px-3.5">Event Title</th>
                  <th className="py-3.5 px-3.5">Date &amp; Venue Schedule</th>
                  <th className="py-3.5 px-3.5">Registration &amp; Turnout</th>
                  <th className="py-3.5 px-3.5">Approval Status</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-gray-400">
                      Loading department events...
                    </td>
                  </tr>
                ) : paginatedEvents.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-gray-400">
                      No department events match the current filter for{' '}
                      {activeTermLabel}.
                    </td>
                  </tr>
                ) : (
                  paginatedEvents.map((ev, idx) => {
                    const sched = getEventScheduleFields(ev);
                    const regCount = Number(
                      ev.registered_count ?? ev.metrics?.registered_count ?? 0
                    );
                    const attCount = Number(
                      ev.attendance_count ?? ev.metrics?.attendance_count ?? 0
                    );
                    const capCount = Number(ev.max_registration_limit || 0);
                    const fillPct =
                      capCount > 0
                        ? Math.min(100, Math.round((regCount / capCount) * 100))
                        : regCount > 0
                          ? 100
                          : 0;
                    const normalizedStatus = normalizeEventStatus(ev);
                    const isCancelledOrRejected =
                      DISABLED_ACTION_STATUSES.has(normalizedStatus);

                    const organizerText =
                      ev.organizer_label ||
                      (ev.creator?.fullname
                        ? `Submitted by ${ev.creator.fullname}`
                        : `${departmentCode} Department`);

                    return (
                      <tr
                        key={ev.event_id}
                        className={`transition-colors hover:bg-[#F2F7F4]/80 ${
                          idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                        }`}
                      >
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span className="inline-block px-2 py-0.5 rounded bg-[#E1EFE6]/70 text-[#1D4B2C] font-mono text-[10.5px] font-semibold">
                            {ev.event_id}
                          </span>
                        </td>

                        <td className="py-3.5 px-3.5">
                          <p className="font-bold text-gray-900">{ev.title}</p>
                          <p className="text-[11px] text-gray-500 mt-0.5">
                            {organizerText}
                            {ev.audience_scope ? ` · ${ev.audience_scope}` : ''}
                          </p>
                        </td>

                        <td className="py-3.5 px-3.5 whitespace-nowrap">
                          <p className="font-semibold text-gray-900 tabular-nums">
                            {formatShortDate(sched.eventDate)}
                          </p>
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            {formatTimeAndVenue(
                              sched.startTime,
                              sched.endTime,
                              sched.venueName
                            )}
                          </p>
                        </td>

                        <td className="py-3.5 px-3.5 whitespace-nowrap">
                          <p className="font-bold text-gray-900 tabular-nums">
                            {capCount > 0
                              ? `${regCount} / ${capCount} registered`
                              : `${regCount} registered`}
                            {attCount > 0 ? ` · ${attCount} attended` : ''}
                          </p>
                          <div className="mt-1.5 h-1.5 w-24 rounded-full bg-gray-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#1D4B2C] transition-all"
                              style={{ width: `${fillPct}%` }}
                            />
                          </div>
                        </td>

                        <td className="py-3.5 px-3.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold ${getStatusBadge(
                              normalizedStatus
                            )}`}
                          >
                            {normalizedStatus}
                          </span>
                          {sched.clearanceStatus && (
                            <p className="text-[10.5px] text-gray-400 mt-1">
                              Venue: {sched.clearanceStatus}
                            </p>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={isCancelledOrRejected}
                            onClick={() => handleOpenDetailsModal(ev)}
                            title={
                              isCancelledOrRejected
                                ? `Actions disabled for ${normalizedStatus} events`
                                : 'View full event details'
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:border-[#C6DFCF] hover:bg-[#F2F7F4] text-xs font-semibold text-gray-700 hover:text-[#1D4B2C] transition-colors disabled:bg-gray-100 disabled:border-gray-200 disabled:text-gray-400 disabled:opacity-75 disabled:cursor-not-allowed disabled:pointer-events-none cursor-pointer"
                          >
                            <span>View Details</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-gray-500">
            <p className="tabular-nums">
              Showing{' '}
              <span className="font-semibold text-gray-800">
                {rangeStart}–{rangeEnd}
              </span>{' '}
              of{' '}
              <span className="font-semibold text-gray-800">
                {filteredEvents.length}
              </span>{' '}
              events
            </p>

            <p className="text-[11px] text-gray-400">
              All records for the selected term
            </p>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Previous</span>
              </button>

              {Array.from({ length: totalPages }, (_, idx) => idx + 1)
                .slice(
                  Math.max(0, safePage - 2),
                  Math.min(totalPages, safePage + 2)
                )
                .map((pageNum) => (
                  <button
                    key={pageNum}
                    type="button"
                    onClick={() => setCurrentPage(pageNum)}
                    className={`w-8 h-8 rounded-xl text-xs font-bold transition-colors cursor-pointer tabular-nums ${
                      pageNum === safePage
                        ? 'bg-[#1D4B2C] text-white'
                        : 'border border-gray-200 bg-white text-gray-700 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C]'
                    }`}
                  >
                    {pageNum}
                  </button>
                ))}

              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() =>
                  setCurrentPage((p) => Math.min(totalPages, p + 1))
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Adviser Monitoring Guidance Strip */}
          <div className="px-4 py-3 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] flex items-center gap-2.5 text-xs text-[#1D4B2C]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              <strong className="font-bold">
                Event lifecycle &amp; read-only oversight:
              </strong>{' '}
              Event proposals and facility clearances are reviewed by the Admin
              Office. Department officers set Published when launching
              registration, and Completed when unlocking post-event evaluations.
            </span>
          </div>
        </section>
      </div>

      <AdviserEventDetailsModal
        event={selectedEvent}
        onClose={() => setSelectedEvent(null)}
      />
    </SidebarLayout>
  );
}