import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Download,
  FileText,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  Users,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { exportSystemReportPdf } from '../../utils/ExportReportsPdf';
import { exportSystemReportCsv } from '../../utils/ExportReportsCsv';
import { ADVISER_NAV_ITEMS } from './Overview';

const SEMESTER_OPTIONS = ['1st Semester', '2nd Semester'];
const REQUIREMENT_TYPE_OPTIONS = [
  'Optional',
  'Department Required',
  'Year Level Required',
];

const REPORT_TABS = [
  {
    id: 'events',
    label: 'Events & Attendance',
    title: 'Department Events & Student Participation Summary',
    description:
      'Monitors departmental events for the selected Academic Year & Semester, comparing pre-registrations against pre-registered and walk-in attendance logs. Click any row to inspect question-level evaluation means and student responses.',
  },
  {
    id: 'evaluations',
    label: 'Evaluations & Certificates',
    title: 'Post-Event Evaluation Gate & Certificate Issuance Summary',
    description:
      'Tracks evaluation unlock status, unique survey respondents, response rates, overall Likert feedback (average of question means), and certificate dispatch counts. Click any row to inspect evaluation details.',
  },
  {
    id: 'question_breakdown',
    label: 'Evaluation Questions & Student Data',
    title: 'Event Evaluation Question Means & Individual Student Responses',
    description:
      'Switch between aggregated question-level mean scores and individual student evaluation submissions for department events.',
  },
  {
    id: 'officer_handover',
    label: 'Officer Term & Handover',
    title: 'Departmental Officer Term & Handover Audit Ledger',
    description:
      'Tracks the single designated Department Officer account (role_id: 2) assigned per academic year alongside activation, inactivation, closure, and authorization audit logs.',
  },
];

function isSummerSemester(sem) {
  return String(sem || '').trim().toLowerCase().includes('summer');
}

function sanitizeSemester(sem) {
  const clean = String(sem || '').trim();
  if (!clean || isSummerSemester(clean)) return '';
  const lower = clean.toLowerCase();
  if (lower === '1st' || lower === '1st sem' || lower === '1st semester') {
    return '1st Semester';
  }
  if (lower === '2nd' || lower === '2nd sem' || lower === '2nd semester') {
    return '2nd Semester';
  }
  return clean;
}

const normalizeSchoolYear = (sy) =>
  String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .replace(/\s+/g, '')
    .trim();

const formatDisplaySchoolYear = (sy) => {
  const clean = normalizeSchoolYear(sy);
  const match = clean.match(/^(\d{4})-(\d{4})$/);
  return match ? `${match[1]} – ${match[2]}` : clean || 'All Academic Years';
};

function compareAcademicYearsDesc(a, b) {
  return String(b || '').localeCompare(String(a || ''), undefined, {
    numeric: true,
  });
}

function extractAcademicYearRowsFromDatabase(sourceObj = {}) {
  if (!sourceObj || typeof sourceObj !== 'object') return [];
  const rawRows = Array.isArray(sourceObj.academic_years)
    ? sourceObj.academic_years
    : Array.isArray(sourceObj.academicYears)
      ? sourceObj.academicYears
      : [];

  return rawRows.filter(
    (row) => row && typeof row === 'object' && Boolean(row.school_year)
  );
}

function getNumericAcademicYearId(row) {
  if (!row || typeof row !== 'object') return null;
  const num = Number(row.academic_year_id);
  return Number.isFinite(num) ? num : null;
}

function sortAcademicYearRowsByInsertionOrder(rows = []) {
  return [...rows].sort((a, b) => {
    const idA = getNumericAcademicYearId(a);
    const idB = getNumericAcademicYearId(b);
    if (idA !== null && idB !== null && idA !== idB) {
      return idA - idB;
    }
    const createdA = a?.created_at ? new Date(a.created_at).getTime() : 0;
    const createdB = b?.created_at ? new Date(b.created_at).getTime() : 0;
    return createdA - createdB;
  });
}

function getLastAcademicYearRow(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const ordered = sortAcademicYearRowsByInsertionOrder(rows);
  return ordered[ordered.length - 1] || null;
}

function extractSchoolYearsFromRows(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const years = rows
    .map((row) => normalizeSchoolYear(row?.school_year || ''))
    .filter(Boolean);

  return Array.from(new Set(years)).sort(compareAcademicYearsDesc);
}

function pickLastAcademicYearAndSemester(rows = []) {
  const lastRow = getLastAcademicYearRow(rows);
  if (!lastRow) {
    return { schoolYear: '', semester: '' };
  }

  return {
    schoolYear: normalizeSchoolYear(lastRow.school_year || ''),
    semester: sanitizeSemester(lastRow.active_semester || ''),
  };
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

function parseLikertScore(answerText = '') {
  const match = String(answerText).trim().match(/^([1-5])(?:\b|\s|-|$)/);
  if (match) return Number(match[1]);

  const lower = String(answerText).trim().toLowerCase();
  if (lower === 'strongly agree' || lower === 'excellent') return 5;
  if (lower === 'agree' || lower === 'very satisfactory') return 4;
  if (lower === 'neutral' || lower === 'satisfactory') return 3;
  if (lower === 'disagree' || lower === 'fair') return 2;
  if (lower === 'strongly disagree' || lower === 'poor') return 1;
  return null;
}

function getFeedbackDescriptor(avg) {
  if (avg >= 4.5) return 'Excellent';
  if (avg >= 3.5) return 'Very Satisfactory';
  if (avg >= 2.5) return 'Satisfactory';
  if (avg >= 1.5) return 'Fair';
  return 'Needs Improvement';
}

function formatOverallFeedback(meanScore) {
  if (
    meanScore == null ||
    Number.isNaN(Number(meanScore)) ||
    Number(meanScore) <= 0
  ) {
    return {
      score: null,
      label: 'No Ratings Yet',
      display: 'No Ratings Yet',
    };
  }
  const num = Number(meanScore);
  const label = getFeedbackDescriptor(num);
  return {
    score: num,
    label,
    display: `${num.toFixed(2)} / 5.00 (${label})`,
  };
}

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

function extractEventCounts(ev) {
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
    venueName,
    eventDateRaw,
  };
}

