import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  CheckCircle2,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  UserCheck,
  Calendar,
  ClipboardCheck,
  Award,
  X,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import AdviserEventDetailsModal from './EventDetailsModal';

const PAGE_SIZE = 8;
const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTER_OPTIONS = ['1st Semester', '2nd Semester', 'Summer'];

export const ADVISER_NAV_ITEMS = [
  {
    label: 'Overview',
    to: '/adviser/overview',
    icon: LayoutGrid,
  },
  {
    label: 'Officer Access Management',
    to: '/adviser/accounts',
    icon: UserCheck,
  },
  {
    label: 'Department Events',
    to: '/adviser/events',
    icon: Calendar,
  },
  {
    label: 'Department Evaluations',
    to: '/adviser/evaluations',
    icon: ClipboardCheck,
  },
  {
    label: 'Distributed Certificates',
    to: '/adviser/certificates',
    icon: Award,
  },
];

// Event lifecycle:
// Pending -> Project Proposal Approved / Approved / Rejected -> Published (officer) -> Completed (officer unlocked evaluation)
const ADVISER_ALLOWED_STATUSES = [
  { value: 'Pending', label: 'Pending' },
  { value: 'Project Proposal Approved', label: 'Project Proposal Approved' },
  { value: 'Approved', label: 'Approved' },
  { value: 'Rejected', label: 'Rejected' },
];

const ADVISER_ALLOWED_STATUS_SET = new Set(
  ADVISER_ALLOWED_STATUSES.map((s) => s.value)
);

const FINAL_ADVISER_STATUSES = new Set([
  'Approved',
  'Rejected',
  'Cancelled',
  'Published',
  'Completed',
]);

const DISABLED_ACTION_STATUSES = new Set(['Cancelled', 'Rejected']);

function normalizeEventStatus(ev) {
  const raw =
    typeof ev === 'string'
      ? ev
      : ev?.approval_status ?? ev?.oversight_status ?? ev?.status ?? 'Pending';
  const trimmed = String(raw || '').trim();
  if (!trimmed) return 'Pending';
  if (trimmed === 'Declined') return 'Rejected';
  if (trimmed === 'Canceled') return 'Cancelled';
  return trimmed;
}

const normalizeSchoolYear = (sy) =>
  String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();

const formatDisplaySchoolYear = (sy) => {
  const clean = normalizeSchoolYear(sy);
  const match = clean.match(/^(\d{4})-(\d{4})$/);
  return match ? `${match[1]} – ${match[2]}` : clean || 'All School Years';
};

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

