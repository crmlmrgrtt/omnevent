import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users,
  Plus,
  CalendarDays,
  ClipboardCheck,
  Clock,
  Calendar,
  CheckCircle2,
  ChevronRight,
  ArrowRight,
  Building2,
  LayoutDashboard,
  CalendarCheck,
  ScanLine,
  ClipboardList,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const OFFICER_NAV_ITEMS = [
  { label: 'Overview', to: '/officers/overview', icon: LayoutDashboard },
  { label: 'Student Masterlist', to: '/officers/masterlist', icon: Users },
  { label: 'Events', to: '/officers/events', icon: CalendarCheck },
  { label: 'Facility Schedule', to: '/officers/facilities', icon: Calendar },
  {
    label: 'Publish & Event Setup',
    to: '/officers/publish-event',
    icon: ScanLine,
  },
  { label: 'Attendance', to: '/officers/attendance', icon: ClipboardCheck },
  { label: 'Evaluations', to: '/officers/evaluations', icon: ClipboardList },
];

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester', 'Summer'];

const PENDING_STATUSES = new Set([
  'pending queue',
  'pending review',
  'pending',
  'facility pending',
]);

const REJECTED_STATUSES = new Set([
  'declined',
  'rejected',
  'cancelled',
  'canceled',
]);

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

/**
 * Resolves the latest event publication state from audit logs (when ordered
 * newest-first, or by timestamp) while respecting current approval_status.
 */
function resolvePublishedEventIds(logs = []) {
  const publishedIds = new Set();
  const seenEventIds = new Set();

  const nonPublishPrefixes = new Set([
    'EVENT_REJECTED',
    'EVENT_PROPOSAL_REJECTED',
    'EVENT_DECLINED',
    'EVENT_CANCELLED_BY_DEPT',
    'EVENT_CANCELLED',
    'EVENT_UNPUBLISHED',
    'EVENT_DRAFT_SAVED',
    'EVENT_SETUP_DRAFT_SAVED',
  ]);

  const sortedLogs = [...(Array.isArray(logs) ? logs : [])].sort((a, b) => {
    const tA = a?.created_at ? new Date(a.created_at).getTime() : 0;
    const tB = b?.created_at ? new Date(b.created_at).getTime() : 0;
    return tB - tA;
  });

  sortedLogs.forEach((log) => {
    const rawAction = String(log?.action_performed || '').trim();
    if (!rawAction) return;
    const parts = rawAction.split('|').map((p) => String(p || '').trim());
    const prefix = parts[0];
    const eventId = parts[1];
    if (!eventId) return;

    // Only consider the most recent status-changing log per event_id
    if (seenEventIds.has(eventId)) return;

    if (prefix === 'EVENT_PUBLISHED') {
      seenEventIds.add(eventId);
      publishedIds.add(eventId);
    } else if (nonPublishPrefixes.has(prefix)) {
      seenEventIds.add(eventId);
    }
  });

  return publishedIds;
}

function isEventCurrentlyPublished(ev, publishedIds) {
  const statusLower = String(ev?.approval_status || '')
    .trim()
    .toLowerCase();

  // Never mark rejected, cancelled, declined, or pending events as published
  if (REJECTED_STATUSES.has(statusLower) || PENDING_STATUSES.has(statusLower)) {
    return false;
  }

  if (statusLower === 'published') {
    return true;
  }

  if (statusLower !== 'approved') {
    return false;
  }

  const eventIdStr = String(ev?.event_id ?? '').trim();
  const displayCodeStr = String(ev?.displayCode ?? '').trim();

  return (
    (eventIdStr && publishedIds.has(eventIdStr)) ||
    (displayCodeStr && publishedIds.has(displayCodeStr))
  );
}

