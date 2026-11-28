import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  LayoutGrid,
  ClipboardCheck,
  Building2,
  CalendarDays,
  Bell,
  Calendar,
  ArrowRight,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const ADMIN_NAV_ITEMS = [
  { label: 'Overview', to: '/admin-office/overview', icon: LayoutGrid },
  { label: 'All Events Review', to: '/admin-office/events', icon: ClipboardCheck },
  {
    label: 'Facility Requests Review',
    to: '/admin-office/facilities',
    icon: Building2,
  },
  {
    label: 'Approved Facility Schedule',
    to: '/admin-office/schedule',
    icon: CalendarDays,
  },
];

const normalizeSchoolYear = (sy) =>
  String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();

const formatDisplaySY = (sy = '') => {
  const clean = normalizeSchoolYear(sy);
  return clean.includes('-') ? clean.replace('-', ' – ') : clean;
};

function parseLocalDate(dateStr) {
  if (!dateStr) return null;
  const parts = String(dateStr).split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    const [y, m, d] = parts.map(Number);
    return new Date(y, m - 1, d);
  }
  const dt = new Date(dateStr);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function formatDateDisplay(dateStr) {
  const dt = parseLocalDate(dateStr);
  if (!dt) return 'Date TBA';
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatTime12h(timeStr) {
  if (!timeStr) return '';
  const [hStr, mStr] = String(timeStr).split(':');
  const h = parseInt(hStr, 10);
  const m = mStr || '00';
  if (Number.isNaN(h)) return timeStr;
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
  if (!dt) return { month: 'TBA', day: '--' };
  return {
    month: dt.toLocaleDateString('en-US', { month: 'short' }).toUpperCase(),
    day: String(dt.getDate()).padStart(2, '0'),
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
      (year === startYear && month === 12) || (year === endYear && month >= 1 && month <= 3)
    );
  }
  if (semLower.includes('summer')) {
    return year === endYear && month >= 4 && month <= 6;
  }
  return true;
}

