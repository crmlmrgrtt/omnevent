import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  X,
  Clock,
  History,
  Users,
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

function formatDateDayMonth(dateStr) {
  const dt = parseLocalDate(dateStr);
  if (!dt) return { dayMonth: 'Date TBA', year: '' };
  return {
    dayMonth: dt.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
    }),
    year: String(dt.getFullYear()),
  };
}

function formatDateFull(dateStr) {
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

function timeToMinutes(timeStr) {
  if (!timeStr) return null;
  const [hStr, mStr] = String(timeStr).split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr || '0', 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function timesOverlap(startA, endA, startB, endB) {
  const sA = timeToMinutes(startA);
  const eA = timeToMinutes(endA);
  const sB = timeToMinutes(startB);
  const eB = timeToMinutes(endB);
  if (sA === null || eA === null || sB === null || eB === null) return false;
  return sA < eB && sB < eA;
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

export default function FacilityRequests() {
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
  const [clearances, setClearances] = useState([]);
  const [unapprovedEventsCount, setUnapprovedEventsCount] = useState(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  // Queue Filter State
  const [queueFilter, setQueueFilter] = useState('ALL');

  // Review / Edit Status Modal State
  const [reviewingItem, setReviewingItem] = useState(null);
  const [targetClearanceStatus, setTargetClearanceStatus] = useState('Approved');
  const [subStageTag, setSubStageTag] = useState('');
  const [adminRemarks, setAdminRemarks] = useState('');
  const [savingReview, setSavingReview] = useState(false);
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

  const fetchFacilityRequests = useCallback(async () => {
    setLoading(true);

    try {
      const payload = await callProxy('getAdminFacilityRequests', {
        schoolYear: normalizeSchoolYear(schoolYear),
        semester,
      });

      const rawClearances = Array.isArray(payload?.clearances)
        ? payload.clearances
        : [];
      const reschedulesData = Array.isArray(payload?.reschedules)
        ? payload.reschedules
        : [];
      const eventsData = Array.isArray(payload?.events) ? payload.events : [];

      // Map reschedule history per clearance_id (chaining prior replacements)
      const prevToNewMap = new Map();
      const newToRecordsMap = new Map();
      reschedulesData.forEach((r) => {
        if (r.previous_clearance_id && r.new_clearance_id) {
          prevToNewMap.set(r.new_clearance_id, r.previous_clearance_id);
        }
        if (r.new_clearance_id) {
          const list = newToRecordsMap.get(r.new_clearance_id) || [];
          list.push(r);
          newToRecordsMap.set(r.new_clearance_id, list);
        }
      });

      const getRescheduleChain = (clearanceId) => {
        const chain = [];
        let cursor = clearanceId;
        const visited = new Set();
        while (cursor && !visited.has(cursor)) {
          visited.add(cursor);
          const recs = newToRecordsMap.get(cursor) || [];
          chain.push(...recs);
          cursor = prevToNewMap.get(cursor);
        }
        return chain;
      };

      // Build enriched records with conflict check & reschedule history
      const enriched = rawClearances.map((fc) => {
        const venueObj = Array.isArray(fc.venues) ? fc.venues[0] : fc.venues;
        const evObj = Array.isArray(fc.events) ? fc.events[0] : fc.events;
        const deptObj = Array.isArray(evObj?.departments)
          ? evObj.departments[0]
          : evObj?.departments;

        const isOnlineVenue =
          String(venueObj?.venue_name || '')
            .toLowerCase()
            .includes('online') ||
          fc.clearance_status === 'No Approval Required';

        // Detect overlapping bookings in the same venue & date (excluding Declined/Superseded)
        const conflicts = isOnlineVenue
          ? []
          : rawClearances.filter((other) => {
              if (other.clearance_id === fc.clearance_id) return false;
              if (other.venue_id !== fc.venue_id) return false;
              if (other.event_date !== fc.event_date) return false;
              if (
                ['Declined', 'Superseded', 'No Approval Required'].includes(
                  other.clearance_status
                )
              ) {
                return false;
              }
              return timesOverlap(
                fc.start_time,
                fc.end_time,
                other.start_time,
                other.end_time
              );
            });

        const primaryConflict = conflicts[0] || null;
        const conflictEventObj = primaryConflict
          ? Array.isArray(primaryConflict.events)
            ? primaryConflict.events[0]
            : primaryConflict.events
          : null;

        const rescheduleChain = getRescheduleChain(fc.clearance_id);
        const latestReschedule = rescheduleChain[0] || null;

        // Determine display status & helper sub-caption
        const remarksLower = String(fc.remarks || '').toLowerCase();
        let displayStatus = fc.clearance_status;
        let statusSubtext = 'Awaiting staff review';

        if (fc.clearance_status === 'Approved') {
          displayStatus = 'Approved';
          statusSubtext = fc.remarks || 'Facility cleared by Admin';
        } else if (fc.clearance_status === 'Declined') {
          displayStatus = 'Declined';
          statusSubtext = fc.remarks || 'Request declined';
        } else if (fc.clearance_status === 'Superseded') {
          displayStatus = 'Superseded';
          statusSubtext = 'Replaced by reschedule';
        } else if (fc.clearance_status === 'No Approval Required') {
          displayStatus = 'No Approval Required';
          statusSubtext = 'Virtual activity logged';
        } else if (
          remarksLower.includes('awaiting documents') ||
          remarksLower.includes('document')
        ) {
          displayStatus = 'Awaiting Documents';
          statusSubtext = fc.remarks || 'Safety clearance needed';
        } else if (remarksLower.includes('under review')) {
          displayStatus = 'Under Review';
          statusSubtext = fc.remarks || 'Documents received';
        } else if (remarksLower.includes('on hold') || primaryConflict) {
          displayStatus = 'On Hold';
          statusSubtext = primaryConflict
            ? 'Resolve overlap first'
            : fc.remarks || 'Placed on hold';
        } else {
          displayStatus = 'Pending';
          statusSubtext = fc.remarks || 'Awaiting staff review';
        }

        return {
          ...fc,
          venueName: venueObj?.venue_name || 'Campus Venue',
          maxCapacity: venueObj?.max_capacity ?? null,
          eventTitle: evObj?.title || 'Department Event',
          eventDescription: evObj?.description || '',
          audienceScope: evObj?.audience_scope || 'Department-Only',
          eventApprovalStatus: evObj?.approval_status || 'Pending Queue',
          departmentName: deptObj?.department_name || 'Campus Organization',
          departmentCode: deptObj?.department_code || '',
          hasConflict: Boolean(primaryConflict),
          conflictTitle:
            conflictEventObj?.title || primaryConflict?.event_id || '',
          conflictTimeRange: primaryConflict
            ? `${formatTime12h(primaryConflict.start_time)} – ${formatTime12h(
                primaryConflict.end_time
              )}`
            : '',
          rescheduleCount: rescheduleChain.length,
          latestRescheduleDate: latestReschedule?.created_at || null,
          latestRescheduleReason: latestReschedule?.reason || '',
          latestRescheduleId: latestReschedule?.reschedule_id || null,
          displayStatus,
          statusSubtext,
        };
      });

      // Count unapproved semester events for sidebar badge consistency
      const openEventsCount = eventsData.filter((ev) => {
        if (['Approved', 'Declined', 'Cancelled'].includes(ev.approval_status)) {
          return false;
        }
        const fcs = Array.isArray(ev.facility_clearances)
          ? ev.facility_clearances
          : ev.facility_clearances
          ? [ev.facility_clearances]
          : [];
        const dt = fcs[0]?.event_date || ev.created_at;
        if (!fcs[0]?.event_date) return true;
        return matchesSemesterWindow(dt, schoolYear, semester);
      }).length;

      setClearances(enriched);
      setUnapprovedEventsCount(openEventsCount);
      setLastUpdatedAt(new Date());
    } catch (err) {
      setFeedbackBanner({
        type: 'error',
        text: `Failed to load facility requests: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setLoading(false);
    }
  }, [schoolYear, semester]);

  useEffect(() => {
    if (!termsLoaded) return;
    fetchFacilityRequests();
  }, [termsLoaded, fetchFacilityRequests]);

  // Semester-scoped Facility Clearances (excluding superseded/virtual-only rows from pending queue)
  const semesterRequests = useMemo(
    () =>
      clearances.filter(
        (fc) =>
          fc.clearance_status !== 'Superseded' &&
          fc.clearance_status !== 'No Approval Required' &&
          matchesSemesterWindow(fc.event_date, schoolYear, semester)
      ),
    [clearances, schoolYear, semester]
  );

  // KPI Metrics
  const awaitingReviewList = useMemo(
    () =>
      semesterRequests.filter(
        (fc) => fc.clearance_status === 'Pending Queue'
      ),
    [semesterRequests]
  );

  const conflictRequestsList = useMemo(
    () =>
      semesterRequests.filter(
        (fc) =>
          fc.hasConflict &&
          !['Declined', 'Superseded'].includes(fc.clearance_status)
      ),
    [semesterRequests]
  );

  const rescheduledRequestsList = useMemo(
    () => semesterRequests.filter((fc) => fc.rescheduleCount > 0),
    [semesterRequests]
  );

  // Filtered Table Rows
  const visibleRequests = useMemo(() => {
    if (queueFilter === 'AWAITING') return awaitingReviewList;
    if (queueFilter === 'CONFLICTS') return conflictRequestsList;
    if (queueFilter === 'RESCHEDULED') return rescheduledRequestsList;
    if (queueFilter === 'APPROVED') {
      return semesterRequests.filter((fc) => fc.clearance_status === 'Approved');
    }
    if (queueFilter === 'DECLINED') {
      return semesterRequests.filter((fc) => fc.clearance_status === 'Declined');
    }
    return [...semesterRequests].sort((a, b) => {
      const rank = (s) =>
        s === 'Pending Queue' ? 1 : s === 'Approved' ? 2 : 3;
      const diff = rank(a.clearance_status) - rank(b.clearance_status);
      if (diff !== 0) return diff;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }, [
    queueFilter,
    semesterRequests,
    awaitingReviewList,
    conflictRequestsList,
    rescheduledRequestsList,
  ]);

  const totalPendingApprovals =
    unapprovedEventsCount + awaitingReviewList.length;

  const navItemsWithCounts = useMemo(
    () =>
      ADMIN_NAV_ITEMS.map((item) => {
        if (item.to === '/admin-office/events') {
          return { ...item, badge: unapprovedEventsCount || null };
        }
        if (item.to === '/admin-office/facilities') {
          return { ...item, badge: awaitingReviewList.length || null };
        }
        return item;
      }),
    [unapprovedEventsCount, awaitingReviewList.length]
  );

  const activeTermLabel = useMemo(() => {
    const syLabel = schoolYear ? formatDisplaySY(schoolYear) : 'All School Years';
    const semLabel = semester || 'All Semesters';
    return `${syLabel} · ${semLabel}`;
  }, [schoolYear, semester]);

  const openReviewModal = (item) => {
    setReviewingItem(item);
    setTargetClearanceStatus(
      item.clearance_status === 'Approved'
        ? 'Approved'
        : item.clearance_status === 'Declined'
        ? 'Declined'
        : 'Pending Queue'
    );
    setSubStageTag(
      item.displayStatus === 'Awaiting Documents'
        ? 'Awaiting Documents'
        : item.displayStatus === 'Under Review'
        ? 'Under Review'
        : item.displayStatus === 'On Hold'
        ? 'On Hold'
        : ''
    );
    setAdminRemarks(item.remarks || '');
  };

  const handleSaveClearanceReview = async (e) => {
    e.preventDefault();
    if (!reviewingItem || !profile?.user_id) return;
    setSavingReview(true);
    setFeedbackBanner(null);

    try {
      const combinedRemarks =
        targetClearanceStatus === 'Pending Queue' && subStageTag
          ? `${subStageTag}${
              adminRemarks.trim() ? `: ${adminRemarks.trim()}` : ''
            }`
          : adminRemarks.trim() ||
            (targetClearanceStatus === 'Approved'
              ? 'Facility cleared by Admin Office'
              : targetClearanceStatus === 'Declined'
              ? 'Facility request declined by Admin Office'
              : null);

      await callProxy('reviewAdminFacilityClearance', {
        clearanceId: reviewingItem.clearance_id,
        eventId: reviewingItem.event_id,
        latestRescheduleId: reviewingItem.latestRescheduleId || null,
        targetClearanceStatus,
        remarks: combinedRemarks,
      });

      setFeedbackBanner({
        type: 'success',
        text: `Updated facility clearance for "${reviewingItem.eventTitle}" (${reviewingItem.venueName}) to ${targetClearanceStatus}.`,
      });
      setReviewingItem(null);
      await fetchFacilityRequests();
    } catch (err) {
      setFeedbackBanner({
        type: 'error',
        text: `Failed to update facility clearance: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setSavingReview(false);
    }
  };

  const getClearanceBadgeStyle = (status) => {
    switch (status) {
      case 'Pending':
      case 'Pending Queue':
      case 'On Hold':
        return 'bg-amber-50 text-amber-800 border border-amber-200/80';
      case 'Awaiting Documents':
        return 'bg-slate-100 text-slate-700 border border-slate-200/80';
      case 'Under Review':
        return 'bg-indigo-50 text-indigo-800 border border-indigo-200/80';
      case 'Approved':
        return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]';
      case 'Declined':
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
        onClick={() => setQueueFilter('CONFLICTS')}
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
        facilitiesCount: awaitingReviewList.length,
      }}
    >
      <div className="space-y-6">
        {/* PAGE HEADER */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
              Facility Requests Review
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Check room availability, review reschedule history, and verify clearance before approval.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-gray-200/90 bg-white text-xs font-semibold text-gray-700 shadow-2xs shrink-0 self-start sm:self-auto">
            <Calendar className="w-3.5 h-3.5 text-[#1D4B2C]" />
            <span>{todayFormatted}</span>
          </div>
        </div>

        {/* BOTTOM REVIEW REMINDER & FOOTER */}
        <div className="space-y-3">
          <div className="px-4 py-2.5 rounded-xl bg-amber-50/90 border border-amber-200/70 flex flex-wrap items-center gap-3 text-xs">
            <span className="font-bold text-amber-900">
              {awaitingReviewList.length} Pending facility approval(s)
            </span>
            <span className="text-amber-800/85">
              Resolve flagged overlaps and verify clearance requirements before approving a facility booking.
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-gray-400 px-1">
            <span>
              Campus-wide facility review · {activeTermLabel}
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

        {/* 3-CARD KPI SUMMARY STRIP */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Card 1: Awaiting review */}
          <button
            type="button"
            onClick={() =>
              setQueueFilter((prev) =>
                prev === 'AWAITING' ? 'ALL' : 'AWAITING'
              )
            }
            className={`text-left rounded-2xl border p-5 flex items-center gap-4 transition-colors shadow-2xs ${
              queueFilter === 'AWAITING'
                ? 'border-[#1D4B2C] bg-[#F7FAF8]'
                : 'border-gray-200/90 bg-white hover:border-gray-300'
            }`}
          >
            <span className="text-3xl font-bold text-gray-900 tracking-tight">
              {loading ? '—' : awaitingReviewList.length}
            </span>
            <div>
              <p className="text-xs font-bold text-gray-900">Awaiting review</p>
              <p className="text-[11px] text-gray-400 mt-0.5">
                Requests awaiting a decision
              </p>
            </div>
          </button>

          {/* Card 2: Scheduling conflicts */}
          <button
            type="button"
            onClick={() =>
              setQueueFilter((prev) =>
                prev === 'CONFLICTS' ? 'ALL' : 'CONFLICTS'
              )
            }
            className={`text-left rounded-2xl border p-5 flex items-center gap-4 transition-colors shadow-2xs ${
              queueFilter === 'CONFLICTS'
                ? 'border-red-300 bg-red-50/40'
                : 'border-red-200/70 bg-red-50/20 hover:border-red-300'
            }`}
          >
            <span className="text-3xl font-bold text-red-700 tracking-tight">
              {loading ? '—' : conflictRequestsList.length}
            </span>
            <div>
              <p className="text-xs font-bold text-gray-900">
                Scheduling conflicts
              </p>
              <p className="text-[11px] text-gray-400 mt-0.5">
                Resolve overlapping bookings
              </p>
            </div>
          </button>

          {/* Card 3: Rescheduled requests */}
          <button
            type="button"
            onClick={() =>
              setQueueFilter((prev) =>
                prev === 'RESCHEDULED' ? 'ALL' : 'RESCHEDULED'
              )
            }
            className={`text-left rounded-2xl border p-5 flex items-center gap-4 transition-colors shadow-2xs ${
              queueFilter === 'RESCHEDULED'
                ? 'border-amber-300 bg-amber-50/40'
                : 'border-gray-200/90 bg-white hover:border-gray-300'
            }`}
          >
            <span className="text-3xl font-bold text-amber-800 tracking-tight">
              {loading ? '—' : rescheduledRequestsList.length}
            </span>
            <div>
              <p className="text-xs font-bold text-gray-900">
                Rescheduled requests
              </p>
              <p className="text-[11px] text-gray-400 mt-0.5">
                Review earlier date or venue changes
              </p>
            </div>
          </button>
        </div>

        {/* REQUESTS QUEUE TABLE CARD */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-gray-100">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Requests queue
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                {semesterRequests.length} requests · {awaitingReviewList.length}{' '}
                awaiting review
              </p>
            </div>

            <select
              value={queueFilter}
              onChange={(e) => setQueueFilter(e.target.value)}
              className="px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50/70 text-xs font-semibold text-gray-700 focus:outline-none focus:border-[#1D4B2C]"
            >
              <option value="ALL">All requests</option>
              <option value="AWAITING">Awaiting review</option>
              <option value="CONFLICTS">Scheduling conflicts</option>
              <option value="RESCHEDULED">Rescheduled requests</option>
              <option value="APPROVED">Approved</option>
              <option value="DECLINED">Declined</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-y border-gray-100">
                  <th className="py-3 px-3">REQUESTED ROOM / VENUE</th>
                  <th className="py-3 px-3">ORGANIZING DEPARTMENT &amp; EVENT ID</th>
                  <th className="py-3 px-3">EVENT DATE</th>
                  <th className="py-3 px-3">START &amp; END TIME</th>
                  <th className="py-3 px-3">VENUE CAPACITY</th>
                  <th className="py-3 px-3">CONFLICT CHECK</th>
                  <th className="py-3 px-3">RESCHEDULE HISTORY</th>
                  <th className="py-3 px-3">CLEARANCE STATUS</th>
                  <th className="py-3 px-3 text-right">ACTION</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan="9" className="py-10 text-center text-gray-400">
                      Loading facility clearance requests...
                    </td>
                  </tr>
                ) : visibleRequests.length === 0 ? (
                  <tr>
                    <td colSpan="9" className="py-10 text-center text-gray-400">
                      No facility requests match the selected filter.
                    </td>
                  </tr>
                ) : (
                  visibleRequests.map((fc) => {
                    const dateParts = formatDateDayMonth(fc.event_date);
                    return (
                      <tr
                        key={fc.clearance_id}
                        className={`hover:bg-[#F7FAF8] transition-colors ${
                          fc.hasConflict ? 'border-l-2 border-l-red-600' : ''
                        }`}
                      >
                        {/* 1. Requested Room / Venue */}
                        <td className="py-4 px-3">
                          <p className="font-bold text-gray-900">
                            {fc.venueName}
                          </p>
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            {fc.eventTitle}
                          </p>
                        </td>

                        {/* 2. Organizing Department & Event ID */}
                        <td className="py-4 px-3">
                          <p className="text-gray-700 font-medium">
                            {fc.departmentName}
                          </p>
                          <span className="inline-block mt-1 px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px] font-semibold">
                            {fc.event_id}
                          </span>
                        </td>

                        {/* 3. Event Date */}
                        <td className="py-4 px-3 whitespace-nowrap">
                          <p className="font-bold text-gray-900">
                            {dateParts.dayMonth}
                          </p>
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            {dateParts.year}
                          </p>
                        </td>

                        {/* 4. Start & End Time */}
                        <td className="py-4 px-3 whitespace-nowrap">
                          <p className="font-bold text-gray-900">
                            {formatTime12h(fc.start_time)}
                          </p>
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            – {formatTime12h(fc.end_time)}
                          </p>
                        </td>

                        {/* 5. Venue Capacity */}
                        <td className="py-4 px-3 whitespace-nowrap">
                          <p className="font-bold text-gray-900">
                            {fc.maxCapacity ?? '—'}
                          </p>
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            people
                          </p>
                        </td>

                        {/* 6. Conflict Check */}
                        <td className="py-4 px-3">
                          {fc.hasConflict ? (
                            <div className="space-y-1">
                              <span className="inline-block px-2.5 py-1 rounded-md bg-red-50 text-red-700 border border-red-200/80 text-[11px] font-semibold leading-tight">
                                Scheduling Conflict Warning
                              </span>
                              <p className="text-[10px] text-red-600 leading-tight">
                                {fc.conflictTitle}
                                <br />
                                {fc.conflictTimeRange}
                              </p>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <span className="inline-block px-2.5 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF] text-[11px] font-semibold">
                                No Conflict
                              </span>
                              <p className="text-[10px] text-gray-400">
                                Available for requested time
                              </p>
                            </div>
                          )}
                        </td>

                        {/* 7. Reschedule History */}
                        <td className="py-4 px-3 whitespace-nowrap">
                          {fc.rescheduleCount > 0 ? (
                            <div className="space-y-1">
                              <span className="inline-block px-2.5 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200/80 text-[11px] font-semibold">
                                {fc.rescheduleCount}{' '}
                                {fc.rescheduleCount === 1
                                  ? 'change'
                                  : 'changes'}
                              </span>
                              <p className="text-[10px] text-gray-400">
                                Latest: {formatDateFull(fc.latestRescheduleDate)}
                              </p>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <span className="inline-block px-2.5 py-1 rounded-md bg-slate-100 text-slate-600 text-[11px] font-semibold">
                                No changes
                              </span>
                              <p className="text-[10px] text-gray-400">
                                Original request
                              </p>
                            </div>
                          )}
                        </td>

                        {/* 8. Clearance Status */}
                        <td className="py-4 px-3 whitespace-nowrap">
                          <div className="space-y-1">
                            <span
                              className={`inline-block px-2.5 py-1 rounded-md text-[11px] font-semibold ${getClearanceBadgeStyle(
                                fc.displayStatus
                              )}`}
                            >
                              {fc.displayStatus}
                            </span>
                            <p className="text-[10px] text-gray-400 max-w-[140px] truncate">
                              {fc.statusSubtext}
                            </p>
                          </div>
                        </td>

                        {/* 9. Action */}
                        <td className="py-4 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openReviewModal(fc)}
                            className="inline-flex flex-col items-center justify-center px-3.5 py-1.5 rounded-xl border border-gray-200 bg-white hover:border-[#1D4B2C] hover:text-[#1D4B2C] text-[11px] font-semibold text-gray-700 leading-tight transition-colors"
                          >
                            <span>Edit Status /</span>
                            <span>Review Clearance</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* TABLE FOOTER LINE */}
          <div className="pt-3 border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <span className="text-gray-400">
              Showing all {visibleRequests.length} facility requests
            </span>
            {conflictRequestsList.length > 0 && (
              <span className="font-semibold text-red-700">
                {conflictRequestsList.length} scheduling{' '}
                {conflictRequestsList.length === 1
                  ? 'conflict requires'
                  : 'conflicts require'}{' '}
                attention
              </span>
            )}
          </div>
        </section>
      </div>

      {/* EDIT STATUS / REVIEW CLEARANCE MODAL */}
      {reviewingItem && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-gray-200 shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-mono font-bold text-[#1D4B2C]">
                  {reviewingItem.event_id} · Clearance #
                  {reviewingItem.clearance_id}
                </p>
                <h3 className="text-base font-bold text-gray-900">
                  Review Facility Clearance
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReviewingItem(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveClearanceReview} className="p-6 space-y-4">
              {/* Booking Summary Card */}
              <div className="p-4 rounded-xl bg-[#FAFDFB] border border-gray-200/80 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-gray-900 text-sm">
                      {reviewingItem.venueName}
                    </p>
                    <p className="text-gray-600 mt-0.5">
                      {reviewingItem.eventTitle} · {reviewingItem.departmentName}
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-md bg-white border border-gray-200 text-[11px] font-semibold text-gray-700">
                    Cap: {reviewingItem.maxCapacity ?? '—'}
                  </span>
                </div>

                <div className="pt-2 border-t border-gray-100 grid grid-cols-2 gap-2 text-[11px] text-gray-500">
                  <div className="flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-gray-400" />
                    <span>
                      {formatDateFull(reviewingItem.event_date)} (
                      {formatTime12h(reviewingItem.start_time)} –{' '}
                      {formatTime12h(reviewingItem.end_time)})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-gray-400" />
                    <span>{reviewingItem.audienceScope}</span>
                  </div>
                </div>

                {/* Conflict Warning Banner inside Modal */}
                {reviewingItem.hasConflict && (
                  <div className="mt-2 p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[11px] flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">Scheduling Conflict Detected</p>
                      <p>
                        Overlaps with{' '}
                        <strong>{reviewingItem.conflictTitle}</strong> (
                        {reviewingItem.conflictTimeRange}) in{' '}
                        {reviewingItem.venueName}.
                      </p>
                    </div>
                  </div>
                )}

                {/* Reschedule Note inside Modal */}
                {reviewingItem.rescheduleCount > 0 && (
                  <div className="mt-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[11px] flex items-start gap-2">
                    <History className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">
                        Rescheduled Request ({reviewingItem.rescheduleCount}{' '}
                        {reviewingItem.rescheduleCount === 1
                          ? 'change'
                          : 'changes'}
                        )
                      </p>
                      {reviewingItem.latestRescheduleReason && (
                        <p>Reason: {reviewingItem.latestRescheduleReason}</p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Clearance Decision Selector */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Clearance Decision
                </label>
                <select
                  value={targetClearanceStatus}
                  onChange={(e) => setTargetClearanceStatus(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                >
                  <option value="Approved">
                    Approved (Confirm Booking &amp; Approve Event)
                  </option>
                  <option value="Pending Queue">
                    Keep in Review Queue (Pending / Hold / Documents)
                  </option>
                  <option value="Declined">
                    Declined (Reject Facility Request)
                  </option>
                </select>
              </div>

              {/* Optional Pending Sub-Stage */}
              {targetClearanceStatus === 'Pending Queue' && (
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                    Queue Sub-Status
                  </label>
                  <select
                    value={subStageTag}
                    onChange={(e) => setSubStageTag(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                  >
                    <option value="">Pending (Awaiting staff review)</option>
                    <option value="On Hold">On Hold (Resolve overlap first)</option>
                    <option value="Awaiting Documents">
                      Awaiting Documents (Safety clearance needed)
                    </option>
                    <option value="Under Review">
                      Under Review (Documents received)
                    </option>
                  </select>
                </div>
              )}

              {/* Admin Remarks */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Admin Office Remarks
                </label>
                <textarea
                  rows={3}
                  value={adminRemarks}
                  onChange={(e) => setAdminRemarks(e.target.value)}
                  placeholder="Enter clearance conditions, conflict notes, or approval remarks..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                />
              </div>

              <div className="pt-3 border-t border-gray-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setReviewingItem(null)}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingReview}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    {savingReview ? 'Saving...' : 'Save Clearance Decision'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}