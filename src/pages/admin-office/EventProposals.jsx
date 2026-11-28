import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  Calendar,
  Search,
  ChevronLeft,
  ChevronRight,
  X,
  CheckCircle2,
  Building2,
  Users,
  Clock,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { ADMIN_NAV_ITEMS } from './Overview';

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
    return year === startYear && month >= 7 && month <= 12;
  }
  if (semLower.includes('2nd')) {
    return year === endYear && month >= 1 && month <= 5;
  }
  if (semLower.includes('summer')) {
    return year === endYear && month >= 6 && month <= 7;
  }
  return true;
}

const STAGE_PRIORITY = {
  Pending: 1,
  'Pending Queue': 1,
  'Pending Review': 1,
  'Project Proposal Approved': 2,
  Approved: 3,
  Published: 4,
  Completed: 5,
  Declined: 6,
  Rejected: 6,
  Cancelled: 7,
};

export default function EventProposals() {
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
  const [events, setEvents] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [pendingFacilitiesCount, setPendingFacilitiesCount] = useState(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  // Filter States
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDeptId, setSelectedDeptId] = useState('ALL');
  const [selectedStatus, setSelectedStatus] = useState('ALL');

  // Pagination States
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(8);

  // Edit Status Modal State
  const [editingEvent, setEditingEvent] = useState(null);
  const [nextStatusValue, setNextStatusValue] = useState('');
  const [adminNotes, setAdminNotes] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState(null);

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

  const fetchProposalsData = useCallback(async () => {
    setLoading(true);

    try {
      const payload = await callProxy('getAdminEventProposals', {
        schoolYear: normalizeSchoolYear(schoolYear),
        semester,
      });

      const eventsData = Array.isArray(payload?.events) ? payload.events : [];
      const deptsData = Array.isArray(payload?.departments)
        ? payload.departments
        : [];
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
        const venueObj = Array.isArray(primaryFc?.venues)
          ? primaryFc.venues[0]
          : primaryFc?.venues;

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
          ['Pending Queue', 'Pending Review'].includes(ev.approval_status) &&
          isProposalApproved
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
          departmentCode: deptObj?.department_code || '',
          venueName: venueObj?.venue_name || 'Online / No Facility Required',
          eventDate: primaryFc?.event_date || null,
          startTime: primaryFc?.start_time || null,
          endTime: primaryFc?.end_time || null,
          hasFacilityRequest: clearances.length > 0,
          facilityStatus: primaryFc?.clearance_status || null,
          anchorDate,
          isPublished,
          displayStatus,
        };
      });

      const pendingFacCount = clearancesData.filter(
        (fc) =>
          fc.clearance_status === 'Pending Queue' &&
          matchesSemesterWindow(fc.event_date, schoolYear, semester)
      ).length;

      setEvents(normalizedEvents);
      setDepartments(deptsData);
      setPendingFacilitiesCount(pendingFacCount);
      setLastUpdatedAt(new Date());
    } catch (err) {
      setFeedbackBanner({
        type: 'error',
        text: `Failed to load event proposals: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setLoading(false);
    }
  }, [schoolYear, semester]);

  useEffect(() => {
    if (!termsLoaded) return;
    fetchProposalsData();
  }, [termsLoaded, fetchProposalsData]);

  // Reset pagination when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedDeptId, selectedStatus, schoolYear, semester, pageSize]);

  // Semester-scoped Events: store all events throughout the selected semester
  const semesterEvents = useMemo(
    () =>
      events.filter((ev) => {
        if (!ev.eventDate) return true;
        return matchesSemesterWindow(ev.eventDate, schoolYear, semester);
      }),
    [events, schoolYear, semester]
  );

  // Count all unapproved, open event requests for review queue badges
  const unapprovedEventsCount = useMemo(
    () =>
      semesterEvents.filter(
        (ev) =>
          !['Approved', 'Declined', 'Cancelled'].includes(ev.approval_status)
      ).length,
    [semesterEvents]
  );

  // Apply Search, Department & Status Filters + Sort by Approval Stage
  const filteredAndSortedEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return semesterEvents
      .filter((ev) => {
        if (
          selectedDeptId !== 'ALL' &&
          String(ev.organizing_department_id) !== String(selectedDeptId)
        ) {
          return false;
        }
        if (selectedStatus !== 'ALL' && ev.displayStatus !== selectedStatus) {
          return false;
        }
        if (!q) return true;
        return (
          String(ev.event_id).toLowerCase().includes(q) ||
          ev.title.toLowerCase().includes(q) ||
          ev.departmentName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const rankA = STAGE_PRIORITY[a.displayStatus] || 99;
        const rankB = STAGE_PRIORITY[b.displayStatus] || 99;
        if (rankA !== rankB) return rankA - rankB;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
  }, [semesterEvents, searchQuery, selectedDeptId, selectedStatus]);

  // Pagination Slice
  const totalFiltered = filteredAndSortedEvents.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const paginatedEvents = filteredAndSortedEvents.slice(
    startIndex,
    startIndex + pageSize
  );

  const totalPendingApprovals = unapprovedEventsCount;

  const navItemsWithCounts = useMemo(
    () =>
      ADMIN_NAV_ITEMS.map((item) => {
        if (item.to === '/admin-office/events') {
          return { ...item, badge: unapprovedEventsCount || null };
        }
        if (item.to === '/admin-office/facilities') {
          return { ...item, badge: pendingFacilitiesCount || null };
        }
        return item;
      }),
    [unapprovedEventsCount, pendingFacilitiesCount]
  );

  const activeTermLabel = useMemo(() => {
    const syLabel = schoolYear ? formatDisplaySY(schoolYear) : 'All School Years';
    const semLabel = semester || 'All Semesters';
    return `${syLabel} · ${semLabel}`;
  }, [schoolYear, semester]);

  const openEditModal = (ev) => {
    setEditingEvent(ev);
    setNextStatusValue(
      ev.displayStatus === 'Project Proposal Approved'
        ? 'Project Proposal Approved'
        : ev.approval_status === 'Approved'
        ? 'Approved'
        : ev.approval_status === 'Declined'
        ? 'Declined'
        : 'Pending Queue'
    );
    setAdminNotes('');
  };

  const handleSaveStatusUpdate = async (e) => {
    e.preventDefault();
    if (!editingEvent || !profile?.user_id) return;
    setSavingStatus(true);
    setFeedbackBanner(null);

    try {
      await callProxy('updateAdminEventProposalStatus', {
        eventId: editingEvent.event_id,
        nextStatus: nextStatusValue,
        adminNotes: adminNotes.trim(),
      });

      setFeedbackBanner({
        type: 'success',
        text: `Updated "${editingEvent.title}" (${editingEvent.event_id}) to ${
          nextStatusValue === 'Pending' ? 'Pending' : nextStatusValue
        }.`,
      });
      setEditingEvent(null);
      await fetchProposalsData();
    } catch (err) {
      setFeedbackBanner({
        type: 'error',
        text: `Failed to update status: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setSavingStatus(false);
    }
  };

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
        eventsCount: unapprovedEventsCount,
      }}
    >
      <div className="space-y-6">
        {/* PAGE HEADER */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
              All Events Review
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Find project proposals and manage event approvals across all departments.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-gray-200/90 bg-white text-xs font-semibold text-gray-700 shadow-2xs shrink-0 self-start sm:self-auto">
            <Calendar className="w-3.5 h-3.5 text-[#1D4B2C]" />
            <span>{todayFormatted}</span>
          </div>
        </div>

        {/* TOP STATUS BAR */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="flex-1 px-4 py-2.5 rounded-xl bg-amber-50/90 border border-amber-200/70 flex items-center gap-3 text-xs">
            <span className="font-bold text-amber-900">
              {totalPendingApprovals} Pending event proposal(s)
            </span>
            <span className="text-amber-800/80">
              Event proposals require review and approval before publication.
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

        {/* FEEDBACK BANNER */}
        {feedbackBanner && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-medium flex items-center justify-between ${
              feedbackBanner.type === 'success'
                ? 'bg-[#E1EFE6] border-[#C6DFCF] text-[#1D4B2C]'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <span>{feedbackBanner.text}</span>
            <button
              type="button"
              onClick={() => setFeedbackBanner(null)}
              className="p-1 hover:opacity-75"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* FILTER BAR CARD */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            {/* Search Event ID or Title */}
            <div className="md:col-span-6">
              <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                Search Event ID or Title
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by Event ID or Title"
                  className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                />
              </div>
              <p className="text-[11px] text-gray-400 mt-1.5">
                Match the generated Event ID on a physical or digital project proposal.
              </p>
            </div>

            {/* Organizing Department */}
            <div className="md:col-span-3">
              <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                Organizing Department
              </label>
              <select
                value={selectedDeptId}
                onChange={(e) => setSelectedDeptId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
              >
                <option value="ALL">All departments</option>
                {departments.map((d) => (
                  <option key={d.department_id} value={d.department_id}>
                    {d.department_name}
                  </option>
                ))}
              </select>
            </div>

            {/* Approval Status */}
            <div className="md:col-span-3">
              <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                Approval Status
              </label>
              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
              >
                <option value="ALL">All statuses</option>
                <option value="Pending">Pending</option>
                <option value="Project Proposal Approved">
                  Project Proposal Approved
                </option>
                <option value="Approved">Approved</option>
                <option value="Published">Published</option>
                <option value="Completed">Completed</option>
                <option value="Declined">Declined</option>
              </select>
            </div>
          </div>
        </section>

        {/* EVENTS REVIEW REGISTER TABLE CARD */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-gray-100">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Events review register
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                {totalFiltered} of {semesterEvents.length} semester event records ·{' '}
                {unapprovedEventsCount} awaiting approval
              </p>
            </div>
            <span className="text-[11px] font-medium text-gray-400">
              {activeTermLabel} events · Sorted by approval stage
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-y border-gray-100">
                  <th className="py-3 px-3">GENERATED EVENT ID</th>
                  <th className="py-3 px-3">EVENT TITLE</th>
                  <th className="py-3 px-3">ORGANIZING DEPARTMENT</th>
                  <th className="py-3 px-3">AUDIENCE SCOPE</th>
                  <th className="py-3 px-3">CURRENT APPROVAL STATUS</th>
                  <th className="py-3 px-3 text-right">ACTION</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan="6" className="py-10 text-center text-gray-400">
                      Loading event proposals...
                    </td>
                  </tr>
                ) : paginatedEvents.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="py-10 text-center text-gray-400">
                      No event proposals match the selected filters.
                    </td>
                  </tr>
                ) : (
                  paginatedEvents.map((ev) => (
                    <tr
                      key={ev.event_id}
                      className="hover:bg-[#F7FAF8] transition-colors"
                    >
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <span className="inline-block px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 font-mono text-[11px] font-semibold">
                          {ev.event_id}
                        </span>
                      </td>

                      <td className="py-3.5 px-3">
                        <p className="font-bold text-gray-900">{ev.title}</p>
                        {ev.eventDate && (
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            {formatDateDisplay(ev.eventDate)} · {ev.venueName}
                          </p>
                        )}
                      </td>

                      <td className="py-3.5 px-3 text-gray-600">
                        {ev.departmentName}
                      </td>

                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-md border border-gray-200 bg-white text-gray-700 text-[11px] font-medium">
                          {ev.audience_scope}
                        </span>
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

                      <td className="py-3.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditModal(ev)}
                          className="inline-flex items-center justify-center px-3.5 py-1.5 rounded-xl border border-gray-200 bg-white hover:border-[#1D4B2C] hover:text-[#1D4B2C] text-xs font-semibold text-gray-700 transition-colors"
                        >
                          Edit Status
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* PAGINATION FOOTER */}
          <div className="pt-4 border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-gray-500">
            <div>
              Showing{' '}
              <span className="font-semibold text-gray-800">
                {totalFiltered === 0 ? 0 : startIndex + 1}–
                {Math.min(startIndex + pageSize, totalFiltered)}
              </span>{' '}
              of{' '}
              <span className="font-semibold text-gray-800">
                {totalFiltered}
              </span>{' '}
              events
            </div>

            <div className="flex items-center gap-4 flex-wrap">
              <div className="flex items-center gap-1.5">
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-700 focus:outline-none focus:border-[#1D4B2C]"
                >
                  <option value={8}>8 per page</option>
                  <option value={16}>16 per page</option>
                  <option value={24}>24 per page</option>
                </select>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-45 disabled:cursor-not-allowed"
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
                      className={`w-8 h-8 rounded-lg text-xs font-bold transition-colors ${
                        pageNum === safePage
                          ? 'bg-[#1D4B2C] text-white'
                          : 'border border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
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
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* BOTTOM WORKFLOW NOTICE & FOOTER */}
        <div className="space-y-3">
          <div className="px-4 py-2.5 rounded-xl bg-amber-50/90 border border-amber-200/70 flex flex-wrap items-center gap-3 text-xs">
            <span className="font-bold text-amber-900">Approval workflow</span>
            <span className="text-amber-800/85">
              Project proposal approval is recorded separately from final event approval.
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-gray-400 px-1">
            <span>
              Campus-wide review · {activeTermLabel}
            </span>
            <span>
              {lastUpdatedAt
                ? `Last updated today at ${lastUpdatedAt.toLocaleTimeString('en-US', {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}`
                : 'Syncing...'}
            </span>
          </div>
        </div>
      </div>

      {/* EDIT APPROVAL STATUS MODAL */}
      {editingEvent && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-gray-200 shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-mono font-bold text-[#1D4B2C]">
                  {editingEvent.event_id}
                </p>
                <h3 className="text-base font-bold text-gray-900">
                  Update Event Approval Status
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingEvent(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveStatusUpdate} className="p-6 space-y-4">
              {/* Event Summary Box */}
              <div className="p-4 rounded-xl bg-[#FAFDFB] border border-gray-200/80 space-y-2 text-xs">
                <p className="font-bold text-gray-900 text-sm">
                  {editingEvent.title}
                </p>
                <p className="text-gray-600">
                  {editingEvent.description || 'No description provided.'}
                </p>
                <div className="pt-2 border-t border-gray-100 grid grid-cols-2 gap-2 text-[11px] text-gray-500">
                  <div className="flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-gray-400" />
                    <span className="truncate">
                      {editingEvent.departmentName}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-gray-400" />
                    <span>{editingEvent.audience_scope}</span>
                  </div>
                  <div className="flex items-center gap-1.5 col-span-2">
                    <Clock className="w-3.5 h-3.5 text-gray-400" />
                    <span>
                      {editingEvent.venueName}
                      {editingEvent.eventDate
                        ? ` · ${formatDateDisplay(editingEvent.eventDate)}${
                            editingEvent.startTime
                              ? ` (${formatTime12h(
                                  editingEvent.startTime
                                )} – ${formatTime12h(editingEvent.endTime)})`
                              : ''
                          }`
                        : ''}
                    </span>
                  </div>
                </div>
              </div>

              {/* Approval Stage Selector */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Approval Stage
                </label>
                <select
                  value={nextStatusValue}
                  onChange={(e) => setNextStatusValue(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                >
                  <option value="Pending">Pending</option>
                  <option value="Project Proposal Approved">
                    Project Proposal Approved (Proceed to Facility Clearance)
                  </option>
                  <option value="Approved">
                    Approved (Unlock Event Setup &amp; Publishing)
                  </option>
                  <option value="Rejected">Rejected</option>
                </select>
              </div>

              {/* Optional Admin Remarks */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Admin Office Remarks (Optional)
                </label>
                <textarea
                  rows={3}
                  value={adminNotes}
                  onChange={(e) => setAdminNotes(e.target.value)}
                  placeholder="Add notes for the organizing department officer..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                />
              </div>

              <div className="pt-3 border-t border-gray-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setEditingEvent(null)}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingStatus}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{savingStatus ? 'Saving...' : 'Save Status'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}