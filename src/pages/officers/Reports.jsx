import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Award,
  BarChart3,
  CalendarDays,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  Eye,
  FileText,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { exportSystemReportPdf } from '../../utils/ExportReportsPdf';
import { exportSystemReportCsv } from '../../utils/ExportReportsCsv';
import { OFFICER_NAV_ITEMS } from './Overview';

const SEMESTER_OPTIONS = ['1st Semester', '2nd Semester'];
const REQUIREMENT_TYPE_OPTIONS = [
  'Optional',
  'Department Required',
  'Year Level Required',
];

const OFFICER_REPORT_TABS = [
  {
    id: 'events',
    label: 'Events & Attendance',
    title: 'Department Events & Student Participation Summary',
    description:
      'Monitors departmental events for your term Academic Year & Semester, comparing pre-registrations against pre-registered and walk-in attendance logs and attendance rates. Click Attendees to view who checked in, or click a row to inspect evaluation results.',
  },
  {
    id: 'evaluations',
    label: 'Evaluations & Certificates',
    title: 'Post-Event Evaluation Gate & Certificate Issuance Summary',
    description:
      'Tracks evaluation unlock status, unique survey respondents, response rates, leading question choices, and certificate dispatch counts. Click any row to inspect evaluation details.',
  },
  {
    id: 'question_breakdown',
    label: 'Evaluation Questions & Student Data',
    title: 'Event Evaluation Choice Breakdown & Individual Student Responses',
    description:
      'Switch between aggregated question-level choice distributions and individual student evaluation submissions for department events in your term.',
  },
];

function isSummerSemester(sem) {
  return String(sem || '').trim().toLowerCase().includes('summer');
}

function sanitizeSemester(sem) {
  const clean = String(sem || '').trim();
  if (!clean || isSummerSemester(clean)) return '';
  return clean;
}

const normalizeSchoolYear = (sy) =>
  String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();

const formatDisplaySchoolYear = (sy) => {
  const clean = normalizeSchoolYear(sy);
  const match = clean.match(/^(\d{4})-(\d{4})$/);
  return match ? `${match[1]} – ${match[2]}` : clean || 'Assigned Term';
};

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

function extractIsoDate(dateStr) {
  if (!dateStr) return '';
  const raw = String(dateStr).trim();
  const isoMatch = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toISOString().slice(0, 10);
}

function matchesDateRange(dateStr, startDate, endDate) {
  if (!startDate && !endDate) return true;
  const iso = extractIsoDate(dateStr);
  if (!iso) return false;
  if (startDate && iso < startDate) return false;
  if (endDate && iso > endDate) return false;
  return true;
}

function formatDateDisplay(dateStr, fallback = '—') {
  if (!dateStr) return fallback;
  const iso = extractIsoDate(dateStr) || String(dateStr).slice(0, 10);
  const dt = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatDateTimeDisplay(dateStr, fallback = '—') {
  if (!dateStr) return fallback;
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return String(dateStr);
  return dt.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getPrimaryClearance(ev) {
  if (ev?.active_clearance) return ev.active_clearance;
  const clearances = Array.isArray(ev?.facility_clearances)
    ? ev.facility_clearances
    : ev?.facility_clearances
      ? [ev.facility_clearances]
      : [];
  if (clearances.length === 0) return null;

  const nonSuperseded = clearances.filter(
    (c) =>
      String(c?.clearance_status || '').trim().toLowerCase() !== 'superseded'
  );
  const pool = nonSuperseded.length > 0 ? nonSuperseded : clearances;
  return (
    pool.find((c) => c.clearance_status === 'Approved') ||
    pool[pool.length - 1] ||
    null
  );
}

function resolveRecordSchoolYear(record) {
  const explicitSY = normalizeSchoolYear(
    record?.school_year ?? record?.schoolYear ?? record?.academic_year ?? ''
  );
  if (explicitSY) return explicitSY;

  const primaryFc = getPrimaryClearance(record);
  const dateRef =
    primaryFc?.event_date ||
    record?.event_date ||
    record?.issued_at ||
    record?.created_at ||
    '';
  return getSchoolYearFromDate(dateRef);
}

function resolveRecordSemester(record) {
  const explicit = sanitizeSemester(
    record?.semester ?? record?.term ?? record?.active_semester ?? ''
  );
  if (explicit) return explicit;

  const primaryFc = getPrimaryClearance(record);
  const dateStr =
    primaryFc?.event_date ||
    record?.event_date ||
    record?.issued_at ||
    record?.created_at ||
    '';
  if (!dateStr) return '';
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const month = match
    ? Number(match[2])
    : (() => {
        const dt = new Date(dateStr);
        return Number.isNaN(dt.getTime()) ? 0 : dt.getMonth() + 1;
      })();

  if (month >= 8 && month <= 12) return '1st Semester';
  if (month >= 1 && month <= 5) return '2nd Semester';
  return '';
}

function matchesTerm(record, targetSY, targetSem) {
  if (!record || typeof record !== 'object') return false;
  if (isSummerSemester(record?.semester ?? record?.term)) return false;

  const resolvedSY = resolveRecordSchoolYear(record);
  const resolvedSem = resolveRecordSemester(record);

  if (targetSY && resolvedSY && resolvedSY !== targetSY) {
    return false;
  }

  if (
    targetSem &&
    resolvedSem &&
    resolvedSem.toLowerCase() !== targetSem.toLowerCase()
  ) {
    return false;
  }

  return true;
}

function normalizeCertificateStatus(cert) {
  const raw = String(
    cert?.email_dispatch_status ?? cert?.delivery_status ?? 'Pending'
  )
    .trim()
    .toLowerCase();

  if (raw === 'delivered' || raw === 'sent') return 'Sent';
  if (raw === 'failed') return 'Failed';
  return 'Pending';
}

const isChoiceQuestionType = (type = '', choiceMode = '') => {
  const lower = String(type || '').toLowerCase();
  const mode = String(choiceMode || '').toLowerCase();
  return (
    lower.includes('multiple choice') ||
    lower.includes('radio') ||
    lower.includes('checkbox') ||
    mode === 'radio' ||
    mode === 'checkbox'
  );
};

const isCheckboxQuestionType = (type = '', choiceMode = '') =>
  String(type || '').toLowerCase().includes('checkbox') ||
  String(choiceMode || '').toLowerCase() === 'checkbox';

const normalizeQuestionType = (rawType = '', choiceMode = '') => {
  const lower = String(rawType || '').trim().toLowerCase();
  const mode = String(choiceMode || '').trim().toLowerCase();
  if (lower.includes('checkbox') || mode === 'checkbox') {
    return 'Multiple Choice (Checkbox)';
  }
  if (lower.includes('radio') || lower.includes('multiple choice') || mode === 'radio') {
    return 'Multiple Choice (Radio Button)';
  }
  if (lower.includes('open') || lower.includes('text')) return 'Open Text';
  return rawType || 'Multiple Choice (Radio Button)';
};

const parseQuestionOptions = (q, fallback = []) => {
  const raw = q?.options ?? q?.choices ?? q?.question_options;
  if (Array.isArray(raw)) {
    const cleaned = raw.map((opt) => String(opt ?? '').trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : fallback;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.map((opt) => String(opt ?? '').trim()).filter(Boolean);
        return cleaned.length > 0 ? cleaned : fallback;
      }
    } catch {
      const split = raw
        .split(/\r?\n|,/)
        .map((opt) => opt.trim())
        .filter(Boolean);
      return split.length > 0 ? split : fallback;
    }
  }
  return fallback;
};

const parseSelectedChoices = (answerText = '', isCheckbox = false) => {
  const raw = String(answerText ?? '').trim();
  if (!raw || raw === '—') return [];
  if (raw.startsWith('[') && raw.endsWith(']')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item).trim()).filter(Boolean);
      }
    } catch {
      // Fallback below
    }
  }
  if (!isCheckbox) return [raw];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
};

function getStatusBadgeClass(status = '') {
  const s = String(status || '').trim().toLowerCase();
  if (['completed', 'published', 'unlocked', 'active'].includes(s)) {
    return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]';
  }
  if (['cancelled', 'inactive', 'closed'].includes(s)) {
    return 'bg-red-50 text-red-700 border border-red-200';
  }
  return 'bg-amber-50 text-amber-800 border border-amber-200';
}

function formatYearLevelOrdinal(yrNum) {
  const n = Number(yrNum);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n === 1) return '1st Year';
  if (n === 2) return '2nd Year';
  if (n === 3) return '3rd Year';
  return `${n}th Year`;
}

function extractYearLevelNumber(courseAndYear = '') {
  const raw = String(courseAndYear || '').trim();
  if (!raw) return null;

  const ordinalMatch = raw.match(/\b([1-6])(?:st|nd|rd|th)\b/i);
  if (ordinalMatch) return Number(ordinalMatch[1]);

  const programYearMatch = raw.match(
    /(?:^|[A-Za-z\s\-_/])([1-6])(?=[A-Za-z\s\-_/]*$)/
  );
  if (programYearMatch) return Number(programYearMatch[1]);

  const anyDigit = raw.match(/\b([1-6])\b/);
  return anyDigit ? Number(anyDigit[1]) : null;
}

function normalizeMasterlistEntries(rawEntries = [], fallbackSemester = '') {
  const seenIds = new Set();
  const normalized = [];

  (Array.isArray(rawEntries) ? rawEntries : []).forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const status = String(entry?.verification_status || '')
      .trim()
      .toLowerCase();
    if (status === 'inactive') return;

    const sem = sanitizeSemester(
      entry?._semester ??
        entry?.semester ??
        entry?.masterlists?.semester ??
        fallbackSemester
    );

    const idNum = String(entry?.dwcc_id_number || '').trim();
    const dedupeKey = idNum ? `${sem.toLowerCase()}::${idNum}` : `row::${idx}`;
    if (seenIds.has(dedupeKey)) return;
    seenIds.add(dedupeKey);

    normalized.push({
      dwcc_id_number: idNum,
      fullname: String(
        entry?.fullname ??
          entry?.full_name ??
          entry?.student_name ??
          entry?.name ??
          ''
      ).trim(),
      course_and_year: String(
        entry?.course_and_year ?? entry?.courseAndYear ?? ''
      ).trim(),
      verification_status: entry?.verification_status || 'Pending',
      _semester: sem,
    });
  });

  return normalized;
}

function computeRequiredCohortCount(
  masterlistEntries = [],
  requirementType = 'Optional',
  requiredYearLevel = null,
  eventSemester = ''
) {
  if (
    requirementType !== 'Department Required' &&
    requirementType !== 'Year Level Required'
  ) {
    return 0;
  }

  const activeEntries = (masterlistEntries || []).filter(
    (entry) =>
      String(entry?.verification_status || '')
        .trim()
        .toLowerCase() !== 'inactive'
  );

  if (activeEntries.length === 0) return 0;

  const cleanSem = sanitizeSemester(eventSemester).toLowerCase();
  const hasSemesterTags = activeEntries.some((e) => Boolean(e._semester));
  const semScoped =
    cleanSem && hasSemesterTags
      ? activeEntries.filter(
          (e) => String(e._semester || '').trim().toLowerCase() === cleanSem
        )
      : activeEntries;

  const pool = semScoped.length > 0 ? semScoped : activeEntries;

  if (requirementType === 'Department Required') {
    return pool.length;
  }

  const targetYear = Number(requiredYearLevel || 0);
  if (!targetYear) return 0;

  return pool.filter((entry) => {
    const yr = extractYearLevelNumber(entry?.course_and_year);
    return yr === targetYear;
  }).length;
}

function extractRequirementDetails(ev) {
  const rawReq = String(ev?.requirement_type || 'Optional').trim();
  const requirementType = REQUIREMENT_TYPE_OPTIONS.includes(rawReq)
    ? rawReq
    : 'Optional';

  const requiredYearLevel =
    ev?.required_year_level != null && ev?.required_year_level !== ''
      ? Number(ev.required_year_level)
      : null;

  const yearLevel =
    requirementType === 'Year Level Required' && requiredYearLevel
      ? formatYearLevelOrdinal(requiredYearLevel)
      : '';

  return {
    requirementType,
    requiredYearLevel,
    yearLevel,
  };
}

