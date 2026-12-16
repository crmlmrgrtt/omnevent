import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  Users,
  UserX,
  Search,
  ShieldCheck,
  UserPlus,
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
  Lock,
  UserCheck,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import {
  ADVISER_NAV_ITEMS,
  normalizeSchoolYear,
  formatDisplaySchoolYear,
} from './Overview';

const ACADEMIC_TERM_COVERAGE = ['1st Semester', '2nd Semester'];

function sanitizeSemester(sem) {
  const clean = String(sem || '').trim();
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower === '1st' || lower === '1st sem' || lower === '1st semester') {
    return '1st Semester';
  }
  if (lower === '2nd' || lower === '2nd sem' || lower === '2nd semester') {
    return '2nd Semester';
  }
  return clean;
}

function extractAcademicYearRowsFromDatabase(sourceObj = {}) {
  if (!sourceObj || typeof sourceObj !== 'object') return [];
  if (Array.isArray(sourceObj.academic_years)) return sourceObj.academic_years;
  if (Array.isArray(sourceObj.academicYears)) return sourceObj.academicYears;
  if (Array.isArray(sourceObj.rows)) return sourceObj.rows;
  return [];
}

function getNumericAcademicYearId(row) {
  if (!row || typeof row !== 'object') return -Infinity;
  const rawId = row.academic_year_id ?? row.id ?? row.sy_id ?? row.academicYearId;
  const num = Number(rawId);
  return Number.isFinite(num) ? num : -Infinity;
}

function sortAcademicYearRowsAsc(rows = []) {
  const validRows = Array.isArray(rows)
    ? rows.filter((row) => row && typeof row === 'object')
    : [];

  const hasNumericIds = validRows.some(
    (row) => getNumericAcademicYearId(row) !== -Infinity
  );

  if (!hasNumericIds) return validRows;

  return [...validRows].sort(
    (a, b) => getNumericAcademicYearId(a) - getNumericAcademicYearId(b)
  );
}

function compareAcademicYearsDesc(a, b) {
  return String(b || '').localeCompare(String(a || ''), undefined, {
    numeric: true,
  });
}

function getLastAcademicYearRow(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const orderedAsc = sortAcademicYearRowsAsc(rows);
  if (orderedAsc.length > 0) {
    return orderedAsc[orderedAsc.length - 1];
  }
  return rows[rows.length - 1];
}

function extractSchoolYearsDescFromRows(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const years = rows
    .map((row) =>
      typeof row === 'string'
        ? row
        : row?.school_year ?? row?.schoolYear ?? ''
    )
    .map(normalizeSchoolYear)
    .filter(Boolean);

  return Array.from(new Set(years)).sort(compareAcademicYearsDesc);
}

function pickLastAcademicYearAndSemester(rows = []) {
  const lastRow = getLastAcademicYearRow(rows);
  if (!lastRow) {
    return { schoolYear: '', semester: '' };
  }

  if (typeof lastRow === 'string') {
    return {
      schoolYear: normalizeSchoolYear(lastRow),
      semester: '',
    };
  }

  return {
    schoolYear: normalizeSchoolYear(
      lastRow?.school_year ?? lastRow?.schoolYear ?? ''
    ),
    semester: sanitizeSemester(
      lastRow?.active_semester ?? lastRow?.semester ?? lastRow?.term ?? ''
    ),
  };
}

/**
- Resolves covered terms for an officer account. Because a department officer
- covers the whole academic year (1st Semester, 2nd Semester),
- defaults to the full academic year coverage unless a specific single term is stored.
 */
