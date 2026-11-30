import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  LayoutGrid,
  UserCheck,
  Calendar,
  ClipboardCheck,
  Award,
  Users,
  UserX,
  Search,
  ShieldCheck,
  UserPlus,
  RotateCcw,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Info,
  X,
  CheckCircle2,
  AlertCircle,
  KeyRound,
  Copy,
  Check,
  RefreshCw,
  Loader2,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const ADVISER_NAV_ITEMS = [
  {
    label: 'Overview',
    to: '/adviser/overview',
    icon: LayoutGrid,
  },
  {
    label: 'Officer Access Management',
    to: '/adviser/accounts',
    icon: UserCheck,
  },
  {
    label: 'Department Events',
    to: '/adviser/events',
    icon: Calendar,
  },
  {
    label: 'Department Evaluations',
    to: '/adviser/evaluations',
    icon: ClipboardCheck,
  },
  {
    label: 'Distributed Certificates',
    to: '/adviser/certificates',
    icon: Award,
  },
];

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const ACADEMIC_TERM_COVERAGE = ['1st Semester', '2nd Semester', 'Summer'];

const normalizeSchoolYear = (sy) =>
  String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();

const formatDisplaySY = (sy = '') => {
  const clean = normalizeSchoolYear(sy);
  return clean.includes('-') ? clean.replace('-', ' – ') : clean;
};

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

/**
 * Derives school year (e.g., "2025-2026") for an August–July academic calendar
 * covering the full academic year (1st Semester, 2nd Semester, and Summer):
 * - Aug (8) through Dec (12) -> `${year}-${year + 1}`
 * - Jan (1) through Jul (7)  -> `${year - 1}-${year}`
 */
function getSchoolYearFromCreatedAt(dateInput) {
  if (!dateInput) return '';

  if (typeof dateInput === 'string') {
    const dateOnlyMatch = dateInput.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (dateOnlyMatch) {
      const year = Number(dateOnlyMatch[1]);
      const month = Number(dateOnlyMatch[2]);
      const startYear = month >= 8 ? year : year - 1;
      return `${startYear}-${startYear + 1}`;
    }
  }

  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(dt.getTime())) return '';

  const year = dt.getUTCFullYear();
  const month = dt.getUTCMonth() + 1;
  const startYear = month >= 8 ? year : year - 1;
  return `${startYear}-${startYear + 1}`;
}

/**
 * Resolves covered terms for an officer account. Because a department officer
 * covers the whole academic year (1st Semester, 2nd Semester, and Summer),
 * defaults to the full academic year coverage unless a specific single term is stored.
 */
function resolveOfficerCoverage(item) {
  if (Array.isArray(item?.covered_terms) && item.covered_terms.length > 0) {
    return item.covered_terms;
  }
  const explicit = String(
    item?.semester ?? item?.term ?? item?.active_semester ?? ''
  ).trim();
  if (explicit && explicit.toLowerCase() !== 'all') {
    return ACADEMIC_TERM_COVERAGE;
  }
  return ACADEMIC_TERM_COVERAGE;
}

function getCreatedTimestamp(dateInput) {
  if (!dateInput) return 0;
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const time = dt.getTime();
  return Number.isNaN(time) ? 0 : time;
}

function normalizeStatus(status = '') {
  const s = String(status || '').trim().toLowerCase();
  if (
    s === 'inactive' ||
    s === 'disabled' ||
    s === 'deactivated' ||
    s === 'term_ended'
  ) {
    return 'Inactive';
  }
  return 'Active';
}

function isExcludedStaffRole(roleName = '') {
  const lower = String(roleName || '').trim().toLowerCase();
  return (
    lower.includes('adviser') ||
    lower.includes('admin') ||
    lower.includes('isso') ||
    lower.includes('super')
  );
}

/**
 * Generates next officer DWCC ID in OFF-(School Code)-(Number) format
 * based on existing accounts in the directory.
 */
