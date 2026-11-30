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
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const ADVISER_NAV_ITEMS = [
  { label: 'Overview', to: '/adviser/overview', icon: LayoutGrid, },
  { label: 'Officer Access Management', to: '/adviser/accounts', icon: UserCheck, },
  { label: 'Department Events', to: '/adviser/events', icon: Calendar, },
  { label: 'Department Evaluations', to: '/adviser/evaluations', icon: ClipboardCheck, },
  { label: 'Distributed Certificates', to: '/adviser/certificates', icon: Award, },
];

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTER_OPTIONS = ['1st Semester', '2nd Semester', 'Summer'];

export function normalizeSchoolYear(sy) {
  return String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();
}

export function formatDisplaySchoolYear(sy) {
  const clean = normalizeSchoolYear(sy);
  const match = clean.match(/^(\d{4})-(\d{4})$/);
  return match ? `${match[1]} – ${match[2]}` : clean || 'All School Years';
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
      item.event_date ||
      item.start_date ||
      item.logged_at ||
      item.created_at ||
      '';
    const derivedSY = explicitSY || getSchoolYearFromDate(dateRef);
    if (derivedSY && derivedSY !== targetSY) {
      return false;
    }
  }

  if (targetSemester) {
    const explicitSem = String(
      item.semester ?? item.term ?? item.active_semester ?? ''
    ).trim();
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
      semester: String(fallbackSemester || '').trim(),
    };
  }

  if (typeof activeAcademicTerm === 'string') {
    const parts = activeAcademicTerm.split('·').map((s) => s.trim());
    return {
      schoolYear: normalizeSchoolYear(parts[0] || fallbackYear),
      semester: String(parts[1] || fallbackSemester || '').trim(),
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
    semester: String(rawSemester || '').trim(),
  };
}