function resolveOfficerCoverage(item) {
  if (Array.isArray(item?.covered_terms) && item.covered_terms.length > 0) {
    return item.covered_terms.map((t) => sanitizeSemester(t) || t);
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
    s === 'closed' ||
    s === 'inactive' ||
    s === 'disabled' ||
    s === 'deactivated' ||
    s === 'term_ended'
  ) {
    return 'Closed';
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
- Generates next officer DWCC ID in OFF-(School Code)-(Number) format
- based on existing accounts in the directory.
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
- Generates a strong initial password for credential handoff.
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

  const onSelectSY = outletContext?.onSelectSchoolYear;
  const onSelectSem = outletContext?.onSelectSemester;

  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);
  const lastAcademicYearAppliedRef = useRef(false);
  const copyTimerRef = useRef(null);

  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [lastDbSchoolYear, setLastDbSchoolYear] = useState('');
  const [availableSchoolYears, setAvailableSchoolYears] = useState([]);
  const [semesterOptions, setSemesterOptions] = useState(ACADEMIC_TERM_COVERAGE);
  const [termsLoaded, setTermsLoaded] = useState(false);

  const [officers, setOfficers] = useState([]);
  const [allDirectoryAccounts, setAllDirectoryAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [bannerNotice, setBannerNotice] = useState(null);
  const [busyUserId, setBusyUserId] = useState(null);
  const [notifRefreshKey] = useState(0);

  // Status confirmation modal state (only used when closing an Active officer)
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

  // Create Officer Account modal state: ID Number, Name, DWCC Email, Password, Academic Year
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState('');
  const [newOfficerForm, setNewOfficerForm] = useState({
    dwcc_id_number: '',
    fullname: '',
    email: '',
    password: '',
    academic_year: '',
  });

  const fetchSeqRef = useRef(0);

  const normalizedSchoolYear = useMemo(
    () => normalizeSchoolYear(schoolYear),
    [schoolYear]
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleSchoolYearFilterChange = useCallback(
    (nextVal) => {
      userSelectedSYRef.current = true;
      const cleanSY = normalizeSchoolYear(nextVal);
      setSchoolYear(cleanSY);
      setCurrentPage(1);
      if (typeof onSelectSY === 'function') {
        onSelectSY(cleanSY);
      }
    },
    [onSelectSY]
  );

  const handleSemesterFilterChange = useCallback(
    (nextVal) => {
      userSelectedSemRef.current = true;
      const cleanSem = sanitizeSemester(nextVal);
      setSemester(cleanSem);
      setCurrentPage(1);
      if (typeof onSelectSem === 'function') {
        onSelectSem(cleanSem);
      }
    },
    [onSelectSem]
  );

  // Fetch academic years strictly from `academic_years`, sort dropdown descending, and default to the last row
  useEffect(() => {
    let active = true;

    async function loadAcademicYearsFromTable() {
      try {
        let ayRows = [];

        if (supabase) {
          const { data: tableData, error: tableError } = await supabase
            .from('academic_years')
            .select(
              'academic_year_id, school_year, active_semester, is_active, created_at'
            )
            .order('academic_year_id', { ascending: true });

          if (!tableError && Array.isArray(tableData)) {
            ayRows = tableData;
          }
        }

        if (ayRows.length === 0) {
          const res = await callProxy('getAcademicTerms', {
            departmentId,
            table: 'academic_years',
            sourceTable: 'academic_years',
            includeAllAcademicYears: true,
          });
          const termData = res?.data || res || {};
          ayRows = extractAcademicYearRowsFromDatabase(termData);
        }

        const yearsDescFromTable = extractSchoolYearsDescFromRows(ayRows);
        const lastTerm = pickLastAcademicYearAndSemester(ayRows);

        const semsFromTable = Array.from(
          new Set(
            ayRows
              .map((row) =>
                typeof row === 'object'
                  ? sanitizeSemester(
                      row?.active_semester ?? row?.semester ?? row?.term ?? ''
                    )
                  : ''
              )
              .filter(Boolean)
          )
        );

        if (!active) return;

        setAvailableSchoolYears(yearsDescFromTable);
        if (semsFromTable.length > 0 || lastTerm.semester) {
          setSemesterOptions(
            Array.from(
              new Set([
                ...ACADEMIC_TERM_COVERAGE,
                ...(lastTerm.semester ? [lastTerm.semester] : []),
                ...semsFromTable,
              ])
            )
          );
        }

        if (lastTerm.schoolYear) {
          setLastDbSchoolYear(lastTerm.schoolYear);
        }

        if (!lastAcademicYearAppliedRef.current) {
          lastAcademicYearAppliedRef.current = true;
          if (!userSelectedSYRef.current) {
            setSchoolYear(lastTerm.schoolYear);
            if (typeof onSelectSY === 'function' && lastTerm.schoolYear) {
              onSelectSY(lastTerm.schoolYear);
            }
          }
          if (!userSelectedSemRef.current) {
            setSemester(lastTerm.semester);
            if (typeof onSelectSem === 'function' && lastTerm.semester) {
              onSelectSem(lastTerm.semester);
            }
          }
        }
      } catch {
        if (!active) return;
        setAvailableSchoolYears([]);
        setSemesterOptions(ACADEMIC_TERM_COVERAGE);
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
  }, [departmentId, onSelectSY, onSelectSem]);

  const loadOfficerAccounts = useCallback(
    async (isManualRefresh = false) => {
      if (!departmentId) {
        setOfficers([]);
        setAllDirectoryAccounts([]);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      const seq = ++fetchSeqRef.current;
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);
      setErrorMsg('');

      try {
        const response = await callProxy('getAdviserOfficerDirectory', {
          departmentId,
          department_id: departmentId,
          fullAcademicYearCoverage: true,
          includeClosed: true,
        });
        if (seq !== fetchSeqRef.current) return;

        const payloadData = response?.data ?? response ?? {};
        const list = Array.isArray(payloadData?.members)
          ? payloadData.members
          : Array.isArray(payloadData?.users)
            ? payloadData.users
            : [];

        const payloadAyRows = extractAcademicYearRowsFromDatabase(payloadData);
        if (payloadAyRows.length > 0 && availableSchoolYears.length === 0) {
          const yearsDescFromPayload =
            extractSchoolYearsDescFromRows(payloadAyRows);
          const lastTerm = pickLastAcademicYearAndSemester(payloadAyRows);
          setAvailableSchoolYears(yearsDescFromPayload);
          if (lastTerm.schoolYear) {
            setLastDbSchoolYear(lastTerm.schoolYear);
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
              item.school_year || item.schoolYear || item.academic_year || ''
            );
            const coveredTerms = resolveOfficerCoverage(item);
            return {
              user_id: item.user_id,
              dwcc_id_number: String(item.dwcc_id_number || '').trim() || '—',
              fullname:
                String(item.fullname || item.position || '').trim() ||
                'Unnamed Officer',
              email: String(item.email || '').trim() || '—',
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
        setLastUpdatedAt(new Date());
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Failed to load officer accounts.'
        );
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [departmentId, availableSchoolYears.length]
  );

  useEffect(() => {
    if (!termsLoaded) return;
    loadOfficerAccounts(false);
  }, [termsLoaded, loadOfficerAccounts]);

  const idSourceAccounts = useMemo(
    () => (allDirectoryAccounts.length > 0 ? allDirectoryAccounts : officers),
    [allDirectoryAccounts, officers]
  );

  const targetAcademicYearForCreation = useMemo(() => {
    if (lastDbSchoolYear) return lastDbSchoolYear;
    if (availableSchoolYears.length > 0) {
      return normalizeSchoolYear(availableSchoolYears[0]);
    }
    return '';
  }, [lastDbSchoolYear, availableSchoolYears]);

  const existingActiveOfficerForAcademicYear = useMemo(() => {
    if (!targetAcademicYearForCreation) return null;
    return (
      officers.find(
        (o) =>
          o.is_active &&
          normalizeSchoolYear(o.created_school_year) ===
            targetAcademicYearForCreation
      ) || null
    );
  }, [officers, targetAcademicYearForCreation]);

  const isCreateDisabledForActiveYear =
    !targetAcademicYearForCreation ||
    Boolean(existingActiveOfficerForAcademicYear);

  const openCreateOfficerModal = () => {
    if (!targetAcademicYearForCreation) {
      setBannerNotice({
        type: 'error',
        text: 'No academic year found in academic_years table.',
      });
      return;
    }

    if (existingActiveOfficerForAcademicYear) {
      setBannerNotice({
        type: 'error',
        text: `Only one active officer account is allowed per academic year (covering 1st Semester and 2nd Semester). Academic Year ${formatDisplaySchoolYear(
          targetAcademicYearForCreation
        )} already has an active officer account (${
          existingActiveOfficerForAcademicYear.fullname
        } · ${existingActiveOfficerForAcademicYear.dwcc_id_number}).`,
      });
      return;
    }

    const autoDwccId = generateNextOfficerDwccId(
      departmentCode,
      idSourceAccounts
    );
    setFormError('');
    setShowPassword(false);
    setNewOfficerForm({
      dwcc_id_number: autoDwccId,
      fullname: '',
      email: '',
      password: generateInitialPassword(12),
      academic_year: targetAcademicYearForCreation,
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

  // Closed / Past Term officer accounts remain visible across academic year filters;
  // Active officer accounts are scoped by the selected academic year.
  const termScopedOfficers = useMemo(() => {
    const targetSY = normalizedSchoolYear;
    const targetSem = sanitizeSemester(semester).toLowerCase();

    return officers.filter((o) => {
      if (!o.is_active) {
        return true;
      }
      if (targetSY && normalizeSchoolYear(o.created_school_year) !== targetSY) {
        return false;
      }
      if (targetSem) {
        const covered =
          Array.isArray(o.covered_terms) && o.covered_terms.length > 0
            ? o.covered_terms.map((t) => sanitizeSemester(t).toLowerCase())
            : ACADEMIC_TERM_COVERAGE.map((t) => t.toLowerCase());
        if (!covered.includes(targetSem)) {
          return false;
        }
      }
      return true;
    });
  }, [officers, normalizedSchoolYear, semester]);

  const counts = useMemo(() => {
    const activeCount = termScopedOfficers.filter((o) => o.is_active).length;
    const closedCount = officers.filter((o) => !o.is_active).length;
    return {
      totalOfficers: termScopedOfficers.length,
      activeCount,
      closedCount,
    };
  }, [termScopedOfficers, officers]);

  const filteredAndSortedOfficers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = termScopedOfficers.filter((o) => {
      if (statusFilter === 'active' && !o.is_active) return false;
      if (statusFilter === 'closed' && o.is_active) return false;
      if (!q) return true;

      return (
        o.fullname.toLowerCase().includes(q) ||
        o.dwcc_id_number.toLowerCase().includes(q) ||
        o.email.toLowerCase().includes(q) ||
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
    if (!officer.is_active) return;
    setStatusModalTarget({ officer, nextStatus: 'Closed' });
  };

  const closeStatusConfirmModal = () => {
    if (statusModalTarget && busyUserId === statusModalTarget.officer?.user_id) {
      return;
    }
    setStatusModalTarget(null);
  };

  const handleConfirmToggleOfficerStatus = async () => {
    const officer = statusModalTarget?.officer;
    if (!officer?.user_id || !officer.is_active || busyUserId) return;

    const nextStatus = 'Closed';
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
        grantAccess: false,
        targetRole: 'Department Officer',
        schoolYear:
          normalizedSchoolYear || officer.created_school_year || undefined,
        school_year:
          normalizedSchoolYear || officer.created_school_year || undefined,
        covered_terms: ACADEMIC_TERM_COVERAGE,
      });

      setOfficers((prev) =>
        prev.map((row) =>
          row.user_id === officer.user_id
            ? {
                ...row,
                account_status: nextStatus,
                is_active: false,
              }
            : row
        )
      );

      setStatusModalTarget(null);
      setBannerNotice({
        type: 'success',
        text: `Closed outgoing officer account for ${officer.fullname} (${officer.dwcc_id_number}). Closed accounts cannot be reactivated; you may now create a new officer account and reuse the email.`,
      });
    } catch (err) {
      setBannerNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to close officer account.',
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleCreateOfficerAccount = async (e) => {
    e.preventDefault();
    setFormError('');

    const activeSY = targetAcademicYearForCreation;

    if (!activeSY) {
      setFormError('No academic year found in academic_years table.');
      return;
    }

    if (existingActiveOfficerForAcademicYear) {
      setFormError(
        `Only one active officer account is allowed per academic year (covering 1st Semester and 2nd Semester). Academic Year ${formatDisplaySchoolYear(
          activeSY
        )} already has an active officer account (${
          existingActiveOfficerForAcademicYear.fullname
        }).`
      );
      return;
    }

    const finalDwccId =
      newOfficerForm.dwcc_id_number.trim() ||
      generateNextOfficerDwccId(departmentCode, idSourceAccounts);
    const officerName = newOfficerForm.fullname.trim();
    const email = newOfficerForm.email.trim().toLowerCase();
    const password =
      newOfficerForm.password.trim() || generateInitialPassword(12);

    if (!finalDwccId || !officerName || !email || !activeSY) {
      setFormError(
        'ID number, name, DWCC email, and academic year are required.'
      );
      return;
    }

    if (password.length < 8) {
      setFormError('Password must be at least 8 characters long.');
      return;
    }

    setCreatingAccount(true);
    try {
      const response = await callProxy('createAdviserOfficerAccount', {
        departmentId,
        department_id: departmentId,
        dwcc_id_number: finalDwccId,
        fullname: officerName,
        email,
        password,
        account_status: 'Active',
        role_name: 'Department Officer',
        schoolYear: activeSY,
        school_year: activeSY,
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
        createdRecord?.school_year || activeSY
      );
      const coveredTerms = resolveOfficerCoverage({
        ...createdRecord,
        covered_terms: createdRecord?.covered_terms || ACADEMIC_TERM_COVERAGE,
      });

      const newRow = {
        user_id: createdRecord?.user_id,
        dwcc_id_number: createdRecord?.dwcc_id_number || finalDwccId,
        fullname: createdRecord?.fullname || officerName,
        email: createdRecord?.email || email,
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
        academic_year: derivedSY,
      });
      setCopiedCreds(false);

      setNewOfficerForm({
        dwcc_id_number: '',
        fullname: '',
        email: '',
        password: '',
        academic_year: '',
      });
      setCreateModalOpen(false);
      setBannerNotice({
        type: 'success',
        text: `Created new active officer account (${newRow.dwcc_id_number}) for "${officerName}" covering Academic Year ${formatDisplaySchoolYear(
          derivedSY
        )} (1st Semester and 2nd Semester).`,
      });

      await loadOfficerAccounts(true);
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
      `Name: ${issuedCredentials.fullname}`,
      `ID Number: ${issuedCredentials.dwcc_id_number}`,
      `DWCC Email: ${issuedCredentials.email}`,
      `Password: ${issuedCredentials.password}`,
      `Academic Year: ${formatDisplaySchoolYear(
        issuedCredentials.academic_year || ''
      )}`,
      `Coverage: 1st Semester and 2nd Semester`,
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
      <span className="inline-flex flex-col ml-1 align-middle text-[#1D4B2C]/45">
        <ChevronUp
          className={`w-2.5 h-2.5 -mb-0.5 ${
            isActive && sortDir === 'asc' ? 'text-[#1D4B2C]' : ''
          }`}
        />
        <ChevronDown
          className={`w-2.5 h-2.5 ${
            isActive && sortDir === 'desc' ? 'text-[#1D4B2C]' : ''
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
  const isTogglingTarget =
    statusTargetOfficer && busyUserId === statusTargetOfficer.user_id;

  const activeTermLabel = useMemo(() => {
    const syLabel = formatDisplaySchoolYear(normalizedSchoolYear);
    const semLabel = semester
      ? `${semester} (Full SY: 1st & 2nd Sem)`
      : '1st Sem · 2nd Sem';
    return `${syLabel} · ${semLabel}`;
  }, [normalizedSchoolYear, semester]);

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

  const headerSelectors = useMemo(
    () => (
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
              value={semester}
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
    ),
    [
      normalizedSchoolYear,
      handleSchoolYearFilterChange,
      availableSchoolYears,
      semester,
      handleSemesterFilterChange,
      semesterOptions,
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
        headerSubtitle="Department officer credential provisioning and term handover governance"
        headerCenter={headerSelectors}
        footerTagline="Oversight, made simple. Monitor your department. Officers cover 1st Semester and 2nd Semester."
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
                  Officer Access Management
                </h1>
                <p className="text-xs text-gray-600 mt-1">
                  Provision department officer credentials for{' '}
                  <span className="font-semibold text-gray-900">
                    {activeTermLabel}
                  </span>{' '}
                  and close outgoing accounts at academic year end while keeping student accounts intact.
                </p>
              </div>

              <div className="flex flex-col sm:items-end gap-1.5 shrink-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => loadOfficerAccounts(true)}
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
                    disabled={loading || isCreateDisabledForActiveYear}
                    onClick={openCreateOfficerModal}
                    title={
                      !targetAcademicYearForCreation
                        ? 'No academic year available in academic_years table'
                        : existingActiveOfficerForAcademicYear
                          ? `Academic Year ${formatDisplaySchoolYear(
                              targetAcademicYearForCreation
                            )} already has an active officer account`
                          : `Create officer account for A.Y. ${formatDisplaySchoolYear(
                              targetAcademicYearForCreation
                            )} (1st Sem, 2nd Sem)`
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[#1D4B2C] hover:bg-[#153921] text-white transition-colors shadow-2xs disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-[#1D4B2C] cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Create Officer Account</span>
                  </button>
                </div>

                {!loading &&
                  targetAcademicYearForCreation &&
                  existingActiveOfficerForAcademicYear && (
                    <span className="text-[11px] font-medium text-gray-500">
                      A.Y.{' '}
                      {formatDisplaySchoolYear(targetAcademicYearForCreation)}{' '}
                      already has an active officer account
                    </span>
                  )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 text-xs">
              <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                    Academic Year
                  </p>
                  <p className="font-bold text-gray-900 mt-0.5">
                    {targetAcademicYearForCreation
                      ? `A.Y. ${formatDisplaySchoolYear(
                          targetAcademicYearForCreation
                        )} · 1st & 2nd Semester`
                      : 'No academic year set'}
                  </p>
                </div>
                {!loading && existingActiveOfficerForAcademicYear ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]">
                    <ShieldCheck className="w-3 h-3" />
                    1 active officer assigned
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                    <AlertCircle className="w-3 h-3" />
                    {targetAcademicYearForCreation
                      ? 'Ready for assignment'
                      : 'No academic year in table'}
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

          {/* FEEDBACK BANNER */}
          {bannerNotice && (
            <div
              className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
                bannerNotice.type === 'success'
                  ? 'bg-[#E1EFE6] border-[#C5D9CE] text-[#1D4B2C]'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              <div className="flex items-center gap-2">
                {bannerNotice.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-[#1D4B2C]" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
                )}
                <span>{bannerNotice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setBannerNotice(null)}
                className="p-1 hover:opacity-75 cursor-pointer"
                aria-label="Dismiss notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* NEWLY CREATED OFFICER CREDENTIAL HANDOFF CARD */}
          {issuedCredentials && (
            <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-2xs">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1D4B2C]">
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>
                    New Officer Credentials Ready for Handoff —{' '}
                    {issuedCredentials.fullname}
                  </span>
                </div>
                <p className="text-xs text-gray-700 font-mono">
                  ID: {issuedCredentials.dwcc_id_number} · Email:{' '}
                  {issuedCredentials.email} · Password:{' '}
                  {issuedCredentials.password} · A.Y.:{' '}
                  {formatDisplaySchoolYear(
                    issuedCredentials.academic_year || ''
                  )}{' '}
                  (1st &amp; 2nd Sem)
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCopyCredentials}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#C5D9CE] text-xs font-semibold text-[#1D4B2C] hover:bg-[#E1EFE6] transition-colors cursor-pointer"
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
                  className="p-1.5 rounded-lg text-gray-500 hover:bg-white/70 cursor-pointer"
                  aria-label="Close credential summary"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* 3-CARD KPI SUMMARY STRIP */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Card 1: Active Officer Accounts */}
            <button
              type="button"
              onClick={() => {
                setStatusFilter((prev) =>
                  prev === 'active' ? 'all' : 'active'
                );
                setCurrentPage(1);
              }}
              className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
                statusFilter === 'active'
                  ? 'border-[#1D4B2C] bg-[#F7FAF8]'
                  : 'border-gray-200/90 bg-white hover:border-[#1D4B2C]/50'
              }`}
            >
              <div>
                <p className="text-xs font-medium text-gray-500">
                  Active officer accounts
                </p>
                <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                  {loading ? '—' : counts.activeCount}
                </p>
                <p className="text-[11px] text-[#1D4B2C] font-medium mt-1">
                  Full SY (1st &amp; 2nd Semester)
                </p>
              </div>
              <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
                <UserCheck className="w-4 h-4" />
              </div>
            </button>

            {/* Card 2: Closed / Past Term Officer Accounts */}
            <button
              type="button"
              onClick={() => {
                setStatusFilter((prev) =>
                  prev === 'closed' ? 'all' : 'closed'
                );
                setCurrentPage(1);
              }}
              className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
                statusFilter === 'closed'
                  ? 'border-[#1D4B2C] bg-[#F7FAF8]'
                  : 'border-gray-200/90 bg-white hover:border-[#1D4B2C]/50'
              }`}
            >
              <div>
                <p className="text-xs font-medium text-gray-500">
                  Closed / past term accounts
                </p>
                <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                  {loading ? '—' : counts.closedCount}
                </p>
                <p className="text-[11px] text-gray-400 mt-1">
                  Preserved across all term filters
                </p>
              </div>
              <div className="w-9 h-9 rounded-xl bg-gray-100 text-gray-600 flex items-center justify-center shrink-0">
                <UserX className="w-4 h-4" />
              </div>
            </button>

            {/* Card 3: Total Officer Accounts in View */}
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all');
                setCurrentPage(1);
              }}
              className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
                statusFilter === 'all'
                  ? 'border-[#1D4B2C] bg-[#F7FAF8]'
                  : 'border-gray-200/90 bg-white hover:border-[#1D4B2C]/50'
              }`}
            >
              <div>
                <p className="text-xs font-medium text-gray-500">
                  Officer accounts in view
                </p>
                <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                  {loading ? '—' : counts.totalOfficers}
                </p>
                <p className="text-[11px] text-[#1D4B2C] font-medium mt-1 truncate">
                  {departmentCode} directory
                </p>
              </div>
              <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
                <Users className="w-4 h-4" />
              </div>
            </button>
          </div>

          {/* MAIN OFFICER ACCOUNTS TABLE CARD */}
          <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-gray-100 pb-4">
              <div>
                <h2 className="text-base font-bold text-gray-900">
                  Department Officer Accounts
                </h2>
                <p className="text-xs text-gray-500 mt-1">
                  Officers cover the full academic year (1st Semester and 2nd Semester). Closed accounts remain visible across term filters and cannot be reactivated.
                </p>
              </div>

              {/* Filter Pills */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('all');
                    setCurrentPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors border cursor-pointer ${
                    statusFilter === 'all'
                      ? 'bg-[#E1EFE6] border-[#C5D9CE] text-[#1D4B2C]'
                      : 'bg-white border-gray-200 text-gray-600 hover:bg-[#F2F7F4]'
                  }`}
                >
                  <span>All Officers</span>
                  <span
                    className={`px-1.5 rounded-full text-[10.5px] font-bold tabular-nums ${
                      statusFilter === 'all'
                        ? 'bg-white text-[#1D4B2C]'
                        : 'bg-gray-100 text-gray-600'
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
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors border cursor-pointer ${
                    statusFilter === 'active'
                      ? 'bg-[#E1EFE6] border-[#C5D9CE] text-[#1D4B2C]'
                      : 'bg-white border-gray-200 text-gray-600 hover:bg-[#F2F7F4]'
                  }`}
                >
                  <span>Active</span>
                  <span
                    className={`px-1.5 rounded-full text-[10.5px] font-bold tabular-nums ${
                      statusFilter === 'active'
                        ? 'bg-white text-[#1D4B2C]'
                        : 'bg-gray-100 text-gray-600'
                    }`}
                  >
                    {counts.activeCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('closed');
                    setCurrentPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors border cursor-pointer ${
                    statusFilter === 'closed'
                      ? 'bg-[#E1EFE6] border-[#C5D9CE] text-[#1D4B2C]'
                      : 'bg-white border-gray-200 text-gray-600 hover:bg-[#F2F7F4]'
                  }`}
                >
                  <span>Closed</span>
                  <span
                    className={`px-1.5 rounded-full text-[10.5px] font-bold tabular-nums ${
                      statusFilter === 'closed'
                        ? 'bg-white text-[#1D4B2C]'
                        : 'bg-gray-100 text-gray-600'
                    }`}
                  >
                    {counts.closedCount}
                  </span>
                </button>
              </div>
            </div>

            {/* Search Toolbar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative w-full sm:max-w-sm">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="Search by name, email, ID number, or SY..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-gray-200 bg-white text-gray-800 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C]"
                />
              </div>

              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCurrentPage(1);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-gray-500 hover:text-[#1D4B2C] self-start sm:self-auto cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Clear Search</span>
                </button>
              )}
            </div>

            {/* Table Container */}
            <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#EEF5F0] border-b border-[#D5E4DA] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                    <th className="py-3.5 px-4">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('dwcc_id_number')}
                        className="inline-flex items-center uppercase hover:opacity-80 cursor-pointer"
                      >
                        ID Number
                        {renderSortIcon('dwcc_id_number')}
                      </button>
                    </th>
                    <th className="py-3.5 px-3.5">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('fullname')}
                        className="inline-flex items-center uppercase hover:opacity-80 cursor-pointer"
                      >
                        Name &amp; DWCC Email
                        {renderSortIcon('fullname')}
                      </button>
                    </th>
                    <th className="py-3.5 px-3.5">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('created_school_year')}
                        className="inline-flex items-center uppercase hover:opacity-80 cursor-pointer"
                      >
                        Academic Year &amp; Coverage
                        {renderSortIcon('created_school_year')}
                      </button>
                    </th>
                    <th className="py-3.5 px-3.5">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('created_at')}
                        className="inline-flex items-center uppercase hover:opacity-80 cursor-pointer"
                      >
                        Created
                        {renderSortIcon('created_at')}
                      </button>
                    </th>
                    <th className="py-3.5 px-3.5">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('account_status')}
                        className="inline-flex items-center uppercase hover:opacity-80 cursor-pointer"
                      >
                        Account Status
                        {renderSortIcon('account_status')}
                      </button>
                    </th>
                    <th className="py-3.5 px-4 text-right uppercase">
                      Term Handover Action
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-gray-100 bg-white">
                  {loading ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-10 px-4 text-center text-gray-400"
                      >
                        Loading officer accounts...
                      </td>
                    </tr>
                  ) : errorMsg ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-10 px-4 text-center text-red-700"
                      >
                        {errorMsg}
                      </td>
                    </tr>
                  ) : paginatedOfficers.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-10 px-4 text-center text-gray-400"
                      >
                        No officer accounts found for this filter. Click
                        &ldquo;Create Officer Account&rdquo; to provision an
                        account covering 1st Semester and 2nd Semester.
                      </td>
                    </tr>
                  ) : (
                    paginatedOfficers.map((officer, idx) => {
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
                          className={`transition-colors hover:bg-[#F2F7F4]/80 ${
                            idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                          }`}
                        >
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span className="inline-block px-2 py-0.5 rounded bg-[#E1EFE6]/70 text-[#1D4B2C] font-mono text-[10.5px] font-semibold">
                              {officer.dwcc_id_number}
                            </span>
                          </td>

                          <td className="py-3.5 px-3.5">
                            <div className="font-bold text-gray-900">
                              {officer.fullname}
                            </div>
                            <div className="text-[11px] text-gray-500 font-mono mt-0.5">
                              {officer.email}
                            </div>
                          </td>

                          <td className="py-3.5 px-3.5 whitespace-nowrap">
                            {officer.created_school_year ? (
                              <div className="space-y-1">
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#F2F7F4] text-[#1D4B2C] border border-[#DCE6DF]">
                                  {formatDisplaySchoolYear(
                                    officer.created_school_year
                                  )}
                                </span>
                                <div className="text-[10.5px] text-gray-400">
                                  1st Sem · 2nd Sem
                                </div>
                              </div>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>

                          <td className="py-3.5 px-3.5 text-gray-600 whitespace-nowrap tabular-nums">
                            {createdDateLabel}
                          </td>

                          <td className="py-3.5 px-3.5 whitespace-nowrap">
                            {officer.is_active ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]">
                                <ShieldCheck className="w-3 h-3" />
                                Active Officer
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold bg-gray-100 text-gray-600 border border-gray-200">
                                Closed (Term Ended)
                              </span>
                            )}
                          </td>

                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            {officer.is_active ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openStatusConfirmModal(officer)}
                                className="inline-flex items-center justify-center gap-1.5 min-w-[144px] px-3 py-1.5 rounded-xl text-[11px] font-semibold bg-white hover:bg-red-50 text-red-700 border border-red-200 transition-colors disabled:opacity-50 cursor-pointer"
                              >
                                <UserX className="w-3.5 h-3.5" />
                                {isBusy ? 'Closing...' : 'Close Account'}
                              </button>
                            ) : (
                              <span
                                title="Closed officer accounts cannot be reactivated"
                                className="inline-flex items-center justify-center gap-1.5 min-w-[144px] px-3 py-1.5 rounded-xl text-[11px] font-medium bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed select-none"
                              >
                                <Lock className="w-3 h-3" />
                                Permanently Closed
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

            {/* Pagination Footer */}
            <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-gray-500">
              <div className="flex flex-wrap items-center gap-3 tabular-nums">
                <span>
                  Showing{' '}
                  <span className="font-semibold text-gray-800">
                    {showingStart}–{showingEnd}
                  </span>{' '}
                  of{' '}
                  <span className="font-semibold text-gray-800">
                    {filteredAndSortedOfficers.length}
                  </span>{' '}
                  officer accounts
                </span>

                <label className="inline-flex items-center gap-1.5">
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setCurrentPage(1);
                    }}
                    className="px-2.5 py-1.5 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 focus:outline-none focus:border-[#1D4B2C] cursor-pointer"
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
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Previous
                </button>

                {pageNumbers.map((pageNum) => (
                  <button
                    key={pageNum}
                    type="button"
                    onClick={() => setCurrentPage(pageNum)}
                    className={`w-8 h-8 rounded-xl text-xs font-bold transition-colors cursor-pointer tabular-nums ${
                      pageNum === safePage
                        ? 'bg-[#1D4B2C] text-white'
                        : 'border border-gray-200 bg-white text-gray-700 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C]'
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
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Officer Term Handoff Callout Strip */}
            <div className="px-4 py-3 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] flex items-center gap-2.5 text-xs text-[#1D4B2C]">
              <Info className="w-4 h-4 text-[#1D4B2C] shrink-0" />
              <span>
                <strong className="font-bold">Full academic year coverage:</strong>{' '}
                Only one active officer account is permitted per academic year,
                covering 1st Semester and 2nd Semester. Once
                closed, an officer account cannot be reactivated; create a
                new officer account for the incoming officer while keeping student
                accounts separate.
              </span>
            </div>
          </section>
        </div>
      </SidebarLayout>

      {/* Closed Officer Confirmation Modal */}
      {statusTargetOfficer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="adviser-status-modal-title"
        >
          <div className="w-full max-w-[460px] rounded-2xl border border-gray-200 bg-white shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE8E0] bg-[#F7FAF8] flex items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-mono font-bold text-[#1D4B2C]">
                  {statusTargetOfficer.dwcc_id_number || 'OFFICER ACCOUNT'}
                </p>
                <h3
                  id="adviser-status-modal-title"
                  className="text-base font-bold tracking-tight text-gray-900 mt-0.5"
                >
                  Close officer account?
                </h3>
              </div>

              <button
                type="button"
                onClick={closeStatusConfirmModal}
                disabled={isTogglingTarget}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-45 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6">
              <p className="text-xs leading-relaxed text-gray-600">
                This will permanently mark{' '}
                <span className="font-bold text-gray-900">
                  {statusTargetOfficer.fullname || 'this officer'}
                </span>{' '}
                as <span className="font-semibold text-red-700">Closed</span>{' '}
                and revoke active officer access across 1st Semester and 2nd
                Semester. Closed accounts cannot be reactivated later, though
                historical department records and certificates are preserved.
              </p>

              <div className="mt-4 rounded-xl border border-gray-200/80 bg-[#FAFDFB] px-3.5 py-2.5 text-xs text-gray-600">
                <span className="font-semibold text-gray-800">Department:</span>{' '}
                {departmentName} ({departmentCode}) ·{' '}
                <span className="font-semibold text-gray-800">Term:</span>{' '}
                {activeTermLabel}
              </div>

              <div className="mt-6 pt-3 border-t border-gray-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={closeStatusConfirmModal}
                  disabled={isTogglingTarget}
                  className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-45 transition cursor-pointer"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  onClick={handleConfirmToggleOfficerStatus}
                  disabled={isTogglingTarget}
                  className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 transition cursor-pointer"
                >
                  {isTogglingTarget && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  <span>Close Account</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create Officer Account Modal */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[1px] p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-gray-200 shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE8E0] bg-[#F7FAF8] flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                  {departmentCode} · A.Y.{' '}
                  {formatDisplaySchoolYear(
                    newOfficerForm.academic_year || targetAcademicYearForCreation
                  )}
                </p>
                <h3 className="text-base font-bold text-gray-900 mt-0.5">
                  Create Officer Account
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Provision a new active officer account under {departmentName}{' '}
                  (covering 1st Semester and 2nd Semester).
                </p>
              </div>
              <button
                type="button"
                onClick={() => !creatingAccount && setCreateModalOpen(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleCreateOfficerAccount}
              className="p-6 space-y-3.5"
            >
              {formError && (
                <div className="px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {formError}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-gray-700">
                    ID Number *
                  </label>
                  <button
                    type="button"
                    onClick={handleRegenerateDwccId}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D4B2C] hover:text-[#153921] cursor-pointer"
                    title="Generate next Officer ID Number"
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
                  className="w-full px-3.5 py-2 rounded-xl border border-[#C5D9CE] bg-[#F7FAF8] text-[#1D4B2C] font-semibold font-mono text-xs cursor-not-allowed focus:outline-none"
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  Format: OFF-{departmentCode || 'GEN'}-(Number)
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Name *
                </label>
                <input
                  type="text"
                  required
                  value={newOfficerForm.fullname}
                  onChange={(e) =>
                    setNewOfficerForm((prev) => ({
                      ...prev,
                      fullname: e.target.value,
                    }))
                  }
                  placeholder="Enter officer full name"
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  DWCC Email *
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
                  placeholder="e.g., officer.sit@dwcc.edu.ph"
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-gray-700">
                    Password *
                  </label>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="text-[11px] font-medium text-gray-500 hover:text-gray-800 cursor-pointer"
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                    <button
                      type="button"
                      onClick={handleRegeneratePassword}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D4B2C] hover:text-[#153921] cursor-pointer"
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
                  minLength={8}
                  value={newOfficerForm.password}
                  onChange={(e) =>
                    setNewOfficerForm((prev) => ({
                      ...prev,
                      password: e.target.value,
                    }))
                  }
                  placeholder="Enter initial password (8+ chars)"
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-200 font-mono text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Academic Year (Latest)
                </label>
                <input
                  type="text"
                  readOnly
                  disabled
                  value={
                    formatDisplaySchoolYear(
                      newOfficerForm.academic_year ||
                        targetAcademicYearForCreation
                    ) || '—'
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-gray-700 font-medium text-xs cursor-not-allowed focus:outline-none"
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  Covers 1st Semester and 2nd Semester.
                </p>
              </div>

              <div className="pt-3 border-t border-gray-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={creatingAccount}
                  onClick={() => setCreateModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingAccount || isCreateDisabledForActiveYear}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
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