function resolveEventSemester(ev) {
  const explicit = String(
    ev?.semester ?? ev?.term ?? ev?.active_semester ?? ''
  ).trim();
  if (explicit) return explicit;

  const dateStr = ev?.event_date || ev?.start_date || ev?.created_at || '';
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

function matchesEventTerm(ev, targetSY, targetSem) {
  if (!ev || typeof ev !== 'object') return true;

  if (targetSY) {
    const explicitSY = normalizeSchoolYear(
      ev.school_year ?? ev.schoolYear ?? ev.academic_year ?? ''
    );
    const derivedSY = getSchoolYearFromDate(
      ev.event_date || ev.start_date || ev.created_at || ''
    );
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
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatTimeAndVenue(startTime, venueName) {
  let timePart = '';
  if (startTime) {
    const [h, m] = String(startTime).split(':');
    const hour = Number(h);
    if (!Number.isNaN(hour)) {
      const suffix = hour >= 12 ? 'PM' : 'AM';
      const h12 = hour % 12 || 12;
      timePart = `${String(h12).padStart(2, '0')}:${m || '00'} ${suffix}`;
    }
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
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedEvent, setSelectedEvent] = useState(null);

  const [statusModalEvent, setStatusModalEvent] = useState(null);
  const [nextApprovalStatus, setNextApprovalStatus] = useState(
    'Project Proposal Approved'
  );
  const [reviewRemarks, setReviewRemarks] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const departmentName =
    departmentInfo?.department_name ||
    profile?.departments?.department_name ||
    'School of Information Technology';

  const handleSchoolYearChange = useCallback((val) => {
    userSelectedSYRef.current = true;
    setSchoolYear(normalizeSchoolYear(val));
  }, []);

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    setSemester(String(val || '').trim());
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
          ? termData.semesters.map((s) => String(s || '').trim()).filter(Boolean)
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
          const nextSem = String(termData.activeSemester || '').trim();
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

  const loadDepartmentEvents = useCallback(async () => {
    if (!departmentId) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMsg('');

    try {
      const data = await callProxy('getAdviserDepartmentEvents', {
        department_id: departmentId,
        departmentId,
        school_year: schoolYear || undefined,
        schoolYear: schoolYear || undefined,
        semester: semester || undefined,
      });

      const payload = data?.data ?? data ?? {};

      setDepartmentInfo(payload?.department || null);
      setEvents(Array.isArray(payload?.events) ? payload.events : []);

      if (
        Array.isArray(payload?.availableSchoolYears) &&
        payload.availableSchoolYears.length > 0
      ) {
        setAvailableSchoolYears((prev) =>
          Array.from(
            new Set([
              ...(Array.isArray(prev) ? prev : []),
              ...payload.availableSchoolYears
                .map(normalizeSchoolYear)
                .filter(Boolean),
            ])
          ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        );
      }

      if (
        Array.isArray(payload?.availableSemesters) &&
        payload.availableSemesters.length > 0
      ) {
        setAvailableSemesters((prev) =>
          Array.from(
            new Set([
              ...DEFAULT_SEMESTER_OPTIONS,
              ...(Array.isArray(prev) ? prev : []),
              ...payload.availableSemesters.map((s) => String(s || '').trim()),
            ].filter(Boolean))
          )
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to load department events.'
      );
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }, [departmentId, schoolYear, semester]);

  useEffect(() => {
    if (!termsLoaded) return;
    loadDepartmentEvents();
  }, [termsLoaded, loadDepartmentEvents]);

  useEffect(() => {
    setCurrentPage(1);
  }, [schoolYear, semester, statusFilter, searchQuery]);

  const combinedSchoolYearOptions = useMemo(() => {
    const derivedFromEvents = events
      .map((ev) =>
        normalizeSchoolYear(
          ev.school_year ||
            ev.schoolYear ||
            getSchoolYearFromDate(ev.event_date || ev.start_date || ev.created_at)
        )
      )
      .filter(Boolean);
    return Array.from(
      new Set([
        ...availableSchoolYears.map(normalizeSchoolYear).filter(Boolean),
        ...derivedFromEvents,
        ...readSharedSchoolYears(),
      ])
    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [availableSchoolYears, events]);

  const semesterOptions = useMemo(() => {
    const base =
      availableSemesters.length > 0
        ? availableSemesters
        : DEFAULT_SEMESTER_OPTIONS;
    return semester && !base.includes(semester) ? [semester, ...base] : base;
  }, [availableSemesters, semester]);

  const termScopedEvents = useMemo(() => {
    const targetSY = normalizeSchoolYear(schoolYear);
    const targetSem = String(semester || '').trim();
    return events.filter((ev) => matchesEventTerm(ev, targetSY, targetSem));
  }, [events, schoolYear, semester]);

  const openStatusModal = (ev) => {
    const current = normalizeEventStatus(ev);
    if (DISABLED_ACTION_STATUSES.has(current) || FINAL_ADVISER_STATUSES.has(current)) {
      return;
    }

    setSuccessMsg('');
    setErrorMsg('');
    setStatusModalEvent(ev);

    if (current === 'Pending') {
      setNextApprovalStatus('Project Proposal Approved');
    } else if (ADVISER_ALLOWED_STATUS_SET.has(current)) {
      setNextApprovalStatus(current);
    } else {
      setNextApprovalStatus('Project Proposal Approved');
    }

    setReviewRemarks('');
  };

  const handleOpenDetailsModal = (ev) => {
    const current = normalizeEventStatus(ev);
    if (DISABLED_ACTION_STATUSES.has(current)) return;
    setSelectedEvent(ev);
  };

  const handleUpdateEventStatus = async (e) => {
    e.preventDefault();
    if (!statusModalEvent?.event_id) return;

    if (!ADVISER_ALLOWED_STATUS_SET.has(nextApprovalStatus)) {
      setErrorMsg(
        'Selected approval status is not allowed for Department Advisers.'
      );
      return;
    }

    const trimmedRemarks = reviewRemarks.trim();
    if (nextApprovalStatus === 'Rejected' && !trimmedRemarks) {
      setErrorMsg('A reason is required when rejecting an event.');
      return;
    }

    setUpdatingStatus(true);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      await callProxy('updateAdviserEventStatus', {
        event_id: statusModalEvent.event_id,
        department_id: departmentId,
        approval_status: nextApprovalStatus,
        remarks: trimmedRemarks || undefined,
      });

      const updatedTitle = statusModalEvent.title || statusModalEvent.event_id;

      setStatusModalEvent(null);
      setReviewRemarks('');
      setSuccessMsg(
        `Updated "${updatedTitle}" status to ${nextApprovalStatus}.`
      );

      await loadDepartmentEvents();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to update event status.'
      );
    } finally {
      setUpdatingStatus(false);
    }
  };

  const closeStatusModal = () => {
    if (updatingStatus) return;
    setStatusModalEvent(null);
    setReviewRemarks('');
  };

  const counts = useMemo(() => {
    let pending = 0;
    let proposalApproved = 0;
    let approved = 0;
    let rejected = 0;
    let cancelled = 0;
    let published = 0;
    let completed = 0;

    termScopedEvents.forEach((ev) => {
      const status = normalizeEventStatus(ev);
      if (status === 'Pending') pending += 1;
      else if (status === 'Project Proposal Approved') proposalApproved += 1;
      else if (status === 'Approved') approved += 1;
      else if (status === 'Rejected') rejected += 1;
      else if (status === 'Cancelled') cancelled += 1;
      else if (status === 'Published') published += 1;
      else if (status === 'Completed') completed += 1;
    });

    const upcoming = pending + proposalApproved + approved + published;

    return {
      total: termScopedEvents.length,
      upcoming,
      pending,
      proposalApproved,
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

      return (
        String(ev.event_id || '').toLowerCase().includes(q) ||
        String(ev.title || '').toLowerCase().includes(q) ||
        String(ev.venue_name || '').toLowerCase().includes(q) ||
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

  const displaySY = formatDisplaySchoolYear(schoolYear);
  const displaySem = semester || 'All Semesters';

  const getStatusBadge = (status) => {
    const normalized = normalizeEventStatus(status);
    switch (normalized) {
      case 'Published':
        return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]';
      case 'Approved':
        return 'bg-emerald-50 text-emerald-800 border border-emerald-200/80';
      case 'Project Proposal Approved':
        return 'bg-sky-50 text-sky-800 border border-sky-200/80';
      case 'Pending':
        return 'bg-amber-50 text-amber-800 border border-amber-200/80';
      case 'Rejected':
      case 'Cancelled':
        return 'bg-red-50 text-red-700 border border-red-200/80';
      case 'Completed':
        return 'bg-purple-50 text-purple-800 border border-purple-200/80';
      default:
        return 'bg-gray-100 text-gray-600 border border-gray-200/80';
    }
  };

  const headerSelectors = (
    <div className="flex items-center gap-4 lg:gap-5 flex-wrap">
      <div className="hidden sm:block">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          Assigned Department
        </p>
        <p className="text-xs font-bold text-gray-900 mt-1">{departmentName}</p>
      </div>

      <div className="hidden sm:block h-6 w-px bg-gray-200" />

      <div>
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          Academic Year
        </p>
        <select
          value={normalizeSchoolYear(schoolYear)}
          onChange={(e) => handleSchoolYearChange(e.target.value)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-1"
        >
          <option value="">All School Years</option>
          {combinedSchoolYearOptions.map((sy) => (
            <option key={sy} value={sy}>
              {formatDisplaySchoolYear(sy)}
            </option>
          ))}
        </select>
      </div>

      <div className="h-6 w-px bg-gray-200" />

      <div>
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          Semester
        </p>
        <select
          value={semester}
          onChange={(e) => handleSemesterChange(e.target.value)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-1"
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
  );

  return (
    <SidebarLayout
      key={notifRefreshKey}
      portalLabel="DEPARTMENT ADVISER"
      navItems={ADVISER_NAV_ITEMS}
      headerCenter={headerSelectors}
      footerTagline={`Department-scoped access · ${departmentName}`}
    >
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
              Department Events
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Review department event requests, approve proposals or events, and monitor publishing and evaluation completion.
            </p>
          </div>

          <div className="inline-flex items-center px-3.5 py-1.5 rounded-full border border-gray-200 bg-white text-xs font-semibold text-gray-700 shadow-2xs shrink-0">
            {schoolYear ? `Academic year ${displaySY}` : displaySY}
          </div>
        </div>

        {errorMsg && !statusModalEvent && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        {successMsg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 flex items-center justify-between gap-3">
            <span>{successMsg}</span>
            <button
              type="button"
              onClick={() => setSuccessMsg('')}
              className="text-[11px] font-semibold underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* 3 SUMMARY KPI CARDS */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs">
            <p className="text-xs font-medium text-gray-500">
              Total department events
            </p>
            <p className="text-2xl font-bold text-gray-900 mt-2">
              {loading ? '—' : counts.total}
            </p>
            <p className="text-[11px] text-gray-400 mt-1.5">
              {displaySY} · {displaySem}
            </p>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs">
            <p className="text-xs font-medium text-gray-500">
              Active &amp; upcoming events
            </p>
            <p className="text-2xl font-bold text-gray-900 mt-2">
              {loading ? '—' : counts.upcoming}
            </p>
            <p className="text-[11px] text-gray-400 mt-1.5">
              {counts.pending} pending · {counts.proposalApproved} proposal approved ·{' '}
              {counts.approved} approved · {counts.published} published
            </p>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs">
            <p className="text-xs font-medium text-gray-500">Completed events</p>
            <p className="text-2xl font-bold text-gray-900 mt-2">
              {loading ? '—' : counts.completed}
            </p>
            <p className="text-[11px] text-gray-400 mt-1.5">
              {counts.rejected} rejected · {counts.cancelled} cancelled · Unlocked evaluation marks completion
            </p>
          </div>
        </div>

        {/* EVENTS DIRECTORY CARD */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Events directory
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                All department events for {displaySY} · {displaySem}
              </p>
            </div>
            <p className="text-xs font-medium text-gray-400">
              {loading ? 'Loading...' : `${filteredEvents.length} event records`}
            </p>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative w-full lg:w-72">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by event title or Event ID"
                className="w-full pl-9 pr-3.5 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C]"
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {[
                { id: 'all', label: 'All events', count: counts.total },
                { id: 'Pending', label: 'Pending', count: counts.pending },
                {
                  id: 'Project Proposal Approved',
                  label: 'Project Proposal Approved',
                  count: counts.proposalApproved,
                },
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
                    className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                      isActive
                        ? 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]'
                        : 'bg-white text-gray-600 border border-gray-200 hover:bg-[#F2F7F4] hover:text-[#1D4B2C]'
                    }`}
                  >
                    <span>{pill.label}</span>
                    <span
                      className={`text-[11px] font-bold ${
                        isActive ? 'text-[#1D4B2C]' : 'text-gray-400'
                      }`}
                    >
                      {pill.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-y border-gray-100">
                  <th className="py-3 px-4">EVENT ID</th>
                  <th className="py-3 px-3">EVENT TITLE</th>
                  <th className="py-3 px-3">DATE &amp; VENUE SCHEDULE</th>
                  <th className="py-3 px-3">REGISTRATION COUNT</th>
                  <th className="py-3 px-3">APPROVAL STATUS</th>
                  <th className="py-3 px-4 text-right">ACTIONS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan="6" className="py-10 text-center text-gray-400">
                      Loading department events...
                    </td>
                  </tr>
                ) : paginatedEvents.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="py-10 text-center text-gray-400">
                      No department events match the current filter for {displaySY} · {displaySem}.
                    </td>
                  </tr>
                ) : (
                  paginatedEvents.map((ev) => {
                    const regCount = Number(ev.registered_count || 0);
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
                    const isUpdateDisabled =
                      isCancelledOrRejected ||
                      FINAL_ADVISER_STATUSES.has(normalizedStatus) ||
                      updatingStatus;

                    return (
                      <tr
                        key={ev.event_id}
                        className="hover:bg-[#F7FAF8] transition-colors"
                      >
                        <td className="py-4 px-4 font-mono text-[11px] font-medium text-gray-500 whitespace-nowrap">
                          {ev.event_id}
                        </td>

                        <td className="py-4 px-3">
                          <p className="font-bold text-gray-900">{ev.title}</p>
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            {ev.organizer_label}
                          </p>
                        </td>

                        <td className="py-4 px-3 whitespace-nowrap">
                          <p className="font-semibold text-gray-900">
                            {formatShortDate(ev.event_date)}
                          </p>
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            {formatTimeAndVenue(ev.start_time, ev.venue_name)}
                          </p>
                        </td>

                        <td className="py-4 px-3 whitespace-nowrap">
                          <p className="font-bold text-gray-900">
                            {capCount > 0
                              ? `${regCount} / ${capCount}`
                              : `${regCount} registered`}
                          </p>
                          <div className="mt-1.5 h-1.5 w-24 rounded-full bg-gray-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#1D4B2C] transition-all"
                              style={{ width: `${fillPct}%` }}
                            />
                          </div>
                        </td>

                        <td className="py-4 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-semibold ${getStatusBadge(
                              normalizedStatus
                            )}`}
                          >
                            {normalizedStatus}
                          </span>
                        </td>

                        <td className="py-4 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={isUpdateDisabled}
                              onClick={() => openStatusModal(ev)}
                              title={
                                isCancelledOrRejected
                                  ? `Actions disabled for ${normalizedStatus} events`
                                  : FINAL_ADVISER_STATUSES.has(normalizedStatus)
                                  ? `Status locked (${normalizedStatus})`
                                  : 'Update event status'
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1D4B2C] hover:bg-[#163a22] text-xs font-semibold text-white transition-colors disabled:bg-gray-200 disabled:text-gray-500 disabled:opacity-75 disabled:cursor-not-allowed disabled:pointer-events-none"
                            >
                              <span>Update Status</span>
                            </button>

                            <button
                              type="button"
                              disabled={isCancelledOrRejected}
                              onClick={() => handleOpenDetailsModal(ev)}
                              title={
                                isCancelledOrRejected
                                  ? `Actions disabled for ${normalizedStatus} events`
                                  : 'View event details'
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:border-[#1D4B2C] hover:bg-[#F2F7F4] text-xs font-semibold text-gray-800 hover:text-[#1D4B2C] transition-colors disabled:bg-gray-100 disabled:border-gray-200 disabled:text-gray-400 disabled:opacity-75 disabled:cursor-not-allowed disabled:pointer-events-none"
                            >
                              <span>View Event Details</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-gray-100 text-xs text-gray-500">
            <p>
              Showing {rangeStart}–{rangeEnd} of {filteredEvents.length} events
            </p>

            <p className="text-[11px] text-gray-400">
              All records for the selected term
            </p>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-45 disabled:pointer-events-none"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Previous</span>
              </button>

              {Array.from({ length: totalPages }, (_, idx) => idx + 1).map(
                (pageNum) => (
                  <button
                    key={pageNum}
                    type="button"
                    onClick={() => setCurrentPage(pageNum)}
                    className={`w-8 h-8 rounded-lg text-xs font-bold transition-colors ${
                      pageNum === safePage
                        ? 'bg-[#1D4B2C] text-white'
                        : 'border border-gray-200 bg-white text-gray-700 hover:bg-[#F2F7F4]'
                    }`}
                  >
                    {pageNum}
                  </button>
                )
              )}

              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() =>
                  setCurrentPage((p) => Math.min(totalPages, p + 1))
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-45 disabled:pointer-events-none"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* ADVISER APPROVAL GUIDANCE BANNER */}
        <div className="rounded-xl border border-[#DCE8E0] bg-[#F2F7F4] px-4 py-3 flex items-center gap-2.5 text-xs text-[#1D4B2C]">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span className="font-semibold">Event lifecycle &amp; adviser decisions</span>
          <span className="text-[#365B43]">
            Events start as Pending upon creation. Adviser decisions set Project Proposal Approved, Approved, or Rejected (reason required). Officers set Published when publishing, and Completed when unlocking evaluation.
          </span>
        </div>
      </div>

      {/* UPDATE EVENT STATUS MODAL */}
      {statusModalEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="adviser-status-modal-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="adviser-status-modal-title"
                  className="text-lg font-bold text-gray-900"
                >
                  Update Event Status
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {statusModalEvent.title} · {statusModalEvent.event_id}
                </p>
              </div>
              <button
                type="button"
                onClick={closeStatusModal}
                disabled={updatingStatus}
                aria-label="Close modal"
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 disabled:opacity-45"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateEventStatus} className="space-y-4 text-xs">
              {errorMsg && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 font-medium text-red-700">
                  {errorMsg}
                </div>
              )}

              <div>
                <label className="block font-semibold text-gray-700 mb-1">
                  Approval Status
                </label>
                <select
                  value={nextApprovalStatus}
                  onChange={(e) => {
                    setErrorMsg('');
                    setNextApprovalStatus(e.target.value);
                  }}
                  className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-gray-900 focus:border-[#1D4B2C] focus:outline-none"
                >
                  {ADVISER_ALLOWED_STATUSES.map((st) => (
                    <option key={st.value} value={st.value}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-gray-700 mb-1">
                  {nextApprovalStatus === 'Rejected'
                    ? 'Reason for Rejection (Required)'
                    : 'Adviser Notes / Remarks (Optional)'}
                </label>
                <textarea
                  rows={3}
                  required={nextApprovalStatus === 'Rejected'}
                  value={reviewRemarks}
                  onChange={(e) => setReviewRemarks(e.target.value)}
                  placeholder={
                    nextApprovalStatus === 'Rejected'
                      ? 'State the reason for rejecting this event...'
                      : 'Add approval notes or feedback for the department officers...'
                  }
                  className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs text-gray-900 focus:border-[#1D4B2C] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={closeStatusModal}
                  disabled={updatingStatus}
                  className="rounded-xl border border-gray-200 bg-white px-4 py-2 font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-45"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={updatingStatus}
                  className="rounded-xl bg-[#1D4B2C] px-4 py-2 font-semibold text-white hover:bg-[#163a22] disabled:opacity-50"
                >
                  {updatingStatus ? 'Saving...' : 'Save Status'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <AdviserEventDetailsModal
        event={selectedEvent}
        onClose={() => setSelectedEvent(null)}
      />
    </SidebarLayout>
  );
}