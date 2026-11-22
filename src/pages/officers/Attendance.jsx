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
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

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

const normalizeSchoolYear = (sy) =>
  String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();

export default function Attendance() {
  const { profile } = useAuth();
  const scanInputRef = useRef(null);

  // Header Academic Term State
  const [schoolYear, setSchoolYear] = useState('2026-2027');
  const [semester, setSemester] = useState('1st Semester');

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

  const activeEvent = useMemo(
    () => deptEvents.find((e) => e.event_id === selectedEventId) || null,
    [deptEvents, selectedEventId]
  );

  // 1. Fetch Department Events (prefer Approved events first)
  const fetchDepartmentEvents = useCallback(async () => {
    if (!profile?.department_id) return;
    setLoadingEvents(true);

    const { data } = await supabase
      .from('events')
      .select(`
        event_id,
        title,
        audience_scope,
        max_registration_limit,
        registration_deadline,
        approval_status,
        evaluation_unlocked,
        created_at,
        facility_clearances (
          clearance_id,
          event_date,
          start_time,
          end_time,
          clearance_status
        )
      `)
      .eq('organizing_department_id', profile.department_id)
      .not('approval_status', 'in', '("Cancelled","Declined")')
      .order('created_at', { ascending: false });

    const list = data || [];
    setDeptEvents(list);

    if (list.length > 0) {
      setSelectedEventId((prev) => {
        if (prev && list.some((item) => item.event_id === prev)) return prev;
        const approved = list.find((item) => item.approval_status === 'Approved');
        return (approved || list[0]).event_id;
      });
    }

    setLoadingEvents(false);
  }, [profile?.department_id]);

  // 2. Fetch Active Term Masterlist (`masterlists` + `masterlist_entries`, excluding Advisers/Admins)
  const fetchActiveMasterlist = useCallback(async () => {
    if (!profile?.department_id) return;

    // Fetch non-student IDs (Advisers / Admins) to exclude
    const { data: nonStudentUsers } = await supabase
      .from('users')
      .select('dwcc_id_number, roles!inner ( role_name )')
      .eq('department_id', profile.department_id);

    const excludedIds = new Set();
    (nonStudentUsers || []).forEach((u) => {
      const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
      const roleName = (roleObj?.role_name || '').toLowerCase();
      if (
        (roleName.includes('adviser') || roleName.includes('admin')) &&
        u.dwcc_id_number
      ) {
        excludedIds.add(u.dwcc_id_number.trim().toLowerCase());
      }
    });

    const targetSY = normalizeSchoolYear(schoolYear);
    const { data: lists } = await supabase
      .from('masterlists')
      .select('masterlist_id, school_year, semester, is_active, uploaded_at')
      .eq('department_id', profile.department_id)
      .eq('semester', semester)
      .order('uploaded_at', { ascending: false });

    const matching = (lists || []).filter(
      (m) => normalizeSchoolYear(m.school_year) === targetSY
    );

    if (matching.length === 0) {
      setMasterlistInfo({
        connected: false,
        studentCount: 0,
        updatedLabel: 'No masterlist uploaded',
        entryByStudentId: new Map(),
      });
      return;
    }

    const activeMl = matching.find((m) => m.is_active) || matching[0];
    const { data: entries } = await supabase
      .from('masterlist_entries')
      .select('entry_id, dwcc_id_number, full_name, course_and_year')
      .eq('masterlist_id', activeMl.masterlist_id);

    const entryMap = new Map();
    (entries || []).forEach((row) => {
      const id = (row.dwcc_id_number || '').trim();
      if (id && !excludedIds.has(id.toLowerCase())) {
        entryMap.set(id.toLowerCase(), row);
      }
    });

    setMasterlistInfo({
      connected: true,
      studentCount: entryMap.size,
      updatedLabel: activeMl.uploaded_at
        ? `Updated ${formatDateShort(activeMl.uploaded_at)}`
        : 'Connected',
      entryByStudentId: entryMap,
    });
  }, [profile?.department_id, schoolYear, semester]);

  // 3. Fetch Event Registrations & Attendance Logs for Active Event
  const fetchEventAttendanceAndRegs = useCallback(async () => {
    if (!selectedEventId) {
      setRegistrations([]);
      setAttendanceLogs([]);
      setLoadingConsole(false);
      return;
    }

    setLoadingConsole(true);

    const [{ data: regData }, { data: attData }] = await Promise.all([
      supabase
        .from('event_registrations')
        .select('registration_id, student_id, registration_status, registration_timestamp')
        .eq('event_id', selectedEventId)
        .in('registration_status', ['Registered', 'Walk-In Pre-Added']),
      supabase
        .from('attendance_logs')
        .select(`
          attendance_id,
          event_id,
          student_id,
          check_in_timestamp,
          participant_type,
          users!attendance_logs_student_id_fkey (
            user_id,
            dwcc_id_number,
            first_name,
            last_name,
            department_id,
            departments ( department_code )
          )
        `)
        .eq('event_id', selectedEventId)
        .order('check_in_timestamp', { ascending: false }),
    ]);

    setRegistrations(regData || []);
    setAttendanceLogs(attData || []);
    setLoadingConsole(false);
  }, [selectedEventId]);

  useEffect(() => {
    fetchDepartmentEvents();
  }, [fetchDepartmentEvents]);

  useEffect(() => {
    fetchActiveMasterlist();
  }, [fetchActiveMasterlist]);

  useEffect(() => {
    fetchEventAttendanceAndRegs();
  }, [fetchEventAttendanceAndRegs]);

  // 4. Real-Time Subscription to `attendance_logs` for Live Console Updates
  useEffect(() => {
    if (!selectedEventId) return undefined;

    const channel = supabase
      .channel(`attendance-live-${selectedEventId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'attendance_logs',
          filter: `event_id=eq.${selectedEventId}`,
        },
        () => {
          fetchEventAttendanceAndRegs();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedEventId, fetchEventAttendanceAndRegs]);

  // Focus scanner input automatically when console loads
  useEffect(() => {
    if (!loadingConsole && scanInputRef.current) {
      scanInputRef.current.focus();
    }
  }, [loadingConsole]);

  // Handle RFID Scan or Manual DWCC ID Check-In
  const handleCheckInSubmit = async (e) => {
    e.preventDefault();
    const rawIdentifier = scanInput.trim();
    if (!rawIdentifier || !selectedEventId || !profile?.user_id) return;

    setCheckingIn(true);
    setScanError(null);

    try {
      // Lookup student by `dwcc_id_number` OR `rfid_tag_uid` in `public.users`
      const { data: matchedUsers, error: userErr } = await supabase
        .from('users')
        .select(`
          user_id,
          dwcc_id_number,
          rfid_tag_uid,
          first_name,
          last_name,
          department_id,
          account_status,
          departments ( department_code ),
          roles!inner ( role_name )
        `)
        .or(
          `dwcc_id_number.ilike.${rawIdentifier},rfid_tag_uid.ilike.${rawIdentifier}`
        )
        .limit(5);

      if (userErr) throw userErr;

      // Exclude Advisers and Admins from student attendance
      const studentUser = (matchedUsers || []).find((u) => {
        const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
        const roleName = (roleObj?.role_name || '').toLowerCase();
        return !roleName.includes('adviser') && !roleName.includes('admin');
      });

      if (!studentUser) {
        setScanError(
          `No registered student account found for "${rawIdentifier}". Ensure the student has an active OmnEvent account.`
        );
        setCheckingIn(false);
        return;
      }

      if (studentUser.account_status !== 'Active') {
        setScanError(
          `${studentUser.first_name} ${studentUser.last_name}'s account is currently ${studentUser.account_status}.`
        );
        setCheckingIn(false);
        return;
      }

      // Check if already checked in
      const alreadyCheckedIn = attendanceLogs.some(
        (log) => log.student_id === studentUser.user_id
      );
      if (alreadyCheckedIn) {
        setScanError(
          `${studentUser.first_name} ${studentUser.last_name} (${studentUser.dwcc_id_number}) is already checked in.`
        );
        setScanInput('');
        setCheckingIn(false);
        return;
      }

      // Check if student pre-registered in `event_registrations`
      const existingReg = registrations.find(
        (r) => r.student_id === studentUser.user_id
      );

      const masterlistMatch = masterlistInfo.entryByStudentId.get(
        (studentUser.dwcc_id_number || '').trim().toLowerCase()
      );

      // For Department Exclusive events, verify masterlist or department membership for walk-ins
      if (
        !existingReg &&
        activeEvent?.audience_scope === 'Department Exclusive' &&
        !masterlistMatch &&
        studentUser.department_id !== profile.department_id
      ) {
        setScanError(
          `${studentUser.first_name} ${studentUser.last_name} (${studentUser.dwcc_id_number}) is not in the imported department masterlist for this Department-Only event.`
        );
        setCheckingIn(false);
        return;
      }

      const participantType = existingReg
        ? 'Pre-Registered Attendee'
        : 'Walk-in Attendee';

      // Insert into `public.attendance_logs`
      const { error: attInsertErr } = await supabase
        .from('attendance_logs')
        .insert({
          event_id: selectedEventId,
          student_id: studentUser.user_id,
          participant_type: participantType,
          verified_by_officer_id: profile.user_id,
        });

      if (attInsertErr) throw attInsertErr;

      // Also record Walk-In Pre-Added in `event_registrations` if not pre-registered
      if (!existingReg) {
        await supabase.from('event_registrations').insert({
          event_id: selectedEventId,
          student_id: studentUser.user_id,
          registration_status: 'Walk-In Pre-Added',
        });
      }

      const deptObj = Array.isArray(studentUser.departments)
        ? studentUser.departments[0]
        : studentUser.departments;

      const courseYearLabel =
        masterlistMatch?.course_and_year ||
        deptObj?.department_code ||
        'Enrolled Student';

      setLastCheckInBanner({
        fullName: `${studentUser.first_name} ${studentUser.last_name}`,
        dwccId: studentUser.dwcc_id_number,
        courseYear: courseYearLabel,
        masterlistStatus: masterlistMatch
          ? 'Masterlist matched'
          : 'Verified account',
        isWalkIn: !existingReg,
      });

      setScanInput('');
      await fetchEventAttendanceAndRegs();
    } catch (err) {
      setScanError(`Check-in failed: ${err.message}`);
    } finally {
      setCheckingIn(false);
      scanInputRef.current?.focus();
    }
  };

  // Finish Event & Unlock Evaluations
  const handleUnlockEvaluations = async () => {
    if (!activeEvent || !profile?.user_id || activeEvent.evaluation_unlocked) {
      return;
    }

    setUnlockingEval(true);
    setScanError(null);

    try {
      const { error } = await supabase
        .from('events')
        .update({ evaluation_unlocked: true })
        .eq('event_id', activeEvent.event_id);

      if (error) throw error;

      await supabase.from('audit_logs').insert({
        user_id: profile.user_id,
        action_performed: `EVALUATIONS_UNLOCKED|${activeEvent.event_id}|${activeEvent.title}`,
      });

      await fetchDepartmentEvents();
    } catch (err) {
      setScanError(`Could not unlock evaluations: ${err.message}`);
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
      const fullName = `${u?.first_name || ''} ${u?.last_name || ''}`.toLowerCase();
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
          value={schoolYear}
          onChange={(e) => setSchoolYear(e.target.value)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
        >
          <option value="2026-2027">2026 – 2027</option>
          <option value="2025-2026">2025 – 2026</option>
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
          <option value="1st Semester">1st Semester</option>
          <option value="2nd Semester">2nd Semester</option>
          <option value="Summer">Summer</option>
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
              Attendance & Evaluation Control
            </h1>

            {loadingEvents ? (
              <p className="text-xs text-gray-400 mt-1.5">
                Loading active event...
              </p>
            ) : !activeEvent ? (
              <p className="text-xs text-gray-500 mt-1.5">
                No active events found for your department yet.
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

                {deptEvents.length > 1 && (
                  <select
                    value={selectedEventId}
                    onChange={(e) => {
                      setSelectedEventId(e.target.value);
                      setLastCheckInBanner(null);
                      setScanError(null);
                    }}
                    className="ml-2 px-2.5 py-1 rounded-lg border border-gray-200 bg-white text-[11px] font-semibold text-gray-700 focus:outline-none focus:border-[#1D4B2C]"
                  >
                    {deptEvents.map((ev) => (
                      <option key={ev.event_id} value={ev.event_id}>
                        Switch: {ev.event_id} · {ev.title}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col items-start md:items-end gap-1.5 shrink-0">
            {activeEvent?.evaluation_unlocked ? (
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#E1EFE6] text-[#1D4B2C] text-xs font-semibold">
                <span className="w-2 h-2 rounded-full bg-[#1D4B2C]" />
                <span>Event completed</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#E1EFE6] text-[#1D4B2C] text-xs font-semibold">
                <span className="w-2 h-2 rounded-full bg-[#1D4B2C]" />
                <span>Event in progress</span>
              </span>
            )}
            <span className="text-[11px] text-gray-400">
              Live check-in console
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
                {isRegistrationClosed ? 'Registration closed' : 'Registration open'}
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
                  width: `${participantCap > 0 ? capacityPercent : totalCheckedIn > 0 ? 100 : 0}%`,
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
                  Tap an RFID card or type a student ID to check in.
                </p>
              </div>

              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E1EFE6]/80 text-[#1D4B2C] text-[11px] font-semibold shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-[#1D4B2C]" />
                <span>Reader ready</span>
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
                  disabled={!activeEvent || checkingIn}
                  value={scanInput}
                  onChange={(e) => setScanInput(e.target.value)}
                  placeholder="Scan a card or enter DWCC ID"
                  className="flex-1 px-4 py-3 rounded-xl border-2 border-[#1D4B2C] text-sm font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[#1D4B2C]/20 disabled:opacity-50"
                />

                <button
                  type="submit"
                  disabled={!activeEvent || !scanInput.trim() || checkingIn}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-bold transition-colors disabled:opacity-40 shrink-0"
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
                      {lastCheckInBanner.dwccId} · {lastCheckInBanner.courseYear} ·{' '}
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

              {activeEvent?.evaluation_unlocked ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                  <Unlock className="w-3 h-3" />
                  <span>Evaluations unlocked</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200/70 text-[11px] font-semibold">
                  <Lock className="w-3 h-3" />
                  <span>Evaluations locked</span>
                </span>
              )}

              <p className="text-xs text-gray-600 leading-relaxed pt-1">
                {activeEvent?.evaluation_unlocked
                  ? 'Evaluations are now live and accessible to all checked-in attendees.'
                  : 'Keep evaluations hidden while your event is in progress.'}
              </p>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={
                  !activeEvent ||
                  activeEvent.evaluation_unlocked ||
                  unlockingEval
                }
                onClick={handleUnlockEvaluations}
                className="w-full py-3 px-4 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-bold leading-snug text-center transition-colors disabled:opacity-45"
              >
                {unlockingEval
                  ? 'Unlocking Evaluations...'
                  : activeEvent?.evaluation_unlocked
                  ? 'Event Finished · Evaluations Live'
                  : 'Finish Event & Unlock Evaluations'}
              </button>

              <p className="text-[11px] text-gray-400 leading-relaxed">
                Ends check-in and makes evaluations visible to checked-in attendees.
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
                <span>Live</span>
              </span>

              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Search name or School ID"
                  className="w-full pl-8 pr-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C]"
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
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value)}
                        className="ml-1 text-[11px] font-semibold text-gray-600 bg-transparent focus:outline-none cursor-pointer"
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
                      Loading live attendance log from Supabase...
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
            {normalizeSchoolYear(schoolYear)} / {semester} ·{' '}
            {masterlistInfo.updatedLabel}
          </span>
        </div>
      </div>
    </SidebarLayout>
  );
}