import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  CornerDownLeft,
  Search,
  ArrowDown,
  Filter,
  Lock,
  Unlock,
  AlertTriangle,
  Users,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester', 'Summer'];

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

function resolveSemesterFromRecord(rowSem, dateStr) {
  const explicit = String(rowSem || '').trim();
  if (explicit) return explicit;

  if (!dateStr) return '';
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const month = Number(match[2]);
    if (month >= 8 && month <= 12) return '1st Semester';
    if (month >= 1 && month <= 5) return '2nd Semester';
    return 'Summer';
  }
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return '';
  const month = dt.getMonth() + 1;
  if (month >= 8 && month <= 12) return '1st Semester';
  if (month >= 1 && month <= 5) return '2nd Semester';
  return 'Summer';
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

const normalizeSemester = (sem) => String(sem || '').trim().toLowerCase();

function matchesSelectedTerm(ev, selectedSY, selectedSem) {
  const targetSY = normalizeSchoolYear(selectedSY);
  const targetSem = normalizeSemester(selectedSem);

  if (!targetSY && !targetSem) return true;

  const anchorDate =
    ev?.facility_clearances?.[0]?.event_date ||
    ev?.event_date ||
    ev?.registration_deadline ||
    ev?.created_at ||
    '';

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
    normalizeSemester(rawSem) ||
    normalizeSemester(resolveSemesterFromRecord('', anchorDate));

  if (targetSY && cleanSY && cleanSY !== targetSY) return false;
  if (targetSem && cleanSem && cleanSem !== targetSem) return false;

  return true;
}

const PUBLISHED_STATUSES = new Set(['published']);

function isPublishedStatus(status) {
  return PUBLISHED_STATUSES.has(String(status || '').trim().toLowerCase());
}