function parseDateSafe(value) {
  if (!value) return null;
  const str = String(value).trim();
  const dateOnlyMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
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
  return new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function formatTimeShort(dateInput = new Date()) {
  const d = parseDateSafe(dateInput) || new Date();
  return d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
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

  // Academic term options and active selection
  const [availableSchoolYears, setAvailableSchoolYears] = useState(() =>
    readSharedSchoolYears()
  );
  const [availableSemesters, setAvailableSemesters] = useState(
    DEFAULT_SEMESTER_OPTIONS
  );
  const [termsLoaded, setTermsLoaded] = useState(false);
  const [notifRefreshKey, setNotifRefreshKey] = useState(0);

  const initialTerm = useMemo(
    () => resolveAcademicTerm(effectiveAcademicTerm, '', ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [schoolYear, setSchoolYear] = useState(initialTerm.schoolYear);
  const [semester, setSemester] = useState(initialTerm.semester);

  const handleSchoolYearFilterChange = useCallback(
    (nextVal) => {
      userSelectedSYRef.current = true;
      const cleanSY = normalizeSchoolYear(nextVal);
      setSchoolYear(cleanSY);
      dispatchNotification({
        targetUserId: userId || null,
        title: 'Adviser Term Filter Updated',
        messageBody: `School year scope switched to ${formatDisplaySchoolYear(cleanSY)}.`,
      });
    },
    [dispatchNotification, userId]
  );

  const handleSemesterFilterChange = useCallback(
    (nextVal) => {
      userSelectedSemRef.current = true;
      const cleanSem = String(nextVal || '').trim();
      setSemester(cleanSem);
      dispatchNotification({
        targetUserId: userId || null,
        title: 'Adviser Semester Filter Updated',
        messageBody: `Semester scope switched to ${cleanSem || 'All Semesters'}.`,
      });
    },
    [dispatchNotification, userId]
  );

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
        ? availableSemesters
        : DEFAULT_SEMESTER_OPTIONS;
    return semester && !base.includes(semester) ? [semester, ...base] : base;
  }, [availableSemesters, semester]);

  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState(null);
  const [overviewData, setOverviewData] = useState(null);

  const hasLoadedOnceRef = useRef(false);
  const fetchSeqRef = useRef(0);

  const normalizedSchoolYear = useMemo(
    () => normalizeSchoolYear(schoolYear),
    [schoolYear]
  );

  const fetchAdviserOverview = useCallback(
    async ({ notifyOnSync = false } = {}) => {
      if (!userId) return;

      const seq = ++fetchSeqRef.current;
      if (!hasLoadedOnceRef.current) {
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
                ...prev,
                ...payload.availableSemesters
                  .map((s) => String(s || '').trim())
                  .filter(Boolean),
              ])
            )
          );
        }

        hasLoadedOnceRef.current = true;

        if (notifyOnSync) {
          await dispatchNotification({
            targetUserId: userId,
            title: 'Department Overview Synced',
            messageBody: `Refreshed ${
              payload?.department?.department_code || profileDeptCode || 'department'
            } overview metrics (${formatDisplaySchoolYear(
              normalizedSchoolYear
            )} · ${semester || 'All Semesters'}).`,
          });
        }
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
        }
      }
    },
    [
      userId,
      departmentId,
      normalizedSchoolYear,
      semester,
      dispatchNotification,
      profileDeptCode,
    ]
  );

  useEffect(() => {
    if (!termsLoaded) return;
    fetchAdviserOverview();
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
      .filter((ev) => matchesTermFilter(ev, normalizedSchoolYear, semester))
      .slice(0, 3)
      .map((ev, index) => {
        const clearance = Array.isArray(ev.facility_clearances)
          ? ev.facility_clearances.find(
              (c) => c.clearance_status === 'Approved'
            ) || ev.facility_clearances[0]
          : ev.facility_clearance || null;

        const eventDate =
          clearance?.requested_date ||
          ev.event_date ||
          ev.start_date ||
          ev.created_at;
        const venueName =
          clearance?.venues?.venue_name ||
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

  const headerSelectors = useMemo(
    () => (
      <div className="flex flex-wrap items-center gap-4 text-xs">
        <div className="flex flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
            Assigned Department
          </span>
          <span className="font-semibold text-gray-900 mt-0.5">
            {departmentName}
          </span>
        </div>

        <div className="h-7 w-px bg-gray-200/80 hidden xl:block" />

        <div className="flex flex-col">
          <label
            htmlFor="adviser-school-year"
            className="text-[10px] font-semibold uppercase tracking-wider text-gray-400"
          >
            School Year
          </label>
          <select
            id="adviser-school-year"
            value={normalizedSchoolYear}
            onChange={(e) => handleSchoolYearFilterChange(e.target.value)}
            className="mt-0.5 rounded-md border border-gray-200 bg-white px-2 py-1 text-xs font-medium text-gray-800 focus:border-[#1D4B2C] focus:outline-none"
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

        <div className="flex flex-col">
          <label
            htmlFor="adviser-semester"
            className="text-[10px] font-semibold uppercase tracking-wider text-gray-400"
          >
            Semester
          </label>
          <select
            id="adviser-semester"
            value={semester}
            onChange={(e) => handleSemesterFilterChange(e.target.value)}
            className="mt-0.5 rounded-md border border-gray-200 bg-white px-2 py-1 text-xs font-medium text-gray-800 focus:border-[#1D4B2C] focus:outline-none"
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
    ),
    [
      departmentName,
      normalizedSchoolYear,
      handleSchoolYearFilterChange,
      availableSchoolYears,
      semester,
      handleSemesterFilterChange,
      semesterOptions,
      fetchAdviserOverview,
    ]
  );

  return (
    <SidebarLayout
      key={notifRefreshKey}
      portalLabel="DEPARTMENT ADVISER"
      sectionLabel="WORKSPACE"
      navItems={ADVISER_NAV_ITEMS}
      headerTitle="Department Overview"
      headerSubtitle={`${departmentName} · ${displaySchoolYearLabel} · ${displaySemesterLabel}`}
      headerCenter={headerSelectors}
      footerTagline="Oversight, made simple. Monitor your department. Records remain preserved and read-only."
    >
      <div className="space-y-5">
        {/* Page Heading + Current Date Pill */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
              Department overview
            </h1>
            <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
              A clear view of your officers, activities, and department records.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 self-start sm:self-auto rounded-lg border border-gray-200/85 bg-white px-3.5 py-2 text-xs font-medium text-gray-700 shadow-2xs">
            <Calendar className="h-3.5 w-3.5 text-[#1D4B2C]" />
            <span>{formatTodayHeaderDate()}</span>
          </div>
        </div>

        {/* Error Banner */}
        {banner && (
          <div
            role="alert"
            className={`flex items-start justify-between gap-4 rounded-xl border px-4 py-3 text-xs sm:text-sm ${
              banner.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs font-semibold underline opacity-80 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* 4 KPI Summary Cards */}
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="rounded-xl border border-gray-200/85 bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-gray-500">
                Active officers
              </span>
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#EAF2ED] text-[#1D4B2C]">
                <Users className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="mt-3 text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 tabular-nums">
              {loading ? '—' : kpis.activeOfficers}
            </p>
            <p className="mt-1 text-[11px] text-gray-400">
              Across {kpis.studentOrgsCount}{' '}
              {kpis.studentOrgsCount === 1
                ? 'student organization'
                : 'student organizations'}
            </p>
          </div>

          <div className="rounded-xl border border-gray-200/85 bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-gray-500">
                Department events
              </span>
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#EAF2ED] text-[#1D4B2C]">
                <CalendarDays className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="mt-3 text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 tabular-nums">
              {loading ? '—' : kpis.departmentEvents}
            </p>
            <p className="mt-1 text-[11px] text-gray-400 tabular-nums">
              {kpis.completedEvents} completed · {kpis.upcomingEvents} upcoming
            </p>
          </div>

          <div className="rounded-xl border border-gray-200/85 bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-gray-500">
                Evaluation response
              </span>
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#EAF2ED] text-[#1D4B2C]">
                <FileSpreadsheet className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="mt-3 text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 tabular-nums">
              {loading ? '—' : `${evaluationSnapshot.responseRate}%`}
            </p>
            <p className="mt-1 text-[11px] text-gray-400 tabular-nums">
              {evaluationSnapshot.responses} of {evaluationSnapshot.participants}{' '}
              participants
            </p>
          </div>

          <div className="rounded-xl border border-gray-200/85 bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-gray-500">
                Certificates distributed
              </span>
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#EAF2ED] text-[#1D4B2C]">
                <Award className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="mt-3 text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 tabular-nums">
              {loading ? '—' : kpis.certificatesDistributed}
            </p>
            <p className="mt-1 text-[11px] text-gray-400 tabular-nums">
              Across {kpis.certificatesCompletedEvents} completed events
            </p>
          </div>
        </section>

        {/* Middle Two-Column Grid: Department Events + Evaluation Snapshot */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Department Events Card */}
          <div className="lg:col-span-7 rounded-xl border border-gray-200/85 bg-white p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-gray-900">
                    Department events
                  </h2>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Upcoming activities for your department
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => navigate('/adviser/events')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:underline"
                >
                  <span>View all</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-4 divide-y divide-gray-100">
                {loading ? (
                  <div className="py-8 text-center text-xs text-gray-400">
                    Loading department events...
                  </div>
                ) : upcomingEvents.length === 0 ? (
                  <div className="py-8 text-center text-xs text-gray-400">
                    No department events scheduled for this term.
                  </div>
                ) : (
                  upcomingEvents.map((ev) => (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => navigate('/adviser/events')}
                      className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-[#F7FAF8] rounded-lg px-1.5 transition"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="h-11 w-11 shrink-0 rounded-xl bg-[#EAF2ED] flex flex-col items-center justify-center text-[#1D4B2C]">
                          <span className="text-xs font-bold leading-none tabular-nums">
                            {ev.dateBadge.day}
                          </span>
                          <span className="text-[9px] font-bold tracking-wider uppercase mt-0.5">
                            {ev.dateBadge.month}
                          </span>
                        </div>

                        <div className="min-w-0">
                          <p className="text-xs sm:text-[13px] font-semibold text-gray-900 truncate">
                            {ev.title}
                          </p>
                          <p className="text-[11px] text-gray-400 truncate mt-0.5">
                            {ev.organizer} · {ev.timeLabel} · {ev.venueName}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="inline-flex items-center rounded-md bg-[#EAF2ED] px-2.5 py-1 text-[11px] font-medium text-[#1D4B2C]">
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

          {/* Evaluation Snapshot Card */}
          <div className="lg:col-span-5 rounded-xl border border-gray-200/85 bg-white p-5 flex flex-col justify-between">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Evaluation snapshot
              </h2>
              <p className="text-xs text-gray-400 mt-0.5">
                Completed events · {displaySemesterLabel}
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-baseline gap-1">
                    <span className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 tabular-nums">
                      {loading ? '—' : evaluationSnapshot.averageRating}
                    </span>
                    <span className="text-xs text-gray-400">/ 5.0</span>
                  </div>
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    Average overall event rating
                  </p>
                </div>

                <span className="inline-flex items-center rounded-md bg-[#EAF2ED] px-2.5 py-1 text-[11px] font-semibold text-[#1D4B2C]">
                  {evaluationSnapshot.ratingLabel}
                </span>
              </div>

              <div className="mt-5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-gray-800">
                    Response rate
                  </span>
                  <span className="font-semibold text-[#1D4B2C] tabular-nums">
                    {loading ? '—' : `${evaluationSnapshot.responseRate}%`}
                  </span>
                </div>

                <div className="mt-2 h-2 w-full rounded-full bg-[#EAF2ED] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#1D4B2C] transition-all duration-300"
                    style={{
                      width: `${loading ? 0 : evaluationSnapshot.responseRate}%`,
                    }}
                  />
                </div>

                <div className="mt-1.5 flex items-center justify-between text-[11px] text-gray-400 tabular-nums">
                  <span>{evaluationSnapshot.responses} responses</span>
                  <span>{evaluationSnapshot.participants} participants</span>
                </div>
              </div>
            </div>

            <div className="mt-5 pt-3.5 border-t border-gray-100">
              <button
                type="button"
                onClick={() => navigate('/adviser/evaluations')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4B2C] hover:underline"
              >
                <span>View department evaluations</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* Recent Audit Activity Table Card */}
        <section className="rounded-xl border border-gray-200/85 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Recent audit activity
              </h2>
              <p className="text-xs text-gray-400 mt-0.5">
                A read-only history of changes within your department.
              </p>
            </div>

            <span className="inline-flex items-center gap-1.5 rounded-md border border-gray-200/90 bg-[#F7FAF8] px-2.5 py-1 text-[11px] font-medium text-gray-600">
              <Lock className="h-3 w-3 text-gray-400" />
              <span>Protected records</span>
            </span>
          </div>

          <div className="overflow-x-auto border-t border-gray-100">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F7FAF8] border-b border-gray-200/70 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                  <th className="py-2.5 px-5">Activity</th>
                  <th className="py-2.5 px-5">Performed by</th>
                  <th className="py-2.5 px-5">Date &amp; Time</th>
                  <th className="py-2.5 px-5">Status</th>
                  <th className="py-2.5 px-5 text-right">Record</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-gray-100 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-gray-400">
                      Loading recent department audit activity...
                    </td>
                  </tr>
                ) : auditRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-gray-400">
                      No recent audit activity recorded for {departmentCode}.
                    </td>
                  </tr>
                ) : (
                  auditRows.map((row) => (
                    <tr
                      key={row.id}
                      className="hover:bg-[#F7FAF8]/70 transition-colors"
                    >
                      <td className="py-3 px-5">
                        <div className="font-semibold text-gray-900">
                          {row.title}
                        </div>
                        {row.subtitle && (
                          <div className="text-[11px] text-gray-400 mt-0.5">
                            {row.subtitle}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-5 whitespace-nowrap">
                        <div className="font-semibold text-gray-800">
                          {row.performedBy}
                        </div>
                        <div className="text-[11px] text-gray-400 mt-0.5">
                          {row.actorRole}
                        </div>
                      </td>
                      <td className="py-3 px-5 text-gray-500 whitespace-nowrap tabular-nums">
                        {formatDateTimeDisplay(row.loggedAt)}
                      </td>
                      <td className="py-3 px-5 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200/80 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                          <ShieldCheck className="h-3 w-3" />
                          <span>{row.status}</span>
                        </span>
                      </td>
                      <td className="py-3 px-5 text-right font-mono text-[11px] text-gray-400 whitespace-nowrap">
                        {row.recordCode}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Bottom Scoped Access Footer Note */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-400 pt-0.5">
          <span>
            Department-scoped access · All records are read-only
            {scopedRecordCount > 0 ? ` (${scopedRecordCount} records)` : ''}
          </span>
          <span>Last synced today at {formatTimeShort()}</span>
        </div>
      </div>
    </SidebarLayout>
  );
}