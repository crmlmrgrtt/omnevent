import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users,
  Plus,
  CalendarDays,
  ClipboardCheck,
  Clock,
  Calendar,
  AlertCircle,
  ChevronRight,
  ArrowRight,
  Building2,
  LayoutDashboard,
  CalendarCheck,
  ClipboardList,
  RotateCcw,
  Search,
  BarChart3,
  Coins,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const OFFICER_NAV_ITEMS = [
  { label: 'Overview', to: '/officers/overview', icon: LayoutDashboard },
  { label: 'Student Masterlist', to: '/officers/masterlist', icon: Users },
  { label: 'Events', to: '/officers/events', icon: CalendarCheck },
  { label: 'Facility Schedule', to: '/officers/facilities', icon: Calendar },
  { label: 'Attendance', to: '/officers/attendance', icon: ClipboardCheck },
  { label: 'Evaluations', to: '/officers/evaluations', icon: ClipboardList },
  { label: 'Fines & Ledger', to: '/officers/fines', icon: Coins },
  { label: 'Reports', to: '/officers/reports', icon: BarChart3 },
];

const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester', 'Summer'];

const PENDING_CLEARANCE_STATUSES = new Set([
  'pending',
  'pending queue',
  'pending review',
]);
const APPROVED_CLEARANCE_STATUSES = new Set(['approved']);
const REJECTED_CLEARANCE_STATUSES = new Set(['rejected', 'declined']);

function normalizeSchoolYear(sy = '') {
  return String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();
}

function normalizeSemesterLabel(sem = '') {
  const clean = String(sem || '').trim();
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower === '1st' || lower === '1st sem' || lower === '1st semester') {
    return '1st Semester';
  }
  if (lower === '2nd' || lower === '2nd sem' || lower === '2nd semester') {
    return '2nd Semester';
  }
  if (lower === 'summer' || lower === 'summer term') {
    return 'Summer';
  }
  return clean;
}

function formatDisplaySY(sy = '') {
  const clean = normalizeSchoolYear(sy);
  return clean.includes('-') ? clean.replace('-', ' – ') : clean;
}

