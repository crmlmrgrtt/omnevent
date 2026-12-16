import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Upload,
  FileSpreadsheet,
  X,
  RefreshCw,
  Eye,
  ShieldCheck,
  Search,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  UserCheck,
  UserX,
  Info,
  CreditCard,
  Pencil,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester'];

function isSummerTerm(value = '') {
  return String(value || '').trim().toLowerCase() === 'summer';
}

function normalizeSchoolYear(sy = '') {
  return String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();
}

function normalizeSemester(sem = '') {
  const clean = String(sem || '').trim();
  return isSummerTerm(clean) ? '' : clean;
}

function formatDisplaySY(sy = '') {
  const clean = normalizeSchoolYear(sy);
  return clean.includes('-') ? clean.replace('-', ' – ') : clean;
}

function getNumericAcademicYearId(row) {
  if (!row || typeof row !== 'object') return -Infinity;
  const rawId = row.academic_year_id ?? row.id ?? row.academicYearId;
  const num = Number(rawId);
  return Number.isFinite(num) ? num : -Infinity;
}

function extractAcademicYearRows(termPayload = {}) {
  const rawList = Array.isArray(termPayload?.academicYears)
    ? termPayload.academicYears
    : Array.isArray(termPayload?.academic_years)
      ? termPayload.academic_years
      : [];

  return rawList.filter((row) => row && typeof row === 'object');
}

