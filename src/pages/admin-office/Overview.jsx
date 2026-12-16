import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  LayoutGrid,
  ClipboardCheck,
  Building2,
  CalendarDays,
  Calendar,
  ArrowRight,
  FileBarChart2,
  RefreshCw,
  Clock,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  ChevronDown,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const ADMIN_NAV_ITEMS = [
  { label: 'Overview', to: '/admin-office/overview', icon: LayoutGrid },
  { label: 'All Events Review', to: '/admin-office/events', icon: ClipboardCheck },
  {
    label: 'Approved Facility Schedule',
    to: '/admin-office/facility-schedule',
    icon: CalendarDays,
  },
  { label: 'Reports', to: '/admin-office/reports', icon: FileBarChart2 },
];

const normalizeSchoolYear = (sy) =>
  String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();

const formatDisplaySY = (sy = '') => {
  const clean = normalizeSchoolYear(sy);
  return clean.includes('-') ? clean.replace('-', ' – ') : clean;
};

function parseLocalDate(dateStr) {
  if (!dateStr) return null;
  const parts = String(dateStr).split('T')[0].split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    const [y, m, d] = parts.map(Number);
    if (!Number.isNaN(y) && !Number.isNaN(m) && !Number.isNaN(d)) {
      return new Date(y, m - 1, d);
    }
  }
  const dt = new Date(dateStr);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function formatDateDisplay(dateStr) {
  const dt = parseLocalDate(dateStr);
  if (!dt) return 'Date TBA';
  return dt.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatTime12h(timeStr) {
  if (!timeStr) return '';
  const [hStr, mStr] = String(timeStr).split(':');
  const h = parseInt(hStr, 10);
  const m = (mStr || '00').slice(0, 2);
  if (Number.isNaN(h)) return String(timeStr);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${m} ${suffix}`;
}

function formatTimeRange(start, end) {
  if (!start || !end) return 'Time TBA';
  return `${formatTime12h(start)} – ${formatTime12h(end)}`;
}

function getMonthDayBadge(dateStr) {
  const dt = parseLocalDate(dateStr);
  if (!dt) return { month: 'TBA', day: '--', relative: '' };

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(dt);
  target.setHours(0, 0, 0, 0);

  const diffDays = Math.round((target - today) / (1000 * 60 * 60 * 24));
  let relative = dt.toLocaleDateString('en-US', { weekday: 'short' });
  if (diffDays === 0) relative = 'Today';
  else if (diffDays === 1) relative = 'Tomorrow';

  return {
    month: dt.toLocaleDateString('en-US', { month: 'short' }).toUpperCase(),
    day: String(dt.getDate()).padStart(2, '0'),
    relative,
  };
}

function matchesSemesterWindow(dateStr, schoolYear, semester) {
  const dt = parseLocalDate(dateStr);
  if (!dt) return true;

  const targetSY = normalizeSchoolYear(schoolYear);
  const targetSem = String(semester || '').trim();

  if (!targetSY && !targetSem) return true;

  const [startYearStr, endYearStr] = targetSY.split('-');
  const startYear = Number(startYearStr);
  const endYear = Number(endYearStr);
  if (!startYear || !endYear) return true;

  const year = dt.getFullYear();
  const month = dt.getMonth() + 1;
  const semLower = targetSem.toLowerCase();

  if (!semLower) {
    return year === startYear || year === endYear;
  }
  if (semLower.includes('1st')) {
    return year === startYear && month >= 6 && month <= 11;
  }
  if (semLower.includes('2nd')) {
    return (
      (year === startYear && month === 12) ||
      (year === endYear && month >= 1 && month <= 3)
    );
  }
  if (semLower.includes('summer')) {
    return year === endYear && month >= 4 && month <= 6;
  }
  return true;
}

function matchesAcademicTerm(
  { recordSY, recordSem, dateStr },
  schoolYear,
  semester
) {
  const targetSY = normalizeSchoolYear(schoolYear);
  const targetSem = String(semester || '').trim();

  if (recordSY || recordSem) {
    const syMatch = !targetSY || normalizeSchoolYear(recordSY) === targetSY;
    const semMatch =
      !targetSem ||
      String(recordSem || '').trim().toLowerCase() === targetSem.toLowerCase();
    return syMatch && semMatch;
  }

  return matchesSemesterWindow(dateStr, targetSY, targetSem);
}

function getStatusBadgeClass(status = '') {
  const s = String(status || '').trim().toLowerCase();
  if (
    [
      'approved',
      'published',
      'completed',
      'active',
      'no approval required',
    ].includes(s)
  ) {
    return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]';
  }
  if (
    ['rejected', 'declined', 'cancelled', 'superseded', 'revoked'].includes(s)
  ) {
    return 'bg-red-50 text-red-700 border border-red-200';
  }
  return 'bg-amber-50 text-amber-800 border border-amber-200';
}

function extractProxyData(res) {
  if (!res || typeof res !== 'object') return {};
  if (res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
    return res.data.data && typeof res.data.data === 'object'
      ? res.data.data
      : res.data;
  }
  return res;
}

function getNumericId(row) {
  if (!row || typeof row !== 'object') return -Infinity;
  const rawId = row.academic_year_id ?? row.id ?? row.academicYearId;
  const num = Number(rawId);
  return Number.isFinite(num) ? num : -Infinity;
}

function pickLastAcademicYearTerm(rawList = [], fallbackYears = []) {
  if (Array.isArray(rawList) && rawList.length > 0) {
    const objectRows = rawList.filter(
      (row) => row && typeof row === 'object'
    );

    if (objectRows.length > 0) {
      const hasNumericIds = objectRows.some(
        (row) => getNumericId(row) !== -Infinity
      );

      const highestRow = hasNumericIds
        ? objectRows.reduce((best, current) =>
            getNumericId(current) >= getNumericId(best) ? current : best
          )
        : objectRows[objectRows.length - 1];

      return {
        schoolYear: normalizeSchoolYear(
          highestRow?.school_year || highestRow?.schoolYear || ''
        ),
        semester: String(
          highestRow?.active_semester || highestRow?.semester || ''
        ).trim(),
      };
    }

    const lastString = rawList[rawList.length - 1];
    if (typeof lastString === 'string') {
      return {
        schoolYear: normalizeSchoolYear(lastString),
        semester: '',
      };
    }
  }

  if (Array.isArray(fallbackYears) && fallbackYears.length > 0) {
    return {
      schoolYear: normalizeSchoolYear(fallbackYears[fallbackYears.length - 1]),
      semester: '',
    };
  }

  return { schoolYear: '', semester: '' };
}

export default function AdminOverview() {
  const { profile } = useAuth();
  const navigate = useNavigate();

  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [schoolYearOptions, setSchoolYearOptions] = useState([]);
  const [semesterOptions, setSemesterOptions] = useState([
    '1st Semester',
    '2nd Semester',
    'Summer',
  ]);
  const [termsLoaded, setTermsLoaded] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [allEvents, setAllEvents] = useState([]);
  const [allClearances, setAllClearances] = useState([]);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [syncError, setSyncError] = useState('');

  useEffect(() => {
    let active = true;

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId: profile?.department_id ?? 0,
          includeAllAcademicYears: true,
        });
        const termData = extractProxyData(res);

        const rawAyList = Array.isArray(termData.academicYears)
          ? termData.academicYears
          : [];

        const yearsFromRows =
          rawAyList.length > 0
            ? rawAyList
                .map((row) =>
                  typeof row === 'string'
                    ? row
                    : row?.school_year || row?.schoolYear
                )
                .filter(Boolean)
            : Array.isArray(termData.schoolYears)
              ? termData.schoolYears.filter(Boolean)
              : [];

        const years = Array.from(new Set(yearsFromRows.map(normalizeSchoolYear)));

        const sems =
          Array.isArray(termData.semesters) && termData.semesters.length > 0
            ? termData.semesters
            : ['1st Semester', '2nd Semester', 'Summer'];

        const lastTerm = pickLastAcademicYearTerm(rawAyList, years);

        if (!active) return;
        setSchoolYearOptions(years);
        setSemesterOptions(sems);
        setSchoolYear(lastTerm.schoolYear);
        setSemester(lastTerm.semester);
      } catch (err) {
        console.warn('Academic terms fallback:', err);
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicTerms();
    return () => {
      active = false;
    };
  }, [profile?.department_id]);

  const fetchAdminOverview = useCallback(
    async (isManualRefresh = false, shouldApplyLastRowTerm = false) => {
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);
      setSyncError('');

      try {
        const res = await callProxy('getAdminOverview', {
          schoolYear: normalizeSchoolYear(schoolYear),
          semester,
          departmentId: profile?.department_id ?? 0,
        });

        if (res?.error) {
          throw new Error(
            typeof res.error === 'string'
              ? res.error
              : res.error.message || 'Failed to load admin overview.'
          );
        }

        const payload = extractProxyData(res);

        const rawEvents = Array.isArray(payload?.events)
          ? payload.events
          : Array.isArray(payload?.eventsData)
            ? payload.eventsData
            : [];
        const rawClearances = Array.isArray(payload?.clearances)
          ? payload.clearances
          : Array.isArray(payload?.clearancesData)
            ? payload.clearancesData
            : [];
        const rawAuditLogs = Array.isArray(payload?.auditLogs)
          ? payload.auditLogs
          : Array.isArray(payload?.auditLogsData)
            ? payload.auditLogsData
            : [];

        const rawAyRows = Array.isArray(payload?.academicYears)
          ? payload.academicYears
          : [];

        const ayList =
          rawAyRows.length > 0
            ? rawAyRows
                .map((row) =>
                  typeof row === 'string'
                    ? row
                    : row?.school_year || row?.schoolYear
                )
                .filter(Boolean)
            : Array.isArray(payload?.availableSchoolYears)
              ? payload.availableSchoolYears
              : [];

        if (ayList.length > 0) {
          const normalizedList = Array.from(
            new Set(ayList.map(normalizeSchoolYear).filter(Boolean))
          );
          setSchoolYearOptions(normalizedList);

          if (shouldApplyLastRowTerm) {
            const lastTerm = pickLastAcademicYearTerm(rawAyRows, normalizedList);
            if (lastTerm.schoolYear) setSchoolYear(lastTerm.schoolYear);
            if (lastTerm.semester) setSemester(lastTerm.semester);
          }
        }

        if (
          Array.isArray(payload?.availableSemesters) &&
          payload.availableSemesters.length > 0
        ) {
          setSemesterOptions(payload.availableSemesters);
        }

        const publishedIds = new Set();
        rawAuditLogs.forEach((log) => {
          const parts = String(log?.action_performed || '').split('|');
          if (parts[0] === 'EVENT_PUBLISHED' && parts[1]) {
            publishedIds.add(String(parts[1]).trim());
          }
        });

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const normalizedEvents = rawEvents.map((ev, index) => {
          const deptObj = Array.isArray(ev?.departments)
            ? ev.departments[0]
            : ev?.departments;
          const clearancesList = (
            Array.isArray(ev?.facility_clearances)
              ? ev.facility_clearances
              : ev?.facility_clearances
                ? [ev.facility_clearances]
                : []
          ).filter((c) => c?.clearance_status !== 'Superseded');

          const primaryFc =
            clearancesList.find((c) =>
              ['Approved', 'No Approval Required'].includes(c?.clearance_status)
            ) ||
            clearancesList[0] ||
            null;

          const rawStatus = String(
            ev?.approval_status || ev?.event_status || 'Pending'
          ).trim();
          const eventIdKey = String(ev?.event_id ?? index);
          const isPublished =
            rawStatus === 'Published' || publishedIds.has(eventIdKey);
          const proposedEventDate =
            ev?.proposed_event_date ||
            ev?.event_date ||
            ev?.registration_deadline ||
            null;
          const resolvedEventDate =
            primaryFc?.event_date || proposedEventDate || null;
          const anchorDate = resolvedEventDate || ev?.created_at || null;

          const eventDt = parseLocalDate(resolvedEventDate);
          const isPastEvent =
            isPublished && eventDt && eventDt.getTime() < today.getTime();

          let displayStatus = rawStatus;
          if (rawStatus === 'Completed' || isPastEvent) {
            displayStatus = 'Completed';
          } else if (
            isPublished &&
            !['Rejected', 'Cancelled'].includes(rawStatus)
          ) {
            displayStatus = 'Published';
          }

          return {
            ...ev,
            event_id: ev?.event_id ?? eventIdKey,
            title: ev?.title || 'Untitled Event',
            approval_status: rawStatus,
            departmentName:
              deptObj?.department_name ||
              deptObj?.department_code ||
              'Campus Organization',
            proposedEventDate,
            eventDate: resolvedEventDate,
            anchorDate,
            isPublished,
            displayStatus,
          };
        });

        const normalizedClearances = rawClearances.map((fc, index) => {
          const venueObj = Array.isArray(fc?.venues)
            ? fc.venues[0]
            : fc?.venues;
          const evObj = Array.isArray(fc?.events) ? fc.events[0] : fc?.events;
          const deptObj = Array.isArray(evObj?.departments)
            ? evObj.departments[0]
            : evObj?.departments;

          return {
            ...fc,
            clearance_id: fc?.clearance_id ?? `fc-${index}`,
            venueName: venueObj?.venue_name || 'Campus Venue',
            eventTitle: evObj?.title || 'Department Event',
            eventSchoolYear: evObj?.school_year || fc?.school_year || '',
            eventSemester: evObj?.semester || fc?.semester || '',
            departmentName:
              deptObj?.department_name ||
              deptObj?.department_code ||
              'Department',
            timeRange: formatTimeRange(fc?.start_time, fc?.end_time),
            displayStatus: String(fc?.clearance_status || 'Pending').trim(),
          };
        });

        setAllEvents(normalizedEvents);
        setAllClearances(normalizedClearances);
        setLastUpdatedAt(new Date());
      } catch (err) {
        console.error('Failed to load admin overview:', err);
        setSyncError(
          err instanceof Error ? err.message : 'Unable to sync overview data.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [schoolYear, semester, profile?.department_id]
  );

  useEffect(() => {
    if (!termsLoaded) return;
    fetchAdminOverview(false, true);
  }, [termsLoaded, fetchAdminOverview]);

  const semesterEvents = useMemo(
    () =>
      allEvents.filter((ev) =>
        matchesAcademicTerm(
          {
            recordSY: ev.school_year,
            recordSem: ev.semester,
            dateStr: ev.anchorDate,
          },
          schoolYear,
          semester
        )
      ),
    [allEvents, schoolYear, semester]
  );

  const semesterClearances = useMemo(
    () =>
      allClearances.filter(
        (fc) =>
          fc.clearance_status !== 'Superseded' &&
          matchesAcademicTerm(
            {
              recordSY: fc.eventSchoolYear,
              recordSem: fc.eventSemester,
              dateStr: fc.event_date,
            },
            schoolYear,
            semester
          )
      ),
    [allClearances, schoolYear, semester]
  );

  const pendingEventsList = useMemo(
    () =>
      semesterEvents.filter(
        (ev) =>
          String(ev.approval_status || '').trim().toLowerCase() === 'pending'
      ),
    [semesterEvents]
  );

  const pendingFacilitiesList = useMemo(
    () =>
      semesterClearances.filter(
        (fc) =>
          String(fc.clearance_status || '').trim().toLowerCase() === 'pending'
      ),
    [semesterClearances]
  );

  const upcomingApprovedBookings = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const next7 = new Date(today);
    next7.setDate(today.getDate() + 7);

    return allClearances
      .filter((fc) => {
        if (String(fc.clearance_status || '').trim() !== 'Approved') {
          return false;
        }
        const dt = parseLocalDate(fc.event_date);
        if (!dt) return false;
        dt.setHours(0, 0, 0, 0);
        return dt >= today && dt <= next7;
      })
      .sort((a, b) => {
        const da = parseLocalDate(a.event_date)?.getTime() || 0;
        const db = parseLocalDate(b.event_date)?.getTime() || 0;
        if (da !== db) return da - db;
        return String(a.start_time || '').localeCompare(
          String(b.start_time || '')
        );
      });
  }, [allClearances]);

  const totalPendingApprovals =
    pendingEventsList.length + pendingFacilitiesList.length;

  const navItemsWithCounts = useMemo(
    () =>
      ADMIN_NAV_ITEMS.map((item) => {
        if (item.to === '/admin-office/events') {
          return { ...item, badge: pendingEventsList.length || null };
        }
        if (item.to === '/admin-office/facility-requests') {
          return { ...item, badge: pendingFacilitiesList.length || null };
        }
        return item;
      }),
    [pendingEventsList.length, pendingFacilitiesList.length]
  );

  const activeTermLabel = useMemo(() => {
    const syLabel = schoolYear
      ? formatDisplaySY(schoolYear)
      : 'All Academic Years';
    const semLabel = semester || 'All Semesters';
    return `${syLabel} · ${semLabel}`;
  }, [schoolYear, semester]);

  const syncedTimestampText = useMemo(() => {
    if (lastUpdatedAt) {
      return lastUpdatedAt.toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
    if (syncError) return 'Sync failed';
    return loading || refreshing || !termsLoaded ? 'Syncing...' : 'Pending sync';
  }, [lastUpdatedAt, syncError, loading, refreshing, termsLoaded]);

  const headerSelectors = (
    <div className="inline-flex items-center rounded-[18px] border border-[#DCE8E0] bg-[#F5F9F6] px-4 py-2 shadow-2xs">
      <div className="pr-4">
        <label
          htmlFor="admin-overview-academic-year"
          className="block text-[10px] font-semibold tracking-wider uppercase text-slate-400 leading-none"
        >
          ACADEMIC YEAR
        </label>
        <div className="relative mt-1 flex items-center">
          <select
            id="admin-overview-academic-year"
            value={schoolYear}
            onChange={(e) => setSchoolYear(e.target.value)}
            className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none"
          >
            <option value="">All Academic Years</option>
            {schoolYearOptions.map((sy) => (
              <option key={sy} value={sy}>
                {formatDisplaySY(sy)}
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-slate-800 pointer-events-none -ml-4 shrink-0" />
        </div>
      </div>

      <div className="h-7 w-px bg-[#D7E4DC]" />

      <div className="pl-4">
        <label
          htmlFor="admin-overview-semester"
          className="block text-[10px] font-semibold tracking-wider uppercase text-slate-400 leading-none"
        >
          SEMESTER
        </label>
        <div className="relative mt-1 flex items-center">
          <select
            id="admin-overview-semester"
            value={semester}
            onChange={(e) => setSemester(e.target.value)}
            className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none"
          >
            <option value="">All Semesters</option>
            {semesterOptions.map((sem) => (
              <option key={sem} value={sem}>
                {sem}
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-slate-800 pointer-events-none -ml-4 shrink-0" />
        </div>
      </div>
    </div>
  );

  return (
    <SidebarLayout
      portalLabel="ADMIN OFFICE"
      sectionLabel="ADMINISTRATION"
      navItems={navItemsWithCounts}
      headerTitle="Admin Office"
      headerSubtitle="Campus-wide administration"
      headerCenter={headerSelectors}
      footerTagline="DWCC · Campus-wide administration"
      queueSummary={{
        total: totalPendingApprovals,
        eventsCount: pendingEventsList.length,
        facilitiesCount: pendingFacilitiesList.length,
      }}
    >
      <div className="space-y-6">
        {syncError && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{syncError}</span>
            </div>
            <button
              type="button"
              onClick={() => fetchAdminOverview(true, false)}
              className="underline font-semibold hover:text-red-900 shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* INSTITUTIONAL BANNER HEADER */}
        <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE8E0] pb-4">
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                DIVINE WORD COLLEGE OF CALAPAN · OFFICE OF ADMINISTRATIVE SERVICES
              </p>
              <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 mt-1">
                Administrative Overview
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Campus event governance, facility clearances, and venue scheduling for{' '}
                <span className="font-semibold text-gray-900">
                  {activeTermLabel}
                </span>
                .
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => fetchAdminOverview(true, false)}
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

              <button
                type="button"
                onClick={() => navigate('/admin-office/events')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors shadow-2xs cursor-pointer"
              >
                <span>Review Proposals</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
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
              {!loading && (
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold ${
                    totalPendingApprovals > 0
                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                      : 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]'
                  }`}
                >
                  {totalPendingApprovals > 0 ? (
                    <>
                      <AlertCircle className="w-3 h-3" />
                      {totalPendingApprovals} pending review
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3 h-3" />
                      All queues clear
                    </>
                  )}
                </span>
              )}
            </div>

            <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                Last Synced
              </p>
              <p
                className={`font-semibold mt-0.5 tabular-nums ${
                  syncError ? 'text-red-700' : 'text-gray-700'
                }`}
              >
                {syncedTimestampText}
              </p>
            </div>
          </div>
        </div>

        {/* 4-CARD KPI SUMMARY STRIP */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() => navigate('/admin-office/events')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#1D4B2C]/50 transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Events awaiting review
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : pendingEventsList.length}
              </p>
              <p className="text-[11px] text-amber-700 font-medium mt-1">
                Submitted by department officers
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/admin-office/facility-requests')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#1D4B2C]/50 transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Facility requests pending
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : pendingFacilitiesList.length}
              </p>
              <p className="text-[11px] text-amber-700 font-medium mt-1">
                Ready for availability review
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/admin-office/facility-schedule')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#1D4B2C]/50 transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Approved facility bookings
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : upcomingApprovedBookings.length}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1">
                Scheduled over the next 7 days
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <CalendarDays className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/admin-office/reports')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#1D4B2C]/50 transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Total semester events
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : semesterEvents.length}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1">
                Across all campus departments
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Calendar className="w-4 h-4" />
            </div>
          </button>
        </div>

        {/* MIDDLE ROW: EVENTS NEEDING REVIEW */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-gray-900">
                  Events Needing Review
                </h2>
                {!loading && pendingEventsList.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">
                    {pendingEventsList.length} pending
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Event proposals and campus facility clearances are reviewed independently. Showing recent submissions awaiting Admin Office approval.
              </p>
            </div>

            <button
              type="button"
              onClick={() => navigate('/admin-office/events')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors shadow-2xs self-start md:self-auto shrink-0 cursor-pointer"
            >
              <span>View All Events</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                  <th className="py-3.5 px-4">Event Details</th>
                  <th className="py-3.5 px-3.5">Department</th>
                  <th className="py-3.5 px-3.5">Proposed Date</th>
                  <th className="py-3.5 px-3.5">Status</th>
                  <th className="py-3.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-gray-400">
                      Loading pending event proposals...
                    </td>
                  </tr>
                ) : pendingEventsList.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 px-6 text-center">
                      <div className="inline-flex flex-col items-center">
                        <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center mb-2">
                          <Sparkles className="w-4 h-4" />
                        </div>
                        <p className="text-xs font-semibold text-gray-800">
                          No pending event proposals
                        </p>
                        <p className="text-[11px] text-gray-400 mt-0.5">
                          All proposals for {activeTermLabel} have been reviewed.
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  pendingEventsList.slice(0, 5).map((ev, idx) => (
                    <tr
                      key={ev.event_id}
                      className={`transition-colors hover:bg-[#F2F7F4]/80 ${
                        idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                      }`}
                    >
                      <td className="py-3.5 px-4">
                        <span className="inline-block font-mono text-[10px] text-[#1D4B2C] bg-[#E1EFE6]/70 px-1.5 py-0.5 rounded font-semibold">
                          {ev.event_id}
                        </span>
                        <p className="font-bold text-gray-900 mt-1 leading-snug">
                          {ev.title}
                        </p>
                        {ev.audience_scope && (
                          <p className="text-[11px] text-gray-500 mt-0.5">
                            {ev.audience_scope}
                          </p>
                        )}
                      </td>

                      <td className="py-3.5 px-3.5 text-gray-800 font-medium">
                        {ev.departmentName}
                      </td>

                      <td className="py-3.5 px-3.5 text-gray-700 whitespace-nowrap tabular-nums">
                        {formatDateDisplay(
                          ev.proposedEventDate || ev.eventDate
                        )}
                      </td>

                      <td className="py-3.5 px-3.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold ${getStatusBadgeClass(
                            ev.displayStatus
                          )}`}
                        >
                          {ev.displayStatus}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => navigate('/admin-office/events')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-[#1D4B2C] hover:border-[#1D4B2C] hover:text-white text-xs font-semibold text-gray-700 transition-colors cursor-pointer"
                        >
                          <span>Review</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* BOTTOM ROW: FACILITY REQUESTS REVIEW (8 cols) + APPROVED SCHEDULE (4 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <section className="lg:col-span-8 rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5 flex flex-col justify-between">
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-gray-900">
                      Facility Requests Review
                    </h2>
                    {!loading && pendingFacilitiesList.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">
                        {pendingFacilitiesList.length} pending
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 mt-1">
                    Showing {Math.min(3, pendingFacilitiesList.length)} of{' '}
                    {pendingFacilitiesList.length} pending venue clearance request(s)
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => navigate('/admin-office/facility-requests')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-gray-50 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] text-xs font-semibold text-gray-700 transition-colors self-start sm:self-auto shrink-0 cursor-pointer"
                >
                  <span>View All</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                      <th className="py-3.5 px-4">Facility &amp; Event</th>
                      <th className="py-3.5 px-3.5">Requested Schedule</th>
                      <th className="py-3.5 px-3.5">Status</th>
                      <th className="py-3.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {loading ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="py-10 text-center text-gray-400"
                        >
                          Loading facility clearance requests...
                        </td>
                      </tr>
                    ) : pendingFacilitiesList.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="py-10 text-center text-gray-400"
                        >
                          No pending facility clearances for this term.
                        </td>
                      </tr>
                    ) : (
                      pendingFacilitiesList.slice(0, 3).map((fc, idx) => (
                        <tr
                          key={fc.clearance_id}
                          className={`transition-colors hover:bg-[#F2F7F4]/80 ${
                            idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                          }`}
                        >
                          <td className="py-3.5 px-4">
                            <p className="font-bold text-gray-900">
                              {fc.venueName}
                            </p>
                            <p className="text-[11px] text-gray-600 mt-0.5">
                              {fc.eventTitle}
                            </p>
                            <p className="text-[10.5px] text-gray-400">
                              {fc.departmentName}
                            </p>
                          </td>

                          <td className="py-3.5 px-3.5 whitespace-nowrap tabular-nums">
                            <p className="font-semibold text-gray-800">
                              {formatDateDisplay(fc.event_date)}
                            </p>
                            <p className="text-[10.5px] font-mono text-gray-500 mt-0.5 flex items-center gap-1">
                              <Clock className="w-3 h-3 text-gray-400" />
                              {fc.timeRange}
                            </p>
                          </td>

                          <td className="py-3.5 px-3.5 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold ${getStatusBadgeClass(
                                fc.displayStatus
                              )}`}
                            >
                              {fc.displayStatus}
                            </span>
                          </td>

                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                navigate('/admin-office/facility-requests')
                              }
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-[#1D4B2C] hover:border-[#1D4B2C] hover:text-white text-xs font-semibold text-gray-700 transition-colors cursor-pointer"
                            >
                              <span>Review</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          <section className="lg:col-span-4 rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-start justify-between gap-2 pb-4 border-b border-gray-100">
                <div>
                  <h2 className="text-base font-bold text-gray-900">
                    Approved Schedule
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5 tabular-nums">
                    Next 7 days · {upcomingApprovedBookings.length} confirmed
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F2F7F4] text-[#1D4B2C] text-[11px] font-semibold shrink-0">
                  <CalendarDays className="w-3.5 h-3.5" />
                  <span>7-Day</span>
                </span>
              </div>

              <div className="mt-4 space-y-3">
                {loading ? (
                  <div className="py-10 text-center text-xs text-gray-400">
                    Loading approved schedule...
                  </div>
                ) : upcomingApprovedBookings.length === 0 ? (
                  <div className="py-10 text-center text-xs text-gray-400">
                    No approved facility bookings in the next 7 days.
                  </div>
                ) : (
                  upcomingApprovedBookings.slice(0, 3).map((fc) => {
                    const badge = getMonthDayBadge(fc.event_date);
                    const isToday = badge.relative === 'Today';
                    return (
                      <div
                        key={fc.clearance_id}
                        className="flex items-start gap-3 p-3 rounded-xl border border-gray-100 bg-[#FAFDFB] hover:bg-[#F2F7F4]/80 hover:border-[#DCE8E0] transition-colors"
                      >
                        <div
                          className={`w-11 h-12 rounded-xl flex flex-col items-center justify-center shrink-0 tabular-nums ${
                            isToday
                              ? 'bg-[#1D4B2C] text-white'
                              : 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]'
                          }`}
                        >
                          <span className="text-sm font-bold leading-tight">
                            {badge.day}
                          </span>
                          <span
                            className={`text-[9px] font-bold tracking-wider uppercase ${
                              isToday ? 'text-emerald-200' : 'text-[#1D4B2C]/80'
                            }`}
                          >
                            {badge.month}
                          </span>
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-gray-900 truncate">
                              {fc.eventTitle}
                            </p>
                            {badge.relative && (
                              <span
                                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                                  isToday
                                    ? 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]'
                                    : 'bg-white text-gray-600 border border-gray-200'
                                }`}
                              >
                                {badge.relative}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-semibold text-[#1D4B2C] mt-0.5 truncate">
                            {fc.venueName}
                          </p>
                          <p className="text-[10.5px] font-mono text-gray-500 mt-0.5 truncate tabular-nums">
                            {fc.timeRange}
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
              onClick={() => navigate('/admin-office/facility-schedule')}
              className="mt-5 pt-4 border-t border-gray-100 w-full flex items-center justify-between text-xs font-semibold text-[#1D4B2C] hover:text-[#153921] hover:underline cursor-pointer"
            >
              <span>View full approved schedule</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </section>
        </div>
      </div>
    </SidebarLayout>
  );
}