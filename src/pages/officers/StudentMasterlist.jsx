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

function normalizeSemester(sem = '') {
  return String(sem || '').trim();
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

function readSharedActiveSchoolYear() {
  try {
    return normalizeSchoolYear(localStorage.getItem(SHARED_ACTIVE_SY_KEY) || '');
  } catch {
    return '';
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
 * - Single comma separating Lastname from First Name(s) (and optional Middle Name)
 * - No comma between first name(s) and middle name
 * - Lastname can be one or more words (e.g., "Dela Cruz")
 * - First name can be single or multiple words (e.g., "Juan Miguel" or "Ma. Theresa")
 * - Middle name is optional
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
  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);

  // Academic term options and active top selection
  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [activeAcademicYear, setActiveAcademicYear] = useState(() =>
    readSharedActiveSchoolYear()
  );
  const [activeTermSemester, setActiveTermSemester] = useState('');
  const [schoolYearOptions, setSchoolYearOptions] = useState(() =>
    readSharedSchoolYears()
  );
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

  // Search, Filter & Verify State
  const [searchQuery, setSearchQuery] = useState('');
  const [accountFilter, setAccountFilter] = useState('all'); // 'all' | 'has_account' | 'no_account'
  const [verifications, setVerifications] = useState([]);

  const activeSchoolYear = useMemo(
    () =>
      String(schoolYear || '').trim().toLowerCase() === 'all'
        ? ''
        : normalizeSchoolYear(schoolYear),
    [schoolYear]
  );

  const activeSemester = useMemo(
    () =>
      String(semester || '').trim().toLowerCase() === 'all'
        ? ''
        : normalizeSemester(semester),
    [semester]
  );

  const hasTermFilter = Boolean(activeSchoolYear || activeSemester);

  const activeOnlySchoolYearOptions = useMemo(() => {
    const activeSY = normalizeSchoolYear(
      activeAcademicYear || readSharedActiveSchoolYear()
    );
    return activeSY ? [activeSY] : [];
  }, [activeAcademicYear]);

  const activeOnlySemesterOptions = useMemo(() => {
    const activeSem = normalizeSemester(activeTermSemester);
    return activeSem ? [activeSem] : [];
  }, [activeTermSemester]);

  const handleSchoolYearChange = useCallback((val) => {
    userSelectedSYRef.current = true;
    setSelectedMasterlistId(null);
    setViewedBatchMeta(null);
    setSchoolYear(normalizeSchoolYear(val));
    setAccountFilter('all');
    setVerifications([]);
  }, []);

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    setSelectedMasterlistId(null);
    setViewedBatchMeta(null);
    setSemester(normalizeSemester(val));
    setAccountFilter('all');
    setVerifications([]);
  }, []);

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
          ? termData.semesters.map(normalizeSemester).filter(Boolean)
          : [];
        const resolvedActiveSY = normalizeSchoolYear(
          termData.activeSchoolYear ||
            termData.active_school_year ||
            readSharedActiveSchoolYear() ||
            years[0] ||
            ''
        );
        const resolvedActiveSem = normalizeSemester(
          termData.activeSemester ||
            termData.active_semester ||
            sems[0] ||
            DEFAULT_SEMESTERS[0] ||
            ''
        );

        if (!active) return;
        if (resolvedActiveSY) {
          setActiveAcademicYear(resolvedActiveSY);
        }
        if (resolvedActiveSem) {
          setActiveTermSemester(resolvedActiveSem);
        }

        setSchoolYearOptions((prev) =>
          Array.from(
            new Set([
              ...(resolvedActiveSY ? [resolvedActiveSY] : []),
              ...years,
              ...prev,
              ...readSharedSchoolYears(),
            ])
          ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        );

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

        if (!userSelectedSYRef.current && resolvedActiveSY) {
          setSchoolYear((prev) => prev || resolvedActiveSY);
        }

        if (!userSelectedSemRef.current && resolvedActiveSem) {
          setSemester((prev) => prev || resolvedActiveSem);
        }
      } catch {
        if (!active) return;
        const fallbackActiveSY = readSharedActiveSchoolYear();
        if (fallbackActiveSY) setActiveAcademicYear(fallbackActiveSY);
        setSchoolYearOptions((prev) =>
          Array.from(new Set([...prev, ...readSharedSchoolYears()])).sort(
            (a, b) => b.localeCompare(a, undefined, { numeric: true })
          )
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

  useEffect(() => {
    if (activeOnlySchoolYearOptions.length === 1) {
      const onlyActiveSY = activeOnlySchoolYearOptions[0];
      if (!userSelectedSYRef.current && !schoolYear) {
        setSchoolYear(onlyActiveSY);
      }
    }
  }, [activeOnlySchoolYearOptions, schoolYear]);

  useEffect(() => {
    if (activeOnlySemesterOptions.length === 1) {
      const onlyActiveSem = activeOnlySemesterOptions[0];
      if (!userSelectedSemRef.current && !semester) {
        setSemester(onlyActiveSem);
      }
    }
  }, [activeOnlySemesterOptions, semester]);

  // 1. Fetch Student Users + masterlist_entries (active/term roster including inactive, or selected batch)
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

      const rawPayload = await callProxy('getOfficerMasterlistRoster', {
        departmentId: profile.department_id,
        department_id: profile.department_id,
        masterlistId: isViewingSpecificBatch ? selectedMasterlistId : undefined,
        masterlist_id: isViewingSpecificBatch ? selectedMasterlistId : undefined,
        rosterScope: includeAllBatchesForTerm ? 'all' : 'active',
        includeInactive: includeAllBatchesForTerm ? true : undefined,
        schoolYear: isViewingSpecificBatch ? undefined : activeSchoolYear || undefined,
        school_year: isViewingSpecificBatch ? undefined : activeSchoolYear || undefined,
        semester: isViewingSpecificBatch ? undefined : activeSemester || undefined,
      });
      const data = rawPayload?.data || rawPayload || {};

      const serverActiveSY = normalizeSchoolYear(
        data?.activeSchoolYear || data?.active_school_year || ''
      );
      if (serverActiveSY) {
        setActiveAcademicYear(serverActiveSY);
      }

      const serverActiveSem = normalizeSemester(
        data?.activeSemester || data?.active_semester || ''
      );
      if (serverActiveSem) {
        setActiveTermSemester(serverActiveSem);
      }

      if (
        Array.isArray(data?.availableSchoolYears) &&
        data.availableSchoolYears.length > 0
      ) {
        setSchoolYearOptions((prev) =>
          Array.from(
            new Set([
              ...prev,
              ...data.availableSchoolYears
                .map(normalizeSchoolYear)
                .filter(Boolean),
            ])
          ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        );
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
        const cachedBatch = uploadHistory.find(
          (h) => String(h.id) === String(selectedMasterlistId)
        );
        if (Array.isArray(cachedBatch?.entries) && cachedBatch.entries.length > 0) {
          entriesData = cachedBatch.entries;
        }
      }

      // Sort active batch entries ahead of inactive batch entries when merging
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
    uploadHistory,
  ]);

  // 2. Fetch Upload History scoped to All Terms or Selected SY / Semester
  const fetchUploadHistory = useCallback(async () => {
    if (!profile?.department_id) {
      setLoadingHistory(false);
      return;
    }
    setLoadingHistory(true);

    try {
      const rawPayload = await callProxy('getOfficerMasterlistHistory', {
        departmentId: profile.department_id,
        department_id: profile.department_id,
        schoolYear: activeSchoolYear || undefined,
        school_year: activeSchoolYear || undefined,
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

      const registeredStudentIds = new Set(
        usersData
          .filter((u) => {
            const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
            const roleName = String(roleObj?.role_name || '').toLowerCase();
            return !roleName.includes('adviser') && !roleName.includes('admin');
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

        const withoutAccountCount = studentEntries.filter((e) => {
          const id = String(e.dwcc_id_number || e.student_number || '')
            .trim()
            .toLowerCase();
          return !registeredStudentIds.has(id);
        }).length;

        const dt = new Date(row.uploaded_at);

        return {
          id: row.masterlist_id,
          fileName: row.file_name,
          isActive: Boolean(row.is_active),
          subtitle:
            withoutAccountCount > 0
              ? `${withoutAccountCount} ${
                  withoutAccountCount === 1 ? 'student has' : 'students have'
                } not created an account yet`
              : row.is_active || index === 0
                ? 'Active roster · All accounts registered'
                : 'Inactive / Previous version',
          isWarningSubtitle: withoutAccountCount > 0,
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
          status: withoutAccountCount > 0 ? 'Unmatched' : 'Matched',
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

  const combinedSchoolYearOptions = useMemo(() => {
    const derivedFromHistory = uploadHistory
      .map((h) => normalizeSchoolYear(h.schoolYear))
      .filter(Boolean);
    return Array.from(
      new Set([
        ...schoolYearOptions.map(normalizeSchoolYear).filter(Boolean),
        ...derivedFromHistory,
        ...readSharedSchoolYears(),
      ])
    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [schoolYearOptions, uploadHistory]);

  const headerSemesterOptions = useMemo(() => {
    const derivedFromHistory = uploadHistory
      .map((h) => normalizeSemester(h.semester))
      .filter(Boolean);
    return Array.from(
      new Set(
        [
          ...DEFAULT_SEMESTERS,
          ...semesterOptions.map(normalizeSemester).filter(Boolean),
          ...derivedFromHistory,
        ].filter(Boolean)
      )
    );
  }, [semesterOptions, uploadHistory]);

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

      const resolvedGender =
        normalizeGender(entry.gender || matchedUser?.gender || '') ||
        String(entry.gender || matchedUser?.gender || '').trim() ||
        '—';

      merged.push({
        studentId: entry.student_number,
        fullName: entry.full_name || getUserDisplayName(matchedUser),
        programYear:
          entry.course_and_year ||
          profile?.departments?.department_code ||
          'Enrolled',
        gender: resolvedGender,
        email: entry.email || matchedUser?.email || null,
        hasAccount: Boolean(matchedUser),
        gmailVerified:
          gmailMatches && isValidDwccGmail(entry.email || matchedUser?.email || ''),
        accountStatus: matchedUser?.account_status || 'No Account Yet',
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
          merged.push({
            studentId: u.dwcc_id_number,
            fullName: getUserDisplayName(u),
            programYear: deptObj?.department_code || 'Student Account',
            gender:
              normalizeGender(u.gender || '') ||
              String(u.gender || '').trim() ||
              '—',
            email: u.email,
            hasAccount: true,
            gmailVerified: isValidDwccGmail(uEmail),
            accountStatus: u.account_status,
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

  const withAccountCount = combinedEnrolledStudents.filter(
    (s) => s.hasAccount
  ).length;
  const withoutAccountCount = combinedEnrolledStudents.filter(
    (s) => !s.hasAccount
  ).length;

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
      if (accountFilter === 'has_account' && !student.hasAccount) return false;
      if (accountFilter === 'no_account' && student.hasAccount) return false;

      if (!q) return true;
      return (
        String(student.studentId || '').toLowerCase().includes(q) ||
        String(student.fullName || '').toLowerCase().includes(q) ||
        String(student.email || '').toLowerCase().includes(q) ||
        String(student.programYear || '').toLowerCase().includes(q) ||
        String(student.gender || '').toLowerCase().includes(q)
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
      : 'All School Years';
    const semText = activeSemester ? activeSemester : 'All Semesters';
    return `${syText} · ${semText}`;
  }, [selectedMasterlistId, viewedBatchMeta, activeSchoolYear, activeSemester]);

  const handleDownloadTemplate = () => {
    const deptCode = profile?.departments?.department_code || 'DEPT';
    const csvContent = [
      'I.D. No.,Name,DWCC Gmail,Course,Year Level,Gender',
      `2026-0001,"Dela Cruz, Juan Miguel Santos",j.delacruz@dwcc.edu.ph,${deptCode},1st Year,Male`,
      `2026-0002,"Dela Cruz, Maria Clara",m.delacruz@dwcc.edu.ph,${deptCode},1st Year,Female`,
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

        const knownIds = new Set(
          studentUsers.map((s) =>
            String(s.dwcc_id_number || '').trim().toLowerCase()
          )
        );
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

            return {
              rowNumber,
              studentId: cleanId,
              fullName: validation.formattedName,
              email: cleanEmail,
              program: cleanProg,
              yearLevel: cleanYear,
              gender: validation.normalizedGender,
              errors: validation.issues,
              hasAccount: knownIds.has(cleanId.toLowerCase()),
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
          const rowErrors = [];
          if (!nameCheck.valid) rowErrors.push(nameCheck.error);
          if (!isValidDwccGmail(uEmail)) {
            rowErrors.push(
              'Missing or non-DWCC Gmail account (@dwcc.edu.ph required).'
            );
          }
          if (!normGender) {
            rowErrors.push('Missing or invalid Gender (Male or Female required).');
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
            hasAccount: true,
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
    const file = e.dataTransfer.files?.[0];
    processIncomingFile(file);
  };

  const handleSaveMasterlist = async () => {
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
      const noAccountCount = validParsedRows.filter((r) => !r.hasAccount).length;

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
          verification_status: r.hasAccount ? 'Matched' : 'Pending',
          verificationStatus: r.hasAccount ? 'Matched' : 'Pending',
        })),
      });

      setSelectedFile(null);
      setParsedRows([]);
      setSelectedMasterlistId(null);
      setViewedBatchMeta(null);
      setUploadBanner({
        type: 'success',
        text: `Saved ${selectedFile.name} (${totalRows} students with verified DWCC Gmail: ${
          totalRows - noAccountCount
        } with accounts, ${noAccountCount} ready for DWCC Gmail sign-up verification).`,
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
            match.hasAccount
              ? `Account Active (${match.accountStatus})`
              : 'In Masterlist · Awaiting DWCC Gmail Sign-Up'
          }`,
          note: match.inMasterlist
            ? `Enrolled (${activeScopeLabel})`
            : 'Registered account (not in uploaded CSV)',
          status: 'eligible',
          hasAccount: match.hasAccount,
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
          hasAccount: false,
        },
        ...prev.slice(0, 3),
      ]);
    }
  };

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
          value={normalizeSemester(semester)}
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
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold tracking-wider uppercase text-gray-400">
              STUDENT MANAGEMENT / MASTERLIST
            </p>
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
              onClick={() => navigate('/officers/masterlist/rfid-registration')}
              className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold shadow-2xs transition-colors"
            >
              <CreditCard className="w-4 h-4" />
              <span>Register Student RFID</span>
            </button>

            <div className="inline-flex items-center gap-3 px-4 py-3 rounded-2xl bg-[#E1EFE6]/75 border border-[#C6DFCF]">
              <div className="w-7 h-7 rounded-full bg-[#1D4B2C]/10 text-[#1D4B2C] flex items-center justify-center">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs font-bold text-[#1D4B2C] leading-tight">
                  {loadingRoster
                    ? 'Loading roster...'
                    : `${combinedEnrolledStudents.length.toLocaleString()} enrolled students`}
                </p>
                <p className="text-[11px] text-[#1D4B2C]/80 mt-0.5">
                  {withAccountCount} with account · {withoutAccountCount} without account
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 1: IMPORT CSV / EXCEL FILE */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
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
              className="text-xs font-semibold text-[#1D4B2C] hover:underline shrink-0"
            >
              Download template
            </button>
          </div>

          {uploadBanner && (
            <div
              className={`p-3 rounded-xl border text-xs font-medium ${
                uploadBanner.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-[#F2F7F4] border-[#C6DFCF] text-[#1D4B2C]'
              }`}
            >
              {uploadBanner.text}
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
                    activeOnlySchoolYearOptions.length === 0
                      ? 'No active academic year'
                      : `${formatDisplaySY(activeOnlySchoolYearOptions[0])} (Active)`
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-gray-50 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 disabled:cursor-not-allowed disabled:opacity-90"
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
                    activeOnlySemesterOptions.length === 0
                      ? 'No active semester'
                      : `${activeOnlySemesterOptions[0]} (Active)`
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-gray-50 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 disabled:cursor-not-allowed disabled:opacity-90"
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
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`rounded-2xl border-2 border-dashed px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 cursor-pointer transition-colors ${
              isDragging
                ? 'border-[#1D4B2C] bg-[#E1EFE6]/50'
                : 'border-gray-200 bg-[#FAFDFB] hover:border-[#1D4B2C]/50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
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
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              className="px-4 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 shadow-2xs shrink-0"
            >
              Browse files
            </button>
          </div>

          {selectedFile && (
            <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#F7FAF8] border border-gray-200/80">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileSpreadsheet className="w-4 h-4 text-[#1D4B2C] shrink-0" />
                <span className="text-xs font-semibold text-gray-900 truncate">
                  {selectedFile.name}
                </span>
              </div>

              <div className="flex items-center gap-4 shrink-0">
                <span className="text-[11px] text-gray-400 hidden sm:inline">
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
                  className="text-gray-400 hover:text-gray-700 p-1"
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
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 transition-colors"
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
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-40"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Preview Parsed Rows</span>
              </button>

              <button
                type="button"
                disabled={
                  !selectedFile ||
                  savingRoster ||
                  validParsedRows.length === 0 ||
                  invalidParsedRows.length > 0
                }
                onClick={handleSaveMasterlist}
                className="px-5 py-2.5 rounded-xl bg-[#E5EAE7] hover:bg-[#1D4B2C] hover:text-white text-gray-700 text-xs font-semibold transition-colors disabled:opacity-40"
              >
                {savingRoster ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </section>

        {/* SECTION 2: SEARCH & VERIFY ROSTER + MASTERLIST ENTRIES */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Search &amp; Verify Roster
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Confirm enrollment, official DWCC Gmail sign-up eligibility, and walk-in check-ins.
              </p>
            </div>
            <div className="w-8 h-8 rounded-lg bg-[#F2F7F4] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
          </div>

          {selectedMasterlistId && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-amber-50/80 border border-amber-200/80 text-xs">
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
                className="text-xs font-semibold text-[#1D4B2C] hover:underline shrink-0"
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
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-40 shrink-0"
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
                  className="text-gray-400 hover:text-gray-600"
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
                          ? 'bg-[#F7FAF8] border-gray-200/80'
                          : 'bg-red-50/40 border-red-200/70'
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
                          <p className="text-[11px] text-gray-400 truncate">
                            {item.meta}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                        <span className="text-[11px] text-gray-400">
                          {item.note}
                        </span>
                        {isEligible ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Eligible</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-100/80 text-red-700 text-[11px] font-semibold">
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
                    id: 'has_account',
                    label: `Has Account (${withAccountCount})`,
                  },
                  {
                    id: 'no_account',
                    label: `No Account Yet (${withoutAccountCount})`,
                  },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setAccountFilter(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      accountFilter === tab.id
                        ? 'bg-[#E1EFE6] text-[#1D4B2C]'
                        : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <span className="text-[11px] text-gray-400">
                Roster scope · {activeScopeLabel}
              </span>
            </div>

            <div className="overflow-x-auto border border-gray-100 rounded-xl">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F7FAF8] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                    <th className="py-3 px-4">Student ID</th>
                    <th className="py-3 px-3">Student Name &amp; DWCC Gmail</th>
                    <th className="py-3 px-3 text-center">Program / Year</th>
                    <th className="py-3 px-3 text-center">Gender</th>
                    <th className="py-3 px-3 text-center">Portal Account</th>
                    <th className="py-3 px-4 text-right">Term Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {loadingRoster ? (
                    <tr>
                      <td
                        colSpan="6"
                        className="py-8 text-center text-gray-400"
                      >
                        Loading enrolled students for {activeScopeLabel}...
                      </td>
                    </tr>
                  ) : filteredRoster.length === 0 ? (
                    <tr>
                      <td
                        colSpan="6"
                        className="py-8 text-center text-gray-400"
                      >
                        No enrolled students match the current filter for{' '}
                        {activeScopeLabel}.
                      </td>
                    </tr>
                  ) : (
                    filteredRoster.map((student, index) => (
                      <tr
                        key={`${student.studentId}-${index}`}
                        className="hover:bg-[#F7FAF8] transition-colors"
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
                          {student.hasAccount ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                              <UserCheck className="w-3 h-3" />
                              <span>Has Account ({student.accountStatus})</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200/80 text-[11px] font-semibold">
                              <UserX className="w-3 h-3" />
                              <span>No Account Yet</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {student.inMasterlist ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#F2F7F4] text-[#1D4B2C] text-[11px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Enrolled</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-gray-100 text-gray-600 text-[11px] font-semibold">
                              <span>Account Only</span>
                            </span>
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
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
          <div>
            <h2 className="text-base font-bold text-gray-900">Upload History</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Review previous active and inactive imports and click any upload to load its entries in the roster table.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="text-[11px] text-gray-400">
              {filteredHistory.length} uploads in {activeScopeLabel}
            </span>
            {selectedMasterlistId && (
              <button
                type="button"
                onClick={() => {
                  setSelectedMasterlistId(null);
                  setViewedBatchMeta(null);
                }}
                className="text-xs font-semibold text-[#1D4B2C] hover:underline self-start sm:self-auto"
              >
                Return to active roster
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                  <th className="py-3 pr-4">File Name</th>
                  <th className="py-3 px-3">Upload Date</th>
                  <th className="py-3 px-3">Total Student Rows Parsed</th>
                  <th className="py-3 pl-3 text-right">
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
                  filteredHistory.map((row) => {
                    const isSelected = selectedMasterlistId === row.id;
                    return (
                      <tr
                        key={row.id}
                        onClick={() => setSelectedMasterlistId(row.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#E1EFE6]/55'
                            : 'hover:bg-[#F7FAF8]'
                        }`}
                      >
                        <td className="py-3.5 pr-4">
                          <div className="flex items-start gap-2.5">
                            <FileSpreadsheet className="w-4 h-4 text-gray-400 mt-0.5 shrink-0" />
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="font-bold text-gray-900">
                                  {row.fileName}
                                </p>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                    row.isActive
                                      ? 'bg-[#E1EFE6] text-[#1D4B2C]'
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
                        <td className="py-3.5 px-3 text-gray-500 whitespace-nowrap">
                          {row.uploadDate}
                        </td>
                        <td className="py-3.5 px-3 font-bold text-gray-900">
                          {row.rowsParsed.toLocaleString()}
                        </td>
                        <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                          {row.status === 'Matched' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Matched</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200/80 text-[11px] font-semibold">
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

      {/* PREVIEW PARSED ROWS MODAL */}
      {showPreviewModal && selectedFile && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-gray-200 max-w-5xl w-full p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-4">
              <div>
                <h3 className="text-base font-bold text-gray-900">
                  Preview Parsed Roster Rows
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {selectedFile.name} · {activeScopeLabel} ·{' '}
                  {validParsedRows.length} valid · {invalidParsedRows.length}{' '}
                  with errors
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPreviewModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700"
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
                <thead className="bg-[#F7FAF8] text-[10px] font-bold uppercase tracking-wider text-gray-500 border-b border-gray-100">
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
                        <td className="py-2.5 px-3 text-gray-400 font-mono">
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
                          ) : r.hasAccount ? (
                            <span className="px-2 py-0.5 rounded bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                              Valid · Has Account
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-[#F2F7F4] text-[#1D4B2C] text-[11px] font-semibold">
                              Valid · Awaiting Sign-Up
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
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Close
              </button>
              <button
                type="button"
                disabled={
                  invalidParsedRows.length > 0 || validParsedRows.length === 0
                }
                onClick={async () => {
                  setShowPreviewModal(false);
                  await handleSaveMasterlist();
                }}
                className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-40"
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