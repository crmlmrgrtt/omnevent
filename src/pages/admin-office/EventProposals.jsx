import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  Search,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  X,
  CheckCircle2,
  Building2,
  Users,
  Clock,
  MapPin,
  AlertTriangle,
  UserCheck,
  RefreshCw,
  ClipboardCheck,
  Sparkles,
  CalendarDays,
  AlertCircle,
  FileText,
  ExternalLink,
  Eye,
  ShieldCheck,
  Ticket,
  Coins,
  Hourglass,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { ADMIN_NAV_ITEMS } from './Overview';

const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester', 'Summer'];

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
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatDateTimeDisplay(dateTimeStr) {
  if (!dateTimeStr) return 'Not set';
  const dt = new Date(dateTimeStr);
  if (Number.isNaN(dt.getTime())) return formatDateDisplay(dateTimeStr);
  return dt.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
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

function formatCurrencyPHP(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return 'Free';
  return `₱${num.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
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

function deriveEventWorkflowStatus(ev, primaryFc) {
  const evStatus = String(ev?.event_status || '').trim();
  const evLower = evStatus.toLowerCase();

  if (evLower === 'completed') return 'Completed';
  if (evLower === 'cancelled' || evLower === 'canceled') return 'Cancelled';
  if (evLower === 'published') return 'Published';

  const clearanceStatus = String(primaryFc?.clearance_status || '').trim();
  const fcLower = clearanceStatus.toLowerCase();

  if (fcLower === 'approved') return 'Approved';
  if (fcLower === 'rejected' || fcLower === 'declined') return 'Rejected';
  return 'Pending';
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

function extractAcademicYearRows(sourceObj = {}) {
  if (Array.isArray(sourceObj?.academicYears)) return sourceObj.academicYears;
  if (Array.isArray(sourceObj?.academic_years)) return sourceObj.academic_years;
  return [];
}

function getAcademicYearRowId(row) {
  if (!row || typeof row !== 'object') return -Infinity;
  const rawId = row.academic_year_id ?? row.id ?? row.academicYearId;
  const num = Number(rawId);
  return Number.isFinite(num) ? num : -Infinity;
}

function getLastAcademicYearRow(rawAcademicYears = []) {
  if (!Array.isArray(rawAcademicYears) || rawAcademicYears.length === 0) {
    return null;
  }

  const objectRows = rawAcademicYears.filter(
    (row) => row && typeof row === 'object'
  );

  if (objectRows.length === 0) {
    return rawAcademicYears[rawAcademicYears.length - 1];
  }

  const hasNumericIds = objectRows.some(
    (row) => getAcademicYearRowId(row) !== -Infinity
  );

  if (hasNumericIds) {
    return objectRows.reduce((best, current) =>
      getAcademicYearRowId(current) >= getAcademicYearRowId(best)
        ? current
        : best
    );
  }

  return objectRows[objectRows.length - 1];
}

function extractSchoolYearOptionsFromRows(rawAcademicYears = []) {
  if (!Array.isArray(rawAcademicYears) || rawAcademicYears.length === 0) {
    return [];
  }

  const years = rawAcademicYears
    .map((row) =>
      typeof row === 'string'
        ? row
        : row?.school_year || row?.schoolYear || ''
    )
    .map(normalizeSchoolYear)
    .filter(Boolean);

  return Array.from(new Set(years));
}

function pickLastAcademicYearTermFromRows(rawAcademicYears = []) {
  const lastRow = getLastAcademicYearRow(rawAcademicYears);
  if (!lastRow) {
    return { schoolYear: '', semester: '' };
  }

  if (typeof lastRow === 'string') {
    return {
      schoolYear: normalizeSchoolYear(lastRow),
      semester: '',
    };
  }

  return {
    schoolYear: normalizeSchoolYear(
      lastRow?.school_year || lastRow?.schoolYear || ''
    ),
    semester: String(
      lastRow?.active_semester ?? lastRow?.semester ?? lastRow?.activeSemester ?? ''
    ).trim(),
  };
}

const STAGE_PRIORITY = {
  Pending: 1,
  Approved: 2,
  Published: 3,
  Completed: 4,
  Rejected: 5,
  Cancelled: 6,
};

const LOCKED_REVIEW_STATUSES = new Set([
  'Approved',
  'Rejected',
  'Published',
  'Completed',
  'Cancelled',
]);

export default function EventProposals() {
  const { profile } = useAuth();
  const navigate = useNavigate();

  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [schoolYearOptions, setSchoolYearOptions] = useState([]);
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);
  const [termsLoaded, setTermsLoaded] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [events, setEvents] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [pendingFacilitiesCount, setPendingFacilitiesCount] = useState(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDeptId, setSelectedDeptId] = useState('ALL');
  const [selectedStatus, setSelectedStatus] = useState('Pending');

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(8);

  const [selectedEvent, setSelectedEvent] = useState(null);
  const [activeModalTab, setActiveModalTab] = useState('details');
  const [nextStatusValue, setNextStatusValue] = useState('Approved');
  const [adminNotes, setAdminNotes] = useState('');
  const [confirmingDecision, setConfirmingDecision] = useState(false);
  const [modalError, setModalError] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState(null);

  useEffect(() => {
    let active = true;

    async function loadAcademicYearsOnly() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId: profile?.department_id ?? 0,
          includeAllAcademicYears: true,
          sourceTable: 'academic_years',
        });
        const termData = extractProxyData(res);
        const rawAyList = extractAcademicYearRows(termData);
        const years = extractSchoolYearOptionsFromRows(rawAyList);
        const lastTerm = pickLastAcademicYearTermFromRows(rawAyList);

        const sems =
          Array.isArray(termData?.semesters) && termData.semesters.length > 0
            ? termData.semesters
            : DEFAULT_SEMESTERS;

        if (!active) return;
        setSchoolYearOptions(years);
        setSemesterOptions(sems);
        setSchoolYear(lastTerm.schoolYear);
        setSemester(lastTerm.semester);
      } catch (err) {
        console.warn('Failed to load academic_years:', err);
        if (active) {
          setSchoolYearOptions([]);
          setSchoolYear('');
          setSemester('');
        }
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicYearsOnly();
    return () => {
      active = false;
    };
  }, [profile?.department_id]);

  const fetchProposalsData = useCallback(
    async (isManualRefresh = false, shouldApplyLastRowTerm = false) => {
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);

      try {
        const res = await callProxy('getAdminEventProposals', {
          schoolYear: normalizeSchoolYear(schoolYear),
          semester,
          departmentId: profile?.department_id ?? 0,
        });

        if (res?.error) {
          throw new Error(
            typeof res.error === 'string'
              ? res.error
              : res.error.message || 'Failed to load events & facility requests.'
          );
        }

        const payload = extractProxyData(res);

        const eventsData = Array.isArray(payload?.events)
          ? payload.events
          : Array.isArray(payload?.eventsData)
            ? payload.eventsData
            : [];
        const deptsData = Array.isArray(payload?.departments)
          ? payload.departments
          : [];
        const clearancesData = Array.isArray(payload?.clearances)
          ? payload.clearances
          : Array.isArray(payload?.clearancesData)
            ? payload.clearancesData
            : [];
        const auditLogsData = Array.isArray(payload?.auditLogs)
          ? payload.auditLogs
          : Array.isArray(payload?.auditLogsData)
            ? payload.auditLogsData
            : [];

        const rawAyRows = extractAcademicYearRows(payload);
        if (rawAyRows.length > 0) {
          const normalizedYears = extractSchoolYearOptionsFromRows(rawAyRows);
          setSchoolYearOptions(normalizedYears);

          if (shouldApplyLastRowTerm) {
            const lastTerm = pickLastAcademicYearTermFromRows(rawAyRows);
            setSchoolYear(lastTerm.schoolYear);
            setSemester(lastTerm.semester);
          }
        }

        if (
          Array.isArray(payload?.availableSemesters) &&
          payload.availableSemesters.length > 0
        ) {
          setSemesterOptions(payload.availableSemesters);
        }

        const rejectionReasonByEventId = new Map();

        auditLogsData.forEach((log) => {
          const parts = String(log.action_performed || '').split('|');
          const code = parts[0];
          const eventId = parts[1] ? String(parts[1]) : '';
          if (!eventId) return;

          if (
            (code === 'EVENT_REJECTED' ||
              code === 'EVENT_PROPOSAL_REJECTED' ||
              code === 'FACILITY_CLEARANCE_REJECTED' ||
              code === 'ADMIN_OFFICE_FACILITY_REJECTED') &&
            !rejectionReasonByEventId.has(eventId)
          ) {
            const reason = parts.slice(2).join('|').trim();
            if (reason) rejectionReasonByEventId.set(eventId, reason);
          }
        });

        const normalizedEvents = eventsData.map((ev) => {
          const deptObj = Array.isArray(ev.departments)
            ? ev.departments[0]
            : ev.departments;
          const creatorObj = Array.isArray(ev.creator)
            ? ev.creator[0]
            : ev.creator;
          const approverObj = Array.isArray(ev.approver)
            ? ev.approver[0]
            : ev.approver;

          const allClearances = Array.isArray(ev.facility_clearances)
            ? ev.facility_clearances
            : ev.facility_clearances
              ? [ev.facility_clearances]
              : [];

          const sortedClearances = [...allClearances].sort((a, b) => {
            const tA = a?.created_at ? new Date(a.created_at).getTime() : 0;
            const tB = b?.created_at ? new Date(b.created_at).getTime() : 0;
            return (
              tB - tA || Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0)
            );
          });

          const activeClearances = sortedClearances.filter(
            (c) =>
              String(c?.clearance_status || '').trim().toLowerCase() !==
              'superseded'
          );

          const primaryFc =
            activeClearances.find(
              (c) =>
                String(c?.clearance_status || '').trim().toLowerCase() ===
                'approved'
            ) ||
            activeClearances[0] ||
            sortedClearances[0] ||
            null;

          const venueObj = Array.isArray(primaryFc?.venues)
            ? primaryFc.venues[0]
            : primaryFc?.venues;

          const reviewerObj = Array.isArray(primaryFc?.reviewer)
            ? primaryFc.reviewer[0]
            : primaryFc?.reviewer || approverObj;

          const displayStatus = deriveEventWorkflowStatus(ev, primaryFc);
          const effectiveEventDate = primaryFc?.event_date || null;
          const anchorDate = effectiveEventDate || ev.created_at;

          const isOnlineEvent =
            String(ev.modality || '').trim().toLowerCase() === 'online';

          const resolvedVenueName = isOnlineEvent
            ? 'Online / Virtual'
            : venueObj?.venue_name || 'Campus Facility';

          const resolvedRemarks =
            String(primaryFc?.remarks || '').trim() ||
            rejectionReasonByEventId.get(String(ev.event_id)) ||
            '';

          return {
            ...ev,
            school_year: normalizeSchoolYear(ev.school_year),
            semester: String(ev.semester || '').trim(),
            isOnlineEvent,
            departmentName: deptObj?.department_name || 'Campus Organization',
            departmentCode: deptObj?.department_code || '',
            submittedByName: creatorObj?.fullname || 'Department Officer',
            submittedByEmail: creatorObj?.email || '',
            submittedByIdNumber: creatorObj?.dwcc_id_number || '',
            reviewedByName: reviewerObj?.fullname || '',
            reviewedAt: primaryFc?.reviewed_at || null,
            clearanceId: primaryFc?.clearance_id ?? null,
            clearanceStatus: primaryFc?.clearance_status || 'Pending',
            venueName: resolvedVenueName,
            venueCapacity: venueObj?.max_capacity ?? null,
            eventDate: effectiveEventDate,
            startTime: primaryFc?.start_time || null,
            endTime: primaryFc?.end_time || null,
            letterOfIntentUrl: ev.letter_of_intent_url || '',
            decisionRemarks: resolvedRemarks,
            anchorDate,
            displayStatus,
          };
        });

        const pendingFacCount = clearancesData.filter((fc) => {
          if (fc.clearance_status !== 'Pending') return false;
          const evObj = Array.isArray(fc.events) ? fc.events[0] : fc.events;
          return matchesAcademicTerm(
            {
              recordSY: evObj?.school_year || fc?.school_year || '',
              recordSem: evObj?.semester || fc?.semester || '',
              dateStr: fc.event_date,
            },
            schoolYear,
            semester
          );
        }).length;

        setEvents(normalizedEvents);
        setDepartments(deptsData);
        setPendingFacilitiesCount(pendingFacCount);
        setLastUpdatedAt(new Date());
      } catch (err) {
        setFeedbackBanner({
          type: 'error',
          text: `Failed to load events & facility requests: ${err?.message || 'Unknown error'}`,
        });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [schoolYear, semester, profile?.department_id]
  );

  useEffect(() => {
    if (!termsLoaded) return;
    fetchProposalsData(false, true);
  }, [termsLoaded, fetchProposalsData]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedDeptId, selectedStatus, schoolYear, semester, pageSize]);

  const semesterEvents = useMemo(
    () =>
      events.filter((ev) =>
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
    [events, schoolYear, semester]
  );

  const pendingProposalsCount = useMemo(
    () =>
      semesterEvents.filter((ev) => ev.displayStatus === 'Pending').length,
    [semesterEvents]
  );

  const approvedActiveCount = useMemo(
    () =>
      semesterEvents.filter((ev) =>
        ['Approved', 'Published'].includes(ev.displayStatus)
      ).length,
    [semesterEvents]
  );

  const completedEventsCount = useMemo(
    () =>
      semesterEvents.filter((ev) => ev.displayStatus === 'Completed').length,
    [semesterEvents]
  );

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
        if (selectedStatus !== 'ALL') {
          if (selectedStatus === 'APPROVED_ACTIVE') {
            if (!['Approved', 'Published'].includes(ev.displayStatus)) {
              return false;
            }
          } else if (ev.displayStatus !== selectedStatus) {
            return false;
          }
        }
        if (!q) return true;
        return (
          String(ev.event_id).toLowerCase().includes(q) ||
          ev.title.toLowerCase().includes(q) ||
          ev.venueName.toLowerCase().includes(q) ||
          ev.departmentName.toLowerCase().includes(q) ||
          ev.submittedByName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const rankA = STAGE_PRIORITY[a.displayStatus] || 99;
        const rankB = STAGE_PRIORITY[b.displayStatus] || 99;
        if (rankA !== rankB) return rankA - rankB;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
  }, [semesterEvents, searchQuery, selectedDeptId, selectedStatus]);

  const totalFiltered = filteredAndSortedEvents.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const paginatedEvents = filteredAndSortedEvents.slice(
    startIndex,
    startIndex + pageSize
  );

  const totalPendingApprovals = pendingProposalsCount + pendingFacilitiesCount;

  const navItemsWithCounts = useMemo(
    () =>
      ADMIN_NAV_ITEMS.map((item) => {
        if (item.to === '/admin-office/events') {
          return { ...item, badge: pendingProposalsCount || null };
        }
        if (item.to === '/admin-office/facility-requests') {
          return { ...item, badge: pendingFacilitiesCount || null };
        }
        return item;
      }),
    [pendingProposalsCount, pendingFacilitiesCount]
  );

  const activeTermLabel = useMemo(() => {
    const syLabel = schoolYear
      ? formatDisplaySY(schoolYear)
      : 'All Academic Years';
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

  const isSelectedEventReviewable =
    selectedEvent && !LOCKED_REVIEW_STATUSES.has(selectedEvent.displayStatus);

  const openViewDetailsModal = (ev, initialTab = 'details') => {
    setModalError('');
    setConfirmingDecision(false);
    setSelectedEvent(ev);
    setActiveModalTab(
      initialTab === 'review' && !LOCKED_REVIEW_STATUSES.has(ev.displayStatus)
        ? 'review'
        : 'details'
    );
    setNextStatusValue('Approved');
    setAdminNotes('');
  };

  const closeModal = () => {
    if (savingStatus) return;
    setSelectedEvent(null);
    setActiveModalTab('details');
    setConfirmingDecision(false);
    setModalError('');
    setAdminNotes('');
  };

  const handleRequestConfirmation = (e) => {
    e.preventDefault();
    if (!selectedEvent || !profile?.user_id) return;
    if (LOCKED_REVIEW_STATUSES.has(selectedEvent.displayStatus)) return;

    if (!['Approved', 'Rejected'].includes(nextStatusValue)) {
      setModalError('Please choose whether to Approve or Reject this request.');
      return;
    }

    const trimmedNotes = adminNotes.trim();
    if (nextStatusValue === 'Rejected' && !trimmedNotes) {
      setModalError('A reason is required when rejecting a facility request.');
      return;
    }

    setModalError('');
    setConfirmingDecision(true);
  };

  const handleConfirmSaveStatusUpdate = async () => {
    if (!selectedEvent || !profile?.user_id) return;
    if (LOCKED_REVIEW_STATUSES.has(selectedEvent.displayStatus)) return;

    const trimmedNotes = adminNotes.trim();
    if (nextStatusValue === 'Rejected' && !trimmedNotes) {
      setModalError('A reason is required when rejecting a facility request.');
      setConfirmingDecision(false);
      return;
    }

    setSavingStatus(true);
    setModalError('');
    setFeedbackBanner(null);

    try {
      await callProxy('reviewAdminFacilityClearance', {
        clearance_id: selectedEvent.clearanceId,
        clearanceId: selectedEvent.clearanceId,
        event_id: selectedEvent.event_id,
        eventId: selectedEvent.event_id,
        clearance_status: nextStatusValue,
        status: nextStatusValue,
        remarks: trimmedNotes || null,
      });

      setFeedbackBanner({
        type: 'success',
        text: `Marked "${selectedEvent.title}" (${selectedEvent.event_id}) facility clearance as ${nextStatusValue}.`,
      });
      setSelectedEvent(null);
      setActiveModalTab('details');
      setConfirmingDecision(false);
      await fetchProposalsData(true, false);
    } catch (err) {
      setConfirmingDecision(false);
      setModalError(
        `Failed to update facility clearance: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setSavingStatus(false);
    }
  };

  const getStatusBadgeStyle = (status) => {
    switch (status) {
      case 'Pending':
        return 'bg-amber-50 text-amber-800 border border-amber-200';
      case 'Approved':
        return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]';
      case 'Published':
        return 'bg-sky-50 text-sky-800 border border-sky-200';
      case 'Completed':
        return 'bg-slate-100 text-slate-700 border border-slate-200';
      case 'Rejected':
        return 'bg-red-50 text-red-700 border border-red-200';
      case 'Cancelled':
        return 'bg-rose-50 text-rose-800 border border-rose-200';
      default:
        return 'bg-gray-100 text-gray-600 border border-gray-200';
    }
  };

  const headerSelectors = (
    <div className="inline-flex items-center rounded-[18px] border border-[#DCE8E0] bg-[#F5F9F6] px-4 py-2 shadow-2xs">
      <div className="pr-4">
        <label
          htmlFor="admin-proposals-academic-year"
          className="block text-[10px] font-semibold tracking-wider uppercase text-slate-400 leading-none"
        >
          ACADEMIC YEAR
        </label>
        <div className="relative mt-1 flex items-center">
          <select
            id="admin-proposals-academic-year"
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
          htmlFor="admin-proposals-semester"
          className="block text-[10px] font-semibold tracking-wider uppercase text-slate-400 leading-none"
        >
          SEMESTER
        </label>
        <div className="relative mt-1 flex items-center">
          <select
            id="admin-proposals-semester"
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
      headerTitle="Events & Facility Clearances"
      headerSubtitle="Verify letters of intent and approve venue/schedule requests across campus"
      headerCenter={headerSelectors}
      footerTagline="DWCC · Campus-wide administration"
      queueSummary={{
        total: totalPendingApprovals,
        eventsCount: pendingProposalsCount,
        facilitiesCount: pendingFacilitiesCount,
      }}
    >
      <div className="space-y-6">
        <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE8E0] pb-4">
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                DIVINE WORD COLLEGE OF CALAPAN · OFFICE OF ADMINISTRATIVE SERVICES
              </p>
              <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 mt-1">
                Events &amp; Facility Clearances
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Click any row to inspect full event details regardless of status, or review letters of intent and facility clearance requests for{' '}
                <span className="font-semibold text-gray-900">
                  {activeTermLabel}
                </span>
                .
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => fetchProposalsData(true, false)}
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
                <Building2 className="w-3.5 h-3.5" />
                <span>Facility Schedule</span>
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
              {!loading && pendingProposalsCount > 0 ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                  <AlertCircle className="w-3 h-3" />
                  {pendingProposalsCount} awaiting{' '}
                  {pendingProposalsCount === 1 ? 'approval' : 'approvals'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]">
                  <CheckCircle2 className="w-3 h-3" />
                  All facility requests reviewed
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

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() =>
              setSelectedStatus((prev) =>
                prev === 'Pending' ? 'ALL' : 'Pending'
              )
            }
            className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
              selectedStatus === 'Pending'
                ? 'border-[#1D4B2C] bg-[#F7FAF8]'
                : 'border-gray-200/90 bg-white hover:border-[#1D4B2C]/50'
            }`}
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Pending facility requests
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : pendingProposalsCount}
              </p>
              <p className="text-[11px] text-amber-700 font-medium mt-1">
                Awaiting Admin Office review
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setSelectedStatus((prev) =>
                prev === 'APPROVED_ACTIVE' ? 'ALL' : 'APPROVED_ACTIVE'
              )
            }
            className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
              selectedStatus === 'APPROVED_ACTIVE'
                ? 'border-[#1D4B2C] bg-[#F7FAF8]'
                : 'border-gray-200/90 bg-white hover:border-[#1D4B2C]/50'
            }`}
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Approved
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : approvedActiveCount}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1">
                Cleared for officer publishing
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setSelectedStatus((prev) =>
                prev === 'Completed' ? 'ALL' : 'Completed'
              )
            }
            className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
              selectedStatus === 'Completed'
                ? 'border-[#1D4B2C] bg-[#F7FAF8]'
                : 'border-gray-200/90 bg-white hover:border-[#1D4B2C]/50'
            }`}
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Completed events
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : completedEventsCount}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Concluded semester activities
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setSelectedStatus('ALL')}
            className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
              selectedStatus === 'ALL'
                ? 'border-[#1D4B2C] bg-[#F7FAF8]'
                : 'border-gray-200/90 bg-white hover:border-[#1D4B2C]/50'
            }`}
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
              <CalendarDays className="w-4 h-4" />
            </div>
          </button>
        </div>

        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-gray-900">
                  Events &amp; Facility Clearance Register
                </h2>
                {!loading && pendingProposalsCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">
                    {pendingProposalsCount} pending
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Click any row to view full event details in read-only mode regardless of status. Pending requests can also be reviewed from the modal or action button.
              </p>
            </div>

            {(searchQuery ||
              selectedDeptId !== 'ALL' ||
              selectedStatus !== 'Pending') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedDeptId('ALL');
                  setSelectedStatus('Pending');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-gray-50 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] text-xs font-semibold text-gray-600 transition-colors self-start md:self-auto shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Reset Filters</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-6 relative">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by Event ID, title, venue, department, or officer..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-800 placeholder:text-gray-400 focus:border-[#1D4B2C] focus:outline-none"
              />
            </div>

            <div className="md:col-span-3">
              <select
                value={selectedDeptId}
                onChange={(e) => setSelectedDeptId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-700 bg-white focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
              >
                <option value="ALL">All Departments</option>
                {departments.map((d) => (
                  <option key={d.department_id} value={d.department_id}>
                    {d.department_name}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-700 bg-white focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
              >
                <option value="Pending">Pending (Needs Attention)</option>
                <option value="ALL">All Semester Events</option>
                <option value="APPROVED_ACTIVE">Approved &amp; Published</option>
                <option value="Approved">Approved Only</option>
                <option value="Published">Published Only</option>
                <option value="Completed">Completed</option>
                <option value="Rejected">Rejected</option>
                <option value="Cancelled">Cancelled</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                  <th className="py-3.5 px-4">Event ID</th>
                  <th className="py-3.5 px-3.5">Event Title, Schedule &amp; Venue</th>
                  <th className="py-3.5 px-3.5">Organizing Department</th>
                  <th className="py-3.5 px-3.5">Audience Scope</th>
                  <th className="py-3.5 px-3.5">Status</th>
                  <th className="py-3.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-gray-400">
                      Loading events &amp; facility clearances...
                    </td>
                  </tr>
                ) : paginatedEvents.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-gray-400">
                      {selectedStatus === 'Pending'
                        ? 'No pending facility requests requiring Admin Office attention.'
                        : 'No events match the selected filters.'}
                    </td>
                  </tr>
                ) : (
                  paginatedEvents.map((ev, idx) => {
                    const isReviewable = !LOCKED_REVIEW_STATUSES.has(
                      ev.displayStatus
                    );
                    return (
                      <tr
                        key={ev.event_id}
                        onClick={() => openViewDetailsModal(ev, 'details')}
                        className={`transition-colors hover:bg-[#F2F7F4] cursor-pointer ${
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
                            {ev.eventDate
                              ? `${formatDateDisplay(ev.eventDate)} · ${ev.venueName}`
                              : ev.venueName}
                            {ev.startTime && ev.endTime
                              ? ` (${formatTime12h(ev.startTime)} – ${formatTime12h(ev.endTime)})`
                              : ''}
                          </p>
                          {ev.decisionRemarks && (
                            <p className="text-[11px] text-gray-500 mt-0.5 italic">
                              Remarks: {ev.decisionRemarks}
                              {ev.reviewedByName ? ` (${ev.reviewedByName})` : ''}
                            </p>
                          )}
                        </td>

                        <td className="py-3.5 px-3.5 text-gray-800 font-medium">
                          {ev.departmentName}
                        </td>

                        <td className="py-3.5 px-3.5 whitespace-nowrap">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full border border-gray-200 bg-white text-gray-700 text-[10.5px] font-semibold">
                            {ev.audience_scope}
                          </span>
                        </td>

                        <td className="py-3.5 px-3.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold ${getStatusBadgeStyle(
                              ev.displayStatus
                            )}`}
                          >
                            {ev.displayStatus}
                          </span>
                        </td>

                        <td
                          className="py-3.5 px-4 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openViewDetailsModal(ev, 'details')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] text-xs font-semibold text-gray-700 transition-colors cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>View</span>
                            </button>

                            {isReviewable && (
                              <button
                                type="button"
                                onClick={() => openViewDetailsModal(ev, 'review')}
                                className="inline-flex items-center justify-center px-3 py-1.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors cursor-pointer"
                              >
                                Update
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-gray-500">
            <div className="tabular-nums">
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
                  className="px-2.5 py-1.5 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 focus:outline-none focus:border-[#1D4B2C] cursor-pointer"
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
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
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
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      {selectedEvent && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={closeModal}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-white border border-gray-200 shadow-xl overflow-hidden max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-[#DCE8E0] bg-[#F7FAF8] flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-mono font-bold text-[#1D4B2C]">
                    {selectedEvent.event_id}
                  </span>
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold ${getStatusBadgeStyle(
                      selectedEvent.displayStatus
                    )}`}
                  >
                    {selectedEvent.displayStatus}
                  </span>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-white border border-gray-200 text-gray-600">
                    {selectedEvent.modality || 'Campus Facility'}
                  </span>
                </div>
                <h3 className="text-base font-bold text-gray-900 mt-1">
                  {selectedEvent.title}
                </h3>
              </div>

              <button
                type="button"
                onClick={closeModal}
                disabled={savingStatus}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-45 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 pt-3 border-b border-gray-100 bg-white flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setActiveModalTab('details');
                  setConfirmingDecision(false);
                  setModalError('');
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                  activeModalTab === 'details'
                    ? 'border-[#1D4B2C] text-[#1D4B2C]'
                    : 'border-transparent text-gray-500 hover:text-gray-800'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Event Details (Read-Only)</span>
              </button>

              {isSelectedEventReviewable && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveModalTab('review');
                    setModalError('');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                    activeModalTab === 'review'
                      ? 'border-[#1D4B2C] text-[#1D4B2C]'
                      : 'border-transparent text-gray-500 hover:text-gray-800'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Clearance Review</span>
                </button>
              )}
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              {activeModalTab === 'details' ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                        Event Overview &amp; Description
                      </span>
                      <span className="text-[11px] font-medium text-gray-500">
                        Event Status:{' '}
                        <strong className="text-gray-800">
                          {selectedEvent.event_status || 'Unpublished'}
                        </strong>{' '}
                        · Clearance:{' '}
                        <strong className="text-gray-800">
                          {selectedEvent.clearanceStatus}
                        </strong>
                      </span>
                    </div>
                    <p className="text-gray-700 leading-relaxed whitespace-pre-line">
                      {selectedEvent.description ||
                        'No event description provided.'}
                    </p>
                  </div>

                  <div className="rounded-xl border border-gray-200/80 bg-white p-4 space-y-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                      Organization, Term &amp; Eligibility
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-[11.5px]">
                      <div className="flex items-start gap-2.5">
                        <Building2 className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                        <div>
                          <p className="text-[10px] text-gray-400 uppercase font-semibold">
                            Organizing Department
                          </p>
                          <p className="font-semibold text-gray-900">
                            {selectedEvent.departmentName}
                            {selectedEvent.departmentCode
                              ? ` (${selectedEvent.departmentCode})`
                              : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-start gap-2.5">
                        <UserCheck className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                        <div>
                          <p className="text-[10px] text-gray-400 uppercase font-semibold">
                            Submitted By Officer
                          </p>
                          <p className="font-semibold text-gray-900">
                            {selectedEvent.submittedByName}
                            {selectedEvent.submittedByIdNumber
                              ? ` · ${selectedEvent.submittedByIdNumber}`
                              : ''}
                          </p>
                          {selectedEvent.submittedByEmail && (
                            <p className="text-[11px] text-gray-500">
                              {selectedEvent.submittedByEmail}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-start gap-2.5">
                        <Calendar className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                        <div>
                          <p className="text-[10px] text-gray-400 uppercase font-semibold">
                            Academic Term
                          </p>
                          <p className="font-semibold text-gray-900">
                            {[
                              selectedEvent.school_year
                                ? formatDisplaySY(selectedEvent.school_year)
                                : '',
                              selectedEvent.semester || '',
                            ]
                              .filter(Boolean)
                              .join(' · ') || 'Not specified'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-start gap-2.5">
                        <Users className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                        <div>
                          <p className="text-[10px] text-gray-400 uppercase font-semibold">
                            Audience Scope
                          </p>
                          <p className="font-semibold text-gray-900">
                            {selectedEvent.audience_scope || 'Open to All DWCC'}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-gray-200/80 bg-white p-4 space-y-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                      Venue, Schedule &amp; Registration Settings
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-[11.5px]">
                      <div className="flex items-start gap-2.5">
                        <MapPin className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                        <div>
                          <p className="text-[10px] text-gray-400 uppercase font-semibold">
                            Venue &amp; Modality
                          </p>
                          <p className="font-semibold text-gray-900">
                            {selectedEvent.venueName}
                            {selectedEvent.venueCapacity
                              ? ` (Cap: ${selectedEvent.venueCapacity})`
                              : ''}
                          </p>
                          <p className="text-[11px] text-gray-500">
                            Modality: {selectedEvent.modality || 'Campus Facility'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-start gap-2.5 tabular-nums">
                        <Clock className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                        <div>
                          <p className="text-[10px] text-gray-400 uppercase font-semibold">
                            Event Date &amp; Time Window
                          </p>
                          <p className="font-semibold text-gray-900">
                            {selectedEvent.eventDate
                              ? formatDateDisplay(selectedEvent.eventDate)
                              : 'Date TBA'}
                          </p>
                          <p className="text-[11px] text-gray-500">
                            {selectedEvent.startTime && selectedEvent.endTime
                              ? `${formatTime12h(selectedEvent.startTime)} – ${formatTime12h(selectedEvent.endTime)}`
                              : 'Time window not specified'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-start gap-2.5 tabular-nums">
                        <Hourglass className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                        <div>
                          <p className="text-[10px] text-gray-400 uppercase font-semibold">
                            Registration Deadline
                          </p>
                          <p className="font-semibold text-gray-900">
                            {selectedEvent.registration_deadline
                              ? formatDateTimeDisplay(
                                  selectedEvent.registration_deadline
                                )
                              : 'Not set'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-start gap-2.5 tabular-nums">
                        <Ticket className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                        <div>
                          <p className="text-[10px] text-gray-400 uppercase font-semibold">
                            Registration Cap &amp; Fee
                          </p>
                          <p className="font-semibold text-gray-900">
                            {selectedEvent.max_registration_limit
                              ? `${selectedEvent.max_registration_limit} participants max`
                              : 'No cap set'}
                          </p>
                          <p className="text-[11px] text-gray-500 flex items-center gap-1 mt-0.5">
                            <Coins className="w-3 h-3 text-gray-400" />
                            <span>
                              {selectedEvent.is_paid_event
                                ? `Paid Event · ${formatCurrencyPHP(
                                    selectedEvent.registration_fee
                                  )}`
                                : 'Free Event'}
                            </span>
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-4 space-y-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                      Documentation, Clearance Audit &amp; Timestamps
                    </p>

                    <div className="flex items-start gap-2.5 text-[11.5px]">
                      <FileText className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                      <div>
                        <p className="text-[10px] text-gray-400 uppercase font-semibold">
                          Scanned Letter of Intent
                        </p>
                        {selectedEvent.letterOfIntentUrl ? (
                          <a
                            href={selectedEvent.letterOfIntentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#1D4B2C] underline mt-0.5"
                          >
                            <span>Open Attached Letter of Intent</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          <p className="text-amber-700 font-medium mt-0.5">
                            No Letter of Intent attached
                          </p>
                        )}
                      </div>
                    </div>

                    {selectedEvent.decisionRemarks && (
                      <div className="pt-2.5 border-t border-gray-100 text-[11.5px]">
                        <p className="text-[10px] text-gray-400 uppercase font-semibold">
                          Clearance Remarks
                        </p>
                        <p className="text-gray-800 italic mt-0.5">
                          &ldquo;{selectedEvent.decisionRemarks}&rdquo;
                          {selectedEvent.reviewedByName
                            ? ` — Reviewed by ${selectedEvent.reviewedByName}`
                            : ''}
                          {selectedEvent.reviewedAt
                            ? ` on ${formatDateTimeDisplay(selectedEvent.reviewedAt)}`
                            : ''}
                        </p>
                      </div>
                    )}

                    <div className="pt-2.5 border-t border-gray-100 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-gray-500 tabular-nums">
                      <div>
                        <span className="font-semibold text-gray-600">
                          Created:
                        </span>{' '}
                        {formatDateTimeDisplay(selectedEvent.created_at)}
                      </div>
                      <div>
                        <span className="font-semibold text-gray-600">
                          Last Updated:
                        </span>{' '}
                        {formatDateTimeDisplay(selectedEvent.updated_at)}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={closeModal}
                      className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                    >
                      Close
                    </button>

                    {isSelectedEventReviewable && (
                      <button
                        type="button"
                        onClick={() => setActiveModalTab('review')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Proceed to Clearance Review</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <form onSubmit={handleRequestConfirmation} className="space-y-4">
                  <div className="p-3.5 rounded-xl bg-[#FAFDFB] border border-gray-200/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-600">
                    <span>
                      <strong className="text-gray-900">Venue:</strong>{' '}
                      {selectedEvent.venueName}
                    </span>
                    <span>
                      <strong className="text-gray-900">Date:</strong>{' '}
                      {selectedEvent.eventDate
                        ? formatDateDisplay(selectedEvent.eventDate)
                        : 'TBA'}
                    </span>
                    {selectedEvent.letterOfIntentUrl && (
                      <a
                        href={selectedEvent.letterOfIntentUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[#1D4B2C] underline"
                      >
                        <span>Letter of Intent</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>

                  {modalError && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                      {modalError}
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                      Facility Clearance Decision
                    </label>
                    <select
                      value={nextStatusValue}
                      disabled={confirmingDecision || savingStatus}
                      onChange={(e) => {
                        setNextStatusValue(e.target.value);
                        setModalError('');
                        setConfirmingDecision(false);
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C] disabled:bg-gray-50 disabled:text-gray-500 cursor-pointer"
                    >
                      <option value="Approved">Approved</option>
                      <option value="Rejected">Rejected</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                      Admin Office Remarks{' '}
                      {nextStatusValue === 'Rejected' ? (
                        <span className="text-red-600">* (Required)</span>
                      ) : (
                        <span className="text-gray-400 font-normal">
                          (Optional)
                        </span>
                      )}
                    </label>
                    <textarea
                      rows={3}
                      value={adminNotes}
                      disabled={confirmingDecision || savingStatus}
                      onChange={(e) => {
                        setAdminNotes(e.target.value);
                        setModalError('');
                      }}
                      placeholder={
                        nextStatusValue === 'Rejected'
                          ? 'Provide the reason for rejecting this facility request...'
                          : 'Add notes for the organizing department officer...'
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] disabled:bg-gray-50 disabled:text-gray-500"
                    />
                  </div>

                  {confirmingDecision && (
                    <div
                      className={`p-4 rounded-xl border space-y-2 text-xs ${
                        nextStatusValue === 'Rejected'
                          ? 'bg-red-50/90 border-red-200 text-red-900'
                          : 'bg-amber-50/90 border-amber-200 text-amber-950'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            nextStatusValue === 'Rejected'
                              ? 'text-red-600'
                              : 'text-amber-600'
                          }`}
                        />
                        <div className="space-y-1">
                          <p className="font-bold">
                            Confirm marking facility clearance as &ldquo;{nextStatusValue}&rdquo;?
                          </p>
                          <p className="leading-relaxed opacity-90">
                            You are about to mark{' '}
                            <span className="font-semibold">
                              {selectedEvent.title}
                            </span>{' '}
                            ({selectedEvent.event_id}) as{' '}
                            <span className="font-bold">{nextStatusValue}</span>.
                            Once saved, this clearance decision is final.
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="pt-3 border-t border-gray-100 flex items-center justify-end gap-2.5">
                    {confirmingDecision ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setConfirmingDecision(false)}
                          disabled={savingStatus}
                          className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
                        >
                          Go Back
                        </button>
                        <button
                          type="button"
                          onClick={handleConfirmSaveStatusUpdate}
                          disabled={savingStatus}
                          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-white text-xs font-semibold disabled:opacity-50 cursor-pointer ${
                            nextStatusValue === 'Rejected'
                              ? 'bg-red-600 hover:bg-red-700'
                              : 'bg-[#1D4B2C] hover:bg-[#153921]'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>
                            {savingStatus
                              ? 'Saving...'
                              : `Yes, Confirm ${nextStatusValue}`}
                          </span>
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={closeModal}
                          className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Confirm</span>
                        </button>
                      </>
                    )}
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}