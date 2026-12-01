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
  Trash2,
  Loader2,
  RefreshCw,
  KeyRound,
  CalendarPlus,
  Eye,
  EyeOff,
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
const SEMESTER_OPTIONS = ['1st Semester', '2nd Semester', 'Summer'];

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
    return String(localStorage.getItem(SHARED_ACTIVE_SEM_KEY) || '').trim();
  } catch {
    return '';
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
      error: 'Enter a valid 4-digit "From" year (e.g., 2026).',
    };
  }

  const startYear = Number(fromClean);
  if (startYear < 2000 || startYear > 2100) {
    return {
      valid: false,
      normalizedSY: '',
      error: '"From" year must be between 2000 and 2100.',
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

  if (startYear < 2000 || startYear > 2100 || endYear !== startYear + 1) {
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
  let maxStart = 2025;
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
  return String(maxStart);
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

/**
 * Returns auto-ID config for non-ISSO roles:
 * - Officer -> OFF-(School Code)-(Number)
 * - Adviser -> ADV-(School Code)-(Number)
 * - Admin Personnel -> ADM-(Number)
 * - Student / others -> null (manual entry)
 */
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
  if (status === 'Inactive') {
    return 'bg-gray-100 text-gray-600 border-gray-200';
  }
  return 'bg-emerald-50 text-emerald-700 border-emerald-200/80';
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
  const [deletingUserId, setDeletingUserId] = useState(null);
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

  // Status confirmation pop-up state
  const [statusModalTarget, setStatusModalTarget] = useState(null); // { account, nextStatus }

  // Delete confirmation pop-up state
  const [deleteModalTarget, setDeleteModalTarget] = useState(null);

  const hasLoadedOnceRef = useRef(false);
  const fetchSeqRef = useRef(0);

  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [savingDept, setSavingDept] = useState(false);
  const [deptError, setDeptError] = useState('');
  const [newDeptForm, setNewDeptForm] = useState({
    department_code: '',
    department_name: '',
  });

  // Add Academic Year modal state (ISSO — always saved as active)
  const [academicYearsList, setAcademicYearsList] = useState(() =>
    readStoredSchoolYears()
  );
  const [syModalOpen, setSyModalOpen] = useState(false);
  const [savingSy, setSavingSy] = useState(false);
  const [syError, setSyError] = useState('');
  const [newSyForm, setNewSyForm] = useState({
    from_year: '',
    to_year: '',
    active_semester: '1st Semester',
    set_active: true,
  });

  const syncActiveAcademicTerm = useCallback((termSource = {}) => {
    const rawSY =
      termSource?.activeAcademicYear ??
      termSource?.active_academic_year ??
      termSource?.activeSchoolYear ??
      termSource?.active_school_year ??
      '';
    const parsedSY = parseAndValidateSchoolYear(rawSY);
    if (parsedSY.valid) {
      setActiveAcademicYear(parsedSY.normalized);
      try {
        localStorage.setItem(SHARED_ACTIVE_SY_KEY, parsedSY.normalized);
      } catch {
        // Ignore storage errors
      }
    }

    const rawSem =
      termSource?.activeSemester ?? termSource?.active_semester ?? '';
    const cleanSem = String(rawSem || '').trim();
    if (cleanSem) {
      setActiveSemester(cleanSem);
      try {
        localStorage.setItem(SHARED_ACTIVE_SEM_KEY, cleanSem);
      } catch {
        // Ignore storage errors
      }
    }

    const rawYears = Array.isArray(termSource?.schoolYears)
      ? termSource.schoolYears
      : Array.isArray(termSource?.academicYears)
        ? termSource.academicYears.map((row) => row?.school_year || row)
        : [];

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

  const handleOpenAddAcademicYear = () => {
    const initialFrom = suggestNextFromYear(academicYearOptions);
    setSyError('');
    setNewSyForm({
      from_year: initialFrom,
      to_year: computeToYear(initialFrom),
      active_semester: activeSemester || '1st Semester',
      set_active: true,
    });
    setSyModalOpen(true);
  };

  const handleFromYearChange = (rawVal) => {
    const digitsOnly = String(rawVal || '').replace(/\D/g, '').slice(0, 4);
    setNewSyForm((prev) => ({
      ...prev,
      from_year: digitsOnly,
      to_year: computeToYear(digitsOnly),
      set_active: true,
    }));
  };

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
    const cleanSemester = newSyForm.active_semester || '1st Semester';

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
      setNewSyForm({
        from_year: '',
        to_year: '',
        active_semester: '1st Semester',
        set_active: true,
      });
      setBanner({
        type: 'success',
        text: `Academic year ${formatDisplaySY(cleanYear)} (${cleanSemester}) saved as active.`,
      });
    } catch (err) {
      setSyError(err?.message || 'Failed to save academic year.');
    } finally {
      setSavingSy(false);
    }
  }

  async function handleCreateDepartment(e) {
    e.preventDefault();
    setDeptError('');
    setBanner(null);

    const code = String(newDeptForm.department_code || '').trim().toUpperCase();
    const name = String(newDeptForm.department_name || '').trim();

    if (!code || !name) {
      setDeptError('Department code and department name are required.');
      return;
    }

    setSavingDept(true);
    try {
      const res = await callProxy('createIssoDepartment', {
        department_code: code,
        department_name: name,
      });

      if (res?.error) {
        setDeptError(res.error);
        setBanner({
          type: 'error',
          text: res.error,
        });
        return;
      }

      const createdDept = res?.data;
      if (createdDept) {
        setDepartments((prev) => {
          const exists = prev.some(
            (item) => Number(item.department_id) === Number(createdDept.department_id)
          );
          return exists ? prev : [...prev, createdDept];
        });
        setFormState((prev) => ({
          ...prev,
          department_id: String(createdDept.department_id),
        }));
      }

      setDeptModalOpen(false);
      setNewDeptForm({ department_code: '', department_name: '' });
      setBanner({
        type: 'success',
        text: `Department "${createdDept?.department_code || code}" (${
          createdDept?.department_name || name
        }) added.`,
      });
    } catch (err) {
      const message = err?.message || 'Failed to add department.';
      setDeptError(message);
      setBanner({
        type: 'error',
        text: message,
      });
    } finally {
      setSavingDept(false);
    }
  }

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

  const selectableRolesForModal = useMemo(() => {
    if (modalMode === 'create') {
      return roles.filter((r) => !isIssoSuperAdminRole(r.role_name));
    }
    return roles;
  }, [roles, modalMode]);

  const selectedRoleObj = useMemo(
    () => roles.find((r) => String(r.role_id) === String(formState.role_id)) || null,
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
      dwcc_id_number: autoId || (modalMode === 'create' ? '' : prev.dwcc_id_number),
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
      if (roleFilter !== 'ALL' && acc.role_name !== roleFilter) {
        return false;
      }

      if (departmentFilter !== 'ALL') {
        const deptCode = acc.department_code || 'Campus-Wide';
        if (deptCode !== departmentFilter) {
          return false;
        }
      }

      const normalizedStatus = acc.account_status === 'Inactive' ? 'Inactive' : 'Active';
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
    searchQuery,
    roleFilter,
    departmentFilter,
    statusFilter,
    academicYearFilter,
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
      account_status: acc.account_status === 'Inactive' ? 'Inactive' : 'Active',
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
    if (statusModalTarget && togglingUserId === statusModalTarget.account?.user_id) {
      return;
    }
    setStatusModalTarget(null);
  };

  const openDeleteConfirmModal = (acc) => {
    if (!acc?.user_id) return;
    if (Number(profile?.user_id) === Number(acc.user_id)) return;
    if (deletingUserId === acc.user_id) return;
    setDeleteModalTarget(acc);
  };

  const closeDeleteConfirmModal = () => {
    if (deleteModalTarget && deletingUserId === deleteModalTarget.user_id) {
      return;
    }
    setDeleteModalTarget(null);
  };

  const handleSaveAccount = async (e) => {
    e.preventDefault();
    setFormError('');

    const isSelfEdit =
      modalMode === 'edit' &&
      Number(profile?.user_id) === Number(formState.user_id);

    if (modalMode === 'create' && isIssoSuperAdminRole(selectedRoleObj?.role_name)) {
      setFormError('ISSO only has one account and cannot create another ISSO account.');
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
        setFormError('Change password and confirm change password do not match.');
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

    const cleanEmail = cleanRetiredEmailPrefix(formState.email).trim().toLowerCase();

    if (isSelfEdit) {
      if (!formState.fullname.trim() || !cleanEmail) {
        setFormError('Full name and Gmail are required.');
        return;
      }
    } else if (
      !finalId ||
      !formState.fullname.trim() ||
      !cleanEmail ||
      !formState.role_id
    ) {
      setFormError('ID, full name, Gmail, and role are required.');
      return;
    }

    const cleanStatus = formState.account_status === 'Inactive' ? 'Inactive' : 'Active';
    const passwordToSend = showPasswordFields && newPassword ? newPassword : '';
    const deptIdNum = formState.department_id ? Number(formState.department_id) : null;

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
          origin: typeof window !== 'undefined' ? window.location.origin : undefined,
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

      const isClosed = nextStatus === 'Inactive';
      setBanner({
        type: 'success',
        text: isClosed
          ? `Closed account for ${acc.fullname}.`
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

  const handleConfirmDeleteAccount = async () => {
    const acc = deleteModalTarget;
    if (!acc?.user_id) return;
    if (Number(profile?.user_id) === Number(acc.user_id)) return;

    setDeletingUserId(acc.user_id);
    setBanner(null);

    try {
      const res = await callProxy('deleteIssoAccount', {
        user_id: acc.user_id,
      });

      if (res?.error) {
        setBanner({
          type: 'error',
          text: res.error,
        });
        return;
      }

      setAccounts((prev) =>
        prev.filter((item) => Number(item.user_id) !== Number(acc.user_id))
      );
      setBanner({
        type: 'success',
        text: `Deleted account for ${acc.fullname}${
          acc.dwcc_id_number ? ` (${acc.dwcc_id_number})` : ''
        }.`,
      });

      setDeleteModalTarget(null);
      await fetchAccountsDirectory();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err?.message || 'Failed to delete account.',
      });
    } finally {
      setDeletingUserId(null);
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
    if (!autoIdConfig) return 'Enter student ID number.';
    if (autoIdConfig.requiresSchoolCode) {
      const schoolCode = selectedDeptObj?.department_code || 'SCHOOL';
      return `Format: ${autoIdConfig.prefix}-${schoolCode}-(Number)`;
    }
    return `Format: ${autoIdConfig.prefix}-(Number)`;
  }, [autoIdConfig, selectedDeptObj]);

  const statusTargetAccount = statusModalTarget?.account || null;
  const isClosingTarget = statusModalTarget?.nextStatus === 'Inactive';
  const isTogglingTarget =
    statusTargetAccount && togglingUserId === statusTargetAccount.user_id;
  const isDeletingTarget =
    deleteModalTarget && deletingUserId === deleteModalTarget.user_id;

  return (
    <SidebarLayout
      key={notifRefreshKey}
      portalLabel="ISSO WORKSPACE"
      sectionLabel="ADMINISTRATION"
      navItems={ISSO_NAV_ITEMS}
      headerTitle="Account Management"
      headerSubtitle="Manage campus identities, access, and account status."
      footerTagline="DWCC · Information Systems & Security Office"
    >
      <div className="space-y-6">
        {/* Top Page Title & Action Buttons */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
              Account Management
            </h1>
            <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
              Manage campus identities, access, and account status.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeAcademicYear && (
              <div
                className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900"
                title="Currently active academic year"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-600" />
                <span>
                  Active A.Y.: {formatDisplaySY(activeAcademicYear)}
                  {activeSemester ? ` · ${activeSemester}` : ''}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={handleOpenAddAcademicYear}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-2 text-xs font-medium text-emerald-800 hover:bg-emerald-100 transition"
            >
              <CalendarPlus className="h-3.5 w-3.5" />
              <span>Add Academic Year</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setDeptError('');
                setNewDeptForm({ department_code: '', department_name: '' });
                setDeptModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 transition"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Dept</span>
            </button>

            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 transition"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Account</span>
            </button>
          </div>
        </div>

        {/* Feedback Banner */}
        {banner && (
          <div
            role="alert"
            className={`flex items-start justify-between gap-4 rounded-xl border px-4 py-3 text-xs sm:text-sm ${
              banner.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs font-semibold underline opacity-80 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Filter Controls Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.5fr_0.9fr_0.9fr_1fr_0.9fr] gap-4">
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1.5">
              Search accounts
            </label>
            <div className="relative">
              <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search ID, name, Gmail or RFID UID"
                className="w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 py-2 text-xs sm:text-sm text-gray-900 placeholder:text-gray-400 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1.5">
              Role
            </label>
            <select
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs sm:text-sm text-gray-800 focus:border-emerald-600 focus:outline-none"
            >
              <option value="ALL">All roles</option>
              {roles.map((r) => (
                <option key={r.role_id} value={r.role_name}>
                  {r.role_name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1.5">
              Department
            </label>
            <select
              value={departmentFilter}
              onChange={(e) => {
                setDepartmentFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs sm:text-sm text-gray-800 focus:border-emerald-600 focus:outline-none"
            >
              <option value="ALL">All departments</option>
              {departmentOptions.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1.5">
              Status
            </label>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs sm:text-sm text-gray-800 focus:border-emerald-600 focus:outline-none"
            >
              <option value="ALL">All statuses</option>
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
              <option value="Pending">Pending</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1.5">
              Academic Year
            </label>
            <select
              value={academicYearFilter}
              onChange={(e) => {
                setAcademicYearFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs sm:text-sm text-gray-800 focus:border-emerald-600 focus:outline-none"
            >
              <option value="ALL">All academic years</option>
              {academicYearOptions.map((sy) => (
                <option key={sy} value={sy}>
                  {formatDisplaySY(sy)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Directory Section Header */}
        <div className="flex flex-wrap items-baseline justify-between gap-2 pt-1">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-base sm:text-lg font-semibold text-gray-900">
              All accounts
            </h2>
            <span className="text-xs text-gray-400 tabular-nums">
              {loading
                ? 'Loading...'
                : `${filteredAccounts.length.toLocaleString()} accounts`}
            </span>
          </div>

          {syncedTimeLabel && (
            <span className="text-xs text-gray-400">
              Synced today at {syncedTimeLabel}
            </span>
          )}
        </div>

        {/* Main Accounts Table Card */}
        <section className="rounded-xl border border-gray-200/85 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-emerald-50/45 border-b border-gray-200/70 text-[11px] font-medium text-gray-500">
                  <th className="py-3 px-4 font-medium">DWCC ID</th>
                  <th className="py-3 px-4 font-medium">Name</th>
                  <th className="py-3 px-4 font-medium">Gmail</th>
                  <th className="py-3 px-4 font-medium">Role</th>
                  <th className="py-3 px-4 font-medium">Department</th>
                  <th className="py-3 px-4 font-medium">RFID UID</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Actions</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-gray-100 text-xs sm:text-[13px]">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-gray-400">
                      Loading campus accounts...
                    </td>
                  </tr>
                ) : paginatedAccounts.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-gray-400">
                      No matching accounts found.
                    </td>
                  </tr>
                ) : (
                  paginatedAccounts.map((acc, idx) => {
                    const isSelf = Number(profile?.user_id) === Number(acc.user_id);
                    const displayStatus =
                      acc.account_status === 'Inactive' ? 'Inactive' : 'Active';
                    const isActive = displayStatus === 'Active';
                    const hasUnlinkedAuth = !acc.auth_user_id;
                    const displayEmail = cleanRetiredEmailPrefix(acc.email || '') || '—';
                    const isToggling = togglingUserId === acc.user_id;
                    const isDeleting = deletingUserId === acc.user_id;
                    const rowTint = idx % 2 === 1 ? 'bg-emerald-50/35' : 'bg-white';

                    return (
                      <tr
                        key={acc.user_id}
                        className={`${rowTint} hover:bg-gray-50/80 transition-colors`}
                      >
                        <td className="py-3.5 px-4 text-gray-500 tabular-nums whitespace-nowrap">
                          {acc.dwcc_id_number || '—'}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-gray-900 whitespace-nowrap">
                          {acc.fullname || '—'}
                        </td>
                        <td className="py-3.5 px-4 text-gray-500 whitespace-nowrap">
                          {displayEmail}
                        </td>
                        <td className="py-3.5 px-4 text-gray-700 whitespace-nowrap">
                          {acc.role_name}
                        </td>
                        <td className="py-3.5 px-4 text-gray-700 whitespace-nowrap">
                          {acc.department_code || '—'}
                        </td>
                        <td className="py-3.5 px-4 text-gray-500 font-mono text-xs whitespace-nowrap">
                          {acc.rfid_tag_uid || '—'}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${getStatusBadgeStyle(
                              displayStatus
                            )}`}
                          >
                            {displayStatus}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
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
                                disabled={isToggling || isDeleting}
                                onClick={() => openEditModal(acc)}
                                title="Edit account"
                                aria-label={`Edit ${acc.fullname}`}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-emerald-700 hover:border-emerald-300 hover:bg-emerald-50 disabled:opacity-50 transition"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}

                            {isSelf ? (
                              <span
                                title="Your current account cannot be closed or deleted"
                                className="inline-flex h-8 items-center rounded-lg border border-gray-200 bg-gray-50 px-2 text-[11px] font-medium text-gray-400"
                              >
                                You
                              </span>
                            ) : (
                              <>
                                {!hasUnlinkedAuth && (
                                  <button
                                    type="button"
                                    disabled={isToggling || isDeleting}
                                    onClick={() => openStatusConfirmModal(acc)}
                                    title={isActive ? 'Close account' : 'Reopen account'}
                                    aria-label={
                                      isActive
                                        ? `Close ${acc.fullname}`
                                        : `Reopen ${acc.fullname}`
                                    }
                                    className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition disabled:opacity-50 ${
                                      isActive
                                        ? 'border-amber-200 bg-amber-50/70 text-amber-800 hover:bg-amber-100'
                                        : 'border-emerald-200 bg-emerald-50/70 text-emerald-700 hover:bg-emerald-100'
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

                                <button
                                  type="button"
                                  disabled={isDeleting || isToggling}
                                  onClick={() => openDeleteConfirmModal(acc)}
                                  title="Delete account"
                                  aria-label={`Delete ${acc.fullname}`}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50/70 text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition"
                                >
                                  {isDeleting ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-3.5 w-3.5" />
                                  )}
                                </button>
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

          {/* Pagination Footer */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3 border-t border-gray-100 bg-white text-xs text-gray-400">
            <span className="tabular-nums">
              Showing {rangeStart}–{rangeEnd} of {filteredAccounts.length.toLocaleString()}{' '}
              accounts
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-45"
              >
                <span aria-hidden="true">←</span>
                <span>Previous</span>
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-45"
              >
                <span>Next</span>
                <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>
        </section>

        {/* Bottom Account Access Guidance Strip */}
        <section className="rounded-xl border border-emerald-200/70 bg-emerald-50/35 px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">Account access</h3>
            <p className="text-xs text-gray-500 mt-0.5">
              Closing an account disables sign-in while preserving records. Reopening restores sign-in and permissions.
            </p>
          </div>
          <span className="text-xs text-gray-400 shrink-0">
            Your current account cannot be closed or deleted.
          </span>
        </section>
      </div>

      {/* Delete Account Confirmation Pop-up */}
      {deleteModalTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
        >
          <div className="w-full max-w-[460px] rounded-2xl border border-gray-200/90 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3
                  id="delete-modal-title"
                  className="text-lg font-bold tracking-tight text-gray-900"
                >
                  Delete account?
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  {deleteModalTarget.fullname || '—'}
                  {deleteModalTarget.dwcc_id_number
                    ? ` - ${deleteModalTarget.dwcc_id_number}`
                    : ''}
                </p>
              </div>

              <button
                type="button"
                onClick={closeDeleteConfirmModal}
                disabled={isDeletingTarget}
                aria-label="Close delete modal"
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 disabled:opacity-45 transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-4 text-xs sm:text-[13px] leading-relaxed text-gray-600">
              This will permanently remove this account and its login access. Consider closing the account instead if you want to keep its profile history.
            </p>

            <div className="mt-4 rounded-xl border border-rose-200/80 bg-rose-50/60 px-3.5 py-2.5 text-xs text-rose-800">
              Gmail: {cleanRetiredEmailPrefix(deleteModalTarget.email || '') || '—'} · Role:{' '}
              {deleteModalTarget.role_name || '—'}
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={closeDeleteConfirmModal}
                disabled={isDeletingTarget}
                className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-45 transition"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleConfirmDeleteAccount}
                disabled={isDeletingTarget}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#c53b2b] px-4 py-2 text-xs font-medium text-white hover:bg-[#a93022] disabled:opacity-50 transition"
              >
                {isDeletingTarget && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{isDeletingTarget ? 'Deleting...' : 'Delete account'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Close / Reopen Account Confirmation Pop-up */}
      {statusTargetAccount && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="status-modal-title"
        >
          <div className="w-full max-w-[460px] rounded-2xl border border-gray-200/90 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3
                  id="status-modal-title"
                  className="text-lg font-bold tracking-tight text-gray-900"
                >
                  {isClosingTarget ? 'Close account?' : 'Reopen account?'}
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  {statusTargetAccount.fullname || '—'}
                  {statusTargetAccount.dwcc_id_number
                    ? ` - ${statusTargetAccount.dwcc_id_number}`
                    : ''}
                </p>
              </div>

              <button
                type="button"
                onClick={closeStatusConfirmModal}
                disabled={isTogglingTarget}
                aria-label="Close modal"
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 disabled:opacity-45 transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-4 text-xs sm:text-[13px] leading-relaxed text-gray-600">
              {isClosingTarget
                ? 'This will disable sign-in and end active sessions. Campus event records and certificates will be preserved.'
                : 'Restore sign-in and access for this inactive account. Existing records, permissions, and RFID association are retained.'}
            </p>

            <div className="mt-4 rounded-xl border border-gray-200/80 bg-[#f6f8f7] px-3.5 py-2.5 text-xs text-gray-500">
              {isClosingTarget ? (
                <span>You can reopen this account later.</span>
              ) : (
                <span>
                  Current role: {statusTargetAccount.role_name || '—'} · Department:{' '}
                  {statusTargetAccount.department_code || 'Campus-Wide'} · Email:{' '}
                  {cleanRetiredEmailPrefix(statusTargetAccount.email || '') || '—'}
                </span>
              )}
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={closeStatusConfirmModal}
                disabled={isTogglingTarget}
                className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-45 transition"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleConfirmToggleAccountStatus}
                disabled={isTogglingTarget}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium text-white disabled:opacity-50 transition ${
                  isClosingTarget
                    ? 'bg-[#c53b2b] hover:bg-[#a93022]'
                    : 'bg-[#1d7a46] hover:bg-[#166238]'
                }`}
              >
                {isTogglingTarget && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {isClosingTarget ? 'Close account' : 'Reopen account'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Account Modal */}
      {modalOpen && (() => {
        const isSelfEdit =
          modalMode === 'edit' &&
          Number(profile?.user_id) === Number(formState.user_id);

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4">
            <div className="w-full max-w-lg rounded-2xl border border-gray-200 bg-white p-6 shadow-xl space-y-4">
              <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                <div>
                  <h3 className="text-lg font-semibold text-gray-900">
                    {modalMode === 'create'
                      ? 'Add Campus Account'
                      : isSelfEdit
                        ? 'Edit Your Account'
                        : 'Edit Account'}
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {isSelfEdit
                      ? 'Update your full name, Gmail, or password.'
                      : 'Configure DWCC identity, RBAC role, department, status, and password.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {formError}
                </div>
              )}

              <form onSubmit={handleSaveAccount} className="space-y-3.5 text-xs sm:text-sm">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.fullname}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, fullname: e.target.value }))
                    }
                    placeholder="Enter full name"
                    className="w-full rounded-lg border border-gray-200 px-3 py-2 text-gray-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">
                    Gmail
                  </label>
                  <input
                    type="email"
                    required
                    value={formState.email}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, email: e.target.value }))
                    }
                    placeholder="yourname@dwcc.edu.ph"
                    className="w-full rounded-lg border border-gray-200 px-3 py-2 text-gray-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                {!isSelfEdit && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-xs font-medium text-gray-700">
                            ID / DWCC ID
                          </label>
                          {isAutoGeneratedRole && (
                            <button
                              type="button"
                              disabled={modalMode === 'edit'}
                              onClick={handleRegenerateId}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:text-emerald-800"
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
                            isAutoGeneratedRole ? 'Auto-generated ID' : 'e.g., 12345'
                          }
                          className={`w-full rounded-lg border border-gray-200 px-3 py-2 text-gray-900 focus:border-emerald-600 focus:outline-none ${
                            isAutoGeneratedRole
                              ? 'bg-emerald-50/50 text-emerald-900 font-medium cursor-not-allowed'
                              : 'bg-white'
                          }`}
                        />
                        <p className="text-[11px] text-gray-400 mt-1">{idFormatHint}</p>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-gray-700 mb-1">
                          Role
                        </label>
                        <select
                          required
                          value={formState.role_id}
                          onChange={(e) => handleRoleChange(e.target.value)}
                          className="w-full rounded-lg border border-gray-200 px-3 py-2 text-gray-900 focus:border-emerald-600 focus:outline-none"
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
                        <label className="block text-xs font-medium text-gray-700 mb-1">
                          Department
                        </label>
                        <select
                          value={formState.department_id}
                          onChange={(e) => handleDepartmentChange(e.target.value)}
                          className="w-full rounded-lg border border-gray-200 px-3 py-2 text-gray-900 focus:border-emerald-600 focus:outline-none"
                        >
                          <option value="">Select department</option>
                          {departments.map((d) => (
                            <option key={d.department_id} value={d.department_id}>
                              {d.department_code}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-gray-700 mb-1">
                          Status
                        </label>
                        <select
                          value={formState.account_status}
                          onChange={(e) =>
                            setFormState((s) => ({
                              ...s,
                              account_status: e.target.value,
                            }))
                          }
                          className="w-full rounded-lg border border-gray-200 px-3 py-2 text-gray-900 focus:border-emerald-600 focus:outline-none"
                        >
                          <option value="Active">Active</option>
                          <option value="Inactive">Inactive</option>
                        </select>
                      </div>
                    </div>
                  </>
                )}

                {/* Password Fields (Always visible in Create mode; collapsible in Edit mode) */}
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
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 transition"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>Change Password</span>
                    </button>
                  ) : (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-semibold text-gray-800">
                          {modalMode === 'create' ? 'Initial Password' : 'Change Password'}
                        </span>
                        {modalMode !== 'create' && (
                          <button
                            type="button"
                            onClick={() => {
                              setFormError('');
                              resetPasswordSection();
                            }}
                            className="text-xs font-medium text-gray-500 hover:text-gray-700"
                          >
                            Cancel
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-xs font-medium text-gray-700 mb-1">
                            {modalMode === 'create' ? 'Password' : 'New Password'}
                          </label>
                          <div className="relative">
                            <input
                              type={showNewPassword ? 'text' : 'password'}
                              minLength={8}
                              required={modalMode === 'create'}
                              autoComplete="new-password"
                              value={newPassword}
                              onChange={(e) => setNewPassword(e.target.value)}
                              placeholder="8+ chars: letters, number & special char (e.g., !@#$%)"
                              className="w-full rounded-lg border border-gray-200 bg-white pl-3 pr-9 py-2 text-xs sm:text-sm text-gray-900 focus:border-emerald-600 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => setShowNewPassword((prev) => !prev)}
                              aria-label={
                                showNewPassword ? 'Hide password' : 'Show password'
                              }
                              title={
                                showNewPassword ? 'Hide password' : 'Show password'
                              }
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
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
                          <label className="block text-xs font-medium text-gray-700 mb-1">
                            {modalMode === 'create'
                              ? 'Confirm Password'
                              : 'Confirm Change Password'}
                          </label>
                          <div className="relative">
                            <input
                              type={showConfirmPassword ? 'text' : 'password'}
                              minLength={8}
                              required={modalMode === 'create'}
                              autoComplete="new-password"
                              value={confirmPassword}
                              onChange={(e) => setConfirmPassword(e.target.value)}
                              placeholder="Re-enter password"
                              className="w-full rounded-lg border border-gray-200 bg-white pl-3 pr-9 py-2 text-xs sm:text-sm text-gray-900 focus:border-emerald-600 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => setShowConfirmPassword((prev) => !prev)}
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
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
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

                      <p className="text-[11px] text-gray-500 mt-1">
                        Must be at least 8 characters long and include at least one number (0–9) and one special character (e.g., !@#$%).
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={submittingForm}
                    className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingForm}
                    className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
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

      {/* Add Academic Year Modal (ISSO — always saved as active) */}
      {syModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="isso-sy-modal-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h3
                  id="isso-sy-modal-title"
                  className="text-base font-semibold text-gray-900"
                >
                  Add Academic Year
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Configure From year; To auto-increments and saves automatically as active.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!savingSy) setSyModalOpen(false);
                }}
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {activeAcademicYear && (
              <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/60 px-3 py-2 text-xs text-emerald-900 flex items-center justify-between">
                <span className="font-medium">Currently Active A.Y.:</span>
                <span className="font-bold">
                  {formatDisplaySY(activeAcademicYear)}
                  {activeSemester ? ` · ${activeSemester}` : ''}
                </span>
              </div>
            )}

            {syError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {syError}
              </div>
            )}

            <form onSubmit={handleCreateAcademicYear} className="space-y-3.5 text-xs sm:text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="isso-sy-from-input"
                    className="block text-xs font-medium text-gray-700 mb-1"
                  >
                    From (YYYY)
                  </label>
                  <input
                    id="isso-sy-from-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    required
                    value={newSyForm.from_year}
                    onChange={(e) => handleFromYearChange(e.target.value)}
                    placeholder="e.g., 2026"
                    className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-gray-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="isso-sy-to-input"
                    className="block text-xs font-medium text-gray-700 mb-1"
                  >
                    To (Auto)
                  </label>
                  <input
                    id="isso-sy-to-input"
                    type="text"
                    readOnly
                    disabled
                    value={computeToYear(newSyForm.from_year)}
                    placeholder="Auto"
                    className="w-full rounded-lg border border-gray-200 bg-gray-100 px-3 py-2 font-mono text-gray-500 cursor-not-allowed"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="isso-sy-semester-select"
                  className="block text-xs font-medium text-gray-700 mb-1"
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
                  className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-gray-900 focus:border-emerald-600 focus:outline-none"
                >
                  {SEMESTER_OPTIONS.map((sem) => (
                    <option key={sem} value={sem}>
                      {sem}
                    </option>
                  ))}
                </select>
              </div>

              <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/50 px-3 py-2 text-xs text-emerald-900">
                <label className="flex items-center gap-2 font-medium cursor-not-allowed">
                  <input
                    type="checkbox"
                    checked
                    disabled
                    readOnly
                    className="rounded border-emerald-400 text-emerald-700 focus:ring-emerald-600"
                  />
                  <span>Automatically saved as active academic year (is_active)</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  disabled={savingSy}
                  onClick={() => setSyModalOpen(false)}
                  className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {savingSy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{savingSy ? 'Saving...' : 'Save Academic Year'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Department Modal (ISSO) */}
      {deptModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h3 className="text-base font-semibold text-gray-900">
                  Add Department
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Create a campus department code and name for accounts and events.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!savingDept) setDeptModalOpen(false);
                }}
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {deptError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {deptError}
              </div>
            )}

            <form onSubmit={handleCreateDepartment} className="space-y-3.5 text-xs sm:text-sm">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Department Code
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
                  className="w-full rounded-lg border border-gray-200 px-3 py-2 text-gray-900 uppercase focus:border-emerald-600 focus:outline-none"
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  Used in auto-generated IDs (such as OFF-CODE-001) and filters.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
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
                  className="w-full rounded-lg border border-gray-200 px-3 py-2 text-gray-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  disabled={savingDept}
                  onClick={() => setDeptModalOpen(false)}
                  className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingDept}
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {savingDept ? 'Saving...' : 'Save Department'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}