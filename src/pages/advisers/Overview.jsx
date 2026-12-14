import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  LayoutGrid,
  UserCheck,
  CalendarDays,
  ClipboardCheck,
  Award,
  Calendar,
  ArrowRight,
  ChevronRight,
  Lock,
  Users,
  FileSpreadsheet,
  ShieldCheck,
  BarChart3,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const ADVISER_NAV_ITEMS = [
  { label: 'Overview', to: '/adviser/overview', icon: LayoutGrid },
  { label: 'Officer Access Management', to: '/adviser/accounts', icon: UserCheck },
  { label: 'Department Events', to: '/adviser/events', icon: Calendar },
  { label: 'Department Evaluations', to: '/adviser/evaluations', icon: ClipboardCheck },
  { label: 'Distributed Certificates', to: '/adviser/certificates', icon: Award },
  { label: 'Reports', to: '/adviser/reports', icon: BarChart3 },
];

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTER_OPTIONS = ['1st Semester', '2nd Semester'];

function sanitizeSemester(sem) {
  const clean = String(sem || '').trim();
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower === '1st' || lower === '1st sem' || lower === '1st semester') {
    return '1st Semester';
  }
  if (lower === '2nd' || lower === '2nd sem' || lower === '2nd semester') {
    return '2nd Semester';
  }
  return clean;
}

const EXCLUDED_EVENT_STATUSES = new Set([
  'rejected',
  'declined',
  'cancelled',
  'canceled',
]);