const PRE_REGISTERED_REG_STATUSES = new Set([
  'registered',
  'walk-in pre-added',
]);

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
  const scanInputRef = useRef(null);
  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);

  // Academic term options and active top selection
  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [schoolYearOptions, setSchoolYearOptions] = useState(() =>
    readSharedSchoolYears()
  );
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);
  const [termsLoaded, setTermsLoaded] = useState(false);

  // Department Events & Active Event State
  const [deptEvents, setDeptEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState('');
  const [loadingEvents, setLoadingEvents] = useState(true);

  // Live Event Attendance, Registrations, Users & Masterlist Data
  const [registrations, setRegistrations] = useState([]);
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [masterlistInfo, setMasterlistInfo] = useState({
    connected: false,
    studentCount: 0,
    updatedLabel: 'No masterlist uploaded',
    entryByStudentId: new Map(),
  });
  const [loadingConsole, setLoadingConsole] = useState(true);

  // Live Check-In Input & Feedback State
  const [scanInput, setScanInput] = useState('');
  const [checkingIn, setCheckingIn] = useState(false);
  const [lastCheckInBanner, setLastCheckInBanner] = useState(null);
  const [scanError, setScanError] = useState(null);

  // Event Control State
  const [togglingEval, setTogglingEval] = useState(false);
  const [evalBanner, setEvalBanner] = useState(null);

  // Real-Time Attendee Log Search & Filter State
  const [logSearch, setLogSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'Pre-Registered Attendee' | 'Walk-in Attendee'

  const departmentName =
    profile?.departments?.department_name || 'Department Workspace';

  const handleSchoolYearChange = useCallback((val) => {
    userSelectedSYRef.current = true;
    setSchoolYear(normalizeSchoolYear(val));
    setStatusFilter('all');
    setLastCheckInBanner(null);
    setScanError(null);
    setEvalBanner(null);
  }, []);

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    setSemester(String(val || '').trim());
    setStatusFilter('all');
    setLastCheckInBanner(null);
    setScanError(null);
    setEvalBanner(null);
  }, []);

  const scopeSummaryLabel = useMemo(() => {
    const syPart = schoolYear
      ? formatDisplaySY(schoolYear)
      : 'All School Years';
    const semPart = semester || 'All Semesters';
    return `${syPart} · ${semPart}`;
  }, [schoolYear, semester]);

  // Filter events by selected school year & semester for dropdown and active selection
  const filteredTermEvents = useMemo(
    () => deptEvents.filter((ev) => matchesSelectedTerm(ev, schoolYear, semester)),
    [deptEvents, schoolYear, semester]
  );

  const combinedSchoolYearOptions = useMemo(() => {
    const derivedFromEvents = deptEvents
      .map((ev) =>
        normalizeSchoolYear(
          ev?.school_year ||
            getSchoolYearFromDate(
              ev?.facility_clearances?.[0]?.event_date ||
                ev?.event_date ||
                ev?.registration_deadline ||
                ev?.created_at
            )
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
  }, [schoolYearOptions, deptEvents]);

  const combinedSemesterOptions = useMemo(() => {
    const derivedFromEvents = deptEvents
      .map((ev) =>
        resolveSemesterFromRecord(
          ev?.semester,
          ev?.facility_clearances?.[0]?.event_date ||
            ev?.event_date ||
            ev?.registration_deadline ||
            ev?.created_at
        )
      )
      .filter(Boolean);

    return Array.from(
      new Set([...DEFAULT_SEMESTERS, ...semesterOptions, ...derivedFromEvents])
    );
  }, [semesterOptions, deptEvents]);

  const activeEvent = useMemo(
    () =>
      filteredTermEvents.find((e) => e.event_id === selectedEventId) || null,
    [filteredTermEvents, selectedEventId]
  );

  const registeredParticipantsUrl = useMemo(() => {
    if (!activeEvent?.event_id) return '';
    const params = new URLSearchParams({
      eventId: String(activeEvent.event_id),
    });
    if (normalizeSchoolYear(schoolYear)) {
      params.set('sy', normalizeSchoolYear(schoolYear));
    }
    if (String(semester || '').trim()) {
      params.set('sem', String(semester || '').trim());
    }
    return `/officers/attendance/registered-participants?${params.toString()}`;
  }, [activeEvent?.event_id, schoolYear, semester]);

  const handleOpenRegisteredParticipants = useCallback(() => {
    if (!registeredParticipantsUrl) return;
    navigate(registeredParticipantsUrl);
  }, [navigate, registeredParticipantsUrl]);

  const pendingRegistrationsCount = useMemo(
    () =>
      registrations.filter((r) =>
        String(r?.registration_status || '')
          .toLowerCase()
          .includes('pending')
      ).length,
    [registrations]
  );

  const normalizedApprovalStatus = String(activeEvent?.approval_status || '')
    .trim()
    .toLowerCase();

  const isEventPublished = Boolean(
    activeEvent && isPublishedStatus(activeEvent.approval_status)
  );

  const isEvaluationUnlocked = Boolean(activeEvent?.evaluation_unlocked);

  const isEventCompleted = useMemo(() => {
    if (!activeEvent) return false;
    return isEvaluationUnlocked || normalizedApprovalStatus === 'completed';
  }, [activeEvent, isEvaluationUnlocked, normalizedApprovalStatus]);

  // Live RFID check-in is active only when event is "Published" and not yet completed
  const isCheckInDisabled =
    !activeEvent || !isEventPublished || isEventCompleted;

  // Evaluation toggle is allowed whenever the event is either "Published" or "Completed"
  const canToggleEvaluation = Boolean(
    activeEvent && (isEventPublished || isEventCompleted)
  );

  useEffect(() => {
    let active = true;

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId: profile?.department_id ?? 0,
        });
        const termData = res?.data || res || {};
        const years = Array.isArray(termData.schoolYears)
          ? termData.schoolYears.map(normalizeSchoolYear).filter(Boolean)
          : [];
        const sems = Array.isArray(termData.semesters)
          ? termData.semesters.map((s) => String(s || '').trim()).filter(Boolean)
          : [];

        if (!active) return;
        setSchoolYearOptions((prev) =>
          Array.from(
            new Set([...years, ...prev, ...readSharedSchoolYears()])
          ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        );
        if (sems.length > 0) {
          setSemesterOptions(
            Array.from(new Set([...DEFAULT_SEMESTERS, ...sems]))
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
        setSchoolYearOptions((prev) =>
          Array.from(
            new Set([...prev, ...readSharedSchoolYears()])
          ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        );
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicTerms();
    return () => {
      active = false;
    };
  }, [profile?.department_id]);

  // 1. Fetch Department Events (prefer Published events first)
  const fetchDepartmentEvents = useCallback(async () => {
    if (!profile?.department_id) return;
    setLoadingEvents(true);

    try {
      const targetSY = normalizeSchoolYear(schoolYear);
      const targetSem = String(semester || '').trim();

      const data = await callProxy('getOfficerDepartmentEvents', {
        departmentId: profile.department_id,
        department_id: profile.department_id,
        schoolYear: targetSY || undefined,
        school_year: targetSY || undefined,
        semester: targetSem || undefined,
      });
      const list = Array.isArray(data) ? data : data?.events || [];
      setDeptEvents(list);
    } catch {
      setDeptEvents([]);
    } finally {
      setLoadingEvents(false);
    }
  }, [profile?.department_id, schoolYear, semester]);

  // Keep selectedEventId synced with term-filtered events
  useEffect(() => {
    if (filteredTermEvents.length === 0) {
      setSelectedEventId('');
      return;
    }

    setSelectedEventId((prev) => {
      if (prev && filteredTermEvents.some((item) => item.event_id === prev)) {
        return prev;
      }
      const published = filteredTermEvents.find((item) =>
        isPublishedStatus(item.approval_status)
      );
      return (published || filteredTermEvents[0]).event_id;
    });
  }, [filteredTermEvents]);

  // 2. Fetch Active Term Masterlist (`masterlists` + `masterlist_entries`, excluding Advisers/Admins)
  const fetchActiveMasterlist = useCallback(async () => {
    if (!profile?.department_id) return;

    try {
      const targetSY = normalizeSchoolYear(schoolYear);
      const targetSem = String(semester || '').trim();

      const data = await callProxy('getOfficerMasterlistSnapshot', {
        departmentId: profile.department_id,
        department_id: profile.department_id,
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
  }, [profile?.department_id, schoolYear, semester]);

  // 3. Fetch Event Registrations & Attendance Logs for Active Event
  const fetchEventAttendanceAndRegs = useCallback(
    async ({ silent = false } = {}) => {
      if (!selectedEventId) {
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
          schoolYear: normalizeSchoolYear(schoolYear) || undefined,
          semester: String(semester || '').trim() || undefined,
        });

        const payloadObj =
          data?.data && !Array.isArray(data.data) ? data.data : data || {};

        setRegistrations(
          Array.isArray(payloadObj?.registrations) ? payloadObj.registrations : []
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
    [selectedEventId, schoolYear, semester, masterlistInfo.entryByStudentId]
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

  // 4. Periodic Refresh for Live Console Updates
  useEffect(() => {
    if (!selectedEventId) return undefined;

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchEventAttendanceAndRegs({ silent: true });
      }
    }, 5000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [selectedEventId, fetchEventAttendanceAndRegs]);

  // Focus scanner input automatically when console loads and event is published
  useEffect(() => {
    if (!loadingConsole && !isCheckInDisabled && scanInputRef.current) {
      scanInputRef.current.focus();
    }
  }, [loadingConsole, isCheckInDisabled]);

  // Handle RFID Scan or Manual DWCC ID Check-In
  const handleCheckInSubmit = async (e) => {
    e.preventDefault();
    if (isCheckInDisabled || !isEventPublished) return;
    const rawIdentifier = scanInput.trim();
    if (!rawIdentifier || !selectedEventId || !profile?.user_id) return;

    setCheckingIn(true);
    setScanError(null);

    try {
      const rawRes = await callProxy('checkInAttendee', {
        eventId: selectedEventId,
        identifier: rawIdentifier,
        officerId: profile.user_id,
        departmentId: profile.department_id,
        audienceScope: activeEvent?.audience_scope || 'Open to All DWCC',
        schoolYear: normalizeSchoolYear(schoolYear) || undefined,
        semester: String(semester || '').trim() || undefined,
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
        scanInputRef.current?.focus();
      }
    }
  };

  // Toggle Evaluation Unlock / Lock (marks Published event as Completed on first unlock)
  const handleToggleEvaluations = async () => {
    if (!activeEvent || !profile?.user_id || !canToggleEvaluation) {
      return;
    }

    const nextUnlocked = !isEvaluationUnlocked;

    setTogglingEval(true);
    setScanError(null);
    setEvalBanner(null);

    try {
      const res = await callProxy('toggleEventEvaluations', {
        eventId: activeEvent.event_id,
        eventTitle: activeEvent.title,
        officerId: profile.user_id,
        unlock: nextUnlocked,
        markCompleted: nextUnlocked,
      });

      const payload = res?.data ?? res ?? {};
      const resolvedUnlocked =
        typeof payload.evaluationUnlocked === 'boolean'
          ? payload.evaluationUnlocked
          : nextUnlocked;
      const resolvedStatus =
        payload.approvalStatus ||
        (nextUnlocked ? 'Completed' : activeEvent.approval_status);

      setDeptEvents((prev) =>
        prev.map((ev) =>
          ev.event_id === activeEvent.event_id
            ? {
                ...ev,
                evaluation_unlocked: resolvedUnlocked,
                approval_status: resolvedStatus,
              }
            : ev
        )
      );

      setEvalBanner(
        resolvedUnlocked
          ? 'Post-event evaluations unlocked and attendees notified.'
          : 'Post-event evaluations locked.'
      );

      await fetchDepartmentEvents();
    } catch (err) {
      setScanError(
        `Could not update evaluation status: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setTogglingEval(false);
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
    if (!activeEvent?.registration_deadline) return false;
    return new Date(activeEvent.registration_deadline) < new Date();
  }, [activeEvent?.registration_deadline]);

  const resolvedEventDate = useMemo(() => {
    if (!activeEvent) return 'TBD';
    const clearances = activeEvent.facility_clearances || [];
    const approved = clearances.find((c) => c.clearance_status === 'Approved');
    const first = approved || clearances[0];
    if (first?.event_date) return formatDateShort(first.event_date);
    if (activeEvent.registration_deadline) {
      return formatDateShort(activeEvent.registration_deadline);
    }
    return 'TBD';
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
    <div className="flex items-center gap-6">
      <div>
        <p className="text-[10px] font-medium text-gray-400 leading-none">
          School Year
        </p>
        <select
          value={normalizeSchoolYear(schoolYear)}
          onChange={(e) => handleSchoolYearChange(e.target.value)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
        >
          <option value="">All School Years</option>
          {combinedSchoolYearOptions.map((sy) => (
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
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
              {departmentName}
            </p>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
              Attendance &amp; Evaluation Control
            </h1>

            {loadingEvents ? (
              <p className="text-xs text-gray-400 mt-1.5">
                Loading active event...
              </p>
            ) : filteredTermEvents.length === 0 ? (
              <p className="text-xs text-gray-500 mt-1.5">
                No events found for {scopeSummaryLabel}.
              </p>
            ) : (
              <div className="flex items-center gap-2.5 flex-wrap mt-1.5 text-xs text-gray-500">
                <span className="font-bold text-gray-800">
                  {activeEvent?.title}
                </span>
                <span>·</span>
                <span className="font-mono">{activeEvent?.event_id}</span>
                <span>·</span>
                <span>{resolvedEventDate}</span>

                {filteredTermEvents.length > 0 && (
                  <select
                    value={selectedEventId}
                    onChange={(e) => {
                      setSelectedEventId(e.target.value);
                      setLastCheckInBanner(null);
                      setScanError(null);
                      setEvalBanner(null);
                    }}
                    className="ml-2 px-2.5 py-1 rounded-lg border border-gray-200 bg-white text-[11px] font-semibold text-gray-700 focus:outline-none focus:border-[#1D4B2C]"
                  >
                    {filteredTermEvents.map((ev) => (
                      <option key={ev.event_id} value={ev.event_id}>
                        {ev.event_id} · {ev.title} ({ev.approval_status})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col items-start md:items-end gap-2 shrink-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                disabled={!activeEvent}
                onClick={handleOpenRegisteredParticipants}
                title={
                  activeEvent
                    ? `View registered & pending participants for ${activeEvent.event_id}`
                    : 'Select an event first'
                }
                className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl border border-[#C6DFCF] bg-[#F2F7F4] hover:bg-[#E1EFE6] text-[#1D4B2C] text-xs font-bold transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span>Registered Participants</span>
                {pendingRegistrationsCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-bold">
                    {pendingRegistrationsCount} pending
                  </span>
                )}
              </button>

              {isEventCompleted ? (
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#E1EFE6] text-[#1D4B2C] text-xs font-semibold">
                  <span className="w-2 h-2 rounded-full bg-[#1D4B2C]" />
                  <span>Event completed</span>
                </span>
              ) : isEventPublished ? (
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#E1EFE6] text-[#1D4B2C] text-xs font-semibold">
                  <span className="w-2 h-2 rounded-full bg-[#1D4B2C]" />
                  <span>Event in progress</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200/70 text-xs font-semibold">
                  <Lock className="w-3.5 h-3.5" />
                  <span>{activeEvent?.approval_status || 'Not Published'}</span>
                </span>
              )}
            </div>

            <span className="text-[11px] text-gray-400">
              {isEventCompleted
                ? 'Check-in closed'
                : !isEventPublished
                ? 'Attendance disabled until Published'
                : 'Live check-in console'}
            </span>
          </div>
        </div>

        {/* TOP 2 KPI SUMMARY CARDS */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* KPI 1: Total Pre-Registered Participants */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs flex flex-col justify-between gap-4">
            <div className="flex items-start justify-between gap-3">
              <p className="text-xs font-semibold text-gray-600">
                Total Pre-Registered Participants
              </p>
              <span className="px-2.5 py-1 rounded-md bg-gray-100 text-gray-600 text-[11px] font-semibold">
                {isRegistrationClosed || isEventCompleted
                  ? 'Registration closed'
                  : 'Registration open'}
              </span>
            </div>

            <div className="flex items-baseline gap-2.5">
              <span className="text-4xl font-extrabold tracking-tight text-gray-900">
                {loadingConsole ? '—' : preRegisteredOnlyCount.toLocaleString()}
              </span>
              <span className="text-xs text-gray-400">
                of {participantCap ? participantCap.toLocaleString() : '∞'}{' '}
                participant cap
              </span>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold text-[#1D4B2C]">
                {loadingConsole ? '—' : checkedInPreRegCount} checked in
              </span>
              <span className="text-gray-300">·</span>
              <span className="text-gray-500">
                {loadingConsole ? '—' : notYetArrivedCount} not yet arrived
              </span>
            </div>
          </div>

          {/* KPI 2: Total Checked-In Attendees */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs flex flex-col justify-between gap-4">
            <div className="flex items-start justify-between gap-3">
              <p className="text-xs font-semibold text-gray-600">
                Total Checked-In Attendees
              </p>
              <span className="text-[11px] font-medium text-gray-400">
                {participantCap > 0
                  ? `${capacityPercent}% of cap`
                  : 'Live count'}
              </span>
            </div>

            <div className="flex items-baseline gap-2.5">
              <span className="text-4xl font-extrabold tracking-tight text-gray-900">
                {loadingConsole ? '—' : totalCheckedIn.toLocaleString()}
              </span>
              <span className="text-xs text-gray-400">
                {checkedInPreRegCount} pre-registered · {checkedInWalkInCount}{' '}
                walk-in
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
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

        {/* LIVE RFID CHECK-IN CONSOLE */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 sm:p-7 shadow-2xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Live RFID Check-In Console
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Tap student RFID card on USB reader or enter DWCC ID number and
                press Enter.
              </p>
            </div>
            <span className="text-xs font-medium text-gray-400">
              Auto-submits on scan
            </span>
          </div>

          {!loadingEvents && !activeEvent && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                No events found for {scopeSummaryLabel}. Select another school
                year or semester, or create and publish an event first.
              </span>
            </div>
          )}

          {activeEvent && !isEventPublished && !isEventCompleted && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-center gap-2.5">
              <Lock className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                Attendance check-in is disabled because{' '}
                <span className="font-bold">{activeEvent.title}</span> is
                currently{' '}
                <span className="font-semibold">
                  {activeEvent.approval_status}
                </span>
                . Publish the event first to enable live check-in.
              </span>
            </div>
          )}

          {activeEvent && isEventCompleted && (
            <div className="rounded-xl border border-[#C6DFCF] bg-[#F2F7F4] px-4 py-3 text-xs text-[#1D4B2C] flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[#1D4B2C] shrink-0" />
              <span>
                This event is marked as{' '}
                <span className="font-bold">Completed</span>. Live attendance
                check-in is closed, and post-event evaluations are{' '}
                <span className="font-bold">
                  {isEvaluationUnlocked ? 'unlocked' : 'locked'}
                </span>
                .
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
                  isEventCompleted
                    ? 'Event completed — check-in closed'
                    : !isEventPublished
                    ? 'Publish event to enable check-in...'
                    : 'Scan RFID tag or type DWCC ID (e.g., 2023-00142)...'
                }
                className="w-full h-12 pl-4 pr-11 rounded-xl border border-[#8BB89A] bg-white text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[#1D4B2C]/20 focus:border-[#1D4B2C] disabled:bg-gray-50 disabled:border-gray-200 disabled:text-gray-400"
              />
              <CornerDownLeft className="w-4 h-4 text-gray-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>

            <button
              type="submit"
              disabled={
                isCheckInDisabled || checkingIn || !scanInput.trim()
              }
              className="h-12 px-6 rounded-xl bg-[#1D4B2C] hover:bg-[#163B22] disabled:bg-gray-200 disabled:text-gray-400 text-white text-sm font-semibold transition-colors shrink-0 cursor-pointer disabled:cursor-not-allowed"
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
            <div className="rounded-xl border border-[#C6DFCF] bg-[#F2F7F4] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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

          {/* MASTERLIST & EVALUATION CONTROL FOOTER ROW */}
          <div className="pt-4 border-t border-gray-100 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 text-xs text-gray-500 flex-wrap">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  masterlistInfo.connected ? 'bg-[#1D4B2C]' : 'bg-gray-300'
                }`}
              />
              <span>
                Masterlist ({scopeSummaryLabel}):{' '}
                <strong className="font-semibold text-gray-700">
                  {masterlistInfo.studentCount.toLocaleString()} students
                </strong>
              </span>
              <span>·</span>
              <span>{masterlistInfo.updatedLabel}</span>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <span className="text-xs text-gray-500">
                {!activeEvent
                  ? 'Select an event to manage evaluations'
                  : !canToggleEvaluation
                  ? `Evaluations locked while event is ${activeEvent.approval_status}`
                  : isEvaluationUnlocked
                  ? 'Evaluations unlocked — students may submit feedback'
                  : isEventCompleted
                  ? 'Event completed — evaluations currently locked'
                  : 'Unlocking marks event Completed and opens evaluations'}
              </span>

              <button
                type="button"
                onClick={handleToggleEvaluations}
                disabled={togglingEval || !canToggleEvaluation}
                className={`inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border transition-colors shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  isEvaluationUnlocked
                    ? 'border-[#1D4B2C] bg-[#1D4B2C] text-white hover:bg-[#163B22]'
                    : 'border-gray-200 bg-white text-gray-800 hover:bg-gray-50'
                }`}
              >
                {isEvaluationUnlocked ? (
                  <>
                    <Unlock className="w-3.5 h-3.5" />
                    <span>
                      {togglingEval ? 'Updating...' : 'Evaluations unlocked'}
                    </span>
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5 text-gray-600" />
                    <span>
                      {togglingEval
                        ? 'Unlocking...'
                        : 'Unlock evaluations'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>

          {evalBanner && (
            <div className="rounded-xl border border-[#C6DFCF] bg-[#F2F7F4] px-4 py-2.5 text-xs font-medium text-[#1D4B2C]">
              {evalBanner}
            </div>
          )}
        </section>

        {/* REAL-TIME ATTENDEE LOG */}
        <section className="rounded-2xl border border-gray-200/90 bg-white shadow-2xs overflow-hidden">
          <div className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-100">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Real-Time Attendee Log
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Live check-in stream for {activeEvent?.title || 'selected event'}{' '}
                ({scopeSummaryLabel}). Most recent arrivals appear first.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Search name or ID..."
                  className="h-9 pl-8 pr-3 rounded-lg border border-gray-200 bg-white text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C] w-full sm:w-48"
                />
              </div>

              <div className="relative flex items-center">
                <Filter className="w-3.5 h-3.5 text-gray-500 absolute left-3 pointer-events-none" />
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-9 pl-8 pr-7 rounded-lg border border-gray-200 bg-white text-xs font-medium text-gray-700 focus:outline-none focus:border-[#1D4B2C] cursor-pointer appearance-none"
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
                <tr className="border-b border-gray-100 bg-gray-50/50 text-[11px] font-semibold text-gray-400">
                  <th className="py-3 px-6">Student</th>
                  <th className="py-3 px-4">DWCC ID</th>
                  <th className="py-3 px-4">Course &amp; Year</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">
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
                  filteredAttendanceLogs.map((log) => {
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
                        className="hover:bg-gray-50/70 transition-colors"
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
                            {isWalkIn ? 'Walk-in attendee' : 'Pre-registered'}
                          </span>
                        </td>
                        <td className="py-3.5 px-6 text-right font-mono text-gray-700 whitespace-nowrap">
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
      </div>
    </SidebarLayout>
  );
}