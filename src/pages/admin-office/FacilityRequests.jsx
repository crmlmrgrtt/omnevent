import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  X,
  Clock,
  History,
  Users,
  RefreshCw,
  CalendarDays,
  Building2,
  ClipboardCheck,
  Filter,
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
  const parts = String(dateStr).split('T')[0].split('-');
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
    dayMonth: dt.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    }),
    year: String(dt.getFullYear()),
  };
}

function formatDateFull(dateStr) {
  const dt = parseLocalDate(dateStr);
  if (!dt) return 'Date TBA';
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatTime12h(timeStr) {
  if (!timeStr) return '';
  const [hStr, mStr] = String(timeStr).split(':');
  const h = parseInt(hStr, 10);
  const m = (mStr || '00').slice(0, 2);
  if (Number.isNaN(h)) return timeStr;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${m} ${suffix}`;
}

function timeToMinutes(timeStr) {
  if (!timeStr) return null;
  const [hStr, mStr] = String(timeStr).split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt((mStr || '0').slice(0, 2), 10);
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
      (year === startYear && month === 12) ||
      (year === endYear && month >= 1 && month <= 3)
    );
  }
  if (semLower.includes('summer')) {
    return year === endYear && month >= 4 && month <= 6;
  }
  return true;
}

function matchesAcademicTerm({ recordSY, recordSem, dateStr }, schoolYear, semester) {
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

const LOCKED_CLEARANCE_STATUSES = new Set([
  'Approved',
  'Rejected',
  'Superseded',
  'No Approval Required',
]);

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
  const [refreshing, setRefreshing] = useState(false);
  const [clearances, setClearances] = useState([]);
  const [pendingEventsCount, setPendingEventsCount] = useState(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  // Queue Filter State (defaults to Awaiting review so Admin sees actionable items first)
  const [queueFilter, setQueueFilter] = useState('AWAITING');

  // Review / Edit Status Modal & Confirmation State
  const [reviewingItem, setReviewingItem] = useState(null);
  const [targetClearanceStatus, setTargetClearanceStatus] = useState('Approved');
  const [adminRemarks, setAdminRemarks] = useState('');
  const [confirmingReview, setConfirmingReview] = useState(false);
  const [modalError, setModalError] = useState('');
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

  const fetchFacilityRequests = useCallback(
    async (isManualRefresh = false) => {
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);

      try {
        const res = await callProxy('getAdminFacilityRequests', {
          schoolYear: normalizeSchoolYear(schoolYear),
          semester,
        });
        const payload = res?.data || res || {};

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

          const cleanStatus = String(fc.clearance_status || 'Pending').trim();
          const isOnlineVenue =
            String(venueObj?.venue_name || '')
              .toLowerCase()
              .includes('online') ||
            cleanStatus === 'No Approval Required';

          // Detect overlapping bookings in the same venue & date (excluding Rejected/Superseded/No Approval Required)
          const conflicts = isOnlineVenue
            ? []
            : rawClearances.filter((other) => {
                if (other.clearance_id === fc.clearance_id) return false;
                if (other.venue_id !== fc.venue_id) return false;
                if (other.event_date !== fc.event_date) return false;
                const otherStatus = String(other.clearance_status || '').trim();
                if (
                  ['Rejected', 'Superseded', 'No Approval Required'].includes(
                    otherStatus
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

          let statusSubtext = 'Awaiting staff review';
          if (cleanStatus === 'Approved') {
            statusSubtext = fc.remarks || 'Facility cleared by Admin';
          } else if (cleanStatus === 'Rejected') {
            statusSubtext = fc.remarks || 'Request rejected';
          } else if (cleanStatus === 'Superseded') {
            statusSubtext = 'Replaced by reschedule';
          } else if (cleanStatus === 'No Approval Required') {
            statusSubtext = 'Virtual activity logged';
          } else if (primaryConflict) {
            statusSubtext = 'Resolve overlap first';
          } else if (fc.remarks) {
            statusSubtext = fc.remarks;
          }

          return {
            ...fc,
            clearance_status: cleanStatus,
            venueName: venueObj?.venue_name || 'Campus Venue',
            maxCapacity: venueObj?.max_capacity ?? null,
            eventTitle: evObj?.title || 'Department Event',
            eventDescription: evObj?.description || '',
            eventSchoolYear: evObj?.school_year || '',
            eventSemester: evObj?.semester || '',
            audienceScope: evObj?.audience_scope || 'Department-Only',
            eventApprovalStatus: evObj?.approval_status || 'Pending',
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
            displayStatus: cleanStatus,
            statusSubtext,
          };
        });

        // Count actionable Pending semester events for sidebar badge consistency
        const openEventsCount = eventsData.filter((ev) => {
          if (String(ev.approval_status || '').trim() !== 'Pending') {
            return false;
          }
          return matchesAcademicTerm(
            {
              recordSY: ev.school_year || '',
              recordSem: ev.semester || '',
              dateStr: ev.created_at,
            },
            schoolYear,
            semester
          );
        }).length;

        setClearances(enriched);
        setPendingEventsCount(openEventsCount);
        setLastUpdatedAt(new Date());
      } catch (err) {
        setFeedbackBanner({
          type: 'error',
          text: `Failed to load facility requests: ${err?.message || 'Unknown error'}`,
        });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [schoolYear, semester]
  );

  useEffect(() => {
    if (!termsLoaded) return;
    fetchFacilityRequests(false);
  }, [termsLoaded, fetchFacilityRequests]);

  // Semester-scoped physical facility clearances (excluding Superseded and No Approval Required)
  const semesterRequests = useMemo(
    () =>
      clearances.filter(
        (fc) =>
          fc.clearance_status !== 'Superseded' &&
          fc.clearance_status !== 'No Approval Required' &&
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
    [clearances, schoolYear, semester]
  );

  // KPI Metrics
  const awaitingReviewList = useMemo(
    () => semesterRequests.filter((fc) => fc.clearance_status === 'Pending'),
    [semesterRequests]
  );

  const conflictRequestsList = useMemo(
    () =>
      semesterRequests.filter(
        (fc) =>
          fc.hasConflict &&
          !['Rejected', 'Superseded', 'No Approval Required'].includes(
            fc.clearance_status
          )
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
    if (queueFilter === 'REJECTED') {
      return semesterRequests.filter((fc) => fc.clearance_status === 'Rejected');
    }
    return [...semesterRequests].sort((a, b) => {
      const rank = (s) => (s === 'Pending' ? 1 : s === 'Approved' ? 2 : 3);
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
    pendingEventsCount + awaitingReviewList.length;

  const navItemsWithCounts = useMemo(
    () =>
      ADMIN_NAV_ITEMS.map((item) => {
        if (item.to === '/admin-office/events') {
          return { ...item, badge: pendingEventsCount || null };
        }
        if (item.to === '/admin-office/facility-requests') {
          return { ...item, badge: awaitingReviewList.length || null };
        }
        return item;
      }),
    [pendingEventsCount, awaitingReviewList.length]
  );

  const activeTermLabel = useMemo(() => {
    const syLabel = schoolYear ? formatDisplaySY(schoolYear) : 'All School Years';
    const semLabel = semester || 'All Semesters';
    return `${syLabel} · ${semLabel}`;
  }, [schoolYear, semester]);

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

  const openReviewModal = (item) => {
    if (LOCKED_CLEARANCE_STATUSES.has(item.clearance_status)) return;
    setModalError('');
    setConfirmingReview(false);
    setReviewingItem(item);
    setTargetClearanceStatus('Approved');
    setAdminRemarks('');
  };

  const closeReviewModal = () => {
    if (savingReview) return;
    setReviewingItem(null);
    setConfirmingReview(false);
    setModalError('');
    setAdminRemarks('');
  };

  // Step 1: Validate decision and show confirmation banner before committing
  const handleRequestConfirmation = (e) => {
    e.preventDefault();
    if (!reviewingItem || !profile?.user_id) return;
    if (LOCKED_CLEARANCE_STATUSES.has(reviewingItem.clearance_status)) return;

    if (!['Approved', 'Rejected'].includes(targetClearanceStatus)) {
      setModalError('Please choose whether to Approve or Reject this facility request.');
      return;
    }

    const trimmedRemarks = adminRemarks.trim();
    if (targetClearanceStatus === 'Rejected' && !trimmedRemarks) {
      setModalError('Remarks are required when rejecting a facility clearance request.');
      return;
    }

    setModalError('');
    setConfirmingReview(true);
  };

  // Step 2: Commit decision after Admin Office confirms
  const handleConfirmSaveClearanceReview = async () => {
    if (!reviewingItem || !profile?.user_id) return;
    if (LOCKED_CLEARANCE_STATUSES.has(reviewingItem.clearance_status)) return;

    const trimmedRemarks = adminRemarks.trim();
    if (targetClearanceStatus === 'Rejected' && !trimmedRemarks) {
      setModalError('Remarks are required when rejecting a facility clearance request.');
      setConfirmingReview(false);
      return;
    }

    setSavingReview(true);
    setModalError('');
    setFeedbackBanner(null);

    try {
      await callProxy('reviewAdminFacilityClearance', {
        clearance_id: reviewingItem.clearance_id,
        clearance_status: targetClearanceStatus,
        remarks:
          trimmedRemarks ||
          (targetClearanceStatus === 'Approved'
            ? 'Facility cleared by Admin Office'
            : undefined),
      });

      setFeedbackBanner({
        type: 'success',
        text: `Updated facility clearance for "${reviewingItem.eventTitle}" (${reviewingItem.venueName}) to ${targetClearanceStatus}. Status editing is now locked for this request.`,
      });
      setReviewingItem(null);
      setConfirmingReview(false);
      await fetchFacilityRequests(true);
    } catch (err) {
      setConfirmingReview(false);
      setModalError(
        `Failed to update facility clearance: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setSavingReview(false);
    }
  };

  const getClearanceBadgeStyle = (status) => {
    switch (status) {
      case 'Pending':
        return 'bg-amber-50 text-amber-800 border border-amber-200';
      case 'Approved':
        return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]';
      case 'No Approval Required':
        return 'bg-teal-50 text-teal-800 border border-teal-200';
      case 'Rejected':
        return 'bg-red-50 text-red-700 border border-red-200';
      default:
        return 'bg-gray-100 text-gray-600 border border-gray-200';
    }
  };

  const headerSelectors = (
    <div className="flex items-center gap-4 lg:gap-5 flex-wrap">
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
    </div>
  );

  return (
    <SidebarLayout
      portalLabel="ADMIN OFFICE"
      sectionLabel="ADMINISTRATION"
      navItems={navItemsWithCounts}
      headerTitle="Facility Requests Review"
      headerSubtitle="Venue availability verification, conflict resolution, and clearance governance"
      headerCenter={headerSelectors}
      footerTagline="DWCC · Campus-wide administration"
      queueSummary={{
        total: totalPendingApprovals,
        eventsCount: pendingEventsCount,
        facilitiesCount: awaitingReviewList.length,
      }}
    >
      <div className="space-y-6">
        {/* INSTITUTIONAL BANNER HEADER (Aligned with AdminReports) */}
        <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE8E0] pb-4">
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                DIVINE WORD COLLEGE OF CALAPAN · OFFICE OF ADMINISTRATIVE SERVICES
              </p>
              <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 mt-1">
                Facility Requests Review
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Verify room availability, review reschedule history, and resolve scheduling overlaps for{' '}
                <span className="font-semibold text-gray-900">
                  {activeTermLabel}
                </span>
                .
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => fetchFacilityRequests(true)}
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
                onClick={() => navigate('/admin-office/facility-schedule')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors shadow-2xs cursor-pointer"
              >
                <CalendarDays className="w-3.5 h-3.5" />
                <span>Approved Schedule</span>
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
              {!loading && conflictRequestsList.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-red-50 text-red-700 border border-red-200">
                  <AlertTriangle className="w-3 h-3" />
                  {conflictRequestsList.length} scheduling{' '}
                  {conflictRequestsList.length === 1 ? 'conflict' : 'conflicts'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]">
                  <CheckCircle2 className="w-3 h-3" />
                  No venue overlaps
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

        {/* FEEDBACK BANNER */}
        {feedbackBanner && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-medium flex items-center justify-between ${
              feedbackBanner.type === 'success'
                ? 'bg-[#E1EFE6] border-[#C5D9CE] text-[#1D4B2C]'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <span>{feedbackBanner.text}</span>
            <button
              type="button"
              onClick={() => setFeedbackBanner(null)}
              className="p-1 hover:opacity-75 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 4-CARD KPI SUMMARY STRIP (Aligned with AdminReports) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1: Awaiting review */}
          <button
            type="button"
            onClick={() =>
              setQueueFilter((prev) =>
                prev === 'AWAITING' ? 'ALL' : 'AWAITING'
              )
            }
            className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
              queueFilter === 'AWAITING'
                ? 'border-[#1D4B2C] bg-[#F7FAF8]'
                : 'border-gray-200/90 bg-white hover:border-[#1D4B2C]/50'
            }`}
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Awaiting review
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : awaitingReviewList.length}
              </p>
              <p className="text-[11px] text-amber-700 font-medium mt-1">
                Requests awaiting a decision
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-4 h-4" />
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
            className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
              queueFilter === 'CONFLICTS'
                ? 'border-red-400 bg-red-50/40'
                : 'border-gray-200/90 bg-white hover:border-red-300'
            }`}
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Scheduling conflicts
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-red-700 mt-1.5 tabular-nums">
                {loading ? '—' : conflictRequestsList.length}
              </p>
              <p className="text-[11px] text-red-600 font-medium mt-1">
                Resolve overlapping bookings
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-red-50 text-red-700 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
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
            className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
              queueFilter === 'RESCHEDULED'
                ? 'border-amber-400 bg-amber-50/40'
                : 'border-gray-200/90 bg-white hover:border-amber-300'
            }`}
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Rescheduled requests
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : rescheduledRequestsList.length}
              </p>
              <p className="text-[11px] text-amber-700 font-medium mt-1">
                Earlier date or venue changes
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <History className="w-4 h-4" />
            </div>
          </button>

          {/* Card 4: Total term requests */}
          <button
            type="button"
            onClick={() => setQueueFilter('ALL')}
            className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
              queueFilter === 'ALL'
                ? 'border-[#1D4B2C] bg-[#F7FAF8]'
                : 'border-gray-200/90 bg-white hover:border-[#1D4B2C]/50'
            }`}
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Total term requests
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : semesterRequests.length}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1">
                Physical campus venue bookings
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
          </button>
        </div>

        {/* REQUESTS QUEUE TABLE CARD (Aligned with AdminReports) */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-gray-900">
                  Facility Clearances Queue
                </h2>
                {!loading && awaitingReviewList.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">
                    {awaitingReviewList.length} pending
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Resolve flagged overlaps and verify clearance requirements before approving a facility booking.
              </p>
            </div>

            <div className="flex items-center gap-2 self-start md:self-auto shrink-0">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-500">
                <Filter className="w-3.5 h-3.5 text-gray-400" />
                Queue
              </span>
              <select
                value={queueFilter}
                onChange={(e) => setQueueFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
              >
                <option value="AWAITING">Awaiting review (Pending)</option>
                <option value="ALL">All semester requests</option>
                <option value="CONFLICTS">Scheduling conflicts</option>
                <option value="RESCHEDULED">Rescheduled requests</option>
                <option value="APPROVED">Approved</option>
                <option value="REJECTED">Rejected</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                  <th className="py-3.5 px-4">Requested Venue</th>
                  <th className="py-3.5 px-3.5">Department &amp; Event ID</th>
                  <th className="py-3.5 px-3.5">Event Date</th>
                  <th className="py-3.5 px-3.5">Time Slot</th>
                  <th className="py-3.5 px-3.5">Capacity</th>
                  <th className="py-3.5 px-3.5">Conflict Check</th>
                  <th className="py-3.5 px-3.5">Reschedule History</th>
                  <th className="py-3.5 px-3.5">Clearance Status</th>
                  <th className="py-3.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-gray-400">
                      Loading facility clearance requests...
                    </td>
                  </tr>
                ) : visibleRequests.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-gray-400">
                      {queueFilter === 'AWAITING'
                        ? 'No pending facility requests requiring Admin Office attention.'
                        : 'No facility requests match the selected filter.'}
                    </td>
                  </tr>
                ) : (
                  visibleRequests.map((fc, idx) => {
                    const dateParts = formatDateDayMonth(fc.event_date);
                    const isLocked = LOCKED_CLEARANCE_STATUSES.has(
                      fc.clearance_status
                    );

                    return (
                      <tr
                        key={fc.clearance_id}
                        className={`transition-colors hover:bg-[#F2F7F4]/80 ${
                          idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                        } ${
                          fc.hasConflict && !isLocked
                            ? 'border-l-[3px] border-l-red-600'
                            : ''
                        }`}
                      >
                        {/* 1. Requested Room / Venue */}
                        <td className="py-3.5 px-4">
                          <p className="font-bold text-gray-900">
                            {fc.venueName}
                          </p>
                          <p className="text-[11px] text-gray-500 mt-0.5">
                            {fc.eventTitle}
                          </p>
                        </td>

                        {/* 2. Organizing Department & Event ID */}
                        <td className="py-3.5 px-3.5">
                          <p className="text-gray-800 font-medium">
                            {fc.departmentName}
                          </p>
                          <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-[#E1EFE6]/70 text-[#1D4B2C] font-mono text-[10px] font-semibold">
                            {fc.event_id}
                          </span>
                        </td>

                        {/* 3. Event Date */}
                        <td className="py-3.5 px-3.5 whitespace-nowrap tabular-nums">
                          <p className="font-bold text-gray-900">
                            {dateParts.dayMonth}
                          </p>
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            {dateParts.year}
                          </p>
                        </td>

                        {/* 4. Start & End Time */}
                        <td className="py-3.5 px-3.5 whitespace-nowrap font-mono tabular-nums">
                          <p className="font-bold text-gray-900">
                            {formatTime12h(fc.start_time)}
                          </p>
                          <p className="text-[11px] text-gray-500 mt-0.5">
                            – {formatTime12h(fc.end_time)}
                          </p>
                        </td>

                        {/* 5. Venue Capacity */}
                        <td className="py-3.5 px-3.5 whitespace-nowrap tabular-nums">
                          <p className="font-bold text-gray-900">
                            {fc.maxCapacity ?? '—'}
                          </p>
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            pax
                          </p>
                        </td>

                        {/* 6. Conflict Check */}
                        <td className="py-3.5 px-3.5">
                          {fc.hasConflict ? (
                            <div className="space-y-1">
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-[10.5px] font-semibold leading-tight">
                                Conflict Warning
                              </span>
                              <p className="text-[10px] text-red-600 leading-tight">
                                {fc.conflictTitle}
                                <br />
                                {fc.conflictTimeRange}
                              </p>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] text-[10.5px] font-semibold">
                                No Conflict
                              </span>
                              <p className="text-[10px] text-gray-400">
                                Available slot
                              </p>
                            </div>
                          )}
                        </td>

                        {/* 7. Reschedule History */}
                        <td className="py-3.5 px-3.5 whitespace-nowrap">
                          {fc.rescheduleCount > 0 ? (
                            <div className="space-y-1">
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10.5px] font-semibold">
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
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-gray-100 text-gray-600 border border-gray-200 text-[10.5px] font-semibold">
                                No changes
                              </span>
                              <p className="text-[10px] text-gray-400">
                                Original request
                              </p>
                            </div>
                          )}
                        </td>

                        {/* 8. Clearance Status */}
                        <td className="py-3.5 px-3.5 whitespace-nowrap">
                          <div className="space-y-1">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold ${getClearanceBadgeStyle(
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
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={isLocked}
                            onClick={() => openReviewModal(fc)}
                            title={
                              isLocked
                                ? `Status is locked once ${fc.clearance_status}`
                                : 'Review and update facility clearance status'
                            }
                            className="inline-flex flex-col items-center justify-center px-3.5 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-[#1D4B2C] hover:border-[#1D4B2C] hover:text-white text-[11px] font-semibold text-gray-700 leading-tight transition-colors cursor-pointer disabled:bg-gray-100 disabled:text-gray-400 disabled:border-gray-200 disabled:opacity-60 disabled:cursor-not-allowed disabled:pointer-events-none"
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
          <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <span className="text-gray-500 tabular-nums">
              Showing {visibleRequests.length} of {semesterRequests.length}{' '}
              facility requests
            </span>
            {conflictRequestsList.length > 0 && (
              <span className="font-semibold text-red-700 tabular-nums">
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

      {/* EDIT STATUS / REVIEW CLEARANCE MODAL WITH CONFIRMATION STEP */}
      {reviewingItem && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-gray-200 shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE8E0] bg-[#F7FAF8] flex items-center justify-between">
              <div>
                <p className="text-[11px] font-mono font-bold text-[#1D4B2C]">
                  {reviewingItem.event_id} · Clearance #
                  {reviewingItem.clearance_id}
                </p>
                <h3 className="text-base font-bold text-gray-900 mt-0.5">
                  Review Facility Clearance
                </h3>
              </div>
              <button
                type="button"
                onClick={closeReviewModal}
                disabled={savingReview}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-45 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleRequestConfirmation} className="p-6 space-y-4">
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
                  <span className="px-2.5 py-0.5 rounded-full bg-[#F2F7F4] border border-[#DCE6DF] text-[10.5px] font-semibold text-[#1D4B2C] tabular-nums">
                    Cap: {reviewingItem.maxCapacity ?? '—'}
                  </span>
                </div>

                <div className="pt-2 border-t border-gray-100 grid grid-cols-2 gap-2 text-[11px] text-gray-500">
                  <div className="flex items-center gap-1.5 tabular-nums">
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

              {modalError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {modalError}
                </div>
              )}

              {/* Clearance Decision Selector */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Clearance Decision
                </label>
                <select
                  value={targetClearanceStatus}
                  disabled={confirmingReview || savingReview}
                  onChange={(e) => {
                    setTargetClearanceStatus(e.target.value);
                    setModalError('');
                    setConfirmingReview(false);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C] disabled:bg-gray-50 disabled:text-gray-500 cursor-pointer"
                >
                  <option value="Approved">
                    Approved (Confirm Venue Booking &amp; Clearance)
                  </option>
                  <option value="Rejected">
                    Rejected (Decline Facility Request)
                  </option>
                </select>
              </div>

              {/* Admin Remarks */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Admin Office Remarks{' '}
                  {targetClearanceStatus === 'Rejected' ? (
                    <span className="text-red-600">* (Required for rejection)</span>
                  ) : (
                    <span className="text-gray-400 font-normal">(Optional)</span>
                  )}
                </label>
                <textarea
                  rows={3}
                  value={adminRemarks}
                  disabled={confirmingReview || savingReview}
                  onChange={(e) => {
                    setAdminRemarks(e.target.value);
                    setModalError('');
                  }}
                  placeholder={
                    targetClearanceStatus === 'Rejected'
                      ? 'Provide the reason for rejecting this facility clearance request...'
                      : 'Enter clearance conditions or approval remarks...'
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] disabled:bg-gray-50 disabled:text-gray-500"
                />
              </div>

              {/* Confirmation Prompt Before Committing Decision */}
              {confirmingReview && (
                <div
                  className={`p-4 rounded-xl border space-y-2 text-xs ${
                    targetClearanceStatus === 'Rejected'
                      ? 'bg-red-50/90 border-red-200 text-red-900'
                      : 'bg-amber-50/90 border-amber-200 text-amber-950'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        targetClearanceStatus === 'Rejected'
                          ? 'text-red-600'
                          : 'text-amber-600'
                      }`}
                    />
                    <div className="space-y-1">
                      <p className="font-bold">
                        Confirm updating clearance status to &ldquo;
                        {targetClearanceStatus}&rdquo;?
                      </p>
                      <p className="leading-relaxed opacity-90">
                        You are about to mark{' '}
                        <span className="font-semibold">
                          {reviewingItem.venueName}
                        </span>{' '}
                        for{' '}
                        <span className="font-semibold">
                          {reviewingItem.eventTitle}
                        </span>{' '}
                        as{' '}
                        <span className="font-bold">
                          {targetClearanceStatus}
                        </span>
                        . Once saved, this decision is final and the clearance
                        status button will be locked.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-gray-100 flex items-center justify-end gap-2.5">
                {confirmingReview ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmingReview(false)}
                      disabled={savingReview}
                      className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
                    >
                      Go Back
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmSaveClearanceReview}
                      disabled={savingReview}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-white text-xs font-semibold disabled:opacity-50 cursor-pointer ${
                        targetClearanceStatus === 'Rejected'
                          ? 'bg-red-600 hover:bg-red-700'
                          : 'bg-[#1D4B2C] hover:bg-[#153921]'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {savingReview
                          ? 'Saving...'
                          : `Yes, Confirm ${targetClearanceStatus}`}
                      </span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={closeReviewModal}
                      className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Review &amp; Confirm</span>
                    </button>
                  </>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}