function generateNextOfficerDwccId(departmentCode = '', existingAccounts = []) {
  const cleanSchoolCode = String(departmentCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

  const fullPrefix = `OFF-${cleanSchoolCode || 'GEN'}`;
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

/**
 * Generates a strong initial password for credential handoff.
 */
function generateInitialPassword(length = 12) {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$%!';
  const all = upper + lower + digits + symbols;

  const chars = [
    upper[Math.floor(Math.random() * upper.length)],
    lower[Math.floor(Math.random() * lower.length)],
    digits[Math.floor(Math.random() * digits.length)],
    symbols[Math.floor(Math.random() * symbols.length)],
  ];

  const randomValues = new Uint32Array(Math.max(0, length - chars.length));
  crypto.getRandomValues(randomValues);

  for (let i = 0; i < randomValues.length; i += 1) {
    chars.push(all[randomValues[i] % all.length]);
  }

  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join('');
}

export default function Accounts() {
  const authContext = useAuth();
  const outletContext = useOutletContext() || {};

  const profile = authContext?.profile || outletContext?.profile || null;
  const departmentId = Number(
    outletContext?.departmentId ?? profile?.department_id ?? 0
  );
  const departmentName =
    outletContext?.departmentName ||
    profile?.departments?.department_name ||
    'School of Information Technology';
  const departmentCode =
    outletContext?.departmentCode ||
    profile?.departments?.department_code ||
    'SIT';

  const parentSY = normalizeSchoolYear(outletContext?.schoolYear || '');
  const parentSem = String(outletContext?.semester || '').trim();
  const onSelectSY = outletContext?.onSelectSchoolYear;
  const onSelectSem = outletContext?.onSelectSemester;

  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);
  const copyTimerRef = useRef(null);

  // Academic term options and active selection
  const [schoolYear, setSchoolYear] = useState(parentSY);
  const [semester, setSemester] = useState(parentSem);
  const [backendActiveSY, setBackendActiveSY] = useState('');
  const [schoolYearOptions, setSchoolYearOptions] = useState(() =>
    readSharedSchoolYears()
  );
  const [semesterOptions, setSemesterOptions] = useState(ACADEMIC_TERM_COVERAGE);
  const [termsLoaded, setTermsLoaded] = useState(false);

  const [officers, setOfficers] = useState([]);
  const [allDirectoryAccounts, setAllDirectoryAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [bannerNotice, setBannerNotice] = useState(null);
  const [busyUserId, setBusyUserId] = useState(null);
  const [notifRefreshKey, setNotifRefreshKey] = useState(0);

  // Status confirmation modal state
  const [statusModalTarget, setStatusModalTarget] = useState(null);

  // Issued credentials card shown after creating an officer account for handoff
  const [issuedCredentials, setIssuedCredentials] = useState(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  // Search, status filter pills, sorting, and pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortField, setSortField] = useState('created_at');
  const [sortDir, setSortDir] = useState('desc');
  const [pageSize, setPageSize] = useState(8);
  const [currentPage, setCurrentPage] = useState(1);

  // Create Officer Account modal state (position stored in fullname)
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [showPassword, setShowPassword] = useState(true);
  const [formError, setFormError] = useState('');
  const [newOfficerForm, setNewOfficerForm] = useState({
    dwcc_id_number: '',
    position: '',
    email: '',
    password: '',
    year_and_section: '',
    rfid_tag_uid: '',
  });

  const fetchSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!userSelectedSYRef.current && parentSY) {
      setSchoolYear(parentSY);
    }
  }, [parentSY]);

  useEffect(() => {
    if (!userSelectedSemRef.current && parentSem) {
      setSemester(parentSem);
    }
  }, [parentSem]);

  const handleSchoolYearChange = useCallback(
    (val) => {
      const normalized = normalizeSchoolYear(val);
      userSelectedSYRef.current = true;
      setSchoolYear(normalized);
      setCurrentPage(1);
      if (typeof onSelectSY === 'function') {
        onSelectSY(normalized);
      }
    },
    [onSelectSY]
  );

  const handleSemesterChange = useCallback(
    (val) => {
      const trimmed = String(val || '').trim();
      userSelectedSemRef.current = true;
      setSemester(trimmed);
      setCurrentPage(1);
      if (typeof onSelectSem === 'function') {
        onSelectSem(trimmed);
      }
    },
    [onSelectSem]
  );

  useEffect(() => {
    let active = true;

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId,
        });
        const termData = res?.data || res || {};
        const years = Array.isArray(termData.schoolYears)
          ? termData.schoolYears.map(normalizeSchoolYear).filter(Boolean)
          : [];
        const sems = Array.isArray(termData.semesters)
          ? termData.semesters.map((s) => String(s || '').trim()).filter(Boolean)
          : [];
        const activeFromApi = normalizeSchoolYear(termData.activeSchoolYear || '');

        if (!active) return;
        if (activeFromApi) {
          setBackendActiveSY(activeFromApi);
        }
        setSchoolYearOptions((prev) =>
          Array.from(new Set([...years, ...prev, ...readSharedSchoolYears()])).sort(
            (a, b) => b.localeCompare(a, undefined, { numeric: true })
          )
        );
        if (sems.length > 0) {
          setSemesterOptions(
            Array.from(new Set([...ACADEMIC_TERM_COVERAGE, ...sems]))
          );
        }

        if (!userSelectedSYRef.current) {
          const nextSY = normalizeSchoolYear(
            parentSY || termData.activeSchoolYear || ''
          );
          if (nextSY) {
            setSchoolYear((prev) => prev || nextSY);
            if (typeof onSelectSY === 'function') {
              onSelectSY(nextSY);
            }
          }
        }

        if (!userSelectedSemRef.current) {
          const nextSem = String(parentSem || termData.activeSemester || '').trim();
          if (nextSem) {
            setSemester((prev) => prev || nextSem);
            if (typeof onSelectSem === 'function') {
              onSelectSem(nextSem);
            }
          }
        }
      } catch {
        if (!active) return;
        setSchoolYearOptions((prev) =>
          Array.from(new Set([...prev, ...readSharedSchoolYears()])).sort(
            (a, b) => b.localeCompare(a, undefined, { numeric: true })
          )
        );
        setSemesterOptions(ACADEMIC_TERM_COVERAGE);
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicTerms();
    return () => {
      active = false;
    };
  }, [departmentId, parentSY, parentSem, onSelectSY, onSelectSem]);

  const loadOfficerAccounts = useCallback(async () => {
    if (!departmentId) {
      setOfficers([]);
      setAllDirectoryAccounts([]);
      setLoading(false);
      return;
    }

    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setErrorMsg('');

    try {
      const response = await callProxy('getAdviserOfficerDirectory', {
        departmentId,
        department_id: departmentId,
        schoolYear: schoolYear || undefined,
        school_year: schoolYear || undefined,
        semester: semester || undefined,
        fullAcademicYearCoverage: true,
      });
      if (seq !== fetchSeqRef.current) return;

      const payloadData = response?.data ?? response ?? {};
      const list = Array.isArray(payloadData?.members)
        ? payloadData.members
        : Array.isArray(payloadData?.users)
        ? payloadData.users
        : [];

      const payloadActiveSY = normalizeSchoolYear(
        payloadData?.activeSchoolYear || payloadData?.active_school_year || ''
      );
      if (payloadActiveSY) {
        setBackendActiveSY(payloadActiveSY);
      }

      setAllDirectoryAccounts(list);

      const officerOnly = list
        .filter((item) => {
          const roleName = String(
            item?.role_name ||
              (Array.isArray(item?.roles)
                ? item.roles[0]?.role_name
                : item?.roles?.role_name) ||
              ''
          ).toLowerCase();

          if (isExcludedStaffRole(roleName)) return false;
          return roleName.includes('officer');
        })
        .map((item) => {
          const status = normalizeStatus(item.account_status);
          const createdAt = item.created_at || item.createdAt || '';
          const createdSchoolYear = normalizeSchoolYear(
            item.school_year ||
              item.schoolYear ||
              getSchoolYearFromCreatedAt(createdAt)
          );
          const coveredTerms = resolveOfficerCoverage(item);
          return {
            user_id: item.user_id,
            dwcc_id_number: String(item.dwcc_id_number || '').trim() || '—',
            fullname:
              String(item.fullname || item.position || '').trim() ||
              'Unnamed Officer',
            email: String(item.email || '').trim() || '—',
            year_and_section:
              String(
                item.year_and_section ||
                  item.course_and_year ||
                  item.section ||
                  '—'
              ).trim() || '—',
            account_status: status,
            is_active: status === 'Active',
            role_name: item.role_name || 'Department Officer',
            created_at: createdAt,
            created_ts: getCreatedTimestamp(createdAt),
            created_school_year: createdSchoolYear,
            covered_terms: coveredTerms,
            semester: coveredTerms.join(', '),
          };
        });

      setOfficers(officerOnly);
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to load officer accounts.'
      );
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [departmentId, schoolYear, semester]);

  useEffect(() => {
    if (!termsLoaded) return;
    loadOfficerAccounts();
  }, [termsLoaded, loadOfficerAccounts]);

  const combinedSchoolYearOptions = useMemo(() => {
    const derivedFromOfficers = officers
      .map((o) => normalizeSchoolYear(o.created_school_year))
      .filter(Boolean);
    return Array.from(
      new Set([
        ...schoolYearOptions.map(normalizeSchoolYear).filter(Boolean),
        ...derivedFromOfficers,
        ...readSharedSchoolYears(),
      ])
    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [schoolYearOptions, officers]);

  const combinedSemesterOptions = useMemo(() => {
    return Array.from(
      new Set([...ACADEMIC_TERM_COVERAGE, ...semesterOptions])
    );
  }, [semesterOptions]);

  const idSourceAccounts = useMemo(
    () => (allDirectoryAccounts.length > 0 ? allDirectoryAccounts : officers),
    [allDirectoryAccounts, officers]
  );

  // Active academic year to check for existing officer account (1 per academic year, covering 1st Sem, 2nd Sem, and Summer)
  const targetAcademicYearForCreation = useMemo(() => {
    const selected = normalizeSchoolYear(schoolYear);
    if (selected) return selected;

    const fromStorage = normalizeSchoolYear(
      localStorage.getItem(SHARED_ACTIVE_SY_KEY) || ''
    );
    if (fromStorage) return fromStorage;

    if (backendActiveSY) return backendActiveSY;
    if (combinedSchoolYearOptions[0]) return combinedSchoolYearOptions[0];
    return getSchoolYearFromCreatedAt(new Date());
  }, [schoolYear, backendActiveSY, combinedSchoolYearOptions]);

  const existingOfficerForAcademicYear = useMemo(() => {
    if (!targetAcademicYearForCreation) return null;
    return (
      officers.find(
        (o) =>
          normalizeSchoolYear(o.created_school_year) ===
          targetAcademicYearForCreation
      ) || null
    );
  }, [officers, targetAcademicYearForCreation]);

  const isCreateDisabledForActiveYear = Boolean(existingOfficerForAcademicYear);

  const openCreateOfficerModal = () => {
    if (isCreateDisabledForActiveYear) {
      setBannerNotice({
        type: 'error',
        text: `Only one officer account is allowed per academic year (covering 1st Semester, 2nd Semester, and Summer). School Year ${formatDisplaySY(
          targetAcademicYearForCreation
        )} already has an officer account (${
          existingOfficerForAcademicYear.fullname
        } · ${existingOfficerForAcademicYear.dwcc_id_number}).`,
      });
      return;
    }

    const autoDwccId = generateNextOfficerDwccId(
      departmentCode,
      idSourceAccounts
    );
    setFormError('');
    setShowPassword(true);
    setNewOfficerForm({
      dwcc_id_number: autoDwccId,
      position: '',
      email: '',
      password: generateInitialPassword(12),
      year_and_section: '',
      rfid_tag_uid: '',
    });
    setCreateModalOpen(true);
  };

  const handleRegenerateDwccId = () => {
    const nextId = generateNextOfficerDwccId(departmentCode, idSourceAccounts);
    setNewOfficerForm((prev) => ({ ...prev, dwcc_id_number: nextId }));
  };

  const handleRegeneratePassword = () => {
    setNewOfficerForm((prev) => ({
      ...prev,
      password: generateInitialPassword(12),
    }));
  };

  // Scope by school year while allowing officers to cover the whole academic year (1st Sem, 2nd Sem, Summer)
  const termScopedOfficers = useMemo(() => {
    const targetSY = normalizeSchoolYear(schoolYear);
    const targetSem = String(semester || '').trim().toLowerCase();

    return officers.filter((o) => {
      if (targetSY && normalizeSchoolYear(o.created_school_year) !== targetSY) {
        return false;
      }
      if (targetSem) {
        const covered = Array.isArray(o.covered_terms) && o.covered_terms.length > 0
          ? o.covered_terms.map((t) => String(t).toLowerCase())
          : ACADEMIC_TERM_COVERAGE.map((t) => t.toLowerCase());
        if (!covered.includes(targetSem)) {
          return false;
        }
      }
      return true;
    });
  }, [officers, schoolYear, semester]);

  const counts = useMemo(() => {
    const activeCount = termScopedOfficers.filter((o) => o.is_active).length;
    const inactiveCount = termScopedOfficers.filter((o) => !o.is_active).length;
    return {
      totalOfficers: termScopedOfficers.length,
      activeCount,
      inactiveCount,
    };
  }, [termScopedOfficers]);

  const filteredAndSortedOfficers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = termScopedOfficers.filter((o) => {
      if (statusFilter === 'active' && !o.is_active) return false;
      if (statusFilter === 'inactive' && o.is_active) return false;
      if (!q) return true;

      return (
        o.fullname.toLowerCase().includes(q) ||
        o.dwcc_id_number.toLowerCase().includes(q) ||
        o.email.toLowerCase().includes(q) ||
        o.year_and_section.toLowerCase().includes(q) ||
        o.created_school_year.toLowerCase().includes(q) ||
        String(o.semester || '').toLowerCase().includes(q) ||
        o.account_status.toLowerCase().includes(q)
      );
    });

    return [...filtered].sort((a, b) => {
      if (sortField === 'created_at') {
        const diff = (a.created_ts || 0) - (b.created_ts || 0);
        if (diff !== 0) return sortDir === 'asc' ? diff : -diff;
      }

      let valA = '';
      let valB = '';

      if (sortField === 'dwcc_id_number') {
        valA = a.dwcc_id_number;
        valB = b.dwcc_id_number;
      } else if (sortField === 'created_school_year') {
        valA = a.created_school_year;
        valB = b.created_school_year;
      } else if (sortField === 'year_section') {
        valA = a.year_and_section;
        valB = b.year_and_section;
      } else if (sortField === 'account_status') {
        valA = a.account_status;
        valB = b.account_status;
      } else {
        valA = a.fullname;
        valB = b.fullname;
      }

      const cmp = String(valA).localeCompare(String(valB), undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [termScopedOfficers, searchQuery, statusFilter, sortField, sortDir]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredAndSortedOfficers.length / pageSize)
  );
  const safePage = Math.min(currentPage, totalPages);

  const paginatedOfficers = useMemo(() => {
    const startIdx = (safePage - 1) * pageSize;
    return filteredAndSortedOfficers.slice(startIdx, startIdx + pageSize);
  }, [filteredAndSortedOfficers, safePage, pageSize]);

  const pageNumbers = useMemo(() => {
    if (totalPages <= 5) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages = new Set([
      1,
      totalPages,
      safePage - 1,
      safePage,
      safePage + 1,
    ]);
    return Array.from(pages)
      .filter((p) => p >= 1 && p <= totalPages)
      .sort((a, b) => a - b);
  }, [totalPages, safePage]);

  const handleToggleSort = (field) => {
    setCurrentPage(1);
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'created_at' ? 'desc' : 'asc');
    }
  };

  const openStatusConfirmModal = (officer) => {
    if (!officer?.user_id || busyUserId) return;
    const nextStatus = officer.is_active ? 'Inactive' : 'Active';
    setStatusModalTarget({ officer, nextStatus });
  };

  const closeStatusConfirmModal = () => {
    if (statusModalTarget && busyUserId === statusModalTarget.officer?.user_id) {
      return;
    }
    setStatusModalTarget(null);
  };

  const handleConfirmToggleOfficerStatus = async () => {
    const officer = statusModalTarget?.officer;
    const nextStatus = statusModalTarget?.nextStatus;
    if (!officer?.user_id || !nextStatus || busyUserId) return;

    setBusyUserId(officer.user_id);
    setBannerNotice(null);

    try {
      await callProxy('updateAdviserOfficerAccess', {
        userId: officer.user_id,
        user_id: officer.user_id,
        departmentId,
        department_id: departmentId,
        account_status: nextStatus,
        accountStatus: nextStatus,
        grantAccess: nextStatus === 'Active',
        targetRole: 'Department Officer',
        schoolYear: schoolYear || officer.created_school_year || undefined,
        school_year: schoolYear || officer.created_school_year || undefined,
        covered_terms: ACADEMIC_TERM_COVERAGE,
      });

      setOfficers((prev) =>
        prev.map((row) =>
          row.user_id === officer.user_id
            ? {
                ...row,
                account_status: nextStatus,
                is_active: nextStatus === 'Active',
              }
            : row
        )
      );

      setStatusModalTarget(null);
      setBannerNotice({
        type: 'success',
        text:
          nextStatus === 'Inactive'
            ? `Inactivated outgoing officer account for ${officer.fullname} (${officer.dwcc_id_number}). Create a new officer account for the incoming officer.`
            : `Reactivated officer account for ${officer.fullname} (${officer.dwcc_id_number}) covering 1st Semester, 2nd Semester, and Summer.`,
      });

      await dispatchNotification({
        userId: officer.user_id,
        channel: 'In-App',
        title:
          nextStatus === 'Inactive'
            ? 'Officer Account Inactivated'
            : 'Officer Account Reactivated',
        messageBody:
          nextStatus === 'Inactive'
            ? `Officer account ${officer.fullname} (${officer.dwcc_id_number}) under ${departmentCode} was marked inactive at academic year end.`
            : `Officer account ${officer.fullname} (${officer.dwcc_id_number}) under ${departmentCode} was reactivated for full academic year coverage (1st Semester, 2nd Semester, and Summer).`,
      });
    } catch (err) {
      setBannerNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to update officer account status.',
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleCreateOfficerAccount = async (e) => {
    e.preventDefault();
    setFormError('');

    if (isCreateDisabledForActiveYear) {
      setFormError(
        `Only one officer account is allowed per academic year (covering 1st Semester, 2nd Semester, and Summer). School Year ${formatDisplaySY(
          targetAcademicYearForCreation
        )} already has an officer account.`
      );
      return;
    }

    const finalDwccId =
      newOfficerForm.dwcc_id_number.trim() ||
      generateNextOfficerDwccId(departmentCode, idSourceAccounts);
    const positionTitle = newOfficerForm.position.trim();
    const email = newOfficerForm.email.trim().toLowerCase();
    const password =
      newOfficerForm.password.trim() || generateInitialPassword(12);
    const yearAndSection = newOfficerForm.year_and_section.trim();
    const rfidTagUid = newOfficerForm.rfid_tag_uid.trim();

    if (!finalDwccId || !positionTitle || !email) {
      setFormError(
        'DWCC ID, officer position, and officer login email are required.'
      );
      return;
    }

    if (password.length < 8) {
      setFormError('Initial password must be at least 8 characters.');
      return;
    }

    const effectiveSY =
      targetAcademicYearForCreation || getSchoolYearFromCreatedAt(new Date());

    setCreatingAccount(true);
    try {
      const response = await callProxy('createAdviserOfficerAccount', {
        departmentId,
        department_id: departmentId,
        dwcc_id_number: finalDwccId,
        fullname: positionTitle,
        position: positionTitle,
        email,
        password,
        account_status: 'Active',
        year_and_section: yearAndSection || null,
        rfid_tag_uid: rfidTagUid || null,
        role_name: 'Department Officer',
        schoolYear: effectiveSY || undefined,
        school_year: effectiveSY || undefined,
        covered_terms: ACADEMIC_TERM_COVERAGE,
        semester: semester || undefined,
      });

      const created = response?.data ?? response ?? {};
      const createdRecord = created?.member || created?.user || created;

      const normalizedStatus = normalizeStatus(
        createdRecord?.account_status || 'Active'
      );
      const createdAt =
        createdRecord?.created_at ||
        createdRecord?.createdAt ||
        new Date().toISOString();
      const derivedSY = normalizeSchoolYear(
        createdRecord?.school_year ||
          effectiveSY ||
          getSchoolYearFromCreatedAt(createdAt)
      );
      const coveredTerms = resolveOfficerCoverage({
        ...createdRecord,
        covered_terms: createdRecord?.covered_terms || ACADEMIC_TERM_COVERAGE,
      });

      const newRow = {
        user_id: createdRecord?.user_id,
        dwcc_id_number: createdRecord?.dwcc_id_number || finalDwccId,
        fullname: createdRecord?.fullname || positionTitle,
        email: createdRecord?.email || email,
        year_and_section:
          createdRecord?.year_and_section || yearAndSection || '—',
        account_status: normalizedStatus,
        is_active: normalizedStatus === 'Active',
        role_name: createdRecord?.role_name || 'Department Officer',
        created_at: createdAt,
        created_ts: getCreatedTimestamp(createdAt),
        created_school_year: derivedSY,
        covered_terms: coveredTerms,
        semester: coveredTerms.join(', '),
      };

      setOfficers((prev) => [newRow, ...prev]);
      setAllDirectoryAccounts((prev) => [newRow, ...prev]);

      setIssuedCredentials({
        user_id: createdRecord?.user_id,
        fullname: newRow.fullname,
        dwcc_id_number: newRow.dwcc_id_number,
        email: newRow.email,
        password: created?.temporary_password || password,
      });
      setCopiedCreds(false);

      setNewOfficerForm({
        dwcc_id_number: '',
        position: '',
        email: '',
        password: '',
        year_and_section: '',
        rfid_tag_uid: '',
      });
      setCreateModalOpen(false);
      setBannerNotice({
        type: 'success',
        text: `Created new active officer account (${newRow.dwcc_id_number}) for position "${positionTitle}" covering School Year ${formatDisplaySY(
          derivedSY
        )} (1st Semester, 2nd Semester, and Summer).`,
      });

      await dispatchNotification({
        userId: createdRecord?.user_id ?? null,
        channel: 'In-App',
        title: 'New Officer Account Created',
        messageBody: `Provisioned active officer account ${newRow.dwcc_id_number} (${positionTitle}) under ${departmentCode} for SY ${formatDisplaySY(
          derivedSY
        )} (1st Semester, 2nd Semester, and Summer).`,
      });

      await loadOfficerAccounts();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to create officer account.'
      );
    } finally {
      setCreatingAccount(false);
    }
  };

  const handleCopyCredentials = async () => {
    if (!issuedCredentials) return;
    const summary = [
      `Position: ${issuedCredentials.fullname}`,
      `Officer ID: ${issuedCredentials.dwcc_id_number}`,
      `Email: ${issuedCredentials.email}`,
      `Password: ${issuedCredentials.password}`,
      `Coverage: 1st Semester, 2nd Semester, and Summer`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(summary);
      setCopiedCreds(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedCreds(false), 2000);
    } catch {
      setCopiedCreds(false);
    }
  };

  const renderSortIcon = (field) => {
    const isActive = sortField === field;
    return (
      <span className="inline-flex flex-col ml-1 align-middle text-[#64748B]">
        <ChevronUp
          className={`w-2.5 h-2.5 -mb-0.5 ${
            isActive && sortDir === 'asc' ? 'text-[#0A400C]' : ''
          }`}
        />
        <ChevronDown
          className={`w-2.5 h-2.5 ${
            isActive && sortDir === 'desc' ? 'text-[#0A400C]' : ''
          }`}
        />
      </span>
    );
  };

  const showingStart =
    filteredAndSortedOfficers.length === 0
      ? 0
      : (safePage - 1) * pageSize + 1;
  const showingEnd = Math.min(
    filteredAndSortedOfficers.length,
    safePage * pageSize
  );

  const statusTargetOfficer = statusModalTarget?.officer || null;
  const isClosingTarget = statusModalTarget?.nextStatus === 'Inactive';
  const isTogglingTarget =
    statusTargetOfficer && busyUserId === statusTargetOfficer.user_id;

  const activeTermLabel = useMemo(() => {
    const syLabel = schoolYear ? formatDisplaySY(schoolYear) : 'All School Years';
    const semLabel = semester
      ? `${semester} (Full SY: 1st Sem, 2nd Sem, Summer)`
      : '1st Sem · 2nd Sem · Summer';
    return `${syLabel} · ${semLabel}`;
  }, [schoolYear, semester]);

  const headerSelectors = useMemo(
    () => (
      <div className="flex flex-wrap items-center gap-4 text-xs">
        <div className="flex flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
            Assigned Department
          </span>
          <span className="font-semibold text-gray-900 mt-0.5">
            {departmentName}
          </span>
        </div>

        <div className="h-7 w-px bg-gray-200/80 hidden xl:block" />

        <div className="flex flex-col">
          <label
            htmlFor="adviser-accounts-sy"
            className="text-[10px] font-semibold uppercase tracking-wider text-gray-400"
          >
            School Year
          </label>
          <select
            id="adviser-accounts-sy"
            value={schoolYear}
            onChange={(e) => handleSchoolYearChange(e.target.value)}
            className="mt-0.5 rounded-md border border-gray-200 bg-white px-2 py-1 text-xs font-medium text-gray-800 focus:border-[#1D4B2C] focus:outline-none"
          >
            <option value="">All School Years</option>
            {combinedSchoolYearOptions.map((yr) => (
              <option key={yr} value={yr}>
                {formatDisplaySY(yr)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col">
          <label
            htmlFor="adviser-accounts-sem"
            className="text-[10px] font-semibold uppercase tracking-wider text-gray-400"
          >
            Academic Term View
          </label>
          <select
            id="adviser-accounts-sem"
            value={semester}
            onChange={(e) => handleSemesterChange(e.target.value)}
            className="mt-0.5 rounded-md border border-gray-200 bg-white px-2 py-1 text-xs font-medium text-gray-800 focus:border-[#1D4B2C] focus:outline-none"
          >
            <option value="">All Terms (1st, 2nd, Summer)</option>
            {combinedSemesterOptions.map((sem) => (
              <option key={sem} value={sem}>
                {sem}
              </option>
            ))}
          </select>
        </div>
      </div>
    ),
    [
      departmentName,
      schoolYear,
      combinedSchoolYearOptions,
      semester,
      combinedSemesterOptions,
      handleSchoolYearChange,
      handleSemesterChange,
    ]
  );

  return (
    <>
      <SidebarLayout
        key={notifRefreshKey}
        portalLabel="DEPARTMENT ADVISER"
        sectionLabel="WORKSPACE"
        navItems={ADVISER_NAV_ITEMS}
        headerTitle="Officer Access Management"
        headerSubtitle={`${departmentName} · ${activeTermLabel}`}
        headerCenter={headerSelectors}
        footerTagline="Oversight, made simple. Monitor your department. Officers cover 1st Semester, 2nd Semester, and Summer."
      >
        <div className="space-y-5">
          {/* Page Header Row */}
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div>
              <h1 className="text-[22px] font-bold tracking-tight text-gray-900">
                Officer Access Management
              </h1>
              <p className="text-[13px] text-gray-500 mt-0.5">
                Each department officer covers the full academic year
                (1st Semester, 2nd Semester, and Summer). Inactivate outgoing
                officer accounts at year end and create new officer accounts
                while keeping student accounts intact.
              </p>
            </div>

            <div className="flex flex-col sm:items-end gap-1 self-start">
              <button
                type="button"
                disabled={loading || isCreateDisabledForActiveYear}
                onClick={openCreateOfficerModal}
                title={
                  isCreateDisabledForActiveYear
                    ? `School Year ${formatDisplaySY(
                        targetAcademicYearForCreation
                      )} already has an officer account`
                    : `Create officer account for SY ${formatDisplaySY(
                        targetAcademicYearForCreation
                      )} (1st Sem, 2nd Sem, Summer)`
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-[12px] font-semibold bg-[#1D4B2C] hover:bg-[#0A400C] text-white transition-colors shadow-xs disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-[#1D4B2C]"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Create Officer Account
              </button>

              {!loading && isCreateDisabledForActiveYear && (
                <span className="text-[11px] font-medium text-gray-500">
                  SY {formatDisplaySY(targetAcademicYearForCreation)} already has
                  an officer account
                </span>
              )}
            </div>
          </div>

          {/* Feedback Banner */}
          {bannerNotice && (
            <div
              className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl border text-[12.5px] ${
                bannerNotice.type === 'success'
                  ? 'bg-[#F2F7F4] border-[#C5D9CE] text-[#0A400C]'
                  : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
              }`}
            >
              <div className="flex items-center gap-2">
                {bannerNotice.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-[#1D4B2C]" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 text-[#DC2626]" />
                )}
                <span>{bannerNotice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setBannerNotice(null)}
                className="text-current opacity-70 hover:opacity-100"
                aria-label="Dismiss notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Newly Created Officer Credential Handoff Card */}
          {issuedCredentials && (
            <div className="rounded-2xl border border-[#C5D9CE] bg-[#F2F7F4] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0A400C]">
                  <KeyRound className="w-3.5 h-3.5 text-[#1D4B2C]" />
                  <span>
                    New Officer Credentials Ready for Handoff — Position:{' '}
                    {issuedCredentials.fullname}
                  </span>
                </div>
                <p className="text-[12px] text-gray-700 font-mono">
                  Officer ID: {issuedCredentials.dwcc_id_number} · Email:{' '}
                  {issuedCredentials.email} · Password:{' '}
                  {issuedCredentials.password} · Covers: 1st Sem, 2nd Sem &amp;
                  Summer
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCopyCredentials}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#C5D9CE] text-[12px] font-semibold text-[#1D4B2C] hover:bg-[#E1EFE6] transition-colors"
                >
                  {copiedCreds ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy Credentials
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setIssuedCredentials(null)}
                  className="p-1.5 rounded-lg text-gray-500 hover:bg-white/70"
                  aria-label="Close credential summary"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Top Two KPI Summary Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white rounded-2xl border border-[#DCE6DF] p-5 flex flex-col justify-between shadow-2xs">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[12.5px] font-medium text-gray-500">
                    Active Officer Accounts
                  </p>
                  <p className="text-[28px] font-bold text-gray-900 leading-tight mt-1.5">
                    {loading ? '—' : counts.activeCount}
                  </p>
                </div>
                <div className="w-9 h-9 rounded-xl border border-[#DCE6DF] bg-[#F2F7F4] flex items-center justify-center text-[#1D4B2C] shrink-0">
                  <Users className="w-4 h-4" />
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-[#EAF2ED] flex items-center justify-between gap-2">
                <span className="text-[11.5px] text-gray-500">
                  Full SY (1st, 2nd &amp; Summer)
                </span>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]">
                  Active credentials
                </span>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-[#DCE6DF] p-5 flex flex-col justify-between shadow-2xs">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[12.5px] font-medium text-gray-500">
                    Inactive / Past Term Officer Accounts
                  </p>
                  <p className="text-[28px] font-bold text-gray-900 leading-tight mt-1.5">
                    {loading ? '—' : counts.inactiveCount}
                  </p>
                </div>
                <div className="w-9 h-9 rounded-xl border border-[#DCE6DF] bg-[#F2F7F4] flex items-center justify-center text-[#1D4B2C] shrink-0">
                  <UserX className="w-4 h-4" />
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-[#EAF2ED] flex items-center justify-between gap-2">
                <span className="text-[11.5px] text-gray-500 truncate">
                  {departmentName}
                </span>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#F2F7F4] text-gray-600 border border-[#DCE6DF] shrink-0">
                  {counts.totalOfficers} officer accounts in view
                </span>
              </div>
            </div>
          </div>

          {/* Main Officer Accounts Card */}
          <div className="bg-white rounded-2xl border border-[#DCE6DF] overflow-hidden shadow-2xs">
            <div className="p-5 pb-4 space-y-4">
              <div>
                <h2 className="text-[15px] font-bold text-gray-900">
                  Department officer accounts
                </h2>
                <p className="text-[12px] text-gray-500 mt-0.5">
                  School years run August–July and officers cover the full
                  academic year (1st Semester, 2nd Semester, and Summer).
                  Limit: 1 officer account per academic year.
                </p>
              </div>

              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <div className="relative w-full lg:max-w-[330px]">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="Search by position, email, DWCC ID, or SY"
                    className="w-full pl-8.5 pr-3 py-1.5 text-[12.5px] rounded-xl border border-[#DCE6DF] bg-white text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C]"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('all');
                      setCurrentPage(1);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] font-semibold transition-colors border ${
                      statusFilter === 'all'
                        ? 'bg-[#E1EFE6] border-[#C5D9CE] text-[#1D4B2C]'
                        : 'bg-white border-[#DCE6DF] text-gray-600 hover:bg-[#F2F7F4]'
                    }`}
                  >
                    <span>All Officers</span>
                    <span
                      className={`px-1.5 rounded-full text-[10.5px] font-bold ${
                        statusFilter === 'all'
                          ? 'bg-white text-[#1D4B2C]'
                          : 'bg-[#F2F7F4] text-gray-600'
                      }`}
                    >
                      {counts.totalOfficers}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('active');
                      setCurrentPage(1);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] font-semibold transition-colors border ${
                      statusFilter === 'active'
                        ? 'bg-[#E1EFE6] border-[#C5D9CE] text-[#1D4B2C]'
                        : 'bg-white border-[#DCE6DF] text-gray-600 hover:bg-[#F2F7F4]'
                    }`}
                  >
                    <span>Active</span>
                    <span
                      className={`px-1.5 rounded-full text-[10.5px] font-bold ${
                        statusFilter === 'active'
                          ? 'bg-white text-[#1D4B2C]'
                          : 'bg-[#F2F7F4] text-gray-600'
                      }`}
                    >
                      {counts.activeCount}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('inactive');
                      setCurrentPage(1);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] font-semibold transition-colors border ${
                      statusFilter === 'inactive'
                        ? 'bg-[#E1EFE6] border-[#C5D9CE] text-[#1D4B2C]'
                        : 'bg-white border-[#DCE6DF] text-gray-600 hover:bg-[#F2F7F4]'
                    }`}
                  >
                    <span>Inactive</span>
                    <span
                      className={`px-1.5 rounded-full text-[10.5px] font-bold ${
                        statusFilter === 'inactive'
                          ? 'bg-white text-[#1D4B2C]'
                          : 'bg-[#F2F7F4] text-gray-600'
                      }`}
                    >
                      {counts.inactiveCount}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto border-t border-[#DCE6DF]">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F2F7F4] border-b border-[#DCE6DF] text-[10.5px] font-semibold uppercase tracking-wider text-gray-500">
                    <th className="py-2.5 px-5">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('dwcc_id_number')}
                        className="inline-flex items-center uppercase hover:text-gray-900"
                      >
                        DWCC ID
                        {renderSortIcon('dwcc_id_number')}
                      </button>
                    </th>
                    <th className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('fullname')}
                        className="inline-flex items-center uppercase hover:text-gray-900"
                      >
                        POSITION &amp; EMAIL
                        {renderSortIcon('fullname')}
                      </button>
                    </th>
                    <th className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('created_school_year')}
                        className="inline-flex items-center uppercase hover:text-gray-900"
                      >
                        ACADEMIC YEAR &amp; COVERAGE
                        {renderSortIcon('created_school_year')}
                      </button>
                    </th>
                    <th className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('year_section')}
                        className="inline-flex items-center uppercase hover:text-gray-900"
                      >
                        YEAR &amp; SECTION
                        {renderSortIcon('year_section')}
                      </button>
                    </th>
                    <th className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('created_at')}
                        className="inline-flex items-center uppercase hover:text-gray-900"
                      >
                        CREATED
                        {renderSortIcon('created_at')}
                      </button>
                    </th>
                    <th className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('account_status')}
                        className="inline-flex items-center uppercase hover:text-gray-900"
                      >
                        ACCOUNT STATUS
                        {renderSortIcon('account_status')}
                      </button>
                    </th>
                    <th className="py-2.5 px-5 text-right uppercase">
                      TERM HANDOVER ACTION
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-[#EAF2ED] text-[12.5px]">
                  {loading ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-10 px-5 text-center text-gray-500"
                      >
                        Loading officer accounts...
                      </td>
                    </tr>
                  ) : errorMsg ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-10 px-5 text-center text-[#B91C1C]"
                      >
                        {errorMsg}
                      </td>
                    </tr>
                  ) : paginatedOfficers.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-10 px-5 text-center text-gray-500"
                      >
                        No officer accounts found for this filter. Click
                        &ldquo;Create Officer Account&rdquo; to provision an
                        account covering 1st Semester, 2nd Semester, and Summer.
                      </td>
                    </tr>
                  ) : (
                    paginatedOfficers.map((officer) => {
                      const isBusy = busyUserId === officer.user_id;
                      const createdDateLabel = officer.created_ts
                        ? new Date(officer.created_ts).toLocaleDateString(
                            'en-US',
                            {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            }
                          )
                        : '—';

                      return (
                        <tr
                          key={officer.user_id}
                          className="hover:bg-[#F2F7F4]/60 transition-colors"
                        >
                          <td className="py-3 px-5 font-mono text-[12px] text-gray-500 whitespace-nowrap">
                            {officer.dwcc_id_number}
                          </td>

                          <td className="py-3 px-4">
                            <div className="font-bold text-gray-900">
                              {officer.fullname}
                            </div>
                            <div className="text-[11px] text-gray-400 font-mono">
                              {officer.email}
                            </div>
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap">
                            {officer.created_school_year ? (
                              <div className="space-y-1">
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[#F2F7F4] text-[#1D4B2C] border border-[#DCE6DF]">
                                  {formatDisplaySY(officer.created_school_year)}
                                </span>
                                <div className="text-[10.5px] text-gray-500">
                                  1st Sem · 2nd Sem · Summer
                                </div>
                              </div>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-gray-500 whitespace-nowrap">
                            {officer.year_and_section}
                          </td>

                          <td className="py-3 px-4 text-gray-500 whitespace-nowrap tabular-nums">
                            {createdDateLabel}
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap">
                            {officer.is_active ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]">
                                <ShieldCheck className="w-3 h-3" />
                                Active Officer
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#F4F7F5] text-gray-600 border border-[#DCE6DF]">
                                Inactive (Term Ended)
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-5 text-right whitespace-nowrap">
                            {officer.is_active ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openStatusConfirmModal(officer)}
                                className="inline-flex items-center justify-center gap-1.5 min-w-[144px] px-3 py-1.5 rounded-xl text-[11.5px] font-semibold bg-white hover:bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA] transition-colors disabled:opacity-50"
                              >
                                <UserX className="w-3.5 h-3.5" />
                                {isBusy
                                  ? 'Inactivating...'
                                  : 'Inactivate Account'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openStatusConfirmModal(officer)}
                                className="inline-flex items-center justify-center gap-1.5 min-w-[144px] px-3 py-1.5 rounded-xl text-[11.5px] font-semibold bg-white hover:bg-[#F2F7F4] text-[#1D4B2C] border border-[#C5D9CE] transition-colors disabled:opacity-50"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                {isBusy ? 'Activating...' : 'Set Active'}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="px-5 py-3 border-t border-[#DCE6DF] bg-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-[11.5px] text-gray-500">
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  Showing {showingStart}–{showingEnd} of{' '}
                  {filteredAndSortedOfficers.length} officer accounts
                </span>

                <label className="inline-flex items-center gap-1.5">
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setCurrentPage(1);
                    }}
                    className="px-2 py-1 rounded-lg border border-[#DCE6DF] bg-white text-[11.5px] font-semibold text-gray-800 focus:outline-none focus:border-[#1D4B2C]"
                  >
                    <option value={8}>8 per page</option>
                    <option value={15}>15 per page</option>
                    <option value={25}>25 per page</option>
                  </select>
                </label>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DCE6DF] bg-white text-gray-800 hover:bg-[#F2F7F4] disabled:opacity-40 disabled:pointer-events-none"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Previous
                </button>

                {pageNumbers.map((pageNum) => (
                  <button
                    key={pageNum}
                    type="button"
                    onClick={() => setCurrentPage(pageNum)}
                    className={`min-w-[28px] h-7 px-2 rounded-lg text-[11.5px] font-semibold transition-colors ${
                      pageNum === safePage
                        ? 'bg-[#1D4B2C] text-white'
                        : 'border border-[#DCE6DF] bg-white text-gray-800 hover:bg-[#F2F7F4]'
                    }`}
                  >
                    {pageNum}
                  </button>
                ))}

                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() =>
                    setCurrentPage((p) => Math.min(totalPages, p + 1))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DCE6DF] bg-white text-gray-800 hover:bg-[#F2F7F4] disabled:opacity-40 disabled:pointer-events-none"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Officer Term Handoff Callout Strip */}
            <div className="mx-5 mb-5 px-4 py-3 rounded-xl bg-[#F2F7F4] border border-[#C5D9CE] flex items-center gap-2.5 text-[11.5px] text-[#0A400C]">
              <Info className="w-4 h-4 text-[#1D4B2C] shrink-0" />
              <span>
                <strong className="font-bold">Full academic year coverage:</strong>{' '}
                Only one officer account is permitted per academic year, covering
                all academic work across 1st Semester, 2nd Semester, and Summer.
                Inactivate outgoing officer accounts when changing officers and
                create a new officer account while keeping the elected
                student&apos;s student account separate.
              </span>
            </div>
          </div>
        </div>
      </SidebarLayout>

      {/* Inactivate / Reactivate Officer Confirmation Modal */}
      {statusTargetOfficer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="adviser-status-modal-title"
        >
          <div className="w-full max-w-[460px] rounded-2xl border border-gray-200/90 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3
                  id="adviser-status-modal-title"
                  className="text-lg font-bold tracking-tight text-gray-900"
                >
                  {isClosingTarget
                    ? 'Inactivate officer account?'
                    : 'Reactivate officer account?'}
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  {statusTargetOfficer.fullname || '—'}
                  {statusTargetOfficer.dwcc_id_number &&
                  statusTargetOfficer.dwcc_id_number !== '—'
                    ? ` - ${statusTargetOfficer.dwcc_id_number}`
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
                ? 'This will mark the outgoing officer account as inactive and revoke active officer access across 1st Semester, 2nd Semester, and Summer. Historical department records and certificates are preserved.'
                : 'Restore active officer access for this account across 1st Semester, 2nd Semester, and Summer. Existing records and department assignment are retained.'}
            </p>

            <div className="mt-4 rounded-xl border border-gray-200/80 bg-[#f6f8f7] px-3.5 py-2.5 text-xs text-gray-500">
              Department: {departmentName} ({departmentCode}) · Term:{' '}
              {activeTermLabel}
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
                onClick={handleConfirmToggleOfficerStatus}
                disabled={isTogglingTarget}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium text-white disabled:opacity-50 transition ${
                  isClosingTarget
                    ? 'bg-[#c53b2b] hover:bg-[#a93022]'
                    : 'bg-[#1D4B2C] hover:bg-[#0A400C]'
                }`}
              >
                {isTogglingTarget && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>
                  {isClosingTarget ? 'Inactivate account' : 'Set active'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Officer Account Modal */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-[#DCE6DF] shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#DCE6DF] flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-bold text-gray-900">
                  Create Officer Account
                </h3>
                <p className="text-[12px] text-gray-500 mt-0.5">
                  Provision a new active officer account under {departmentName}{' '}
                  for SY {formatDisplaySY(targetAcademicYearForCreation)}
                  (covering 1st Semester, 2nd Semester, and Summer) while
                  keeping the student account separate.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !creatingAccount && setCreateModalOpen(false)}
                className="p-1 rounded-lg text-gray-500 hover:bg-[#F2F7F4]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleCreateOfficerAccount}
              className="p-5 space-y-3.5"
            >
              {formError && (
                <div className="px-3 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[12px] text-[#991B1B]">
                  {formError}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[12px] font-semibold text-gray-900">
                    DWCC ID Number *
                  </label>
                  <button
                    type="button"
                    onClick={handleRegenerateDwccId}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D4B2C] hover:text-[#0A400C]"
                    title="Generate next Officer DWCC ID"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Auto</span>
                  </button>
                </div>
                <input
                  type="text"
                  required
                  readOnly
                  value={newOfficerForm.dwcc_id_number}
                  placeholder={`OFF-${departmentCode || 'GEN'}-001`}
                  className="w-full px-3 py-2 rounded-xl border border-[#C5D9CE] bg-[#F2F7F4]/70 text-[#0A400C] font-semibold font-mono text-[12.5px] cursor-not-allowed focus:outline-none"
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  Format: OFF-{departmentCode || 'GEN'}-(Number) · Account ID
                  auto-generated by database
                </p>
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-gray-900 mb-1">
                  Officer Position *
                </label>
                <input
                  type="text"
                  required
                  value={newOfficerForm.position}
                  onChange={(e) =>
                    setNewOfficerForm((prev) => ({
                      ...prev,
                      position: e.target.value,
                    }))
                  }
                  placeholder="e.g., President, Vice President, Secretary, Treasurer"
                  className="w-full px-3 py-2 rounded-xl border border-[#DCE6DF] text-[12.5px] focus:outline-none focus:border-[#1D4B2C]"
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  Stored in the officer account name field so the elected
                  student&apos;s student account remains unchanged.
                </p>
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-gray-900 mb-1">
                  Officer Login Email *
                </label>
                <input
                  type="email"
                  required
                  value={newOfficerForm.email}
                  onChange={(e) =>
                    setNewOfficerForm((prev) => ({
                      ...prev,
                      email: e.target.value,
                    }))
                  }
                  placeholder="e.g., president.sit@dwcc.edu.ph"
                  className="w-full px-3 py-2 rounded-xl border border-[#DCE6DF] text-[12.5px] focus:outline-none focus:border-[#1D4B2C]"
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  Use a dedicated officer email (not the student&apos;s existing
                  login email) to avoid auth ID collisions.
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[12px] font-semibold text-gray-900">
                    Initial Password (for Credential Handoff) *
                  </label>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="text-[11px] font-medium text-gray-500 hover:text-gray-800"
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                    <button
                      type="button"
                      onClick={handleRegeneratePassword}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D4B2C] hover:text-[#0A400C]"
                      title="Generate a new initial password"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>Regenerate</span>
                    </button>
                  </div>
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={newOfficerForm.password}
                  onChange={(e) =>
                    setNewOfficerForm((prev) => ({
                      ...prev,
                      password: e.target.value,
                    }))
                  }
                  placeholder="Auto-generated initial password"
                  className="w-full px-3 py-2 rounded-xl border border-[#DCE6DF] font-mono text-[12.5px] focus:outline-none focus:border-[#1D4B2C]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-gray-900 mb-1">
                    Year &amp; Section
                  </label>
                  <input
                    type="text"
                    value={newOfficerForm.year_and_section}
                    onChange={(e) =>
                      setNewOfficerForm((prev) => ({
                        ...prev,
                        year_and_section: e.target.value,
                      }))
                    }
                    placeholder="e.g., 3rd Year · BSIT 3A"
                    className="w-full px-3 py-2 rounded-xl border border-[#DCE6DF] text-[12.5px] focus:outline-none focus:border-[#1D4B2C]"
                  />
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-gray-900 mb-1">
                    RFID Tag UID
                  </label>
                  <input
                    type="text"
                    value={newOfficerForm.rfid_tag_uid}
                    onChange={(e) =>
                      setNewOfficerForm((prev) => ({
                        ...prev,
                        rfid_tag_uid: e.target.value,
                      }))
                    }
                    placeholder="Optional"
                    className="w-full px-3 py-2 rounded-xl border border-[#DCE6DF] text-[12.5px] focus:outline-none focus:border-[#1D4B2C]"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={creatingAccount}
                  onClick={() => setCreateModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-xl border border-[#DCE6DF] text-[12px] font-semibold text-gray-600 hover:bg-[#F2F7F4]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingAccount || isCreateDisabledForActiveYear}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#1D4B2C] hover:bg-[#0A400C] text-white text-[12px] font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {creatingAccount ? 'Creating...' : 'Create Officer Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}