function isExcludedEventStatus(ev) {
  if (!ev || typeof ev !== 'object') return false;
  const candidates = [
    ev.approval_status,
    ev.oversight_status,
    ev.status,
    ev.display_status,
    ev.event_status,
  ];
  return candidates.some((val) =>
    EXCLUDED_EVENT_STATUSES.has(String(val || '').trim().toLowerCase())
  );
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

function resolveEventDateValue(ev) {
  if (!ev || typeof ev !== 'object') return '';

  const clearance = Array.isArray(ev.facility_clearances)
    ? ev.facility_clearances.find(
        (c) => String(c?.clearance_status || '').toLowerCase() === 'approved'
      ) ||
      ev.facility_clearances.find(
        (c) => String(c?.clearance_status || '').toLowerCase() !== 'superseded'
      ) ||
      ev.facility_clearances[0]
    : ev.facility_clearance || null;

  if (isOnlineEventModality(ev)) {
    return (
      ev.proposed_event_date ||
      ev.event_date ||
      clearance?.event_date ||
      clearance?.requested_date ||
      ev.start_date ||
      ev.created_at ||
      ''
    );
  }

  return (
    clearance?.event_date ||
    clearance?.requested_date ||
    ev.proposed_event_date ||
    ev.event_date ||
    ev.start_date ||
    ev.created_at ||
    ''
  );
}

export function normalizeSchoolYear(sy) {
  return String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();
}

export function formatDisplaySchoolYear(sy) {
  const clean = normalizeSchoolYear(sy);
  const match = clean.match(/^(\d{4})-(\d{4})$/);
  return match ? `${match[1]} – ${match[2]}` : clean || 'All School Years';
}

function parseDateSafe(value) {
  if (!value) return null;
  const str = String(value).trim();
  const dateOnlyMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (dateOnlyMatch) {
    const d = new Date(
      Number(dateOnlyMatch[1]),
      Number(dateOnlyMatch[2]) - 1,
      Number(dateOnlyMatch[3])
    );
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

function getSchoolYearFromDate(dateInput) {
  const d = parseDateSafe(dateInput);
  if (!d) return '';
  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  return month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
}

function matchesTermFilter(item, targetSY, targetSemester) {
  if (!item || typeof item !== 'object') return true;

  if (targetSY) {
    const explicitSY = normalizeSchoolYear(
      item.school_year ?? item.schoolYear ?? item.academic_year ?? ''
    );
    const dateRef =
      resolveEventDateValue(item) ||
      item.logged_at ||
      item.created_at ||
      '';
    const derivedSY = explicitSY || getSchoolYearFromDate(dateRef);
    if (derivedSY && derivedSY !== targetSY) {
      return false;
    }
  }

  if (targetSemester) {
    const explicitSem = sanitizeSemester(
      item.semester ?? item.term ?? item.active_semester ?? ''
    );
    if (
      explicitSem &&
      explicitSem.toLowerCase() !== targetSemester.toLowerCase()
    ) {
      return false;
    }
  }

  return true;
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

export function resolveAcademicTerm(
  activeAcademicTerm,
  fallbackYear = '',
  fallbackSemester = ''
) {
  if (!activeAcademicTerm) {
    return {
      schoolYear: normalizeSchoolYear(fallbackYear),
      semester: sanitizeSemester(fallbackSemester),
    };
  }

  if (typeof activeAcademicTerm === 'string') {
    const parts = activeAcademicTerm.split('·').map((s) => s.trim());
    return {
      schoolYear: normalizeSchoolYear(parts[0] || fallbackYear),
      semester: sanitizeSemester(parts[1] || fallbackSemester),
    };
  }

  const rawYear =
    activeAcademicTerm.school_year ??
    activeAcademicTerm.schoolYear ??
    activeAcademicTerm.year ??
    fallbackYear;

  const rawSemester =
    activeAcademicTerm.semester ??
    activeAcademicTerm.term ??
    fallbackSemester;

  return {
    schoolYear: normalizeSchoolYear(rawYear),
    semester: sanitizeSemester(rawSemester),
  };
}

function formatDateBadge(dateInput) {
  const d = parseDateSafe(dateInput);
  if (!d) return { day: '--', month: 'TBD' };
  return {
    day: String(d.getDate()).padStart(2, '0'),
    month: d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase(),
  };
}

function formatDateTimeDisplay(isoString) {
  const d = parseDateSafe(isoString);
  if (!d) return '—';
  const datePart = d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const timePart = d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return `${datePart}, ${timePart}`;
}

function formatTodayHeaderDate() {
  return new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatAuditEntry(raw, index = 0) {
  const rawAction = String(raw?.action_performed || raw?.activity || '').trim();
  const parts = rawAction
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);
  const code = (parts[0] || '').toUpperCase();

  let title =
    raw?.activity_title ||
    rawAction.replace(/\|/g, ' · ') ||
    'System activity recorded';
  let subtitle = raw?.activity_detail || '';

  if (code.includes('OFFICER') || code.includes('ROLE')) {
    title = 'Officer access updated';
    subtitle =
      parts.slice(1).join(' · ') || subtitle || 'Department officer roster';
  } else if (code.includes('CERTIFICATE')) {
    title = 'Certificates distributed';
    subtitle =
      parts.slice(1).join(' · ') || subtitle || 'Issued event certificates';
  } else if (code.includes('EVALUATION')) {
    title = 'Evaluation period closed';
    subtitle =
      parts.slice(1).join(' · ') || subtitle || 'Post-event evaluation survey';
  } else if (code.includes('COMPLETED') || code.includes('PUBLISHED')) {
    title = code.includes('COMPLETED')
      ? 'Event marked as completed'
      : 'Event published';
    subtitle = parts.slice(1).join(' · ') || subtitle || 'Department activity';
  }

  return {
    id: raw?.log_id || raw?.id || `audit-row-${index}`,
    title,
    subtitle,
    performedBy:
      raw?.actor_name || raw?.performed_by || 'Department Officer',
    actorRole:
      raw?.actor_role || raw?.performed_by_role || 'Organization Officer',
    loggedAt: raw?.logged_at || raw?.created_at || '',
    status: raw?.status || 'Recorded',
    recordCode:
      raw?.record_code ||
      (raw?.log_id ? `AUD-${String(raw.log_id).padStart(4, '0')}` : 'AUD-0000'),
  };
}

export default function Overview({ activeAcademicTerm: propAcademicTerm } = {}) {
  const authContext = useAuth();
  const profile = authContext?.profile || null;
  const effectiveAcademicTerm =
    propAcademicTerm ?? authContext?.activeAcademicTerm ?? null;

  const navigate = useNavigate();

  const userId = profile?.user_id || '';
  const departmentId = Number(profile?.department_id || 0);
  const profileDeptName = profile?.departments?.department_name || '';
  const profileDeptCode = profile?.departments?.department_code || '';

  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);

  const [availableSchoolYears, setAvailableSchoolYears] = useState(() =>
    readSharedSchoolYears()
  );
  const [availableSemesters, setAvailableSemesters] = useState(
    DEFAULT_SEMESTER_OPTIONS
  );
  const [termsLoaded, setTermsLoaded] = useState(false);
  const [notifRefreshKey] = useState(0);

  const initialTerm = useMemo(
    () => resolveAcademicTerm(effectiveAcademicTerm, '', ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [schoolYear, setSchoolYear] = useState(initialTerm.schoolYear);
  const [semester, setSemester] = useState(initialTerm.semester);

  const handleSchoolYearFilterChange = useCallback((nextVal) => {
    userSelectedSYRef.current = true;
    const cleanSY = normalizeSchoolYear(nextVal);
    setSchoolYear(cleanSY);
  }, []);

  const handleSemesterFilterChange = useCallback((nextVal) => {
    userSelectedSemRef.current = true;
    const cleanSem = sanitizeSemester(nextVal);
    setSemester(cleanSem);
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
          Array.from(
            new Set([...years, ...prev, ...readSharedSchoolYears()])
          ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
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

  useEffect(() => {
    if (!effectiveAcademicTerm) return;
    const resolved = resolveAcademicTerm(effectiveAcademicTerm, '', '');
    if (!userSelectedSYRef.current && resolved.schoolYear) {
      setSchoolYear(resolved.schoolYear);
    }
    if (!userSelectedSemRef.current && resolved.semester) {
      setSemester(resolved.semester);
    }
  }, [effectiveAcademicTerm]);

  const semesterOptions = useMemo(() => {
    const base =
      availableSemesters.length > 0
        ? availableSemesters.map(sanitizeSemester).filter(Boolean)
        : DEFAULT_SEMESTER_OPTIONS;
    const cleanSem = sanitizeSemester(semester);
    const merged =
      cleanSem && !base.includes(cleanSem) ? [cleanSem, ...base] : base;
    return Array.from(new Set([...merged, ...DEFAULT_SEMESTER_OPTIONS]));
  }, [availableSemesters, semester]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [banner, setBanner] = useState(null);
  const [overviewData, setOverviewData] = useState(null);

  const hasLoadedOnceRef = useRef(false);
  const fetchSeqRef = useRef(0);

  const normalizedSchoolYear = useMemo(
    () => normalizeSchoolYear(schoolYear),
    [schoolYear]
  );

  const fetchAdviserOverview = useCallback(
    async (isManualRefresh = false) => {
      if (!userId) return;

      const seq = ++fetchSeqRef.current;
      if (isManualRefresh) {
        setRefreshing(true);
      } else if (!hasLoadedOnceRef.current) {
        setLoading(true);
      }

      try {
        const data = await callProxy('getAdviserOverviewData', {
          department_id: departmentId || undefined,
          departmentId: departmentId || undefined,
          school_year: normalizedSchoolYear || undefined,
          schoolYear: normalizedSchoolYear || undefined,
          semester: semester || undefined,
        });
        if (seq !== fetchSeqRef.current) return;

        const payload = data?.data ?? data ?? {};
        setOverviewData(payload);
        setLastUpdatedAt(new Date());

        if (
          Array.isArray(payload?.availableSchoolYears) &&
          payload.availableSchoolYears.length > 0
        ) {
          setAvailableSchoolYears((prev) =>
            Array.from(
              new Set([
                ...prev,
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
                ...prev.map(sanitizeSemester).filter(Boolean),
                ...payload.availableSemesters
                  .map(sanitizeSemester)
                  .filter(Boolean),
              ])
            )
          );
        }

        hasLoadedOnceRef.current = true;
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        setBanner({
          type: 'error',
          text: `Failed to load department overview: ${
            err?.message || 'Unknown error'
          }`,
        });
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [userId, departmentId, normalizedSchoolYear, semester]
  );

  useEffect(() => {
    if (!termsLoaded) return;
    fetchAdviserOverview(false);
  }, [termsLoaded, fetchAdviserOverview]);

  const departmentName =
    overviewData?.department?.department_name ||
    profileDeptName ||
    'School of Information Technology';

  const departmentCode =
    overviewData?.department?.department_code ||
    profileDeptCode ||
    'SIT';

  const kpis = useMemo(() => {
    const rawKpis = overviewData?.kpis || {};
    return {
      activeOfficers: Number(rawKpis.active_officers ?? 0),
      studentOrgsCount: Number(rawKpis.student_orgs_count ?? 1),
      departmentEvents: Number(rawKpis.department_events ?? 0),
      completedEvents: Number(rawKpis.completed_events ?? 0),
      upcomingEvents: Number(rawKpis.upcoming_events ?? 0),
      evaluationResponsePct: Number(rawKpis.evaluation_response_pct ?? 0),
      responsesCount: Number(rawKpis.responses_count ?? 0),
      participantsCount: Number(rawKpis.participants_count ?? 0),
      certificatesDistributed: Number(rawKpis.certificates_distributed ?? 0),
      certificatesCompletedEvents: Number(
        rawKpis.certificates_completed_events ?? rawKpis.completed_events ?? 0
      ),
    };
  }, [overviewData]);

  const upcomingEvents = useMemo(() => {
    const list = Array.isArray(overviewData?.upcoming_events)
      ? overviewData.upcoming_events
      : Array.isArray(overviewData?.events)
        ? overviewData.events
        : [];

    return list
      .filter(
        (ev) =>
          !isExcludedEventStatus(ev) &&
          matchesTermFilter(ev, normalizedSchoolYear, semester)
      )
      .slice(0, 3)
      .map((ev, index) => {
        const isOnline = isOnlineEventModality(ev);
        const clearance = Array.isArray(ev.facility_clearances)
          ? ev.facility_clearances.find(
              (c) => String(c?.clearance_status || '').toLowerCase() === 'approved'
            ) || ev.facility_clearances[0]
          : ev.facility_clearance || null;

        const eventDate = resolveEventDateValue(ev);
        const venueName = isOnline
          ? ev.venue_name || 'Online'
          : clearance?.venues?.venue_name ||
            ev.venue_name ||
            ev.modality ||
            'Campus Facility';
        const timeLabel = clearance?.start_time || ev.start_time || 'Scheduled';

        return {
          id: ev.event_id || ev.id || `event-row-${index}`,
          title: ev.event_title || ev.title || 'Untitled Department Event',
          organizer:
            ev.organizer_name ||
            ev.organization_name ||
            `${departmentCode} Department`,
          timeLabel,
          venueName,
          dateBadge: formatDateBadge(eventDate),
          status: ev.display_status || ev.status || 'Upcoming',
        };
      });
  }, [overviewData, departmentCode, normalizedSchoolYear, semester]);

  const evaluationSnapshot = useMemo(() => {
    const snap = overviewData?.evaluation_snapshot || {};
    const avgRating = Number(snap.average_rating ?? 0);
    const responseRate = Number(
      snap.response_rate_pct ?? kpis.evaluationResponsePct ?? 0
    );
    const responses = Number(snap.responses_count ?? kpis.responsesCount ?? 0);
    const participants = Number(
      snap.participants_count ?? kpis.participantsCount ?? 0
    );

    let ratingLabel = 'Awaiting responses';
    if (avgRating >= 4.5) ratingLabel = 'Excellent satisfaction';
    else if (avgRating >= 3.8) ratingLabel = 'Good satisfaction';
    else if (avgRating > 0) ratingLabel = 'Needs attention';

    return {
      averageRating: avgRating > 0 ? avgRating.toFixed(1) : '0.0',
      ratingLabel,
      responseRate: Math.max(0, Math.min(100, Math.round(responseRate))),
      responses,
      participants,
    };
  }, [overviewData, kpis]);

  const auditRows = useMemo(() => {
    const list = Array.isArray(overviewData?.recent_audit_logs)
      ? overviewData.recent_audit_logs
      : Array.isArray(overviewData?.audit_logs)
        ? overviewData.audit_logs
        : [];
    return list
      .filter((item) => matchesTermFilter(item, normalizedSchoolYear, semester))
      .slice(0, 4)
      .map((item, idx) => formatAuditEntry(item, idx));
  }, [overviewData, normalizedSchoolYear, semester]);

  const scopedRecordCount = Number(
    overviewData?.scoped_records_count ??
      kpis.departmentEvents + kpis.certificatesDistributed + auditRows.length
  );

  const displaySchoolYearLabel = formatDisplaySchoolYear(normalizedSchoolYear);
  const displaySemesterLabel = semester || 'All Semesters';
  const activeTermLabel = `${displaySchoolYearLabel} · ${displaySemesterLabel}`;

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

  const headerSelectors = useMemo(
    () => (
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
    ),
    [
      departmentName,
      normalizedSchoolYear,
      handleSchoolYearFilterChange,
      availableSchoolYears,
      semester,
      handleSemesterFilterChange,
      semesterOptions,
    ]
  );

  return (
    <SidebarLayout
      key={notifRefreshKey}
      portalLabel="DEPARTMENT ADVISER"
      sectionLabel="WORKSPACE"
      navItems={ADVISER_NAV_ITEMS}
      headerTitle="Department Overview"
      headerSubtitle="Executive summary of officer access, department events, and evaluation outcomes"
      headerCenter={headerSelectors}
      footerTagline="Oversight, made simple. Monitor your department. Records remain preserved and read-only."
    >
      <div className="space-y-6">
        {/* INSTITUTIONAL BANNER HEADER */}
        <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE8E0] pb-4">
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                DIVINE WORD COLLEGE OF CALAPAN · {departmentName.toUpperCase()}
              </p>
              <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 mt-1">
                Department Overview
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Monitor department officer rosters, scheduled activities, evaluation response rates, and certificate distribution for{' '}
                <span className="font-semibold text-gray-900">
                  {activeTermLabel}
                </span>
                .
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => fetchAdviserOverview(true)}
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
                <Calendar className="w-3.5 h-3.5" />
                <span>{formatTodayHeaderDate()}</span>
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
              {!loading && kpis.activeOfficers > 0 ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums">
                  <CheckCircle2 className="w-3 h-3" />
                  {kpis.activeOfficers} active{' '}
                  {kpis.activeOfficers === 1 ? 'officer' : 'officers'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                  <AlertCircle className="w-3 h-3" />
                  No active officer assigned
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
        {banner && (
          <div
            role="alert"
            className={`flex items-start justify-between gap-4 rounded-xl border px-4 py-3 text-xs font-medium ${
              banner.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-[#C5D9CE] bg-[#E1EFE6] text-[#1D4B2C]'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs font-semibold underline opacity-80 hover:opacity-100 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* 4-CARD KPI SUMMARY STRIP */}
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() => navigate('/adviser/accounts')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#1D4B2C]/50 transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Active officers
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : kpis.activeOfficers}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1">
                Across {kpis.studentOrgsCount}{' '}
                {kpis.studentOrgsCount === 1
                  ? 'student organization'
                  : 'student organizations'}
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/adviser/events')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#1D4B2C]/50 transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Department events
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : kpis.departmentEvents}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1 tabular-nums">
                {kpis.completedEvents} completed · {kpis.upcomingEvents} upcoming
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <CalendarDays className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/adviser/evaluations')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#1D4B2C]/50 transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Evaluation response
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : `${evaluationSnapshot.responseRate}%`}
              </p>
              <p className="text-[11px] text-gray-400 mt-1 tabular-nums">
                {evaluationSnapshot.responses} of{' '}
                {evaluationSnapshot.participants} participants
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/adviser/certificates')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#1D4B2C]/50 transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Certificates distributed
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : kpis.certificatesDistributed}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1 tabular-nums">
                Across {kpis.certificatesCompletedEvents} completed events
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Award className="w-4 h-4" />
            </div>
          </button>
        </section>

        {/* MIDDLE TWO-COLUMN GRID: DEPARTMENT EVENTS + EVALUATION SNAPSHOT */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-4">
                <div>
                  <h2 className="text-base font-bold text-gray-900">
                    Department Events
                  </h2>
                  <p className="text-xs text-gray-500 mt-1">
                    Upcoming and active activities for {departmentCode}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => navigate('/adviser/events')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#C6DFCF] text-xs font-semibold text-[#1D4B2C] transition-colors shrink-0 cursor-pointer"
                >
                  <span>View all</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-3 divide-y divide-gray-100">
                {loading ? (
                  <div className="py-8 text-center text-xs text-gray-400">
                    Loading department events...
                  </div>
                ) : upcomingEvents.length === 0 ? (
                  <div className="py-8 text-center text-xs text-gray-400">
                    No department events scheduled for {activeTermLabel}.
                  </div>
                ) : (
                  upcomingEvents.map((ev) => (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => navigate('/adviser/events')}
                      className="w-full py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F2F7F4]/80 rounded-xl px-2 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="h-11 w-11 shrink-0 rounded-xl bg-[#E1EFE6] border border-[#C5D9CE] flex flex-col items-center justify-center text-[#1D4B2C]">
                          <span className="text-xs font-bold leading-none tabular-nums">
                            {ev.dateBadge.day}
                          </span>
                          <span className="text-[9px] font-bold tracking-wider uppercase mt-0.5">
                            {ev.dateBadge.month}
                          </span>
                        </div>

                        <div className="min-w-0">
                          <p className="text-xs sm:text-[13px] font-bold text-gray-900 truncate">
                            {ev.title}
                          </p>
                          <p className="text-[11px] text-gray-500 truncate mt-0.5">
                            {ev.organizer} · {ev.timeLabel} · {ev.venueName}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="inline-flex items-center rounded-full bg-[#E1EFE6] border border-[#C5D9CE] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#1D4B2C]">
                          {ev.status}
                        </span>
                        <ChevronRight className="h-3.5 w-3.5 text-gray-400" />
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="border-b border-gray-100 pb-4">
                <h2 className="text-base font-bold text-gray-900">
                  Evaluation Snapshot
                </h2>
                <p className="text-xs text-gray-500 mt-1">
                  Completed events · {displaySemesterLabel}
                </p>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
                      {loading ? '—' : evaluationSnapshot.averageRating}
                    </span>
                    <span className="text-xs text-gray-400 font-medium">
                      / 5.0
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-500 mt-0.5">
                    Average overall event rating
                  </p>
                </div>

                <span className="inline-flex items-center rounded-full bg-[#E1EFE6] border border-[#C5D9CE] px-3 py-1 text-[10.5px] font-semibold text-[#1D4B2C]">
                  {evaluationSnapshot.ratingLabel}
                </span>
              </div>

              <div className="mt-5 rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-gray-800">
                    Response rate
                  </span>
                  <span className="font-bold text-[#1D4B2C] tabular-nums">
                    {loading ? '—' : `${evaluationSnapshot.responseRate}%`}
                  </span>
                </div>

                <div className="mt-2.5 h-2 w-full rounded-full bg-[#EEF5F0] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#1D4B2C] transition-all duration-300"
                    style={{
                      width: `${loading ? 0 : evaluationSnapshot.responseRate}%`,
                    }}
                  />
                </div>

                <div className="mt-2 flex items-center justify-between text-[11px] text-gray-500 tabular-nums">
                  <span>{evaluationSnapshot.responses} responses</span>
                  <span>{evaluationSnapshot.participants} participants</span>
                </div>
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-gray-100">
              <button
                type="button"
                onClick={() => navigate('/adviser/evaluations')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4B2C] hover:underline cursor-pointer"
              >
                <span>View department evaluations</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* RECENT AUDIT ACTIVITY TABLE CARD */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-gray-900">
                  Recent Audit Activity
                </h2>
                {!loading && (
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums">
                    {auditRows.length} recent entries
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                A read-only history of changes and officer actions within{' '}
                {departmentName}.
              </p>
            </div>

            <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#C5D9CE] bg-[#F7FAF8] px-3 py-1.5 text-xs font-semibold text-[#1D4B2C]">
              <Lock className="h-3.5 w-3.5" />
              <span>Protected records</span>
            </span>
          </div>

          <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#EEF5F0] border-b border-[#D5E4DA] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                  <th className="py-3.5 px-4">Activity</th>
                  <th className="py-3.5 px-3.5">Performed By</th>
                  <th className="py-3.5 px-3.5">Date &amp; Time</th>
                  <th className="py-3.5 px-3.5">Status</th>
                  <th className="py-3.5 px-4 text-right">Record</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-gray-100 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-gray-400">
                      Loading recent department audit activity...
                    </td>
                  </tr>
                ) : auditRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-gray-400">
                      No recent audit activity recorded for {departmentCode} in{' '}
                      {activeTermLabel}.
                    </td>
                  </tr>
                ) : (
                  auditRows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className={`transition-colors hover:bg-[#F2F7F4]/80 ${
                        idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                      }`}
                    >
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-gray-900">
                          {row.title}
                        </div>
                        {row.subtitle && (
                          <div className="text-[11px] text-gray-500 mt-0.5">
                            {row.subtitle}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-3.5 whitespace-nowrap">
                        <div className="font-semibold text-gray-900">
                          {row.performedBy}
                        </div>
                        <div className="text-[11px] text-gray-400 mt-0.5">
                          {row.actorRole}
                        </div>
                      </td>
                      <td className="py-3.5 px-3.5 text-gray-600 whitespace-nowrap tabular-nums">
                        {formatDateTimeDisplay(row.loggedAt)}
                      </td>
                      <td className="py-3.5 px-3.5 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#C5D9CE] bg-[#E1EFE6] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#1D4B2C]">
                          <ShieldCheck className="h-3 w-3" />
                          <span>{row.status}</span>
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <span className="inline-block px-2 py-0.5 rounded bg-[#E1EFE6]/70 text-[#1D4B2C] font-mono text-[10.5px] font-semibold">
                          {row.recordCode}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Scoped Access Callout Strip */}
          <div className="px-4 py-3 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#1D4B2C]">
            <div className="flex items-center gap-2.5">
              <Lock className="w-4 h-4 shrink-0" />
              <span>
                <strong className="font-bold">Department-scoped oversight:</strong>{' '}
                All records remain preserved and read-only
                {scopedRecordCount > 0 ? ` (${scopedRecordCount} records)` : ''}.
              </span>
            </div>
            <span className="text-[11px] text-gray-500 tabular-nums shrink-0">
              Synced: {syncedTimestampText}
            </span>
          </div>
        </section>
      </div>
    </SidebarLayout>
  );
}