function pickLastAcademicYearRow(ayRows = []) {
  if (!Array.isArray(ayRows) || ayRows.length === 0) return null;
  const hasNumericIds = ayRows.some(
    (row) => getNumericAcademicYearId(row) !== -Infinity
  );
  if (hasNumericIds) {
    return ayRows.reduce((best, current) =>
      getNumericAcademicYearId(current) >= getNumericAcademicYearId(best)
        ? current
        : best
    );
  }
  return ayRows[ayRows.length - 1];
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

    return Array.from(years);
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

function matchesRowTerm(rowSY, rowSem, dateStr, selectedSY, selectedSem) {
  if (!selectedSY && !selectedSem) return true;
  const cleanSY = normalizeSchoolYear(rowSY) || getSchoolYearFromDate(dateStr);
  const cleanSem = resolveSemesterFromRecord(rowSem, dateStr);

  if (selectedSY && cleanSY && cleanSY !== selectedSY) return false;
  if (
    selectedSem &&
    cleanSem &&
    cleanSem.toLowerCase() !== selectedSem.toLowerCase()
  ) {
    return false;
  }
  return true;
}

function normalizeHeaderKey(key = '') {
  return String(key)
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function detectDelimiter(sampleLine = '') {
  const commaCount = (sampleLine.match(/,/g) || []).length;
  const semiCount = (sampleLine.match(/;/g) || []).length;
  const tabCount = (sampleLine.match(/\t/g) || []).length;

  if (tabCount > commaCount && tabCount >= semiCount) return '\t';
  if (semiCount > commaCount) return ';';
  return ',';
}

function splitDelimitedLine(line = '', delimiter = ',') {
  const result = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    const nextChar = line[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }

  result.push(current.trim());
  return result;
}

function getUserDisplayName(user) {
  if (!user) return '';
  if (user.fullname) return String(user.fullname).trim();
  if (user.full_name) return String(user.full_name).trim();
  return [user.first_name, user.middle_name, user.last_name]
    .filter(Boolean)
    .join(' ')
    .trim();
}

function normalizeEmail(email = '') {
  return String(email || '').trim().toLowerCase();
}

/**
 * Resolves whether a matched user record represents an Active portal account.
 * A student is considered Active ONLY if they have a user record AND their
 * account_status is 'Active' (and is_active !== false).
 */
function resolveAccountState(matchedUser) {
  if (!matchedUser) {
    return {
      hasAccount: false,
      isAccountActive: false,
      accountStatus: 'Inactive',
    };
  }

  const rawStatus = String(matchedUser.account_status ?? '').trim();
  const lowerStatus = rawStatus.toLowerCase();
  const explicitBool =
    typeof matchedUser.is_active === 'boolean' ? matchedUser.is_active : null;

  const isExplicitlyInactive =
    explicitBool === false ||
    lowerStatus === 'inactive' ||
    lowerStatus === 'deactivated' ||
    lowerStatus === 'suspended' ||
    lowerStatus === 'disabled' ||
    lowerStatus === 'archived';

  const isExplicitlyActive =
    !isExplicitlyInactive &&
    (lowerStatus === 'active' || (rawStatus === '' && explicitBool !== false));

  return {
    hasAccount: true,
    isAccountActive: isExplicitlyActive,
    accountStatus: rawStatus || (isExplicitlyActive ? 'Active' : 'Inactive'),
  };
}

function isValidDwccGmail(email = '') {
  const clean = normalizeEmail(email);
  if (!clean) return false;
  return /^[a-z0-9._%+-]+@(?:[a-z0-9-]+\.)*dwcc\.edu\.ph$/i.test(clean);
}

function looksLikeNameInsteadOfId(val = '') {
  const clean = String(val || '').trim();
  if (!clean) return false;
  if (clean.includes('@')) return true;
  if (clean.includes(',') && /[a-zA-Z]{2,}/.test(clean)) return true;
  const words = clean.split(/\s+/).filter(Boolean);
  const hasDigits = /\d/.test(clean);
  if (
    !hasDigits &&
    words.length >= 2 &&
    words.every((w) => /^[a-zA-Z.'-]+$/.test(w))
  ) {
    return true;
  }
  return false;
}

function looksLikeIdInsteadOfName(val = '') {
  const clean = String(val || '').trim();
  if (!clean) return false;
  if (clean.includes('@')) return true;
  if (/^[0-9-]+$/.test(clean)) return true;
  const alphaChars = (clean.match(/[a-zA-Z]/g) || []).length;
  return alphaChars < 2;
}

/**
 * Enforces standard format:
 * "Lastname, firstname secondname [middle name]"
 */
function validateAndFormatStandardFullName(rawName = '') {
  const clean = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (!clean) {
    return {
      valid: false,
      formatted: '',
      error:
        'Missing Name. Use format: Lastname, firstname secondname [middle name] (e.g., Dela Cruz, Juan Miguel Santos or Dela Cruz, Juan Miguel).',
    };
  }

  if (looksLikeIdInsteadOfName(clean)) {
    return {
      valid: false,
      formatted: clean,
      error: `Column mismatch: "${clean}" looks like an ID or Email in the Name column.`,
    };
  }

  const commaParts = clean.split(',');
  if (commaParts.length !== 2) {
    return {
      valid: false,
      formatted: clean,
      error: `Invalid Name format ("${clean}"). Use a single comma after Lastname with no comma between first name(s) and middle name (e.g., Dela Cruz, Juan Miguel Santos).`,
    };
  }

  const lastName = commaParts[0].trim().replace(/\s+/g, ' ');
  const givenAndMiddle = commaParts[1].trim().replace(/\s+/g, ' ');
  const lastNameTokens = lastName.split(' ').filter(Boolean);
  const givenAndMiddleTokens = givenAndMiddle.split(' ').filter(Boolean);

  if (lastNameTokens.length < 1 || givenAndMiddleTokens.length < 1) {
    return {
      valid: false,
      formatted: clean,
      error: `Incomplete Name ("${clean}"). Both Lastname and at least one given name are required in "Lastname, firstname secondname [middle name]".`,
    };
  }

  const validTokenPattern = /^[a-zA-Z.'-]+$/;
  if (
    !lastNameTokens.every((t) => validTokenPattern.test(t)) ||
    !givenAndMiddleTokens.every((t) => validTokenPattern.test(t))
  ) {
    return {
      valid: false,
      formatted: clean,
      error: `Invalid characters in Name ("${clean}"). Use letters only in "Lastname, firstname secondname [middle name]".`,
    };
  }

  return {
    valid: true,
    formatted: `${lastNameTokens.join(' ')}, ${givenAndMiddleTokens.join(' ')}`,
    error: '',
  };
}

function normalizeGender(rawGender = '') {
  const clean = String(rawGender || '').trim().toLowerCase();
  if (clean === 'm' || clean === 'male') return 'Male';
  if (clean === 'f' || clean === 'female') return 'Female';
  return '';
}

function splitCourseAndYear(courseAndYear = '', fallbackDeptCode = '') {
  const raw = String(courseAndYear || '').trim();
  if (!raw) {
    return { course: fallbackDeptCode || '', yearLevel: '' };
  }
  const parts = raw.split(/\s*[-–—]\s*/);
  if (parts.length >= 2) {
    return {
      course: parts[0].trim() || fallbackDeptCode || '',
      yearLevel: parts.slice(1).join(' - ').trim(),
    };
  }
  return { course: raw, yearLevel: '' };
}

function validateMasterlistRow({
  studentId,
  fullName,
  email,
  course,
  yearLevel,
  gender,
  seenIdsMap,
  seenEmailsMap,
  rowNumber,
}) {
  const issues = [];
  const cleanId = String(studentId || '').trim();
  const cleanEmail = normalizeEmail(email);
  const cleanCourse = String(course || '').trim();
  const cleanYear = String(yearLevel || '').trim();
  const normalizedGender = normalizeGender(gender);

  if (!cleanId) {
    issues.push('Missing I.D. No.');
  } else if (looksLikeNameInsteadOfId(cleanId)) {
    issues.push(
      `Column mismatch: "${cleanId}" looks like a Name or Email in the I.D. No. column.`
    );
  } else if (!/^[a-zA-Z0-9-]{3,30}$/.test(cleanId)) {
    issues.push(
      `Invalid I.D. No. format ("${cleanId}"). Use letters, numbers, or hyphens.`
    );
  }

  const nameCheck = validateAndFormatStandardFullName(fullName);
  if (!nameCheck.valid) {
    issues.push(nameCheck.error);
  }

  if (!cleanEmail) {
    issues.push('Missing DWCC Gmail');
  } else if (!isValidDwccGmail(cleanEmail)) {
    issues.push(
      `Invalid DWCC Gmail ("${cleanEmail}"). Must use an official @dwcc.edu.ph email.`
    );
  }

  if (!cleanCourse) {
    issues.push('Missing Course (cannot be blank).');
  }

  if (!cleanYear) {
    issues.push('Missing Year Level (cannot be blank).');
  }

  if (!normalizedGender) {
    issues.push(
      `Invalid or missing Gender ("${String(gender || '').trim()}"). Must be Male or Female.`
    );
  }

  const lowerId = cleanId.toLowerCase();
  if (cleanId && !looksLikeNameInsteadOfId(cleanId)) {
    if (seenIdsMap.has(lowerId)) {
      issues.push(
        `Duplicate I.D. No. "${cleanId}" (already on row ${seenIdsMap.get(lowerId)}).`
      );
    } else {
      seenIdsMap.set(lowerId, rowNumber);
    }
  }

  if (cleanEmail && isValidDwccGmail(cleanEmail)) {
    if (seenEmailsMap.has(cleanEmail)) {
      issues.push(
        `Duplicate DWCC Gmail "${cleanEmail}" (already on row ${seenEmailsMap.get(cleanEmail)}).`
      );
    } else {
      seenEmailsMap.set(cleanEmail, rowNumber);
    }
  }

  return {
    issues,
    formattedName: nameCheck.formatted || String(fullName || '').trim(),
    normalizedGender: normalizedGender || String(gender || '').trim(),
  };
}

export default function StudentMasterlist() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const fileInputRef = useRef(null);
  const uploadHistoryRef = useRef([]);
  const userSelectedSemRef = useRef(false);

  const officerAssignedSY = useMemo(
    () => normalizeSchoolYear(profile?.school_year || ''),
    [profile?.school_year]
  );

  // Academic term options pulled from public.academic_years (single academic year per officer)
  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [lastAcademicYearRow, setLastAcademicYearRow] = useState(null);
  const [activeAcademicYear, setActiveAcademicYear] = useState('');
  const [activeTermSemester, setActiveTermSemester] = useState('');
  const [hasActiveAcademicYear, setHasActiveAcademicYear] = useState(false);
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);
  const [termsLoaded, setTermsLoaded] = useState(false);

  // Selected batch ID (null = default active/term roster; number/string = specific active/inactive batch)
  const [selectedMasterlistId, setSelectedMasterlistId] = useState(null);
  const [viewedBatchMeta, setViewedBatchMeta] = useState(null);

  // Live Roster & History States via Worker Proxy
  const [studentUsers, setStudentUsers] = useState([]);
  const [nonStudentIds, setNonStudentIds] = useState(new Set());
  const [masterlistEntries, setMasterlistEntries] = useState([]);
  const [loadingRoster, setLoadingRoster] = useState(true);
  const [uploadHistory, setUploadHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [lastUpdatedLabel, setLastUpdatedLabel] = useState('No uploads yet');

  // File Upload & Parsing State
  const [selectedFile, setSelectedFile] = useState(null);
  const [parsedRows, setParsedRows] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [savingRoster, setSavingRoster] = useState(false);
  const [uploadBanner, setUploadBanner] = useState(null);

  // Edit Masterlist Entry Modal State
  const [editingStudent, setEditingStudent] = useState(null);
  const [editForm, setEditForm] = useState({
    studentId: '',
    fullName: '',
    email: '',
    course: '',
    yearLevel: '',
    gender: '',
  });
  const [editErrors, setEditErrors] = useState([]);
  const [savingEdit, setSavingEdit] = useState(false);

  // Search, Filter & Verify State
  const [searchQuery, setSearchQuery] = useState('');
  const [accountFilter, setAccountFilter] = useState('all'); // 'all' | 'active' | 'inactive'
  const [verifications, setVerifications] = useState([]);

  const departmentName =
    profile?.departments?.department_name || 'Department Workspace';

  useEffect(() => {
    uploadHistoryRef.current = uploadHistory;
  }, [uploadHistory]);

  const lastRowSY = useMemo(
    () =>
      normalizeSchoolYear(
        lastAcademicYearRow?.school_year ?? lastAcademicYearRow?.schoolYear ?? ''
      ),
    [lastAcademicYearRow]
  );

  const lastRowSemester = useMemo(
    () =>
      normalizeSemester(
        lastAcademicYearRow?.active_semester ??
          lastAcademicYearRow?.semester ??
          ''
      ),
    [lastAcademicYearRow]
  );

  const displayedSY = useMemo(() => {
    const cleanSelected = normalizeSchoolYear(schoolYear);
    if (cleanSelected) return cleanSelected;
    if (officerAssignedSY) return officerAssignedSY;
    if (lastRowSY) return lastRowSY;
    return readSharedSchoolYears()[0] || '';
  }, [schoolYear, officerAssignedSY, lastRowSY]);

  const activeSchoolYear = useMemo(
    () => normalizeSchoolYear(displayedSY),
    [displayedSY]
  );

  const activeSemester = useMemo(
    () =>
      String(semester || '').trim().toLowerCase() === 'all'
        ? ''
        : normalizeSemester(semester),
    [semester]
  );

  const hasTermFilter = Boolean(activeSchoolYear || activeSemester);

  // Write actions are allowed only when the academic year is active in the DB
  const isAcademicYearActive = useMemo(() => {
    const cleanActiveSY = normalizeSchoolYear(activeAcademicYear);
    return Boolean(
      (hasActiveAcademicYear && cleanActiveSY) ||
        (lastAcademicYearRow && lastAcademicYearRow.is_active === true)
    );
  }, [hasActiveAcademicYear, activeAcademicYear, lastAcademicYearRow]);

  const isDisplayedSYActiveBadge = useMemo(() => {
    if (!displayedSY || !isAcademicYearActive) return false;
    const cleanActiveSY = normalizeSchoolYear(activeAcademicYear);
    if (cleanActiveSY) return displayedSY === cleanActiveSY;
    return Boolean(lastAcademicYearRow?.is_active && displayedSY === lastRowSY);
  }, [
    displayedSY,
    isAcademicYearActive,
    activeAcademicYear,
    lastAcademicYearRow,
    lastRowSY,
  ]);

  // Import academic year strictly reflects the active academic year from academic_years
  const activeOnlySchoolYearOptions = useMemo(() => {
    if (!isAcademicYearActive) return [];
    const scopedSY = normalizeSchoolYear(activeAcademicYear || displayedSY);
    return scopedSY ? [scopedSY] : [];
  }, [isAcademicYearActive, activeAcademicYear, displayedSY]);

  // Strictly the active semester from the database
  const activeOnlySemesterOptions = useMemo(() => {
    if (!isAcademicYearActive) return [];
    const activeSem = normalizeSemester(activeTermSemester || lastRowSemester);
    return activeSem ? [activeSem] : [];
  }, [isAcademicYearActive, activeTermSemester, lastRowSemester]);

  useEffect(() => {
    if (!isAcademicYearActive) {
      setIsDragging(false);
    }
  }, [isAcademicYearActive]);

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    setSelectedMasterlistId(null);
    setViewedBatchMeta(null);
    setSemester(normalizeSemester(val));
    setAccountFilter('all');
    setVerifications([]);
  }, []);

  // Load academic years from public.academic_years and resolve single academic year per officer
  useEffect(() => {
    let active = true;

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId: profile?.department_id ?? 0,
          department_id: profile?.department_id ?? 0,
          includeAllAcademicYears: true,
        });
        const termData = res?.data || res || {};

        const ayRows = extractAcademicYearRows(termData);
        const matchedOfficerRow = officerAssignedSY
          ? ayRows.find(
              (row) =>
                normalizeSchoolYear(row?.school_year ?? row?.schoolYear) ===
                officerAssignedSY
            ) || null
          : null;

        const targetRow = matchedOfficerRow || pickLastAcademicYearRow(ayRows);
        const activeAyRow =
          ayRows.find((r) => Boolean(r?.is_active) && !r?.closed_at) || null;

        const fallbackYears = Array.isArray(termData.schoolYears)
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

        const resolvedActiveSem = isTermActive
          ? normalizeSemester(
              activeAyRow?.active_semester ||
                termData.activeSemester ||
                termData.active_semester ||
                ''
            )
          : '';

        const resolvedTargetSY = normalizeSchoolYear(
          officerAssignedSY ||
            targetRow?.school_year ||
            targetRow?.schoolYear ||
            (fallbackYears.length > 0
              ? fallbackYears[fallbackYears.length - 1]
              : '') ||
            resolvedActiveSY
        );

        const resolvedTargetSem = normalizeSemester(
          targetRow?.active_semester ||
            targetRow?.semester ||
            resolvedActiveSem
        );

        if (!active) return;

        const confirmedActive = Boolean(isTermActive && resolvedActiveSY);
        setLastAcademicYearRow(targetRow);
        setHasActiveAcademicYear(confirmedActive);
        setActiveAcademicYear(confirmedActive ? resolvedActiveSY : '');
        setActiveTermSemester(confirmedActive ? resolvedActiveSem : '');
        setSchoolYear(resolvedTargetSY);

        setSemesterOptions((prev) =>
          Array.from(
            new Set(
              [
                ...DEFAULT_SEMESTERS,
                ...(resolvedTargetSem ? [resolvedTargetSem] : []),
                ...(confirmedActive && resolvedActiveSem
                  ? [resolvedActiveSem]
                  : []),
                ...prev.map(normalizeSemester),
                ...sems,
              ].filter(Boolean)
            )
          )
        );

        if (!userSelectedSemRef.current && resolvedTargetSem) {
          setSemester(resolvedTargetSem);
        }
      } catch {
        if (!active) return;
        setLastAcademicYearRow(null);
        setHasActiveAcademicYear(false);
        setActiveAcademicYear('');
        setActiveTermSemester('');
        const shared = readSharedSchoolYears();
        setSchoolYear(
          officerAssignedSY || (shared.length > 0 ? shared[shared.length - 1] : '')
        );
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicTerms();
    return () => {
      active = false;
    };
  }, [profile?.department_id, officerAssignedSY]);

  // 1. Fetch Student Users + masterlist_entries
  const fetchTermRosterAndUsers = useCallback(async () => {
    if (!profile?.department_id) {
      setLoadingRoster(false);
      return;
    }
    setLoadingRoster(true);

    try {
      const isViewingSpecificBatch =
        selectedMasterlistId !== null && selectedMasterlistId !== undefined;
      const includeAllBatchesForTerm = isViewingSpecificBatch || hasTermFilter;
      const scopedSY = normalizeSchoolYear(activeSchoolYear);

      const rawPayload = await callProxy('getOfficerMasterlistRoster', {
        departmentId: profile.department_id,
        department_id: profile.department_id,
        masterlistId: isViewingSpecificBatch ? selectedMasterlistId : undefined,
        masterlist_id: isViewingSpecificBatch ? selectedMasterlistId : undefined,
        rosterScope: includeAllBatchesForTerm ? 'all' : 'active',
        includeInactive: includeAllBatchesForTerm ? true : undefined,
        schoolYear: isViewingSpecificBatch
          ? undefined
          : scopedSY || undefined,
        school_year: isViewingSpecificBatch
          ? undefined
          : scopedSY || undefined,
        semester: isViewingSpecificBatch
          ? undefined
          : activeSemester || undefined,
      });
      const data = rawPayload?.data || rawPayload || {};

      if (
        data?.hasActiveTerm === false ||
        data?.termDeactivated === true
      ) {
        setHasActiveAcademicYear(false);
        setActiveAcademicYear('');
        setActiveTermSemester('');
      } else {
        const serverActiveSY = normalizeSchoolYear(
          data?.activeSchoolYear || data?.active_school_year || ''
        );
        const serverActiveSem = normalizeSemester(
          data?.activeSemester || data?.active_semester || ''
        );
        if (serverActiveSY) {
          setHasActiveAcademicYear(true);
          setActiveAcademicYear(serverActiveSY);
        }
        if (serverActiveSem) {
          setActiveTermSemester(serverActiveSem);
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
                ...prev.map(normalizeSemester),
                ...data.availableSemesters.map(normalizeSemester),
              ].filter(Boolean)
            )
          )
        );
      }

      const usersData = Array.isArray(data?.users)
        ? data.users
        : Array.isArray(data?.students)
          ? data.students
          : [];

      const studentsOnly = [];
      const excludedIds = new Set(
        (data?.excludedIds || []).map((id) => String(id).trim().toLowerCase())
      );

      usersData.forEach((u) => {
        const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
        const roleName = String(roleObj?.role_name || '').toLowerCase();
        if (
          roleName.includes('adviser') ||
          roleName.includes('admin') ||
          roleName.includes('officer')
        ) {
          if (u.dwcc_id_number) {
            excludedIds.add(String(u.dwcc_id_number).trim().toLowerCase());
          }
        } else {
          studentsOnly.push(u);
        }
      });

      setStudentUsers(studentsOnly);
      setNonStudentIds(excludedIds);

      const lists = Array.isArray(data?.masterlists)
        ? data.masterlists
        : data?.masterlist
          ? [data.masterlist]
          : [];
      const latestMasterlist =
        data?.activeMasterlist || data?.masterlist || lists[0] || null;

      let entriesData = Array.isArray(data?.entries)
        ? data.entries
        : Array.isArray(data?.masterlistEntries)
          ? data.masterlistEntries
          : [];

      if (isViewingSpecificBatch && entriesData.length === 0) {
        const cachedBatch = uploadHistoryRef.current.find(
          (h) => String(h.id) === String(selectedMasterlistId)
        );
        if (
          Array.isArray(cachedBatch?.entries) &&
          cachedBatch.entries.length > 0
        ) {
          entriesData = cachedBatch.entries;
        }
      }

      const activeListIds = new Set(
        lists
          .filter((m) => Boolean(m.is_active ?? m.isActive))
          .map((m) => String(m.masterlist_id ?? m.id))
      );
      const sortedEntries = [...entriesData].sort((a, b) => {
        const aBatchId = String(a.masterlist_id ?? a.masterlistId ?? '');
        const bBatchId = String(b.masterlist_id ?? b.masterlistId ?? '');
        const aIsActive = activeListIds.has(aBatchId) ? 0 : 1;
        const bIsActive = activeListIds.has(bBatchId) ? 0 : 1;
        return aIsActive - bIsActive;
      });

      if (isViewingSpecificBatch && latestMasterlist) {
        setViewedBatchMeta(latestMasterlist);
      } else if (!isViewingSpecificBatch) {
        setViewedBatchMeta(null);
      }

      if (latestMasterlist || sortedEntries.length > 0) {
        const normalizedEntries = sortedEntries
          .map((entry) => ({
            entry_id: entry.entry_id,
            masterlist_id: entry.masterlist_id ?? entry.masterlistId ?? null,
            student_number: String(
              entry.dwcc_id_number || entry.student_number || ''
            ).trim(),
            full_name: entry.full_name || getUserDisplayName(entry),
            course_and_year:
              entry.course_and_year ||
              entry.program_year ||
              profile?.departments?.department_code ||
              '',
            gender:
              normalizeGender(entry.gender || '') ||
              String(entry.gender || '').trim(),
            email:
              normalizeEmail(
                entry.email || entry.dwcc_gmail || entry.gmail || ''
              ) || null,
            verification_status: entry.verification_status || 'Pending',
          }))
          .filter(
            (entry) =>
              entry.student_number &&
              !excludedIds.has(entry.student_number.toLowerCase())
          );

        setMasterlistEntries(normalizedEntries);

        if (isViewingSpecificBatch && latestMasterlist) {
          const statusTag = latestMasterlist.is_active ? 'Active' : 'Inactive';
          setLastUpdatedLabel(
            `${latestMasterlist.file_name || 'Batch'} (${statusTag})`
          );
        } else if (!hasTermFilter) {
          setLastUpdatedLabel(
            lists.length > 1
              ? `All terms (${lists.length} rosters)`
              : latestMasterlist?.uploaded_at
                ? new Date(latestMasterlist.uploaded_at).toLocaleDateString(
                    'en-US',
                    { month: 'short', day: 'numeric', year: 'numeric' }
                  )
                : 'Synced across all terms'
          );
        } else if (lists.length > 1) {
          setLastUpdatedLabel(
            `${lists.length} term rosters (active & inactive)`
          );
        } else if (latestMasterlist?.uploaded_at) {
          const dt = new Date(latestMasterlist.uploaded_at);
          setLastUpdatedLabel(
            dt.toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })
          );
        } else if (normalizedEntries.length > 0) {
          setLastUpdatedLabel('Synced from term roster');
        } else {
          setLastUpdatedLabel('No masterlist entries for this term');
        }
      } else {
        setMasterlistEntries([]);
        setLastUpdatedLabel(
          !hasTermFilter
            ? 'No masterlist uploaded yet'
            : 'No masterlist entries for this term'
        );
      }
    } catch (err) {
      console.error('Error fetching masterlist roster:', err);
      setMasterlistEntries([]);
      setLastUpdatedLabel('Unable to load masterlist');
    } finally {
      setLoadingRoster(false);
    }
  }, [
    profile?.department_id,
    profile?.departments?.department_code,
    selectedMasterlistId,
    activeSchoolYear,
    activeSemester,
    hasTermFilter,
  ]);

  // 2. Fetch Upload History scoped to Selected SY and Selected Semester
  const fetchUploadHistory = useCallback(async () => {
    if (!profile?.department_id) {
      setLoadingHistory(false);
      return;
    }
    setLoadingHistory(true);

    try {
      const scopedSY = normalizeSchoolYear(activeSchoolYear);
      const rawPayload = await callProxy('getOfficerMasterlistHistory', {
        departmentId: profile.department_id,
        department_id: profile.department_id,
        schoolYear: scopedSY || undefined,
        school_year: scopedSY || undefined,
        semester: activeSemester || undefined,
      });
      const data = rawPayload?.data || rawPayload || {};

      if (Array.isArray(data?.history)) {
        const formatted = data.history.map((row) => {
          const dt = row.uploaded_at ? new Date(row.uploaded_at) : null;
          const dateLabel =
            row.uploadDate ||
            (dt && !Number.isNaN(dt.getTime())
              ? `${dt.toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                })} · ${dt.toLocaleTimeString('en-US', {
                  hour: 'numeric',
                  minute: '2-digit',
                })}`
              : '—');

          return {
            ...row,
            id: row.id ?? row.masterlist_id,
            isActive: Boolean(row.is_active ?? row.isActive),
            schoolYear: normalizeSchoolYear(row.schoolYear || row.school_year),
            semester: normalizeSemester(row.semester),
            uploadDate: dateLabel,
            rowsParsed: Number(row.rowsParsed ?? row.totalEntries ?? 0),
            entries: row.entries || row.masterlist_entries || null,
          };
        });
        setUploadHistory(formatted);
        return;
      }

      const usersData = Array.isArray(data?.users) ? data.users : [];
      const mlData = Array.isArray(data?.masterlists) ? data.masterlists : [];

      const activeStudentIds = new Set(
        usersData
          .filter((u) => {
            const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
            const roleName = String(roleObj?.role_name || '').toLowerCase();
            if (roleName.includes('adviser') || roleName.includes('admin')) {
              return false;
            }
            return resolveAccountState(u).isAccountActive;
          })
          .map((u) => String(u.dwcc_id_number || '').trim().toLowerCase())
          .filter(Boolean)
      );

      const excludedNonStudentIds = new Set(
        usersData
          .filter((u) => {
            const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
            const roleName = String(roleObj?.role_name || '').toLowerCase();
            return roleName.includes('adviser') || roleName.includes('admin');
          })
          .map((u) => String(u.dwcc_id_number || '').trim().toLowerCase())
          .filter(Boolean)
      );

      const mapped = mlData.map((row, index) => {
        const studentEntries = (row.masterlist_entries || []).filter((e) => {
          const id = String(e.dwcc_id_number || e.student_number || '')
            .trim()
            .toLowerCase();
          return id && !excludedNonStudentIds.has(id);
        });

        const inactiveAccountCount = studentEntries.filter((e) => {
          const id = String(e.dwcc_id_number || e.student_number || '')
            .trim()
            .toLowerCase();
          return !activeStudentIds.has(id);
        }).length;

        const dt = new Date(row.uploaded_at);

        return {
          id: row.masterlist_id,
          fileName: row.file_name,
          isActive: Boolean(row.is_active),
          subtitle:
            inactiveAccountCount > 0
              ? `${inactiveAccountCount} ${
                  inactiveAccountCount === 1
                    ? 'student does'
                    : 'students do'
                } not have an active account yet`
              : row.is_active || index === 0
                ? 'Active roster · All accounts active'
                : 'Inactive / Previous version',
          isWarningSubtitle: inactiveAccountCount > 0,
          schoolYear: normalizeSchoolYear(row.school_year),
          semester: normalizeSemester(row.semester),
          uploadDate: `${dt.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })} · ${dt.toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
          })}`,
          rowsParsed: studentEntries.length,
          status: inactiveAccountCount > 0 ? 'Unmatched' : 'Matched',
          entries: studentEntries,
        };
      });

      setUploadHistory(mapped);
    } catch (err) {
      console.error('Error fetching upload history:', err);
      setUploadHistory([]);
    } finally {
      setLoadingHistory(false);
    }
  }, [profile?.department_id, activeSchoolYear, activeSemester]);

  useEffect(() => {
    if (!termsLoaded) return;
    fetchTermRosterAndUsers();
  }, [termsLoaded, fetchTermRosterAndUsers]);

  useEffect(() => {
    if (!termsLoaded) return;
    fetchUploadHistory();
  }, [termsLoaded, fetchUploadHistory]);

  const headerSemesterOptions = useMemo(() => {
    const derivedFromHistory = uploadHistory
      .map((h) => normalizeSemester(h.semester))
      .filter(Boolean);
    return Array.from(
      new Set(
        [
          ...DEFAULT_SEMESTERS,
          ...(lastRowSemester ? [lastRowSemester] : []),
          ...semesterOptions.map(normalizeSemester).filter(Boolean),
          ...derivedFromHistory,
        ].filter(Boolean)
      )
    );
  }, [semesterOptions, uploadHistory, lastRowSemester]);

  const combinedEnrolledStudents = useMemo(() => {
    const userByStudentId = new Map();
    const userByEmail = new Map();

    studentUsers.forEach((u) => {
      if (u.dwcc_id_number) {
        userByStudentId.set(
          String(u.dwcc_id_number).trim().toLowerCase(),
          u
        );
      }
      if (u.email) {
        userByEmail.set(normalizeEmail(u.email), u);
      }
    });

    const seenIds = new Set();
    const merged = [];

    masterlistEntries.forEach((entry) => {
      const key = String(entry.student_number || '').trim().toLowerCase();
      if (!key || nonStudentIds.has(key) || seenIds.has(key)) return;
      seenIds.add(key);

      const entryEmail = normalizeEmail(entry.email || '');
      const matchedUser =
        userByStudentId.get(key) ||
        (entryEmail ? userByEmail.get(entryEmail) : null);
      const userEmail = normalizeEmail(matchedUser?.email || '');
      const gmailMatches =
        Boolean(matchedUser) &&
        (!entryEmail || !userEmail || entryEmail === userEmail);

      const accountState = resolveAccountState(matchedUser);

      const resolvedGender =
        normalizeGender(entry.gender || matchedUser?.gender || '') ||
        String(entry.gender || matchedUser?.gender || '').trim() ||
        '—';

      merged.push({
        entryId: entry.entry_id ?? null,
        masterlistId: entry.masterlist_id ?? null,
        studentId: entry.student_number,
        fullName: entry.full_name || getUserDisplayName(matchedUser),
        programYear:
          entry.course_and_year ||
          profile?.departments?.department_code ||
          'Enrolled',
        gender: resolvedGender,
        email: entry.email || matchedUser?.email || null,
        hasAccount: accountState.hasAccount,
        isAccountActive: accountState.isAccountActive,
        gmailVerified:
          gmailMatches &&
          isValidDwccGmail(entry.email || matchedUser?.email || ''),
        accountStatus: accountState.accountStatus,
        inMasterlist: true,
      });
    });

    if (!hasTermFilter && !selectedMasterlistId) {
      studentUsers.forEach((u) => {
        const key = String(u.dwcc_id_number || '').trim().toLowerCase();
        if (key && !seenIds.has(key) && !nonStudentIds.has(key)) {
          const deptObj = Array.isArray(u.departments)
            ? u.departments[0]
            : u.departments;
          const uEmail = normalizeEmail(u.email || '');
          const accountState = resolveAccountState(u);

          merged.push({
            entryId: null,
            masterlistId: null,
            studentId: u.dwcc_id_number,
            fullName: getUserDisplayName(u),
            programYear: deptObj?.department_code || 'Student Account',
            gender:
              normalizeGender(u.gender || '') ||
              String(u.gender || '').trim() ||
              '—',
            email: u.email,
            hasAccount: accountState.hasAccount,
            isAccountActive: accountState.isAccountActive,
            gmailVerified: isValidDwccGmail(uEmail),
            accountStatus: accountState.accountStatus,
            inMasterlist: false,
          });
        }
      });
    }

    return merged;
  }, [
    masterlistEntries,
    studentUsers,
    nonStudentIds,
    profile?.departments?.department_code,
    hasTermFilter,
    selectedMasterlistId,
  ]);

  const activeAccountCount = useMemo(
    () => combinedEnrolledStudents.filter((s) => s.isAccountActive).length,
    [combinedEnrolledStudents]
  );
  const inactiveAccountCount = useMemo(
    () => combinedEnrolledStudents.filter((s) => !s.isAccountActive).length,
    [combinedEnrolledStudents]
  );

  const validParsedRows = useMemo(
    () => parsedRows.filter((r) => !r.errors || r.errors.length === 0),
    [parsedRows]
  );

  const invalidParsedRows = useMemo(
    () => parsedRows.filter((r) => r.errors && r.errors.length > 0),
    [parsedRows]
  );

  const filteredRoster = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return combinedEnrolledStudents.filter((student) => {
      if (accountFilter === 'active' && !student.isAccountActive) return false;
      if (accountFilter === 'inactive' && student.isAccountActive) return false;

      if (!q) return true;
      return (
        String(student.studentId || '').toLowerCase().includes(q) ||
        String(student.fullName || '').toLowerCase().includes(q) ||
        String(student.email || '').toLowerCase().includes(q) ||
        String(student.programYear || '').toLowerCase().includes(q) ||
        String(student.gender || '').toLowerCase().includes(q) ||
        String(student.accountStatus || '').toLowerCase().includes(q)
      );
    });
  }, [combinedEnrolledStudents, accountFilter, searchQuery]);

  const filteredHistory = useMemo(() => {
    return uploadHistory.filter((h) =>
      matchesRowTerm(
        h.schoolYear,
        h.semester,
        h.uploaded_at || '',
        activeSchoolYear,
        activeSemester
      )
    );
  }, [uploadHistory, activeSchoolYear, activeSemester]);

  const activeScopeLabel = useMemo(() => {
    if (selectedMasterlistId && viewedBatchMeta) {
      const batchSY = viewedBatchMeta.school_year
        ? formatDisplaySY(viewedBatchMeta.school_year)
        : '';
      const batchSem = viewedBatchMeta.semester || '';
      const termPart = [batchSY, batchSem].filter(Boolean).join(' · ');
      const statePart = viewedBatchMeta.is_active ? 'Active' : 'Inactive';
      return `${viewedBatchMeta.file_name || `Batch #${selectedMasterlistId}`}${
        termPart ? ` · ${termPart}` : ''
      } (${statePart})`;
    }
    const syText = activeSchoolYear
      ? formatDisplaySY(activeSchoolYear)
      : 'No Academic Year';
    const semText = activeSemester ? activeSemester : 'All Semesters';
    return `${syText} · ${semText}`;
  }, [selectedMasterlistId, viewedBatchMeta, activeSchoolYear, activeSemester]);

  const openEditStudentModal = (student) => {
    if (!isAcademicYearActive) return;
    if (!student?.inMasterlist || !student?.entryId) return;
    const { course, yearLevel } = splitCourseAndYear(
      student.programYear,
      profile?.departments?.department_code || ''
    );
    setEditingStudent(student);
    setEditForm({
      studentId: student.studentId || '',
      fullName: student.fullName || '',
      email: student.email || '',
      course,
      yearLevel,
      gender: normalizeGender(student.gender || '') || 'Male',
    });
    setEditErrors([]);
  };

  const closeEditStudentModal = () => {
    if (savingEdit) return;
    setEditingStudent(null);
    setEditErrors([]);
  };

  const handleSaveEditedStudent = async (e) => {
    e.preventDefault();
    if (!isAcademicYearActive) {
      setEditErrors([
        'Actions are disabled because the academic year is not active.',
      ]);
      return;
    }
    if (!editingStudent?.entryId || !profile?.department_id) return;

    const seenIdsMap = new Map();
    const seenEmailsMap = new Map();
    const validation = validateMasterlistRow({
      studentId: editForm.studentId,
      fullName: editForm.fullName,
      email: editForm.email,
      course: editForm.course,
      yearLevel: editForm.yearLevel,
      gender: editForm.gender,
      seenIdsMap,
      seenEmailsMap,
      rowNumber: 1,
    });

    const duplicateIdInRoster = combinedEnrolledStudents.some(
      (s) =>
        s.entryId !== editingStudent.entryId &&
        String(s.studentId || '').trim().toLowerCase() ===
          String(editForm.studentId || '').trim().toLowerCase()
    );
    if (duplicateIdInRoster) {
      validation.issues.push(
        `Student ID "${String(editForm.studentId || '').trim()}" already exists in this roster.`
      );
    }

    const cleanEmail = normalizeEmail(editForm.email);
    const duplicateEmailInRoster = combinedEnrolledStudents.some(
      (s) =>
        s.entryId !== editingStudent.entryId &&
        cleanEmail &&
        normalizeEmail(s.email || '') === cleanEmail
    );
    if (duplicateEmailInRoster) {
      validation.issues.push(
        `DWCC Gmail "${cleanEmail}" is already assigned to another student in this roster.`
      );
    }

    if (validation.issues.length > 0) {
      setEditErrors(validation.issues);
      return;
    }

    setSavingEdit(true);
    setEditErrors([]);
    setUploadBanner(null);

    try {
      const cleanId = String(editForm.studentId || '').trim();
      const cleanCourse = String(editForm.course || '').trim();
      const cleanYear = String(editForm.yearLevel || '').trim();
      const courseAndYear = `${cleanCourse} - ${cleanYear}`;

      await callProxy('updateMasterlistEntry', {
        entryId: editingStudent.entryId,
        entry_id: editingStudent.entryId,
        masterlistId:
          editingStudent.masterlistId ?? selectedMasterlistId ?? undefined,
        masterlist_id:
          editingStudent.masterlistId ?? selectedMasterlistId ?? undefined,
        departmentId: profile.department_id,
        department_id: profile.department_id,
        dwcc_id_number: cleanId,
        dwccIdNumber: cleanId,
        student_number: cleanId,
        full_name: validation.formattedName,
        fullName: validation.formattedName,
        email: cleanEmail,
        dwcc_gmail: cleanEmail,
        gmail: cleanEmail,
        course: cleanCourse,
        year_level: cleanYear,
        course_and_year: courseAndYear,
        courseAndYear,
        gender: validation.normalizedGender,
      });

      setUploadBanner({
        type: 'success',
        text: `Updated masterlist entry for ${validation.formattedName} (${cleanId}).`,
      });
      setEditingStudent(null);
      await Promise.all([fetchTermRosterAndUsers(), fetchUploadHistory()]);
    } catch (err) {
      setEditErrors([
        err?.message || 'Failed to update student masterlist entry.',
      ]);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDownloadTemplate = () => {
    const deptCode = profile?.departments?.department_code || 'DEPT';
    const csvContent = [
      'I.D. No.,Fullname (Last Name, First Name Middle Name),DWCC Gmail,Course,Year Level,Gender',
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${deptCode}_Masterlist_Template.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const processIncomingFile = (file) => {
    if (!file) return;
    if (!isAcademicYearActive) {
      setUploadBanner({
        type: 'error',
        text: 'File upload is disabled because there is no active academic year.',
      });
      return;
    }

    const validExt = /\.(csv|xlsx|xls)$/i.test(file.name);
    if (!validExt) {
      setUploadBanner({
        type: 'error',
        text: 'Please upload a valid .csv or .xlsx student masterlist file.',
      });
      return;
    }

    setUploadBanner(null);
    const sizeKb = Math.max(1, Math.round(file.size / 1024));
    setSelectedFile({
      name: file.name,
      sizeLabel: `${sizeKb} KB`,
      statusLabel: 'Ready to preview',
    });

    if (file.name.toLowerCase().endsWith('.csv')) {
      const reader = new FileReader();
      reader.onload = (evt) => {
        const text = String(evt.target?.result || '');
        const lines = text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);

        if (lines.length <= 1) {
          setParsedRows([]);
          setUploadBanner({
            type: 'error',
            text: 'The uploaded CSV file has no student data rows.',
          });
          return;
        }

        const delimiter = detectDelimiter(
          lines.find((l) =>
            /i\.?d\.?\s*no|student\s*id|name|gmail|email/i.test(l)
          ) || lines[0]
        );

        const headerRowIndex = lines.findIndex((l) => {
          const cells = splitDelimitedLine(l, delimiter).map((c) =>
            normalizeHeaderKey(c.replace(/^["']+|["']+$/g, ''))
          );
          return (
            cells.some((c) =>
              [
                'i_d_no',
                'id_no',
                'id_number',
                'student_id',
                'dwcc_id_number',
                'dwcc_id',
                'student_number',
              ].includes(c)
            ) &&
            cells.some((c) =>
              ['name', 'full_name', 'fullname', 'student_name'].includes(c)
            )
          );
        });

        const effectiveHeaderIdx = headerRowIndex >= 0 ? headerRowIndex : 0;
        const headerCells = splitDelimitedLine(
          lines[effectiveHeaderIdx],
          delimiter
        ).map((h) => normalizeHeaderKey(h.replace(/^["']+|["']+$/g, '')));

        const idxFor = (...aliases) => {
          for (const alias of aliases) {
            const idx = headerCells.indexOf(normalizeHeaderKey(alias));
            if (idx !== -1) return idx;
          }
          return -1;
        };

        const idIdx = idxFor(
          'i_d_no',
          'id_no',
          'id_number',
          'student_id',
          'dwcc_id_number',
          'dwcc_id',
          'student_number'
        );
        const nameIdx = idxFor('name', 'full_name', 'fullname', 'student_name');
        const emailIdx = idxFor(
          'dwcc_gmail',
          'gmail',
          'email',
          'dwcc_email',
          'institutional_email',
          'school_email'
        );
        const courseIdx = idxFor('course', 'program');
        const yearIdx = idxFor('year_level', 'year');
        const genderIdx = idxFor('gender', 'sex');

        const missingCols = [
          idIdx === -1 ? 'I.D. No.' : null,
          nameIdx === -1 ? 'Name' : null,
          emailIdx === -1 ? 'DWCC Gmail' : null,
          courseIdx === -1 ? 'Course' : null,
          yearIdx === -1 ? 'Year Level' : null,
          genderIdx === -1 ? 'Gender' : null,
        ].filter(Boolean);

        if (missingCols.length > 0) {
          setParsedRows([]);
          setUploadBanner({
            type: 'error',
            text: `Missing required CSV column(s): ${missingCols.join(
              ', '
            )}. Required columns: I.D. No., Name (Lastname, First Name [Middle Name]), DWCC Gmail, Course, Year Level, Gender.`,
          });
          return;
        }

        const userById = new Map();
        const userByEmail = new Map();
        studentUsers.forEach((s) => {
          const sId = String(s.dwcc_id_number || '').trim().toLowerCase();
          const sEmail = normalizeEmail(s.email || '');
          if (sId) userById.set(sId, s);
          if (sEmail) userByEmail.set(sEmail, s);
        });

        const seenIdsMap = new Map();
        const seenEmailsMap = new Map();

        const rows = lines
          .slice(effectiveHeaderIdx + 1)
          .map((line, idx) => {
            const rowNumber = effectiveHeaderIdx + idx + 2;
            const cells = splitDelimitedLine(line, delimiter).map((c) =>
              c.replace(/^["']+|["']+$/g, '').trim()
            );

            const cleanId = cells[idIdx] || '';
            const rawName = cells[nameIdx] || '';
            const cleanEmail = normalizeEmail(cells[emailIdx] || '');
            const cleanProg = cells[courseIdx] || '';
            const cleanYear = cells[yearIdx] || '';
            const cleanGender = cells[genderIdx] || '';

            if (nonStudentIds.has(cleanId.toLowerCase())) {
              return null;
            }

            const validation = validateMasterlistRow({
              studentId: cleanId,
              fullName: rawName,
              email: cleanEmail,
              course: cleanProg,
              yearLevel: cleanYear,
              gender: cleanGender,
              seenIdsMap,
              seenEmailsMap,
              rowNumber,
            });

            const matchedUser =
              userById.get(cleanId.toLowerCase()) ||
              (cleanEmail ? userByEmail.get(cleanEmail) : null);
            const accountState = resolveAccountState(matchedUser);

            return {
              rowNumber,
              studentId: cleanId,
              fullName: validation.formattedName,
              email: cleanEmail,
              program: cleanProg,
              yearLevel: cleanYear,
              gender: validation.normalizedGender,
              errors: validation.issues,
              hasAccount: accountState.hasAccount,
              isAccountActive: accountState.isAccountActive,
              accountStatus: accountState.accountStatus,
            };
          })
          .filter(Boolean);

        const badCount = rows.filter((r) => r.errors.length > 0).length;
        if (rows.length === 0) {
          setUploadBanner({
            type: 'error',
            text: 'No student rows were found in the CSV.',
          });
        } else if (badCount > 0) {
          setUploadBanner({
            type: 'error',
            text: `Detected ${badCount} invalid/incomplete ${
              badCount === 1 ? 'row' : 'rows'
            } (check Name format "Lastname, First Name [Middle Name]", required fields, Gender, or @dwcc.edu.ph Gmail).`,
          });
        }

        setParsedRows(rows);
      };
      reader.readAsText(file);
    } else {
      setParsedRows(
        studentUsers.map((s, idx) => {
          const uEmail = normalizeEmail(s.email || '');
          const rawName = getUserDisplayName(s);
          const nameCheck = validateAndFormatStandardFullName(rawName);
          const normGender = normalizeGender(s.gender || '');
          const accountState = resolveAccountState(s);
          const rowErrors = [];
          if (!nameCheck.valid) rowErrors.push(nameCheck.error);
          if (!isValidDwccGmail(uEmail)) {
            rowErrors.push(
              'Missing or non-DWCC Gmail account (@dwcc.edu.ph required).'
            );
          }
          if (!normGender) {
            rowErrors.push(
              'Missing or invalid Gender (Male or Female required).'
            );
          }

          return {
            rowNumber: idx + 2,
            studentId: s.dwcc_id_number,
            fullName: nameCheck.formatted || rawName,
            email: uEmail,
            program: profile?.departments?.department_code || '',
            yearLevel: '',
            gender: normGender || String(s.gender || '').trim(),
            errors: rowErrors,
            hasAccount: accountState.hasAccount,
            isAccountActive: accountState.isAccountActive,
            accountStatus: accountState.accountStatus,
          };
        })
      );
    }
  };

  const handleFileInputChange = (e) => {
    const file = e.target.files?.[0];
    processIncomingFile(file);
    e.target.value = '';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (!isAcademicYearActive) {
      setUploadBanner({
        type: 'error',
        text: 'File upload is disabled because there is no active academic year.',
      });
      return;
    }
    const file = e.dataTransfer.files?.[0];
    processIncomingFile(file);
  };

  const handleSaveMasterlist = async () => {
    if (!isAcademicYearActive) {
      setUploadBanner({
        type: 'error',
        text: 'Saving a masterlist is disabled while the academic year is not active.',
      });
      return;
    }
    if (!selectedFile || !profile?.department_id || !profile?.user_id) return;
    const cleanSY = normalizeSchoolYear(activeOnlySchoolYearOptions[0] || '');
    const cleanSem = normalizeSemester(activeOnlySemesterOptions[0] || '');

    if (!cleanSY || !cleanSem) {
      setUploadBanner({
        type: 'error',
        text: 'Please ensure an active Academic Year and active Semester are set before saving a masterlist.',
      });
      return;
    }

    if (invalidParsedRows.length > 0) {
      setUploadBanner({
        type: 'error',
        text: `Cannot save masterlist while ${invalidParsedRows.length} ${
          invalidParsedRows.length === 1 ? 'row has' : 'rows have'
        } validation or required-field errors.`,
      });
      return;
    }

    if (validParsedRows.length === 0) {
      setUploadBanner({
        type: 'error',
        text: 'No valid student rows to save.',
      });
      return;
    }

    setSavingRoster(true);
    setUploadBanner(null);

    try {
      const totalRows = validParsedRows.length;
      const activeCount = validParsedRows.filter(
        (r) => r.isAccountActive
      ).length;
      const inactiveCount = totalRows - activeCount;

      await callProxy('saveOfficerMasterlist', {
        departmentId: profile.department_id,
        department_id: profile.department_id,
        schoolYear: cleanSY,
        school_year: cleanSY,
        semester: cleanSem,
        fileName: selectedFile.name,
        entries: validParsedRows.map((r) => ({
          dwcc_id_number: r.studentId,
          dwccIdNumber: r.studentId,
          full_name: r.fullName,
          fullName: r.fullName,
          email: r.email,
          dwcc_gmail: r.email,
          gmail: r.email,
          course_and_year: `${r.program} - ${r.yearLevel}`,
          courseAndYear: `${r.program} - ${r.yearLevel}`,
          course: r.program,
          year_level: r.yearLevel,
          gender: r.gender,
          verification_status: r.isAccountActive ? 'Matched' : 'Pending',
          verificationStatus: r.isAccountActive ? 'Matched' : 'Pending',
        })),
      });

      setSelectedFile(null);
      setParsedRows([]);
      setSelectedMasterlistId(null);
      setViewedBatchMeta(null);
      setUploadBanner({
        type: 'success',
        text: `Saved ${selectedFile.name} (${totalRows} students with verified DWCC Gmail: ${activeCount} active accounts, ${inactiveCount} inactive / awaiting sign-up).`,
      });

      await Promise.all([fetchTermRosterAndUsers(), fetchUploadHistory()]);
    } catch (err) {
      setUploadBanner({
        type: 'error',
        text: `Failed to save masterlist: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setSavingRoster(false);
    }
  };

  const handleVerifyStudent = (e) => {
    e.preventDefault();
    const query = searchQuery.trim();
    if (!query) return;

    const lower = query.toLowerCase();
    const match = combinedEnrolledStudents.find(
      (s) =>
        String(s.studentId || '').toLowerCase() === lower ||
        String(s.email || '').toLowerCase() === lower ||
        String(s.fullName || '').toLowerCase().includes(lower)
    );

    if (match) {
      setVerifications((prev) => [
        {
          id: match.studentId,
          name: match.fullName,
          meta: `${match.email || 'No DWCC Gmail'} · ${match.programYear}${
            match.gender && match.gender !== '—' ? ` · ${match.gender}` : ''
          } · ${
            match.isAccountActive
              ? `Account Active (${match.accountStatus})`
              : match.hasAccount
                ? `Account ${match.accountStatus}`
                : 'In Masterlist · Inactive (No Portal Account)'
          }`,
          note: match.inMasterlist
            ? `Enrolled (${activeScopeLabel})`
            : 'Registered account (not in uploaded CSV)',
          status: 'eligible',
          isAccountActive: match.isAccountActive,
        },
        ...prev.slice(0, 3),
      ]);
    } else {
      setVerifications((prev) => [
        {
          id: query,
          name: 'No student record found',
          meta: 'Not found in current masterlist entries or DWCC Gmail records.',
          note: `No match in ${activeScopeLabel}`,
          status: 'not_found',
          isAccountActive: false,
        },
        ...prev.slice(0, 3),
      ]);
    }
  };

  const headerSelectors = (
    <div className="flex items-center gap-5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-3.5 py-1.5">
      <div>
        <span className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          ACADEMIC YEAR
        </span>
        <div
          id="masterlist-sy-display"
          className="text-xs font-bold text-gray-900 mt-1 pr-2 flex items-center gap-1.5"
        >
          <span>
            {displayedSY ? formatDisplaySY(displayedSY) : 'No Academic Year'}
          </span>
          {isDisplayedSYActiveBadge && (
            <span className="text-[10px] font-semibold text-[#1D4B2C]">
              (Active)
            </span>
          )}
        </div>
      </div>

      <div className="h-6 w-px bg-[#C6DFCF]" />

      <div>
        <label
          htmlFor="masterlist-sem-select"
          className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
        >
          SEMESTER
        </label>
        <select
          id="masterlist-sem-select"
          value={semester}
          onChange={(e) => handleSemesterChange(e.target.value)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
        >
          <option value="">All Semesters</option>
          {headerSemesterOptions.map((sem) => (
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
              Department Student Masterlist
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Import your term roster with official DWCC Gmail addresses so student sign-ups are verified against the masterlist.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={!isAcademicYearActive}
              onClick={() => navigate('/officers/masterlist/rfid-registration')}
              className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold shadow-2xs transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
            >
              <CreditCard className="w-4 h-4" />
              <span>Register Student RFID</span>
            </button>

            <div className="inline-flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-[#E1EFE6]/80 border border-[#C6DFCF]">
              <div className="w-7 h-7 rounded-full bg-[#1D4B2C]/10 text-[#1D4B2C] flex items-center justify-center">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs font-bold text-[#1D4B2C] leading-tight tabular-nums">
                  {loadingRoster
                    ? 'Loading roster...'
                    : `${combinedEnrolledStudents.length.toLocaleString()} enrolled students`}
                </p>
                <p className="text-[11px] text-[#1D4B2C]/80 mt-0.5 tabular-nums">
                  {activeAccountCount} active · {inactiveAccountCount} inactive
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 1: IMPORT CSV / EXCEL FILE */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Import CSV File
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Upload the official student roster for the active academic year and semester. All fields are required (cannot be blank/null) and Name must follow{' '}
                <span className="font-semibold text-gray-700">
                  Lastname, firstname secondname [middle name]
                </span>
                .
              </p>
              <p className="text-[11px] text-gray-400 mt-2">
                Required columns (all non-null): I.D. No., Name (Lastname, firstname secondname [middle name]), DWCC Gmail (@dwcc.edu.ph), Course, Year Level, Gender (Male/Female)
              </p>
            </div>

            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="text-xs font-semibold text-[#1D4B2C] hover:underline shrink-0 cursor-pointer"
            >
              Download template
            </button>
          </div>

          {termsLoaded && !isAcademicYearActive && (
            <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50/90 text-xs text-amber-900 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <span>
                Actions are disabled because there is currently no active academic year. You can still view existing rosters, search/verify records, and review upload history.
              </span>
            </div>
          )}

          {uploadBanner && (
            <div
              className={`p-3.5 rounded-xl border text-xs font-medium flex items-start gap-2.5 ${
                uploadBanner.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-[#F2F7F4] border-[#C6DFCF] text-[#1D4B2C]'
              }`}
            >
              {uploadBanner.type === 'error' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#1D4B2C]" />
              )}
              <span>{uploadBanner.text}</span>
            </div>
          )}

          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full md:max-w-md">
              <div>
                <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                  Active Academic Year
                </label>
                <input
                  type="text"
                  disabled
                  readOnly
                  value={
                    activeOnlySchoolYearOptions.length > 0
                      ? `${formatDisplaySY(activeOnlySchoolYearOptions[0])} (Active)`
                      : displayedSY
                        ? `${formatDisplaySY(displayedSY)} (Inactive)`
                        : 'No active academic year'
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-900 bg-[#FAFDFB] focus:outline-none disabled:cursor-not-allowed disabled:opacity-95"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                  Active Semester
                </label>
                <input
                  type="text"
                  disabled
                  readOnly
                  value={
                    !isAcademicYearActive || activeOnlySemesterOptions.length === 0
                      ? 'No active semester'
                      : `${activeOnlySemesterOptions[0]} (Active)`
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-900 bg-[#FAFDFB] focus:outline-none disabled:cursor-not-allowed disabled:opacity-95"
                />
              </div>
            </div>

            <div className="md:text-right text-[11px] text-gray-400 space-y-0.5">
              <p>Current roster last updated: {lastUpdatedLabel}</p>
              <p>Saving a replacement updates DWCC Gmail eligibility for this term.</p>
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (isAcademicYearActive) setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => {
              if (!isAcademicYearActive) return;
              fileInputRef.current?.click();
            }}
            aria-disabled={!isAcademicYearActive}
            className={`rounded-2xl border-2 border-dashed px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 transition-colors ${
              !isAcademicYearActive
                ? 'border-gray-200 bg-gray-50/80 opacity-60 cursor-not-allowed'
                : isDragging
                  ? 'border-[#1D4B2C] bg-[#E1EFE6]/50 cursor-pointer'
                  : 'border-[#DCE8E0] bg-[#FAFDFB] hover:border-[#1D4B2C]/50 hover:bg-[#F7FAF8] cursor-pointer'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              disabled={!isAcademicYearActive}
              onChange={handleFileInputChange}
              className="hidden"
            />

            <div className="flex items-center gap-4">
              <div className="w-10 h-10 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
                <Upload className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs font-bold text-gray-900">
                  Drag and drop your roster here
                </p>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  Accepts .csv and .xlsx files · Enforces Lastname, firstname secondname [middle name], required fields &amp; Gender
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={!isAcademicYearActive}
              onClick={(e) => {
                e.stopPropagation();
                if (!isAcademicYearActive) return;
                fileInputRef.current?.click();
              }}
              className="px-4 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 shadow-2xs shrink-0 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
            >
              Browse files
            </button>
          </div>

          {selectedFile && (
            <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0]">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileSpreadsheet className="w-4 h-4 text-[#1D4B2C] shrink-0" />
                <span className="text-xs font-semibold text-gray-900 truncate">
                  {selectedFile.name}
                </span>
              </div>

              <div className="flex items-center gap-4 shrink-0">
                <span className="text-[11px] text-gray-500 hidden sm:inline tabular-nums">
                  {selectedFile.sizeLabel} · {validParsedRows.length} valid /{' '}
                  {invalidParsedRows.length} errors ·{' '}
                  {selectedFile.statusLabel}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
                    setParsedRows([]);
                    setUploadBanner(null);
                  }}
                  className="text-gray-400 hover:text-gray-700 p-1 cursor-pointer"
                  aria-label="Remove file"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <button
              type="button"
              disabled={!isAcademicYearActive}
              onClick={() => {
                if (!isAcademicYearActive) return;
                fileInputRef.current?.click();
              }}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] text-xs font-semibold text-gray-700 transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-gray-500" />
              <span>Replace / Re-upload Masterlist</span>
            </button>

            <div className="flex items-center gap-3 flex-wrap justify-end">
              <span className="text-[11px] text-gray-400">
                Preview rows before saving.
              </span>

              <button
                type="button"
                disabled={!selectedFile || parsedRows.length === 0}
                onClick={() => setShowPreviewModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Preview Parsed Rows</span>
              </button>

              <button
                type="button"
                disabled={
                  !isAcademicYearActive ||
                  !selectedFile ||
                  savingRoster ||
                  validParsedRows.length === 0 ||
                  invalidParsedRows.length > 0
                }
                onClick={handleSaveMasterlist}
                className="px-5 py-2.5 rounded-xl bg-[#E5EAE7] hover:bg-[#1D4B2C] hover:text-white text-gray-700 text-xs font-semibold transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
              >
                {savingRoster ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </section>

        {/* SECTION 2: SEARCH & VERIFY ROSTER + MASTERLIST ENTRIES */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Search &amp; Verify Roster
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Confirm enrollment, official DWCC Gmail sign-up eligibility, edit incorrect student details, and verify walk-in check-ins.
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
          </div>

          {selectedMasterlistId && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-amber-50/90 border border-amber-200/90 text-xs">
              <span className="text-amber-900 font-medium">
                Viewing entries from uploaded batch:{' '}
                <strong className="font-bold">{activeScopeLabel}</strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedMasterlistId(null);
                  setViewedBatchMeta(null);
                }}
                className="text-xs font-semibold text-[#1D4B2C] hover:underline shrink-0 cursor-pointer"
              >
                Back to active roster
              </button>
            </div>
          )}

          <form
            onSubmit={handleVerifyStudent}
            className="flex flex-col sm:flex-row gap-3"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search by DWCC student ID, full name, DWCC Gmail, gender, or course"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
              />
            </div>

            <button
              type="submit"
              disabled={!searchQuery.trim()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-40 shrink-0 cursor-pointer"
            >
              <span>Verify student</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </form>

          {verifications.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold uppercase tracking-wider text-gray-400">
                  RECENT VERIFICATIONS
                </span>
                <button
                  type="button"
                  onClick={() => setVerifications([])}
                  className="text-gray-400 hover:text-gray-600 cursor-pointer"
                >
                  Clear checks
                </button>
              </div>

              <div className="space-y-2">
                {verifications.map((item, idx) => {
                  const isEligible = item.status === 'eligible';
                  return (
                    <div
                      key={`${item.id}-${idx}`}
                      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl border ${
                        isEligible
                          ? 'bg-[#F7FAF8] border-[#DCE8E0]'
                          : 'bg-red-50/50 border-red-200/80'
                      }`}
                    >
                      <div className="flex items-center gap-4 min-w-0">
                        <span className="text-xs font-mono font-bold text-gray-900 shrink-0">
                          {item.id}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-gray-900 truncate">
                            {item.name}
                          </p>
                          <p className="text-[11px] text-gray-500 truncate">
                            {item.meta}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                        <span className="text-[11px] text-gray-400">
                          {item.note}
                        </span>
                        {isEligible ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF] text-[11px] font-semibold">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Eligible</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-semibold">
                            <AlertTriangle className="w-3 h-3" />
                            <span>Not found</span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="pt-2 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  {
                    id: 'all',
                    label: `All Enrolled (${combinedEnrolledStudents.length})`,
                  },
                  {
                    id: 'active',
                    label: `Active (${activeAccountCount})`,
                  },
                  {
                    id: 'inactive',
                    label: `Inactive (${inactiveAccountCount})`,
                  },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setAccountFilter(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                      accountFilter === tab.id
                        ? 'bg-[#E1EFE6] text-[#1D4B2C]'
                        : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <span className="inline-flex items-center rounded-full bg-[#F2F7F4] border border-[#DCE8E0] px-2.5 py-0.5 text-[11px] font-medium text-[#1D4B2C]">
                Scope: {activeScopeLabel}
              </span>
            </div>

            <div className="overflow-x-auto border border-gray-100 rounded-xl">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                    <th className="py-3 px-4">Student ID</th>
                    <th className="py-3 px-3">Student Name &amp; DWCC Gmail</th>
                    <th className="py-3 px-3 text-center">Program / Year</th>
                    <th className="py-3 px-3 text-center">Gender</th>
                    <th className="py-3 px-3 text-center">Portal Account</th>
                    <th className="py-3 px-3 text-right">Term Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {loadingRoster ? (
                    <tr>
                      <td
                        colSpan="7"
                        className="py-8 text-center text-gray-400"
                      >
                        Loading enrolled students for {activeScopeLabel}...
                      </td>
                    </tr>
                  ) : filteredRoster.length === 0 ? (
                    <tr>
                      <td
                        colSpan="7"
                        className="py-8 text-center text-gray-400"
                      >
                        No enrolled students match the current filter for{' '}
                        {activeScopeLabel}.
                      </td>
                    </tr>
                  ) : (
                    filteredRoster.map((student, index) => (
                      <tr
                        key={`${student.entryId ?? student.studentId}-${index}`}
                        className={`${
                          index % 2 === 1 ? 'bg-[#FAFDFB]/70' : 'bg-white'
                        } hover:bg-[#F2F7F4]/70 transition-colors`}
                      >
                        <td className="py-3 px-4 font-mono font-bold text-gray-900 whitespace-nowrap">
                          {student.studentId}
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-bold text-gray-900">
                            {student.fullName}
                          </p>
                          <p className="text-[11px] text-gray-500 font-mono">
                            {student.email || 'No DWCC Gmail recorded'}
                          </p>
                        </td>
                        <td className="py-3 px-3 text-gray-600 whitespace-nowrap text-center">
                          {student.programYear}
                        </td>
                        <td className="py-3 px-3 text-gray-600 whitespace-nowrap text-center">
                          {student.gender}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-center">
                          {student.isAccountActive ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF] text-[11px] font-semibold">
                              <UserCheck className="w-3 h-3" />
                              <span>{student.accountStatus}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200/80 text-[11px] font-semibold">
                              <UserX className="w-3 h-3" />
                              <span>{student.accountStatus}</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          {student.inMasterlist ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F2F7F4] text-[#1D4B2C] text-[11px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Enrolled</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-gray-100 text-gray-600 text-[11px] font-semibold">
                              <span>Account Only</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {student.inMasterlist && student.entryId ? (
                            <button
                              type="button"
                              disabled={!isAcademicYearActive}
                              onClick={() => openEditStudentModal(student)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-200 bg-white hover:border-[#1D4B2C] hover:text-[#1D4B2C] text-[11px] font-semibold text-gray-700 transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-gray-300">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* SECTION 3: UPLOAD HISTORY */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div>
            <h2 className="text-base font-bold text-gray-900">Upload History</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Review previous active and inactive imports and click any upload to load its entries in the roster table.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="text-[11px] text-gray-400 tabular-nums">
              {filteredHistory.length} uploads in {activeScopeLabel}
            </span>
            {selectedMasterlistId && (
              <button
                type="button"
                onClick={() => {
                  setSelectedMasterlistId(null);
                  setViewedBatchMeta(null);
                }}
                className="text-xs font-semibold text-[#1D4B2C] hover:underline self-start sm:self-auto cursor-pointer"
              >
                Return to active roster
              </button>
            )}
          </div>

          <div className="overflow-x-auto border border-gray-100 rounded-xl">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                  <th className="py-3 px-4">File Name</th>
                  <th className="py-3 px-3">Upload Date</th>
                  <th className="py-3 px-3">Total Student Rows Parsed</th>
                  <th className="py-3 px-4 text-right">
                    Verification Match Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {loadingHistory ? (
                  <tr>
                    <td colSpan="4" className="py-8 text-center text-gray-400">
                      Loading upload history...
                    </td>
                  </tr>
                ) : filteredHistory.length === 0 ? (
                  <tr>
                    <td colSpan="4" className="py-8 text-center text-gray-400">
                      No masterlist uploads recorded for {activeScopeLabel}.
                    </td>
                  </tr>
                ) : (
                  filteredHistory.map((row, idx) => {
                    const isSelected = selectedMasterlistId === row.id;
                    return (
                      <tr
                        key={row.id}
                        onClick={() => setSelectedMasterlistId(row.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#E1EFE6]/60'
                            : idx % 2 === 1
                              ? 'bg-[#FAFDFB]/70 hover:bg-[#F2F7F4]/70'
                              : 'bg-white hover:bg-[#F2F7F4]/70'
                        }`}
                      >
                        <td className="py-3.5 px-4">
                          <div className="flex items-start gap-2.5">
                            <FileSpreadsheet className="w-4 h-4 text-gray-400 mt-0.5 shrink-0" />
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="font-bold text-gray-900">
                                  {row.fileName}
                                </p>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                    row.isActive
                                      ? 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]'
                                      : 'bg-gray-100 text-gray-600'
                                  }`}
                                >
                                  {row.isActive ? 'Active' : 'Inactive'}
                                </span>
                              </div>
                              <p
                                className={`text-[11px] mt-0.5 ${
                                  row.isWarningSubtitle
                                    ? 'text-amber-700 font-medium'
                                    : 'text-gray-400'
                                }`}
                              >
                                {row.subtitle}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-gray-500 whitespace-nowrap tabular-nums">
                          {row.uploadDate}
                        </td>
                        <td className="py-3.5 px-3 font-bold text-gray-900 tabular-nums">
                          {row.rowsParsed.toLocaleString()}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          {row.status === 'Matched' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF] text-[11px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Matched</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200/80 text-[11px] font-semibold">
                              <AlertTriangle className="w-3 h-3" />
                              <span>Pending Sign-Ups</span>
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

          <div className="pt-2 border-t border-gray-100 flex items-center gap-2 text-[11px] text-gray-400">
            <Info className="w-3.5 h-3.5 shrink-0" />
            <span>
              Click any upload row (active or inactive) to inspect its saved entries in the roster table above.
            </span>
          </div>
        </section>
      </div>

      {/* EDIT STUDENT MASTERLIST ENTRY MODAL */}
      {editingStudent && isAcademicYearActive && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-gray-200 max-w-lg w-full p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-4">
              <div>
                <h3 className="text-base font-bold text-gray-900">
                  Edit Student Masterlist Entry
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Update student details for{' '}
                  <span className="font-mono font-semibold text-gray-800">
                    {editingStudent.studentId}
                  </span>
                  .
                </p>
              </div>
              <button
                type="button"
                onClick={closeEditStudentModal}
                disabled={savingEdit}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editErrors.length > 0 && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 space-y-1">
                {editErrors.map((errMsg, idx) => (
                  <p key={idx}>{errMsg}</p>
                ))}
              </div>
            )}

            <form onSubmit={handleSaveEditedStudent} className="space-y-3.5">
              <div>
                <label
                  htmlFor="edit-student-id"
                  className="block text-[11px] font-semibold text-gray-700 mb-1"
                >
                  Student I.D. No.
                </label>
                <input
                  id="edit-student-id"
                  type="text"
                  value={editForm.studentId}
                  onChange={(e) =>
                    setEditForm((prev) => ({
                      ...prev,
                      studentId: e.target.value,
                    }))
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-200 text-xs font-mono text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-student-name"
                  className="block text-[11px] font-semibold text-gray-700 mb-1"
                >
                  Full Name (Lastname, firstname secondname [middle name])
                </label>
                <input
                  id="edit-student-name"
                  type="text"
                  value={editForm.fullName}
                  onChange={(e) =>
                    setEditForm((prev) => ({
                      ...prev,
                      fullName: e.target.value,
                    }))
                  }
                  placeholder="Dela Cruz, Juan Miguel Santos"
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-student-email"
                  className="block text-[11px] font-semibold text-gray-700 mb-1"
                >
                  DWCC Gmail (@dwcc.edu.ph)
                </label>
                <input
                  id="edit-student-email"
                  type="email"
                  value={editForm.email}
                  onChange={(e) =>
                    setEditForm((prev) => ({
                      ...prev,
                      email: e.target.value,
                    }))
                  }
                  placeholder="j.delacruz@dwcc.edu.ph"
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-200 text-xs font-mono text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="edit-student-course"
                    className="block text-[11px] font-semibold text-gray-700 mb-1"
                  >
                    Course
                  </label>
                  <input
                    id="edit-student-course"
                    type="text"
                    value={editForm.course}
                    onChange={(e) =>
                      setEditForm((prev) => ({
                        ...prev,
                        course: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="edit-student-year"
                    className="block text-[11px] font-semibold text-gray-700 mb-1"
                  >
                    Year Level
                  </label>
                  <input
                    id="edit-student-year"
                    type="text"
                    value={editForm.yearLevel}
                    onChange={(e) =>
                      setEditForm((prev) => ({
                        ...prev,
                        yearLevel: e.target.value,
                      }))
                    }
                    placeholder="1st Year"
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="edit-student-gender"
                    className="block text-[11px] font-semibold text-gray-700 mb-1"
                  >
                    Gender
                  </label>
                  <select
                    id="edit-student-gender"
                    value={editForm.gender}
                    onChange={(e) =>
                      setEditForm((prev) => ({
                        ...prev,
                        gender: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={closeEditStudentModal}
                  disabled={savingEdit}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit || !isAcademicYearActive}
                  className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                >
                  {savingEdit ? 'Saving Changes...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PREVIEW PARSED ROWS MODAL */}
      {showPreviewModal && selectedFile && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-gray-200 max-w-5xl w-full p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-4">
              <div>
                <h3 className="text-base font-bold text-gray-900">
                  Preview Parsed Roster Rows
                </h3>
                <p className="text-xs text-gray-500 mt-0.5 tabular-nums">
                  {selectedFile.name} · {activeScopeLabel} ·{' '}
                  {validParsedRows.length} valid · {invalidParsedRows.length}{' '}
                  with errors
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPreviewModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {invalidParsedRows.length > 0 && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                Please fix {invalidParsedRows.length} row(s) with missing/null fields, invalid Name format (Lastname, firstname secondname [middle name]), invalid Gender, or invalid DWCC Gmail before saving.
              </div>
            )}

            <div className="max-h-80 overflow-y-auto border border-gray-100 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-500 border-b border-gray-100">
                  <tr>
                    <th className="py-2.5 px-3">Row</th>
                    <th className="py-2.5 px-3">Student ID</th>
                    <th className="py-2.5 px-3">
                      Full Name (Last, First [Middle])
                    </th>
                    <th className="py-2.5 px-3">DWCC Gmail</th>
                    <th className="py-2.5 px-3">Program / Year</th>
                    <th className="py-2.5 px-3">Gender</th>
                    <th className="py-2.5 px-3 text-right">Validation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {parsedRows.map((r, i) => {
                    const hasErr = r.errors && r.errors.length > 0;
                    return (
                      <tr
                        key={`${r.studentId}-${r.rowNumber}-${i}`}
                        className={hasErr ? 'bg-red-50/50' : ''}
                      >
                        <td className="py-2.5 px-3 text-gray-400 font-mono tabular-nums">
                          {r.rowNumber}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-semibold text-gray-900">
                          {r.studentId || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-gray-800">
                          {r.fullName || '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-gray-600">
                          {r.email || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-gray-500">
                          {[r.program, r.yearLevel].filter(Boolean).join(' - ') ||
                            '—'}
                        </td>
                        <td className="py-2.5 px-3 text-gray-700">
                          {r.gender || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {hasErr ? (
                            <span className="inline-block text-left px-2 py-1 rounded bg-red-100 text-red-800 text-[11px] font-medium">
                              {r.errors.join(' ')}
                            </span>
                          ) : r.isAccountActive ? (
                            <span className="px-2.5 py-0.5 rounded-full bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                              Valid · Active
                            </span>
                          ) : (
                            <span className="px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200/80 text-[11px] font-semibold">
                              Valid · {r.accountStatus || 'Inactive'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowPreviewModal(false)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                disabled={
                  !isAcademicYearActive ||
                  invalidParsedRows.length > 0 ||
                  validParsedRows.length === 0
                }
                onClick={async () => {
                  setShowPreviewModal(false);
                  await handleSaveMasterlist();
                }}
                className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
              >
                Confirm &amp; Save Roster
              </button>
            </div>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}