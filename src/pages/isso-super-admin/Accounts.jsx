import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutGrid,
  Users,
  FileCheck2,
  Database,
  ShieldAlert,
  Plus,
  Search,
  X,
  Pencil,
  UserX,
  UserCheck,
  Ban,
  Trash2,
  Loader2,
  RefreshCw,
  KeyRound,
  CalendarPlus,
  CalendarOff,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Building2,
  Check,
  AlertTriangle,
  Eye,
  EyeOff,
  RotateCcw,
  CheckCircle2,
  Info,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const ISSO_NAV_ITEMS = [
  { label: 'Overview', to: '/isso/overview', icon: LayoutGrid },
  { label: 'Account Management', to: '/isso/accounts', icon: Users },
  { label: 'Alumni Petitions', to: '/isso/petitions', icon: FileCheck2 },
  { label: '5-Yr Data Retention', to: '/isso/retention', icon: Database },
  { label: 'Audit Logs', to: '/isso/audit-logs', icon: ShieldAlert },
];

const PAGE_SIZE = 9;
const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const SHARED_ACTIVE_SEM_KEY = 'omnevent_shared_active_sem_v1';
const SEMESTER_OPTIONS = ['1st Semester', '2nd Semester'];
const MAX_YEAR_LEVEL_OPTIONS = [1, 2, 3, 4, 5, 6];
const MIN_ACADEMIC_FROM_YEAR = 2025;
const MAX_ACADEMIC_FROM_YEAR = 2100;
const ONE_ACADEMIC_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

const EMPTY_FORM = {
  user_id: null,
  auth_user_id: null,
  dwcc_id_number: '',
  fullname: '',
  email: '',
  role_id: '',
  department_id: '',
  account_status: 'Active',
  rfid_tag_uid: '',
};

const normalizeSchoolYear = (sy) =>
  String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();

const formatDisplaySY = (sy = '') => {
  const clean = normalizeSchoolYear(sy);
  return clean.includes('-') ? clean.replace('-', ' – ') : clean;
};

function formatYearLevelLabel(level) {
  const num = Number(level);
  if (!num || Number.isNaN(num)) return '—';
  if (num === 1) return '1st Year';
  if (num === 2) return '2nd Year';
  if (num === 3) return '3rd Year';
  return `${num}th Year`;
}

function cleanRetiredEmailPrefix(email = '') {
  const trimmed = String(email || '').trim();
  const match = trimmed.match(/^retired\+\d+\.\d+\.(.+)$/i);
  return match ? match[1] : trimmed;
}

function readSharedActiveSchoolYear() {
  try {
    return normalizeSchoolYear(localStorage.getItem(SHARED_ACTIVE_SY_KEY) || '');
  } catch {
    return '';
  }
}

function readSharedActiveSemester() {
  try {
    const sem = String(localStorage.getItem(SHARED_ACTIVE_SEM_KEY) || '').trim();
    return SEMESTER_OPTIONS.includes(sem) ? sem : '';
  } catch {
    return '';
  }
}

function clearSharedActiveTerm() {
  try {
    localStorage.removeItem(SHARED_ACTIVE_SY_KEY);
    localStorage.removeItem(SHARED_ACTIVE_SEM_KEY);
  } catch {
    // Ignore storage errors
  }
}

function getSchoolYearFromTimestamp(ts) {
  if (!ts) return '';
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1; // 1–12
  return month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
}

function isStudentAccount(acc) {
  const roleName = String(acc?.role_name || '').toLowerCase();
  return (
    roleName.includes('student') &&
    !roleName.includes('officer') &&
    !roleName.includes('adviser') &&
    !roleName.includes('advisor') &&
    !roleName.includes('admin')
  );
}

function isInactiveForFullAcademicYear(acc, activeSchoolYear = '') {
  if (!acc || acc.account_status !== 'Inactive' || !isStudentAccount(acc)) {
    return false;
  }

  const refTimestamp =
    acc.inactivated_at || acc.updated_at || acc.created_at || null;
  if (refTimestamp) {
    const parsedMs = new Date(refTimestamp).getTime();
    if (!Number.isNaN(parsedMs) && Date.now() - parsedMs >= ONE_ACADEMIC_YEAR_MS) {
      return true;
    }
  }

  const activeSY = normalizeSchoolYear(activeSchoolYear);
  const accSY = normalizeSchoolYear(
    acc.school_year ||
      acc.academic_year ||
      getSchoolYearFromTimestamp(refTimestamp)
  );
  if (activeSY && accSY) {
    const activeStart = Number(activeSY.split('-')[0]);
    const accStart = Number(accSY.split('-')[0]);
    if (
      !Number.isNaN(activeStart) &&
      !Number.isNaN(accStart) &&
      activeStart - accStart >= 1
    ) {
      return true;
    }
  }

  return false;
}

function computeToYear(fromYearInput) {
  const cleaned = String(fromYearInput ?? '').replace(/\D/g, '').slice(0, 4);
  if (cleaned.length !== 4) return '';
  const startYear = Number(cleaned);
  if (Number.isNaN(startYear)) return '';
  return String(startYear + 1);
}

function validateFromToYears(fromInput, toInput) {
  const fromClean = String(fromInput ?? '').trim();
  const toClean = String(toInput ?? '').trim();

  if (!/^\d{4}$/.test(fromClean)) {
    return {
      valid: false,
      normalizedSY: '',
      error: 'Select a valid 4-digit "From" year from the calendar.',
    };
  }

  const startYear = Number(fromClean);
  if (
    startYear < MIN_ACADEMIC_FROM_YEAR ||
    startYear > MAX_ACADEMIC_FROM_YEAR
  ) {
    return {
      valid: false,
      normalizedSY: '',
      error: `"From" year must be ${MIN_ACADEMIC_FROM_YEAR} or later (up to ${MAX_ACADEMIC_FROM_YEAR}).`,
    };
  }

  const expectedTo = String(startYear + 1);
  if (toClean !== expectedTo) {
    return {
      valid: false,
      normalizedSY: '',
      error: `"To" year must be ${expectedTo} for "From" year ${startYear}.`,
    };
  }

  return {
    valid: true,
    normalizedSY: `${startYear}-${expectedTo}`,
    error: '',
  };
}

function parseAndValidateSchoolYear(rawInput = '') {
  const normalized = normalizeSchoolYear(rawInput);
  const match = normalized.match(/^(\d{4})-(\d{4})$/);
  if (!match) {
    return {
      valid: false,
      normalized: '',
      error: 'Enter the academic year in YYYY-YYYY format (e.g., 2026-2027).',
    };
  }

  const startYear = Number(match[1]);
  const endYear = Number(match[2]);

  if (
    startYear < MIN_ACADEMIC_FROM_YEAR ||
    startYear > MAX_ACADEMIC_FROM_YEAR ||
    endYear !== startYear + 1
  ) {
    return {
      valid: false,
      normalized: '',
      error: 'Invalid academic year range.',
    };
  }

  return {
    valid: true,
    normalized: `${startYear}-${endYear}`,
    error: '',
  };
}

function suggestNextFromYear(existingYears = []) {
  let maxStart = MIN_ACADEMIC_FROM_YEAR;
  (existingYears || []).forEach((yr) => {
    const clean = normalizeSchoolYear(yr);
    const match = clean.match(/^(\d{4})-(\d{4})$/);
    if (match) {
      const s = Number(match[1]);
      if (s >= maxStart) {
        maxStart = s + 1;
      }
    }
  });
  return String(Math.max(MIN_ACADEMIC_FROM_YEAR, maxStart));
}