function normalizeEventAttendees(ev, rawLogs = [], masterlistEntries = []) {
  const logs = Array.isArray(rawLogs)
    ? rawLogs
    : Array.isArray(ev?.attendance_logs)
      ? ev.attendance_logs
      : Array.isArray(ev?.attendees)
        ? ev.attendees
        : [];

  const rawRegs = Array.isArray(ev?.event_registrations)
    ? ev.event_registrations.filter(
        (r) =>
          !['cancelled', 'payment rejected'].includes(
            String(r?.registration_status || '').trim().toLowerCase()
          )
      )
    : [];

  const regByStudentId = new Map();
  const regByDwccId = new Map();
  rawRegs.forEach((r) => {
    const u = Array.isArray(r?.users)
      ? r.users[0]
      : Array.isArray(r?.students)
        ? r.students[0]
        : r?.users || r?.students || {};
    if (r?.student_id != null)
      regByStudentId.set(String(r.student_id), { ...r, user: u });
    const dwcc = String(r?.dwcc_id_number || u?.dwcc_id_number || '').trim();
    if (dwcc) regByDwccId.set(dwcc, { ...r, user: u });
  });

  const masterlistByDwccId = new Map();
  (masterlistEntries || []).forEach((m) => {
    const id = String(m?.dwcc_id_number || '').trim();
    if (id && !masterlistByDwccId.has(id)) {
      masterlistByDwccId.set(id, m);
    }
  });

  const seen = new Set();
  const normalized = [];

  logs.forEach((log, idx) => {
    if (!log || typeof log !== 'object') return;
    const u = Array.isArray(log?.users)
      ? log.users[0]
      : Array.isArray(log?.students)
        ? log.students[0]
        : log?.users || log?.students || {};

    const studentId = log?.student_id ?? u?.user_id ?? null;
    const regMatch =
      (studentId != null && regByStudentId.get(String(studentId))) || null;

    const dwccId = String(
      log?.dwcc_id_number ||
        u?.dwcc_id_number ||
        regMatch?.dwcc_id_number ||
        regMatch?.user?.dwcc_id_number ||
        ''
    ).trim();

    const regByIdMatch = regMatch || (dwccId ? regByDwccId.get(dwccId) : null);
    const mlMatch = dwccId ? masterlistByDwccId.get(dwccId) : null;

    const dedupeKey =
      studentId != null
        ? `stu_${studentId}`
        : dwccId
          ? `dwcc_${dwccId}`
          : `log_${log?.attendance_id ?? idx}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const fullname = String(
      log?.fullname ||
        log?.full_name ||
        log?.student_name ||
        u?.fullname ||
        regByIdMatch?.student_name ||
        regByIdMatch?.user?.fullname ||
        mlMatch?.fullname ||
        (studentId != null
          ? `Student #${studentId}`
          : dwccId || 'Unnamed Attendee')
    ).trim();

    const courseAndYear = String(
      log?.course_and_year ||
        u?.course_and_year ||
        regByIdMatch?.user?.course_and_year ||
        mlMatch?.course_and_year ||
        '—'
    ).trim();

    const rawType = String(log?.participant_type || '').trim().toLowerCase();
    const isWalkIn =
      rawType.includes('walk') && !regByIdMatch
        ? true
        : rawType.includes('pre-registered') ||
            rawType.includes('registered') ||
            Boolean(regByIdMatch)
          ? false
          : true;

    const checkedInRaw =
      log?.checked_in_at ||
      log?.check_in_timestamp ||
      log?.scanned_at ||
      log?.time_in ||
      log?.created_at ||
      '';

    normalized.push({
      key: dedupeKey,
      attendanceId: log?.attendance_id ?? idx + 1,
      studentId,
      dwccId: dwccId || '—',
      fullname,
      courseAndYear: courseAndYear || '—',
      participantType: isWalkIn ? 'Walk-In' : 'Pre-Registered',
      checkedInRaw,
      checkedInAt: formatDateTimeDisplay(checkedInRaw),
    });
  });

  return normalized.sort((a, b) => a.fullname.localeCompare(b.fullname));
}

function extractEventCounts(
  ev,
  requirementType = 'Optional',
  requiredYearLevel = null,
  activeMasterlistEntries = []
) {
  const m = ev?.metrics || {};
  const primaryFc = getPrimaryClearance(ev);

  const rawRegs = Array.isArray(ev?.event_registrations)
    ? ev.event_registrations.filter(
        (r) =>
          !['cancelled', 'payment rejected'].includes(
            String(r?.registration_status || '').trim().toLowerCase()
          )
      )
    : [];
  const regStudentSet = new Set(
    rawRegs
      .map((r) => (r?.student_id != null ? String(r.student_id) : ''))
      .filter(Boolean)
  );

  const regCount = Number(
    m.registered_count ??
      ev?.registrations_count ??
      ev?.registration_count ??
      ev?.registered_count ??
      (regStudentSet.size > 0 ? regStudentSet.size : rawRegs.length)
  );

  const attLogs = Array.isArray(ev?.attendance_logs) ? ev.attendance_logs : [];
  const totalAttended = Number(
    m.attendance_count ??
      ev?.attendance_count ??
      ev?.checked_in_count ??
      ev?.attended_count ??
      attLogs.length ??
      0
  );

  let fallbackWalkIns = 0;
  let fallbackPreReg = 0;
  if (attLogs.length > 0) {
    attLogs.forEach((a) => {
      const pType = String(a?.participant_type || '').trim().toLowerCase();
      const stuKey = a?.student_id != null ? String(a.student_id) : '';
      if (pType.includes('walk') && !regStudentSet.has(stuKey)) {
        fallbackWalkIns += 1;
      } else if (
        pType.includes('pre-registered') ||
        pType.includes('registered') ||
        regStudentSet.has(stuKey)
      ) {
        fallbackPreReg += 1;
      } else {
        fallbackWalkIns += 1;
      }
    });
  } else {
    fallbackWalkIns = Math.max(0, totalAttended - regCount);
    fallbackPreReg = Math.max(0, totalAttended - fallbackWalkIns);
  }

  const walkInCount = Number(
    m.walk_in_checked_in ??
      ev?.walk_in_count ??
      ev?.walkins_count ??
      fallbackWalkIns
  );

  const preRegAttended = Number(
    m.pre_registered_checked_in ??
      ev?.pre_registered_attended_count ??
      fallbackPreReg
  );

  const isRequiredEvent =
    requirementType === 'Department Required' ||
    requirementType === 'Year Level Required';

  const backendRequiredCount =
    ev?.required_students_count != null
      ? Number(ev.required_students_count)
      : m?.required_students_count != null
        ? Number(m.required_students_count)
        : null;

  const requiredStudentsCount = isRequiredEvent
    ? backendRequiredCount != null && backendRequiredCount > 0
      ? backendRequiredCount
      : computeRequiredCohortCount(
          activeMasterlistEntries,
          requirementType,
          requiredYearLevel,
          ev?.semester
        )
    : 0;

  const hasValidRequiredCohort = isRequiredEvent && requiredStudentsCount > 0;
  const attendanceDenominator = hasValidRequiredCohort
    ? requiredStudentsCount
    : Math.max(0, regCount);

  const attendanceRatePct =
    attendanceDenominator > 0
      ? Number(
          Math.min(100, (totalAttended / attendanceDenominator) * 100).toFixed(1)
        )
      : 0;

  const attendanceRateDisplay = `${attendanceRatePct.toFixed(1)}%`;
  const attendanceRateBasis = hasValidRequiredCohort
    ? `${totalAttended}/${attendanceDenominator} required`
    : `${totalAttended}/${attendanceDenominator} reg.`;

  const isOnline = String(ev?.modality || '').trim().toLowerCase() === 'online';
  const venueObj = Array.isArray(primaryFc?.venues)
    ? primaryFc.venues[0]
    : primaryFc?.venues;
  const venueName = isOnline
    ? 'Online'
    : venueObj?.venue_name || ev?.venue_name || 'TBA';
  const eventDateRaw =
    primaryFc?.event_date || ev?.event_date || ev?.registration_deadline || '';

  return {
    regCount,
    totalAttended,
    walkInCount,
    preRegAttended,
    requiredStudentsCount,
    attendanceRatePct,
    attendanceRateDisplay,
    attendanceRateBasis,
    venueName,
    eventDateRaw,
  };
}