export default function Overview() {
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

  // Dashboard Metrics & Lists via Worker Proxy
  const [totalStudents, setTotalStudents] = useState(0);
  const [attendanceRate, setAttendanceRate] = useState('0.0%');
  const [events, setEvents] = useState([]);
  const [facilityRequests, setFacilityRequests] = useState([]);
  const [loading, setLoading] = useState(true);

  // Main Panel Mode Toggle ('events' | 'facilities') & Sub-Filter Tabs
  const [requestViewMode, setRequestViewMode] = useState('events');
  const [requestTab, setRequestTab] = useState('all'); // 'all' | 'pending' | 'approved' | 'rejected'
  const [facilityTab, setFacilityTab] = useState('all'); // 'all' | 'pending' | 'approved' | 'rejected'

  const handleSchoolYearChange = useCallback((val) => {
    userSelectedSYRef.current = true;
    setSchoolYear(normalizeSchoolYear(val));
    setRequestTab('all');
    setFacilityTab('all');
  }, []);

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    setSemester(String(val || '').trim());
    setRequestTab('all');
    setFacilityTab('all');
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
          Array.from(new Set([...years, ...prev, ...readSharedSchoolYears()])).sort(
            (a, b) => b.localeCompare(a, undefined, { numeric: true })
          )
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
            setSchoolYear(nextSY);
          }
        }

        if (!userSelectedSemRef.current) {
          const nextSem = String(termData.activeSemester || '').trim();
          if (nextSem) {
            setSemester(nextSem);
          }
        }
      } catch {
        if (!active) return;
        setSchoolYearOptions((prev) =>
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
  }, [profile?.department_id]);

  const fetchDashboardData = useCallback(async () => {
    if (!profile?.department_id) {
      setLoading(false);
      return;
    }
    setLoading(true);

    try {
      const targetSY = normalizeSchoolYear(schoolYear);
      const targetSem = String(semester || '').trim();

      const payload = await callProxy('getOfficerOverviewDashboard', {
        departmentId: profile.department_id,
        department_id: profile.department_id,
        schoolYear: targetSY || undefined,
        school_year: targetSY || undefined,
        semester: targetSem || undefined,
      });

      const data = payload?.data || payload || {};

      if (
        Array.isArray(data?.availableSchoolYears) &&
        data.availableSchoolYears.length > 0
      ) {
        setSchoolYearOptions((prev) =>
          Array.from(
            new Set([
              ...prev,
              ...data.availableSchoolYears
                .map(normalizeSchoolYear)
                .filter(Boolean),
            ])
          ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        );
      }

      if (
        Array.isArray(data?.availableSemesters) &&
        data.availableSemesters.length > 0
      ) {
        setSemesterOptions((prev) =>
          Array.from(
            new Set(
              [
                ...DEFAULT_SEMESTERS,
                ...prev,
                ...data.availableSemesters.map((s) => String(s || '').trim()),
              ].filter(Boolean)
            )
          )
        );
      }

      const rawExcluded = Array.isArray(data?.excludedIds)
        ? data.excludedIds
        : [];
      const excludedIds = new Set(
        rawExcluded.map((id) => String(id || '').trim().toLowerCase())
      );

      // 1. Count Enrolled Students from Active Term Masterlist Entries
      const entries = Array.isArray(data?.masterlistEntries)
        ? data.masterlistEntries
        : [];
      const termEntries = entries.filter((entry) =>
        matchesAcademicTerm(
          {
            schoolYear: entry?.school_year ?? entry?.schoolYear ?? '',
            semester: entry?.semester ?? '',
            dateStr: entry?.created_at || '',
          },
          targetSY,
          targetSem
        )
      );
      const validCount = termEntries.filter((entry) => {
        const idNorm = String(entry?.dwcc_id_number || '')
          .trim()
          .toLowerCase();
        return idNorm && !excludedIds.has(idNorm);
      }).length;
      setTotalStudents(validCount);

      // 2. Track Latest Published Event IDs from Audit Logs
      const publishedIds = resolvePublishedEventIds(data?.auditLogs);

      const rawEvents = Array.isArray(data?.events) ? data.events : [];
      const collectedClearances = [];

      const normalizedEvents = rawEvents.map((ev) => {
        const displayCode = String(ev.event_id).startsWith('EVT-')
          ? String(ev.event_id).trim()
          : `EVT-${new Date(ev.created_at || Date.now()).getFullYear()}-${String(
              ev.event_id
            ).padStart(3, '0')}`;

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

        const effectiveDate =
          primaryFc?.event_date || ev.event_date || ev.created_at || null;

        clearances.forEach((fc, idx) => {
          const fcVenueObj = Array.isArray(fc?.venues)
            ? fc.venues[0]
            : fc?.venues;
          collectedClearances.push({
            ...fc,
            clearanceKey: fc?.clearance_id ?? `${ev.event_id}-fc-${idx}`,
            eventId: ev.event_id,
            eventTitle: ev.title,
            eventCode: displayCode,
            venueName: fcVenueObj?.venue_name || 'Facility TBA',
            schoolYear: ev.school_year ?? fc?.school_year ?? '',
            semester: ev.semester ?? fc?.semester ?? '',
            effectiveDate:
              fc?.event_date || ev.event_date || ev.created_at || null,
          });
        });

        const validRegs = (ev.event_registrations || []).filter((r) =>
          ['Registered', 'Walk-In Pre-Added'].includes(r.registration_status)
        );

        const candidateEvent = {
          ...ev,
          displayCode,
        };
        const isPublished = isEventCurrentlyPublished(
          candidateEvent,
          publishedIds
        );

        const hasPendingClearance = clearances.some((c) =>
          PENDING_STATUSES.has(
            String(c.clearance_status || '')
              .trim()
              .toLowerCase()
          )
        );

        const rawApproval = String(ev.approval_status || '').trim();
        const displayStatus = isPublished
          ? 'Published'
          : rawApproval === 'Approved' && hasPendingClearance
          ? 'Facility Pending'
          : rawApproval;

        return {
          ...ev,
          displayCode,
          eventDate: primaryFc?.event_date || ev.event_date || null,
          effectiveDate,
          startTime: primaryFc?.start_time || null,
          endTime: primaryFc?.end_time || null,
          venueName: venueObj?.venue_name || 'Online / TBA',
          regCount: validRegs.length,
          attCount: (ev.attendance_logs || []).length,
          isPublished,
          hasPendingClearance,
          displayStatus,
        };
      });

      const termEvents = normalizedEvents.filter((ev) =>
        matchesAcademicTerm(
          {
            schoolYear: ev.school_year,
            semester: ev.semester,
            dateStr: ev.effectiveDate,
          },
          targetSY,
          targetSem
        )
      );

      const uniqueClearances = Array.from(
        new Map(
          collectedClearances.map((item) => [String(item.clearanceKey), item])
        ).values()
      ).filter((fc) =>
        matchesAcademicTerm(
          {
            schoolYear: fc.schoolYear,
            semester: fc.semester,
            dateStr: fc.effectiveDate,
          },
          targetSY,
          targetSem
        )
      );

      setEvents(termEvents);
      setFacilityRequests(uniqueClearances);

      // 3. Compute Live Attendance Rate from Registrations & Attendance Logs
      const totalRegs = termEvents.reduce((sum, e) => sum + e.regCount, 0);
      const totalAtt = termEvents.reduce((sum, e) => sum + e.attCount, 0);
      if (totalRegs > 0) {
        const pct = Math.min(100, (totalAtt / totalRegs) * 100).toFixed(1);
        setAttendanceRate(`${pct}%`);
      } else {
        setAttendanceRate('0.0%');
      }
    } catch {
      setTotalStudents(0);
      setAttendanceRate('0.0%');
      setEvents([]);
      setFacilityRequests([]);
    } finally {
      setLoading(false);
    }
  }, [profile?.department_id, schoolYear, semester]);

  useEffect(() => {
    if (!termsLoaded) return;
    fetchDashboardData();
  }, [termsLoaded, fetchDashboardData]);

  const combinedSchoolYearOptions = useMemo(() => {
    const derivedFromEvents = events
      .map((ev) =>
        normalizeSchoolYear(
          ev.school_year || getSchoolYearFromDate(ev.effectiveDate)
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
      .map((ev) => resolveSemesterFromRecord(ev.semester, ev.effectiveDate))
      .filter(Boolean);
    return Array.from(
      new Set([...DEFAULT_SEMESTERS, ...semesterOptions, ...derivedFromEvents])
    );
  }, [semesterOptions, events]);

  // Derived Counts from Live Events & Facility Clearances
  const pendingEvents = useMemo(
    () =>
      events.filter((e) => {
        const statusLower = String(e.approval_status || '')
          .trim()
          .toLowerCase();
        return PENDING_STATUSES.has(statusLower) || e.hasPendingClearance;
      }),
    [events]
  );

  const approvedEvents = useMemo(
    () =>
      events.filter(
        (e) =>
          String(e.approval_status || '').trim() === 'Approved' && !e.isPublished
      ),
    [events]
  );

  const upcomingEvents = useMemo(
    () =>
      events.filter(
        (e) =>
          ['Approved', 'Published'].includes(
            String(e.approval_status || '').trim()
          ) && e.isPublished
      ),
    [events]
  );

  const openEvalEvents = useMemo(
    () => events.filter((e) => Boolean(e.evaluation_unlocked)),
    [events]
  );

  const filteredRequests = useMemo(() => {
    if (requestTab === 'pending') return pendingEvents;
    if (requestTab === 'approved') {
      return events.filter(
        (e) => String(e.approval_status || '').trim() === 'Approved'
      );
    }
    if (requestTab === 'rejected') {
      return events.filter((e) =>
        REJECTED_STATUSES.has(
          String(e.approval_status || '')
            .trim()
            .toLowerCase()
        )
      );
    }
    return events;
  }, [events, requestTab, pendingEvents]);

  const filteredFacilityRequests = useMemo(() => {
    if (facilityTab === 'pending') {
      return facilityRequests.filter((fc) =>
        PENDING_STATUSES.has(
          String(fc.clearance_status || '')
            .trim()
            .toLowerCase()
        )
      );
    }
    if (facilityTab === 'approved') {
      return facilityRequests.filter(
        (fc) => String(fc.clearance_status || '').trim() === 'Approved'
      );
    }
    if (facilityTab === 'rejected') {
      return facilityRequests.filter((fc) =>
        REJECTED_STATUSES.has(
          String(fc.clearance_status || '')
            .trim()
            .toLowerCase()
        )
      );
    }
    return facilityRequests;
  }, [facilityRequests, facilityTab]);

  const formatDate = (isoDate) => {
    if (!isoDate) return 'Date TBA';
    const [y, m, d] = String(isoDate).split('-').map(Number);
    if (!y || !m || !d) return isoDate;
    return new Date(y, m - 1, d).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const formatTimeRange = (start, end) => {
    if (!start || !end) return 'Schedule TBA';
    const fmt = (t) => {
      const [h, m] = String(t).split(':');
      const hour = Number(h);
      const suffix = hour >= 12 ? 'PM' : 'AM';
      const h12 = hour % 12 || 12;
      return `${h12}:${m} ${suffix}`;
    };
    return `${fmt(start)} – ${fmt(end)}`;
  };

  const getMonthDayBadge = (isoDate) => {
    if (!isoDate) return { month: 'TBA', day: '--' };
    const [y, m, d] = String(isoDate).split('-').map(Number);
    const dt = y && m && d ? new Date(y, m - 1, d) : new Date(isoDate);
    return {
      month: dt.toLocaleDateString('en-US', { month: 'short' }).toUpperCase(),
      day: String(dt.getDate()).padStart(2, '0'),
    };
  };

  const getStatusBadgeStyle = (status) => {
    switch (status) {
      case 'Pending Queue':
      case 'Pending Review':
      case 'Pending':
      case 'Facility Pending':
        return 'bg-amber-50 text-amber-800 border border-amber-200/80';
      case 'Approved':
        return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]';
      case 'Published':
        return 'bg-sky-50 text-sky-800 border border-sky-200/80';
      case 'Declined':
      case 'Rejected':
      case 'Cancelled':
        return 'bg-red-50 text-red-700 border border-red-200/80';
      default:
        return 'bg-gray-100 text-gray-600 border border-gray-200/80';
    }
  };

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

  return (
    <SidebarLayout
      portalLabel="OFFICER PORTAL"
      navItems={OFFICER_NAV_ITEMS}
      headerCenter={headerSelectors}
      footerTagline="DWCC · Campus management"
    >
      <div className="space-y-6">
        {/* HERO SECTION */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
              {profile?.departments?.department_name || 'DEPARTMENT WORKSPACE'}
            </p>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
              Your department, at a glance.
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Manage students, coordinate events, and keep campus life moving.
            </p>
          </div>

          <button
            type="button"
            onClick={() => navigate('/officers/create-event')}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors shadow-2xs shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Create event request</span>
          </button>
        </div>

        {/* 4-CARD KPI SUMMARY STRIP */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Total Students */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500">
                Total students
              </span>
              <div className="w-8 h-8 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center">
                <Users className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-gray-900 tracking-tight">
                {loading ? '—' : totalStudents.toLocaleString()}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Enrolled in active roster
              </p>
            </div>
          </div>

          {/* Pending Requests */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500">
                Pending requests
              </span>
              <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
                <Clock className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-gray-900 tracking-tight">
                {loading ? '—' : String(pendingEvents.length)}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">Awaiting review</p>
            </div>
          </div>

          {/* Upcoming Events */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500">
                Upcoming events
              </span>
              <div className="w-8 h-8 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center">
                <Calendar className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-gray-900 tracking-tight">
                {loading ? '—' : String(upcomingEvents.length)}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Scheduled in selected scope
              </p>
            </div>
          </div>

          {/* Attendance Rate */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500">
                Attendance rate
              </span>
              <div className="w-8 h-8 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center">
                <CheckCircle2 className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-gray-900 tracking-tight">
                {loading ? '—' : attendanceRate}
              </p>
              <p className="text-[11px] font-semibold text-[#1D4B2C] mt-1">
                Verified via RFID check-in
              </p>
            </div>
          </div>
        </div>

        {/* BOTTOM SECTION: EVENT / FACILITY TOGGLE PANEL (8 cols) + COMING UP NEXT & NEXT STEPS (4 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Segmented Toggle Card: Event requests | Facility requests */}
          <section className="lg:col-span-8 rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-gray-900">
                    {requestViewMode === 'events'
                      ? 'Event requests'
                      : 'Facility requests'}
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {requestViewMode === 'events'
                      ? 'Track approvals and keep your activities on course.'
                      : 'View submitted campus venue clearances and approval status.'}
                  </p>
                </div>

                <div
                  role="tablist"
                  aria-label="Requests view switcher"
                  className="inline-grid grid-cols-2 p-1 rounded-xl bg-[#F2F7F4] border border-[#D4E4DA] shrink-0"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={requestViewMode === 'events'}
                    onClick={() => setRequestViewMode('events')}
                    className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      requestViewMode === 'events'
                        ? 'bg-[#1D4B2C] text-white shadow-2xs'
                        : 'text-gray-600 hover:text-[#1D4B2C]'
                    }`}
                  >
                    <CalendarDays className="w-3.5 h-3.5" />
                    <span>Event requests</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={requestViewMode === 'facilities'}
                    onClick={() => setRequestViewMode('facilities')}
                    className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      requestViewMode === 'facilities'
                        ? 'bg-[#1D4B2C] text-white shadow-2xs'
                        : 'text-gray-600 hover:text-[#1D4B2C]'
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Facility requests</span>
                  </button>
                </div>
              </div>

              {requestViewMode === 'events' ? (
                <>
                  {/* Event Filter Pills + View All */}
                  <div className="flex items-center justify-between gap-3 mt-4 pb-4 border-b border-gray-100 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      {[
                        { id: 'all', label: 'All' },
                        { id: 'pending', label: 'Pending' },
                        { id: 'approved', label: 'Approved' },
                        { id: 'rejected', label: 'Rejected' },
                      ].map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setRequestTab(tab.id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                            requestTab === tab.id
                              ? 'bg-[#E1EFE6] text-[#1D4B2C]'
                              : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => navigate('/officers/events')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:underline shrink-0 cursor-pointer"
                    >
                      <span>View all</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Event Requests Table */}
                  <div className="overflow-x-auto mt-2">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                          <th className="py-3 pr-4">EVENT NAME</th>
                          <th className="py-3 px-3">EVENT DATE</th>
                          <th className="py-3 px-3">VENUE</th>
                          <th className="py-3 pl-3 text-right">STATUS</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-xs">
                        {loading ? (
                          <tr>
                            <td
                              colSpan="4"
                              className="py-8 text-center text-gray-400"
                            >
                              Loading department requests...
                            </td>
                          </tr>
                        ) : filteredRequests.length === 0 ? (
                          <tr>
                            <td
                              colSpan="4"
                              className="py-8 text-center text-gray-400"
                            >
                              No event requests.
                            </td>
                          </tr>
                        ) : (
                          filteredRequests.map((ev) => (
                            <tr
                              key={ev.event_id}
                              onClick={() => navigate('/officers/publish-event')}
                              className="hover:bg-[#F7FAF8] cursor-pointer transition-colors group"
                            >
                              <td className="py-3.5 pr-4">
                                <p className="font-bold text-gray-900 group-hover:text-[#1D4B2C] transition-colors">
                                  {ev.title}
                                </p>
                                <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                                  {ev.displayCode}
                                </p>
                              </td>
                              <td className="py-3.5 px-3 text-gray-600 whitespace-nowrap">
                                {formatDate(ev.eventDate)}
                              </td>
                              <td className="py-3.5 px-3 text-gray-600">
                                {ev.venueName}
                              </td>
                              <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-2">
                                  <span
                                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${getStatusBadgeStyle(
                                      ev.displayStatus
                                    )}`}
                                  >
                                    {ev.displayStatus}
                                  </span>
                                  <ChevronRight className="w-3.5 h-3.5 text-gray-300 group-hover:text-gray-600" />
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <>
                  {/* Facility Filter Pills + View All */}
                  <div className="flex items-center justify-between gap-3 mt-4 pb-4 border-b border-gray-100 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      {[
                        { id: 'all', label: 'All' },
                        { id: 'pending', label: 'Pending' },
                        { id: 'approved', label: 'Approved' },
                        { id: 'rejected', label: 'Rejected' },
                      ].map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setFacilityTab(tab.id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                            facilityTab === tab.id
                              ? 'bg-[#E1EFE6] text-[#1D4B2C]'
                              : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => navigate('/officers/facilities')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:underline shrink-0 cursor-pointer"
                    >
                      <span>View all</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Facility Requests Table */}
                  <div className="overflow-x-auto mt-2">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                          <th className="py-3 pr-4">FACILITY / VENUE</th>
                          <th className="py-3 px-3">EVENT</th>
                          <th className="py-3 px-3">DATE &amp; TIME</th>
                          <th className="py-3 pl-3 text-right">STATUS</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-xs">
                        {loading ? (
                          <tr>
                            <td
                              colSpan="4"
                              className="py-8 text-center text-gray-400"
                            >
                              Loading facility requests...
                            </td>
                          </tr>
                        ) : filteredFacilityRequests.length === 0 ? (
                          <tr>
                            <td
                              colSpan="4"
                              className="py-8 text-center text-gray-400"
                            >
                              No facility requests.
                            </td>
                          </tr>
                        ) : (
                          filteredFacilityRequests.map((fc) => (
                            <tr
                              key={fc.clearanceKey}
                              onClick={() => navigate('/officers/facilities')}
                              className="hover:bg-[#F7FAF8] cursor-pointer transition-colors group"
                            >
                              <td className="py-3.5 pr-4">
                                <p className="font-bold text-gray-900 group-hover:text-[#1D4B2C] transition-colors">
                                  {fc.venueName}
                                </p>
                                <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                                  {fc.eventCode}
                                </p>
                              </td>
                              <td className="py-3.5 px-3 text-gray-700 font-medium">
                                {fc.eventTitle}
                              </td>
                              <td className="py-3.5 px-3 text-gray-600 whitespace-nowrap">
                                <div>{formatDate(fc.event_date)}</div>
                                <div className="text-[11px] text-gray-400">
                                  {formatTimeRange(fc.start_time, fc.end_time)}
                                </div>
                              </td>
                              <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-2">
                                  <span
                                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${getStatusBadgeStyle(
                                      fc.clearance_status || 'Pending Queue'
                                    )}`}
                                  >
                                    {fc.clearance_status || 'Pending Queue'}
                                  </span>
                                  <ChevronRight className="w-3.5 h-3.5 text-gray-300 group-hover:text-gray-600" />
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </section>

          {/* RIGHT COLUMN: COMING UP NEXT + YOUR NEXT STEPS */}
          <div className="lg:col-span-4 space-y-5">
            {/* Coming Up Next Card */}
            <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between">
                  <div>
                    <h2 className="text-base font-bold text-gray-900">
                      Coming up next
                    </h2>
                    <p className="text-xs text-gray-400 mt-0.5">
                      {new Date().toLocaleDateString('en-US', {
                        month: 'long',
                        year: 'numeric',
                      })}
                    </p>
                  </div>
                  <div className="w-8 h-8 rounded-lg bg-[#F2F7F4] text-gray-500 flex items-center justify-center">
                    <Calendar className="w-4 h-4" />
                  </div>
                </div>

                <div className="mt-5 space-y-4">
                  {upcomingEvents.length === 0 ? (
                    <p className="text-xs text-gray-400 py-6 text-center">
                      No upcoming approved or published events yet.
                    </p>
                  ) : (
                    upcomingEvents.slice(0, 3).map((ev) => {
                      const badge = getMonthDayBadge(ev.eventDate);
                      return (
                        <div
                          key={ev.event_id}
                          className="flex items-start gap-3.5 pb-3.5 border-b border-gray-100 last:border-b-0 last:pb-0"
                        >
                          <div className="w-11 h-12 rounded-xl bg-[#1D4B2C] text-white flex flex-col items-center justify-center shrink-0">
                            <span className="text-[9px] font-bold tracking-wider uppercase text-emerald-200">
                              {badge.month}
                            </span>
                            <span className="text-sm font-bold leading-tight">
                              {badge.day}
                            </span>
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-gray-900 truncate">
                              {ev.title}
                            </p>
                            <p className="text-[11px] text-gray-500 mt-0.5">
                              {formatTimeRange(ev.startTime, ev.endTime)}
                            </p>
                            <p className="text-[11px] text-gray-400 truncate">
                              {ev.venueName}
                            </p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => navigate('/officers/facilities')}
                className="mt-5 pt-4 border-t border-gray-100 w-full flex items-center justify-between text-xs font-semibold text-[#1D4B2C] hover:underline cursor-pointer"
              >
                <span>View facility schedule</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </section>

            {/* Your Next Steps Card */}
            <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs flex flex-col justify-between">
              <div>
                <h2 className="text-base font-bold text-gray-900">
                  Your next steps
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  A little progress goes a long way.
                </p>

                <div className="mt-5 space-y-3.5">
                  {/* Step 1: Pending Requests */}
                  <button
                    type="button"
                    onClick={() => navigate('/officers/facilities')}
                    className="w-full flex items-center justify-between gap-3 p-2.5 rounded-xl hover:bg-[#F7FAF8] transition-colors text-left group cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-amber-50 text-amber-800 text-xs font-bold flex items-center justify-center shrink-0">
                        {String(pendingEvents.length)}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-gray-900 truncate">
                          Review pending requests
                        </p>
                        <p className="text-[11px] text-gray-400 truncate">
                          {pendingEvents.length} requests need your attention
                        </p>
                      </div>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-gray-400 group-hover:text-[#1D4B2C] shrink-0" />
                  </button>

                  {/* Step 2: Approved Events Ready to Publish */}
                  <button
                    type="button"
                    onClick={() => navigate('/officers/publish-event')}
                    className="w-full flex items-center justify-between gap-3 p-2.5 rounded-xl hover:bg-[#F7FAF8] transition-colors text-left group cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-sky-50 text-sky-800 text-xs font-bold flex items-center justify-center shrink-0">
                        {String(approvedEvents.length)}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-gray-900 truncate">
                          Publish approved events
                        </p>
                        <p className="text-[11px] text-gray-400 truncate">
                          {approvedEvents.length} events are ready to go live
                        </p>
                      </div>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-gray-400 group-hover:text-[#1D4B2C] shrink-0" />
                  </button>

                  {/* Step 3: Open Evaluations */}
                  <button
                    type="button"
                    onClick={() => navigate('/officers/evaluations')}
                    className="w-full flex items-center justify-between gap-3 p-2.5 rounded-xl hover:bg-[#F7FAF8] transition-colors text-left group cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] text-xs font-bold flex items-center justify-center shrink-0">
                        {String(openEvalEvents.length)}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-gray-900 truncate">
                          Manage event evaluations
                        </p>
                        <p className="text-[11px] text-gray-400 truncate">
                          {openEvalEvents.length} evaluation forms currently active
                        </p>
                      </div>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-gray-400 group-hover:text-[#1D4B2C] shrink-0" />
                  </button>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </SidebarLayout>
  );
}