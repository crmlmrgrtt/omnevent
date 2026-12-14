import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  CornerDownLeft,
  Search,
  ArrowDown,
  ArrowLeft,
  Filter,
  Lock,
  Unlock,
  AlertTriangle,
  Users,
  Calendar,
  MapPin,
  ArrowUpRight,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester'];
const PUBLISHED_STATUSES = new Set(['published']);
const PRE_REGISTERED_REG_STATUSES = new Set([
  'registered',
  'walk-in pre-added',
]);

function isSummerTerm(value = '') {
  return String(value || '').trim().toLowerCase() === 'summer';
}

function normalizeSemester(sem = '') {
  const clean = String(sem || '').trim();
  return isSummerTerm(clean) ? '' : clean;
}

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

function resolveAssignedOfficerSchoolYear(profile) {
  if (!profile || typeof profile !== 'object') return '';

  const explicitSY = normalizeSchoolYear(
    profile.school_year ??
      profile.schoolYear ??
      profile.academic_year ??
      profile.assigned_school_year ??
      profile.officer_school_year ??
      profile.term_school_year ??
      ''
  );
  if (explicitSY) return explicitSY;

  return getSchoolYearFromDate(profile.created_at || '');
}

function resolveSemesterFromRecord(rowSem, dateStr) {
  const explicit = normalizeSemester(rowSem);
  if (explicit) return explicit;

  if (!dateStr) return '';
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const month = Number(match[2]);
    if (month >= 8 && month <= 12) return '1st Semester';
    if (month >= 1 && month <= 7) return '2nd Semester';
    return '';
  }
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return '';
  const month = dt.getMonth() + 1;
  if (month >= 8 && month <= 12) return '1st Semester';
  if (month >= 1 && month <= 7) return '2nd Semester';
  return '';
}