export default function OfficerReports() {
  const { profile, user } = useAuth();
  const departmentId = Number(profile?.department_id || 0);
  const officerUserId = Number(profile?.user_id ?? profile?.id ?? 0) || undefined;
  const officerAuthUid = user?.id || profile?.auth_id || undefined;
  const officerRole = String(profile?.role || 'officer').trim();

  const initialOfficerSchoolYear = useMemo(() => {
    const explicit = normalizeSchoolYear(
      profile?.school_year ??
        profile?.assigned_school_year ??
        profile?.term_school_year ??
        ''
    );
    if (explicit) return explicit;
    return getSchoolYearFromDate(profile?.created_at || '');
  }, [profile]);

  const userSelectedSemRef = useRef(false);

  const [lockedSchoolYear, setLockedSchoolYear] = useState(
    () => initialOfficerSchoolYear
  );
  const [semester, setSemester] = useState('');
  const [isTermActive, setIsTermActive] = useState(false);

  const [activeTab, setActiveTab] = useState('events');
  const [evalSubView, setEvalSubView] = useState('questions'); // 'questions' | 'students'
  const [selectedStudentSubmission, setSelectedStudentSubmission] =
    useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Attendee Roster Modal State
  const [attendeeModalEvent, setAttendeeModalEvent] = useState(null);
  const [attendeeList, setAttendeeList] = useState([]);
  const [loadingAttendees, setLoadingAttendees] = useState(false);
  const [attendeeSearch, setAttendeeSearch] = useState('');
  const [attendeeTypeFilter, setAttendeeTypeFilter] = useState('all');

  // Working Table Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [modalityFilter, setModalityFilter] = useState('all');
  const [venueFilter, setVenueFilter] = useState('all');
  const [scopeFilter, setScopeFilter] = useState('all');
  const [requirementTypeFilter, setRequirementTypeFilter] = useState('all');
  const [yearLevelFilter, setYearLevelFilter] = useState('all');
  const [eventStatusFilter, setEventStatusFilter] = useState('all');
  const [evalGateFilter, setEvalGateFilter] = useState('all');
  const [selectedEventId, setSelectedEventId] = useState('all');
  const [questionTypeFilter, setQuestionTypeFilter] = useState('all');
  const [requiredFilter, setRequiredFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const [departmentInfo, setDepartmentInfo] = useState(null);
  const [eventsList, setEventsList] = useState([]);
  const [evaluationsList, setEvaluationsList] = useState([]);
  const [studentSubmissionsList, setStudentSubmissionsList] = useState([]);
  const [certificatesList, setCertificatesList] = useState([]);
  const [activeMasterlistEntries, setActiveMasterlistEntries] = useState([]);

  const departmentCode =
    departmentInfo?.department_code ||
    profile?.departments?.department_code ||
    profile?.department_code ||
    'DEPT';

  const departmentName =
    departmentInfo?.department_name ||
    profile?.departments?.department_name ||
    'Assigned Department';

  const maxYearLevel = Number(
    departmentInfo?.max_year_level ||
      profile?.departments?.max_year_level ||
      4
  );

  const loadTermDepartmentData = useCallback(
    async (isManualRefresh = false) => {
      if (!departmentId) {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);
      setErrorMsg('');

      try {
        const cleanSem = userSelectedSemRef.current
          ? sanitizeSemester(semester)
          : '';
        const scopedSY = normalizeSchoolYear(
          lockedSchoolYear || initialOfficerSchoolYear
        );

        const baseParams = {
          department_id: departmentId,
          departmentId,
          user_id: officerUserId,
          userId: officerUserId,
          auth_id: officerAuthUid,
          role: officerRole,
          school_year: scopedSY || undefined,
          schoolYear: scopedSY || undefined,
          semester: cleanSem || undefined,
        };

        const [eventsRes, evalsRes, certsRes] = await Promise.all([
          callProxy('getOfficerTermEvents', baseParams),
          callProxy('getOfficerTermEvaluations', {
            ...baseParams,
            event_id: 'all',
          }),
          callProxy('getOfficerTermCertificates', baseParams),
        ]);

        const evPayload = eventsRes?.data ?? eventsRes ?? {};
        const evalPayload = evalsRes?.data ?? evalsRes ?? {};
        const certPayload = certsRes?.data ?? certsRes ?? {};

        setDepartmentInfo(
          evPayload?.department ||
            evalPayload?.department ||
            certPayload?.department ||
            null
        );

        const activeTermFromList = Array.isArray(evPayload?.academicTerms)
          ? evPayload.academicTerms.find((t) => Boolean(t?.is_active)) ||
            evPayload.academicTerms[0]
          : null;

        const serverAssignedSY = normalizeSchoolYear(
          evPayload?.assignedSchoolYear ||
            evalPayload?.assignedSchoolYear ||
            certPayload?.assignedSchoolYear ||
            evPayload?.activeSchoolYear ||
            activeTermFromList?.school_year ||
            ''
        );
        if (serverAssignedSY) {
          setLockedSchoolYear(serverAssignedSY);
        }

        const resolvedSY = serverAssignedSY || initialOfficerSchoolYear;

        const matchesActiveTerm =
          Boolean(activeTermFromList?.is_active) &&
          normalizeSchoolYear(activeTermFromList?.school_year) === resolvedSY;

        setIsTermActive(matchesActiveTerm);

        const resolvedSem = userSelectedSemRef.current
          ? sanitizeSemester(semester)
          : sanitizeSemester(
              evPayload?.activeSemester ||
                evalPayload?.activeSemester ||
                activeTermFromList?.active_semester
            );

        if (!userSelectedSemRef.current && resolvedSem) {
          setSemester(resolvedSem);
        }

        const rawEvents = Array.isArray(evPayload?.events)
          ? evPayload.events
          : Array.isArray(evPayload)
            ? evPayload
            : [];
        const nonSummerEvents = rawEvents.filter(
          (ev) => !isSummerSemester(ev?.semester)
        );
        setEventsList(nonSummerEvents);

        let resolvedMasterlist = normalizeMasterlistEntries(
          evPayload?.masterlist_entries ||
            evPayload?.activeMasterlistEntries ||
            [],
          resolvedSem
        );

        const hasRequiredEvents = nonSummerEvents.some((ev) => {
          const reqType = String(ev?.requirement_type || 'Optional').trim();
          return (
            reqType === 'Department Required' ||
            reqType === 'Year Level Required'
          );
        });

        const missingBackendRequiredCounts = nonSummerEvents.some((ev) => {
          const reqType = String(ev?.requirement_type || 'Optional').trim();
          const isReq =
            reqType === 'Department Required' ||
            reqType === 'Year Level Required';
          const count =
            ev?.required_students_count ?? ev?.metrics?.required_students_count;
          return isReq && !(Number(count) > 0);
        });

        if (
          resolvedMasterlist.length === 0 &&
          hasRequiredEvents &&
          missingBackendRequiredCounts
        ) {
          const mlParams = {
            department_id: departmentId,
            departmentId,
            user_id: officerUserId,
            userId: officerUserId,
            auth_id: officerAuthUid,
            role: officerRole,
            school_year: resolvedSY || undefined,
            schoolYear: resolvedSY || undefined,
            semester: resolvedSem || undefined,
          };

          try {
            const mlRes = await callProxy(
              'getOfficerMasterlistRoster',
              mlParams
            );
            const mlPayload = mlRes?.data ?? mlRes ?? {};
            const rawRoster =
              mlPayload?.roster ||
              mlPayload?.entries ||
              mlPayload?.masterlist_entries ||
              mlPayload?.students ||
              [];
            resolvedMasterlist = normalizeMasterlistEntries(
              rawRoster,
              resolvedSem
            );
          } catch {
            try {
              const fallbackRes = await callProxy(
                'getDepartmentMasterlist',
                mlParams
              );
              const fbPayload = fallbackRes?.data ?? fallbackRes ?? {};
              const fbEntries =
                fbPayload?.entries ||
                fbPayload?.masterlist_entries ||
                fbPayload?.roster ||
                [];
              resolvedMasterlist = normalizeMasterlistEntries(
                fbEntries,
                resolvedSem
              );
            } catch {
              resolvedMasterlist = [];
            }
          }
        }

        setActiveMasterlistEntries(resolvedMasterlist);

        const rawEvalEvents = Array.isArray(evalPayload?.events)
          ? evalPayload.events
          : [];
        setEvaluationsList(
          rawEvalEvents.filter((ev) => !isSummerSemester(ev?.semester))
        );

        setStudentSubmissionsList(
          Array.isArray(evalPayload?.form_responses)
            ? evalPayload.form_responses
            : Array.isArray(evPayload?.form_responses)
              ? evPayload.form_responses
              : []
        );

        setCertificatesList(
          Array.isArray(certPayload?.certificates)
            ? certPayload.certificates
            : []
        );

        setLastUpdatedAt(new Date());
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Failed to load departmental report data.'
        );
        setIsTermActive(false);
        setEventsList([]);
        setEvaluationsList([]);
        setStudentSubmissionsList([]);
        setCertificatesList([]);
        setActiveMasterlistEntries([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      departmentId,
      officerUserId,
      officerAuthUid,
      officerRole,
      semester,
      lockedSchoolYear,
      initialOfficerSchoolYear,
    ]
  );

  useEffect(() => {
    loadTermDepartmentData(false);
  }, [loadTermDepartmentData]);

  const rawEventById = useMemo(() => {
    const map = new Map();
    eventsList.forEach((ev) => {
      if (ev?.event_id) map.set(String(ev.event_id), ev);
    });
    return map;
  }, [eventsList]);

  const handleOpenAttendeesModal = useCallback(
    async (e, evSummary) => {
      e?.stopPropagation?.();
      const rawEv = rawEventById.get(String(evSummary.event_id)) || evSummary;

      setAttendeeModalEvent({
        ...evSummary,
        rawEv,
      });
      setAttendeeSearch('');
      setAttendeeTypeFilter('all');

      const initialAttendees = normalizeEventAttendees(
        rawEv,
        rawEv?.attendance_logs,
        activeMasterlistEntries
      );
      setAttendeeList(initialAttendees);

      const expectedTotal = Number(evSummary.totalAttended || 0);
      if (
        initialAttendees.length < expectedTotal ||
        initialAttendees.length === 0
      ) {
        setLoadingAttendees(true);
        try {
          const params = {
            event_id: evSummary.event_id,
            eventId: evSummary.event_id,
            department_id: departmentId,
            departmentId,
            user_id: officerUserId,
            userId: officerUserId,
          };
          let fetchedLogs = [];
          try {
            const res = await callProxy('getOfficerEventAttendees', params);
            const payload = res?.data ?? res ?? {};
            fetchedLogs =
              payload?.attendees ||
              payload?.attendance_logs ||
              payload?.logs ||
              (Array.isArray(payload) ? payload : []);
          } catch {
            const fallbackRes = await callProxy(
              'getEventAttendanceLogs',
              params
            );
            const fbPayload = fallbackRes?.data ?? fallbackRes ?? {};
            fetchedLogs =
              fbPayload?.attendees ||
              fbPayload?.attendance_logs ||
              fbPayload?.logs ||
              (Array.isArray(fbPayload) ? fbPayload : []);
          }

          if (Array.isArray(fetchedLogs) && fetchedLogs.length > 0) {
            setAttendeeList(
              normalizeEventAttendees(
                rawEv,
                fetchedLogs,
                activeMasterlistEntries
              )
            );
          }
        } catch {
          // Keep whatever initialAttendees were resolved
        } finally {
          setLoadingAttendees(false);
        }
      }
    },
    [rawEventById, activeMasterlistEntries, departmentId, officerUserId]
  );

  const filteredAttendees = useMemo(() => {
    const q = attendeeSearch.trim().toLowerCase();
    return attendeeList.filter((att) => {
      if (
        attendeeTypeFilter !== 'all' &&
        att.participantType !== attendeeTypeFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        att.fullname.toLowerCase().includes(q) ||
        att.dwccId.toLowerCase().includes(q) ||
        att.courseAndYear.toLowerCase().includes(q) ||
        att.participantType.toLowerCase().includes(q)
      );
    });
  }, [attendeeList, attendeeSearch, attendeeTypeFilter]);

  const attendeeBreakdownCounts = useMemo(() => {
    let preReg = 0;
    let walkIn = 0;
    attendeeList.forEach((a) => {
      if (a.participantType === 'Pre-Registered') preReg += 1;
      else walkIn += 1;
    });
    return {
      total: attendeeList.length,
      preReg,
      walkIn,
    };
  }, [attendeeList]);

  const evaluationByEventId = useMemo(() => {
    const map = new Map();
    evaluationsList.forEach((ev) => {
      if (ev?.event_id) {
        map.set(String(ev.event_id), ev);
      }
    });
    return map;
  }, [evaluationsList]);

  const targetSY = normalizeSchoolYear(lockedSchoolYear);
  const targetSem = sanitizeSemester(semester);

  const termEvents = useMemo(
    () => eventsList.filter((ev) => matchesTerm(ev, targetSY, targetSem)),
    [eventsList, targetSY, targetSem]
  );

  useEffect(() => {
    if (selectedEventId === 'all') return;
    const stillExists = termEvents.some(
      (ev) => String(ev.event_id) === String(selectedEventId)
    );
    if (!stillExists) {
      setSelectedEventId('all');
    }
  }, [termEvents, selectedEventId]);

  const termEventIdSet = useMemo(
    () => new Set(termEvents.map((ev) => String(ev.event_id))),
    [termEvents]
  );

  const termCertificates = useMemo(
    () =>
      certificatesList.filter((cert) => {
        if (cert?.event_id && termEventIdSet.size > 0) {
          return termEventIdSet.has(String(cert.event_id));
        }
        return matchesTerm(cert, targetSY, targetSem);
      }),
    [certificatesList, termEventIdSet, targetSY, targetSem]
  );

  const certificatesByEventId = useMemo(() => {
    const map = new Map();
    termCertificates.forEach((cert) => {
      const key = String(cert?.event_id || '');
      if (!key) return;
      const entry = map.get(key) || {
        total: 0,
        sent: 0,
        failed: 0,
        pending: 0,
      };
      entry.total += 1;
      const st = normalizeCertificateStatus(cert);
      if (st === 'Sent') entry.sent += 1;
      else if (st === 'Failed') entry.failed += 1;
      else entry.pending += 1;
      map.set(key, entry);
    });
    return map;
  }, [termCertificates]);

  const enrichedTermEvents = useMemo(() => {
    return termEvents.map((ev) => {
      const m = ev?.metrics || {};
      const evalInfo = evaluationByEventId.get(String(ev.event_id)) || {};
      const certStats = certificatesByEventId.get(String(ev.event_id)) || {
        total: 0,
        sent: 0,
        failed: 0,
        pending: 0,
      };

      const { requirementType, requiredYearLevel, yearLevel } =
        extractRequirementDetails(ev);

      const {
        regCount,
        totalAttended,
        walkInCount,
        preRegAttended,
        requiredStudentsCount,
        attendanceRatePct,
        attendanceRateDisplay,
        attendanceRateBasis,
        venueName,
        eventDateRaw,
      } = extractEventCounts(
        ev,
        requirementType,
        requiredYearLevel,
        activeMasterlistEntries
      );

      const questions = Array.isArray(evalInfo.questions)
        ? evalInfo.questions
        : Array.isArray(ev.questions)
          ? ev.questions
          : [];

      const rawEvalResponses = Array.isArray(ev.evaluation_responses)
        ? ev.evaluation_responses
        : [];

      let respondentsCount = Number(
        evalInfo.respondents_count ??
          evalInfo.responses_count ??
          ev.respondents_count ??
          ev.responses_count ??
          m.unique_evaluators_count ??
          0
      );
      if (respondentsCount === 0 && rawEvalResponses.length > 0) {
        respondentsCount = new Set(
          rawEvalResponses.map((r) => r.student_id)
        ).size;
      }

      // Compute option breakdowns for choice questions (Radio Button & Checkbox)
      const enrichedQuestions = questions.map((ques, idx) => {
        const normalizedType = normalizeQuestionType(
          ques?.question_type,
          ques?.choice_mode
        );
        const isChoice = isChoiceQuestionType(
          ques?.question_type,
          ques?.choice_mode
        );
        const isCheckbox = isCheckboxQuestionType(
          ques?.question_type,
          ques?.choice_mode
        );
        const qIdNum = Number(ques?.question_id);

        const qResps = rawEvalResponses.filter(
          (r) => Number(r?.question_id) === qIdNum
        );

        const respCount = Number(
          ques?.responses_count ??
            ques?.response_count ??
            (qResps.length > 0 ? qResps.length : respondentsCount)
        );

        if (isChoice) {
          const configuredOptions = parseQuestionOptions(ques, []);
          const optionCounts = new Map(
            configuredOptions.map((opt) => [opt, 0])
          );

          if (Array.isArray(ques?.option_breakdown) && ques.option_breakdown.length > 0) {
            ques.option_breakdown.forEach((item) => {
              const lbl = String(item?.label || item?.option || '').trim();
              if (lbl) optionCounts.set(lbl, Number(item?.count || 0));
            });
          } else {
            qResps.forEach((r) => {
              const picked = parseSelectedChoices(r?.answer_text, isCheckbox);
              picked.forEach((choice) => {
                optionCounts.set(choice, (optionCounts.get(choice) || 0) + 1);
              });
            });
          }

          const totalBase =
            qResps.length > 0 ? qResps.length : Math.max(0, respCount);

          const sortedBreakdown = Array.from(optionCounts.entries())
            .map(([label, count]) => ({
              label,
              count,
              pct:
                totalBase > 0
                  ? Math.min(100, Math.round((count / totalBase) * 100))
                  : 0,
            }))
            .sort((a, b) => b.count - a.count);

          const topOption =
            sortedBreakdown[0] && sortedBreakdown[0].count > 0
              ? sortedBreakdown[0]
              : null;

          return {
            ...ques,
            index: idx,
            normalizedType,
            isChoice: true,
            isCheckbox,
            responseCount: respCount,
            optionBreakdown: sortedBreakdown,
            topOption,
          };
        }

        const openSamples = qResps
          .map((r) => String(r?.answer_text || '').trim())
          .filter(Boolean);

        return {
          ...ques,
          index: idx,
          normalizedType,
          isChoice: false,
          isCheckbox: false,
          responseCount: respCount,
          optionBreakdown: [],
          topOption: null,
          sampleResponse:
            ques?.top_response ||
            ques?.sample_response ||
            openSamples[0] ||
            '',
        };
      });

      const firstChoiceWithLeader = enrichedQuestions.find(
        (q) => q.isChoice && q.topOption
      );

      const topChoiceSummary = firstChoiceWithLeader
        ? {
            label: firstChoiceWithLeader.topOption.label,
            pct: firstChoiceWithLeader.topOption.pct,
            count: firstChoiceWithLeader.topOption.count,
            questionText: firstChoiceWithLeader.question_text,
          }
        : null;

      const responseRatePct =
        totalAttended > 0
          ? Math.min(
              100,
              Number(((respondentsCount / totalAttended) * 100).toFixed(1))
            )
          : Number(evalInfo.response_rate_pct ?? 0);

      const certificatesSent = Number(
        m.certificates_sent_count ??
          certStats.sent ??
          m.certificates_issued_count ??
          0
      );

      const templateObj = Array.isArray(ev.evaluation_templates)
        ? ev.evaluation_templates[0]
        : ev.evaluation_templates;

      const resolvedStatus =
        ev.event_status || ev.approval_status || 'Unpublished';

      return {
        event_id: ev.event_id,
        title: ev.title || 'Untitled Department Event',
        modality: ev.modality || 'Campus Facility',
        audienceScope: ev.audience_scope || 'Department-Only',
        requirementType,
        requiredYearLevel,
        yearLevel,
        venueName,
        eventDateRaw,
        eventDate: formatDateDisplay(eventDateRaw, 'TBA'),
        eventStatus: resolvedStatus,
        templateName:
          templateObj?.template_name ||
          evalInfo.template_name ||
          ev.template_name ||
          'No Template Linked',
        evaluationStatus: ev.evaluation_unlocked ? 'Unlocked' : 'Locked',
        regCount,
        preRegAttended,
        walkInCount,
        totalAttended,
        requiredStudentsCount,
        attendanceRatePct,
        attendanceRateDisplay,
        attendanceRateBasis,
        respondentsCount,
        responseRatePct,
        responseRateLabel: `${responseRatePct.toFixed(1)}%`,
        certificatesSent,
        topChoiceSummary,
        questions: enrichedQuestions,
      };
    });
  }, [
    termEvents,
    evaluationByEventId,
    certificatesByEventId,
    activeMasterlistEntries,
  ]);

  // Term & Drill-down KPIs
  const reportKpis = useMemo(() => {
    const totalEvents = enrichedTermEvents.length;
    const completedEvents = enrichedTermEvents.filter(
      (ev) => String(ev.eventStatus || '').toLowerCase() === 'completed'
    ).length;

    const totalAttended = enrichedTermEvents.reduce(
      (sum, ev) => sum + Number(ev.totalAttended || 0),
      0
    );

    const eventsWithAttendanceBase = enrichedTermEvents.filter((ev) => {
      const isReq =
        ev.requirementType === 'Department Required' ||
        ev.requirementType === 'Year Level Required';
      return isReq && ev.requiredStudentsCount > 0 ? true : ev.regCount > 0;
    });

    const avgAttendanceRate =
      eventsWithAttendanceBase.length > 0
        ? Number(
            (
              eventsWithAttendanceBase.reduce(
                (sum, ev) => sum + Number(ev.attendanceRatePct || 0),
                0
              ) / eventsWithAttendanceBase.length
            ).toFixed(1)
          )
        : 0;

    const scopeEvents =
      activeTab === 'question_breakdown' && selectedEventId !== 'all'
        ? enrichedTermEvents.filter(
            (ev) => String(ev.event_id) === String(selectedEventId)
          )
        : enrichedTermEvents;

    const scopeAttended = scopeEvents.reduce(
      (sum, ev) => sum + Number(ev.totalAttended || 0),
      0
    );
    const scopeRespondents = scopeEvents.reduce(
      (sum, ev) => sum + Number(ev.respondentsCount || 0),
      0
    );
    const evaluatedEventsCount = scopeEvents.filter(
      (ev) => Number(ev.respondentsCount || 0) > 0
    ).length;

    const overallResponseRatePct =
      scopeAttended > 0
        ? Math.min(
            100,
            Number(((scopeRespondents / scopeAttended) * 100).toFixed(1))
          )
        : 0;

    const totalRespondents = enrichedTermEvents.reduce(
      (sum, ev) => sum + Number(ev.respondentsCount || 0),
      0
    );
    const totalCertificatesSent = enrichedTermEvents.reduce(
      (sum, ev) => sum + Number(ev.certificatesSent || 0),
      0
    );

    return {
      totalEvents,
      completedEvents,
      totalAttended,
      avgAttendanceRate,
      overallResponseRatePct,
      scopeRespondents,
      evaluatedEventsCount,
      totalRespondents,
      totalCertificatesSent,
    };
  }, [enrichedTermEvents, activeTab, selectedEventId]);

  const availableVenues = useMemo(() => {
    const unique = new Set();
    enrichedTermEvents.forEach((ev) => {
      if (ev.venueName) unique.add(ev.venueName);
    });
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [enrichedTermEvents]);

  const availableYearLevels = useMemo(() => {
    const cap = Math.max(4, Number.isFinite(maxYearLevel) ? maxYearLevel : 4);
    const levels = new Set(Array.from({ length: cap }, (_, i) => i + 1));
    enrichedTermEvents.forEach((ev) => {
      if (ev.requiredYearLevel) levels.add(ev.requiredYearLevel);
    });
    return Array.from(levels).sort((a, b) => a - b);
  }, [maxYearLevel, enrichedTermEvents]);

  useEffect(() => {
    if (venueFilter === 'all') return;
    if (!availableVenues.includes(venueFilter)) {
      setVenueFilter('all');
    }
  }, [availableVenues, venueFilter]);

  const handleDrillDownToQuestions = useCallback(
    (eventId, subView = 'questions') => {
      setSelectedEventId(String(eventId));
      setEvalSubView(subView);
      setSelectedStudentSubmission(null);
      setQuestionTypeFilter('all');
      setRequiredFilter('all');
      setSearchQuery('');
      setActiveTab('question_breakdown');
    },
    []
  );

  // TAB 1 ROWS: Department Events & Participation Summary
  const eventSummaryRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return enrichedTermEvents
      .filter((ev) => {
        if (modalityFilter !== 'all' && ev.modality !== modalityFilter) {
          return false;
        }
        if (venueFilter !== 'all' && ev.venueName !== venueFilter) {
          return false;
        }
        if (scopeFilter !== 'all' && ev.audienceScope !== scopeFilter) {
          return false;
        }
        if (
          requirementTypeFilter !== 'all' &&
          ev.requirementType !== requirementTypeFilter
        ) {
          return false;
        }
        if (
          yearLevelFilter !== 'all' &&
          String(ev.requiredYearLevel ?? '') !== String(yearLevelFilter)
        ) {
          return false;
        }
        if (
          eventStatusFilter !== 'all' &&
          ev.eventStatus !== eventStatusFilter
        ) {
          return false;
        }
        if (!matchesDateRange(ev.eventDateRaw, startDate, endDate)) {
          return false;
        }
        if (!q) return true;
        return (
          String(ev.event_id).toLowerCase().includes(q) ||
          String(ev.title).toLowerCase().includes(q) ||
          String(ev.venueName).toLowerCase().includes(q) ||
          String(ev.audienceScope).toLowerCase().includes(q) ||
          String(ev.requirementType).toLowerCase().includes(q) ||
          String(ev.yearLevel).toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const da = new Date(a.eventDateRaw || 0).getTime();
        const db = new Date(b.eventDateRaw || 0).getTime();
        return (Number.isNaN(db) ? 0 : db) - (Number.isNaN(da) ? 0 : da);
      });
  }, [
    enrichedTermEvents,
    modalityFilter,
    venueFilter,
    scopeFilter,
    requirementTypeFilter,
    yearLevelFilter,
    eventStatusFilter,
    startDate,
    endDate,
    searchQuery,
  ]);

  // TAB 2 ROWS: Event Evaluation & Certification Summary
  const evaluationSummaryRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return enrichedTermEvents.filter((ev) => {
      if (
        evalGateFilter !== 'all' &&
        ev.evaluationStatus !== evalGateFilter
      ) {
        return false;
      }
      if (venueFilter !== 'all' && ev.venueName !== venueFilter) {
        return false;
      }
      if (
        eventStatusFilter !== 'all' &&
        ev.eventStatus !== eventStatusFilter
      ) {
        return false;
      }
      if (!matchesDateRange(ev.eventDateRaw, startDate, endDate)) {
        return false;
      }
      if (!q) return true;
      return (
        String(ev.event_id).toLowerCase().includes(q) ||
        String(ev.title).toLowerCase().includes(q) ||
        String(ev.templateName).toLowerCase().includes(q) ||
        String(ev.topChoiceSummary?.label || '').toLowerCase().includes(q)
      );
    });
  }, [
    enrichedTermEvents,
    evalGateFilter,
    venueFilter,
    eventStatusFilter,
    startDate,
    endDate,
    searchQuery,
  ]);

  // TAB 3A ROWS: Event Evaluation Question & Choice Distribution Breakdown
  const questionBreakdownRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const allRows = [];

    enrichedTermEvents.forEach((ev) => {
      if (
        selectedEventId !== 'all' &&
        String(ev.event_id) !== String(selectedEventId)
      ) {
        return;
      }

      ev.questions.forEach((ques, idx) => {
        const qType = ques.normalizedType;
        if (questionTypeFilter !== 'all' && qType !== questionTypeFilter) {
          return;
        }

        const isReqLabel = ques.is_required === false ? 'No' : 'Yes';
        if (requiredFilter !== 'all' && isReqLabel !== requiredFilter) {
          return;
        }

        const respCount = Number(ques.responseCount || 0);
        let topSummary = 'No responses yet';
        let breakdownSummary = '—';

        if (ques.isChoice) {
          if (ques.topOption) {
            topSummary = `${ques.topOption.label} (${ques.topOption.pct}%)`;
          }
          if (ques.optionBreakdown.length > 0) {
            breakdownSummary = ques.optionBreakdown
              .map((opt) => `${opt.label}: ${opt.count} (${opt.pct}%)`)
              .join(' · ');
          }
        } else if (ques.sampleResponse) {
          topSummary = `"${ques.sampleResponse}"`;
          breakdownSummary = `${respCount} ${
            respCount === 1 ? 'text entry' : 'text entries'
          }`;
        }

        const rowObj = {
          rowKey: `${ev.event_id}_${ques.question_id || idx}`,
          event_id: ev.event_id,
          eventTitle: ev.title,
          questionNumber: `Q${idx + 1}`,
          questionText: ques.question_text || '—',
          questionType: qType,
          isChoice: ques.isChoice,
          isCheckbox: ques.isCheckbox,
          optionBreakdown: ques.optionBreakdown,
          topOption: ques.topOption,
          isRequired: isReqLabel,
          responseCount: respCount,
          topSummary,
          breakdownSummary,
        };

        if (q) {
          const hay = `${rowObj.event_id} ${rowObj.eventTitle} ${rowObj.questionText} ${rowObj.topSummary} ${rowObj.breakdownSummary}`.toLowerCase();
          if (!hay.includes(q)) return;
        }

        allRows.push(rowObj);
      });
    });

    return allRows;
  }, [
    enrichedTermEvents,
    selectedEventId,
    questionTypeFilter,
    requiredFilter,
    searchQuery,
  ]);

  // TAB 3B COLUMNS & ROWS: Individual Student Evaluation Responses
  const activeStudentQuestions = useMemo(() => {
    const targetEvents =
      selectedEventId !== 'all'
        ? enrichedTermEvents.filter(
            (ev) => String(ev.event_id) === String(selectedEventId)
          )
        : enrichedTermEvents;

    const seen = new Set();
    const cols = [];
    targetEvents.forEach((ev) => {
      (ev.questions || []).forEach((ques) => {
        const qId = String(ques.question_id);
        if (!qId || seen.has(qId)) return;
        seen.add(qId);
        cols.push({
          question_id: qId,
          code: `Q${cols.length + 1}`,
          question_text: ques.question_text || `Question ${cols.length + 1}`,
          question_type: ques.normalizedType,
          isChoice: ques.isChoice,
          isCheckbox: ques.isCheckbox,
        });
      });
    });
    return cols;
  }, [enrichedTermEvents, selectedEventId]);

  const studentEvaluationRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const eventMap = new Map(
      enrichedTermEvents.map((ev) => [String(ev.event_id), ev])
    );

    let sourceSubmissions = [];
    if (studentSubmissionsList.length > 0) {
      sourceSubmissions = studentSubmissionsList;
    } else {
      const grouped = new Map();
      termEvents.forEach((ev) => {
        (ev.evaluation_responses || []).forEach((r) => {
          const stuId = Number(r.student_id || 0);
          const key = `${ev.event_id}::${stuId || r.response_id}`;
          const stuObj = Array.isArray(r.students)
            ? r.students[0]
            : Array.isArray(r.users)
              ? r.users[0]
              : r.students || r.users;
          if (!grouped.has(key)) {
            grouped.set(key, {
              event_id: ev.event_id,
              event_title: ev.title,
              student_id: stuId,
              student_name:
                r.student_name || stuObj?.fullname || `Student #${stuId}`,
              dwcc_id_number:
                r.dwcc_id_number || stuObj?.dwcc_id_number || '—',
              submitted_at: r.submitted_at || null,
              answers: {},
            });
          }
          const item = grouped.get(key);
          if (
            r.submitted_at &&
            (!item.submitted_at ||
              new Date(r.submitted_at) > new Date(item.submitted_at))
          ) {
            item.submitted_at = r.submitted_at;
          }
          if (r.question_id != null) {
            item.answers[String(r.question_id)] = r.answer_text ?? '';
          }
        });
      });
      sourceSubmissions = Array.from(grouped.values());
    }

    return sourceSubmissions
      .filter((sub) => {
        const evId = String(sub.event_id || '');
        if (!eventMap.has(evId)) return false;
        if (selectedEventId !== 'all' && evId !== String(selectedEventId)) {
          return false;
        }
        return true;
      })
      .map((sub, idx) => {
        const evMeta = eventMap.get(String(sub.event_id));
        const answersObj = sub.answers || {};

        const eventQuestions =
          evMeta?.questions?.length > 0
            ? evMeta.questions.map((ques, qIdx) => ({
                question_id: String(ques.question_id),
                code: `Q${qIdx + 1}`,
                question_text: ques.question_text || `Question ${qIdx + 1}`,
                question_type: ques.normalizedType,
                isChoice: ques.isChoice,
                isCheckbox: ques.isCheckbox,
              }))
            : activeStudentQuestions;

        const formattedAnswersMap = {};
        const questionAnswers = eventQuestions.map((col) => {
          const rawAns = answersObj[col.question_id] ?? '—';
          const picks =
            col.isChoice && rawAns !== '—'
              ? parseSelectedChoices(rawAns, col.isCheckbox)
              : [];
          const displayAnswer =
            picks.length > 0 ? picks.join(', ') : String(rawAns);

          formattedAnswersMap[col.question_id] = displayAnswer;

          return {
            ...col,
            answer: displayAnswer,
            picks,
          };
        });

        return {
          rowKey: `${sub.event_id}_${sub.student_id || idx}`,
          event_id: sub.event_id,
          eventTitle: evMeta?.title || sub.event_title || sub.event_id,
          dwccIdNumber: sub.dwcc_id_number || '—',
          studentName: sub.student_name || 'Unknown Student',
          submittedAtRaw: sub.submitted_at || '',
          submittedAt: formatDateTimeDisplay(sub.submitted_at),
          answers: formattedAnswersMap,
          questionAnswers,
        };
      })
      .sort(
        (a, b) =>
          new Date(a.submittedAtRaw || 0).getTime() -
          new Date(b.submittedAtRaw || 0).getTime()
      )
      .filter((row) => {
        if (!q) return true;
        const answersText = Object.values(row.answers || {}).join(' ');
        const hay = `${row.event_id} ${row.eventTitle} ${row.dwccIdNumber} ${row.studentName} ${answersText}`.toLowerCase();
        return hay.includes(q);
      });
  }, [
    studentSubmissionsList,
    enrichedTermEvents,
    termEvents,
    selectedEventId,
    activeStudentQuestions,
    searchQuery,
  ]);

  useEffect(() => {
    if (!selectedStudentSubmission) return;
    const stillVisible = studentEvaluationRows.some(
      (r) => r.rowKey === selectedStudentSubmission.rowKey
    );
    if (!stillVisible) {
      setSelectedStudentSubmission(null);
    }
  }, [studentEvaluationRows, selectedStudentSubmission]);

  const selectedEventMeta = useMemo(() => {
    if (selectedEventId === 'all') return null;
    return (
      enrichedTermEvents.find(
        (ev) => String(ev.event_id) === String(selectedEventId)
      ) || null
    );
  }, [enrichedTermEvents, selectedEventId]);

  const currentTabMeta =
    OFFICER_REPORT_TABS.find((t) => t.id === activeTab) ||
    OFFICER_REPORT_TABS[0];

  const activeRows = useMemo(() => {
    switch (activeTab) {
      case 'events':
        return eventSummaryRows;
      case 'evaluations':
        return evaluationSummaryRows;
      case 'question_breakdown':
        return evalSubView === 'students'
          ? studentEvaluationRows
          : questionBreakdownRows;
      default:
        return [];
    }
  }, [
    activeTab,
    evalSubView,
    eventSummaryRows,
    evaluationSummaryRows,
    questionBreakdownRows,
    studentEvaluationRows,
  ]);

  const resetTableFilters = useCallback(() => {
    setSearchQuery('');
    setModalityFilter('all');
    setVenueFilter('all');
    setScopeFilter('all');
    setRequirementTypeFilter('all');
    setYearLevelFilter('all');
    setEventStatusFilter('all');
    setEvalGateFilter('all');
    setSelectedEventId('all');
    setSelectedStudentSubmission(null);
    setQuestionTypeFilter('all');
    setRequiredFilter('all');
    setStartDate('');
    setEndDate('');
  }, []);

  const hasActiveTableFilters = Boolean(
    searchQuery.trim() ||
      modalityFilter !== 'all' ||
      venueFilter !== 'all' ||
      scopeFilter !== 'all' ||
      requirementTypeFilter !== 'all' ||
      yearLevelFilter !== 'all' ||
      eventStatusFilter !== 'all' ||
      evalGateFilter !== 'all' ||
      selectedEventId !== 'all' ||
      questionTypeFilter !== 'all' ||
      requiredFilter !== 'all' ||
      startDate ||
      endDate
  );

  const displaySY = formatDisplaySchoolYear(lockedSchoolYear);
  const displaySem = sanitizeSemester(semester) || '1st & 2nd Semesters';
  const activeTermLabel = `${displaySY} · ${displaySem}`;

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

  const buildAttendeeExportPayload = () => {
    const sySlug = normalizeSchoolYear(lockedSchoolYear) || 'Term_Year';
    const semSlug = (sanitizeSemester(semester) || '1st_2nd_Sem').replace(
      /\s+/g,
      '_'
    );
    const evId = attendeeModalEvent?.event_id || 'Event';

    return {
      profile,
      reportTitle: `Verified Attendance Roster — ${attendeeModalEvent?.title || evId}`,
      reportSubtitle: `Event ID: ${evId} · Venue: ${attendeeModalEvent?.venueName || 'TBA'} · Date: ${attendeeModalEvent?.eventDate || 'TBA'}`,
      scopeLabel: `${departmentCode} — ${departmentName}`,
      academicTerm: activeTermLabel,
      generatedAt: syncedTimestampText,
      baseFilename: `DWCC_${departmentCode}_Attendees_${evId}_${sySlug}_${semSlug}`,
      headers: [
        '#',
        'DWCC ID',
        'Student Name',
        'Course & Year',
        'Participant Type',
        'Checked-In At',
      ],
      rows: filteredAttendees.map((att, index) => [
        index + 1,
        att.dwccId,
        att.fullname,
        att.courseAndYear,
        att.participantType,
        att.checkedInAt,
      ]),
      columnStyles: {
        0: { cellWidth: 10, halign: 'right' },
        1: { cellWidth: 26 },
        2: { cellWidth: 52 },
        3: { cellWidth: 34 },
        4: { cellWidth: 28 },
      },
    };
  };

  const handleExportAttendeesCsv = () => {
    const { baseFilename, ...csvPayload } = buildAttendeeExportPayload();
    delete csvPayload.columnStyles;
    exportSystemReportCsv({
      ...csvPayload,
      filename: `${baseFilename}.csv`,
    });
  };

  const handleExportAttendeesPdf = () => {
    const { baseFilename, ...pdfPayload } = buildAttendeeExportPayload();
    exportSystemReportPdf({
      ...pdfPayload,
      filename: `${baseFilename}.pdf`,
    });
  };

  const buildExportPayload = () => {
    const sySlug = normalizeSchoolYear(lockedSchoolYear) || 'Term_Year';
    const semSlug = (sanitizeSemester(semester) || '1st_2nd_Sem').replace(
      /\s+/g,
      '_'
    );

    const baseMeta = {
      profile,
      reportTitle: currentTabMeta.title,
      reportSubtitle: currentTabMeta.description,
      scopeLabel: `${departmentCode} — ${departmentName}`,
      academicTerm: activeTermLabel,
      generatedAt: syncedTimestampText,
    };

    if (activeTab === 'events') {
      return {
        ...baseMeta,
        baseFilename: `DWCC_${departmentCode}_Officer_Events_Participation_${sySlug}_${semSlug}`,
        headers: [
          'Event ID',
          'Event Title',
          'Modality',
          'Audience Scope',
          'Requirement Type',
          'Required Year Level',
          'Venue',
          'Event Date',
          'Registered',
          'Pre-Reg Attended',
          'Walk-Ins',
          'Total Attended',
          'Attendance Rate',
          'Event Status',
        ],
        rows: eventSummaryRows.map((ev) => [
          ev.event_id,
          ev.title,
          ev.modality,
          ev.audienceScope,
          ev.requirementType,
          ev.yearLevel || '—',
          ev.venueName,
          ev.eventDate,
          ev.regCount,
          ev.preRegAttended,
          ev.walkInCount,
          ev.totalAttended,
          `${ev.attendanceRateDisplay} (${ev.attendanceRateBasis})`,
          ev.eventStatus,
        ]),
        columnStyles: {
          0: { cellWidth: 22 },
          1: { cellWidth: 38 },
          8: { halign: 'right' },
          9: { halign: 'right' },
          10: { halign: 'right' },
          11: { halign: 'right' },
          12: { halign: 'right' },
        },
      };
    }

    if (activeTab === 'evaluations') {
      return {
        ...baseMeta,
        baseFilename: `DWCC_${departmentCode}_Officer_Evaluations_Certificates_${sySlug}_${semSlug}`,
        headers: [
          'Event ID',
          'Event Title',
          'Evaluation Template',
          'Evaluation Status',
          'Verified Attended',
          'Survey Respondents',
          'Response Rate',
          'Certificates Sent',
          'Leading Choice / Summary',
        ],
        rows: evaluationSummaryRows.map((ev) => [
          ev.event_id,
          ev.title,
          ev.templateName,
          ev.evaluationStatus,
          ev.totalAttended,
          ev.respondentsCount,
          ev.responseRateLabel,
          ev.certificatesSent,
          ev.topChoiceSummary
            ? `${ev.topChoiceSummary.label} (${ev.topChoiceSummary.pct}%)`
            : 'No Responses Yet',
        ]),
        columnStyles: {
          0: { cellWidth: 22 },
          1: { cellWidth: 42 },
          2: { cellWidth: 40 },
          4: { halign: 'right' },
          5: { halign: 'right' },
          6: { halign: 'right' },
          7: { halign: 'right' },
        },
      };
    }

    const eventSuffix = selectedEventId !== 'all' ? `_${selectedEventId}` : '';

    if (evalSubView === 'students') {
      return {
        ...baseMeta,
        reportTitle: 'Individual Student Evaluation Responses',
        baseFilename: `DWCC_${departmentCode}_Officer_Student_Evaluations${eventSuffix}_${sySlug}_${semSlug}`,
        headers: [
          'Event ID',
          'DWCC ID',
          'Student Name',
          'Submitted At',
          ...activeStudentQuestions.map(
            (col) => `${col.code}: ${col.question_text}`
          ),
        ],
        rows: studentEvaluationRows.map((row) => [
          row.event_id,
          row.dwccIdNumber,
          row.studentName,
          row.submittedAt,
          ...activeStudentQuestions.map(
            (col) => row.answers[col.question_id] ?? '—'
          ),
        ]),
        columnStyles: {
          0: { cellWidth: 22 },
          1: { cellWidth: 18 },
          2: { cellWidth: 34 },
        },
      };
    }

    return {
      ...baseMeta,
      baseFilename: `DWCC_${departmentCode}_Officer_Evaluation_Choice_Breakdown${eventSuffix}_${sySlug}_${semSlug}`,
      headers: [
        'Event ID',
        'Event Title',
        'Q#',
        'Evaluation Question',
        'Question Type',
        'Required',
        'Responses',
        'Top Option / Summary',
        'Option Breakdown',
      ],
      rows: questionBreakdownRows.map((q) => [
        q.event_id,
        q.eventTitle,
        q.questionNumber,
        q.questionText,
        q.questionType,
        q.isRequired,
        q.responseCount,
        q.topSummary,
        q.breakdownSummary,
      ]),
      columnStyles: {
        0: { cellWidth: 22 },
        1: { cellWidth: 36 },
        2: { cellWidth: 10 },
        3: { cellWidth: 56 },
        6: { halign: 'right' },
      },
    };
  };

  const handleExportPdf = () => {
    const { baseFilename, ...payload } = buildExportPayload();
    exportSystemReportPdf({
      ...payload,
      filename: `${baseFilename}.pdf`,
    });
  };

  const handleExportCsv = () => {
    const { baseFilename, ...csvPayload } = buildExportPayload();
    delete csvPayload.columnStyles;
    exportSystemReportCsv({
      ...csvPayload,
      filename: `${baseFilename}.csv`,
    });
  };

  const headerSelectors = (
    <div className="flex items-center gap-4 rounded-2xl border border-[#DCE8E0] bg-[#F7FAF8] px-4 py-2">
      <div className="flex items-center gap-2.5">
        <div>
          <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 leading-none">
            ACADEMIC YEAR
          </span>
          <p className="text-xs font-bold text-gray-900 mt-1.5 leading-none flex items-center gap-1.5">
            <span>{displaySY}</span>
            {isTermActive && (
              <span className="text-[10px] font-semibold text-[#1D4B2C]">
              (Active)
            </span>
            )}
          </p>
        </div>
      </div>

      <div className="h-7 w-px bg-[#C6DFCF]" />

      <div>
        <label
          htmlFor="reports-sem-select"
          className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 leading-none"
        >
          SEMESTER
        </label>
        <select
          id="reports-sem-select"
          value={sanitizeSemester(semester)}
          onChange={(e) => {
            userSelectedSemRef.current = true;
            setSemester(sanitizeSemester(e.target.value));
          }}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-3 leading-none"
        >
          <option value="">All Semesters</option>
          {SEMESTER_OPTIONS.map((sem) => (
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
      portalLabel="DEPARTMENT OFFICER"
      sectionLabel="WORKSPACE"
      navItems={OFFICER_NAV_ITEMS}
      headerTitle="Department Officer Reports"
      headerSubtitle="Departmental events, attendance logs, and post-event evaluation outcomes"
      headerCenter={headerSelectors}
      footerTagline={`Term-scoped access · ${departmentName} (${displaySY})`}
    >
      <div className="space-y-6">
        {/* INSTITUTIONAL BANNER HEADER */}
        <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE8E0] pb-4">
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                DIVINE WORD COLLEGE OF CALAPAN · {departmentName.toUpperCase()}
              </p>
              <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 mt-1">
                Department Officer Reports
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Departmental event participation, post-event evaluation outcomes, and certificate issuance for your term{' '}
                <span className="font-semibold text-gray-900">
                  {activeTermLabel}
                </span>
                .
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => loadTermDepartmentData(true)}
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
                onClick={handleExportCsv}
                disabled={loading || activeRows.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C5D9CE] bg-white hover:bg-[#F2F7F4] text-xs font-semibold text-[#1D4B2C] transition-colors shadow-2xs disabled:opacity-45 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export as CSV</span>
              </button>

              <button
                type="button"
                onClick={handleExportPdf}
                disabled={loading || activeRows.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#163B22] text-white text-xs font-semibold transition-colors shadow-2xs disabled:opacity-45 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Export as PDF</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 text-xs">
            <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  Assigned Officer Term
                </p>
                <p className="font-bold text-gray-900 mt-0.5">
                  {activeTermLabel}
                </p>
              </div>
              {!loading && enrichedTermEvents.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums">
                  <CheckCircle2 className="w-3 h-3" />
                  {enrichedTermEvents.length}{' '}
                  {enrichedTermEvents.length === 1 ? 'event' : 'events'} in
                  scope
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                  <AlertCircle className="w-3 h-3" />
                  No events in selected term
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

        {/* 4-CARD KPI SUMMARY STRIP */}
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* KPI 1: Department Events */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Department Events
              </p>
              <p className="mt-2.5 text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 tabular-nums">
                {loading ? '—' : reportKpis.totalEvents}
              </p>
              <p className="mt-1 text-[11px] font-medium text-[#1D4B2C] tabular-nums">
                {loading
                  ? 'Loading term scope...'
                  : `${reportKpis.completedEvents} completed · ${activeTermLabel}`}
              </p>
            </div>
            <span className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] inline-flex items-center justify-center shrink-0">
              <CalendarDays className="w-4 h-4" />
            </span>
          </div>

          {/* KPI 2: Avg. Attendance Rate */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Avg. Attendance Rate
              </p>
              <p className="mt-2.5 text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 tabular-nums">
                {loading ? '—' : `${reportKpis.avgAttendanceRate.toFixed(1)}%`}
              </p>
              <p className="mt-1 text-[11px] text-gray-500 tabular-nums">
                {loading
                  ? 'Calculating check-ins...'
                  : `${reportKpis.totalAttended.toLocaleString()} verified check-ins`}
              </p>
            </div>
            <span className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] inline-flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </span>
          </div>

          {/* KPI 3: Survey Response Rate */}
          <div
            onClick={() => {
              setActiveTab('question_breakdown');
              setEvalSubView('questions');
              setSelectedStudentSubmission(null);
            }}
            title="Click to inspect question-level choice breakdown"
            className="rounded-2xl border border-[#C5D9CE] bg-[#FAFDFB] p-5 shadow-2xs flex items-start justify-between gap-3 cursor-pointer hover:border-[#1D4B2C] transition-colors"
          >
            <div>
              <p className="text-xs font-semibold text-[#1D4B2C]">
                Survey Response Rate
              </p>
              <div className="mt-2.5 flex items-baseline gap-1.5">
                <span className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 tabular-nums">
                  {loading
                    ? '—'
                    : `${reportKpis.overallResponseRatePct.toFixed(1)}%`}
                </span>
              </div>
              <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums">
                  {loading
                    ? 'Loading...'
                    : `${reportKpis.scopeRespondents.toLocaleString()} respondents`}
                </span>
                {!loading && reportKpis.evaluatedEventsCount > 0 && (
                  <span className="text-[11px] text-gray-500 tabular-nums">
                    ({reportKpis.evaluatedEventsCount}{' '}
                    {reportKpis.evaluatedEventsCount === 1 ? 'event' : 'events'})
                  </span>
                )}
              </div>
            </div>
            <span className="w-9 h-9 rounded-xl bg-[#1D4B2C] text-white inline-flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-4 h-4" />
            </span>
          </div>

          {/* KPI 4: Certificates Dispatched */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Certificates Dispatched
              </p>
              <p className="mt-2.5 text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 tabular-nums">
                {loading
                  ? '—'
                  : reportKpis.totalCertificatesSent.toLocaleString()}
              </p>
              <p className="mt-1 text-[11px] text-gray-500 tabular-nums">
                {loading
                  ? 'Checking respondents...'
                  : `${reportKpis.totalRespondents.toLocaleString()} total survey respondents`}
              </p>
            </div>
            <span className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] inline-flex items-center justify-center shrink-0">
              <Award className="w-4 h-4" />
            </span>
          </div>
        </section>

        {/* ERROR BANNER */}
        {errorMsg && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        {/* 3 REPORT TABS */}
        <div className="flex flex-wrap gap-2 border-b border-gray-200 pb-3">
          {OFFICER_REPORT_TABS.map((tab) => {
            const isActive = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  resetTableFilters();
                }}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[#1D4B2C] text-white shadow-2xs'
                    : 'bg-white border border-gray-200 text-gray-600 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C]'
                }`}
              >
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* LIVE REPORT TABLE & FILTER TOOLBAR */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <BarChart3 className="w-4 h-4 text-[#1D4B2C]" />
                <h2 className="text-base font-bold text-gray-900">
                  {currentTabMeta.title}
                </h2>
                {!loading && (
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums">
                    {activeRows.length}{' '}
                    {activeRows.length === 1 ? 'record' : 'records'}
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                {currentTabMeta.description}
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap shrink-0">
              {activeTab === 'question_breakdown' && (
                <div className="inline-flex rounded-xl border border-gray-200 bg-gray-50 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setEvalSubView('questions');
                      setSelectedStudentSubmission(null);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                      evalSubView === 'questions'
                        ? 'bg-[#1D4B2C] text-white shadow-2xs'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>Choice Breakdown</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEvalSubView('students')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                      evalSubView === 'students'
                        ? 'bg-[#1D4B2C] text-white shadow-2xs'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>Student Responses</span>
                  </button>
                </div>
              )}

              {hasActiveTableFilters && (
                <button
                  type="button"
                  onClick={resetTableFilters}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-gray-50 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] text-xs font-semibold text-gray-600 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Filters</span>
                </button>
              )}
            </div>
          </div>

          {/* SELECTED EVENT DRILL-DOWN BANNER IN TAB 3 */}
          {activeTab === 'question_breakdown' && selectedEventMeta && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#C5D9CE] bg-[#F2F7F4] px-4 py-3 text-xs">
              <div className="space-y-0.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                  {evalSubView === 'students'
                    ? 'Inspecting Individual Student Evaluation Submissions'
                    : 'Inspecting Event Evaluation Choice Breakdown'}
                </p>
                <p className="font-bold text-gray-900">
                  {selectedEventMeta.event_id} — {selectedEventMeta.title}
                </p>
                <p className="text-gray-600">
                  Template:{' '}
                  <span className="font-semibold text-gray-800">
                    {selectedEventMeta.templateName}
                  </span>{' '}
                  · Response Rate:{' '}
                  <span className="font-bold text-[#1D4B2C]">
                    {selectedEventMeta.responseRateLabel}
                  </span>{' '}
                  ({selectedEventMeta.respondentsCount} Respondents)
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('evaluations');
                    setSelectedStudentSubmission(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#C5D9CE] bg-white hover:bg-gray-50 text-xs font-semibold text-[#1D4B2C] transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Evaluations</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedEventId('all');
                    setSelectedStudentSubmission(null);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-[#1D4B2C] hover:bg-[#163B22] text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  All Events
                </button>
              </div>
            </div>
          )}

          {/* CONTEXTUAL FILTER TOOLBAR PER TAB */}
          {!(
            activeTab === 'question_breakdown' &&
            evalSubView === 'students' &&
            selectedStudentSubmission
          ) && (
            <div className="space-y-2.5">
              {/* Row 1: Full-width search bar */}
              <div className="relative w-full">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    activeTab === 'question_breakdown'
                      ? evalSubView === 'students'
                        ? 'Search student name, DWCC ID, answer...'
                        : 'Search event, question text, option...'
                      : 'Search Event ID, title, venue, requirement...'
                  }
                  className="w-full h-9 pl-8 pr-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-800 placeholder:text-gray-400 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none transition-colors"
                />
              </div>

              {/* Row 2: Contextual filters + date range */}
              <div className="flex flex-wrap items-center gap-2">
                {activeTab === 'events' && (
                  <>
                    <select
                      value={modalityFilter}
                      onChange={(e) => setModalityFilter(e.target.value)}
                      className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none cursor-pointer transition-colors"
                    >
                      <option value="all">All Modalities</option>
                      <option value="Campus Facility">Campus Facility</option>
                      <option value="Online">Online</option>
                    </select>

                    <select
                      value={venueFilter}
                      onChange={(e) => setVenueFilter(e.target.value)}
                      className="h-9 max-w-[180px] px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none cursor-pointer transition-colors truncate"
                    >
                      <option value="all">All Venues</option>
                      {availableVenues.map((venue) => (
                        <option key={venue} value={venue}>
                          {venue}
                        </option>
                      ))}
                    </select>

                    <select
                      value={scopeFilter}
                      onChange={(e) => setScopeFilter(e.target.value)}
                      className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none cursor-pointer transition-colors"
                    >
                      <option value="all">All Audience Scopes</option>
                      <option value="Department-Only">Department-Only</option>
                      <option value="Campus-Wide">Campus-Wide</option>
                    </select>

                    <select
                      value={requirementTypeFilter}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        setRequirementTypeFilter(nextVal);
                        if (nextVal !== 'Year Level Required') {
                          setYearLevelFilter('all');
                        }
                      }}
                      className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none cursor-pointer transition-colors"
                    >
                      <option value="all">All Requirement Types</option>
                      {REQUIREMENT_TYPE_OPTIONS.map((reqType) => (
                        <option key={reqType} value={reqType}>
                          {reqType}
                        </option>
                      ))}
                    </select>

                    {requirementTypeFilter === 'Year Level Required' && (
                      <select
                        value={yearLevelFilter}
                        onChange={(e) => setYearLevelFilter(e.target.value)}
                        className="h-9 px-3 rounded-xl border border-[#C5D9CE] bg-[#F7FAF8] text-xs font-semibold text-[#1D4B2C] focus:border-[#1D4B2C] focus:outline-none cursor-pointer transition-colors"
                      >
                        <option value="all">All Year Levels</option>
                        {availableYearLevels.map((yr) => (
                          <option key={yr} value={String(yr)}>
                            {formatYearLevelOrdinal(yr)}
                          </option>
                        ))}
                      </select>
                    )}

                    <select
                      value={eventStatusFilter}
                      onChange={(e) => setEventStatusFilter(e.target.value)}
                      className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none cursor-pointer transition-colors"
                    >
                      <option value="all">All Event Statuses</option>
                      <option value="Unpublished">Unpublished</option>
                      <option value="Published">Published</option>
                      <option value="Completed">Completed</option>
                      <option value="Cancelled">Cancelled</option>
                    </select>
                  </>
                )}

                {activeTab === 'evaluations' && (
                  <>
                    <select
                      value={evalGateFilter}
                      onChange={(e) => setEvalGateFilter(e.target.value)}
                      className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none cursor-pointer transition-colors"
                    >
                      <option value="all">All Evaluation Statuses</option>
                      <option value="Unlocked">Unlocked</option>
                      <option value="Locked">Locked</option>
                    </select>

                    <select
                      value={venueFilter}
                      onChange={(e) => setVenueFilter(e.target.value)}
                      className="h-9 max-w-[190px] px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none cursor-pointer transition-colors truncate"
                    >
                      <option value="all">All Venues</option>
                      {availableVenues.map((venue) => (
                        <option key={venue} value={venue}>
                          {venue}
                        </option>
                      ))}
                    </select>

                    <select
                      value={eventStatusFilter}
                      onChange={(e) => setEventStatusFilter(e.target.value)}
                      className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none cursor-pointer transition-colors"
                    >
                      <option value="all">All Event Statuses</option>
                      <option value="Unpublished">Unpublished</option>
                      <option value="Published">Published</option>
                      <option value="Completed">Completed</option>
                      <option value="Cancelled">Cancelled</option>
                    </select>
                  </>
                )}

                {activeTab === 'question_breakdown' && (
                  <>
                    <select
                      value={selectedEventId}
                      onChange={(e) => {
                        setSelectedEventId(e.target.value);
                        setSelectedStudentSubmission(null);
                      }}
                      className="h-9 max-w-[260px] px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none cursor-pointer transition-colors truncate"
                    >
                      <option value="all">All Department Events</option>
                      {enrichedTermEvents.map((ev) => (
                        <option key={ev.event_id} value={ev.event_id}>
                          {ev.event_id} — {ev.title}
                        </option>
                      ))}
                    </select>

                    {evalSubView === 'questions' && (
                      <>
                        <select
                          value={questionTypeFilter}
                          onChange={(e) =>
                            setQuestionTypeFilter(e.target.value)
                          }
                          className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none cursor-pointer transition-colors"
                        >
                          <option value="all">All Question Types</option>
                          <option value="Multiple Choice (Radio Button)">
                            Multiple Choice (Radio Button)
                          </option>
                          <option value="Multiple Choice (Checkbox)">
                            Multiple Choice (Checkbox)
                          </option>
                          <option value="Open Text">Open Text</option>
                        </select>

                        <select
                          value={requiredFilter}
                          onChange={(e) => setRequiredFilter(e.target.value)}
                          className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none cursor-pointer transition-colors"
                        >
                          <option value="all">Required &amp; Optional</option>
                          <option value="Yes">Required Only (Yes)</option>
                          <option value="No">Optional Only (No)</option>
                        </select>
                      </>
                    )}
                  </>
                )}

                {activeTab === 'events' && (
                  <div className="h-9 inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-[#F7FAF8] px-2.5 text-xs">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                      Date
                    </span>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      aria-label="Start date"
                      className="h-7 w-[122px] rounded-lg border border-gray-200 bg-white px-2 text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none"
                    />
                    <span className="text-gray-400">–</span>
                    <input
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      aria-label="End date"
                      className="h-7 w-[122px] rounded-lg border border-gray-200 bg-white px-2 text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* DATA TABLES / INDIVIDUAL ANSWER SHEET */}
          <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
            {/* 1. DEPARTMENT EVENTS & PARTICIPATION SUMMARY */}
            {activeTab === 'events' && (
              <table className="w-full table-fixed text-left border-collapse text-xs">
                <colgroup>
                  <col className="w-[9.5%]" />
                  <col className="w-[15.5%]" />
                  <col className="w-[7%]" />
                  <col className="w-[8%]" />
                  <col className="w-[9.5%]" />
                  <col className="w-[8.5%]" />
                  <col className="w-[7.5%]" />
                  <col className="w-[5.5%]" />
                  <col className="w-[5.5%]" />
                  <col className="w-[5.5%]" />
                  <col className="w-[5.5%]" />
                  <col className="w-[6.5%]" />
                  <col className="w-[8%]" />
                  <col className="w-[8%]" />
                </colgroup>
                <thead>
                  <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                    <th className="py-3 px-2">Event ID</th>
                    <th className="py-3 px-2">Event Title</th>
                    <th className="py-3 px-2">Modality</th>
                    <th className="py-3 px-2">Scope</th>
                    <th className="py-3 px-2">Requirement</th>
                    <th className="py-3 px-2">Venue</th>
                    <th className="py-3 px-2">Date</th>
                    <th className="py-3 px-1.5 text-right">Reg.</th>
                    <th className="py-3 px-1.5 text-right">Pre-Reg</th>
                    <th className="py-3 px-1.5 text-right">Walk-In</th>
                    <th className="py-3 px-1.5 text-right">Total</th>
                    <th className="py-3 px-1.5 text-right">Att. Rate</th>
                    <th className="py-3 px-2 text-center">Status</th>
                    <th className="py-3 px-2 text-center">Roster</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {loading ? (
                    <tr>
                      <td colSpan={14} className="py-10 text-center text-gray-400">
                        Loading department events and participation summary...
                      </td>
                    </tr>
                  ) : eventSummaryRows.length === 0 ? (
                    <tr>
                      <td colSpan={14} className="py-10 text-center text-gray-400">
                        No department events matched the selected filters.
                      </td>
                    </tr>
                  ) : (
                    eventSummaryRows.map((ev, idx) => (
                      <tr
                        key={ev.event_id}
                        onClick={() =>
                          handleDrillDownToQuestions(ev.event_id, 'questions')
                        }
                        title="Click to inspect evaluation choice breakdown and student responses"
                        className={`group cursor-pointer transition-colors hover:bg-[#EDF5F0] align-top ${
                          idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                        }`}
                      >
                        <td className="py-3 px-2">
                          <span className="font-mono text-[10px] text-[#1D4B2C] bg-[#E1EFE6]/70 px-1.5 py-0.5 rounded font-semibold inline-block break-all">
                            {ev.event_id}
                          </span>
                        </td>
                        <td className="py-3 px-2 font-bold text-gray-900">
                          <div className="flex items-start gap-1">
                            <span className="group-hover:text-[#1D4B2C] group-hover:underline leading-snug">
                              {ev.title}
                            </span>
                            <ArrowUpRight className="w-3.5 h-3.5 text-gray-400 group-hover:text-[#1D4B2C] shrink-0 mt-0.5" />
                          </div>
                        </td>
                        <td className="py-3 px-2 text-gray-700">
                          {ev.modality}
                        </td>
                        <td className="py-3 px-2 text-gray-700">
                          {ev.audienceScope}
                        </td>
                        <td className="py-3 px-2">
                          <div className="font-medium text-gray-800 leading-snug">
                            {ev.requirementType}
                          </div>
                          {ev.yearLevel && (
                            <span className="mt-1 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]">
                              {ev.yearLevel}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-2 font-medium text-gray-800">
                          {ev.venueName}
                        </td>
                        <td className="py-3 px-2 text-gray-700">
                          {ev.eventDate}
                        </td>
                        <td className="py-3 px-1.5 text-right tabular-nums text-gray-700 font-medium">
                          {ev.regCount}
                        </td>
                        <td className="py-3 px-1.5 text-right tabular-nums text-gray-700">
                          {ev.preRegAttended}
                        </td>
                        <td className="py-3 px-1.5 text-right tabular-nums text-gray-700">
                          {ev.walkInCount}
                        </td>
                        <td className="py-3 px-1.5 text-right tabular-nums font-bold text-gray-900">
                          <button
                            type="button"
                            onClick={(e) => handleOpenAttendeesModal(e, ev)}
                            title="View list of attendees"
                            className="underline decoration-[#1D4B2C]/50 hover:text-[#1D4B2C] hover:decoration-[#1D4B2C] cursor-pointer"
                          >
                            {ev.totalAttended}
                          </button>
                        </td>
                        <td className="py-3 px-1.5 text-right tabular-nums">
                          <div className="font-bold text-[#1D4B2C]">
                            {ev.attendanceRateDisplay}
                          </div>
                          <div className="text-[9px] text-gray-500 leading-tight mt-0.5">
                            {ev.attendanceRateBasis}
                          </div>
                        </td>
                        <td className="py-3 px-2 text-center">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${getStatusBadgeClass(
                              ev.eventStatus
                            )}`}
                          >
                            {ev.eventStatus}
                          </span>
                        </td>
                        <td
                          className="py-3 px-2 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={(e) => handleOpenAttendeesModal(e, ev)}
                            title="View names of students who attended"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#C5D9CE] bg-[#F7FAF8] hover:bg-[#1D4B2C] text-[#1D4B2C] hover:text-white text-[10.5px] font-semibold transition-colors cursor-pointer"
                          >
                            <Eye className="w-3 h-3 shrink-0" />
                            <span>Attendees</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {/* 2. EVENT EVALUATION & CERTIFICATION SUMMARY */}
            {activeTab === 'evaluations' && (
              <table className="w-full table-fixed text-left border-collapse text-xs">
                <colgroup>
                  <col className="w-[12%]" />
                  <col className="w-[20%]" />
                  <col className="w-[17%]" />
                  <col className="w-[8%]" />
                  <col className="w-[6.5%]" />
                  <col className="w-[7%]" />
                  <col className="w-[6.5%]" />
                  <col className="w-[6.5%]" />
                  <col className="w-[16.5%]" />
                </colgroup>
                <thead>
                  <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                    <th className="py-3 px-2.5">Event ID</th>
                    <th className="py-3 px-2.5">Event Title</th>
                    <th className="py-3 px-2.5">Evaluation Template</th>
                    <th className="py-3 px-2.5">Eval Gate</th>
                    <th className="py-3 px-2 text-right">Attended</th>
                    <th className="py-3 px-2 text-right">Respondents</th>
                    <th className="py-3 px-2 text-right">Rate</th>
                    <th className="py-3 px-2 text-right">Certs Sent</th>
                    <th className="py-3 px-2.5">Top Choice / Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {loading ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-gray-400">
                        Loading post-event evaluation and certification summary...
                      </td>
                    </tr>
                  ) : evaluationSummaryRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-gray-400">
                        No evaluation records matched the selected filters.
                      </td>
                    </tr>
                  ) : (
                    evaluationSummaryRows.map((ev, idx) => (
                      <tr
                        key={ev.event_id}
                        onClick={() =>
                          handleDrillDownToQuestions(ev.event_id, 'students')
                        }
                        title="Click to inspect student evaluation responses and choice breakdown"
                        className={`group cursor-pointer transition-colors hover:bg-[#EDF5F0] align-top ${
                          idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                        }`}
                      >
                        <td className="py-3 px-2.5">
                          <span className="font-mono text-[10.5px] text-[#1D4B2C] bg-[#E1EFE6]/70 px-1.5 py-0.5 rounded font-semibold inline-block break-all">
                            {ev.event_id}
                          </span>
                        </td>
                        <td className="py-3 px-2.5 font-bold text-gray-900">
                          <div className="flex items-start gap-1">
                            <span className="group-hover:text-[#1D4B2C] group-hover:underline leading-snug">
                              {ev.title}
                            </span>
                            <ArrowUpRight className="w-3.5 h-3.5 text-gray-400 group-hover:text-[#1D4B2C] shrink-0 mt-0.5" />
                          </div>
                        </td>
                        <td className="py-3 px-2.5 text-gray-700 leading-snug">
                          {ev.templateName}
                        </td>
                        <td className="py-3 px-2.5">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${getStatusBadgeClass(
                              ev.evaluationStatus
                            )}`}
                          >
                            {ev.evaluationStatus}
                          </span>
                        </td>
                        <td className="py-3 px-2 text-right tabular-nums text-gray-700 font-medium">
                          <button
                            type="button"
                            onClick={(e) => handleOpenAttendeesModal(e, ev)}
                            title="View list of attendees"
                            className="underline decoration-[#1D4B2C]/50 hover:text-[#1D4B2C] cursor-pointer"
                          >
                            {ev.totalAttended}
                          </button>
                        </td>
                        <td className="py-3 px-2 text-right tabular-nums font-bold text-gray-900">
                          {ev.respondentsCount}
                        </td>
                        <td className="py-3 px-2 text-right tabular-nums font-semibold text-[#1D4B2C]">
                          {ev.responseRateLabel}
                        </td>
                        <td className="py-3 px-2 text-right tabular-nums font-bold text-[#1D4B2C]">
                          {ev.certificatesSent}
                        </td>
                        <td className="py-3 px-2.5">
                          {ev.topChoiceSummary ? (
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-bold text-gray-900 truncate">
                                  {ev.topChoiceSummary.label}
                                </span>
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums shrink-0">
                                  {ev.topChoiceSummary.pct}%
                                </span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-[#EAF2ED] overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-[#1D4B2C] transition-all duration-300"
                                  style={{
                                    width: `${Math.min(
                                      100,
                                      Math.max(0, ev.topChoiceSummary.pct)
                                    )}%`,
                                  }}
                                />
                              </div>
                            </div>
                          ) : ev.respondentsCount > 0 ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[10.5px] font-semibold bg-[#F2F7F4] text-[#1D4B2C] border border-[#DCE8E0]">
                              {ev.respondentsCount} submitted
                            </span>
                          ) : (
                            <span className="text-xs font-medium text-gray-400">
                              No Responses Yet
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {/* 3A. EVALUATION QUESTION & CHOICE BREAKDOWN */}
            {activeTab === 'question_breakdown' && evalSubView === 'questions' && (
              <table className="w-full table-fixed text-left border-collapse text-xs">
                <colgroup>
                  <col className="w-[11%]" />
                  <col className="w-[15%]" />
                  <col className="w-[4.5%]" />
                  <col className="w-[23.5%]" />
                  <col className="w-[12%]" />
                  <col className="w-[5%]" />
                  <col className="w-[6%]" />
                  <col className="w-[23%]" />
                </colgroup>
                <thead>
                  <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                    <th className="py-3 px-2.5">Event ID</th>
                    <th className="py-3 px-2.5">Event Title</th>
                    <th className="py-3 px-2">Q#</th>
                    <th className="py-3 px-2.5">Evaluation Question</th>
                    <th className="py-3 px-2">Type</th>
                    <th className="py-3 px-2">Req.</th>
                    <th className="py-3 px-2 text-right">Resp.</th>
                    <th className="py-3 px-2.5">Choice Distribution / Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-gray-400">
                        Loading evaluation choice breakdown...
                      </td>
                    </tr>
                  ) : questionBreakdownRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-gray-400">
                        No evaluation questions matched the selected filters.
                      </td>
                    </tr>
                  ) : (
                    questionBreakdownRows.map((item, idx) => (
                      <tr
                        key={item.rowKey}
                        className={`align-top transition-colors hover:bg-[#F2F7F4]/80 ${
                          idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                        }`}
                      >
                        <td className="py-3 px-2.5">
                          <span className="font-mono text-[10.5px] text-[#1D4B2C] bg-[#E1EFE6]/70 px-1.5 py-0.5 rounded font-semibold inline-block break-all">
                            {item.event_id}
                          </span>
                        </td>
                        <td className="py-3 px-2.5 font-bold text-gray-900 leading-snug">
                          {item.eventTitle}
                        </td>
                        <td className="py-3 px-2 font-mono font-bold text-[#1D4B2C]">
                          {item.questionNumber}
                        </td>
                        <td className="py-3 px-2.5 text-gray-800 leading-relaxed">
                          {item.questionText}
                        </td>
                        <td className="py-3 px-2">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-gray-100 text-gray-700 border border-gray-200">
                            {item.questionType}
                          </span>
                        </td>
                        <td className="py-3 px-2 text-gray-600">
                          {item.isRequired}
                        </td>
                        <td className="py-3 px-2 text-right tabular-nums font-bold text-gray-900">
                          {item.responseCount}
                        </td>
                        <td className="py-3 px-2.5">
                          {item.isChoice && item.optionBreakdown.length > 0 ? (
                            <div className="space-y-1.5 tabular-nums">
                              {item.optionBreakdown.map((opt) => {
                                const isLeader =
                                  item.topOption &&
                                  opt.label === item.topOption.label &&
                                  opt.count > 0;
                                return (
                                  <div key={opt.label} className="space-y-0.5">
                                    <div className="flex items-center justify-between gap-2 text-[11px]">
                                      <span
                                        className={`truncate ${
                                          isLeader
                                            ? 'font-bold text-[#1D4B2C]'
                                            : 'text-gray-700'
                                        }`}
                                      >
                                        {opt.label}
                                      </span>
                                      <span className="font-semibold text-gray-800 shrink-0">
                                        {opt.count} ({opt.pct}%)
                                      </span>
                                    </div>
                                    <div className="w-full h-1.5 rounded-full bg-gray-100 overflow-hidden">
                                      <div
                                        className={`h-full rounded-full ${
                                          isLeader
                                            ? 'bg-[#1D4B2C]'
                                            : 'bg-[#1D4B2C]/45'
                                        }`}
                                        style={{ width: `${opt.pct}%` }}
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <span className="text-gray-700 leading-snug">
                              {item.topSummary}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {/* 3B. INDIVIDUAL STUDENT EVALUATION RESPONSES */}
            {activeTab === 'question_breakdown' && evalSubView === 'students' && (
              <>
                {selectedStudentSubmission ? (
                  <div className="p-4 sm:p-5 bg-[#FAFDFB] space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#DCE8E0] pb-3.5">
                      <div className="flex items-start gap-2.5">
                        <UserCheck className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                            Individual Student Answer Sheet ·{' '}
                            {selectedStudentSubmission.event_id}
                          </p>
                          <h3 className="text-sm sm:text-base font-bold text-gray-900 mt-0.5">
                            {selectedStudentSubmission.studentName}{' '}
                            <span className="font-mono text-xs font-normal text-gray-500">
                              ({selectedStudentSubmission.dwccIdNumber})
                            </span>
                          </h3>
                          <p className="text-xs text-gray-500 mt-0.5">
                            {selectedStudentSubmission.eventTitle} · Submitted{' '}
                            {selectedStudentSubmission.submittedAt}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setSelectedStudentSubmission(null)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C5D9CE] bg-white hover:bg-[#F2F7F4] text-xs font-semibold text-[#1D4B2C] transition-colors cursor-pointer self-start shrink-0 shadow-2xs"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Back to Student Responses</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {selectedStudentSubmission.questionAnswers.map((qa) => (
                        <div
                          key={qa.question_id}
                          className="rounded-xl border border-gray-200/80 bg-white p-3.5 text-xs space-y-2 shadow-2xs"
                        >
                          <p className="font-semibold text-gray-800 leading-snug">
                            <span className="font-mono text-[#1D4B2C] mr-1.5">
                              {qa.code}.
                            </span>
                            {qa.question_text}
                          </p>
                          <div className="text-gray-700">
                            {qa.isChoice && qa.picks.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5">
                                {qa.picks.map((choice, cIdx) => (
                                  <span
                                    key={cIdx}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] font-semibold"
                                  >
                                    <Check className="w-3 h-3" />
                                    <span>{choice}</span>
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <p className="text-gray-800 leading-relaxed whitespace-pre-wrap">
                                {qa.answer}
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                        <th className="py-3 px-2.5 w-[130px] whitespace-nowrap">
                          Event ID
                        </th>
                        <th className="py-3 px-2.5 w-[84px] whitespace-nowrap">
                          DWCC ID
                        </th>
                        <th className="py-3 px-2.5 w-[170px] whitespace-nowrap">
                          Student Name
                        </th>
                        <th className="py-3 px-2.5 w-[125px] whitespace-nowrap">
                          Submitted At
                        </th>
                        {activeStudentQuestions.map((col) => (
                          <th
                            key={col.question_id}
                            title={col.question_text}
                            className="py-3 px-2.5 min-w-[150px]"
                          >
                            <div className="font-mono text-[#1D4B2C]">
                              {col.code}
                            </div>
                            <div className="text-[9.5px] font-normal normal-case text-gray-600 line-clamp-2 leading-tight mt-0.5">
                              {col.question_text}
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 bg-white">
                      {loading ? (
                        <tr>
                          <td
                            colSpan={4 + activeStudentQuestions.length}
                            className="py-10 text-center text-gray-400"
                          >
                            Loading individual student evaluation responses...
                          </td>
                        </tr>
                      ) : studentEvaluationRows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={4 + activeStudentQuestions.length}
                            className="py-10 text-center text-gray-400"
                          >
                            No individual student responses matched the selected
                            filters.
                          </td>
                        </tr>
                      ) : (
                        studentEvaluationRows.map((row, idx) => (
                          <tr
                            key={row.rowKey}
                            onClick={() => setSelectedStudentSubmission(row)}
                            title="Click to inspect full student answer sheet"
                            className={`align-top cursor-pointer transition-colors hover:bg-[#EDF5F0] ${
                              idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                            }`}
                          >
                            <td className="py-3 px-2.5 whitespace-nowrap">
                              <span className="font-mono text-[10.5px] text-[#1D4B2C] bg-[#E1EFE6]/70 px-1.5 py-0.5 rounded font-semibold">
                                {row.event_id}
                              </span>
                            </td>
                            <td className="py-3 px-2.5 font-mono text-[11px] font-semibold text-gray-700 whitespace-nowrap">
                              {row.dwccIdNumber}
                            </td>
                            <td className="py-3 px-2.5 font-bold text-gray-900 whitespace-nowrap">
                              {row.studentName}
                            </td>
                            <td className="py-3 px-2.5 text-gray-600 whitespace-nowrap">
                              {row.submittedAt}
                            </td>
                            {activeStudentQuestions.map((col) => {
                              const ans = row.answers[col.question_id] ?? '—';
                              const picks =
                                col.isChoice && ans !== '—'
                                  ? parseSelectedChoices(ans, col.isCheckbox)
                                  : [];
                              return (
                                <td
                                  key={col.question_id}
                                  className="py-3 px-2.5 text-gray-700 leading-snug"
                                >
                                  {picks.length > 0 ? (
                                    <div className="flex flex-wrap gap-1">
                                      {picks.map((p, pIdx) => (
                                        <span
                                          key={pIdx}
                                          className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold"
                                        >
                                          {p}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <span>{ans}</span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </div>

          {/* Term-Scoped Officer Reporting Strip */}
          <div className="px-4 py-3 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] flex items-center gap-2.5 text-xs text-[#1D4B2C]">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              <strong className="font-bold">Term-scoped officer reporting:</strong>{' '}
              All departmental reports reflect verified database records scoped strictly to{' '}
              <strong>{departmentName}</strong> during your assigned term ({activeTermLabel}).
            </span>
          </div>
        </section>
      </div>

      {/* EVENT ATTENDEES MODAL */}
      {attendeeModalEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[1px] p-4"
          onClick={() => setAttendeeModalEvent(null)}
        >
          <div
            className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl border border-[#C5D9CE] bg-white shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-4 border-b border-[#DCE8E0] bg-[#F7FAF8] px-5 py-4">
              <div>
                <p className="text-[10.5px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                  Verified Attendance Roster · {attendeeModalEvent.event_id}
                </p>
                <h3 className="text-base sm:text-lg font-bold text-gray-900 mt-0.5">
                  {attendeeModalEvent.title}
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {attendeeModalEvent.venueName} · {attendeeModalEvent.eventDate} ·{' '}
                  {attendeeModalEvent.requirementType}
                  {attendeeModalEvent.yearLevel
                    ? ` (${attendeeModalEvent.yearLevel})`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAttendeeModalEvent(null)}
                aria-label="Close attendees modal"
                className="p-1.5 rounded-xl border border-gray-200 bg-white text-gray-500 hover:text-gray-900 hover:bg-gray-50 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Summary Badges & Export Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-5 py-3 bg-white">
              <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-bold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]">
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>
                    {Math.max(
                      attendeeBreakdownCounts.total,
                      Number(attendeeModalEvent.totalAttended || 0)
                    )}{' '}
                    Verified Attended
                  </span>
                </span>
                <span className="inline-flex items-center px-2.5 py-1 rounded-full font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                  Pre-Registered: {attendeeBreakdownCounts.preReg}
                </span>
                <span className="inline-flex items-center px-2.5 py-1 rounded-full font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                  Walk-In: {attendeeBreakdownCounts.walkIn}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportAttendeesCsv}
                  disabled={loadingAttendees || filteredAttendees.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#C5D9CE] bg-white hover:bg-[#F2F7F4] text-xs font-semibold text-[#1D4B2C] disabled:opacity-45 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportAttendeesPdf}
                  disabled={loadingAttendees || filteredAttendees.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1D4B2C] hover:bg-[#163B22] text-white text-xs font-semibold disabled:opacity-45 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
              </div>
            </div>

            {/* Search & Participant Type Filter */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 px-5 py-3 border-b border-gray-100 bg-[#FAFDFB]">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={attendeeSearch}
                  onChange={(e) => setAttendeeSearch(e.target.value)}
                  placeholder="Search attendee name, DWCC ID, or course & year..."
                  className="w-full h-9 pl-8 pr-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-800 placeholder:text-gray-400 focus:border-[#1D4B2C] focus:outline-none"
                />
              </div>

              <select
                value={attendeeTypeFilter}
                onChange={(e) => setAttendeeTypeFilter(e.target.value)}
                className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
              >
                <option value="all">All Participant Types</option>
                <option value="Pre-Registered">Pre-Registered</option>
                <option value="Walk-In">Walk-In</option>
              </select>
            </div>

            {/* Attendee Table */}
            <div className="flex-1 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                  <tr>
                    <th className="py-2.5 px-4 w-10 text-right">#</th>
                    <th className="py-2.5 px-3">DWCC ID</th>
                    <th className="py-2.5 px-3">Student Name</th>
                    <th className="py-2.5 px-3">Course &amp; Year</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-4">Checked-In At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {loadingAttendees ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-gray-400">
                        Loading verified attendee roster...
                      </td>
                    </tr>
                  ) : filteredAttendees.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-gray-400">
                        {attendeeList.length === 0
                          ? 'No individual attendance logs recorded for this event yet.'
                          : 'No attendees matched your search or filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredAttendees.map((att, idx) => (
                      <tr
                        key={att.key}
                        className={`hover:bg-[#F2F7F4] transition-colors ${
                          idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                        }`}
                      >
                        <td className="py-2.5 px-4 text-right font-mono text-[11px] text-gray-400 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] font-semibold text-gray-700 whitespace-nowrap">
                          {att.dwccId}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-gray-900">
                          {att.fullname}
                        </td>
                        <td className="py-2.5 px-3 text-gray-700">
                          {att.courseAndYear}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              att.participantType === 'Pre-Registered'
                                ? 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]'
                                : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {att.participantType}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-gray-600 whitespace-nowrap tabular-nums">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3 text-gray-400" />
                            <span>{att.checkedInAt}</span>
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}