export default function AdminOverview() {
  const { profile } = useAuth();
  const navigate = useNavigate();

  // Academic term options and active top selection loaded from masterlists via getAcademicTerms
  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [schoolYearOptions, setSchoolYearOptions] = useState([]);
  const [semesterOptions, setSemesterOptions] = useState([]);
  const [termsLoaded, setTermsLoaded] = useState(false);

  // Live Data States via Worker Proxy
  const [loading, setLoading] = useState(true);
  const [allEvents, setAllEvents] = useState([]);
  const [allClearances, setAllClearances] = useState([]);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  useEffect(() => {
    let active = true;

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId: profile?.department_id ?? 0,
        });
        const termData = res?.data || res || {};
        const years = Array.isArray(termData.schoolYears)
          ? termData.schoolYears
          : [];
        const sems = Array.isArray(termData.semesters)
          ? termData.semesters
          : [];

        if (!active) return;
        setSchoolYearOptions(years);
        setSemesterOptions(sems);
        setSchoolYear(
          normalizeSchoolYear(termData.activeSchoolYear || years[0] || '')
        );
        setSemester(String(termData.activeSemester || sems[0] || '').trim());
      } catch {
        if (!active) return;
        setSchoolYearOptions([]);
        setSemesterOptions([]);
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicTerms();
    return () => {
      active = false;
    };
  }, [profile?.department_id]);

  const fetchAdminOverview = useCallback(async () => {
    setLoading(true);

    try {
      const payload = await callProxy('getAdminOverview', {
        schoolYear: normalizeSchoolYear(schoolYear),
        semester,
      });

      const eventsData = Array.isArray(payload?.events) ? payload.events : [];
      const clearancesData = Array.isArray(payload?.clearances)
        ? payload.clearances
        : [];
      const auditLogsData = Array.isArray(payload?.auditLogs)
        ? payload.auditLogs
        : [];

      const publishedIds = new Set();
      const proposalApprovedIds = new Set();
      auditLogsData.forEach((log) => {
        const parts = String(log.action_performed || '').split('|');
        if (parts[0] === 'EVENT_PUBLISHED' && parts[1]) {
          publishedIds.add(parts[1]);
        }
        if (parts[0] === 'EVENT_PROPOSAL_APPROVED' && parts[1]) {
          proposalApprovedIds.add(parts[1]);
        }
      });

      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const normalizedEvents = eventsData.map((ev) => {
        const deptObj = Array.isArray(ev.departments)
          ? ev.departments[0]
          : ev.departments;
        const clearances = Array.isArray(ev.facility_clearances)
          ? ev.facility_clearances
          : ev.facility_clearances
          ? [ev.facility_clearances]
          : [];
        const primaryFc =
          clearances.find((c) => c.clearance_status === 'Approved') ||
          clearances[0] ||
          null;

        const isPublished = publishedIds.has(String(ev.event_id));
        const isProposalApproved = proposalApprovedIds.has(String(ev.event_id));
        const anchorDate = primaryFc?.event_date || ev.created_at;

        const eventDt = parseLocalDate(primaryFc?.event_date);
        const isPastEvent =
          isPublished && eventDt && eventDt.getTime() < today.getTime();

        let displayStatus = ev.approval_status;
        if (isPastEvent) {
          displayStatus = 'Completed';
        } else if (isPublished) {
          displayStatus = 'Published';
        } else if (
          ev.approval_status === 'Project Proposal Approved' ||
          (['Pending Queue', 'Pending Review', 'Pending'].includes(
            ev.approval_status
          ) &&
            isProposalApproved)
        ) {
          displayStatus = 'Project Proposal Approved';
        } else if (
          ['Pending Queue', 'Pending Review', 'Pending'].includes(
            ev.approval_status
          )
        ) {
          displayStatus = 'Pending';
        } else if (['Declined', 'Rejected'].includes(ev.approval_status)) {
          displayStatus = 'Declined';
        }

        return {
          ...ev,
          departmentName: deptObj?.department_name || 'Campus Organization',
          eventDate: primaryFc?.event_date || null,
          anchorDate,
          isPublished,
          displayStatus,
        };
      });

      const normalizedClearances = clearancesData.map((fc) => {
        const venueObj = Array.isArray(fc.venues) ? fc.venues[0] : fc.venues;
        const evObj = Array.isArray(fc.events) ? fc.events[0] : fc.events;
        const deptObj = Array.isArray(evObj?.departments)
          ? evObj.departments[0]
          : evObj?.departments;

        return {
          ...fc,
          venueName: venueObj?.venue_name || 'Campus Venue',
          eventTitle: evObj?.title || 'Department Event',
          departmentName: deptObj?.department_name || 'Department',
          timeRange: formatTimeRange(fc.start_time, fc.end_time),
          displayStatus:
            fc.clearance_status === 'Pending Queue'
              ? 'Pending'
              : fc.clearance_status,
        };
      });

      setAllEvents(normalizedEvents);
      setAllClearances(normalizedClearances);
      setLastUpdatedAt(new Date());
    } catch (err) {
      console.error('Failed to load admin overview:', err);
    } finally {
      setLoading(false);
    }
  }, [schoolYear, semester]);

  useEffect(() => {
    if (!termsLoaded) return;
    fetchAdminOverview();
  }, [termsLoaded, fetchAdminOverview]);

  // Semester-scoped Events & Facility Clearances
  const semesterEvents = useMemo(
    () =>
      allEvents.filter((ev) => {
        if (!ev.eventDate) return true;
        return matchesSemesterWindow(ev.anchorDate, schoolYear, semester);
      }),
    [allEvents, schoolYear, semester]
  );

  const semesterClearances = useMemo(
    () =>
      allClearances.filter((fc) =>
        matchesSemesterWindow(fc.event_date, schoolYear, semester)
      ),
    [allClearances, schoolYear, semester]
  );

  // Derived KPI & Queue Counts: count all event requests that are not approved yet
  const pendingEventsList = useMemo(
    () =>
      semesterEvents.filter(
        (ev) =>
          !['Approved', 'Declined', 'Cancelled'].includes(ev.approval_status)
      ),
    [semesterEvents]
  );

  const pendingFacilitiesList = useMemo(
    () =>
      semesterClearances.filter(
        (fc) => fc.clearance_status === 'Pending Queue'
      ),
    [semesterClearances]
  );

  // Approved facility bookings scheduled over the next 7 days
  const upcomingApprovedBookings = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const next7 = new Date(today);
    next7.setDate(today.getDate() + 7);

    return allClearances
      .filter((fc) => {
        if (fc.clearance_status !== 'Approved') return false;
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

  // Dynamic Sidebar Navigation with Live Count Badges
  const navItemsWithCounts = useMemo(
    () =>
      ADMIN_NAV_ITEMS.map((item) => {
        if (item.to === '/admin-office/events') {
          return { ...item, badge: pendingEventsList.length || null };
        }
        if (item.to === '/admin-office/facilities') {
          return { ...item, badge: pendingFacilitiesList.length || null };
        }
        return item;
      }),
    [pendingEventsList.length, pendingFacilitiesList.length]
  );

  const getStatusBadgeStyle = (status) => {
    switch (status) {
      case 'Pending':
      case 'Pending Queue':
      case 'Pending Review':
        return 'bg-amber-50 text-amber-800 border border-amber-200/80';
      case 'Project Proposal Approved':
        return 'bg-purple-50 text-purple-800 border border-purple-200/80';
      case 'Approved':
        return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]';
      case 'Published':
        return 'bg-sky-50 text-sky-800 border border-sky-200/80';
      case 'Completed':
        return 'bg-slate-100 text-slate-700 border border-slate-200/80';
      case 'Declined':
      case 'Rejected':
      case 'Cancelled':
        return 'bg-red-50 text-red-700 border border-red-200/80';
      default:
        return 'bg-gray-100 text-gray-600 border border-gray-200/80';
    }
  };

  const todayFormatted = useMemo(
    () =>
      new Date().toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
      }),
    []
  );

  const activeTermLabel = useMemo(() => {
    const syLabel = schoolYear ? formatDisplaySY(schoolYear) : 'All School Years';
    const semLabel = semester || 'All Semesters';
    return `${semLabel} (${syLabel})`;
  }, [schoolYear, semester]);

  const headerSelectors = (
    <div className="flex items-center gap-5">
      <div>
        <p className="text-[10px] font-medium text-gray-400 leading-none">
          School Year
        </p>
        <select
          value={schoolYear}
          onChange={(e) => setSchoolYear(e.target.value)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
        >
          <option value="">All School Years</option>
          {schoolYearOptions.map((sy) => (
            <option key={sy} value={sy}>
              {formatDisplaySY(sy)}
            </option>
          ))}
        </select>
      </div>

      <div className="h-6 w-px bg-gray-200" />

      <div>
        <p className="text-[10px] font-medium text-gray-400 leading-none">
          Semester
        </p>
        <select
          value={semester}
          onChange={(e) => setSemester(e.target.value)}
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

      <button
        type="button"
        onClick={() => navigate('/admin-office/facilities')}
        className="relative p-2 rounded-xl text-gray-500 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] transition-colors"
        aria-label="Notifications"
      >
        <Bell className="w-4 h-4" />
        {totalPendingApprovals > 0 && (
          <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-amber-500" />
        )}
      </button>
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
        {/* PAGE HEADER */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
              {profile?.departments?.department_name ||
                'ADMINISTRATIVE OFFICE'}
            </p>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
              Administrative overview
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Review campus events, coordinate facility requests, and keep schedules aligned.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-gray-200/90 bg-white text-xs font-semibold text-gray-700 shadow-2xs shrink-0 self-start sm:self-auto">
            <Calendar className="w-3.5 h-3.5 text-[#1D4B2C]" />
            <span>{todayFormatted}</span>
          </div>
        </div>

        {/* Top STATUS BAR */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="flex-1 px-4 py-2.5 rounded-xl bg-amber-50/90 border border-amber-200/70 flex items-center gap-3 text-xs">
            <span className="font-bold text-amber-900">
              {totalPendingApprovals} Item(s) awaiting review
            </span>
            <span className="text-amber-800/80">
              Event and facility approvals are tracked separately.
            </span>
          </div>

          <span className="text-[11px] text-gray-400 shrink-0">
            {lastUpdatedAt
              ? `Last updated today at ${lastUpdatedAt.toLocaleTimeString('en-US', {
                  hour: 'numeric',
                  minute: '2-digit',
                })}`
              : 'Syncing...'}
          </span>
        </div>

        {/* 4-CARD KPI SUMMARY STRIP */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1: Events Awaiting Review */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500">
                Events awaiting review
              </span>
              <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
                <ClipboardCheck className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-gray-900 tracking-tight">
                {loading ? '—' : pendingEventsList.length}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Submitted by department officers
              </p>
            </div>
          </div>

          {/* Card 2: Facility Requests Pending */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500">
                Facility requests pending
              </span>
              <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
                <Building2 className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-gray-900 tracking-tight">
                {loading ? '—' : pendingFacilitiesList.length}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Ready for availability review
              </p>
            </div>
          </div>

          {/* Card 3: Approved Facility Bookings */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500">
                Approved facility bookings
              </span>
              <div className="w-8 h-8 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center">
                <CalendarDays className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-gray-900 tracking-tight">
                {loading ? '—' : upcomingApprovedBookings.length}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Scheduled over the next 7 days
              </p>
            </div>
          </div>

          {/* Card 4: Events This Semester */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500">
                Events this semester
              </span>
              <div className="w-8 h-8 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center">
                <Calendar className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-gray-900 tracking-tight">
                {loading ? '—' : semesterEvents.length}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Across all departments
              </p>
            </div>
          </div>
        </div>

        {/* MIDDLE ROW: ALL EVENTS REVIEW TABLE (FULL WIDTH) */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-gray-100">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                All events review
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Recent submissions across all departments
              </p>
            </div>

            <button
              type="button"
              onClick={() => navigate('/admin-office/events')}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors shadow-2xs shrink-0"
            >
              <span>View all events</span>
            </button>
          </div>

          <div className="overflow-x-auto mt-2">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                  <th className="py-3 pr-4">EVENT</th>
                  <th className="py-3 px-3">DEPARTMENT</th>
                  <th className="py-3 px-3">EVENT DATE</th>
                  <th className="py-3 px-3">STATUS</th>
                  <th className="py-3 pl-3 text-right">ACTION</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan="5" className="py-8 text-center text-gray-400">
                      Loading campus event submissions...
                    </td>
                  </tr>
                ) : semesterEvents.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="py-8 text-center text-gray-400">
                      No events submitted yet for {activeTermLabel}.
                    </td>
                  </tr>
                ) : (
                  semesterEvents.slice(0, 5).map((ev) => (
                    <tr
                      key={ev.event_id}
                      className="hover:bg-[#F7FAF8] transition-colors"
                    >
                      <td className="py-3.5 pr-4">
                        <p className="font-bold text-gray-900">{ev.title}</p>
                        <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                          {ev.event_id} · {ev.audience_scope}
                        </p>
                      </td>

                      <td className="py-3.5 px-3 text-gray-600">
                        {ev.departmentName}
                      </td>

                      <td className="py-3.5 px-3 text-gray-600 whitespace-nowrap">
                        {formatDateDisplay(ev.eventDate)}
                      </td>

                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-semibold ${getStatusBadgeStyle(
                            ev.displayStatus
                          )}`}
                        >
                          {ev.displayStatus}
                        </span>
                      </td>

                      <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => navigate('/admin-office/events')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-gray-200 bg-white hover:border-[#1D4B2C] hover:text-[#1D4B2C] text-xs font-semibold text-gray-700 transition-colors"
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

        {/* BOTTOM ROW: FACILITY REQUESTS REVIEW (8 cols) + APPROVED FACILITY SCHEDULE (4 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Facility Requests Review */}
          <section className="lg:col-span-8 rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-start justify-between gap-4 pb-4 border-b border-gray-100">
                <div>
                  <h2 className="text-base font-bold text-gray-900">
                    Facility requests review
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {Math.min(3, pendingFacilitiesList.length)} recent requests ·{' '}
                    {pendingFacilitiesList.length} awaiting review
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => navigate('/admin-office/facilities')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:underline shrink-0"
                >
                  <span>View all</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="overflow-x-auto mt-2">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                      <th className="py-3 pr-4">FACILITY / EVENT</th>
                      <th className="py-3 px-3">REQUESTED SCHEDULE</th>
                      <th className="py-3 px-3">STATUS</th>
                      <th className="py-3 pl-3 text-right">ACTION</th>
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
                    ) : pendingFacilitiesList.length === 0 ? (
                      <tr>
                        <td
                          colSpan="4"
                          className="py-8 text-center text-gray-400"
                        >
                          All facility requests have been reviewed.
                        </td>
                      </tr>
                    ) : (
                      pendingFacilitiesList.slice(0, 3).map((fc) => (
                        <tr
                          key={fc.clearance_id}
                          className="hover:bg-[#F7FAF8] transition-colors"
                        >
                          <td className="py-3.5 pr-4">
                            <p className="font-bold text-gray-900">
                              {fc.venueName}
                            </p>
                            <p className="text-[11px] text-gray-400 mt-0.5">
                              {fc.eventTitle} · {fc.departmentName}
                            </p>
                          </td>

                          <td className="py-3.5 px-3 whitespace-nowrap">
                            <p className="font-semibold text-gray-800">
                              {formatDateDisplay(fc.event_date)}
                            </p>
                            <p className="text-[11px] text-gray-400 mt-0.5">
                              {fc.timeRange}
                            </p>
                          </td>

                          <td className="py-3.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-semibold ${getStatusBadgeStyle(
                                fc.displayStatus
                              )}`}
                            >
                              {fc.displayStatus}
                            </span>
                          </td>

                          <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => navigate('/admin-office/facilities')}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-gray-200 bg-white hover:border-[#1D4B2C] hover:text-[#1D4B2C] text-xs font-semibold text-gray-700 transition-colors"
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

          {/* Right: Approved Facility Schedule (Next 7 Days) */}
          <section className="lg:col-span-4 rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-start justify-between">
                <div>
                  <h2 className="text-base font-bold text-gray-900">
                    Approved facility schedule
                  </h2>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Next 7 days · {upcomingApprovedBookings.length} confirmed bookings
                  </p>
                </div>
              </div>

              <div className="mt-5 space-y-4">
                {upcomingApprovedBookings.length === 0 ? (
                  <p className="text-xs text-gray-400 py-8 text-center">
                    No approved facility bookings in the next 7 days.
                  </p>
                ) : (
                  upcomingApprovedBookings.slice(0, 3).map((fc) => {
                    const badge = getMonthDayBadge(fc.event_date);
                    return (
                      <div
                        key={fc.clearance_id}
                        className="flex items-start gap-3.5 pb-3.5 border-b border-gray-100 last:border-b-0 last:pb-0"
                      >
                        <div className="w-11 h-12 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF] flex flex-col items-center justify-center shrink-0">
                          <span className="text-sm font-bold leading-tight">
                            {badge.day}
                          </span>
                          <span className="text-[9px] font-bold tracking-wider uppercase text-[#1D4B2C]/80">
                            {badge.month}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-gray-900 truncate">
                            {fc.eventTitle}
                          </p>
                          <p className="text-[11px] text-gray-500 mt-0.5 truncate">
                            {fc.venueName} · {fc.timeRange}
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
              onClick={() => navigate('/admin-office/schedule')}
              className="mt-5 pt-4 border-t border-gray-100 w-full flex items-center justify-between text-xs font-semibold text-[#1D4B2C] hover:underline"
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