function parseDeadlineAsDate(deadlineVal) {
  if (!deadlineVal) return null;
  const raw = String(deadlineVal).trim();
  const dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    return new Date(year, month - 1, day, 23, 59, 59, 999);
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatDateShort(dateStr) {
  if (!dateStr) return 'TBD';
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatTimePHT(isoTimestamp) {
  if (!isoTimestamp) return '—';
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleTimeString('en-US', {
    timeZone: 'Asia/Manila',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

function isCompletedStatus(status) {
  return String(status || '').trim().toLowerCase() === 'completed';
}

function isPublishedStatus(status) {
  return PUBLISHED_STATUSES.has(String(status || '').trim().toLowerCase());
}

function isEventRegistrationCurrentlyOpen(ev) {
  if (!ev) return false;
  const published = isPublishedStatus(ev?.event_status ?? ev?.approval_status);
  const rawRegStatus = String(ev?.registration_status || '')
    .trim()
    .toLowerCase();
  if (rawRegStatus === 'open') return true;
  if (rawRegStatus === 'closed' || rawRegStatus === 'full') return false;
  const deadlineDate = parseDeadlineAsDate(ev?.registration_deadline);
  if (!deadlineDate) return published;
  return deadlineDate >= new Date();
}

function getEventDateValue(ev) {
  const clearances = ev?.facility_clearances || [];
  const approved = clearances.find((c) => c.clearance_status === 'Approved');
  const first = approved || clearances[0];
  return first?.event_date || ev?.event_date || ev?.registration_deadline || '';
}

function getEventVenueLabel(ev) {
  const clearances = ev?.facility_clearances || [];
  const approved = clearances.find((c) => c.clearance_status === 'Approved');
  const first = approved || clearances[0];
  const venueObj = Array.isArray(first?.venues) ? first.venues[0] : first?.venues;
  return (
    String(
      venueObj?.venue_name || first?.venue_name || ev?.venue_name || ''
    ).trim() ||
    (String(ev?.modality || '').toLowerCase() === 'online' ? 'Online' : 'TBD')
  );
}

function matchesSelectedTerm(ev, selectedSY, selectedSem) {
  const statusVal = ev?.event_status ?? ev?.approval_status;
  if (isCompletedStatus(statusVal)) return false;

  const targetSY = normalizeSchoolYear(selectedSY);
  const targetSem = normalizeSemester(selectedSem).toLowerCase();

  if (!targetSY && !targetSem) return true;

  const anchorDate = getEventDateValue(ev) || ev?.created_at || '';

  const rawSY =
    ev?.school_year ??
    ev?.schoolYear ??
    ev?.academic_year ??
    ev?.term_school_year ??
    '';
  const rawSem =
    ev?.semester ??
    ev?.academic_semester ??
    ev?.term_semester ??
    '';

  const cleanSY =
    normalizeSchoolYear(rawSY) || getSchoolYearFromDate(anchorDate);
  const cleanSem =
    normalizeSemester(rawSem).toLowerCase() ||
    resolveSemesterFromRecord('', anchorDate).toLowerCase();

  if (targetSY && cleanSY && cleanSY !== targetSY) return false;
  if (targetSem && cleanSem && cleanSem !== targetSem) return false;

  return true;
}

function resolveAttendeeParticipantType(
  log,
  registrations = [],
  explicitIsWalkIn = null
) {
  const rawType = String(log?.participant_type || '')
    .trim()
    .toLowerCase();

  if (rawType.includes('walk-in') || rawType.includes('walk in')) {
    return 'Walk-in Attendee';
  }

  const u = Array.isArray(log?.users) ? log.users[0] : log?.users;
  const logStudentId = log?.student_id ?? u?.user_id ?? null;
  const logDwccId = String(
    log?.dwcc_id_number || u?.dwcc_id_number || ''
  )
    .trim()
    .toLowerCase();

  const matchedReg = (registrations || []).find((reg) => {
    const regUser = Array.isArray(reg?.users) ? reg.users[0] : reg?.users;
    const sameStudentId =
      logStudentId != null &&
      reg?.student_id != null &&
      Number(reg.student_id) === Number(logStudentId);
    const sameDwccId =
      Boolean(logDwccId) &&
      String(reg?.dwcc_id_number || regUser?.dwcc_id_number || '')
        .trim()
        .toLowerCase() === logDwccId;
    return sameStudentId || sameDwccId;
  });

  if (matchedReg) {
    const regStatus = String(matchedReg.registration_status || '')
      .trim()
      .toLowerCase();
    if (PRE_REGISTERED_REG_STATUSES.has(regStatus)) {
      return 'Pre-Registered Attendee';
    }
    return 'Walk-in Attendee';
  }

  if (typeof explicitIsWalkIn === 'boolean') {
    return explicitIsWalkIn ? 'Walk-in Attendee' : 'Pre-Registered Attendee';
  }

  if (rawType.includes('pre-registered') || rawType.includes('pre registered')) {
    return 'Pre-Registered Attendee';
  }

  return 'Walk-in Attendee';
}

function resolveAttendeeIdentity(log, masterlistMap) {
  const u = Array.isArray(log?.users) ? log.users[0] : log?.users;
  const dwccId = String(
    log?.dwcc_id_number ||
      u?.dwcc_id_number ||
      log?.masterlist_entry?.dwcc_id_number ||
      ''
  ).trim();
  const mlEntry =
    log?.masterlist_entry ||
    (dwccId ? masterlistMap?.get(dwccId.toLowerCase()) : null) ||
    null;

  const fullName =
    String(u?.fullname || '').trim() ||
    [u?.first_name, u?.last_name].filter(Boolean).join(' ').trim() ||
    String(mlEntry?.full_name || '').trim() ||
    String(log?.fullname || '').trim() ||
    dwccId ||
    'Student';

  const courseAndYear =
    String(mlEntry?.course_and_year || log?.course_and_year || '').trim() ||
    'Enrolled Student';

  return {
    fullName,
    dwccId: dwccId || '—',
    courseAndYear,
  };
}

export default function Attendance() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const scanInputRef = useRef(null);
  const summarySectionRef = useRef(null);
  const consoleSectionRef = useRef(null);
  const userSelectedSemRef = useRef(false);

  const departmentId = Number(profile?.department_id ?? 0);
  const departmentName =
    profile?.departments?.department_name || 'Department Workspace';

  const assignedOfficerSY = useMemo(
    () => resolveAssignedOfficerSchoolYear(profile),
    [profile]
  );

  // Active attendance mode driven by ?attend=<eventId> (or ?eventId=<eventId>) in URL
  const attendingEventId = useMemo(
    () =>
      String(
        searchParams.get('attend') || searchParams.get('eventId') || ''
      ).trim(),
    [searchParams]
  );
  const isAttendanceOpen = Boolean(attendingEventId);

  // Published Events Table Search
  const [publishedSearch, setPublishedSearch] = useState('');

  // Academic term options and assigned officer school year
  const [schoolYear, setSchoolYear] = useState(() =>
    resolveAssignedOfficerSchoolYear(profile)
  );
  const [semester, setSemester] = useState('');
  const [activeAcademicYear, setActiveAcademicYear] = useState('');
  const [hasActiveAcademicYear, setHasActiveAcademicYear] = useState(false);
  const [schoolYearOptions, setSchoolYearOptions] = useState(() =>
    readSharedSchoolYears()
  );
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);
  const [termsLoaded, setTermsLoaded] = useState(false);

  // Department Events & Active Event State
  const [deptEvents, setDeptEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState(() =>
    String(
      searchParams.get('attend') || searchParams.get('eventId') || ''
    ).trim()
  );
  const [loadingEvents, setLoadingEvents] = useState(true);

  // Live Event Attendance, Registrations & Masterlist Data
  const [registrations, setRegistrations] = useState([]);
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [masterlistInfo, setMasterlistInfo] = useState({
    connected: false,
    studentCount: 0,
    updatedLabel: 'No masterlist uploaded',
    entryByStudentId: new Map(),
  });
  const [loadingConsole, setLoadingConsole] = useState(false);

  // Live Check-In Input & Feedback State
  const [scanInput, setScanInput] = useState('');
  const [checkingIn, setCheckingIn] = useState(false);
  const [lastCheckInBanner, setLastCheckInBanner] = useState(null);
  const [scanError, setScanError] = useState(null);

  // Event & Registration Control State (per-event ID for table row actions)
  const [togglingRegEventId, setTogglingRegEventId] = useState('');
  const [closingEvent, setClosingEvent] = useState(false);
  const [togglingEvalEventId, setTogglingEvalEventId] = useState('');
  const [evalBanner, setEvalBanner] = useState(null);

  // Real-Time Attendee Log Search & Filter State
  const [logSearch, setLogSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  useEffect(() => {
    if (assignedOfficerSY) {
      setSchoolYear(assignedOfficerSY);
    }
  }, [assignedOfficerSY]);

  const effectiveOfficerSY = useMemo(
    () => normalizeSchoolYear(assignedOfficerSY || schoolYear),
    [assignedOfficerSY, schoolYear]
  );

  const isSchoolYearActive = useMemo(() => {
    const cleanActiveSY = normalizeSchoolYear(activeAcademicYear);
    return Boolean(hasActiveAcademicYear && cleanActiveSY);
  }, [hasActiveAcademicYear, activeAcademicYear]);

  const scrollToAttendanceSummary = useCallback(() => {
    window.setTimeout(() => {
      summarySectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    }, 60);
  }, []);

  // Keep selectedEventId synced with ?attend=<eventId> and scroll to Attendance Summary when opened
  useEffect(() => {
    if (attendingEventId) {
      setSelectedEventId(attendingEventId);
      scrollToAttendanceSummary();
    }
  }, [attendingEventId, location.hash, scrollToAttendanceSummary]);

  const handleSchoolYearChange = useCallback(
    (val) => {
      const nextSY = normalizeSchoolYear(val);
      setSchoolYear(assignedOfficerSY || nextSY);
      setStatusFilter('all');
      setLastCheckInBanner(null);
      setScanError(null);
      setEvalBanner(null);
    },
    [assignedOfficerSY]
  );

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    setSemester(normalizeSemester(val));
    setStatusFilter('all');
    setLastCheckInBanner(null);
    setScanError(null);
    setEvalBanner(null);
  }, []);

  const activeSchoolYear = normalizeSchoolYear(
    effectiveOfficerSY || schoolYear
  );

  const scopeSummaryLabel = useMemo(() => {
    const syPart = activeSchoolYear
      ? formatDisplaySY(activeSchoolYear)
      : 'All Academic Years';
    const semPart = semester || 'All Semesters';
    return `${syPart} · ${semPart}`;
  }, [activeSchoolYear, semester]);

  // Only non-completed department events matching selected school year & semester
  const filteredTermEvents = useMemo(
    () =>
      deptEvents.filter(
        (ev) =>
          (!departmentId ||
            Number(ev?.organizing_department_id ?? departmentId) ===
              departmentId) &&
          matchesSelectedTerm(ev, activeSchoolYear, semester)
      ),
    [deptEvents, departmentId, activeSchoolYear, semester]
  );

  // Published events in the current department & term
  const publishedEvents = useMemo(
    () =>
      filteredTermEvents.filter((ev) =>
        isPublishedStatus(ev?.event_status ?? ev?.approval_status)
      ),
    [filteredTermEvents]
  );

  const filteredPublishedEvents = useMemo(() => {
    const q = publishedSearch.trim().toLowerCase();
    if (!q) return publishedEvents;
    return publishedEvents.filter((ev) => {
      const venue = getEventVenueLabel(ev).toLowerCase();
      return (
        String(ev?.title || '').toLowerCase().includes(q) ||
        String(ev?.event_id || '').toLowerCase().includes(q) ||
        venue.includes(q)
      );
    });
  }, [publishedEvents, publishedSearch]);

  const combinedSchoolYearOptions = useMemo(() => {
    if (effectiveOfficerSY) {
      return [effectiveOfficerSY];
    }

    const derivedFromEvents = deptEvents
      .filter(
        (ev) => !isCompletedStatus(ev?.event_status ?? ev?.approval_status)
      )
      .map((ev) =>
        normalizeSchoolYear(
          ev?.school_year ||
            getSchoolYearFromDate(getEventDateValue(ev) || ev?.created_at)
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
  }, [effectiveOfficerSY, schoolYearOptions, deptEvents]);

  const combinedSemesterOptions = useMemo(() => {
    const derivedFromEvents = deptEvents
      .filter(
        (ev) => !isCompletedStatus(ev?.event_status ?? ev?.approval_status)
      )
      .map((ev) =>
        resolveSemesterFromRecord(
          ev?.semester,
          getEventDateValue(ev) || ev?.created_at
        )
      )
      .filter(Boolean);

    return Array.from(
      new Set(
        [
          ...DEFAULT_SEMESTERS,
          ...semesterOptions.map(normalizeSemester).filter(Boolean),
          ...derivedFromEvents,
        ].filter(Boolean)
      )
    );
  }, [semesterOptions, deptEvents]);

  const activeEvent = useMemo(() => {
    const targetId = attendingEventId || selectedEventId;
    if (!targetId) return null;
    return (
      filteredTermEvents.find((e) => e.event_id === targetId) ||
      deptEvents.find((e) => e.event_id === targetId) ||
      null
    );
  }, [attendingEventId, selectedEventId, filteredTermEvents, deptEvents]);

  const activeEventStatus =
    activeEvent?.event_status ?? activeEvent?.approval_status ?? '';

  // Clicking "Attendance" -> show Attendance section & hide Published Events table
  const handleAttendEvent = useCallback(
    (eventId) => {
      if (!isSchoolYearActive) return;
      const cleanId = String(eventId || '').trim();
      if (!cleanId) return;

      setSelectedEventId(cleanId);
      setLastCheckInBanner(null);
      setScanError(null);
      setEvalBanner(null);

      const nextParams = new URLSearchParams(searchParams);
      nextParams.set('attend', cleanId);
      nextParams.delete('eventId');
      setSearchParams(nextParams);

      scrollToAttendanceSummary();
      window.setTimeout(() => {
        scanInputRef.current?.focus({ preventScroll: true });
      }, 60);
    },
    [isSchoolYearActive, searchParams, setSearchParams, scrollToAttendanceSummary]
  );

  // Clicking "Back to Published Events" -> hide Attendance section & show Published Events table
  const handleBackToEventsTable = useCallback(() => {
    setLastCheckInBanner(null);
    setScanError(null);
    setEvalBanner(null);

    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('attend');
    nextParams.delete('eventId');
    setSearchParams(nextParams);
  }, [searchParams, setSearchParams]);

  const registeredParticipantsUrl = useMemo(() => {
    if (!activeEvent?.event_id) return '';
    const params = new URLSearchParams({
      eventId: String(activeEvent.event_id),
      attend: String(activeEvent.event_id),
    });
    if (departmentId) {
      params.set('departmentId', String(departmentId));
    }
    if (normalizeSchoolYear(activeSchoolYear)) {
      params.set('sy', normalizeSchoolYear(activeSchoolYear));
    }
    if (normalizeSemester(semester)) {
      params.set('sem', normalizeSemester(semester));
    }
    return `/officers/attendance/registered-participants?${params.toString()}`;
  }, [activeEvent?.event_id, departmentId, activeSchoolYear, semester]);

  const handleOpenRegisteredParticipants = useCallback(() => {
    if (!isSchoolYearActive || !registeredParticipantsUrl) return;
    navigate(registeredParticipantsUrl);
  }, [isSchoolYearActive, navigate, registeredParticipantsUrl]);

  const pendingRegistrationsCount = useMemo(
    () =>
      registrations.filter((r) =>
        String(r?.registration_status || '')
          .toLowerCase()
          .includes('pending')
      ).length,
    [registrations]
  );

  const isEventPublished = Boolean(
    activeEvent && isPublishedStatus(activeEventStatus)
  );

  const canCloseEvent = Boolean(
    isSchoolYearActive && activeEvent && isEventPublished
  );

  // Live RFID check-in is active only when school year is active AND event is "Published"
  const isCheckInDisabled =
    !isSchoolYearActive || !activeEvent || !isEventPublished;

  useEffect(() => {
    let active = true;

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId: departmentId || 0,
        });
        const termData = res?.data || res || {};

        const ayRows = Array.isArray(termData.academicYears)
          ? termData.academicYears
          : [];
        const activeAyRow =
          ayRows.find((r) => Boolean(r?.is_active) && !r?.closed_at) || null;

        const officerScopedSY = normalizeSchoolYear(
          assignedOfficerSY ||
            termData.officerSchoolYear ||
            termData.officer_school_year ||
            ''
        );

        const years = officerScopedSY
          ? [officerScopedSY]
          : Array.isArray(termData.schoolYears)
            ? termData.schoolYears.map(normalizeSchoolYear).filter(Boolean)
            : [];
        const sems = Array.isArray(termData.semesters)
          ? termData.semesters.map(normalizeSemester).filter(Boolean)
          : [];

        const isTermActive =
          termData?.termDeactivated !== true &&
          termData?.hasActiveTerm !== false &&
          Boolean(
            activeAyRow ||
              termData?.isActive === true ||
              termData?.is_active === true ||
              (termData?.hasActiveTerm === true &&
                (termData.activeSchoolYear || termData.active_school_year))
          );

        const resolvedActiveSY = isTermActive
          ? normalizeSchoolYear(
              activeAyRow?.school_year ||
                termData.activeSchoolYear ||
                termData.active_school_year ||
                ''
            )
          : '';

        if (!active) return;

        const confirmedActive = Boolean(isTermActive && resolvedActiveSY);
        setHasActiveAcademicYear(confirmedActive);
        setActiveAcademicYear(confirmedActive ? resolvedActiveSY : '');

        if (officerScopedSY) {
          setSchoolYear(officerScopedSY);
          setSchoolYearOptions([officerScopedSY]);
        } else {
          setSchoolYearOptions((prev) =>
            Array.from(
              new Set([
                ...(confirmedActive && resolvedActiveSY
                  ? [resolvedActiveSY]
                  : []),
                ...years,
                ...prev,
                ...readSharedSchoolYears(),
              ])
            ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
          );
        }

        setSemesterOptions((prev) =>
          Array.from(
            new Set(
              [
                ...DEFAULT_SEMESTERS,
                ...prev.map(normalizeSemester),
                ...sems,
              ].filter(Boolean)
            )
          )
        );

        if (
          confirmedActive &&
          !userSelectedSemRef.current &&
          termData.activeSemester
        ) {
          const nextSem = normalizeSemester(termData.activeSemester);
          if (nextSem) {
            setSemester((prev) => prev || nextSem);
          }
        }
      } catch {
        if (!active) return;
        setHasActiveAcademicYear(false);
        setActiveAcademicYear('');
        if (assignedOfficerSY) {
          setSchoolYear(assignedOfficerSY);
          setSchoolYearOptions([assignedOfficerSY]);
        } else {
          setSchoolYearOptions((prev) =>
            Array.from(
              new Set([...prev, ...readSharedSchoolYears()])
            ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
          );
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

  // 1. Fetch Department Events (excluding Completed events)
  const fetchDepartmentEvents = useCallback(async () => {
    if (!departmentId) return;
    setLoadingEvents(true);

    try {
      const targetSY = normalizeSchoolYear(
        effectiveOfficerSY || schoolYear
      );
      const targetSem = normalizeSemester(semester);

      const data = await callProxy('getOfficerDepartmentEvents', {
        departmentId,
        department_id: departmentId,
        schoolYear: targetSY || undefined,
        school_year: targetSY || undefined,
        semester: targetSem || undefined,
      });

      const payloadObj =
        data?.data && !Array.isArray(data.data) ? data.data : data || {};

      if (
        payloadObj?.hasActiveTerm === false ||
        payloadObj?.termDeactivated === true
      ) {
        setHasActiveAcademicYear(false);
        setActiveAcademicYear('');
      } else {
        const serverActiveSY = normalizeSchoolYear(
          payloadObj?.activeSchoolYear || payloadObj?.active_school_year || ''
        );
        if (serverActiveSY) {
          setHasActiveAcademicYear(true);
          setActiveAcademicYear(serverActiveSY);
        }
      }

      const lockedSY = normalizeSchoolYear(
        assignedOfficerSY ||
          payloadObj?.officerSchoolYear ||
          payloadObj?.officer_school_year ||
          ''
      );
      if (lockedSY) {
        setSchoolYear(lockedSY);
        setSchoolYearOptions([lockedSY]);
      }

      const list = Array.isArray(data) ? data : payloadObj?.events || [];
      setDeptEvents(
        list
          .map((ev) => ({
            ...ev,
            event_status: ev?.event_status ?? ev?.approval_status ?? '',
            approval_status: ev?.event_status ?? ev?.approval_status ?? '',
          }))
          .filter(
            (ev) =>
              !isCompletedStatus(ev.event_status) &&
              Number(ev?.organizing_department_id ?? departmentId) ===
                departmentId
          )
      );
    } catch {
      setDeptEvents([]);
    } finally {
      setLoadingEvents(false);
    }
  }, [
    departmentId,
    assignedOfficerSY,
    effectiveOfficerSY,
    schoolYear,
    semester,
  ]);

  // 2. Fetch Active Department Term Masterlist
  const fetchActiveMasterlist = useCallback(async () => {
    if (!departmentId) return;

    try {
      const targetSY = normalizeSchoolYear(
        effectiveOfficerSY || schoolYear
      );
      const targetSem = normalizeSemester(semester);

      const data = await callProxy('getOfficerMasterlistSnapshot', {
        departmentId,
        department_id: departmentId,
        schoolYear: targetSY || undefined,
        school_year: targetSY || undefined,
        semester: targetSem || undefined,
      });

      const snapshotData =
        data?.data && !Array.isArray(data.data) ? data.data : data || {};

      const excludedIds = new Set(
        (snapshotData?.excludedIds || []).map((id) =>
          String(id).trim().toLowerCase()
        )
      );
      const activeMl = snapshotData?.masterlist || null;
      const entries = Array.isArray(snapshotData?.entries)
        ? snapshotData.entries
        : [];

      if (!activeMl && entries.length === 0) {
        setMasterlistInfo({
          connected: false,
          studentCount: 0,
          updatedLabel: 'No masterlist uploaded',
          entryByStudentId: new Map(),
        });
        return;
      }

      const entryMap = new Map();
      entries.forEach((row) => {
        const id = (row.dwcc_id_number || row.student_number || '').trim();
        if (id && !excludedIds.has(id.toLowerCase())) {
          entryMap.set(id.toLowerCase(), row);
        }
      });

      setMasterlistInfo({
        connected: entryMap.size > 0 || Boolean(activeMl),
        studentCount: entryMap.size,
        updatedLabel: activeMl?.uploaded_at
          ? `Updated ${formatDateShort(activeMl.uploaded_at)}`
          : 'Connected',
        entryByStudentId: entryMap,
      });
    } catch {
      setMasterlistInfo({
        connected: false,
        studentCount: 0,
        updatedLabel: 'No masterlist uploaded',
        entryByStudentId: new Map(),
      });
    }
  }, [departmentId, effectiveOfficerSY, schoolYear, semester]);

  // 3. Fetch Event Registrations & Attendance Logs for Active Event
  const fetchEventAttendanceAndRegs = useCallback(
    async ({ silent = false } = {}) => {
      if (!isAttendanceOpen || !selectedEventId) {
        setRegistrations([]);
        setAttendanceLogs([]);
        setLoadingConsole(false);
        return;
      }

      if (!silent) {
        setLoadingConsole(true);
      }

      try {
        const data = await callProxy('getEventAttendanceAndRegs', {
          eventId: selectedEventId,
          departmentId: departmentId || undefined,
          department_id: departmentId || undefined,
          schoolYear: normalizeSchoolYear(activeSchoolYear) || undefined,
          semester: normalizeSemester(semester) || undefined,
        });

        const payloadObj =
          data?.data && !Array.isArray(data.data) ? data.data : data || {};

        if (payloadObj?.event?.registration_status) {
          setDeptEvents((prev) =>
            prev.map((ev) =>
              ev.event_id === selectedEventId
                ? {
                    ...ev,
                    registration_status: payloadObj.event.registration_status,
                  }
                : ev
            )
          );
        }

        setRegistrations(
          Array.isArray(payloadObj?.registrations)
            ? payloadObj.registrations
            : []
        );

        setAttendanceLogs((prev) => {
          const incoming = Array.isArray(payloadObj?.attendanceLogs)
            ? payloadObj.attendanceLogs
            : [];
          const prevById = new Map(
            prev.map((item) => [String(item.attendance_id), item])
          );

          return incoming.map((item) => {
            const cached = prevById.get(String(item.attendance_id));
            const u = Array.isArray(item?.users) ? item.users[0] : item?.users;
            const idNum = String(
              item?.dwcc_id_number ||
                u?.dwcc_id_number ||
                cached?.dwcc_id_number ||
                ''
            ).trim();
            const mlEntry =
              item?.masterlist_entry ||
              (idNum
                ? masterlistInfo.entryByStudentId.get(idNum.toLowerCase())
                : null) ||
              cached?.masterlist_entry ||
              null;

            const resolvedName =
              String(u?.fullname || '').trim() ||
              String(mlEntry?.full_name || '').trim() ||
              String(item?.fullname || '').trim() ||
              String(cached?.fullname || '').trim() ||
              idNum ||
              'Student';

            return {
              ...cached,
              ...item,
              dwcc_id_number: idNum || '—',
              fullname: resolvedName,
              course_and_year:
                String(
                  mlEntry?.course_and_year ||
                    item?.course_and_year ||
                    cached?.course_and_year ||
                    ''
                ).trim() || 'Enrolled Student',
              masterlist_entry: mlEntry,
            };
          });
        });
      } catch {
        if (!silent) {
          setRegistrations([]);
          setAttendanceLogs([]);
        }
      } finally {
        if (!silent) {
          setLoadingConsole(false);
        }
      }
    },
    [
      isAttendanceOpen,
      selectedEventId,
      departmentId,
      activeSchoolYear,
      semester,
      masterlistInfo.entryByStudentId,
    ]
  );

  useEffect(() => {
    if (!termsLoaded) return;
    fetchDepartmentEvents();
  }, [termsLoaded, fetchDepartmentEvents]);

  useEffect(() => {
    if (!termsLoaded) return;
    fetchActiveMasterlist();
  }, [termsLoaded, fetchActiveMasterlist]);

  useEffect(() => {
    fetchEventAttendanceAndRegs({ silent: false });
  }, [fetchEventAttendanceAndRegs]);

  // 4. Periodic Refresh for Live Console Updates when Attendance view is open
  useEffect(() => {
    if (!isAttendanceOpen || !selectedEventId) return undefined;

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchEventAttendanceAndRegs({ silent: true });
      }
    }, 5000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [isAttendanceOpen, selectedEventId, fetchEventAttendanceAndRegs]);

  // Focus scanner input automatically without scrolling away from Attendance Summary
  useEffect(() => {
    if (
      isAttendanceOpen &&
      !loadingConsole &&
      !isCheckInDisabled &&
      scanInputRef.current
    ) {
      scanInputRef.current.focus({ preventScroll: true });
    }
  }, [isAttendanceOpen, loadingConsole, isCheckInDisabled]);

  // Handle RFID Scan or Manual DWCC ID Check-In
  const handleCheckInSubmit = async (e) => {
    e.preventDefault();
    if (!isSchoolYearActive || isCheckInDisabled || !isEventPublished) return;
    const rawIdentifier = scanInput.trim();
    if (!rawIdentifier || !selectedEventId || !profile?.user_id) return;

    setCheckingIn(true);
    setScanError(null);

    try {
      const rawRes = await callProxy('checkInAttendee', {
        eventId: selectedEventId,
        identifier: rawIdentifier,
        officerId: profile.user_id,
        departmentId,
        audienceScope: activeEvent?.audience_scope || 'Department-Only',
        schoolYear: normalizeSchoolYear(activeSchoolYear) || undefined,
        semester: normalizeSemester(semester) || undefined,
      });

      const result =
        rawRes?.data && !Array.isArray(rawRes.data) ? rawRes.data : rawRes || {};

      if (result?.error) {
        setScanError(result.error);
        if (result.clearInput) {
          setScanInput('');
        }
        return;
      }

      const studentUser = result?.student;
      const insertedLog = result?.attendanceLog;

      const resolvedDwccId = String(
        studentUser?.dwcc_id_number ||
          result?.masterlistMatch?.dwcc_id_number ||
          insertedLog?.dwcc_id_number ||
          rawIdentifier
      ).trim();

      const masterlistMatch =
        result?.masterlistMatch ||
        masterlistInfo.entryByStudentId.get(resolvedDwccId.toLowerCase()) ||
        null;

      const deptObj = Array.isArray(studentUser?.departments)
        ? studentUser.departments[0]
        : studentUser?.departments;

      const courseYearLabel =
        String(masterlistMatch?.course_and_year || '').trim() ||
        String(deptObj?.department_code || '').trim() ||
        'Enrolled Student';

      const displayFullName =
        String(studentUser?.fullname || '').trim() ||
        [studentUser?.first_name, studentUser?.last_name]
          .filter(Boolean)
          .join(' ')
          .trim() ||
        String(masterlistMatch?.full_name || '').trim() ||
        String(insertedLog?.fullname || '').trim() ||
        resolvedDwccId;

      const explicitWalkIn =
        typeof result?.isWalkIn === 'boolean' ? result.isWalkIn : null;

      const candidateLog = {
        ...(insertedLog || {}),
        attendance_id: insertedLog?.attendance_id || `temp-${Date.now()}`,
        event_id: selectedEventId,
        student_id: studentUser?.user_id ?? insertedLog?.student_id ?? null,
        dwcc_id_number: resolvedDwccId,
        fullname: displayFullName,
        course_and_year: courseYearLabel,
        participant_type:
          insertedLog?.participant_type ||
          (explicitWalkIn === true
            ? 'Walk-in Attendee'
            : explicitWalkIn === false
            ? 'Pre-Registered Attendee'
            : 'Walk-in Attendee'),
        check_in_timestamp:
          insertedLog?.check_in_timestamp || new Date().toISOString(),
        masterlist_entry: masterlistMatch,
      };

      const resolvedParticipantType = resolveAttendeeParticipantType(
        candidateLog,
        registrations,
        explicitWalkIn
      );
      const isWalkInCheckIn = resolvedParticipantType === 'Walk-in Attendee';

      setLastCheckInBanner({
        fullName: displayFullName,
        dwccId: resolvedDwccId,
        courseYear: courseYearLabel,
        masterlistStatus: masterlistMatch
          ? 'Masterlist matched'
          : 'Verified account',
        isWalkIn: isWalkInCheckIn,
      });

      const optimisticLog = {
        ...candidateLog,
        participant_type: resolvedParticipantType,
      };

      setAttendanceLogs((prev) => [optimisticLog, ...prev]);
      setScanInput('');
      await fetchEventAttendanceAndRegs({ silent: true });
    } catch (err) {
      setScanError(`Check-in failed: ${err?.message || 'Unknown error'}`);
    } finally {
      setCheckingIn(false);
      if (!isCheckInDisabled) {
        scanInputRef.current?.focus({ preventScroll: true });
      }
    }
  };

  // Officer manual Open / Close Registration toggle (for Published Events table)
  const handleToggleRegistrationStatus = async (targetEvent) => {
    if (!isSchoolYearActive) return;
    if (!targetEvent?.event_id || !profile?.user_id) return;
    if (
      !isPublishedStatus(
        targetEvent?.event_status ?? targetEvent?.approval_status
      )
    ) {
      return;
    }

    const currentlyOpen = isEventRegistrationCurrentlyOpen(targetEvent);
    const nextRegStatus = currentlyOpen ? 'Closed' : 'Open';

    setTogglingRegEventId(targetEvent.event_id);
    setScanError(null);
    setEvalBanner(null);

    try {
      const res = await callProxy('toggleEventRegistrationStatus', {
        eventId: targetEvent.event_id,
        eventTitle: targetEvent.title,
        departmentId,
        officerId: profile.user_id,
        registrationStatus: nextRegStatus,
        registration_status: nextRegStatus,
      });

      const payload = res?.data ?? res ?? {};
      const resolvedRegStatus =
        payload.registrationStatus ||
        payload.registration_status ||
        nextRegStatus;

      setDeptEvents((prev) =>
        prev.map((ev) =>
          ev.event_id === targetEvent.event_id
            ? {
                ...ev,
                registration_status: resolvedRegStatus,
              }
            : ev
        )
      );

      setEvalBanner(
        resolvedRegStatus === 'Open'
          ? `${targetEvent.title}: Event registration is now Open.`
          : `${targetEvent.title}: Event registration is now Closed.`
      );

      if (isAttendanceOpen && selectedEventId === targetEvent.event_id) {
        await fetchEventAttendanceAndRegs({ silent: true });
      }
    } catch (err) {
      setScanError(
        `Could not update registration status: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setTogglingRegEventId('');
    }
  };

  // Toggle Evaluation Unlock / Lock (for Published Events table)
  const handleToggleEvaluations = async (targetEvent) => {
    if (!isSchoolYearActive) return;
    if (!targetEvent?.event_id || !profile?.user_id) return;

    const nextUnlocked = !Boolean(targetEvent.evaluation_unlocked);

    setTogglingEvalEventId(targetEvent.event_id);
    setScanError(null);
    setEvalBanner(null);

    try {
      const res = await callProxy('toggleEventEvaluations', {
        eventId: targetEvent.event_id,
        eventTitle: targetEvent.title,
        departmentId,
        officerId: profile.user_id,
        unlock: nextUnlocked,
      });

      const payload = res?.data ?? res ?? {};
      const resolvedUnlocked =
        typeof payload.evaluationUnlocked === 'boolean'
          ? payload.evaluationUnlocked
          : nextUnlocked;

      setDeptEvents((prev) =>
        prev.map((ev) =>
          ev.event_id === targetEvent.event_id
            ? {
                ...ev,
                evaluation_unlocked: resolvedUnlocked,
              }
            : ev
        )
      );

      setEvalBanner(
        resolvedUnlocked
          ? `${targetEvent.title}: Post-event evaluations unlocked and attendees notified.`
          : `${targetEvent.title}: Post-event evaluations locked.`
      );
    } catch (err) {
      setScanError(
        `Could not update evaluation status: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setTogglingEvalEventId('');
    }
  };

  // Close Event: marks the event Completed and returns to the Published Events table
  const handleCloseEvent = async () => {
    if (!isSchoolYearActive || !activeEvent || !profile?.user_id || !canCloseEvent) {
      return;
    }

    setClosingEvent(true);
    setScanError(null);
    setEvalBanner(null);

    try {
      const res = await callProxy('closeEvent', {
        eventId: activeEvent.event_id,
        eventTitle: activeEvent.title,
        departmentId,
        officerId: profile.user_id,
        eventStatus: 'Completed',
        approvalStatus: 'Completed',
        registrationStatus: 'Closed',
      });

      const payload = res?.data ?? res ?? {};
      const resolvedStatus =
        payload.eventStatus || payload.approvalStatus || 'Completed';

      if (isCompletedStatus(resolvedStatus)) {
        setDeptEvents((prev) =>
          prev.filter((ev) => ev.event_id !== activeEvent.event_id)
        );
        await fetchDepartmentEvents();
        handleBackToEventsTable();
        return;
      }

      setDeptEvents((prev) =>
        prev.map((ev) =>
          ev.event_id === activeEvent.event_id
            ? {
                ...ev,
                event_status: resolvedStatus,
                approval_status: resolvedStatus,
                registration_status: 'Closed',
              }
            : ev
        )
      );
      setEvalBanner('Event registration closed.');
      await fetchDepartmentEvents();
    } catch (err) {
      setScanError(
        `Could not close event: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setClosingEvent(false);
    }
  };

  // Computed KPI Metrics
  const preRegisteredOnlyCount = useMemo(
    () =>
      registrations.filter((r) =>
        PRE_REGISTERED_REG_STATUSES.has(
          String(r?.registration_status || '').trim().toLowerCase()
        )
      ).length,
    [registrations]
  );

  const normalizedAttendanceLogs = useMemo(
    () =>
      attendanceLogs.map((log) => ({
        ...log,
        resolved_participant_type: resolveAttendeeParticipantType(
          log,
          registrations
        ),
      })),
    [attendanceLogs, registrations]
  );

  const checkedInPreRegCount = useMemo(
    () =>
      normalizedAttendanceLogs.filter(
        (a) => a.resolved_participant_type === 'Pre-Registered Attendee'
      ).length,
    [normalizedAttendanceLogs]
  );

  const checkedInWalkInCount = useMemo(
    () =>
      normalizedAttendanceLogs.filter(
        (a) => a.resolved_participant_type === 'Walk-in Attendee'
      ).length,
    [normalizedAttendanceLogs]
  );

  const totalCheckedIn = normalizedAttendanceLogs.length;
  const notYetArrivedCount = Math.max(
    0,
    preRegisteredOnlyCount - checkedInPreRegCount
  );

  const participantCap = activeEvent?.max_registration_limit || 0;
  const capacityPercent =
    participantCap > 0
      ? Math.min(100, Math.round((totalCheckedIn / participantCap) * 100))
      : 0;

  const isRegistrationClosed = useMemo(() => {
    if (!activeEvent) return true;
    const rawRegStatus = String(activeEvent.registration_status || '')
      .trim()
      .toLowerCase();
    if (rawRegStatus === 'closed' || rawRegStatus === 'full') return true;
    if (rawRegStatus === 'open') return false;
    const deadlineDate = parseDeadlineAsDate(activeEvent.registration_deadline);
    if (!deadlineDate) return false;
    return deadlineDate < new Date();
  }, [activeEvent]);

  const registrationBadgeText = useMemo(() => {
    if (!activeEvent) return 'Registration closed';
    const rawRegStatus = String(activeEvent.registration_status || '').trim();
    if (rawRegStatus) return rawRegStatus;
    return isRegistrationClosed ? 'Registration closed' : 'Registration open';
  }, [activeEvent, isRegistrationClosed]);

  const resolvedEventDate = useMemo(() => {
    if (!activeEvent) return 'TBD';
    const dateVal = getEventDateValue(activeEvent);
    return dateVal ? formatDateShort(dateVal) : 'TBD';
  }, [activeEvent]);

  // Filtered Real-Time Attendee Log Rows
  const filteredAttendanceLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return normalizedAttendanceLogs.filter((log) => {
      if (
        statusFilter !== 'all' &&
        log.resolved_participant_type !== statusFilter
      ) {
        return false;
      }
      if (!q) return true;
      const { fullName, dwccId } = resolveAttendeeIdentity(
        log,
        masterlistInfo.entryByStudentId
      );
      return (
        fullName.toLowerCase().includes(q) || dwccId.toLowerCase().includes(q)
      );
    });
  }, [
    normalizedAttendanceLogs,
    statusFilter,
    logSearch,
    masterlistInfo.entryByStudentId,
  ]);

  const latestCheckInTime =
    normalizedAttendanceLogs.length > 0
      ? formatTimePHT(normalizedAttendanceLogs[0].check_in_timestamp)
      : '—';

  const headerSelectors = (
    <div className="flex items-center gap-5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-3.5 py-1.5">
      <div>
        <label
          htmlFor="attendance-sy-select"
          className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
        >
          Academic Year
        </label>
        {effectiveOfficerSY ? (
          <div
            id="attendance-sy-select"
            className="text-xs font-bold text-gray-900 mt-1 pr-2 flex items-center gap-1.5"
          >
            <span>{formatDisplaySY(effectiveOfficerSY)}</span>
            {isSchoolYearActive &&
              effectiveOfficerSY === activeAcademicYear && (
                <span className="text-[10px] font-semibold text-[#1D4B2C]">
                  (Active)
                </span>
              )}
          </div>
        ) : (
          <select
            id="attendance-sy-select"
            value={normalizeSchoolYear(schoolYear)}
            onChange={(e) => handleSchoolYearChange(e.target.value)}
            className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
          >
            <option value="">All Academic Years</option>
            {combinedSchoolYearOptions.map((sy) => (
              <option key={sy} value={sy}>
                {formatDisplaySY(sy)}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="h-6 w-px bg-[#C6DFCF]" />

      <div>
        <label
          htmlFor="attendance-sem-select"
          className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
        >
          Semester
        </label>
        <select
          id="attendance-sem-select"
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
        {/* PAGE HEADER */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 rounded-2xl border border-[#DCE8E0] bg-gradient-to-r from-[#F7FAF8] via-white to-white p-5 sm:p-6 shadow-2xs">
          <div>
            <div className="inline-flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#1D4B2C]" />
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                {departmentName}
              </p>
            </div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
              Attendance &amp; Evaluation Control
            </h1>

            {!isAttendanceOpen ? (
              <p className="text-xs text-gray-500 mt-1.5">
                Manage registration, unlock evaluations, or open live RFID
                check-in for published events in {scopeSummaryLabel}.
              </p>
            ) : loadingEvents ? (
              <p className="text-xs text-gray-400 mt-1.5">
                Loading event details...
              </p>
            ) : !activeEvent ? (
              <p className="text-xs text-gray-500 mt-1.5">
                Selected event ({attendingEventId}) was not found.
              </p>
            ) : (
              <div className="flex items-center gap-2.5 flex-wrap mt-1.5 text-xs text-gray-500">
                <span className="font-bold text-gray-800">
                  {activeEvent.title}
                </span>
                <span>·</span>
                <span className="font-mono">{activeEvent.event_id}</span>
                <span>·</span>
                <span>{resolvedEventDate}</span>
              </div>
            )}
          </div>

          {isAttendanceOpen && (
            <div className="flex flex-col items-start lg:items-end gap-2 shrink-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <button
                  type="button"
                  onClick={handleBackToEventsTable}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#1D4B2C] text-gray-800 text-xs font-bold transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                  <span>Back to Published Events</span>
                </button>

                <button
                  type="button"
                  disabled={!isSchoolYearActive || !activeEvent}
                  onClick={handleOpenRegisteredParticipants}
                  title={
                    !isSchoolYearActive
                      ? 'Actions are disabled because the school year is not active'
                      : activeEvent
                      ? `View registered & pending participants for ${activeEvent.event_id}`
                      : 'Select an event first'
                  }
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[#DCE8E0] bg-[#F2F7F4] hover:bg-[#E1EFE6] text-[#1D4B2C] text-xs font-bold transition-colors disabled:opacity-40 disabled:pointer-events-none disabled:cursor-not-allowed cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  <span>Registered Participants</span>
                  {pendingRegistrationsCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-bold tabular-nums">
                      {pendingRegistrationsCount} pending
                    </span>
                  )}
                </button>

                {isEventPublished ? (
                  <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#F2F7F4] border border-[#DCE8E0] text-[#1D4B2C] text-xs font-semibold">
                    <span className="w-2 h-2 rounded-full bg-[#1D4B2C]" />
                    <span>Event in progress</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#FBF4E4] text-[#8A5D10] border border-[#F1E1BE] text-xs font-semibold">
                    <Lock className="w-3.5 h-3.5" />
                    <span>{activeEventStatus || 'Not Published'}</span>
                  </span>
                )}
              </div>

              <span className="text-[11px] text-gray-400">
                {!isSchoolYearActive
                  ? 'Actions disabled — school year is not active'
                  : !isEventPublished
                  ? 'Attendance disabled until Published'
                  : 'Live check-in console'}
              </span>
            </div>
          )}
        </div>

        {termsLoaded && !isSchoolYearActive && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-900 font-medium flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <span>
              Actions are disabled because the school year is not active. You can
              still view published events, search records, and review
              attendance logs.
            </span>
          </div>
        )}

        {/* TABLE ACTION FEEDBACK BANNERS */}
        {!isAttendanceOpen && scanError && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
            <span>{scanError}</span>
          </div>
        )}

        {!isAttendanceOpen && evalBanner && (
          <div className="rounded-xl border border-[#DCE8E0] bg-[#F2F7F4] px-4 py-3 text-xs font-medium text-[#1D4B2C] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-[#1D4B2C]" />
            <span>{evalBanner}</span>
          </div>
        )}

        {/* VIEW 1: PUBLISHED EVENTS TABLE (VISIBLE INITIALLY) */}
        {!isAttendanceOpen && (
          <section className="rounded-2xl border border-gray-200/90 bg-white shadow-2xs overflow-hidden">
            <div className="p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-100">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold text-gray-900">
                    Published Events
                  </h2>
                  <span className="px-2 py-0.5 rounded-full bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-bold tabular-nums">
                    {publishedEvents.length}
                  </span>
                </div>
                <p className="text-xs text-gray-500 mt-0.5">
                  Published events in {scopeSummaryLabel}. Manage registration,
                  unlock evaluations, or click{' '}
                  <strong className="font-semibold text-gray-700">
                    Attendance
                  </strong>{' '}
                  to open live check-in.
                </p>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={publishedSearch}
                  onChange={(e) => setPublishedSearch(e.target.value)}
                  placeholder="Search published event..."
                  className="h-9 pl-8 pr-3 rounded-xl border border-gray-200 bg-[#FAFDFB] focus:bg-white text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 w-full sm:w-56"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-gray-100 bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400">
                    <th className="py-3.5 px-6">Event</th>
                    <th className="py-3.5 px-4">Date &amp; Venue</th>
                    <th className="py-3.5 px-4">Registration</th>
                    <th className="py-3.5 px-4">Evaluation</th>
                    <th className="py-3.5 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {loadingEvents ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="py-10 px-6 text-center text-gray-400"
                      >
                        Loading published events...
                      </td>
                    </tr>
                  ) : filteredPublishedEvents.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="py-10 px-6 text-center text-gray-400"
                      >
                        {publishedEvents.length === 0
                          ? `No published events found for ${scopeSummaryLabel}.`
                          : 'No published events match your search.'}
                      </td>
                    </tr>
                  ) : (
                    filteredPublishedEvents.map((ev, idx) => {
                      const evDate = getEventDateValue(ev);
                      const evVenue = getEventVenueLabel(ev);
                      const regStatus = String(
                        ev?.registration_status || 'Open'
                      ).trim();
                      const rowRegOpen = isEventRegistrationCurrentlyOpen(ev);
                      const rowEvalUnlocked = Boolean(ev?.evaluation_unlocked);
                      const isRowRegBusy = togglingRegEventId === ev.event_id;
                      const isRowEvalBusy = togglingEvalEventId === ev.event_id;

                      return (
                        <tr
                          key={ev.event_id}
                          className={`${
                            idx % 2 === 1 ? 'bg-[#FAFDFB]/60' : 'bg-white'
                          } hover:bg-[#F7FAF8] transition-colors`}
                        >
                          <td className="py-3.5 px-6">
                            <span className="font-bold text-gray-900">
                              {ev.title}
                            </span>
                            <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                              {ev.event_id} ·{' '}
                              {ev.audience_scope || 'Department-Only'}
                            </p>
                          </td>

                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="flex items-center gap-1.5 text-gray-700 font-medium">
                              <Calendar className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                              <span>
                                {evDate ? formatDateShort(evDate) : 'TBD'}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] text-gray-500 mt-0.5">
                              <MapPin className="w-3 h-3 text-gray-400 shrink-0" />
                              <span>{evVenue}</span>
                            </div>
                          </td>

                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-semibold ${
                                regStatus.toLowerCase() === 'open'
                                  ? 'bg-[#E1EFE6] text-[#1D4B2C]'
                                  : 'bg-gray-100 text-gray-600'
                              }`}
                            >
                              {regStatus}
                            </span>
                          </td>

                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold ${
                                rowEvalUnlocked
                                  ? 'bg-[#E1EFE6] text-[#1D4B2C]'
                                  : 'bg-gray-100 text-gray-600'
                              }`}
                            >
                              {rowEvalUnlocked ? (
                                <>
                                  <Unlock className="w-3 h-3" />
                                  <span>Unlocked</span>
                                </>
                              ) : (
                                <>
                                  <Lock className="w-3 h-3" />
                                  <span>Locked</span>
                                </>
                              )}
                            </span>
                          </td>

                          <td className="py-3.5 px-6 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-2 flex-wrap">
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleRegistrationStatus(ev)
                                }
                                disabled={!isSchoolYearActive || isRowRegBusy}
                                title={
                                  !isSchoolYearActive
                                    ? 'Actions are disabled because the school year is not active'
                                    : rowRegOpen
                                    ? 'Close student registration'
                                    : 'Open student registration'
                                }
                                className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none disabled:cursor-not-allowed ${
                                  rowRegOpen
                                    ? 'border-gray-200 bg-white text-gray-800 hover:bg-[#F7FAF8] hover:border-[#1D4B2C]'
                                    : 'border-[#C6DFCF] bg-[#F2F7F4] text-[#1D4B2C] hover:bg-[#E1EFE6]'
                                }`}
                              >
                                <span>
                                  {isRowRegBusy
                                    ? 'Updating...'
                                    : rowRegOpen
                                    ? 'Close registration'
                                    : 'Open registration'}
                                </span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleToggleEvaluations(ev)}
                                disabled={!isSchoolYearActive || isRowEvalBusy}
                                title={
                                  !isSchoolYearActive
                                    ? 'Actions are disabled because the school year is not active'
                                    : rowEvalUnlocked
                                    ? 'Lock student evaluations'
                                    : 'Unlock student evaluations'
                                }
                                className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none disabled:cursor-not-allowed ${
                                  rowEvalUnlocked
                                    ? 'border-[#1D4B2C] bg-[#1D4B2C] text-white hover:bg-[#153921]'
                                    : 'border-gray-200 bg-white text-gray-800 hover:bg-[#F7FAF8] hover:border-[#1D4B2C]'
                                }`}
                              >
                                {rowEvalUnlocked ? (
                                  <>
                                    <Unlock className="w-3.5 h-3.5" />
                                    <span>
                                      {isRowEvalBusy
                                        ? 'Updating...'
                                        : 'Evaluations unlocked'}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <Lock className="w-3.5 h-3.5 text-gray-600" />
                                    <span>
                                      {isRowEvalBusy
                                        ? 'Unlocking...'
                                        : 'Unlock evaluations'}
                                    </span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                disabled={!isSchoolYearActive}
                                onClick={() => handleAttendEvent(ev.event_id)}
                                title={
                                  !isSchoolYearActive
                                    ? 'Actions are disabled because the school year is not active'
                                    : 'Open live attendance check-in'
                                }
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-40 disabled:pointer-events-none disabled:cursor-not-allowed cursor-pointer"
                              >
                                <span>Attendance</span>
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* VIEW 2: ATTENDANCE SECTION (APPEARS WHEN ATTENDANCE IS CLICKED) */}
        {isAttendanceOpen && (
          <>
            {/* KPI SUMMARY SECTION */}
            <section
              ref={summarySectionRef}
              id="attendance-summary"
              className="space-y-3 scroll-mt-6"
            >
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-gray-400">
                  Attendance Summary
                </h2>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* KPI 1: Total Pre-Registered Participants */}
                <div className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs flex flex-col justify-between gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-xs font-semibold text-gray-600">
                      Total Pre-Registered Participants
                    </p>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${
                        isRegistrationClosed
                          ? 'bg-gray-100 text-gray-600'
                          : 'bg-[#E1EFE6] text-[#1D4B2C]'
                      }`}
                    >
                      {registrationBadgeText}
                    </span>
                  </div>

                  <div className="flex items-baseline gap-2.5">
                    <span className="text-4xl font-extrabold tracking-tight text-gray-900 tabular-nums">
                      {loadingConsole
                        ? '—'
                        : preRegisteredOnlyCount.toLocaleString()}
                    </span>
                    <span className="text-xs text-gray-400 tabular-nums">
                      of{' '}
                      {participantCap ? participantCap.toLocaleString() : '∞'}{' '}
                      participant cap
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-xs tabular-nums">
                    <span className="font-bold text-[#1D4B2C]">
                      {loadingConsole ? '—' : checkedInPreRegCount} checked in
                    </span>
                    <span className="text-gray-300">·</span>
                    <span className="text-gray-500">
                      {loadingConsole ? '—' : notYetArrivedCount} not yet
                      arrived
                    </span>
                  </div>
                </div>

                {/* KPI 2: Total Checked-In Attendees */}
                <div className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs flex flex-col justify-between gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-xs font-semibold text-gray-600">
                      Total Checked-In Attendees
                    </p>
                    <span className="text-[11px] font-medium text-gray-400 tabular-nums">
                      {participantCap > 0
                        ? `${capacityPercent}% of cap`
                        : 'Live count'}
                    </span>
                  </div>

                  <div className="flex items-baseline gap-2.5">
                    <span className="text-4xl font-extrabold tracking-tight text-gray-900 tabular-nums">
                      {loadingConsole ? '—' : totalCheckedIn.toLocaleString()}
                    </span>
                    <span className="text-xs text-gray-400 tabular-nums">
                      {checkedInPreRegCount} pre-registered ·{' '}
                      {checkedInWalkInCount} walk-in
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 tabular-nums">
                      <span className="font-bold text-[#1D4B2C]">
                        {checkedInWalkInCount} walk-ins recorded
                      </span>
                      <span className="text-gray-300">·</span>
                      <span className="text-gray-500">
                        Last scan: {latestCheckInTime}
                      </span>
                    </div>

                    {participantCap > 0 && (
                      <div className="w-24 h-1.5 rounded-full bg-gray-100 overflow-hidden shrink-0">
                        <div
                          className="h-full rounded-full bg-[#1D4B2C] transition-all duration-300"
                          style={{ width: `${capacityPercent}%` }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </section>

            {/* LIVE RFID CHECK-IN CONSOLE */}
            <section
              ref={consoleSectionRef}
              className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-gray-100">
                <div>
                  <h2 className="text-base font-bold text-gray-900">
                    Live RFID Check-In Console
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Tap student RFID card on USB reader or enter DWCC ID number
                    and press Enter.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-wrap">
                  <button
                    type="button"
                    onClick={handleCloseEvent}
                    disabled={closingEvent || !canCloseEvent}
                    title={
                      !isSchoolYearActive
                        ? 'Actions are disabled because the school year is not active'
                        : !activeEvent
                        ? 'Select an event first'
                        : !isEventPublished
                        ? `Event must be Published before closing (current: ${activeEventStatus})`
                        : 'Mark event as Completed and close live check-in'
                    }
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 transition-colors shrink-0 cursor-pointer disabled:opacity-45 disabled:pointer-events-none disabled:cursor-not-allowed"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-amber-800" />
                    <span>
                      {closingEvent ? 'Closing event...' : 'Close event'}
                    </span>
                  </button>
                </div>
              </div>

              {!loadingEvents && !activeEvent && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-center gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    Event {attendingEventId} was not found or is already
                    completed. Click{' '}
                    <button
                      type="button"
                      onClick={handleBackToEventsTable}
                      className="font-bold underline cursor-pointer"
                    >
                      Back to Published Events
                    </button>{' '}
                    to choose another event.
                  </span>
                </div>
              )}

              {activeEvent && (!isSchoolYearActive || !isEventPublished) && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-center gap-2.5">
                  <Lock className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    {!isSchoolYearActive
                      ? 'Attendance check-in is disabled because the school year is not active.'
                      : (
                          <>
                            Attendance check-in is disabled because{' '}
                            <span className="font-bold">
                              {activeEvent.title}
                            </span>{' '}
                            is currently{' '}
                            <span className="font-semibold">
                              {activeEventStatus}
                            </span>
                            . Publish the event first to enable live check-in.
                          </>
                        )}
                  </span>
                </div>
              )}

              <form
                onSubmit={handleCheckInSubmit}
                className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
              >
                <div className="relative flex-1">
                  <input
                    ref={scanInputRef}
                    type="text"
                    value={scanInput}
                    onChange={(e) => setScanInput(e.target.value)}
                    disabled={isCheckInDisabled || checkingIn}
                    placeholder={
                      !isSchoolYearActive
                        ? 'School year is not active — check-in disabled...'
                        : !isEventPublished
                        ? 'Publish event to enable check-in...'
                        : 'Scan RFID tag or type DWCC ID (e.g., 2023-00142)...'
                    }
                    className="w-full h-12 pl-4 pr-11 rounded-xl border border-gray-200 bg-[#FAFDFB] focus:bg-white text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[#1D4B2C]/15 focus:border-[#1D4B2C] disabled:bg-gray-50 disabled:border-gray-200 disabled:text-gray-400"
                  />
                  <CornerDownLeft className="w-4 h-4 text-gray-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>

                <button
                  type="submit"
                  disabled={
                    isCheckInDisabled || checkingIn || !scanInput.trim()
                  }
                  className="h-12 px-6 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] disabled:bg-gray-200 disabled:text-gray-400 text-white text-sm font-semibold transition-colors shrink-0 cursor-pointer disabled:cursor-not-allowed"
                >
                  {checkingIn ? 'Checking in...' : 'Check in'}
                </button>
              </form>

              {scanError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                  <span>{scanError}</span>
                </div>
              )}

              {lastCheckInBanner && (
                <div className="rounded-xl border border-[#DCE8E0] bg-[#F2F7F4] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="w-5 h-5 text-[#1D4B2C] shrink-0" />
                    <div className="flex items-center gap-2 flex-wrap text-sm">
                      <span className="font-bold text-gray-900">
                        {lastCheckInBanner.fullName}
                      </span>
                      <span className="text-xs font-mono text-gray-500">
                        {lastCheckInBanner.dwccId}
                      </span>
                      <span className="text-xs text-gray-500">
                        · {lastCheckInBanner.courseYear}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    <span className="px-2.5 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                      {lastCheckInBanner.masterlistStatus}
                    </span>
                    <span
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                        lastCheckInBanner.isWalkIn
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-[#E1EFE6] text-[#1D4B2C]'
                      }`}
                    >
                      {lastCheckInBanner.isWalkIn
                        ? 'Walk-in attendee'
                        : 'Pre-registered'}
                    </span>
                  </div>
                </div>
              )}

              {/* MASTERLIST FOOTER ROW */}
              <div className="pt-4 border-t border-gray-100 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-center gap-2.5 text-xs text-gray-500 flex-wrap">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      masterlistInfo.connected
                        ? 'bg-[#1D4B2C]'
                        : 'bg-gray-300'
                    }`}
                  />
                  <span>
                    Masterlist ({scopeSummaryLabel}):{' '}
                    <strong className="font-semibold text-gray-700 tabular-nums">
                      {masterlistInfo.studentCount.toLocaleString()} students
                    </strong>
                  </span>
                  <span>·</span>
                  <span>{masterlistInfo.updatedLabel}</span>
                </div>
              </div>

              {evalBanner && (
                <div className="rounded-xl border border-[#DCE8E0] bg-[#F2F7F4] px-4 py-2.5 text-xs font-medium text-[#1D4B2C]">
                  {evalBanner}
                </div>
              )}
            </section>

            {/* REAL-TIME ATTENDEE LOG */}
            <section className="rounded-2xl border border-gray-200/90 bg-white shadow-2xs overflow-hidden">
              <div className="p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-100">
                <div>
                  <h2 className="text-base font-bold text-gray-900">
                    Real-Time Attendee Log
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Live check-in stream for{' '}
                    {activeEvent?.title || 'selected event'} (
                    {scopeSummaryLabel}). Most recent arrivals appear first.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-wrap">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={logSearch}
                      onChange={(e) => setLogSearch(e.target.value)}
                      placeholder="Search name or ID..."
                      className="h-9 pl-8 pr-3 rounded-xl border border-gray-200 bg-[#FAFDFB] focus:bg-white text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 w-full sm:w-48"
                    />
                  </div>

                  <div className="relative flex items-center">
                    <Filter className="w-3.5 h-3.5 text-gray-500 absolute left-3 pointer-events-none" />
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                      className="h-9 pl-8 pr-7 rounded-xl border border-gray-200 bg-[#FAFDFB] focus:bg-white text-xs font-medium text-gray-700 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 cursor-pointer appearance-none"
                    >
                      <option value="all">All statuses</option>
                      <option value="Pre-Registered Attendee">
                        Pre-registered
                      </option>
                      <option value="Walk-in Attendee">Walk-in attendee</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-gray-100 bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400">
                      <th className="py-3.5 px-6">Student</th>
                      <th className="py-3.5 px-4">DWCC ID</th>
                      <th className="py-3.5 px-4">Course &amp; Year</th>
                      <th className="py-3.5 px-4">Status</th>
                      <th className="py-3.5 px-6 text-right">
                        <span className="inline-flex items-center justify-end gap-1 text-[#1D4B2C] font-bold">
                          <span>Check-in time</span>
                          <ArrowDown className="w-3 h-3" />
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-xs">
                    {loadingConsole ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-10 px-6 text-center text-gray-400"
                        >
                          Loading attendance log...
                        </td>
                      </tr>
                    ) : filteredAttendanceLogs.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-10 px-6 text-center text-gray-400"
                        >
                          {attendanceLogs.length === 0
                            ? 'No attendees checked in yet. Scan an RFID tag or enter a DWCC ID above.'
                            : 'No matching attendee records found for the current filter.'}
                        </td>
                      </tr>
                    ) : (
                      filteredAttendanceLogs.map((log, idx) => {
                        const { fullName, dwccId, courseAndYear } =
                          resolveAttendeeIdentity(
                            log,
                            masterlistInfo.entryByStudentId
                          );
                        const isWalkIn =
                          log.resolved_participant_type === 'Walk-in Attendee';

                        return (
                          <tr
                            key={log.attendance_id}
                            className={`${
                              idx % 2 === 1 ? 'bg-[#FAFDFB]/60' : 'bg-white'
                            } hover:bg-[#F7FAF8] transition-colors`}
                          >
                            <td className="py-3.5 px-6 font-bold text-gray-900 whitespace-nowrap">
                              {fullName}
                            </td>
                            <td className="py-3.5 px-4 font-mono text-gray-600 whitespace-nowrap">
                              {dwccId}
                            </td>
                            <td className="py-3.5 px-4 text-gray-600 whitespace-nowrap">
                              {courseAndYear}
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-semibold ${
                                  isWalkIn
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-[#E1EFE6] text-[#1D4B2C]'
                                }`}
                              >
                                {isWalkIn
                                  ? 'Walk-in attendee'
                                  : 'Pre-registered'}
                              </span>
                            </td>
                            <td className="py-3.5 px-6 text-right font-mono text-gray-700 whitespace-nowrap tabular-nums">
                              {formatTimePHT(log.check_in_timestamp)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    </SidebarLayout>
  );
}