function parseLocalDate(dateInput) {
  if (!dateInput) return null;
  const str = String(dateInput).trim();
  const dateOnlyMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (dateOnlyMatch) {
    const y = Number(dateOnlyMatch[1]);
    const m = Number(dateOnlyMatch[2]);
    const d = Number(dateOnlyMatch[3]);
    if (y && m && d) return new Date(y, m - 1, d);
  }
  const dt = new Date(str);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function deriveSchoolYearFromDate(dateInput) {
  const dt = parseLocalDate(dateInput);
  if (!dt) return '';
  const year = dt.getFullYear();
  const month = dt.getMonth() + 1;
  return month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
}

/**
 * Extracts existing school_year strings from database academic_years rows / lists.
 */
function extractExistingDbSchoolYears(termPayload = {}) {
  const fromRows = Array.isArray(termPayload?.academicYears)
    ? termPayload.academicYears
        .map((row) => normalizeSchoolYear(row?.school_year))
        .filter(Boolean)
    : [];

  if (fromRows.length > 0) {
    return Array.from(new Set(fromRows)).sort((a, b) =>
      b.localeCompare(a, undefined, { numeric: true })
    );
  }

  const fromList = Array.isArray(termPayload?.schoolYears)
    ? termPayload.schoolYears.map(normalizeSchoolYear).filter(Boolean)
    : Array.isArray(termPayload?.availableSchoolYears)
      ? termPayload.availableSchoolYears.map(normalizeSchoolYear).filter(Boolean)
      : [];

  return Array.from(new Set(fromList)).sort((a, b) =>
    b.localeCompare(a, undefined, { numeric: true })
  );
}

/**
 * Resolves the assigned officer's school year from profile fields or created_at (Aug–Jul rule).
 */
function resolveAssignedOfficerSchoolYear(profile) {
  if (!profile || typeof profile !== 'object') return '';
  const explicit = normalizeSchoolYear(
    profile.school_year ??
      profile.schoolYear ??
      profile.academic_year ??
      profile.assigned_school_year ??
      profile.officer_school_year ??
      ''
  );
  if (explicit) return explicit;
  return deriveSchoolYearFromDate(profile.created_at ?? profile.createdAt ?? '');
}

function resolveSemesterFromRecord(rowSem, dateStr) {
  const explicit = normalizeSemesterLabel(rowSem);
  if (explicit) return explicit;

  const dt = parseLocalDate(dateStr);
  if (!dt) return '';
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
  const targetSem = normalizeSemesterLabel(selectedSem);

  if (!targetSY && !targetSem) return true;

  const cleanRowSY =
    normalizeSchoolYear(rowSY) || deriveSchoolYearFromDate(dateStr);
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
 * Classifies an event row using `events.event_status` ('Unpublished' | 'Published' | 'Completed' | 'Cancelled')
 * and `facility_clearances.clearance_status` ('Pending' | 'Approved' | 'Rejected' | 'Superseded').
 */
function classifyEventRequestBucket(ev) {
  const statusLower = String(ev?.event_status || '')
    .trim()
    .toLowerCase();

  if (statusLower === 'cancelled') {
    return null;
  }
  if (ev?.hasRejectedClearance) {
    return 'rejected';
  }
  if (statusLower === 'unpublished' || ev?.hasPendingClearance) {
    return 'pending';
  }
  if (statusLower === 'published' || statusLower === 'completed') {
    return 'approved';
  }
  return null;
}

/**
 * Classifies `facility_clearances` rows into 'pending' | 'approved' | 'rejected' | null.
 */
function classifyFacilityRequestBucket(fc) {
  const statusLower = String(fc?.clearance_status || '')
    .trim()
    .toLowerCase();

  if (!statusLower || statusLower === 'superseded') {
    return null;
  }
  if (REJECTED_CLEARANCE_STATUSES.has(statusLower)) {
    return 'rejected';
  }
  if (PENDING_CLEARANCE_STATUSES.has(statusLower)) {
    return 'pending';
  }
  if (APPROVED_CLEARANCE_STATUSES.has(statusLower)) {
    return 'approved';
  }
  return null;
}

export default function Overview() {
  const { profile } = useAuth();
  const navigate = useNavigate();

  const departmentId = useMemo(
    () =>
      Number(
        profile?.department_id ??
          profile?.departments?.department_id ??
          0
      ),
    [profile]
  );

  const assignedOfficerSY = useMemo(
    () => resolveAssignedOfficerSchoolYear(profile),
    [profile]
  );

  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);
  const requestsSectionRef = useRef(null);

  const [schoolYear, setSchoolYear] = useState(() =>
    resolveAssignedOfficerSchoolYear(profile)
  );
  const [semester, setSemester] = useState('');
  const [activeAcademicYear, setActiveAcademicYear] = useState('');
  const [isCurrentSchoolYearActive, setIsCurrentSchoolYearActive] =
    useState(false);
  const [activeTermSemester, setActiveTermSemester] = useState('');
  const [schoolYearOptions, setSchoolYearOptions] = useState([]);
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);
  const [termsLoaded, setTermsLoaded] = useState(false);

  const [totalStudents, setTotalStudents] = useState(0);
  const [events, setEvents] = useState([]);
  const [facilityRequests, setFacilityRequests] = useState([]);
  const [loading, setLoading] = useState(true);

  const [requestViewMode, setRequestViewMode] = useState('events');
  const [requestTab, setRequestTab] = useState('all'); // 'all' | 'pending' | 'approved' | 'rejected'
  const [facilityTab, setFacilityTab] = useState('all'); // 'all' | 'pending' | 'approved' | 'rejected'
  const [requestSearch, setRequestSearch] = useState('');
  const [selectedScheduleMonth, setSelectedScheduleMonth] = useState('');

  // Keep initial schoolYear synced if profile hydrates after mount
  useEffect(() => {
    if (assignedOfficerSY && !userSelectedSYRef.current) {
      setSchoolYear((prev) => prev || assignedOfficerSY);
    }
  }, [assignedOfficerSY]);

  const handleSchoolYearChange = useCallback((val) => {
    userSelectedSYRef.current = true;
    setSchoolYear(normalizeSchoolYear(val));
    setRequestTab('all');
    setFacilityTab('all');
    setSelectedScheduleMonth('');
  }, []);

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    setSemester(normalizeSemesterLabel(val));
    setRequestTab('all');
    setFacilityTab('all');
    setSelectedScheduleMonth('');
  }, []);

  const handleResetTermScope = useCallback(() => {
    userSelectedSemRef.current = true;
    if (assignedOfficerSY) {
      setSchoolYear(assignedOfficerSY);
    } else if (activeAcademicYear) {
      setSchoolYear(activeAcademicYear);
    } else if (schoolYearOptions[0]) {
      setSchoolYear(schoolYearOptions[0]);
    }
    setSemester('');
    setRequestTab('all');
    setFacilityTab('all');
    setRequestSearch('');
    setSelectedScheduleMonth('');
  }, [assignedOfficerSY, schoolYearOptions, activeAcademicYear]);

  useEffect(() => {
    let active = true;

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId,
          department_id: departmentId,
          schoolYear: assignedOfficerSY || undefined,
          school_year: assignedOfficerSY || undefined,
        });
        const termData = res?.data || res || {};
        const dbYears = extractExistingDbSchoolYears(termData);

        const activeYearObj = Array.isArray(termData.activeAcademicYear)
          ? termData.activeAcademicYear[0]
          : termData.activeAcademicYear &&
              typeof termData.activeAcademicYear === 'object'
            ? termData.activeAcademicYear
            : Array.isArray(termData.academicYears)
              ? termData.academicYears.find((r) => Boolean(r?.is_active)) || null
              : null;

        const isDeactivated =
          termData?.termDeactivated === true ||
          termData?.hasActiveTerm === false ||
          Boolean(activeYearObj?.closed_at);

        const resolvedActiveSY = isDeactivated
          ? ''
          : normalizeSchoolYear(
              termData.activeSchoolYear ||
                termData.active_school_year ||
                (typeof termData.activeAcademicYear === 'string'
                  ? termData.activeAcademicYear
                  : activeYearObj?.school_year) ||
                ''
            );

        const verifiedActiveSY =
          resolvedActiveSY &&
          (dbYears.length === 0 || dbYears.includes(resolvedActiveSY))
            ? resolvedActiveSY
            : '';

        const rowIsActive =
          Boolean(verifiedActiveSY) &&
          !isDeactivated &&
          (activeYearObj?.is_active === true ||
            termData?.isActive === true ||
            termData?.is_active === true ||
            termData?.hasActiveTerm === true);

        const rawOfficerSY = normalizeSchoolYear(
          assignedOfficerSY ||
            termData.officerSchoolYear ||
            termData.officer_school_year ||
            ''
        );

        const sems = Array.isArray(termData.semesters)
          ? termData.semesters.map(normalizeSemesterLabel).filter(Boolean)
          : [];

        const resolvedActiveSem = normalizeSemesterLabel(
          termData.activeSemester ||
            termData.active_semester ||
            activeYearObj?.active_semester ||
            ''
        );

        if (!active) return;

        setActiveAcademicYear(verifiedActiveSY);
        setIsCurrentSchoolYearActive(rowIsActive);
        if (resolvedActiveSem) setActiveTermSemester(resolvedActiveSem);

        const allAvailableYears = Array.from(
          new Set([
            ...(rawOfficerSY ? [rawOfficerSY] : []),
            ...dbYears,
            ...(verifiedActiveSY ? [verifiedActiveSY] : []),
          ])
        ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

        const scopedOptions = rawOfficerSY
          ? [rawOfficerSY]
          : allAvailableYears;
        setSchoolYearOptions(scopedOptions);

        if (sems.length > 0) {
          setSemesterOptions(
            Array.from(new Set([...DEFAULT_SEMESTERS, ...sems]))
          );
        }

        if (rawOfficerSY) {
          setSchoolYear(rawOfficerSY);
        } else if (!userSelectedSYRef.current) {
          setSchoolYear(verifiedActiveSY || allAvailableYears[0] || '');
        } else {
          setSchoolYear((prev) =>
            prev && allAvailableYears.includes(prev)
              ? prev
              : verifiedActiveSY || allAvailableYears[0] || ''
          );
        }

        if (!userSelectedSemRef.current && resolvedActiveSem) {
          setSemester(resolvedActiveSem);
        }
      } catch {
        if (!active) return;
        setActiveAcademicYear('');
        setIsCurrentSchoolYearActive(false);
        const fallbackYears = assignedOfficerSY ? [assignedOfficerSY] : [];
        setSchoolYearOptions(fallbackYears);
        if (assignedOfficerSY && !userSelectedSYRef.current) {
          setSchoolYear(assignedOfficerSY);
        }
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicTerms();
    return () => {
      active = false;
    };
  }, [departmentId, assignedOfficerSY]);

  const fetchDashboardData = useCallback(async () => {
    if (!departmentId) {
      setLoading(false);
      return;
    }
    setLoading(true);

    try {
      const targetSY = normalizeSchoolYear(schoolYear || assignedOfficerSY);
      const targetSem = normalizeSemesterLabel(semester);

      const payload = await callProxy('getOfficerOverviewDashboard', {
        departmentId,
        department_id: departmentId,
        schoolYear: targetSY || undefined,
        school_year: targetSY || undefined,
        semester: targetSem || undefined,
      });

      const data = payload?.data || payload || {};
      const dbYears = extractExistingDbSchoolYears(data);

      const serverActiveYearObj = Array.isArray(data?.activeAcademicYear)
        ? data.activeAcademicYear[0]
        : data?.activeAcademicYear &&
            typeof data?.activeAcademicYear === 'object'
          ? data.activeAcademicYear
          : Array.isArray(data?.academicYears)
            ? data.academicYears.find((r) => Boolean(r?.is_active)) || null
            : null;

      const serverDeactivated =
        data?.termDeactivated === true ||
        data?.hasActiveTerm === false ||
        Boolean(serverActiveYearObj?.closed_at);

      const serverActiveSY = normalizeSchoolYear(
        data?.activeSchoolYear ||
          data?.active_school_year ||
          (typeof data?.activeAcademicYear === 'string'
            ? data.activeAcademicYear
            : serverActiveYearObj?.school_year) ||
          ''
      );

      if (serverDeactivated) {
        setActiveAcademicYear('');
        setIsCurrentSchoolYearActive(false);
      } else if (serverActiveSY) {
        const confirmedActive =
          serverActiveYearObj?.is_active === true ||
          data?.isActive === true ||
          data?.is_active === true ||
          data?.hasActiveTerm === true;
        setActiveAcademicYear(serverActiveSY);
        setIsCurrentSchoolYearActive(Boolean(confirmedActive));
      }

      const serverActiveSem = normalizeSemesterLabel(
        data?.activeSemester ||
          data?.active_semester ||
          serverActiveYearObj?.active_semester ||
          ''
      );
      if (serverActiveSem) setActiveTermSemester(serverActiveSem);

      const rawOfficerSY = normalizeSchoolYear(
        assignedOfficerSY ||
          data?.officerSchoolYear ||
          data?.officer_school_year ||
          ''
      );

      if (rawOfficerSY) {
        setSchoolYearOptions([rawOfficerSY]);
        if (schoolYear !== rawOfficerSY) {
          setSchoolYear(rawOfficerSY);
        }
      } else if (dbYears.length > 0) {
        setSchoolYearOptions(dbYears);
        if (targetSY && !dbYears.includes(targetSY)) {
          setSchoolYear(serverActiveSY || dbYears[0] || '');
        }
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
                ...data.availableSemesters.map(normalizeSemesterLabel),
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

      const masterlistsById = new Map(
        (Array.isArray(data?.masterlists) ? data.masterlists : []).map(
          (ml) => [String(ml?.masterlist_id ?? ''), ml]
        )
      );

      const entries = Array.isArray(data?.masterlistEntries)
        ? data.masterlistEntries
        : [];
      const termEntries = entries.filter((entry) => {
        const parentBatch = masterlistsById.get(
          String(entry?.masterlist_id ?? '')
        );
        return matchesAcademicTerm(
          {
            schoolYear:
              entry?.school_year ?? parentBatch?.school_year ?? '',
            semester: entry?.semester ?? parentBatch?.semester ?? '',
            dateStr: parentBatch?.uploaded_at || '',
          },
          targetSY,
          targetSem
        );
      });

      const validCount = termEntries.filter((entry) => {
        const idNorm = String(entry?.dwcc_id_number || '')
          .trim()
          .toLowerCase();
        return (
          idNorm &&
          !excludedIds.has(idNorm) &&
          String(entry?.verification_status || '').toLowerCase() !== 'inactive'
        );
      }).length;
      setTotalStudents(validCount);

      const rawEvents = Array.isArray(data?.events) ? data.events : [];
      const collectedClearances = [];

      const normalizedEvents = rawEvents.map((ev) => {
        const rawEventId = String(ev?.event_id ?? '').trim();
        const createdYear =
          parseLocalDate(ev?.created_at)?.getFullYear() ||
          new Date().getFullYear();
        const displayCode = rawEventId.startsWith('EVT-')
          ? rawEventId
          : `EVT-${createdYear}-${rawEventId.padStart(3, '0')}`;

        const clearances = (
          Array.isArray(ev?.facility_clearances)
            ? ev.facility_clearances
            : ev?.facility_clearances
              ? [ev.facility_clearances]
              : []
        ).filter(
          (c) =>
            String(c?.clearance_status || '').trim().toLowerCase() !==
            'superseded'
        );

        const primaryFc =
          clearances.find(
            (c) =>
              String(c?.clearance_status || '').toLowerCase() === 'approved'
          ) ||
          clearances[0] ||
          null;
        const venueObj = Array.isArray(primaryFc?.venues)
          ? primaryFc.venues[0]
          : primaryFc?.venues;

        const effectiveDate =
          primaryFc?.event_date ||
          ev?.registration_deadline ||
          ev?.created_at ||
          null;

        clearances.forEach((fc, idx) => {
          const fcVenueObj = Array.isArray(fc?.venues)
            ? fc.venues[0]
            : fc?.venues;
          collectedClearances.push({
            ...fc,
            clearanceKey: fc?.clearance_id ?? `${rawEventId}-fc-${idx}`,
            eventId: ev.event_id,
            eventTitle: ev.title,
            eventCode: displayCode,
            venueName: fcVenueObj?.venue_name || 'Facility TBA',
            schoolYear: ev.school_year ?? '',
            semester: ev.semester ?? '',
            effectiveDate:
              fc?.event_date ||
              ev?.registration_deadline ||
              ev?.created_at ||
              null,
          });
        });

        const validRegs = (ev?.event_registrations || []).filter((r) =>
          ['Registered', 'Walk-In Pre-Added'].includes(
            r?.registration_status
          )
        );

        const hasPendingClearance = clearances.some((c) =>
          PENDING_CLEARANCE_STATUSES.has(
            String(c?.clearance_status || '')
              .trim()
              .toLowerCase()
          )
        );

        const hasRejectedClearance = clearances.some((c) =>
          REJECTED_CLEARANCE_STATUSES.has(
            String(c?.clearance_status || '')
              .trim()
              .toLowerCase()
          )
        );

        const hasApprovedClearance = clearances.some((c) =>
          APPROVED_CLEARANCE_STATUSES.has(
            String(c?.clearance_status || '')
              .trim()
              .toLowerCase()
          )
        );

        const modalityLower = String(ev?.modality || '')
          .trim()
          .toLowerCase();
        const isReadyToPublish =
          String(ev?.event_status || '').trim() === 'Unpublished' &&
          !hasPendingClearance &&
          !hasRejectedClearance &&
          (hasApprovedClearance || modalityLower === 'online');

        const rawStatus = String(ev?.event_status || 'Unpublished').trim();
        const displayStatus =
          rawStatus === 'Unpublished' && hasRejectedClearance
            ? 'Clearance Rejected'
            : rawStatus === 'Unpublished' && hasPendingClearance
              ? 'Facility Pending'
              : rawStatus;

        return {
          ...ev,
          displayCode,
          eventDate: primaryFc?.event_date || null,
          effectiveDate,
          startTime: primaryFc?.start_time || null,
          endTime: primaryFc?.end_time || null,
          venueName:
            venueObj?.venue_name ||
            (modalityLower === 'online' ? 'Online' : 'Facility TBA'),
          regCount: validRegs.length,
          attCount: (ev?.attendance_logs || []).length,
          hasPendingClearance,
          hasRejectedClearance,
          isReadyToPublish,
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
    } catch {
      setTotalStudents(0);
      setEvents([]);
      setFacilityRequests([]);
    } finally {
      setLoading(false);
    }
  }, [departmentId, assignedOfficerSY, schoolYear, semester]);

  useEffect(() => {
    if (!termsLoaded) return;
    fetchDashboardData();
  }, [termsLoaded, fetchDashboardData]);

  const combinedSchoolYearOptions = useMemo(
    () =>
      Array.from(
        new Set(schoolYearOptions.map(normalizeSchoolYear).filter(Boolean))
      ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true })),
    [schoolYearOptions]
  );

  const combinedSemesterOptions = useMemo(() => {
    const derivedFromEvents = events
      .map((ev) => resolveSemesterFromRecord(ev.semester, ev.effectiveDate))
      .filter(Boolean);
    return Array.from(
      new Set([
        ...DEFAULT_SEMESTERS,
        ...(activeTermSemester ? [activeTermSemester] : []),
        ...semesterOptions,
        ...derivedFromEvents,
      ])
    );
  }, [semesterOptions, events, activeTermSemester]);

  const eventRequestBuckets = useMemo(() => {
    const pending = [];
    const approved = [];
    const rejected = [];

    events.forEach((ev) => {
      const bucket = classifyEventRequestBucket(ev);
      if (bucket === 'pending') pending.push(ev);
      else if (bucket === 'approved') approved.push(ev);
      else if (bucket === 'rejected') rejected.push(ev);
    });

    return {
      pending,
      approved,
      rejected,
      storedRequests: [...pending, ...approved, ...rejected],
    };
  }, [events]);

  const pendingEvents = eventRequestBuckets.pending;
  const approvedEventRequests = eventRequestBuckets.approved;
  const rejectedEventRequests = eventRequestBuckets.rejected;
  const storedEventRequests = eventRequestBuckets.storedRequests;

  const facilityRequestBuckets = useMemo(() => {
    const pending = [];
    const approved = [];
    const rejected = [];

    facilityRequests.forEach((fc) => {
      const bucket = classifyFacilityRequestBucket(fc);
      if (bucket === 'pending') pending.push(fc);
      else if (bucket === 'approved') approved.push(fc);
      else if (bucket === 'rejected') rejected.push(fc);
    });

    return {
      pending,
      approved,
      rejected,
      storedRequests: [...pending, ...approved, ...rejected],
    };
  }, [facilityRequests]);

  const pendingFacilityRequests = facilityRequestBuckets.pending;
  const approvedFacilityRequests = facilityRequestBuckets.approved;
  const rejectedFacilityRequests = facilityRequestBuckets.rejected;
  const storedFacilityRequests = facilityRequestBuckets.storedRequests;

  const kpiCounts = useMemo(() => {
    const pendingTotal =
      pendingEvents.length + pendingFacilityRequests.length;
    const rejectedTotal =
      rejectedEventRequests.length + rejectedFacilityRequests.length;

    return {
      pendingTotal,
      pendingEventsCount: pendingEvents.length,
      pendingFacilityCount: pendingFacilityRequests.length,
      rejectedTotal,
      rejectedEventsCount: rejectedEventRequests.length,
      rejectedFacilityCount: rejectedFacilityRequests.length,
    };
  }, [
    pendingEvents.length,
    pendingFacilityRequests.length,
    rejectedEventRequests.length,
    rejectedFacilityRequests.length,
  ]);

  const readyToPublishEvents = useMemo(
    () => events.filter((e) => Boolean(e.isReadyToPublish)),
    [events]
  );

  const upcomingEvents = useMemo(
    () =>
      events.filter((e) =>
        ['Published', 'Completed'].includes(
          String(e.event_status || '').trim()
        )
      ),
    [events]
  );

  const openEvalEvents = useMemo(
    () => events.filter((e) => Boolean(e.evaluation_unlocked)),
    [events]
  );

  const normalizedQuery = requestSearch.trim().toLowerCase();

  const filteredRequests = useMemo(() => {
    const base =
      requestTab === 'pending'
        ? pendingEvents
        : requestTab === 'approved'
          ? approvedEventRequests
          : requestTab === 'rejected'
            ? rejectedEventRequests
            : storedEventRequests;

    if (!normalizedQuery) return base;
    return base.filter((ev) =>
      [ev.title, ev.displayCode, ev.venueName, ev.displayStatus]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(normalizedQuery))
    );
  }, [
    requestTab,
    storedEventRequests,
    pendingEvents,
    approvedEventRequests,
    rejectedEventRequests,
    normalizedQuery,
  ]);

  const filteredFacilityRequests = useMemo(() => {
    const base =
      facilityTab === 'pending'
        ? pendingFacilityRequests
        : facilityTab === 'approved'
          ? approvedFacilityRequests
          : facilityTab === 'rejected'
            ? rejectedFacilityRequests
            : storedFacilityRequests;

    if (!normalizedQuery) return base;
    return base.filter((fc) =>
      [
        fc.venueName,
        fc.eventTitle,
        fc.eventCode,
        fc.clearance_status,
      ]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(normalizedQuery))
    );
  }, [
    facilityTab,
    storedFacilityRequests,
    pendingFacilityRequests,
    approvedFacilityRequests,
    rejectedFacilityRequests,
    normalizedQuery,
  ]);

  const hasTermFilter = Boolean(semester);
  const activeStatusFilter =
    requestViewMode === 'events' ? requestTab : facilityTab;

  const displayedSY = useMemo(() => {
    const cleanSelected = normalizeSchoolYear(schoolYear);
    if (cleanSelected && combinedSchoolYearOptions.includes(cleanSelected)) {
      return cleanSelected;
    }
    return (
      assignedOfficerSY ||
      combinedSchoolYearOptions[0] ||
      cleanSelected ||
      ''
    );
  }, [schoolYear, assignedOfficerSY, combinedSchoolYearOptions]);

  const activeScopeSummary = useMemo(() => {
    const parts = [];
    if (displayedSY) {
      parts.push(`SY ${formatDisplaySY(displayedSY)}`);
    }
    if (semester) {
      parts.push(semester);
    } else if (displayedSY) {
      parts.push('Full Academic Year');
    }
    if (parts.length > 0) return parts.join(' · ');
    return 'Assigned Academic Year';
  }, [displayedSY, semester]);

  const eventFilterTabs = useMemo(
    () => [
      { id: 'all', label: 'All', count: storedEventRequests.length },
      { id: 'pending', label: 'Pending', count: pendingEvents.length },
      {
        id: 'approved',
        label: 'Approved',
        count: approvedEventRequests.length,
      },
      {
        id: 'rejected',
        label: 'Rejected',
        count: rejectedEventRequests.length,
      },
    ],
    [
      storedEventRequests.length,
      pendingEvents.length,
      approvedEventRequests.length,
      rejectedEventRequests.length,
    ]
  );

  const facilityFilterTabs = useMemo(
    () => [
      { id: 'all', label: 'All', count: storedFacilityRequests.length },
      {
        id: 'pending',
        label: 'Pending',
        count: pendingFacilityRequests.length,
      },
      {
        id: 'approved',
        label: 'Approved',
        count: approvedFacilityRequests.length,
      },
      {
        id: 'rejected',
        label: 'Rejected',
        count: rejectedFacilityRequests.length,
      },
    ],
    [
      storedFacilityRequests.length,
      pendingFacilityRequests.length,
      approvedFacilityRequests.length,
      rejectedFacilityRequests.length,
    ]
  );

  const jumpToBucket = useCallback((mode, tab) => {
    setRequestViewMode(mode);
    if (mode === 'events') setRequestTab(tab);
    else setFacilityTab(tab);
    requestsSectionRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
    });
  }, []);

  const nextStepsItems = useMemo(
    () => [
      {
        key: 'pending',
        count: kpiCounts.pendingTotal,
        badgeClass: 'bg-amber-50 border-amber-200/70 text-amber-800',
        title: 'Review pending requests',
        description: `${kpiCounts.pendingTotal} ${
          kpiCounts.pendingTotal === 1 ? 'request needs' : 'requests need'
        } attention (${kpiCounts.pendingEventsCount} events · ${kpiCounts.pendingFacilityCount} facility)`,
        onClick: () => jumpToBucket('events', 'pending'),
      },
      {
        key: 'publish',
        count: readyToPublishEvents.length,
        badgeClass: 'bg-sky-50 border-sky-200/70 text-sky-800',
        title: 'Publish approved events',
        description: `${readyToPublishEvents.length} ${
          readyToPublishEvents.length === 1 ? 'event is' : 'events are'
        } ready to go live`,
        onClick: () => navigate('/officers/events/publish'),
      },
      {
        key: 'evaluations',
        count: openEvalEvents.length,
        badgeClass: 'bg-[#E1EFE6] border-[#C6DFCF] text-[#1D4B2C]',
        title: 'Manage event evaluations',
        description: `${openEvalEvents.length} evaluation ${
          openEvalEvents.length === 1 ? 'form is' : 'forms are'
        } currently active`,
        onClick: () => navigate('/officers/evaluations'),
      },
    ],
    [
      kpiCounts.pendingTotal,
      kpiCounts.pendingEventsCount,
      kpiCounts.pendingFacilityCount,
      readyToPublishEvents.length,
      openEvalEvents.length,
      jumpToBucket,
      navigate,
    ]
  );

  const scheduleMonths = useMemo(() => {
    const monthsMap = new Map();
    upcomingEvents.forEach((ev) => {
      const dt = parseLocalDate(ev.eventDate);
      if (!dt) return;
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      if (!monthsMap.has(key)) {
        monthsMap.set(key, {
          key,
          label: dt.toLocaleDateString('en-US', {
            month: 'long',
            year: 'numeric',
          }),
        });
      }
    });
    return Array.from(monthsMap.values());
  }, [upcomingEvents]);

  const effectiveScheduleMonth = useMemo(() => {
    if (
      selectedScheduleMonth &&
      scheduleMonths.some((m) => m.key === selectedScheduleMonth)
    ) {
      return selectedScheduleMonth;
    }
    return scheduleMonths[0]?.key || '';
  }, [selectedScheduleMonth, scheduleMonths]);

  const visibleUpcomingEvents = useMemo(() => {
    if (!effectiveScheduleMonth) return upcomingEvents;
    return upcomingEvents.filter((ev) => {
      const dt = parseLocalDate(ev.eventDate);
      if (!dt) return false;
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      return key === effectiveScheduleMonth;
    });
  }, [upcomingEvents, effectiveScheduleMonth]);

  const scheduleMonthHeading = useMemo(() => {
    const matched = scheduleMonths.find(
      (m) => m.key === effectiveScheduleMonth
    );
    if (matched) return matched.label;
    return new Date().toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
  }, [scheduleMonths, effectiveScheduleMonth]);

  const formatDate = (isoDate) => {
    if (!isoDate) return 'Date TBA';
    const dt = parseLocalDate(isoDate);
    if (!dt) return String(isoDate);
    return dt.toLocaleDateString('en-US', {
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
    const dt = parseLocalDate(isoDate);
    if (!dt) return { month: 'TBA', day: '--' };
    return {
      month: dt.toLocaleDateString('en-US', { month: 'short' }).toUpperCase(),
      day: String(dt.getDate()).padStart(2, '0'),
    };
  };

  const getStatusBadgeStyle = (status) => {
    switch (status) {
      case 'Unpublished':
      case 'Pending':
      case 'Facility Pending':
        return 'bg-amber-50 text-amber-800 border border-amber-200/90';
      case 'Completed':
        return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]';
      case 'Published':
        return 'bg-sky-50 text-sky-800 border border-sky-200/90';
      case 'Rejected':
      case 'Clearance Rejected':
        return 'bg-rose-50 text-rose-700 border border-rose-200/90';
      case 'Cancelled':
        return 'bg-slate-100 text-slate-700 border border-slate-200/90';
      default:
        return 'bg-gray-100 text-gray-600 border border-gray-200/90';
    }
  };

  const headerSelectors = (
    <div className="flex items-center gap-5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-3.5 py-1.5">
      <div>
        <label
          htmlFor="overview-sy-select"
          className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
        >
          ACADEMIC YEAR
        </label>
        {combinedSchoolYearOptions.length > 1 ? (
          <select
            id="overview-sy-select"
            value={displayedSY}
            onChange={(e) => handleSchoolYearChange(e.target.value)}
            className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
          >
            {combinedSchoolYearOptions.map((sy) => (
              <option key={sy} value={sy}>
                {formatDisplaySY(sy)}
              </option>
            ))}
          </select>
        ) : (
          <div
            id="overview-sy-display"
            className="text-xs font-bold text-gray-900 mt-1 pr-2 flex items-center gap-1.5"
          >
            <span>
              {displayedSY ? formatDisplaySY(displayedSY) : 'No Academic Year'}
            </span>
            {isCurrentSchoolYearActive &&
              displayedSY &&
              displayedSY === activeAcademicYear && (
                <span className="text-[10px] font-semibold text-[#1D4B2C]">
                  (Active)
                </span>
              )}
          </div>
        )}
      </div>

      <div className="h-6 w-px bg-[#C6DFCF]" />

      <div>
        <label
          htmlFor="overview-sem-select"
          className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
        >
          SEMESTER
        </label>
        <select
          id="overview-sem-select"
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

  const visibleRows =
    requestViewMode === 'events' ? filteredRequests : filteredFacilityRequests;
  const activeFilterTabs =
    requestViewMode === 'events' ? eventFilterTabs : facilityFilterTabs;
  const activeTabValue =
    requestViewMode === 'events' ? requestTab : facilityTab;
  const setActiveTabValue =
    requestViewMode === 'events' ? setRequestTab : setFacilityTab;

  return (
    <SidebarLayout
      portalLabel="OFFICER PORTAL"
      navItems={OFFICER_NAV_ITEMS}
      headerCenter={headerSelectors}
      footerTagline="DWCC · Campus management"
    >
      <div className="space-y-6">
        {/* HERO SECTION */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 rounded-2xl border border-[#DCE8E0] bg-gradient-to-r from-[#F7FAF8] via-white to-white p-5 sm:p-6 shadow-2xs">
          <div>
            <div className="inline-flex items-center gap-2 flex-wrap">
              <span className="h-2 w-2 rounded-full bg-[#1D4B2C]" />
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                {profile?.departments?.department_name ||
                  'DEPARTMENT WORKSPACE'}
              </p>
            </div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
              Your department, at a glance.
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Manage students, coordinate events, and keep campus life moving.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hasTermFilter && (
              <button
                type="button"
                onClick={handleResetTermScope}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#C6DFCF] text-xs font-semibold text-gray-700 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>All Semesters</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => navigate('/officers/events/create')}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors shadow-2xs shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Create event request</span>
            </button>
          </div>
        </div>

        {/* 4-CARD KPI SUMMARY STRIP */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div
            onClick={() => navigate('/officers/masterlist')}
            className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs hover:border-[#C6DFCF] hover:bg-[#FAFDFB] transition-all cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-gray-500">
                Total students
              </span>
              <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center">
                <Users className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3.5">
              <p className="text-2xl sm:text-[26px] font-bold text-gray-900 tracking-tight tabular-nums">
                {loading ? '—' : totalStudents.toLocaleString()}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Enrolled in {activeScopeSummary}
              </p>
            </div>
          </div>

          <div
            onClick={() => jumpToBucket('events', 'pending')}
            className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs hover:border-amber-200 hover:bg-amber-50/20 transition-all cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-gray-500">
                Pending requests
              </span>
              <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
                <Clock className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3.5">
              <p className="text-2xl sm:text-[26px] font-bold text-gray-900 tracking-tight tabular-nums">
                {loading ? '—' : kpiCounts.pendingTotal.toLocaleString()}
              </p>
              <p className="text-[11px] text-amber-700/90 font-medium mt-1 tabular-nums">
                {loading
                  ? 'Events & facility clearances'
                  : `${kpiCounts.pendingEventsCount} events · ${kpiCounts.pendingFacilityCount} facility`}
              </p>
            </div>
          </div>

          <div
            onClick={() => navigate('/officers/events')}
            className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs hover:border-sky-200 hover:bg-sky-50/20 transition-all cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-gray-500">
                Upcoming events
              </span>
              <div className="w-9 h-9 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center">
                <Calendar className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3.5">
              <p className="text-2xl sm:text-[26px] font-bold text-gray-900 tracking-tight tabular-nums">
                {loading ? '—' : upcomingEvents.length.toLocaleString()}
              </p>
              <p className="text-[11px] text-sky-700/90 font-medium mt-1">
                {readyToPublishEvents.length} ready to publish
              </p>
            </div>
          </div>

          <div
            onClick={() => jumpToBucket('events', 'rejected')}
            className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs hover:border-rose-200 hover:bg-rose-50/20 transition-all cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-gray-500">
                Rejected requests
              </span>
              <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-700 flex items-center justify-center">
                <AlertCircle className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3.5">
              <p className="text-2xl sm:text-[26px] font-bold text-gray-900 tracking-tight tabular-nums">
                {loading ? '—' : kpiCounts.rejectedTotal.toLocaleString()}
              </p>
              <p className="text-[11px] font-semibold text-rose-700/90 mt-1 tabular-nums">
                {loading
                  ? 'Events & facility clearances'
                  : `${kpiCounts.rejectedEventsCount} events · ${kpiCounts.rejectedFacilityCount} facility`}
              </p>
            </div>
          </div>
        </div>

        {/* BOTTOM SECTION: EVENT / FACILITY TOGGLE PANEL (8 cols) + COMING UP NEXT & NEXT STEPS (4 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <section
            ref={requestsSectionRef}
            className="lg:col-span-8 rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs flex flex-col justify-between"
          >
            <div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-gray-900">
                      {requestViewMode === 'events'
                        ? 'Event requests'
                        : 'Facility requests'}
                    </h2>
                    <span className="inline-flex items-center rounded-full bg-[#F2F7F4] border border-[#DCE8E0] px-2.5 py-0.5 text-[11px] font-bold text-[#1D4B2C] tabular-nums">
                      {visibleRows.length}
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {requestViewMode === 'events'
                      ? 'Unpublished, active, and clearance-flagged department events.'
                      : 'Pending, approved, and rejected facility clearances.'}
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

              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mt-4 pb-4 border-b border-gray-100">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {activeFilterTabs.map((tab) => {
                    const active = activeTabValue === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveTabValue(tab.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#E1EFE6] text-[#1D4B2C]'
                            : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded-md tabular-nums ${
                            active
                              ? 'bg-[#1D4B2C]/15 text-[#1D4B2C]'
                              : 'bg-gray-100 text-gray-500'
                          }`}
                        >
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-3">
                  <div className="relative flex-1 sm:w-44">
                    <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={requestSearch}
                      onChange={(e) => setRequestSearch(e.target.value)}
                      placeholder={
                        requestViewMode === 'events'
                          ? 'Filter event or code...'
                          : 'Filter venue or event...'
                      }
                      className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-gray-200 bg-[#FAFDFB] text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C] focus:bg-white"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        requestViewMode === 'events'
                          ? '/officers/events'
                          : '/officers/facilities'
                      )
                    }
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:underline shrink-0 cursor-pointer"
                  >
                    <span>View all</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {requestViewMode === 'events' ? (
                <div className="overflow-x-auto mt-2">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                        <th className="py-3 px-3">EVENT NAME</th>
                        <th className="py-3 px-3">EVENT DATE</th>
                        <th className="py-3 px-3">VENUE</th>
                        <th className="py-3 px-3 text-right">STATUS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-xs">
                      {loading ? (
                        <tr>
                          <td
                            colSpan="4"
                            className="py-10 text-center text-gray-400"
                          >
                            Loading department requests...
                          </td>
                        </tr>
                      ) : filteredRequests.length === 0 ? (
                        <tr>
                          <td colSpan="4" className="py-10 text-center">
                            <p className="text-xs font-semibold text-gray-700">
                              No event requests found
                            </p>
                            <p className="text-[11px] text-gray-400 mt-0.5">
                              {normalizedQuery
                                ? `No event requests match "${requestSearch.trim()}" in ${activeScopeSummary}.`
                                : activeStatusFilter !== 'all'
                                  ? `No ${activeStatusFilter} event requests match ${activeScopeSummary}.`
                                  : `No event requests in ${activeScopeSummary}.`}
                            </p>
                            {(activeStatusFilter !== 'all' ||
                              normalizedQuery) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRequestTab('all');
                                  setRequestSearch('');
                                }}
                                className="mt-3 inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                              >
                                Reset event filters
                              </button>
                            )}
                          </td>
                        </tr>
                      ) : (
                        filteredRequests.map((ev, idx) => (
                          <tr
                            key={ev.event_id}
                            onClick={() =>
                              navigate(
                                ev.isReadyToPublish
                                  ? '/officers/events/publish'
                                  : '/officers/events'
                              )
                            }
                            className={`${
                              idx % 2 === 1 ? 'bg-[#FAFDFB]/70' : 'bg-white'
                            } hover:bg-[#F2F7F4]/70 cursor-pointer transition-colors group`}
                          >
                            <td className="py-3.5 px-3">
                              <p className="font-bold text-gray-900 group-hover:text-[#1D4B2C] transition-colors">
                                {ev.title}
                              </p>
                              <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                                {ev.displayCode}
                              </p>
                            </td>
                            <td className="py-3.5 px-3 text-gray-600 whitespace-nowrap tabular-nums">
                              {formatDate(
                                ev.eventDate || ev.registration_deadline
                              )}
                            </td>
                            <td className="py-3.5 px-3 text-gray-600">
                              {ev.venueName}
                            </td>
                            <td className="py-3.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <span
                                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${getStatusBadgeStyle(
                                    ev.displayStatus
                                  )}`}
                                >
                                  {ev.displayStatus}
                                </span>
                                <ChevronRight className="w-3.5 h-3.5 text-gray-300 group-hover:text-[#1D4B2C] transition-colors" />
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="overflow-x-auto mt-2">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                        <th className="py-3 px-3">FACILITY / VENUE</th>
                        <th className="py-3 px-3">EVENT</th>
                        <th className="py-3 px-3">DATE &amp; TIME</th>
                        <th className="py-3 px-3 text-right">STATUS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-xs">
                      {loading ? (
                        <tr>
                          <td
                            colSpan="4"
                            className="py-10 text-center text-gray-400"
                          >
                            Loading facility requests...
                          </td>
                        </tr>
                      ) : filteredFacilityRequests.length === 0 ? (
                        <tr>
                          <td colSpan="4" className="py-10 text-center">
                            <p className="text-xs font-semibold text-gray-700">
                              No facility requests found
                            </p>
                            <p className="text-[11px] text-gray-400 mt-0.5">
                              {normalizedQuery
                                ? `No facility clearances match "${requestSearch.trim()}" in ${activeScopeSummary}.`
                                : activeStatusFilter !== 'all'
                                  ? `No ${activeStatusFilter} facility clearances match ${activeScopeSummary}.`
                                  : `No facility clearances in ${activeScopeSummary}.`}
                            </p>
                            {(activeStatusFilter !== 'all' ||
                              normalizedQuery) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setFacilityTab('all');
                                  setRequestSearch('');
                                }}
                                className="mt-3 inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                              >
                                Reset facility filters
                              </button>
                            )}
                          </td>
                        </tr>
                      ) : (
                        filteredFacilityRequests.map((fc, idx) => (
                          <tr
                            key={fc.clearanceKey}
                            onClick={() => navigate('/officers/facilities')}
                            className={`${
                              idx % 2 === 1 ? 'bg-[#FAFDFB]/70' : 'bg-white'
                            } hover:bg-[#F2F7F4]/70 cursor-pointer transition-colors group`}
                          >
                            <td className="py-3.5 px-3">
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
                            <td className="py-3.5 px-3 text-gray-600 whitespace-nowrap tabular-nums">
                              <div>{formatDate(fc.event_date)}</div>
                              <div className="text-[11px] text-gray-400">
                                {formatTimeRange(fc.start_time, fc.end_time)}
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <span
                                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${getStatusBadgeStyle(
                                    fc.clearance_status || 'Pending'
                                  )}`}
                                >
                                  {fc.clearance_status || 'Pending'}
                                </span>
                                <ChevronRight className="w-3.5 h-3.5 text-gray-300 group-hover:text-[#1D4B2C] transition-colors" />
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          <div className="lg:col-span-4 space-y-5">
            <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-gray-900">
                      Coming up next
                    </h2>
                    <p className="text-xs text-gray-400 mt-0.5">
                      {scheduleMonthHeading}
                    </p>
                  </div>
                  <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
                    <Calendar className="w-4 h-4" />
                  </div>
                </div>

                {scheduleMonths.length > 1 && (
                  <div className="flex items-center gap-1.5 flex-wrap mt-3">
                    {scheduleMonths.map((m) => {
                      const active = m.key === effectiveScheduleMonth;
                      return (
                        <button
                          key={m.key}
                          type="button"
                          onClick={() => setSelectedScheduleMonth(m.key)}
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#1D4B2C] text-white'
                              : 'bg-[#F2F7F4] text-gray-600 hover:text-[#1D4B2C]'
                          }`}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="mt-4 space-y-3.5">
                  {visibleUpcomingEvents.length === 0 ? (
                    <div className="rounded-xl border border-gray-100 bg-[#FAFDFB] py-7 px-4 text-center">
                      <p className="text-xs font-medium text-gray-500">
                        No upcoming published events in {activeScopeSummary}.
                      </p>
                    </div>
                  ) : (
                    visibleUpcomingEvents.slice(0, 3).map((ev) => {
                      const badge = getMonthDayBadge(ev.eventDate);
                      return (
                        <div
                          key={ev.event_id}
                          onClick={() => navigate('/officers/events')}
                          className="flex items-start gap-3.5 p-2 rounded-xl hover:bg-[#FAFDFB] transition-colors cursor-pointer"
                        >
                          <div className="w-11 h-12 rounded-xl bg-[#1D4B2C] text-white flex flex-col items-center justify-center shrink-0 shadow-2xs">
                            <span className="text-[9px] font-bold tracking-wider uppercase text-emerald-200">
                              {badge.month}
                            </span>
                            <span className="text-sm font-bold leading-tight tabular-nums">
                              {badge.day}
                            </span>
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-gray-900 truncate">
                              {ev.title}
                            </p>
                            <p className="text-[11px] text-gray-500 mt-0.5 tabular-nums">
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

            <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs flex flex-col justify-between">
              <div>
                <h2 className="text-base font-bold text-gray-900">
                  Your next steps
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Live tasks for {activeScopeSummary}.
                </p>

                <div className="mt-4 space-y-2.5">
                  {nextStepsItems.map((step) => (
                    <button
                      key={step.key}
                      type="button"
                      onClick={step.onClick}
                      className="w-full flex items-center justify-between gap-3 p-2.5 rounded-xl border border-transparent hover:border-[#DCE8E0] hover:bg-[#FAFDFB] transition-all text-left group cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-8 h-8 rounded-xl border text-xs font-bold flex items-center justify-center shrink-0 tabular-nums ${step.badgeClass}`}
                        >
                          {loading ? '—' : step.count}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-gray-900 truncate group-hover:text-[#1D4B2C] transition-colors">
                            {step.title}
                          </p>
                          <p className="text-[11px] text-gray-400 truncate">
                            {loading ? 'Updating counts...' : step.description}
                          </p>
                        </div>
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 text-gray-400 group-hover:text-[#1D4B2C] shrink-0 transition-colors" />
                    </button>
                  ))}
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </SidebarLayout>
  );
}