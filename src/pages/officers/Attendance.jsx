import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  CornerDownLeft,
  Search,
  ArrowDown,
  Filter,
  Lock,
  Unlock,
  AlertTriangle,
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

export default function Attendance() {
  const { profile } = useAuth();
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
  const [unlockingEval, setUnlockingEval] = useState(false);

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
  }, []);

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    setSemester(String(val || '').trim());
    setStatusFilter('all');
    setLastCheckInBanner(null);
    setScanError(null);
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

  const normalizedApprovalStatus = String(activeEvent?.approval_status || '')
    .trim()
    .toLowerCase();

  const isEventPublished = Boolean(
    activeEvent && isPublishedStatus(activeEvent.approval_status)
  );

  const isEventCompleted = useMemo(() => {
    if (!activeEvent) return false;
    return (
      Boolean(activeEvent.evaluation_unlocked) ||
      normalizedApprovalStatus === 'completed'
    );
  }, [activeEvent, normalizedApprovalStatus]);

  // Attendance and event actions are disabled unless the event status is "Published" and not completed
  const areActionsDisabled =
    !activeEvent || !isEventPublished || isEventCompleted;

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

      const excludedIds = new Set(
        (data?.excludedIds || []).map((id) => String(id).trim().toLowerCase())
      );
      const activeMl = data?.masterlist || null;
      const entries = Array.isArray(data?.entries) ? data.entries : [];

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

        setRegistrations(
          Array.isArray(data?.registrations) ? data.registrations : []
        );
        setAttendanceLogs(
          Array.isArray(data?.attendanceLogs) ? data.attendanceLogs : []
        );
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
    [selectedEventId, schoolYear, semester]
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
    if (!loadingConsole && !areActionsDisabled && scanInputRef.current) {
      scanInputRef.current.focus();
    }
  }, [loadingConsole, areActionsDisabled]);

  // Handle RFID Scan or Manual DWCC ID Check-In
  const handleCheckInSubmit = async (e) => {
    e.preventDefault();
    if (areActionsDisabled || !isEventPublished) return;
    const rawIdentifier = scanInput.trim();
    if (!rawIdentifier || !selectedEventId || !profile?.user_id) return;

    setCheckingIn(true);
    setScanError(null);

    try {
      const result = await callProxy('checkInAttendee', {
        eventId: selectedEventId,
        identifier: rawIdentifier,
        officerId: profile.user_id,
        departmentId: profile.department_id,
        audienceScope: activeEvent?.audience_scope || 'Open to All DWCC',
        schoolYear: normalizeSchoolYear(schoolYear) || undefined,
        semester: String(semester || '').trim() || undefined,
      });

      if (result?.error) {
        setScanError(result.error);
        if (result.clearInput) {
          setScanInput('');
        }
        return;
      }

      const studentUser = result?.student;
      const masterlistMatch =
        result?.masterlistMatch ||
        masterlistInfo.entryByStudentId.get(
          (studentUser?.dwcc_id_number || '').trim().toLowerCase()
        );

      const deptObj = Array.isArray(studentUser?.departments)
        ? studentUser.departments[0]
        : studentUser?.departments;

      const courseYearLabel =
        masterlistMatch?.course_and_year ||
        deptObj?.department_code ||
        'Enrolled Student';

      setLastCheckInBanner({
        fullName: `${studentUser?.first_name || ''} ${
          studentUser?.last_name || ''
        }`.trim(),
        dwccId: studentUser?.dwcc_id_number || rawIdentifier,
        courseYear: courseYearLabel,
        masterlistStatus: masterlistMatch
          ? 'Masterlist matched'
          : 'Verified account',
        isWalkIn: Boolean(result?.isWalkIn),
      });

      setScanInput('');
      await fetchEventAttendanceAndRegs({ silent: true });
    } catch (err) {
      setScanError(`Check-in failed: ${err?.message || 'Unknown error'}`);
    } finally {
      setCheckingIn(false);
      if (!areActionsDisabled) {
        scanInputRef.current?.focus();
      }
    }
  };

  // Finish Event, Mark as Completed & Unlock Evaluations
  const handleUnlockEvaluations = async () => {
    if (!activeEvent || !profile?.user_id || areActionsDisabled || !isEventPublished) {
      return;
    }

    setUnlockingEval(true);
    setScanError(null);

    try {
      await callProxy('unlockEventEvaluations', {
        eventId: activeEvent.event_id,
        eventTitle: activeEvent.title,
        officerId: profile.user_id,
        markCompleted: true,
      });

      setDeptEvents((prev) =>
        prev.map((ev) =>
          ev.event_id === activeEvent.event_id
            ? {
                ...ev,
                evaluation_unlocked: true,
                approval_status: 'Completed',
              }
            : ev
        )
      );

      await fetchDepartmentEvents();
    } catch (err) {
      setScanError(
        `Could not unlock evaluations: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setUnlockingEval(false);
    }
  };

  // Computed KPI Metrics
  const preRegisteredOnlyCount = useMemo(
    () =>
      registrations.filter((r) => r.registration_status === 'Registered')
        .length,
    [registrations]
  );

  const checkedInPreRegCount = useMemo(
    () =>
      attendanceLogs.filter(
        (a) => a.participant_type === 'Pre-Registered Attendee'
      ).length,
    [attendanceLogs]
  );

  const checkedInWalkInCount = useMemo(
    () =>
      attendanceLogs.filter((a) => a.participant_type === 'Walk-in Attendee')
        .length,
    [attendanceLogs]
  );

  const totalCheckedIn = attendanceLogs.length;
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
    return attendanceLogs.filter((log) => {
      if (statusFilter !== 'all' && log.participant_type !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const u = Array.isArray(log.users) ? log.users[0] : log.users;
      const fullName = `${u?.first_name || ''} ${
        u?.last_name || ''
      }`.toLowerCase();
      const dwccId = (u?.dwcc_id_number || '').toLowerCase();
      return fullName.includes(q) || dwccId.includes(q);
    });
  }, [attendanceLogs, statusFilter, logSearch]);

  const latestCheckInTime =
    attendanceLogs.length > 0
      ? formatTimePHT(attendanceLogs[0].check_in_timestamp)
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

      <button
        type="button"
        className="relative p-2 rounded-xl text-gray-500 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] transition-colors ml-2"
        aria-label="Notifications"
      >
        <Bell className="w-4 h-4" />
      </button>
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

          <div className="flex flex-col items-start md:items-end gap-1.5 shrink-0">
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
                {checkedInPreRegCount} checked in
              </span>
              <span className="text-gray-300">·</span>
              <span className="text-gray-400">
                {notYetArrivedCount} not yet arrived
              </span>
            </div>
          </div>

          {/* KPI 2: Checked-In Count */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs flex flex-col justify-between gap-4">
            <div className="flex items-start justify-between gap-3">
              <p className="text-xs font-semibold text-gray-600">
                Checked-In Count
              </p>
              <span className="text-xs font-bold text-[#1D4B2C]">
                {participantCap > 0
                  ? `${capacityPercent}% of event capacity`
                  : `${totalCheckedIn} total attendees`}
              </span>
            </div>

            <div className="flex items-baseline gap-3">
              <span className="text-4xl font-extrabold tracking-tight text-gray-900">
                {loadingConsole ? '—' : totalCheckedIn.toLocaleString()}
              </span>
              <span className="text-xs text-gray-500">
                {checkedInPreRegCount} pre-registered{' '}
                <span className="text-gray-300 mx-1">+</span>{' '}
                {checkedInWalkInCount} walk-ins
              </span>
            </div>

            {/* Capacity Progress Bar */}
            <div className="w-full h-1.5 rounded-full bg-gray-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#1D4B2C] transition-all duration-300"
                style={{
                  width: `${
                    participantCap > 0
                      ? capacityPercent
                      : totalCheckedIn > 0
                      ? 100
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        </div>

        {/* MIDDLE SECTION: LIVE CHECK-IN (LEFT) + EVENT CONTROL (RIGHT) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Live Check-In Console (8 Cols) */}
          <section className="lg:col-span-8 rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-gray-900">
                  Live Check-In
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  {isEventCompleted
                    ? 'This event is completed. Check-in actions are disabled.'
                    : !isEventPublished
                    ? `Attendance is disabled while event status is "${activeEvent?.approval_status || 'Not Published'}".`
                    : 'Tap an RFID card or type a student ID to check in.'}
                </p>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold shrink-0 ${
                  areActionsDisabled
                    ? 'bg-gray-100 text-gray-500'
                    : 'bg-[#E1EFE6]/80 text-[#1D4B2C]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    areActionsDisabled ? 'bg-gray-400' : 'bg-[#1D4B2C]'
                  }`}
                />
                <span>
                  {isEventCompleted
                    ? 'Completed'
                    : !isEventPublished
                    ? 'Disabled'
                    : 'Reader ready'}
                </span>
              </span>
            </div>

            <form onSubmit={handleCheckInSubmit} className="space-y-2.5">
              <label className="block text-xs font-semibold text-gray-800">
                Scan RFID / Manual DWCC ID Entry
              </label>

              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  ref={scanInputRef}
                  type="text"
                  disabled={areActionsDisabled || checkingIn}
                  value={scanInput}
                  onChange={(e) => setScanInput(e.target.value)}
                  placeholder={
                    isEventCompleted
                      ? 'Event completed — check-in disabled'
                      : !isEventPublished
                      ? 'Attendance disabled until event status is Published'
                      : 'Scan a card or enter DWCC ID'
                  }
                  className="flex-1 px-4 py-3 rounded-xl border-2 border-[#1D4B2C] text-sm font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[#1D4B2C]/20 disabled:opacity-50 disabled:cursor-not-allowed"
                />

                <button
                  type="submit"
                  disabled={
                    areActionsDisabled || !scanInput.trim() || checkingIn
                  }
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                >
                  <span>{checkingIn ? 'Checking in...' : 'Check In'}</span>
                  <CornerDownLeft className="w-3.5 h-3.5" />
                </button>
              </div>

              <p className="text-[11px] text-gray-400">
                Walk-ins are verified against the imported department masterlist.
              </p>
            </form>

            {scanError && (
              <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{scanError}</span>
              </div>
            )}

            {lastCheckInBanner && (
              <div className="px-4 py-3.5 rounded-xl bg-[#E1EFE6]/70 border border-[#C6DFCF] flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-[#1D4B2C] shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#1D4B2C] truncate">
                      Check-in confirmed · {lastCheckInBanner.fullName}
                    </p>
                    <p className="text-[11px] text-[#1D4B2C]/80 mt-0.5 truncate">
                      {lastCheckInBanner.dwccId} ·{' '}
                      {lastCheckInBanner.courseYear} ·{' '}
                      {lastCheckInBanner.masterlistStatus}
                    </p>
                  </div>
                </div>

                {lastCheckInBanner.isWalkIn ? (
                  <span className="px-2.5 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200/80 text-[11px] font-semibold shrink-0">
                    Walk-In
                  </span>
                ) : (
                  <span className="px-2.5 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF] text-[11px] font-semibold shrink-0">
                    Pre-Registered
                  </span>
                )}
              </div>
            )}
          </section>

          {/* Event Control Card (4 Cols) */}
          <section className="lg:col-span-4 rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <h2 className="text-base font-bold text-gray-900">
                Event Control
              </h2>

              {isEventCompleted ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                  <Unlock className="w-3 h-3" />
                  <span>Completed · Evaluations unlocked</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200/70 text-[11px] font-semibold">
                  <Lock className="w-3 h-3" />
                  <span>Evaluations locked</span>
                </span>
              )}

              <p className="text-xs text-gray-600 leading-relaxed pt-1">
                {isEventCompleted
                  ? 'Event is marked as completed and evaluations are live for attendees.'
                  : !isEventPublished
                  ? 'Event must be Published before attendance or evaluations can be managed.'
                  : 'Keep evaluations hidden while your event is in progress.'}
              </p>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={areActionsDisabled || unlockingEval}
                onClick={handleUnlockEvaluations}
                className="w-full py-3 px-4 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-bold leading-snug text-center transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {unlockingEval
                  ? 'Completing & Unlocking...'
                  : isEventCompleted
                  ? 'Event Completed · Evaluations Live'
                  : 'Finish Event & Unlock Evaluations'}
              </button>

              <p className="text-[11px] text-gray-400 leading-relaxed">
                Marks the event as completed, ends check-in, and unlocks evaluations.
              </p>
            </div>
          </section>
        </div>

        {/* REAL-TIME ATTENDEE LOG TABLE */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Real-Time Attendee Log
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Latest check-ins appear first. All times are in PHT.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E1EFE6]/80 text-[#1D4B2C] text-[11px] font-semibold shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-[#1D4B2C]" />
                <span>
                  {isEventCompleted
                    ? 'Completed'
                    : isEventPublished
                    ? 'Live'
                    : 'Disabled'}
                </span>
              </span>

              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  disabled={areActionsDisabled}
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Search name or School ID"
                  className="w-full pl-8 pr-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C] disabled:opacity-50 disabled:cursor-not-allowed"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAFDFB] text-[11px] font-semibold text-gray-500 border-y border-gray-100">
                  <th className="py-3 px-4">Student Name</th>
                  <th className="py-3 px-3">School ID</th>
                  <th className="py-3 px-3">
                    <span className="inline-flex items-center gap-1">
                      Check-In Time
                      <ArrowDown className="w-3 h-3 text-gray-400" />
                    </span>
                  </th>
                  <th className="py-3 px-4">
                    <div className="inline-flex items-center gap-1.5">
                      <span>Status</span>
                      <Filter className="w-3 h-3 text-gray-400" />
                      <select
                        disabled={areActionsDisabled}
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value)}
                        className="ml-1 text-[11px] font-semibold text-gray-600 bg-transparent focus:outline-none cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                        aria-label="Filter by attendee status"
                      >
                        <option value="all">(All)</option>
                        <option value="Pre-Registered Attendee">
                          Pre-Registered
                        </option>
                        <option value="Walk-in Attendee">Walk-In</option>
                      </select>
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {loadingConsole ? (
                  <tr>
                    <td colSpan="4" className="py-8 text-center text-gray-400">
                      Loading live attendance log...
                    </td>
                  </tr>
                ) : !isEventPublished && !isEventCompleted ? (
                  <tr>
                    <td colSpan="4" className="py-8 text-center text-gray-400">
                      Attendance is disabled because this event is not Published yet.
                    </td>
                  </tr>
                ) : filteredAttendanceLogs.length === 0 ? (
                  <tr>
                    <td colSpan="4" className="py-8 text-center text-gray-400">
                      No check-ins recorded yet for this event. Scan an RFID card or enter a DWCC ID above to begin.
                    </td>
                  </tr>
                ) : (
                  filteredAttendanceLogs.map((row, idx) => {
                    const u = Array.isArray(row.users)
                      ? row.users[0]
                      : row.users;
                    const fullName = u
                      ? `${u.first_name} ${u.last_name}`
                      : `Student #${row.student_id}`;
                    const isWalkIn =
                      row.participant_type === 'Walk-in Attendee';

                    return (
                      <tr
                        key={row.attendance_id}
                        className={
                          idx === 0
                            ? 'bg-[#E1EFE6]/45 transition-colors'
                            : 'hover:bg-[#F7FAF8] transition-colors'
                        }
                      >
                        <td className="py-3.5 px-4 font-bold text-gray-900">
                          {fullName}
                        </td>
                        <td className="py-3.5 px-3 font-mono text-gray-600">
                          {u?.dwcc_id_number || '—'}
                        </td>
                        <td className="py-3.5 px-3 font-mono text-gray-600 whitespace-nowrap">
                          {formatTimePHT(row.check_in_timestamp)}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {isWalkIn ? (
                            <span className="inline-flex items-center px-3 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200/70 text-[11px] font-semibold">
                              Walk-In
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-3 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                              Pre-Registered
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-gray-400">
            <span>
              Showing {filteredAttendanceLogs.length} of {totalCheckedIn}{' '}
              {totalCheckedIn === 1 ? 'attendee' : 'attendees'}
            </span>
            <span>Auto-updating · Last check-in {latestCheckInTime}</span>
          </div>
        </section>

        {/* BOTTOM MASTERLIST CONNECTION FOOTER */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 text-[11px]">
          <div className="flex items-center gap-1.5 font-semibold text-[#1D4B2C]">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>
              {masterlistInfo.connected
                ? 'Department masterlist connected'
                : 'No department masterlist connected for this term'}
            </span>
          </div>

          <span className="text-gray-400">
            {masterlistInfo.studentCount.toLocaleString()} students ·{' '}
            {scopeSummaryLabel} · {masterlistInfo.updatedLabel}
          </span>
        </div>
      </div>
    </SidebarLayout>
  );
}