export default function AdviserReports() {
  const { profile } = useAuth();
  const departmentId = Number(profile?.department_id || 0);

  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);
  const lastAcademicYearAppliedRef = useRef(false);

  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [availableSchoolYears, setAvailableSchoolYears] = useState([]);
  const [semesterBySchoolYear, setSemesterBySchoolYear] = useState({});
  const [availableSemesters, setAvailableSemesters] = useState(SEMESTER_OPTIONS);
  const [termsLoaded, setTermsLoaded] = useState(false);

  const [activeTab, setActiveTab] = useState('events');
  const [evalSubView, setEvalSubView] = useState('questions');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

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
  const [officerStatusFilter, setOfficerStatusFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const [departmentInfo, setDepartmentInfo] = useState(null);
  const [eventsList, setEventsList] = useState([]);
  const [evaluationsList, setEvaluationsList] = useState([]);
  const [studentSubmissionsList, setStudentSubmissionsList] = useState([]);
  const [certificatesList, setCertificatesList] = useState([]);
  const [membersList, setMembersList] = useState([]);
  const [auditLogsList, setAuditLogsList] = useState([]);

  const normalizedSchoolYear = useMemo(
    () => normalizeSchoolYear(schoolYear),
    [schoolYear]
  );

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

  const handleSchoolYearFilterChange = useCallback(
    (nextVal) => {
      userSelectedSYRef.current = true;
      const cleanSY = normalizeSchoolYear(nextVal);
      setSchoolYear(cleanSY);

      if (!userSelectedSemRef.current && cleanSY && semesterBySchoolYear[cleanSY]) {
        setSemester(semesterBySchoolYear[cleanSY]);
      }
    },
    [semesterBySchoolYear]
  );

  const handleSemesterFilterChange = useCallback((nextVal) => {
    userSelectedSemRef.current = true;
    setSemester(sanitizeSemester(nextVal));
  }, []);

  useEffect(() => {
    let active = true;

    async function loadAcademicYearsFromTable() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId,
          table: 'academic_years',
          sourceTable: 'academic_years',
        });
        const termData = res?.data || res || {};
        const ayRows = extractAcademicYearRowsFromDatabase(termData);
        const yearsFromTable = extractSchoolYearsFromRows(ayRows);
        const lastTerm = pickLastAcademicYearAndSemester(ayRows);

        const semMap = {};
        const semsFromTable = [];
        sortAcademicYearRowsByInsertionOrder(ayRows).forEach((row) => {
          const sy = normalizeSchoolYear(row?.school_year || '');
          const sem = sanitizeSemester(row?.active_semester || '');
          if (sy && sem) {
            semMap[sy] = sem;
          }
          if (sem && !semsFromTable.includes(sem)) {
            semsFromTable.push(sem);
          }
        });

        if (!active) return;

        setAvailableSchoolYears(yearsFromTable);
        setSemesterBySchoolYear(semMap);
        if (semsFromTable.length > 0 || lastTerm.semester) {
          setAvailableSemesters(
            Array.from(
              new Set([
                ...SEMESTER_OPTIONS,
                ...(lastTerm.semester ? [lastTerm.semester] : []),
                ...semsFromTable,
              ])
            )
          );
        }

        if (!lastAcademicYearAppliedRef.current) {
          lastAcademicYearAppliedRef.current = true;
          if (!userSelectedSYRef.current) {
            setSchoolYear(lastTerm.schoolYear);
          }
          if (!userSelectedSemRef.current) {
            setSemester(lastTerm.semester);
          }
        }
      } catch {
        if (!active) return;
        setAvailableSchoolYears([]);
        if (!lastAcademicYearAppliedRef.current) {
          lastAcademicYearAppliedRef.current = true;
          if (!userSelectedSYRef.current) setSchoolYear('');
          if (!userSelectedSemRef.current) setSemester('');
        }
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicYearsFromTable();
    return () => {
      active = false;
    };
  }, [departmentId]);

  const semesterOptions = useMemo(() => {
    const base =
      availableSemesters.length > 0
        ? availableSemesters.map(sanitizeSemester).filter(Boolean)
        : SEMESTER_OPTIONS;
    const cleanSem = sanitizeSemester(semester);
    const merged =
      cleanSem && !base.includes(cleanSem) ? [cleanSem, ...base] : base;
    return Array.from(new Set([...merged, ...SEMESTER_OPTIONS]));
  }, [availableSemesters, semester]);

  const loadAllDepartmentData = useCallback(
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
        const cleanSem = sanitizeSemester(semester);
        const baseParams = {
          department_id: departmentId,
          departmentId,
          school_year: normalizedSchoolYear || undefined,
          schoolYear: normalizedSchoolYear || undefined,
          semester: cleanSem || undefined,
        };

        const [eventsRes, evalsRes, certsRes, dirRes] = await Promise.all([
          callProxy('getAdviserDepartmentEvents', baseParams),
          callProxy('getAdviserDepartmentEvaluations', {
            ...baseParams,
            event_id: 'all',
          }).catch(() => ({ data: { events: [], form_responses: [] } })),
          callProxy('getAdviserDepartmentCertificates', baseParams),
          callProxy('getAdviserOfficerDirectory', {
            department_id: departmentId,
            departmentId,
          }).catch(() => ({ data: { members: [], auditLogs: [] } })),
        ]);

        const evPayload = eventsRes?.data ?? eventsRes ?? {};
        const evalPayload = evalsRes?.data ?? evalsRes ?? {};
        const certPayload = certsRes?.data ?? certsRes ?? {};
        const dirPayload = dirRes?.data ?? dirRes ?? {};

        setDepartmentInfo(
          evPayload?.department ||
            evalPayload?.department ||
            certPayload?.department ||
            null
        );

        // Keep academic_years source strictly from academic_years table rows if returned
        const payloadAyRows = extractAcademicYearRowsFromDatabase(evPayload);
        if (payloadAyRows.length > 0) {
          const yearsFromPayload = extractSchoolYearsFromRows(payloadAyRows);
          setAvailableSchoolYears(yearsFromPayload);

          const semMap = {};
          sortAcademicYearRowsByInsertionOrder(payloadAyRows).forEach((row) => {
            const sy = normalizeSchoolYear(row?.school_year || '');
            const sem = sanitizeSemester(row?.active_semester || '');
            if (sy && sem) semMap[sy] = sem;
          });
          setSemesterBySchoolYear((prev) => ({ ...prev, ...semMap }));

          if (!lastAcademicYearAppliedRef.current) {
            const lastTerm = pickLastAcademicYearAndSemester(payloadAyRows);
            lastAcademicYearAppliedRef.current = true;
            if (!userSelectedSYRef.current) {
              setSchoolYear(lastTerm.schoolYear);
            }
            if (!userSelectedSemRef.current) {
              setSemester(lastTerm.semester);
            }
          }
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

        const rawEvalEvents = Array.isArray(evalPayload?.events)
          ? evalPayload.events
          : Array.isArray(evalPayload?.evaluations)
            ? evalPayload.evaluations
            : [];
        setEvaluationsList(
          rawEvalEvents.filter((ev) => !isSummerSemester(ev?.semester))
        );

        setStudentSubmissionsList(
          Array.isArray(evalPayload?.form_responses)
            ? evalPayload.form_responses
            : []
        );

        setCertificatesList(
          Array.isArray(certPayload?.certificates)
            ? certPayload.certificates
            : []
        );

        setMembersList(
          Array.isArray(dirPayload?.members) ? dirPayload.members : []
        );
        setAuditLogsList(
          Array.isArray(dirPayload?.auditLogs) ? dirPayload.auditLogs : []
        );
        setLastUpdatedAt(new Date());
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Failed to load departmental report data.'
        );
        setEventsList([]);
        setEvaluationsList([]);
        setStudentSubmissionsList([]);
        setCertificatesList([]);
        setMembersList([]);
        setAuditLogsList([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [departmentId, normalizedSchoolYear, semester]
  );

  useEffect(() => {
    if (!termsLoaded) return;
    loadAllDepartmentData(false);
  }, [termsLoaded, loadAllDepartmentData]);

  const evaluationByEventId = useMemo(() => {
    const map = new Map();
    evaluationsList.forEach((ev) => {
      if (ev?.event_id) {
        map.set(String(ev.event_id), ev);
      }
    });
    return map;
  }, [evaluationsList]);

  const targetSY = normalizedSchoolYear;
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

      const {
        regCount,
        totalAttended,
        walkInCount,
        preRegAttended,
        venueName,
        eventDateRaw,
      } = extractEventCounts(ev);

      const { requirementType, requiredYearLevel, yearLevel } =
        extractRequirementDetails(ev);

      const questions = Array.isArray(evalInfo.questions)
        ? evalInfo.questions
        : Array.isArray(ev.questions)
          ? ev.questions
          : [];

      const likertMeans = questions
        .filter((q) => {
          const qType = String(q?.question_type || 'Likert Scale');
          return qType === 'Likert Scale';
        })
        .map((q) => Number(q?.average_score ?? q?.mean_score ?? 0))
        .filter((score) => score > 0);

      let computedOverallMean =
        likertMeans.length > 0
          ? likertMeans.reduce((acc, v) => acc + v, 0) / likertMeans.length
          : Number(
              evalInfo.average_rating ??
                ev.average_rating ??
                ev.avg_rating ??
                ev.evaluation_average ??
                0
            );

      if (
        (!computedOverallMean || computedOverallMean <= 0) &&
        Array.isArray(ev.evaluation_responses) &&
        ev.evaluation_responses.length > 0
      ) {
        const byQ = new Map();
        ev.evaluation_responses.forEach((r) => {
          const qType =
            r?.evaluation_questions?.question_type || r?.question_type || '';
          if (qType && qType !== 'Likert Scale') return;
          const sc = parseLikertScore(r?.answer_text);
          if (sc == null) return;
          const qId = r.question_id ?? 'default';
          const bucket = byQ.get(qId) || { sum: 0, count: 0 };
          bucket.sum += sc;
          bucket.count += 1;
          byQ.set(qId, bucket);
        });
        const qMeans = [];
        byQ.forEach((b) => {
          if (b.count > 0) qMeans.push(b.sum / b.count);
        });
        if (qMeans.length > 0) {
          computedOverallMean =
            qMeans.reduce((acc, v) => acc + v, 0) / qMeans.length;
        }
      }

      const feedback = formatOverallFeedback(computedOverallMean);

      let respondentsCount = Number(
        evalInfo.respondents_count ??
          evalInfo.responses_count ??
          m.unique_evaluators_count ??
          0
      );
      if (
        respondentsCount === 0 &&
        Array.isArray(ev.evaluation_responses) &&
        ev.evaluation_responses.length > 0
      ) {
        respondentsCount = new Set(
          ev.evaluation_responses.map((r) => r.student_id)
        ).size;
      }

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
        respondentsCount,
        responseRateLabel: `${responseRatePct.toFixed(1)}%`,
        certificatesSent,
        overallFeedbackScore: feedback.score,
        overallFeedbackDisplay: feedback.display,
        questions,
      };
    });
  }, [termEvents, evaluationByEventId, certificatesByEventId]);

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
        String(ev.overallFeedbackDisplay).toLowerCase().includes(q)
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

  // TAB 3A ROWS: Event Evaluation Question & Mean Score Breakdown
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
        const qType = ques.question_type || 'Likert Scale';
        if (questionTypeFilter !== 'all' && qType !== questionTypeFilter) {
          return;
        }

        const isReqLabel = ques.is_required === false ? 'No' : 'Yes';
        if (requiredFilter !== 'all' && isReqLabel !== requiredFilter) {
          return;
        }

        const meanVal = Number(ques.average_score ?? ques.mean_score ?? 0);
        const respCount = Number(
          ques.responses_count ?? ques.response_count ?? ev.respondentsCount ?? 0
        );

        let meanOrSummary = ques.summary_result || 'No responses yet';
        let verbalInterpretation = '—';

        if (qType === 'Likert Scale') {
          if (meanVal > 0) {
            meanOrSummary = `${meanVal.toFixed(2)} / 5.00`;
            verbalInterpretation = getFeedbackDescriptor(meanVal);
          } else {
            meanOrSummary = 'No ratings yet';
          }
        } else if (ques.top_response || ques.sample_response) {
          meanOrSummary = ques.top_response || ques.sample_response;
        }

        const rowObj = {
          rowKey: `${ev.event_id}_${ques.question_id || idx}`,
          event_id: ev.event_id,
          eventTitle: ev.title,
          questionNumber: `Q${idx + 1}`,
          questionText: ques.question_text || '—',
          questionType: qType,
          isRequired: isReqLabel,
          responseCount: respCount,
          meanOrSummary,
          verbalInterpretation,
        };

        if (q) {
          const hay = `${rowObj.event_id} ${rowObj.eventTitle} ${rowObj.questionText} ${rowObj.meanOrSummary} ${rowObj.verbalInterpretation}`.toLowerCase();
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
          question_type: ques.question_type || 'Likert Scale',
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

    const userLookup = new Map(
      membersList.map((u) => [Number(u.user_id), u])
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
          const uInfo = userLookup.get(stuId);
          if (!grouped.has(key)) {
            grouped.set(key, {
              event_id: ev.event_id,
              event_title: ev.title,
              student_id: stuId,
              student_name: uInfo?.fullname || `Student #${stuId}`,
              dwcc_id_number: uInfo?.dwcc_id_number || '—',
              submitted_at: r.submitted_at || null,
              answers: {},
            });
          }
          const item = grouped.get(key);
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
        const likertScores = [];

        activeStudentQuestions.forEach((col) => {
          if (col.question_type !== 'Likert Scale') return;
          const sc = parseLikertScore(answersObj[col.question_id]);
          if (sc != null) likertScores.push(sc);
        });

        const studentMean =
          likertScores.length > 0
            ? likertScores.reduce((acc, v) => acc + v, 0) / likertScores.length
            : null;

        return {
          rowKey: `${sub.event_id}_${sub.student_id || idx}`,
          event_id: sub.event_id,
          eventTitle: evMeta?.title || sub.event_title || sub.event_id,
          dwccIdNumber: sub.dwcc_id_number || '—',
          studentName: sub.student_name || 'Unknown Student',
          submittedAt: formatDateTimeDisplay(sub.submitted_at),
          studentMeanLabel:
            studentMean != null ? `${studentMean.toFixed(2)} / 5.00` : '—',
          answers: answersObj,
        };
      })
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
    membersList,
    selectedEventId,
    activeStudentQuestions,
    searchQuery,
  ]);

  // TAB 4 ROWS: Combined Departmental Officer Term & Handover Audit Ledger (1 Officer per AY)
  const officerHandoverRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const latestAuditByUserId = new Map();
    auditLogsList.forEach((log) => {
      const uid = Number(log?.user_id || 0);
      if (!uid) return;
      const existing = latestAuditByUserId.get(uid);
      const logTime = new Date(log?.logged_at || 0).getTime();
      const existingTime = existing
        ? new Date(existing?.logged_at || 0).getTime()
        : -1;
      if (!existing || logTime >= existingTime) {
        latestAuditByUserId.set(uid, log);
      }
    });

    const officersOnly = membersList.filter((m) => {
      const roleName = String(m.role_name || '').toLowerCase();
      return Number(m.role_id) === 2 || roleName.includes('officer');
    });

    return officersOnly
      .map((u) => {
        const assignedSY =
          normalizeSchoolYear(u.school_year) ||
          getSchoolYearFromDate(u.created_at);
        const displaySY = assignedSY ? formatDisplaySchoolYear(assignedSY) : '—';
        const status = u.account_status || 'Pending';

        let offboardedText = '—';
        if (u.closed_at) {
          offboardedText = `Closed: ${formatDateDisplay(u.closed_at)}`;
        } else if (u.inactivated_at) {
          offboardedText = `Inactivated: ${formatDateDisplay(u.inactivated_at)}`;
        }

        const latestLog = latestAuditByUserId.get(Number(u.user_id));
        const fallbackAuditAction =
          status === 'Active'
            ? `Authorized Department Officer account (role_id: 2) for ${displaySY}`
            : status === 'Inactive'
              ? `Deactivated outgoing Department Officer account (${displaySY} handover)`
              : status === 'Closed'
                ? `Closed Department Officer account (${displaySY})`
                : 'Awaiting Department Adviser authorization';

        return {
          userId: u.user_id,
          rawSY: assignedSY,
          academicYear: displaySY,
          dwccIdNumber: u.dwcc_id_number || '—',
          fullname: u.fullname || 'Unnamed Officer',
          email: u.email || '—',
          accountStatus: status,
          activatedAtRaw: u.created_at,
          activatedAt: formatDateDisplay(u.created_at),
          offboardedAt: offboardedText,
          latestAuditAction:
            latestLog?.action_performed ||
            u.latest_audit_action ||
            fallbackAuditAction,
          lastLoggedAt: formatDateTimeDisplay(
            latestLog?.logged_at ||
              u.closed_at ||
              u.inactivated_at ||
              u.created_at
          ),
        };
      })
      .filter((row) => {
        if (
          officerStatusFilter !== 'all' &&
          row.accountStatus !== officerStatusFilter
        ) {
          return false;
        }
        if (!matchesDateRange(row.activatedAtRaw, startDate, endDate)) {
          return false;
        }
        if (!q) return true;
        const hay = `${row.academicYear} ${row.dwccIdNumber} ${row.fullname} ${row.email} ${row.accountStatus} ${row.latestAuditAction}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => compareAcademicYearsDesc(a.rawSY, b.rawSY));
  }, [
    membersList,
    auditLogsList,
    officerStatusFilter,
    startDate,
    endDate,
    searchQuery,
  ]);

  const selectedEventMeta = useMemo(() => {
    if (selectedEventId === 'all') return null;
    return (
      enrichedTermEvents.find(
        (ev) => String(ev.event_id) === String(selectedEventId)
      ) || null
    );
  }, [enrichedTermEvents, selectedEventId]);

  const currentTabMeta =
    REPORT_TABS.find((t) => t.id === activeTab) || REPORT_TABS[0];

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
      case 'officer_handover':
        return officerHandoverRows;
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
    officerHandoverRows,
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
    setQuestionTypeFilter('all');
    setRequiredFilter('all');
    setOfficerStatusFilter('all');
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
      officerStatusFilter !== 'all' ||
      startDate ||
      endDate
  );

  const displaySY = formatDisplaySchoolYear(normalizedSchoolYear);
  const displaySem = sanitizeSemester(semester) || 'All Semesters';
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

  const buildExportPayload = () => {
    const sySlug = normalizedSchoolYear || 'All_Years';
    const semSlug = (sanitizeSemester(semester) || 'All_Semesters').replace(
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
        baseFilename: `DWCC_${departmentCode}_Events_Participation_${sySlug}_${semSlug}`,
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
          ev.eventStatus,
        ]),
        columnStyles: {
          0: { cellWidth: 22 },
          1: { cellWidth: 40 },
          8: { halign: 'right' },
          9: { halign: 'right' },
          10: { halign: 'right' },
          11: { halign: 'right' },
        },
      };
    }

    if (activeTab === 'evaluations') {
      return {
        ...baseMeta,
        baseFilename: `DWCC_${departmentCode}_Evaluations_Certificates_${sySlug}_${semSlug}`,
        headers: [
          'Event ID',
          'Event Title',
          'Evaluation Name',
          'Evaluation Status',
          'Verified Attended',
          'Survey Respondents',
          'Response Rate',
          'Certificates Sent',
          'Overall Feedback',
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
          ev.overallFeedbackDisplay,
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

    if (activeTab === 'question_breakdown') {
      const eventSuffix =
        selectedEventId !== 'all' ? `_${selectedEventId}` : '';

      if (evalSubView === 'students') {
        return {
          ...baseMeta,
          reportTitle: 'Individual Student Evaluation Responses',
          baseFilename: `DWCC_${departmentCode}_Student_Evaluations${eventSuffix}_${sySlug}_${semSlug}`,
          headers: [
            'Event ID',
            'DWCC ID',
            'Student Name',
            'Submitted At',
            'Likert Mean',
            ...activeStudentQuestions.map(
              (col) => `${col.code}: ${col.question_text}`
            ),
          ],
          rows: studentEvaluationRows.map((row) => [
            row.event_id,
            row.dwccIdNumber,
            row.studentName,
            row.submittedAt,
            row.studentMeanLabel,
            ...activeStudentQuestions.map(
              (col) => row.answers[col.question_id] ?? '—'
            ),
          ]),
          columnStyles: {
            0: { cellWidth: 22 },
            1: { cellWidth: 18 },
            2: { cellWidth: 34 },
            4: { halign: 'right' },
          },
        };
      }

      return {
        ...baseMeta,
        baseFilename: `DWCC_${departmentCode}_Evaluation_Question_Means${eventSuffix}_${sySlug}_${semSlug}`,
        headers: [
          'Event ID',
          'Event Title',
          'Q#',
          'Evaluation Question',
          'Question Type',
          'Required',
          'Responses',
          'Mean Score / Summary',
          'Verbal Interpretation',
        ],
        rows: questionBreakdownRows.map((q) => [
          q.event_id,
          q.eventTitle,
          q.questionNumber,
          q.questionText,
          q.questionType,
          q.isRequired,
          q.responseCount,
          q.meanOrSummary,
          q.verbalInterpretation,
        ]),
        columnStyles: {
          0: { cellWidth: 22 },
          1: { cellWidth: 38 },
          2: { cellWidth: 10 },
          3: { cellWidth: 62 },
          6: { halign: 'right' },
        },
      };
    }

    return {
      ...baseMeta,
      baseFilename: `DWCC_${departmentCode}_Officer_Term_Handover_${sySlug}`,
      headers: [
        'Academic Year',
        'DWCC ID Number',
        'Assigned Officer Name',
        'Institutional Email',
        'Account Status',
        'Activated At',
        'Inactivated / Closed At',
        'Latest Audit Action',
        'Last Logged At',
      ],
      rows: officerHandoverRows.map((o) => [
        o.academicYear,
        o.dwccIdNumber,
        o.fullname,
        o.email,
        o.accountStatus,
        o.activatedAt,
        o.offboardedAt,
        o.latestAuditAction,
        o.lastLoggedAt,
      ]),
      columnStyles: {
        0: { cellWidth: 24 },
        1: { cellWidth: 24 },
        2: { cellWidth: 38 },
        7: { cellWidth: 64 },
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
    const { baseFilename, columnStyles, ...payload } = buildExportPayload();
    exportSystemReportCsv({
      ...payload,
      filename: `${baseFilename}.csv`,
    });
  };

  const headerSelectors = (
    <div className="flex items-center gap-4 lg:gap-5 flex-wrap">
      <div className="flex items-center gap-5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-3.5 py-1.5">
        <div>
          <label
            htmlFor="adviser-school-year"
            className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
          >
            ACADEMIC YEAR
          </label>
          <select
            id="adviser-school-year"
            value={normalizedSchoolYear}
            onChange={(e) => handleSchoolYearFilterChange(e.target.value)}
            className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
          >
            <option value="">All Academic Years</option>
            {availableSchoolYears.map((yr) => {
              const norm = normalizeSchoolYear(yr);
              return (
                <option key={norm} value={norm}>
                  {formatDisplaySchoolYear(norm)}
                </option>
              );
            })}
          </select>
        </div>

        <div className="h-6 w-px bg-[#C6DFCF]" />

        <div>
          <label
            htmlFor="adviser-semester"
            className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
          >
            SEMESTER
          </label>
          <select
            id="adviser-semester"
            value={sanitizeSemester(semester)}
            onChange={(e) => handleSemesterFilterChange(e.target.value)}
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
    </div>
  );

  return (
    <SidebarLayout
      portalLabel="DEPARTMENT ADVISER"
      sectionLabel="WORKSPACE"
      navItems={ADVISER_NAV_ITEMS}
      headerTitle="Department Adviser Reports"
      headerSubtitle="Departmental events, post-event evaluation outcomes, and officer term handovers"
      headerCenter={headerSelectors}
      footerTagline={`Department-scoped access · ${departmentName}`}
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
                Department Adviser Reports
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Departmental event participation, post-event evaluation outcomes, and officer term governance for{' '}
                <span className="font-semibold text-gray-900">
                  {activeTermLabel}
                </span>
                .
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => loadAllDepartmentData(true)}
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
                onClick={handleExportPdf}
                disabled={loading || activeRows.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C5D9CE] bg-white hover:bg-[#F2F7F4] text-xs font-semibold text-[#1D4B2C] transition-colors shadow-2xs disabled:opacity-45 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Export as PDF</span>
              </button>

              <button
                type="button"
                onClick={handleExportCsv}
                disabled={loading || activeRows.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#163B22] text-white text-xs font-semibold transition-colors shadow-2xs disabled:opacity-45 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export as CSV</span>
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

        {/* ERROR BANNER */}
        {errorMsg && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        {/* 4 REPORT TABS */}
        <div className="flex flex-wrap gap-2 border-b border-gray-200 pb-3">
          {REPORT_TABS.map((tab) => {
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
                    onClick={() => setEvalSubView('questions')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                      evalSubView === 'questions'
                        ? 'bg-[#1D4B2C] text-white shadow-2xs'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>Summary</span>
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
                    : 'Inspecting Event Evaluation Question Means'}
                </p>
                <p className="font-bold text-gray-900">
                  {selectedEventMeta.event_id} — {selectedEventMeta.title}
                </p>
                <p className="text-gray-600">
                  Template:{' '}
                  <span className="font-semibold text-gray-800">
                    {selectedEventMeta.templateName}
                  </span>{' '}
                  · Overall Feedback:{' '}
                  <span className="font-bold text-[#1D4B2C]">
                    {selectedEventMeta.overallFeedbackDisplay}
                  </span>{' '}
                  · {selectedEventMeta.respondentsCount} Respondents
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab('evaluations')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#C5D9CE] bg-white hover:bg-gray-50 text-xs font-semibold text-[#1D4B2C] transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Evaluations</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedEventId('all')}
                  className="px-3 py-1.5 rounded-xl bg-[#1D4B2C] hover:bg-[#163B22] text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  All Events
                </button>
              </div>
            </div>
          )}

          {/* CONTEXTUAL FILTER TOOLBAR PER TAB */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[210px]">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  activeTab === 'officer_handover'
                    ? 'Search AY, DWCC ID, officer name...'
                    : activeTab === 'question_breakdown'
                      ? evalSubView === 'students'
                        ? 'Search student name, DWCC ID, answer...'
                        : 'Search event, question text...'
                      : 'Search Event ID, title, venue, requirement...'
                }
                className="w-full h-9 pl-8 pr-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-800 placeholder:text-gray-400 focus:border-[#1D4B2C] focus:outline-none"
              />
            </div>

            {activeTab === 'events' && (
              <>
                <select
                  value={modalityFilter}
                  onChange={(e) => setModalityFilter(e.target.value)}
                  className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
                >
                  <option value="all">All Modalities</option>
                  <option value="Campus Facility">Campus Facility</option>
                  <option value="Online">Online</option>
                </select>

                <select
                  value={venueFilter}
                  onChange={(e) => setVenueFilter(e.target.value)}
                  className="h-9 max-w-[200px] px-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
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
                  className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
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
                    if (nextVal !== 'all' && nextVal !== 'Year Level Required') {
                      setYearLevelFilter('all');
                    }
                  }}
                  className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
                >
                  <option value="all">All Requirement Types</option>
                  {REQUIREMENT_TYPE_OPTIONS.map((reqType) => (
                    <option key={reqType} value={reqType}>
                      {reqType}
                    </option>
                  ))}
                </select>

                <select
                  value={yearLevelFilter}
                  onChange={(e) => setYearLevelFilter(e.target.value)}
                  className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
                >
                  <option value="all">All Year Levels</option>
                  {availableYearLevels.map((yr) => (
                    <option key={yr} value={String(yr)}>
                      {formatYearLevelOrdinal(yr)}
                    </option>
                  ))}
                </select>

                <select
                  value={eventStatusFilter}
                  onChange={(e) => setEventStatusFilter(e.target.value)}
                  className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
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
                  className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
                >
                  <option value="all">All Evaluation Statuses</option>
                  <option value="Unlocked">Unlocked</option>
                  <option value="Locked">Locked</option>
                </select>

                <select
                  value={venueFilter}
                  onChange={(e) => setVenueFilter(e.target.value)}
                  className="h-9 max-w-[200px] px-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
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
                  className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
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
                  onChange={(e) => setSelectedEventId(e.target.value)}
                  className="h-9 max-w-[260px] px-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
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
                      onChange={(e) => setQuestionTypeFilter(e.target.value)}
                      className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
                    >
                      <option value="all">All Question Types</option>
                      <option value="Likert Scale">Likert Scale</option>
                      <option value="Multiple Choice">Multiple Choice</option>
                      <option value="Open Text">Open Text</option>
                    </select>

                    <select
                      value={requiredFilter}
                      onChange={(e) => setRequiredFilter(e.target.value)}
                      className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
                    >
                      <option value="all">Required & Optional</option>
                      <option value="Yes">Required Only (Yes)</option>
                      <option value="No">Optional Only (No)</option>
                    </select>
                  </>
                )}
              </>
            )}

            {activeTab === 'officer_handover' && (
              <select
                value={officerStatusFilter}
                onChange={(e) => setOfficerStatusFilter(e.target.value)}
                className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
              >
                <option value="all">All Account Statuses</option>
                <option value="Active">Active</option>
                <option value="Pending">Pending</option>
                <option value="Inactive">Inactive</option>
                <option value="Closed">Closed</option>
              </select>
            )}

            {activeTab !== 'question_breakdown' && (
              <div className="h-9 inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-gray-50/70 px-2.5 text-xs shrink-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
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

          {/* DATA TABLES */}
          <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
            {activeTab === 'events' && (
              <table className="w-full table-fixed text-left border-collapse text-xs">
                <colgroup>
                  <col className="w-[11%]" />
                  <col className="w-[18.5%]" />
                  <col className="w-[8%]" />
                  <col className="w-[9%]" />
                  <col className="w-[10.5%]" />
                  <col className="w-[9.5%]" />
                  <col className="w-[8%]" />
                  <col className="w-[4.5%]" />
                  <col className="w-[5%]" />
                  <col className="w-[5%]" />
                  <col className="w-[4.5%]" />
                  <col className="w-[6.5%]" />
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
                    <th className="py-3 px-2 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {loading ? (
                    <tr>
                      <td colSpan={12} className="py-10 text-center text-gray-400">
                        Loading department events and participation summary...
                      </td>
                    </tr>
                  ) : eventSummaryRows.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="py-10 text-center text-gray-400">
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
                        title="Click to inspect evaluation question means and student responses"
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
                        <td className="py-3 px-1.5 text-right tabular-nums font-bold text-[#1D4B2C]">
                          {ev.totalAttended}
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
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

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
                    <th className="py-3 px-2.5">Evaluation Name</th>
                    <th className="py-3 px-2.5">Eval Gate</th>
                    <th className="py-3 px-2 text-right">Attended</th>
                    <th className="py-3 px-2 text-right">Respondents</th>
                    <th className="py-3 px-2 text-right">Rate</th>
                    <th className="py-3 px-2 text-right">Certs Sent</th>
                    <th className="py-3 px-2.5">Overall Feedback</th>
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
                        title="Click to inspect student evaluation responses and question means"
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
                          {ev.totalAttended}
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
                        <td className="py-3 px-2.5 font-bold text-[#1D4B2C] leading-snug">
                          {ev.overallFeedbackDisplay}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {activeTab === 'question_breakdown' && evalSubView === 'questions' && (
              <table className="w-full table-fixed text-left border-collapse text-xs">
                <colgroup>
                  <col className="w-[12%]" />
                  <col className="w-[17%]" />
                  <col className="w-[4.5%]" />
                  <col className="w-[26%]" />
                  <col className="w-[9.5%]" />
                  <col className="w-[5.5%]" />
                  <col className="w-[6%]" />
                  <col className="w-[11.5%]" />
                  <col className="w-[8%]" />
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
                    <th className="py-3 px-2.5">Mean / Summary</th>
                    <th className="py-3 px-2.5">Rating</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {loading ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-gray-400">
                        Loading evaluation question means...
                      </td>
                    </tr>
                  ) : questionBreakdownRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-gray-400">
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
                        <td className="py-3 px-2.5 font-bold text-[#1D4B2C] leading-snug">
                          {item.meanOrSummary}
                        </td>
                        <td className="py-3 px-2.5 font-semibold text-gray-700">
                          {item.verbalInterpretation}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {activeTab === 'question_breakdown' && evalSubView === 'students' && (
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
                    <th className="py-3 px-2.5 w-[88px] text-right whitespace-nowrap">
                      Likert Mean
                    </th>
                    {activeStudentQuestions.map((col) => (
                      <th
                        key={col.question_id}
                        title={col.question_text}
                        className="py-3 px-2.5 min-w-[120px]"
                      >
                        <div className="font-mono text-[#1D4B2C]">{col.code}</div>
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
                        colSpan={5 + activeStudentQuestions.length}
                        className="py-10 text-center text-gray-400"
                      >
                        Loading individual student evaluation responses...
                      </td>
                    </tr>
                  ) : studentEvaluationRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5 + activeStudentQuestions.length}
                        className="py-10 text-center text-gray-400"
                      >
                        No individual student responses matched the selected filters.
                      </td>
                    </tr>
                  ) : (
                    studentEvaluationRows.map((row, idx) => (
                      <tr
                        key={row.rowKey}
                        className={`align-top transition-colors hover:bg-[#F2F7F4]/80 ${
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
                        <td className="py-3 px-2.5 text-right tabular-nums font-bold text-[#1D4B2C] whitespace-nowrap">
                          {row.studentMeanLabel}
                        </td>
                        {activeStudentQuestions.map((col) => {
                          const ans = row.answers[col.question_id] ?? '—';
                          return (
                            <td
                              key={col.question_id}
                              className="py-3 px-2.5 text-gray-700 leading-snug"
                            >
                              {col.question_type === 'Likert Scale' && ans !== '—' ? (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#E1EFE6] text-[#1D4B2C] font-bold tabular-nums">
                                  {ans} / 5
                                </span>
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

            {activeTab === 'officer_handover' && (
              <table className="w-full table-fixed text-left border-collapse text-xs">
                <colgroup>
                  <col className="w-[9%]" />
                  <col className="w-[10%]" />
                  <col className="w-[12%]" />
                  <col className="w-[14%]" />
                  <col className="w-[7.5%]" />
                  <col className="w-[9.5%]" />
                  <col className="w-[11%]" />
                  <col className="w-[17%]" />
                  <col className="w-[10%]" />
                </colgroup>
                <thead>
                  <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                    <th className="py-3 px-2.5">Academic Yr</th>
                    <th className="py-3 px-2.5">DWCC ID</th>
                    <th className="py-3 px-2.5">Assigned Officer</th>
                    <th className="py-3 px-2.5">Institutional Email</th>
                    <th className="py-3 px-2">Status</th>
                    <th className="py-3 px-2.5">Activated</th>
                    <th className="py-3 px-2.5">Offboarded</th>
                    <th className="py-3 px-2.5">Latest Audit Action</th>
                    <th className="py-3 px-2.5">Last Logged</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {loading ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-gray-400">
                        Loading officer term and handover audit ledger...
                      </td>
                    </tr>
                  ) : officerHandoverRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-gray-400">
                        No officer term records matched the selected filters.
                      </td>
                    </tr>
                  ) : (
                    officerHandoverRows.map((o, idx) => (
                      <tr
                        key={o.userId}
                        className={`align-top transition-colors hover:bg-[#F2F7F4]/80 ${
                          idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                        }`}
                      >
                        <td className="py-3 px-2.5 font-bold text-[#1D4B2C]">
                          {o.academicYear}
                        </td>
                        <td className="py-3 px-2.5">
                          <span className="font-mono text-[10.5px] text-[#1D4B2C] bg-[#E1EFE6]/70 px-1.5 py-0.5 rounded font-semibold inline-block break-all">
                            {o.dwccIdNumber}
                          </span>
                        </td>
                        <td className="py-3 px-2.5 font-bold text-gray-900">
                          {o.fullname}
                        </td>
                        <td className="py-3 px-2.5 text-gray-600 break-all">
                          {o.email}
                        </td>
                        <td className="py-3 px-2">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${getStatusBadgeClass(
                              o.accountStatus
                            )}`}
                          >
                            {o.accountStatus}
                          </span>
                        </td>
                        <td className="py-3 px-2.5 text-gray-700">
                          {o.activatedAt}
                        </td>
                        <td className="py-3 px-2.5 text-gray-600">
                          {o.offboardedAt}
                        </td>
                        <td className="py-3 px-2.5 text-gray-700 leading-snug">
                          {o.latestAuditAction}
                        </td>
                        <td className="py-3 px-2.5 text-gray-600">
                          {o.lastLoggedAt}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>

          {/* Read-Only Adviser Reporting Strip */}
          <div className="px-4 py-3 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] flex items-center gap-2.5 text-xs text-[#1D4B2C]">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              <strong className="font-bold">Read-only adviser reporting:</strong>{' '}
              All departmental reports reflect verified database records scoped to{' '}
              <strong>{departmentName}</strong> for {activeTermLabel}.
            </span>
          </div>
        </section>
      </div>
    </SidebarLayout>
  );
}