function readStoredSchoolYears() {
  try {
    const raw = localStorage.getItem(SHARED_SY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((y) => parseAndValidateSchoolYear(y))
      .filter((r) => r.valid)
      .map((r) => r.normalized);
  } catch {
    return [];
  }
}

function writeStoredSchoolYears(years = []) {
  try {
    const clean = Array.from(
      new Set(
        (years || [])
          .map((y) => parseAndValidateSchoolYear(y))
          .filter((r) => r.valid)
          .map((r) => r.normalized)
      )
    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    localStorage.setItem(SHARED_SY_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage errors
  }
}

function isIssoSuperAdminRole(roleName = '') {
  const normalized = String(roleName || '').trim().toLowerCase();
  return (
    normalized === 'isso' ||
    normalized === 'admin' ||
    normalized === 'system admin' ||
    normalized === 'super admin' ||
    normalized.includes('isso')
  );
}

function getAutoIdConfigForRole(roleName = '') {
  if (isIssoSuperAdminRole(roleName)) return null;

  const normalized = String(roleName || '').trim().toLowerCase();

  if (normalized.includes('officer')) {
    return { prefix: 'OFF', requiresSchoolCode: true };
  }
  if (normalized.includes('adviser') || normalized.includes('advisor')) {
    return { prefix: 'ADV', requiresSchoolCode: true };
  }
  if (
    normalized.includes('admin personnel') ||
    normalized.includes('admin office') ||
    normalized === 'personnel'
  ) {
    return { prefix: 'ADM', requiresSchoolCode: false };
  }

  return null;
}

function generateNextDwccId(
  roleName = '',
  departmentCode = '',
  existingAccounts = []
) {
  const config = getAutoIdConfigForRole(roleName);
  if (!config) return '';

  const cleanSchoolCode = String(departmentCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

  const fullPrefix = config.requiresSchoolCode
    ? `${config.prefix}-${cleanSchoolCode || 'GEN'}`
    : config.prefix;

  let maxNum = 0;
  const escapedPrefix = fullPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`^${escapedPrefix}[-_]?(\\d+)$`, 'i');

  (existingAccounts || []).forEach((acc) => {
    const rawId = String(acc?.dwcc_id_number || '').trim();
    const match = rawId.match(regex);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!Number.isNaN(num) && num > maxNum) {
        maxNum = num;
      }
    }
  });

  const nextNum = String(maxNum + 1).padStart(3, '0');
  return `${fullPrefix}-${nextNum}`;
}

function getStatusBadgeStyle(status) {
  if (status === 'Closed') {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  if (status === 'Inactive') {
    return 'bg-gray-100 text-gray-600 border-gray-200';
  }
  if (status === 'Pending') {
    return 'bg-amber-50 text-amber-800 border-amber-200/80';
  }
  return 'bg-[#E1EFE6] text-[#1D4B2C] border-[#C6DFCF]';
}

export default function Accounts() {
  const { profile } = useAuth();

  const [accounts, setAccounts] = useState([]);
  const [roles, setRoles] = useState([]);
  const [departments, setDepartments] = useState([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [academicYearFilter, setAcademicYearFilter] = useState('ALL');
  const [onlyStaleInactiveStudents, setOnlyStaleInactiveStudents] =
    useState(false);
  const [currentPage, setCurrentPage] = useState(1);

  const [activeAcademicYear, setActiveAcademicYear] = useState(() =>
    readSharedActiveSchoolYear()
  );
  const [activeSemester, setActiveSemester] = useState(() =>
    readSharedActiveSemester()
  );

  const [loading, setLoading] = useState(true);
  const [submittingForm, setSubmittingForm] = useState(false);
  const [togglingUserId, setTogglingUserId] = useState(null);
  const [closingStaleUserId, setClosingStaleUserId] = useState(null);
  const [closingUserId, setClosingUserId] = useState(null);
  const [banner, setBanner] = useState(null);
  const [syncedTimeLabel, setSyncedTimeLabel] = useState('');
  const [notifRefreshKey] = useState(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState('create'); // 'create' | 'edit'
  const [formState, setFormState] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');

  // Collapsible Change Password state & visibility toggles
  const [showPasswordFields, setShowPasswordFields] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Status confirmation modal state
  const [statusModalTarget, setStatusModalTarget] = useState(null);

  // Close Account confirmation modal state
  const [closeAccountTarget, setCloseAccountTarget] = useState(null);

  // Deactivate Term confirmation modal state
  const [deactivateTermModalOpen, setDeactivateTermModalOpen] = useState(false);
  const [deactivatingTerm, setDeactivatingTerm] = useState(false);

  const hasLoadedOnceRef = useRef(false);
  const fetchSeqRef = useRef(0);

  // Manage Departments modal state (Create, Edit, Delete)
  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [savingDept, setSavingDept] = useState(false);
  const [deptError, setDeptError] = useState('');
  const [deptSuccessMsg, setDeptSuccessMsg] = useState('');
  const [newDeptForm, setNewDeptForm] = useState({
    department_code: '',
    department_name: '',
    max_year_level: 4,
  });
  const [editingDeptId, setEditingDeptId] = useState(null);
  const [editDeptForm, setEditDeptForm] = useState({
    department_code: '',
    department_name: '',
    max_year_level: 4,
  });
  const [updatingDeptId, setUpdatingDeptId] = useState(null);
  const [deletingDeptId, setDeletingDeptId] = useState(null);
  const [confirmDeleteDeptId, setConfirmDeleteDeptId] = useState(null);

  // Add Academic Year modal & Year-Only Calendar Picker state
  const [academicYearsList, setAcademicYearsList] = useState(() =>
    readStoredSchoolYears()
  );
  const [syModalOpen, setSyModalOpen] = useState(false);
  const [savingSy, setSavingSy] = useState(false);
  const [syError, setSyError] = useState('');
  const [yearPickerOpen, setYearPickerOpen] = useState(false);
  const [yearPickerDecadeStart, setYearPickerDecadeStart] = useState(2020);
  const yearPickerRef = useRef(null);

  const [newSyForm, setNewSyForm] = useState({
    from_year: '',
    to_year: '',
    active_semester: '1st Semester',
    set_active: true,
  });

  useEffect(() => {
    if (!yearPickerOpen) return;
    function handleOutsideClick(event) {
      if (
        yearPickerRef.current &&
        !yearPickerRef.current.contains(event.target)
      ) {
        setYearPickerOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [yearPickerOpen]);

  const syncActiveAcademicTerm = useCallback((termSource = {}) => {
    const academicYearRows = Array.isArray(termSource?.academicYears)
      ? termSource.academicYears
      : [];
    const activeRowFromList = academicYearRows.find(
      (row) => row && typeof row === 'object' && row.is_active === true
    );

    const rawSY =
      termSource?.activeAcademicYear ??
      termSource?.active_academic_year ??
      termSource?.activeSchoolYear ??
      termSource?.active_school_year ??
      activeRowFromList?.school_year ??
      '';

    const parsedSY = parseAndValidateSchoolYear(rawSY);

    const isTermPayload =
      termSource?.termDeactivated === true ||
      termSource?.hasActiveTerm === false ||
      'activeAcademicYear' in termSource ||
      'active_academic_year' in termSource ||
      'activeSchoolYear' in termSource ||
      'active_school_year' in termSource ||
      'academicYears' in termSource ||
      'schoolYears' in termSource ||
      'users' in termSource;

    if (!parsedSY.valid && isTermPayload) {
      setActiveAcademicYear('');
      setActiveSemester('');
      clearSharedActiveTerm();
    } else if (parsedSY.valid) {
      setActiveAcademicYear(parsedSY.normalized);
      try {
        localStorage.setItem(SHARED_ACTIVE_SY_KEY, parsedSY.normalized);
      } catch {
        // Ignore storage errors
      }

      const rawSem =
        termSource?.activeSemester ??
        termSource?.active_semester ??
        activeRowFromList?.active_semester ??
        '';
      const cleanSem = String(rawSem || '').trim();
      if (cleanSem && SEMESTER_OPTIONS.includes(cleanSem)) {
        setActiveSemester(cleanSem);
        try {
          localStorage.setItem(SHARED_ACTIVE_SEM_KEY, cleanSem);
        } catch {
          // Ignore storage errors
        }
      } else {
        setActiveSemester('');
        try {
          localStorage.removeItem(SHARED_ACTIVE_SEM_KEY);
        } catch {
          // Ignore storage errors
        }
      }
    }

    const rawYears = Array.isArray(termSource?.schoolYears)
      ? termSource.schoolYears
      : academicYearRows.map((row) => row?.school_year || row);

    const validYears = rawYears
      .map((y) => parseAndValidateSchoolYear(y))
      .filter((r) => r.valid)
      .map((r) => r.normalized);

    if (parsedSY.valid || validYears.length > 0) {
      setAcademicYearsList((prev) => {
        const merged = Array.from(
          new Set([
            ...(parsedSY.valid ? [parsedSY.normalized] : []),
            ...validYears,
            ...prev,
          ])
        ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
        writeStoredSchoolYears(merged);
        return merged;
      });
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function loadExistingSchoolYears() {
      try {
        const res = await callProxy('getAcademicTerms');
        const payload = res?.data || res || {};
        if (!active) return;
        syncActiveAcademicTerm(payload);
      } catch {
        // Keep local cache if endpoint is not yet deployed
      }
    }
    loadExistingSchoolYears();
    return () => {
      active = false;
    };
  }, [syncActiveAcademicTerm]);

  const academicYearOptions = useMemo(() => {
    const derivedFromAccounts = accounts
      .map((acc) => getSchoolYearFromTimestamp(acc.created_at))
      .map((y) => parseAndValidateSchoolYear(y))
      .filter((r) => r.valid)
      .map((r) => r.normalized);

    return Array.from(
      new Set([
        ...(activeAcademicYear ? [activeAcademicYear] : []),
        ...academicYearsList,
        ...derivedFromAccounts,
      ])
    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [academicYearsList, accounts, activeAcademicYear]);

  const staleInactiveStudents = useMemo(
    () =>
      accounts.filter((acc) =>
        isInactiveForFullAcademicYear(acc, activeAcademicYear)
      ),
    [accounts, activeAcademicYear]
  );

  const statusCounts = useMemo(() => {
    const counts = {
      ALL: accounts.length,
      Active: 0,
      Inactive: 0,
      Pending: 0,
      Closed: 0,
    };
    accounts.forEach((acc) => {
      const normalized = ['Active', 'Inactive', 'Pending', 'Closed'].includes(
        acc.account_status
      )
        ? acc.account_status
        : 'Active';
      counts[normalized] += 1;
    });
    return counts;
  }, [accounts]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    roleFilter !== 'ALL' ||
    departmentFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    academicYearFilter !== 'ALL' ||
    onlyStaleInactiveStudents;

  const handleResetFilters = () => {
    setSearchQuery('');
    setRoleFilter('ALL');
    setDepartmentFilter('ALL');
    setStatusFilter('ALL');
    setAcademicYearFilter('ALL');
    setOnlyStaleInactiveStudents(false);
    setCurrentPage(1);
  };

  const handleOpenAddAcademicYear = () => {
    const initialFrom = suggestNextFromYear(academicYearOptions);
    const numericFrom = Number(initialFrom) || MIN_ACADEMIC_FROM_YEAR;
    const validSem = SEMESTER_OPTIONS.includes(activeSemester)
      ? activeSemester
      : '1st Semester';

    setSyError('');
    setYearPickerOpen(false);
    setYearPickerDecadeStart(Math.floor(numericFrom / 10) * 10);
    setNewSyForm({
      from_year: initialFrom,
      to_year: computeToYear(initialFrom),
      active_semester: validSem,
      set_active: true,
    });
    setSyModalOpen(true);
  };

  const handleSelectFromYear = (selectedYear) => {
    const numericYear = Number(selectedYear);
    if (
      Number.isNaN(numericYear) ||
      numericYear < MIN_ACADEMIC_FROM_YEAR ||
      numericYear > MAX_ACADEMIC_FROM_YEAR
    ) {
      return;
    }
    const yearStr = String(numericYear);
    setSyError('');
    setNewSyForm((prev) => ({
      ...prev,
      from_year: yearStr,
      to_year: computeToYear(yearStr),
      set_active: true,
    }));
    setYearPickerOpen(false);
  };

  const resetPasswordSection = useCallback(() => {
    setShowPasswordFields(false);
    setNewPassword('');
    setConfirmPassword('');
    setShowNewPassword(false);
    setShowConfirmPassword(false);
  }, []);

  const fetchAccountsDirectory = useCallback(async () => {
    const userId = profile?.user_id;
    if (!userId) return;

    const seq = ++fetchSeqRef.current;
    if (!hasLoadedOnceRef.current) {
      setLoading(true);
    }

    try {
      const res = await callProxy('getIssoAccountsDirectory');
      const data = res?.data || res || {};
      if (seq !== fetchSeqRef.current) return;

      setAccounts(Array.isArray(data?.users) ? data.users : []);
      setRoles(Array.isArray(data?.roles) ? data.roles : []);
      setDepartments(Array.isArray(data?.departments) ? data.departments : []);
      syncActiveAcademicTerm(data);
      setSyncedTimeLabel(
        new Date().toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        })
      );
      hasLoadedOnceRef.current = true;
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setBanner({
        type: 'error',
        text: `Failed to load accounts: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [profile?.user_id, syncActiveAcademicTerm]);

  useEffect(() => {
    fetchAccountsDirectory();
  }, [fetchAccountsDirectory]);

  async function handleDeactivateAcademicTerm() {
    if (!activeAcademicYear) {
      setDeactivateTermModalOpen(false);
      setBanner({
        type: 'error',
        text: 'No active term to deactivate.',
      });
      return;
    }

    setDeactivatingTerm(true);
    setBanner(null);

    try {
      const res = await callProxy('deactivateAcademicTerm');
      if (res?.error) {
        setDeactivateTermModalOpen(false);
        setBanner({ type: 'error', text: res.error });
        return;
      }

      setActiveAcademicYear('');
      setActiveSemester('');
      clearSharedActiveTerm();
      setDeactivateTermModalOpen(false);
      setBanner({
        type: 'success',
        text: 'Active academic term deactivated. Student accounts have been marked Inactive while Officer and Adviser accounts remain Active.',
      });
      await fetchAccountsDirectory();
    } catch (err) {
      setDeactivateTermModalOpen(false);
      setBanner({
        type: 'error',
        text: err?.message || 'Failed to deactivate academic term.',
      });
    } finally {
      setDeactivatingTerm(false);
    }
  }

  async function handleCreateAcademicYear(e) {
    e.preventDefault();
    setSyError('');

    const computedTo = computeToYear(newSyForm.from_year);
    const validation = validateFromToYears(
      newSyForm.from_year,
      computedTo || newSyForm.to_year
    );
    if (!validation.valid) {
      setSyError(validation.error);
      return;
    }

    const cleanYear = validation.normalizedSY;
    const cleanSemester = SEMESTER_OPTIONS.includes(newSyForm.active_semester)
      ? newSyForm.active_semester
      : '1st Semester';

    setSavingSy(true);
    setBanner(null);

    try {
      const res = await callProxy('createAcademicYear', {
        school_year: cleanYear,
        schoolYear: cleanYear,
        active_semester: cleanSemester,
        activeSemester: cleanSemester,
        is_active: true,
        isActive: true,
        created_by: profile?.user_id ?? null,
      });

      if (res?.error) {
        setSyError(res.error);
        return;
      }

      const updated = Array.from(new Set([cleanYear, ...academicYearsList])).sort(
        (a, b) => b.localeCompare(a, undefined, { numeric: true })
      );
      setAcademicYearsList(updated);
      writeStoredSchoolYears(updated);
      setActiveAcademicYear(cleanYear);
      setActiveSemester(cleanSemester);

      try {
        localStorage.setItem(SHARED_ACTIVE_SY_KEY, cleanYear);
        localStorage.setItem(SHARED_ACTIVE_SEM_KEY, cleanSemester);
      } catch {
        // Ignore storage errors
      }

      setSyModalOpen(false);
      setYearPickerOpen(false);
      setNewSyForm({
        from_year: '',
        to_year: '',
        active_semester: '1st Semester',
        set_active: true,
      });
      setBanner({
        type: 'success',
        text: `Academic year ${formatDisplaySY(cleanYear)} (${cleanSemester}) activated. Student accounts remain Inactive until verified against the updated masterlist.`,
      });
      await fetchAccountsDirectory();
    } catch (err) {
      setSyError(err?.message || 'Failed to save academic year.');
    } finally {
      setSavingSy(false);
    }
  }

  async function handleCloseStaleStudentAccount(acc) {
    if (!acc?.user_id) return;
    setClosingStaleUserId(acc.user_id);
    setBanner(null);

    try {
      const res = await callProxy('closeStudentAccount', {
        user_id: acc.user_id,
      });
      if (res?.error) {
        setBanner({ type: 'error', text: res.error });
        return;
      }

      setBanner({
        type: 'success',
        text: `Closed account for ${acc.fullname}${
          acc.dwcc_id_number ? ` (${acc.dwcc_id_number})` : ''
        }.`,
      });
      await fetchAccountsDirectory();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err?.message || 'Failed to close student account.',
      });
    } finally {
      setClosingStaleUserId(null);
    }
  }

  // --- Department Management Handlers (Create, Edit, Delete) ---
  const openManageDepartmentsModal = () => {
    setDeptError('');
    setDeptSuccessMsg('');
    setNewDeptForm({
      department_code: '',
      department_name: '',
      max_year_level: 4,
    });
    setEditingDeptId(null);
    setEditDeptForm({
      department_code: '',
      department_name: '',
      max_year_level: 4,
    });
    setConfirmDeleteDeptId(null);
    setDeptModalOpen(true);
  };

  async function handleCreateDepartment(e) {
    e.preventDefault();
    setDeptError('');
    setDeptSuccessMsg('');

    const code = String(newDeptForm.department_code || '').trim().toUpperCase();
    const name = String(newDeptForm.department_name || '').trim();
    const maxYear = Number(newDeptForm.max_year_level || 4);

    if (!code || !name) {
      setDeptError('Department code and department name are required.');
      return;
    }

    if (!Number.isInteger(maxYear) || maxYear < 1 || maxYear > 6) {
      setDeptError('Max year level must be between 1 and 6.');
      return;
    }

    setSavingDept(true);
    try {
      const res = await callProxy('createIssoDepartment', {
        department_code: code,
        department_name: name,
        max_year_level: maxYear,
      });

      if (res?.error) {
        setDeptError(res.error);
        return;
      }

      const createdDept = res?.data || res;
      if (createdDept && createdDept.department_id) {
        setDepartments((prev) => {
          const exists = prev.some(
            (item) =>
              Number(item.department_id) === Number(createdDept.department_id)
          );
          return exists
            ? prev
            : [...prev, { max_year_level: maxYear, ...createdDept }];
        });
      } else {
        await fetchAccountsDirectory();
      }

      setNewDeptForm({
        department_code: '',
        department_name: '',
        max_year_level: 4,
      });
      setDeptSuccessMsg(
        `Added department "${code}" (${name} · Max: ${formatYearLevelLabel(
          maxYear
        )}).`
      );
    } catch (err) {
      setDeptError(err?.message || 'Failed to add department.');
    } finally {
      setSavingDept(false);
    }
  }

  const startEditDepartment = (dept) => {
    setDeptError('');
    setDeptSuccessMsg('');
    setConfirmDeleteDeptId(null);
    setEditingDeptId(dept.department_id);
    setEditDeptForm({
      department_code: String(dept.department_code || '').toUpperCase(),
      department_name: String(dept.department_name || ''),
      max_year_level: Number(dept.max_year_level) || 4,
    });
  };

  const cancelEditDepartment = () => {
    setEditingDeptId(null);
    setEditDeptForm({
      department_code: '',
      department_name: '',
      max_year_level: 4,
    });
  };

  async function handleUpdateDepartment(deptId) {
    setDeptError('');
    setDeptSuccessMsg('');

    const code = String(editDeptForm.department_code || '').trim().toUpperCase();
    const name = String(editDeptForm.department_name || '').trim();
    const maxYear = Number(editDeptForm.max_year_level || 4);

    if (!code || !name) {
      setDeptError('Department code and department name cannot be empty.');
      return;
    }

    if (!Number.isInteger(maxYear) || maxYear < 1 || maxYear > 6) {
      setDeptError('Max year level must be between 1 and 6.');
      return;
    }

    setUpdatingDeptId(deptId);
    try {
      const res = await callProxy('updateIssoDepartment', {
        department_id: Number(deptId),
        department_code: code,
        department_name: name,
        max_year_level: maxYear,
      });

      if (res?.error) {
        setDeptError(res.error);
        return;
      }

      const updatedDept = res?.data || {
        department_id: Number(deptId),
        department_code: code,
        department_name: name,
        max_year_level: maxYear,
      };

      setDepartments((prev) =>
        prev.map((d) =>
          Number(d.department_id) === Number(deptId)
            ? { ...d, ...updatedDept }
            : d
        )
      );
      setEditingDeptId(null);
      setDeptSuccessMsg(
        `Updated department "${code}" (Max: ${formatYearLevelLabel(maxYear)}).`
      );
      await fetchAccountsDirectory();
    } catch (err) {
      setDeptError(err?.message || 'Failed to update department.');
    } finally {
      setUpdatingDeptId(null);
    }
  }

  async function handleDeleteDepartment(dept) {
    const deptId = dept?.department_id;
    if (!deptId) return;

    setDeptError('');
    setDeptSuccessMsg('');
    setDeletingDeptId(deptId);

    try {
      const res = await callProxy('deleteIssoDepartment', {
        department_id: Number(deptId),
      });

      if (res?.error) {
        setDeptError(res.error);
        return;
      }

      setDepartments((prev) =>
        prev.filter((d) => Number(d.department_id) !== Number(deptId))
      );
      if (departmentFilter === dept.department_code) {
        setDepartmentFilter('ALL');
      }
      if (String(formState.department_id) === String(deptId)) {
        setFormState((prev) => ({ ...prev, department_id: '' }));
      }
      setConfirmDeleteDeptId(null);
      setDeptSuccessMsg(`Deleted department "${dept.department_code}".`);
      await fetchAccountsDirectory();
    } catch (err) {
      setDeptError(
        err?.message ||
          'Failed to delete department. Ensure no active accounts or events depend on it.'
      );
    } finally {
      setDeletingDeptId(null);
    }
  }

  const selectableRolesForModal = useMemo(() => {
    if (modalMode === 'create') {
      return roles.filter((r) => !isIssoSuperAdminRole(r.role_name));
    }
    return roles;
  }, [roles, modalMode]);

  const selectedRoleObj = useMemo(
    () =>
      roles.find((r) => String(r.role_id) === String(formState.role_id)) || null,
    [roles, formState.role_id]
  );

  const selectedDeptObj = useMemo(
    () =>
      departments.find(
        (d) => String(d.department_id) === String(formState.department_id)
      ) || null,
    [departments, formState.department_id]
  );

  const autoIdConfig = useMemo(
    () => getAutoIdConfigForRole(selectedRoleObj?.role_name),
    [selectedRoleObj]
  );

  const isAutoGeneratedRole = Boolean(autoIdConfig);

  const handleRoleChange = (nextRoleId) => {
    const nextRole = roles.find((r) => String(r.role_id) === String(nextRoleId));
    const autoId = generateNextDwccId(
      nextRole?.role_name,
      selectedDeptObj?.department_code,
      accounts
    );

    setFormState((prev) => ({
      ...prev,
      role_id: nextRoleId,
      dwcc_id_number:
        autoId || (modalMode === 'create' ? '' : prev.dwcc_id_number),
    }));
  };

  const handleDepartmentChange = (nextDeptId) => {
    const nextDept = departments.find(
      (d) => String(d.department_id) === String(nextDeptId)
    );
    const autoId = generateNextDwccId(
      selectedRoleObj?.role_name,
      nextDept?.department_code,
      accounts
    );

    setFormState((prev) => ({
      ...prev,
      department_id: nextDeptId,
      dwcc_id_number: autoId || prev.dwcc_id_number,
    }));
  };

  const handleRegenerateId = () => {
    const autoId = generateNextDwccId(
      selectedRoleObj?.role_name,
      selectedDeptObj?.department_code,
      accounts
    );
    if (!autoId) return;
    setFormState((prev) => ({ ...prev, dwcc_id_number: autoId }));
  };

  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return accounts.filter((acc) => {
      if (onlyStaleInactiveStudents) {
        if (!isInactiveForFullAcademicYear(acc, activeAcademicYear)) {
          return false;
        }
      }

      if (roleFilter !== 'ALL' && acc.role_name !== roleFilter) {
        return false;
      }

      if (departmentFilter !== 'ALL') {
        const deptCode = acc.department_code || 'Campus-Wide';
        if (deptCode !== departmentFilter) {
          return false;
        }
      }

      const normalizedStatus = [
        'Active',
        'Inactive',
        'Pending',
        'Closed',
      ].includes(acc.account_status)
        ? acc.account_status
        : 'Active';

      if (statusFilter !== 'ALL' && normalizedStatus !== statusFilter) {
        return false;
      }

      if (academicYearFilter !== 'ALL') {
        const targetSY = normalizeSchoolYear(academicYearFilter);
        const accSY = normalizeSchoolYear(
          acc.school_year ||
            acc.academic_year ||
            getSchoolYearFromTimestamp(acc.created_at)
        );
        if (accSY !== targetSY) {
          return false;
        }
      }

      if (!q) return true;

      const haystack = [
        acc.dwcc_id_number,
        acc.fullname,
        cleanRetiredEmailPrefix(acc.email),
        acc.rfid_tag_uid,
        acc.role_name,
        acc.department_code,
        acc.department_name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return haystack.includes(q);
    });
  }, [
    accounts,
    onlyStaleInactiveStudents,
    activeAcademicYear,
    roleFilter,
    departmentFilter,
    statusFilter,
    academicYearFilter,
    searchQuery,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredAccounts.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedAccounts = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredAccounts.slice(start, start + PAGE_SIZE);
  }, [filteredAccounts, safePage]);

  const rangeStart =
    filteredAccounts.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PAGE_SIZE, filteredAccounts.length);

  const openCreateModal = () => {
    const availableRoles = roles.filter((r) => !isIssoSuperAdminRole(r.role_name));
    const defaultRole =
      availableRoles.find((r) => Boolean(getAutoIdConfigForRole(r.role_name))) ||
      availableRoles[0] ||
      null;
    const defaultRoleId = defaultRole?.role_id ?? '';
    const defaultDept = departments[0] || null;
    const defaultDeptId = defaultDept?.department_id ?? '';
    const autoId = generateNextDwccId(
      defaultRole?.role_name,
      defaultDept?.department_code,
      accounts
    );

    resetPasswordSection();
    setModalMode('create');
    setFormState({
      ...EMPTY_FORM,
      role_id: defaultRoleId,
      department_id: defaultDeptId,
      dwcc_id_number: autoId,
      account_status: 'Active',
    });
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (acc) => {
    if (!acc?.auth_user_id) return;

    const existingId = String(acc.dwcc_id_number || '').trim();
    const autoId =
      existingId ||
      generateNextDwccId(acc.role_name, acc.department_code, accounts);

    resetPasswordSection();
    setModalMode('edit');
    setFormState({
      user_id: acc.user_id,
      auth_user_id: acc.auth_user_id ?? null,
      dwcc_id_number: autoId,
      fullname: acc.fullname || '',
      email: cleanRetiredEmailPrefix(acc.email || ''),
      role_id: acc.role_id ?? '',
      department_id: acc.department_id ?? '',
      account_status: ['Active', 'Inactive', 'Pending', 'Closed'].includes(
        acc.account_status
      )
        ? acc.account_status
        : 'Active',
      rfid_tag_uid: acc.rfid_tag_uid || '',
    });
    setFormError('');
    setModalOpen(true);
  };

  const closeModal = () => {
    if (submittingForm) return;
    resetPasswordSection();
    setModalOpen(false);
    setFormError('');
  };

  const openStatusConfirmModal = (acc) => {
    if (!acc?.user_id || !acc?.auth_user_id) return;
    if (Number(profile?.user_id) === Number(acc.user_id)) return;
    if (togglingUserId === acc.user_id) return;

    const nextStatus = acc.account_status === 'Active' ? 'Inactive' : 'Active';
    setStatusModalTarget({ account: acc, nextStatus });
  };

  const closeStatusConfirmModal = () => {
    if (
      statusModalTarget &&
      togglingUserId === statusModalTarget.account?.user_id
    ) {
      return;
    }
    setStatusModalTarget(null);
  };

  const openCloseAccountModal = (acc) => {
    if (!acc?.user_id) return;
    if (Number(profile?.user_id) === Number(acc.user_id)) return;
    if (closingUserId === acc.user_id) return;
    setCloseAccountTarget(acc);
  };

  const closeCloseAccountModal = () => {
    if (closeAccountTarget && closingUserId === closeAccountTarget.user_id) {
      return;
    }
    setCloseAccountTarget(null);
  };

  const handleSaveAccount = async (e) => {
    e.preventDefault();
    setFormError('');

    const isSelfEdit =
      modalMode === 'edit' &&
      Number(profile?.user_id) === Number(formState.user_id);

    if (
      modalMode === 'create' &&
      isIssoSuperAdminRole(selectedRoleObj?.role_name)
    ) {
      setFormError(
        'ISSO only has one account and cannot create another ISSO account.'
      );
      return;
    }

    if (showPasswordFields) {
      if (!newPassword || !confirmPassword) {
        setFormError(
          'Please enter and confirm the new password, or cancel password change.'
        );
        return;
      }
      if (newPassword.length < 8) {
        setFormError('Password must be at least 8 characters long.');
        return;
      }
      if (newPassword !== confirmPassword) {
        setFormError('New password and confirm password do not match.');
        return;
      }
    }

    const finalId =
      formState.dwcc_id_number.trim() ||
      generateNextDwccId(
        selectedRoleObj?.role_name,
        selectedDeptObj?.department_code,
        accounts
      );

    const cleanEmail = cleanRetiredEmailPrefix(formState.email)
      .trim()
      .toLowerCase();

    if (isSelfEdit) {
      if (!formState.fullname.trim() || !cleanEmail) {
        setFormError('Full name and DWCC email are required.');
        return;
      }
    } else if (
      !finalId ||
      !formState.fullname.trim() ||
      !cleanEmail ||
      !formState.role_id
    ) {
      setFormError('DWCC ID, full name, email, and role are required.');
      return;
    }

    const cleanStatus = ['Active', 'Inactive', 'Pending', 'Closed'].includes(
      formState.account_status
    )
      ? formState.account_status
      : 'Active';
    const passwordToSend = showPasswordFields && newPassword ? newPassword : '';
    const deptIdNum = formState.department_id
      ? Number(formState.department_id)
      : null;

    setSubmittingForm(true);
    setBanner(null);

    try {
      if (modalMode === 'create') {
        await callProxy('createIssoAccount', {
          dwcc_id_number: finalId,
          fullname: formState.fullname.trim(),
          email: cleanEmail,
          role_id: Number(formState.role_id),
          department_id: deptIdNum,
          account_status: cleanStatus,
          rfid_tag_uid: formState.rfid_tag_uid.trim() || null,
          origin:
            typeof window !== 'undefined' ? window.location.origin : undefined,
          ...(passwordToSend ? { password: passwordToSend } : {}),
        });

        setBanner({
          type: 'success',
          text: `Account "${formState.fullname.trim()}" (${finalId}) created.`,
        });
      } else {
        await callProxy('updateIssoAccount', {
          user_id: formState.user_id,
          dwcc_id_number: isSelfEdit ? formState.dwcc_id_number : finalId,
          fullname: formState.fullname.trim(),
          email: cleanEmail,
          role_id: Number(formState.role_id),
          department_id: deptIdNum,
          account_status: isSelfEdit ? formState.account_status : cleanStatus,
          rfid_tag_uid: isSelfEdit
            ? formState.rfid_tag_uid || null
            : formState.rfid_tag_uid.trim() || null,
          ...(passwordToSend ? { password: passwordToSend } : {}),
        });

        setBanner({
          type: 'success',
          text: passwordToSend
            ? `Account and password for "${formState.fullname.trim()}" updated.`
            : `Account "${formState.fullname.trim()}" updated.`,
        });
      }

      resetPasswordSection();
      setModalOpen(false);
      await fetchAccountsDirectory();
    } catch (err) {
      setFormError(err?.message || 'Unable to save account.');
    } finally {
      setSubmittingForm(false);
    }
  };

  const handleConfirmToggleAccountStatus = async () => {
    const acc = statusModalTarget?.account;
    const nextStatus = statusModalTarget?.nextStatus;
    if (!acc?.user_id || !nextStatus) return;
    if (Number(profile?.user_id) === Number(acc.user_id)) return;

    setTogglingUserId(acc.user_id);
    setBanner(null);

    try {
      await callProxy('toggleIssoAccountStatus', {
        user_id: acc.user_id,
        next_status: nextStatus,
      });

      const isInactive = nextStatus === 'Inactive';
      setBanner({
        type: 'success',
        text: isInactive
          ? `Set account for ${acc.fullname} to Inactive.`
          : `Reopened account for ${acc.fullname}.`,
      });

      setStatusModalTarget(null);
      await fetchAccountsDirectory();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err?.message || 'Failed to update account status.',
      });
    } finally {
      setTogglingUserId(null);
    }
  };

  const handleConfirmCloseAccount = async () => {
    const acc = closeAccountTarget;
    if (!acc?.user_id) return;
    if (Number(profile?.user_id) === Number(acc.user_id)) return;

    setClosingUserId(acc.user_id);
    setBanner(null);

    try {
      const res = isStudentAccount(acc)
        ? await callProxy('closeStudentAccount', { user_id: acc.user_id })
        : await callProxy('toggleIssoAccountStatus', {
            user_id: acc.user_id,
            next_status: 'Closed',
          });

      if (res?.error) {
        setBanner({
          type: 'error',
          text: res.error,
        });
        return;
      }

      setBanner({
        type: 'success',
        text: `Closed account for ${acc.fullname}${
          acc.dwcc_id_number ? ` (${acc.dwcc_id_number})` : ''
        }.`,
      });

      setCloseAccountTarget(null);
      await fetchAccountsDirectory();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err?.message || 'Failed to close account.',
      });
    } finally {
      setClosingUserId(null);
    }
  };

  const departmentOptions = useMemo(() => {
    const codes = new Set();
    departments.forEach((d) => {
      if (d.department_code) codes.add(d.department_code);
    });
    accounts.forEach((a) => {
      if (a.department_code && a.department_code !== '—') {
        codes.add(a.department_code);
      }
    });
    return Array.from(codes);
  }, [departments, accounts]);

  const idFormatHint = useMemo(() => {
    if (!autoIdConfig) return 'Enter DWCC student ID number.';
    if (autoIdConfig.requiresSchoolCode) {
      const schoolCode = selectedDeptObj?.department_code || 'SCHOOL';
      return `Format: ${autoIdConfig.prefix}-${schoolCode}-(Number)`;
    }
    return `Format: ${autoIdConfig.prefix}-(Number)`;
  }, [autoIdConfig, selectedDeptObj]);

  const statusTargetAccount = statusModalTarget?.account || null;
  const isInactiveTarget = statusModalTarget?.nextStatus === 'Inactive';
  const isTogglingTarget =
    statusTargetAccount && togglingUserId === statusTargetAccount.user_id;
  const isClosingTarget =
    closeAccountTarget && closingUserId === closeAccountTarget.user_id;

  const decadeYearsGrid = useMemo(() => {
    const start = yearPickerDecadeStart - 1;
    return Array.from({ length: 12 }, (_, idx) => start + idx);
  }, [yearPickerDecadeStart]);

  return (
    <SidebarLayout
      key={notifRefreshKey}
      portalLabel="ISSO WORKSPACE"
      sectionLabel="ADMINISTRATION"
      navItems={ISSO_NAV_ITEMS}
      footerTagline="DWCC · Campus management"
    >
      <div className="space-y-6">
        {/* PAGE HEADER */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 rounded-2xl border border-[#DCE8E0] bg-gradient-to-r from-[#F7FAF8] via-white to-white p-5 sm:p-6 shadow-2xs">
          <div>
            <div className="inline-flex items-center gap-2">
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                DIVINE WORD COLLEGE OF CALAPAN · ISSO WORKSPACE
              </p>
            </div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
              Account Management
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Manage DWCC user identities, academic terms, departments, and account access across campus portals.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Account</span>
            </button>

            <div
              className={`inline-flex items-center gap-3 px-4 py-2.5 rounded-2xl border transition-colors ${
                activeAcademicYear
                  ? 'bg-[#E1EFE6]/80 border-[#C6DFCF]'
                  : 'bg-gray-50 border-gray-200'
              }`}
            >
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center ${
                  activeAcademicYear
                    ? 'bg-[#1D4B2C]/10 text-[#1D4B2C]'
                    : 'bg-gray-200/70 text-gray-500'
                }`}
              >
                {activeAcademicYear ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <CalendarOff className="w-4 h-4" />
                )}
              </div>
              <div>
                <p
                  className={`text-xs font-bold leading-tight tabular-nums ${
                    activeAcademicYear ? 'text-[#1D4B2C]' : 'text-gray-600'
                  }`}
                >
                  {activeAcademicYear
                    ? `Active A.Y.: ${formatDisplaySY(activeAcademicYear)}${
                        activeSemester ? ` · ${activeSemester}` : ''
                      }`
                    : 'No active term'}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 1: TERM & SYSTEM CONTROLS TOOLBAR */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Academic Term &amp; Directory Controls
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Configure active academic years and maintain DWCC departments.
              </p>
            </div>

            {syncedTimeLabel && (
              <span className="text-[11px] text-gray-400 shrink-0">
                Synced today at {syncedTimeLabel}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleOpenAddAcademicYear}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#C6DFCF] text-xs font-semibold text-gray-700 hover:text-[#1D4B2C] transition-colors cursor-pointer"
            >
              <CalendarPlus className="w-3.5 h-3.5 text-[#1D4B2C]" />
              <span>Add Academic Year</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (!activeAcademicYear) {
                  setBanner({
                    type: 'error',
                    text: 'No active term to deactivate.',
                  });
                  return;
                }
                setDeactivateTermModalOpen(true);
              }}
              title={
                activeAcademicYear
                  ? 'Deactivate the currently active term'
                  : 'No active term to deactivate'
              }
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-amber-200/80 bg-amber-50/70 hover:bg-amber-100/80 text-xs font-semibold text-amber-800 transition-colors cursor-pointer"
            >
              <CalendarOff className="w-3.5 h-3.5" />
              <span>Deactivate Term</span>
            </button>

            <button
              type="button"
              onClick={openManageDepartmentsModal}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#C6DFCF] text-xs font-semibold text-gray-700 hover:text-[#1D4B2C] transition-colors cursor-pointer"
            >
              <Building2 className="w-3.5 h-3.5 text-[#1D4B2C]" />
              <span>Manage Departments ({departments.length})</span>
            </button>
          </div>
        </section>

        {/* 1-Academic-Year Inactive Student Alert Banner */}
        {staleInactiveStudents.length > 0 && (
          <div className="rounded-2xl border border-amber-200/90 bg-amber-50/85 p-4 sm:p-5 text-xs text-amber-950 space-y-3 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">
                    {staleInactiveStudents.length} student account(s) inactive for at least 1 academic year
                  </span>{' '}
                  <span className="text-amber-800">
                    — review and close accounts that are no longer enrolled.
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setOnlyStaleInactiveStudents((prev) => !prev);
                  setCurrentPage(1);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100/70 transition shrink-0 cursor-pointer"
              >
                <span>
                  {onlyStaleInactiveStudents
                    ? 'Show All Accounts'
                    : 'Filter Flagged Students'}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {staleInactiveStudents.slice(0, 6).map((stu) => {
                const isClosing = closingStaleUserId === stu.user_id;
                return (
                  <div
                    key={stu.user_id}
                    className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-white px-3 py-1.5 text-xs"
                  >
                    <span className="font-bold text-gray-900">
                      {stu.fullname}
                    </span>
                    <span className="font-mono text-[11px] text-gray-500">
                      {stu.dwcc_id_number || '—'}
                    </span>
                    <button
                      type="button"
                      disabled={isClosing}
                      onClick={() => handleCloseStaleStudentAccount(stu)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#c53b2b] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#a93022] disabled:opacity-50 transition cursor-pointer"
                    >
                      {isClosing && (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      )}
                      <span>{isClosing ? 'Closing...' : 'Close Account'}</span>
                    </button>
                  </div>
                );
              })}
              {staleInactiveStudents.length > 6 && (
                <span className="inline-flex items-center px-2 text-xs text-amber-800">
                  +{staleInactiveStudents.length - 6} more in list
                </span>
              )}
            </div>
          </div>
        )}

        {/* Feedback Banner */}
        {banner && (
          <div
            role="alert"
            className={`p-3.5 rounded-xl border text-xs font-medium flex items-start justify-between gap-4 ${
              banner.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-[#F2F7F4] border-[#C6DFCF] text-[#1D4B2C]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {banner.type === 'error' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#1D4B2C]" />
              )}
              <span>{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs font-semibold underline opacity-80 hover:opacity-100 shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* SECTION 2: SEARCH, FILTER & ACCOUNT DIRECTORY */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Campus Account Directory
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Search by DWCC ID, full name, email, or RFID UID and filter across roles, departments, and terms.
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
          </div>

          {/* Search & Dropdown Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.6fr_0.9fr_0.9fr_0.9fr] gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search by DWCC ID, full name, email, or RFID UID"
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
              />
            </div>

            <select
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setCurrentPage(1);
              }}
              aria-label="Filter by role"
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
            >
              <option value="ALL">All Roles</option>
              {roles.map((r) => (
                <option key={r.role_id} value={r.role_name}>
                  {r.role_name}
                </option>
              ))}
            </select>

            <select
              value={departmentFilter}
              onChange={(e) => {
                setDepartmentFilter(e.target.value);
                setCurrentPage(1);
              }}
              aria-label="Filter by department"
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
            >
              <option value="ALL">All Departments</option>
              {departmentOptions.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>

            <select
              value={academicYearFilter}
              onChange={(e) => {
                setAcademicYearFilter(e.target.value);
                setCurrentPage(1);
              }}
              aria-label="Filter by academic year"
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
            >
              <option value="ALL">All Academic Years</option>
              {academicYearOptions.map((sy) => (
                <option key={sy} value={sy}>
                  {formatDisplaySY(sy)}
                </option>
              ))}
            </select>
          </div>

          {/* Quick Status Filter Tabs + Scope Pill */}
          <div className="pt-1 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  { id: 'ALL', label: `All Accounts (${statusCounts.ALL})` },
                  { id: 'Active', label: `Active (${statusCounts.Active})` },
                  {
                    id: 'Inactive',
                    label: `Inactive (${statusCounts.Inactive})`,
                  },
                  { id: 'Pending', label: `Pending (${statusCounts.Pending})` },
                  { id: 'Closed', label: `Closed (${statusCounts.Closed})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setStatusFilter(tab.id);
                      setCurrentPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                      statusFilter === tab.id
                        ? 'bg-[#E1EFE6] text-[#1D4B2C]'
                        : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:underline cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset filters</span>
                  </button>
                )}

                <span className="inline-flex items-center rounded-full bg-[#F2F7F4] border border-[#DCE8E0] px-2.5 py-0.5 text-[11px] font-medium text-[#1D4B2C] tabular-nums">
                  {loading
                    ? 'Loading...'
                    : `Showing ${rangeStart}–${rangeEnd} of ${filteredAccounts.length.toLocaleString()}`}
                </span>
              </div>
            </div>

            {/* Accounts Table */}
            <div className="overflow-x-auto border border-gray-100 rounded-xl">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                    <th className="py-3 px-4">DWCC ID</th>
                    <th className="py-3 px-3">Full Name &amp; Email</th>
                    <th className="py-3 px-3">Role</th>
                    <th className="py-3 px-3 text-center">Department</th>
                    <th className="py-3 px-3 text-center">RFID UID</th>
                    <th className="py-3 px-3 text-center">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-gray-100 text-xs">
                  {loading ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-8 text-center text-gray-400"
                      >
                        Loading campus accounts...
                      </td>
                    </tr>
                  ) : paginatedAccounts.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-8 text-center text-gray-400"
                      >
                        No matching accounts found.
                      </td>
                    </tr>
                  ) : (
                    paginatedAccounts.map((acc, idx) => {
                      const isSelf =
                        Number(profile?.user_id) === Number(acc.user_id);
                      const displayStatus = [
                        'Active',
                        'Inactive',
                        'Pending',
                        'Closed',
                      ].includes(acc.account_status)
                        ? acc.account_status
                        : 'Active';
                      const isActive = displayStatus === 'Active';
                      const isClosed = displayStatus === 'Closed';
                      const isStaleInactive = isInactiveForFullAcademicYear(
                        acc,
                        activeAcademicYear
                      );
                      const hasUnlinkedAuth = !acc.auth_user_id;
                      const displayEmail =
                        cleanRetiredEmailPrefix(acc.email || '') || '—';
                      const isToggling = togglingUserId === acc.user_id;
                      const isClosingStale = closingStaleUserId === acc.user_id;
                      const isClosing = closingUserId === acc.user_id;

                      return (
                        <tr
                          key={acc.user_id}
                          className={`${
                            idx % 2 === 1 ? 'bg-[#FAFDFB]/70' : 'bg-white'
                          } hover:bg-[#F2F7F4]/70 transition-colors`}
                        >
                          <td className="py-3 px-4 font-mono font-bold text-gray-900 whitespace-nowrap tabular-nums">
                            {acc.dwcc_id_number || '—'}
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="font-bold text-gray-900">
                                {acc.fullname || '—'}
                              </p>
                              {isStaleInactive && (
                                <span
                                  title="Inactive for at least 1 academic year"
                                  className="inline-flex items-center rounded-full border border-amber-200/80 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800"
                                >
                                  &ge;1 A.Y. Inactive
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-gray-500 font-mono">
                              {displayEmail}
                            </p>
                          </td>
                          <td className="py-3 px-3 text-gray-700 font-medium whitespace-nowrap">
                            {acc.role_name}
                          </td>
                          <td className="py-3 px-3 text-gray-600 whitespace-nowrap text-center">
                            {acc.department_code || '—'}
                          </td>
                          <td className="py-3 px-3 text-gray-500 font-mono text-[11px] whitespace-nowrap text-center">
                            {acc.rfid_tag_uid || '—'}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap text-center">
                            <span
                              className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold ${getStatusBadgeStyle(
                                displayStatus
                              )}`}
                            >
                              {displayStatus}
                            </span>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {hasUnlinkedAuth ? (
                                <button
                                  type="button"
                                  disabled
                                  title="Supabase Auth is currently unlinked (auth_user_id is null)"
                                  aria-label={`Unlinked Auth for ${acc.fullname}`}
                                  className="inline-flex h-8 items-center rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-[11px] font-medium text-amber-800 cursor-not-allowed opacity-80"
                                >
                                  Unlinked Auth
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={
                                    isToggling || isClosing || isClosingStale
                                  }
                                  onClick={() => openEditModal(acc)}
                                  title="Edit account"
                                  aria-label={`Edit ${acc.fullname}`}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-[#1D4B2C] hover:border-[#C6DFCF] hover:bg-[#F2F7F4] disabled:opacity-50 transition cursor-pointer"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                              )}

                              {isSelf ? (
                                <span
                                  title="Your current account cannot be closed or deactivated"
                                  className="inline-flex h-8 items-center rounded-lg border border-gray-200 bg-gray-50 px-2.5 text-[11px] font-medium text-gray-400"
                                >
                                  You
                                </span>
                              ) : (
                                <>
                                  {!hasUnlinkedAuth && !isClosed && (
                                    <button
                                      type="button"
                                      disabled={
                                        isToggling ||
                                        isClosing ||
                                        isClosingStale
                                      }
                                      onClick={() => openStatusConfirmModal(acc)}
                                      title={
                                        isActive
                                          ? 'Set account Inactive'
                                          : 'Set account Active'
                                      }
                                      aria-label={
                                        isActive
                                          ? `Set ${acc.fullname} Inactive`
                                          : `Set ${acc.fullname} Active`
                                      }
                                      className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition disabled:opacity-50 cursor-pointer ${
                                        isActive
                                          ? 'border-amber-200/80 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                          : 'border-[#C6DFCF] bg-[#E1EFE6] text-[#1D4B2C] hover:bg-[#d2e7da]'
                                      }`}
                                    >
                                      {isToggling ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : isActive ? (
                                        <UserX className="h-3.5 w-3.5" />
                                      ) : (
                                        <UserCheck className="h-3.5 w-3.5" />
                                      )}
                                    </button>
                                  )}

                                  {!isClosed && (
                                    <button
                                      type="button"
                                      disabled={
                                        isClosing ||
                                        isToggling ||
                                        isClosingStale
                                      }
                                      onClick={() => openCloseAccountModal(acc)}
                                      title="Close account"
                                      aria-label={`Close account for ${acc.fullname}`}
                                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200/80 bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition cursor-pointer"
                                    >
                                      {isClosing ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Ban className="h-3.5 w-3.5" />
                                      )}
                                    </button>
                                  )}
                                </>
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

            {/* Pagination & Policy Footer */}
            <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[11px] text-gray-400">
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Deactivating a term sets active Student accounts to Inactive while keeping Officer and Adviser accounts active.
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-45 cursor-pointer"
                >
                  <span aria-hidden="true">←</span>
                  <span>Previous</span>
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() =>
                    setCurrentPage((p) => Math.min(totalPages, p + 1))
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-45 cursor-pointer"
                >
                  <span>Next</span>
                  <span aria-hidden="true">→</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Deactivate Term Confirmation Modal */}
      {deactivateTermModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="deactivate-term-modal-title"
        >
          <div className="w-full max-w-[460px] rounded-2xl border border-gray-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-4">
              <div>
                <h3
                  id="deactivate-term-modal-title"
                  className="text-base font-bold text-gray-900"
                >
                  Deactivate Active Term?
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {activeAcademicYear
                    ? `${formatDisplaySY(activeAcademicYear)}${
                        activeSemester ? ` · ${activeSemester}` : ''
                      }`
                    : 'No active term'}
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (!deactivatingTerm) setDeactivateTermModalOpen(false);
                }}
                disabled={deactivatingTerm}
                aria-label="Close deactivate term modal"
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-45 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-4 text-xs leading-relaxed text-gray-600">
              This closes the active academic term and marks all active{' '}
              <span className="font-semibold text-gray-900">Student</span>{' '}
              accounts as{' '}
              <span className="font-semibold text-gray-900">Inactive</span>{' '}
              until a new term and updated masterlists are ready. Officer,
              Adviser, and Admin accounts will remain active.
            </p>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeactivateTermModalOpen(false)}
                disabled={deactivatingTerm}
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-45 transition cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleDeactivateAcademicTerm}
                disabled={deactivatingTerm}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-50 transition cursor-pointer"
              >
                {deactivatingTerm && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>
                  {deactivatingTerm ? 'Deactivating...' : 'Confirm Deactivate'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Close Account Confirmation Modal */}
      {closeAccountTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="close-account-modal-title"
        >
          <div className="w-full max-w-[460px] rounded-2xl border border-gray-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-4">
              <div>
                <h3
                  id="close-account-modal-title"
                  className="text-base font-bold text-gray-900"
                >
                  Close Account?
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {closeAccountTarget.fullname || '—'}
                  {closeAccountTarget.dwcc_id_number
                    ? ` · ${closeAccountTarget.dwcc_id_number}`
                    : ''}
                </p>
              </div>

              <button
                type="button"
                onClick={closeCloseAccountModal}
                disabled={isClosingTarget}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-45 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-4 text-xs leading-relaxed text-gray-600">
              This will set the account status to{' '}
              <span className="font-semibold text-gray-900">Closed</span> and
              revoke sign-in access while preserving historical campus event
              records, attendance, and certificates.
            </p>

            <div className="mt-4 rounded-xl border border-rose-200/80 bg-rose-50/60 px-3.5 py-2.5 text-xs text-rose-800">
              Email:{' '}
              {cleanRetiredEmailPrefix(closeAccountTarget.email || '') || '—'} ·
              Role: {closeAccountTarget.role_name || '—'}
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={closeCloseAccountModal}
                disabled={isClosingTarget}
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-45 transition cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleConfirmCloseAccount}
                disabled={isClosingTarget}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#c53b2b] hover:bg-[#a93022] text-white text-xs font-semibold disabled:opacity-50 transition cursor-pointer"
              >
                {isClosingTarget && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>
                  {isClosingTarget ? 'Closing...' : 'Close Account'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Set Inactive / Active Confirmation Modal */}
      {statusTargetAccount && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="status-modal-title"
        >
          <div className="w-full max-w-[460px] rounded-2xl border border-gray-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-4">
              <div>
                <h3
                  id="status-modal-title"
                  className="text-base font-bold text-gray-900"
                >
                  {isInactiveTarget
                    ? 'Set Account Inactive?'
                    : 'Set Account Active?'}
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {statusTargetAccount.fullname || '—'}
                  {statusTargetAccount.dwcc_id_number
                    ? ` · ${statusTargetAccount.dwcc_id_number}`
                    : ''}
                </p>
              </div>

              <button
                type="button"
                onClick={closeStatusConfirmModal}
                disabled={isTogglingTarget}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-45 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-4 text-xs leading-relaxed text-gray-600">
              {isInactiveTarget
                ? 'This will mark the account Inactive and restrict sign-in until reactivated for an active term while preserving campus event records and certificates.'
                : 'Restore Active sign-in and access for this account. Existing records, role permissions, and RFID binding remain intact.'}
            </p>

            <div className="mt-4 rounded-xl border border-gray-200/80 bg-[#FAFDFB] px-3.5 py-2.5 text-xs text-gray-500">
              <span>
                Current role: {statusTargetAccount.role_name || '—'} ·
                Department:{' '}
                {statusTargetAccount.department_code || 'Campus-Wide'} · Email:{' '}
                {cleanRetiredEmailPrefix(statusTargetAccount.email || '') || '—'}
              </span>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={closeStatusConfirmModal}
                disabled={isTogglingTarget}
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-45 transition cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleConfirmToggleAccountStatus}
                disabled={isTogglingTarget}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-50 transition cursor-pointer ${
                  isInactiveTarget
                    ? 'bg-[#c53b2b] hover:bg-[#a93022]'
                    : 'bg-[#1D4B2C] hover:bg-[#153921]'
                }`}
              >
                {isTogglingTarget && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>{isInactiveTarget ? 'Set Inactive' : 'Set Active'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Account Modal */}
      {modalOpen &&
        (() => {
          const isSelfEdit =
            modalMode === 'edit' &&
            Number(profile?.user_id) === Number(formState.user_id);

          return (
            <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="w-full max-w-lg rounded-2xl border border-gray-200 bg-white p-6 shadow-xl space-y-4">
                <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-4">
                  <div>
                    <h3 className="text-base font-bold text-gray-900">
                      {modalMode === 'create'
                        ? 'Add User Account'
                        : isSelfEdit
                          ? 'Edit Your Account'
                          : 'Edit Account'}
                    </h3>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {isSelfEdit
                        ? 'Update your full name, email address, or password.'
                        : 'Configure DWCC Id / Id, role, department, status, and credentials.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeModal}
                    className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {formError && (
                  <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-700">
                    {formError}
                  </div>
                )}

                <form onSubmit={handleSaveAccount} className="space-y-3.5 text-xs">
                  <div>
                    <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={formState.fullname}
                      onChange={(e) =>
                        setFormState((s) => ({
                          ...s,
                          fullname: e.target.value,
                        }))
                      }
                      placeholder="Enter full name"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                      Email Address
                    </label>
                    <input
                      type="email"
                      required
                      value={formState.email}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, email: e.target.value }))
                      }
                      placeholder="name@dwcc.edu.ph"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
                    />
                  </div>

                  {!isSelfEdit && (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <label className="block text-[11px] font-semibold text-gray-700">
                              DWCC ID / ID
                            </label>
                            {isAutoGeneratedRole && (
                              <button
                                type="button"
                                disabled={modalMode === 'edit'}
                                onClick={handleRegenerateId}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D4B2C] hover:text-[#153921] disabled:opacity-45 cursor-pointer"
                                title="Generate next ID"
                              >
                                <RefreshCw className="h-3 w-3" />
                                <span>Auto</span>
                              </button>
                            )}
                          </div>
                          <input
                            type="text"
                            required
                            readOnly={isAutoGeneratedRole}
                            value={formState.dwcc_id_number}
                            onChange={(e) =>
                              setFormState((s) => ({
                                ...s,
                                dwcc_id_number: e.target.value,
                              }))
                            }
                            placeholder={
                              isAutoGeneratedRole
                                ? 'Auto-generated ID'
                                : 'e.g., 12345'
                            }
                            className={`w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:border-[#1D4B2C] focus:outline-none ${
                              isAutoGeneratedRole
                                ? 'bg-[#E1EFE6]/50 text-[#1D4B2C] font-semibold cursor-not-allowed'
                                : 'bg-white'
                            }`}
                          />
                          <p className="text-[11px] text-gray-400 mt-1">
                            {idFormatHint}
                          </p>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                            Role
                          </label>
                          <select
                            required
                            value={formState.role_id}
                            onChange={(e) => handleRoleChange(e.target.value)}
                            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
                          >
                            <option value="">Select role</option>
                            {selectableRolesForModal.map((r) => (
                              <option key={r.role_id} value={r.role_id}>
                                {r.role_name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                            Department
                          </label>
                          <select
                            value={formState.department_id}
                            onChange={(e) =>
                              handleDepartmentChange(e.target.value)
                            }
                            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
                          >
                            <option value="">Select department</option>
                            {departments.map((d) => (
                              <option
                                key={d.department_id}
                                value={d.department_id}
                              >
                                {d.department_code}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                            Account Status
                          </label>
                          <select
                            value={formState.account_status}
                            onChange={(e) =>
                              setFormState((s) => ({
                                ...s,
                                account_status: e.target.value,
                              }))
                            }
                            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
                          >
                            <option value="Active">Active</option>
                            <option value="Inactive">Inactive</option>
                            <option value="Pending">Pending</option>
                            <option value="Closed">Closed</option>
                          </select>
                        </div>
                      </div>
                    </>
                  )}

                  {/* Password Fields */}
                  <div className="pt-1">
                    {modalMode !== 'create' && !showPasswordFields ? (
                      <button
                        type="button"
                        onClick={() => {
                          setFormError('');
                          setNewPassword('');
                          setConfirmPassword('');
                          setShowNewPassword(false);
                          setShowConfirmPassword(false);
                          setShowPasswordFields(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#C6DFCF] bg-[#E1EFE6]/70 px-3.5 py-2 text-xs font-semibold text-[#1D4B2C] hover:bg-[#E1EFE6] transition cursor-pointer"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        <span>Change Password</span>
                      </button>
                    ) : (
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[11px] font-bold text-gray-800">
                            {modalMode === 'create'
                              ? 'Initial Password'
                              : 'Change Password'}
                          </span>
                          {modalMode !== 'create' && (
                            <button
                              type="button"
                              onClick={() => {
                                setFormError('');
                                resetPasswordSection();
                              }}
                              className="text-xs font-medium text-gray-500 hover:text-gray-700 cursor-pointer"
                            >
                              Cancel
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-1 gap-3.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                              {modalMode === 'create'
                                ? 'Password'
                                : 'New Password'}
                            </label>
                            <div className="relative">
                              <input
                                type={showNewPassword ? 'text' : 'password'}
                                minLength={8}
                                required={modalMode === 'create'}
                                autoComplete="new-password"
                                value={newPassword}
                                onChange={(e) => setNewPassword(e.target.value)}
                                placeholder="Min. 8 chars with number & symbol"
                                className="w-full pl-3.5 pr-9 py-2.5 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setShowNewPassword((prev) => !prev)
                                }
                                aria-label={
                                  showNewPassword
                                    ? 'Hide password'
                                    : 'Show password'
                                }
                                title={
                                  showNewPassword
                                    ? 'Hide password'
                                    : 'Show password'
                                }
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                              >
                                {showNewPassword ? (
                                  <EyeOff className="h-4 w-4" />
                                ) : (
                                  <Eye className="h-4 w-4" />
                                )}
                              </button>
                            </div>
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                              {modalMode === 'create'
                                ? 'Confirm Password'
                                : 'Confirm New Password'}
                            </label>
                            <div className="relative">
                              <input
                                type={showConfirmPassword ? 'text' : 'password'}
                                minLength={8}
                                required={modalMode === 'create'}
                                autoComplete="new-password"
                                value={confirmPassword}
                                onChange={(e) =>
                                  setConfirmPassword(e.target.value)
                                }
                                placeholder="Re-enter password"
                                className="w-full pl-3.5 pr-9 py-2.5 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setShowConfirmPassword((prev) => !prev)
                                }
                                aria-label={
                                  showConfirmPassword
                                    ? 'Hide confirm password'
                                    : 'Show confirm password'
                                }
                                title={
                                  showConfirmPassword
                                    ? 'Hide confirm password'
                                    : 'Show confirm password'
                                }
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                              >
                                {showConfirmPassword ? (
                                  <EyeOff className="h-4 w-4" />
                                ) : (
                                  <Eye className="h-4 w-4" />
                                )}
                              </button>
                            </div>
                          </div>
                        </div>

                        <p className="text-[11px] text-gray-400 mt-1.5">
                          Must be at least 8 characters long and include at
                          least one number (0–9) and one special character
                          (e.g., !@#$%).
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-gray-100">
                    <button
                      type="button"
                      onClick={closeModal}
                      disabled={submittingForm}
                      className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submittingForm}
                      className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {submittingForm
                        ? 'Saving...'
                        : modalMode === 'create'
                          ? 'Create Account'
                          : 'Save Changes'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          );
        })()}

      {/* Add Academic Year Modal with Year-Only Calendar Picker (2025 onwards) */}
      {syModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="isso-sy-modal-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-4">
              <div>
                <h3
                  id="isso-sy-modal-title"
                  className="text-base font-bold text-gray-900"
                >
                  Add Academic Year
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Pick the starting year from the calendar (2025 onwards); the end year updates automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!savingSy) {
                    setYearPickerOpen(false);
                    setSyModalOpen(false);
                  }
                }}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {activeAcademicYear ? (
              <div className="rounded-xl border border-[#C6DFCF] bg-[#F2F7F4] px-3.5 py-2.5 text-xs text-[#1D4B2C] flex items-center justify-between">
                <span className="font-medium">Currently Active A.Y.:</span>
                <span className="font-bold">
                  {formatDisplaySY(activeAcademicYear)}
                  {activeSemester ? ` · ${activeSemester}` : ''}
                </span>
              </div>
            ) : (
              <div className="rounded-xl border border-gray-200 bg-[#FAFDFB] px-3.5 py-2.5 text-xs text-gray-600 flex items-center justify-between">
                <span className="font-medium">Current Status:</span>
                <span className="font-bold">No active term</span>
              </div>
            )}

            {syError && (
              <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-700">
                {syError}
              </div>
            )}

            <form
              onSubmit={handleCreateAcademicYear}
              className="space-y-3.5 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="relative" ref={yearPickerRef}>
                  <label
                    htmlFor="isso-sy-from-btn"
                    className="block text-[11px] font-semibold text-gray-700 mb-1.5"
                  >
                    From (Year)
                  </label>
                  <button
                    id="isso-sy-from-btn"
                    type="button"
                    onClick={() => {
                      const currentFrom =
                        Number(newSyForm.from_year) || MIN_ACADEMIC_FROM_YEAR;
                      setYearPickerDecadeStart(
                        Math.floor(currentFrom / 10) * 10
                      );
                      setYearPickerOpen((prev) => !prev);
                    }}
                    className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-gray-200 bg-white font-mono font-semibold text-gray-900 hover:border-[#1D4B2C] focus:border-[#1D4B2C] focus:outline-none transition cursor-pointer"
                  >
                    <span>{newSyForm.from_year || 'Select year'}</span>
                    <Calendar className="h-4 w-4 text-[#1D4B2C]" />
                  </button>

                  {yearPickerOpen && (
                    <div
                      className="absolute left-0 top-full mt-1.5 z-50 w-64 rounded-2xl border border-gray-200 bg-white p-3 shadow-xl"
                      role="region"
                      aria-label="Select starting academic year"
                    >
                      <div className="flex items-center justify-between pb-2 mb-2 border-b border-gray-100">
                        <button
                          type="button"
                          disabled={yearPickerDecadeStart <= 2020}
                          onClick={() =>
                            setYearPickerDecadeStart((d) =>
                              Math.max(2020, d - 10)
                            )
                          }
                          aria-label="Previous decade"
                          className="rounded-lg p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <ChevronLeft className="h-4 w-4" />
                        </button>
                        <span className="text-xs font-bold text-gray-800 tabular-nums">
                          {yearPickerDecadeStart} – {yearPickerDecadeStart + 9}
                        </span>
                        <button
                          type="button"
                          disabled={
                            yearPickerDecadeStart >= MAX_ACADEMIC_FROM_YEAR
                          }
                          onClick={() =>
                            setYearPickerDecadeStart((d) =>
                              Math.min(MAX_ACADEMIC_FROM_YEAR, d + 10)
                            )
                          }
                          aria-label="Next decade"
                          className="rounded-lg p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        {decadeYearsGrid.map((yr) => {
                          const isDisabled =
                            yr < MIN_ACADEMIC_FROM_YEAR ||
                            yr > MAX_ACADEMIC_FROM_YEAR;
                          const isOutsideDecade =
                            yr < yearPickerDecadeStart ||
                            yr > yearPickerDecadeStart + 9;
                          const isSelected =
                            String(yr) === String(newSyForm.from_year);

                          return (
                            <button
                              key={yr}
                              type="button"
                              disabled={isDisabled}
                              onClick={() => handleSelectFromYear(yr)}
                              className={`rounded-xl py-2 text-xs font-mono font-semibold transition ${
                                isSelected
                                  ? 'bg-[#1D4B2C] text-white shadow-2xs cursor-pointer'
                                  : isDisabled
                                    ? 'text-gray-300 bg-gray-50/60 line-through opacity-45 cursor-not-allowed'
                                    : isOutsideDecade
                                      ? 'text-gray-400 hover:bg-gray-100 cursor-pointer'
                                      : 'text-gray-800 hover:bg-[#E1EFE6] hover:text-[#1D4B2C] cursor-pointer'
                              }`}
                            >
                              {yr}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="isso-sy-to-input"
                    className="block text-[11px] font-semibold text-gray-700 mb-1.5"
                  >
                    To (Automated)
                  </label>
                  <input
                    id="isso-sy-to-input"
                    type="text"
                    readOnly
                    disabled
                    value={computeToYear(newSyForm.from_year)}
                    placeholder="Auto"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-[#FAFDFB] font-mono font-semibold text-gray-600 cursor-not-allowed"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="isso-sy-semester-select"
                  className="block text-[11px] font-semibold text-gray-700 mb-1.5"
                >
                  Active Semester
                </label>
                <select
                  id="isso-sy-semester-select"
                  value={newSyForm.active_semester}
                  onChange={(e) =>
                    setNewSyForm((prev) => ({
                      ...prev,
                      active_semester: e.target.value,
                    }))
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-900 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
                >
                  {SEMESTER_OPTIONS.map((sem) => (
                    <option key={sem} value={sem}>
                      {sem}
                    </option>
                  ))}
                </select>
              </div>

              <div className="rounded-xl border border-[#C6DFCF] bg-[#E1EFE6]/50 px-3.5 py-2.5 text-xs text-[#1D4B2C]">
                <label className="flex items-center gap-2 font-semibold cursor-not-allowed">
                  <input
                    type="checkbox"
                    checked
                    disabled
                    readOnly
                    className="rounded border-[#1D4B2C] text-[#1D4B2C]"
                  />
                  <span>Automatically saved as active academic year</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  disabled={savingSy}
                  onClick={() => {
                    setYearPickerOpen(false);
                    setSyModalOpen(false);
                  }}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {savingSy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{savingSy ? 'Saving...' : 'Save Academic Year'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manage Departments Modal (Create, Edit, Delete) */}
      {deptModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="manage-dept-modal-title"
        >
          <div className="w-full max-w-2xl rounded-2xl border border-gray-200 bg-white p-6 shadow-xl space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-4 shrink-0">
              <div>
                <h3
                  id="manage-dept-modal-title"
                  className="text-base font-bold text-gray-900"
                >
                  Manage Departments
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Add, edit, or delete DWCC department codes, names, and maximum year levels used across accounts and events.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!savingDept && !updatingDeptId && !deletingDeptId) {
                    setDeptModalOpen(false);
                  }
                }}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {deptError && (
              <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-700 shrink-0">
                {deptError}
              </div>
            )}

            {deptSuccessMsg && (
              <div className="p-3 rounded-xl border border-[#C6DFCF] bg-[#F2F7F4] text-xs text-[#1D4B2C] shrink-0">
                {deptSuccessMsg}
              </div>
            )}

            {/* Add New Department Inline Form */}
            <form
              onSubmit={handleCreateDepartment}
              className="rounded-xl border border-[#DCE8E0] bg-[#FAFDFB] p-4 space-y-2.5 shrink-0"
            >
              <p className="text-xs font-bold text-gray-900">
                Add New Department
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-[0.26fr_0.5fr_0.24fr_auto] gap-2.5 items-end">
                <div>
                  <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                    Code
                  </label>
                  <input
                    type="text"
                    required
                    value={newDeptForm.department_code}
                    onChange={(e) =>
                      setNewDeptForm((prev) => ({
                        ...prev,
                        department_code: e.target.value.toUpperCase(),
                      }))
                    }
                    placeholder="e.g., SIT"
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs text-gray-900 uppercase font-mono focus:border-[#1D4B2C] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                    Department Name
                  </label>
                  <input
                    type="text"
                    required
                    value={newDeptForm.department_name}
                    onChange={(e) =>
                      setNewDeptForm((prev) => ({
                        ...prev,
                        department_name: e.target.value,
                      }))
                    }
                    placeholder="e.g., School of Information Technology"
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs text-gray-900 focus:border-[#1D4B2C] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                    Max Year
                  </label>
                  <select
                    value={newDeptForm.max_year_level}
                    onChange={(e) =>
                      setNewDeptForm((prev) => ({
                        ...prev,
                        max_year_level: Number(e.target.value),
                      }))
                    }
                    aria-label="New department max year level"
                    className="w-full rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-xs font-medium text-gray-900 focus:border-[#1D4B2C] focus:outline-none"
                  >
                    {MAX_YEAR_LEVEL_OPTIONS.map((yr) => (
                      <option key={yr} value={yr}>
                        {formatYearLevelLabel(yr)}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={savingDept}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1D4B2C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#153921] disabled:opacity-50 transition cursor-pointer"
                >
                  {savingDept ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  <span>{savingDept ? 'Adding...' : 'Add'}</span>
                </button>
              </div>
              <p className="text-[11px] text-gray-400">
                Used in auto-generated IDs (e.g., OFF-CODE-001), year-level validation, and directory filters.
              </p>
            </form>

            {/* Existing Departments List */}
            <div className="flex-1 overflow-y-auto rounded-xl border border-gray-100">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#FAFDFB] border-b border-gray-100 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                    <th className="py-3 px-4 w-24">Code</th>
                    <th className="py-3 px-3">Department Name</th>
                    <th className="py-3 px-3 text-center w-28">Max Year</th>
                    <th className="py-3 px-4 text-right w-32">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {departments.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="py-8 text-center text-gray-400"
                      >
                        No departments configured yet.
                      </td>
                    </tr>
                  ) : (
                    departments.map((dept, idx) => {
                      const isEditing =
                        Number(editingDeptId) === Number(dept.department_id);
                      const isUpdating =
                        Number(updatingDeptId) === Number(dept.department_id);
                      const isDeleting =
                        Number(deletingDeptId) === Number(dept.department_id);
                      const isConfirmingDelete =
                        Number(confirmDeleteDeptId) ===
                        Number(dept.department_id);

                      return (
                        <tr
                          key={dept.department_id}
                          className={`${
                            idx % 2 === 1 ? 'bg-[#FAFDFB]/70' : 'bg-white'
                          } hover:bg-[#F2F7F4]/70 transition-colors`}
                        >
                          <td className="py-3 px-4 font-mono font-bold text-gray-900 align-middle">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editDeptForm.department_code}
                                onChange={(e) =>
                                  setEditDeptForm((prev) => ({
                                    ...prev,
                                    department_code: e.target.value.toUpperCase(),
                                  }))
                                }
                                className="w-full rounded-lg border border-[#1D4B2C] bg-white px-2 py-1 text-xs font-mono uppercase text-gray-900 focus:outline-none"
                              />
                            ) : (
                              dept.department_code || '—'
                            )}
                          </td>

                          <td className="py-3 px-3 text-gray-700 align-middle">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editDeptForm.department_name}
                                onChange={(e) =>
                                  setEditDeptForm((prev) => ({
                                    ...prev,
                                    department_name: e.target.value,
                                  }))
                                }
                                className="w-full rounded-lg border border-[#1D4B2C] bg-white px-2 py-1 text-xs text-gray-900 focus:outline-none"
                              />
                            ) : (
                              dept.department_name || '—'
                            )}
                          </td>

                          <td className="py-3 px-3 text-center align-middle whitespace-nowrap">
                            {isEditing ? (
                              <select
                                value={editDeptForm.max_year_level}
                                onChange={(e) =>
                                  setEditDeptForm((prev) => ({
                                    ...prev,
                                    max_year_level: Number(e.target.value),
                                  }))
                                }
                                aria-label="Edit max year level"
                                className="w-full rounded-lg border border-[#1D4B2C] bg-white px-1.5 py-1 text-xs font-medium text-gray-900 focus:outline-none"
                              >
                                {MAX_YEAR_LEVEL_OPTIONS.map((yr) => (
                                  <option key={yr} value={yr}>
                                    {formatYearLevelLabel(yr)}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="inline-flex items-center rounded-full border border-[#C6DFCF] bg-[#F2F7F4] px-2.5 py-0.5 text-[11px] font-semibold text-[#1D4B2C]">
                                {formatYearLevelLabel(dept.max_year_level || 4)}
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap align-middle">
                            {isEditing ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isUpdating}
                                  onClick={() =>
                                    handleUpdateDepartment(dept.department_id)
                                  }
                                  title="Save department"
                                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#1D4B2C] px-2.5 text-[11px] font-semibold text-white hover:bg-[#153921] disabled:opacity-50 cursor-pointer"
                                >
                                  {isUpdating ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Check className="h-3 w-3" />
                                  )}
                                  <span>Save</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isUpdating}
                                  onClick={cancelEditDepartment}
                                  title="Cancel edit"
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ) : isConfirmingDelete ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => handleDeleteDepartment(dept)}
                                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#c53b2b] px-2.5 text-[11px] font-semibold text-white hover:bg-[#a93022] disabled:opacity-50 cursor-pointer"
                                >
                                  {isDeleting && (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  )}
                                  <span>Confirm</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => setConfirmDeleteDeptId(null)}
                                  className="inline-flex h-7 items-center rounded-lg border border-gray-200 bg-white px-2 text-[11px] font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => startEditDepartment(dept)}
                                  title={`Edit ${dept.department_code}`}
                                  aria-label={`Edit ${dept.department_code}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-gray-200 bg-white text-[#1D4B2C] hover:border-[#C6DFCF] hover:bg-[#F2F7F4] transition cursor-pointer"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeptError('');
                                    setDeptSuccessMsg('');
                                    setConfirmDeleteDeptId(dept.department_id);
                                  }}
                                  title={`Delete ${dept.department_code}`}
                                  aria-label={`Delete ${dept.department_code}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-rose-200/80 bg-rose-50 text-rose-700 hover:bg-rose-100 transition cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-end pt-2 border-t border-gray-100 shrink-0">
              <button
                type="button"
                disabled={
                  savingDept || Boolean(updatingDeptId) || Boolean(deletingDeptId)
                }
                onClick={() => setDeptModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}