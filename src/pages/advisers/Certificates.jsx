import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Lock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Award,
  Send,
  AlertCircle,
  RefreshCw,
  CheckCircle2,
  X,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { ADVISER_NAV_ITEMS } from './Overview';

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTER_OPTIONS = ['1st Semester', '2nd Semester'];

function isSummerSemester(sem) {
  return String(sem || '').trim().toLowerCase().includes('summer');
}

function sanitizeSemester(sem) {
  const clean = String(sem || '').trim();
  return isSummerSemester(clean) ? '' : clean;
}

const normalizeSchoolYear = (sy) =>
  String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .replace(/\s+/g, '')
    .trim();

const formatDisplaySchoolYear = (sy) => {
  const clean = normalizeSchoolYear(sy);
  const match = clean.match(/^(\d{4})-(\d{4})$/);
  return match ? `${match[1]} – ${match[2]}` : clean || 'All School Years';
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

function resolveCertificateSemester(cert) {
  const explicit = sanitizeSemester(
    cert?.semester ?? cert?.term ?? cert?.active_semester ?? ''
  );
  if (explicit) return explicit;

  const dateStr = cert?.issued_at || cert?.created_at || cert?.event_date || '';
  if (!dateStr) return '';
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const month = Number(match[2]);
    if (month >= 8 && month <= 12) return '1st Semester';
    if (month >= 1 && month <= 5) return '2nd Semester';
    return '';
  }
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return '';
  const month = dt.getMonth() + 1;
  if (month >= 8 && month <= 12) return '1st Semester';
  if (month >= 1 && month <= 5) return '2nd Semester';
  return '';
}

function matchesCertificateTerm(cert, targetSY, targetSem) {
  if (!cert || typeof cert !== 'object') return true;
  if (isSummerSemester(resolveCertificateSemester(cert))) return false;

  if (targetSY) {
    const explicitSY = normalizeSchoolYear(
      cert.school_year ?? cert.schoolYear ?? cert.academic_year ?? ''
    );
    const derivedSY = getSchoolYearFromDate(
      cert.issued_at || cert.created_at || cert.event_date || ''
    );
    const resolvedSY = explicitSY || derivedSY;
    if (resolvedSY && resolvedSY !== targetSY) {
      return false;
    }
  }

  if (targetSem) {
    const resolvedSem = resolveCertificateSemester(cert);
    if (resolvedSem && resolvedSem.toLowerCase() !== targetSem.toLowerCase()) {
      return false;
    }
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

function formatIssueDate(ts) {
  if (!ts) return 'Date TBA';
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return String(ts);
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatIssueTime(ts) {
  if (!ts) return '';
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function AdviserCertificates() {
  const { profile } = useAuth();

  const departmentId = Number(profile?.department_id || 0);

  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);

  // Academic term options and active selection
  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [availableSchoolYears, setAvailableSchoolYears] = useState(() =>
    readSharedSchoolYears()
  );
  const [availableSemesters, setAvailableSemesters] = useState(
    DEFAULT_SEMESTER_OPTIONS
  );
  const [termsLoaded, setTermsLoaded] = useState(false);

  const [departmentInfo, setDepartmentInfo] = useState(null);
  const [certificates, setCertificates] = useState([]);
  const [eventOptions, setEventOptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [eventFilter, setEventFilter] = useState('all');
  const [deliveryFilter, setDeliveryFilter] = useState('ALL');
  const [pageSize, setPageSize] = useState(8);
  const [currentPage, setCurrentPage] = useState(1);

  const normalizedSchoolYear = useMemo(
    () => normalizeSchoolYear(schoolYear),
    [schoolYear]
  );

  const departmentName =
    departmentInfo?.department_name ||
    profile?.departments?.department_name ||
    'School of Information Technology';

  const handleSchoolYearFilterChange = useCallback((nextVal) => {
    userSelectedSYRef.current = true;
    setSchoolYear(normalizeSchoolYear(nextVal));
  }, []);

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    setSemester(sanitizeSemester(val));
  }, []);

  useEffect(() => {
    let active = true;

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId,
        });
        const termData = res?.data || res || {};
        const fromRows = Array.isArray(termData.academicYears)
          ? termData.academicYears.map((row) =>
              normalizeSchoolYear(row?.school_year)
            )
          : [];
        const years = Array.isArray(termData.schoolYears)
          ? termData.schoolYears.map(normalizeSchoolYear).filter(Boolean)
          : [];
        const validYears = Array.from(
          new Set([...fromRows, ...years].filter(Boolean))
        ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

        const sems = Array.isArray(termData.semesters)
          ? termData.semesters.map(sanitizeSemester).filter(Boolean)
          : [];
        const activeRow = Array.isArray(termData.academicYears)
          ? termData.academicYears.find((r) => Boolean(r?.is_active))
          : null;
        const activeFromApi = normalizeSchoolYear(
          termData.activeSchoolYear || activeRow?.school_year || ''
        );

        if (!active) return;
        setAvailableSchoolYears((prev) =>
          Array.from(
            new Set([...validYears, ...prev, ...readSharedSchoolYears()])
          ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        );
        if (sems.length > 0) {
          setAvailableSemesters(
            Array.from(new Set([...DEFAULT_SEMESTER_OPTIONS, ...sems]))
          );
        }

        if (!userSelectedSYRef.current) {
          const nextSY = normalizeSchoolYear(
            activeFromApi || validYears[0] || ''
          );
          if (nextSY) {
            setSchoolYear((prev) => prev || nextSY);
          }
        }

        if (!userSelectedSemRef.current) {
          const nextSem = sanitizeSemester(
            termData.activeSemester || activeRow?.active_semester || ''
          );
          if (nextSem) {
            setSemester((prev) => prev || nextSem);
          }
        }
      } catch {
        if (!active) return;
        setAvailableSchoolYears((prev) =>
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
  }, [departmentId]);

  const loadCertificates = useCallback(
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
        const data = await callProxy('getAdviserDepartmentCertificates', {
          department_id: departmentId,
          departmentId,
          school_year: normalizedSchoolYear || undefined,
          schoolYear: normalizedSchoolYear || undefined,
          semester: cleanSem || undefined,
        });

        const payload = data?.data ?? data ?? {};

        setDepartmentInfo(payload?.department || null);
        const nextCerts = Array.isArray(payload?.certificates)
          ? payload.certificates
          : [];
        setCertificates(nextCerts);
        setEventOptions(
          Array.isArray(payload?.eventOptions) ? payload.eventOptions : []
        );
        setLastUpdatedAt(new Date());

        if (
          Array.isArray(payload?.availableSemesters) &&
          payload.availableSemesters.length > 0
        ) {
          setAvailableSemesters((prev) =>
            Array.from(
              new Set(
                [
                  ...DEFAULT_SEMESTER_OPTIONS,
                  ...prev.filter((s) => !isSummerSemester(s)),
                  ...payload.availableSemesters.map(sanitizeSemester),
                ].filter(Boolean)
              )
            )
          );
        }
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Failed to load distributed certificates.'
        );
        setCertificates([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [departmentId, normalizedSchoolYear, semester]
  );

  useEffect(() => {
    if (!termsLoaded) return;
    loadCertificates(false);
  }, [termsLoaded, loadCertificates]);

  useEffect(() => {
    setEventFilter('all');
    setDeliveryFilter('ALL');
    setCurrentPage(1);
  }, [normalizedSchoolYear, semester]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, eventFilter, deliveryFilter, pageSize]);

  const combinedSchoolYearOptions = useMemo(() => {
    return Array.from(
      new Set([
        ...availableSchoolYears.map(normalizeSchoolYear).filter(Boolean),
        ...readSharedSchoolYears(),
      ])
    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [availableSchoolYears]);

  const semesterOptions = useMemo(() => {
    const base =
      availableSemesters.length > 0
        ? availableSemesters.filter((s) => !isSummerSemester(s))
        : DEFAULT_SEMESTER_OPTIONS;
    const cleanSem = sanitizeSemester(semester);
    return cleanSem && !base.includes(cleanSem) ? [cleanSem, ...base] : base;
  }, [availableSemesters, semester]);

  const termScopedCertificates = useMemo(() => {
    const targetSY = normalizedSchoolYear;
    const targetSem = sanitizeSemester(semester);
    return certificates.filter((cert) =>
      matchesCertificateTerm(cert, targetSY, targetSem)
    );
  }, [certificates, normalizedSchoolYear, semester]);

  const scopedEventOptions = useMemo(() => {
    const optionMap = new Map();
    termScopedCertificates.forEach((cert) => {
      if (cert.event_id && !optionMap.has(String(cert.event_id))) {
        optionMap.set(String(cert.event_id), {
          event_id: cert.event_id,
          title: cert.event_title || cert.event_id,
        });
      }
    });
    if (optionMap.size > 0) {
      return Array.from(optionMap.values());
    }
    return eventOptions;
  }, [termScopedCertificates, eventOptions]);

  const kpiStats = useMemo(() => {
    let sentCount = 0;
    let pendingOrFailedCount = 0;
    const distinctEvents = new Set();

    termScopedCertificates.forEach((cert) => {
      if (cert.event_id) distinctEvents.add(String(cert.event_id));
      const status = normalizeCertificateStatus(cert);
      if (status === 'Sent') {
        sentCount += 1;
      } else {
        pendingOrFailedCount += 1;
      }
    });

    return {
      issuedCount: termScopedCertificates.length,
      eventsCount: distinctEvents.size,
      sentCount,
      pendingOrFailedCount,
    };
  }, [termScopedCertificates]);

  const filteredCertificates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return termScopedCertificates.filter((cert) => {
      if (
        eventFilter !== 'all' &&
        String(cert.event_id) !== String(eventFilter)
      ) {
        return false;
      }
      if (deliveryFilter !== 'ALL') {
        const status = normalizeCertificateStatus(cert);
        if (deliveryFilter === 'SENT' && status !== 'Sent') return false;
        if (deliveryFilter === 'ATTENTION' && status === 'Sent') return false;
      }
      if (!q) return true;

      return (
        String(cert.certificate_code || '').toLowerCase().includes(q) ||
        String(cert.student_name || cert.issued_student_fullname || '')
          .toLowerCase()
          .includes(q) ||
        String(cert.dwcc_id_number || '').toLowerCase().includes(q) ||
        String(cert.event_title || '').toLowerCase().includes(q) ||
        String(cert.event_id || '').toLowerCase().includes(q)
      );
    });
  }, [termScopedCertificates, eventFilter, deliveryFilter, searchQuery]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredCertificates.length / pageSize)
  );
  const safePage = Math.min(currentPage, totalPages);

  const paginatedCertificates = useMemo(() => {
    const startIdx = (safePage - 1) * pageSize;
    return filteredCertificates.slice(startIdx, startIdx + pageSize);
  }, [filteredCertificates, safePage, pageSize]);

  const rangeStart =
    filteredCertificates.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const rangeEnd = Math.min(filteredCertificates.length, safePage * pageSize);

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

  const getDeliveryBadgeStyle = (status) => {
    if (status === 'Sent') {
      return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]';
    }
    if (status === 'Failed') {
      return 'bg-red-50 text-red-700 border border-red-200';
    }
    return 'bg-amber-50 text-amber-800 border border-amber-200';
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
                  <option value="">All School Years</option>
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
  );

  return (
    <SidebarLayout
      portalLabel="DEPARTMENT ADVISER"
      sectionLabel="WORKSPACE"
      navItems={ADVISER_NAV_ITEMS}
      headerTitle="Distributed Certificates"
      headerSubtitle="Certificate issuance log and email dispatch oversight"
      headerCenter={headerSelectors}
      footerTagline={`Department-scoped access · ${departmentName}`}
    >
      <div className="space-y-6">
        {/* INSTITUTIONAL BANNER HEADER (Aligned with AdminReports) */}
        <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE8E0] pb-4">
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                DIVINE WORD COLLEGE OF CALAPAN · {departmentName.toUpperCase()}
              </p>
              <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 mt-1">
                Distributed Certificates
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Look up issued student participation certificates and review email delivery status for{' '}
                <span className="font-semibold text-gray-900">
                  {activeTermLabel}
                </span>
                .
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => loadCertificates(true)}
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

              <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C5D9CE] bg-white text-xs font-semibold text-[#1D4B2C]">
                <Lock className="w-3.5 h-3.5" />
                <span>Read-only oversight</span>
              </span>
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
              {!loading && kpiStats.pendingOrFailedCount > 0 ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                  <AlertCircle className="w-3 h-3" />
                  {kpiStats.pendingOrFailedCount} awaiting dispatch
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]">
                  <CheckCircle2 className="w-3 h-3" />
                  All dispatches complete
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

        {/* 3-CARD KPI SUMMARY STRIP (Aligned with AdminReports) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Card 1: Certificates Issued */}
          <button
            type="button"
            onClick={() => setDeliveryFilter('ALL')}
            className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
              deliveryFilter === 'ALL'
                ? 'border-[#1D4B2C] bg-[#F7FAF8]'
                : 'border-gray-200/90 bg-white hover:border-[#1D4B2C]/50'
            }`}
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Certificates issued
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : kpiStats.issuedCount}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1">
                Across {kpiStats.eventsCount} department{' '}
                {kpiStats.eventsCount === 1 ? 'event' : 'events'}
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Award className="w-4 h-4" />
            </div>
          </button>

          {/* Card 2: Sent */}
          <button
            type="button"
            onClick={() =>
              setDeliveryFilter((prev) => (prev === 'SENT' ? 'ALL' : 'SENT'))
            }
            className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
              deliveryFilter === 'SENT'
                ? 'border-[#1D4B2C] bg-[#F7FAF8]'
                : 'border-gray-200/90 bg-white hover:border-[#1D4B2C]/50'
            }`}
          >
            <div>
              <p className="text-xs font-medium text-gray-500">Sent</p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : kpiStats.sentCount}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1">
                Dispatched to student email
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Send className="w-4 h-4" />
            </div>
          </button>

          {/* Card 3: Pending / Needs Attention */}
          <button
            type="button"
            onClick={() =>
              setDeliveryFilter((prev) =>
                prev === 'ATTENTION' ? 'ALL' : 'ATTENTION'
              )
            }
            className={`text-left rounded-2xl border p-5 shadow-2xs transition-colors flex items-start justify-between gap-3 cursor-pointer ${
              deliveryFilter === 'ATTENTION'
                ? 'border-amber-400 bg-amber-50/40'
                : 'border-gray-200/90 bg-white hover:border-amber-300'
            }`}
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Pending / Needs attention
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : kpiStats.pendingOrFailedCount}
              </p>
              <p className="text-[11px] text-amber-700 font-medium mt-1">
                Queued or failed dispatch records
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <AlertCircle className="w-4 h-4" />
            </div>
          </button>
        </div>

        {/* CERTIFICATES LOG TABLE CARD (Aligned with AdminReports) */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-gray-900">
                  Certificates Log
                </h2>
                {!loading && (
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums">
                    {filteredCertificates.length} records
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Issued certificates for {activeTermLabel} · Sorted newest first
              </p>
            </div>

            {(searchQuery ||
              eventFilter !== 'all' ||
              deliveryFilter !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setEventFilter('all');
                  setDeliveryFilter('ALL');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-gray-50 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] text-xs font-semibold text-gray-600 transition-colors self-start sm:self-auto shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Reset Filters</span>
              </button>
            )}
          </div>

          {/* Search Input + Event Filter Toolbar */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-7 relative">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="certSearchInput"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by student name, DWCC ID, or verification code..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C]"
              />
            </div>

            <div className="lg:col-span-5 relative">
              <select
                id="certEventFilter"
                value={eventFilter}
                onChange={(e) => setEventFilter(e.target.value)}
                className="w-full appearance-none rounded-xl border border-gray-200 bg-white pl-3.5 pr-24 py-2 text-xs text-gray-700 focus:outline-none focus:border-[#1D4B2C] cursor-pointer"
              >
                <option value="all">All Department Events</option>
                {scopedEventOptions.map((ev) => (
                  <option key={ev.event_id} value={String(ev.event_id)}>
                    {ev.title} ({ev.event_id})
                  </option>
                ))}
              </select>
              <span className="pointer-events-none absolute right-8 top-1/2 -translate-y-1/2 text-[11px] text-gray-400 tabular-nums">
                {scopedEventOptions.length}{' '}
                {scopedEventOptions.length === 1 ? 'event' : 'events'}
              </span>
              <ChevronDown className="pointer-events-none w-3.5 h-3.5 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
            </div>
          </div>

          {/* Certificates Table (Aligned with AdminReports) */}
          <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                  <th className="py-3.5 px-4">Verification Code</th>
                  <th className="py-3.5 px-3.5">Student Name &amp; DWCC ID</th>
                  <th className="py-3.5 px-3.5">Event Title</th>
                  <th className="py-3.5 px-3.5">Issue Date</th>
                  <th className="py-3.5 px-4 text-right">
                    Email Delivery Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-gray-400">
                      Loading distributed certificates...
                    </td>
                  </tr>
                ) : paginatedCertificates.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-gray-400">
                      No distributed certificates match your current filter for{' '}
                      {activeTermLabel}.
                    </td>
                  </tr>
                ) : (
                  paginatedCertificates.map((cert, idx) => {
                    const timeStr = formatIssueTime(cert.issued_at);
                    const deliveryStatus = normalizeCertificateStatus(cert);
                    const studentDisplayName =
                      cert.student_name ||
                      cert.issued_student_fullname ||
                      'DWCC Student';

                    return (
                      <tr
                        key={cert.certificate_id}
                        className={`transition-colors hover:bg-[#F2F7F4]/80 ${
                          idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                        }`}
                      >
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span className="inline-block rounded bg-[#E1EFE6]/70 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[#1D4B2C]">
                            {cert.certificate_code}
                          </span>
                        </td>

                        <td className="py-3.5 px-3.5">
                          <p className="font-bold text-gray-900">
                            {studentDisplayName}
                          </p>
                          <p className="text-[11px] font-mono text-gray-500 mt-0.5">
                            {cert.dwcc_id_number || '—'}
                          </p>
                        </td>

                        <td className="py-3.5 px-3.5">
                          <p className="font-semibold text-gray-900">
                            {cert.event_title}
                          </p>
                          <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                            {cert.event_id}
                          </p>
                        </td>

                        <td className="py-3.5 px-3.5 whitespace-nowrap tabular-nums">
                          <p className="font-semibold text-gray-900">
                            {formatIssueDate(cert.issued_at)}
                          </p>
                          {timeStr && (
                            <p className="text-[11px] text-gray-400 mt-0.5">
                              {timeStr}
                            </p>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold ${getDeliveryBadgeStyle(
                              deliveryStatus
                            )}`}
                          >
                            {deliveryStatus}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-gray-500">
            <div className="flex flex-wrap items-center gap-3 tabular-nums">
              <span>
                Showing{' '}
                <span className="font-semibold text-gray-800">
                  {rangeStart}–{rangeEnd}
                </span>{' '}
                of{' '}
                <span className="font-semibold text-gray-800">
                  {filteredCertificates.length}
                </span>{' '}
                certificates
              </span>

              <select
                aria-label="Rows per page"
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="rounded-xl border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-700 focus:outline-none focus:border-[#1D4B2C] cursor-pointer"
              >
                <option value={8}>8 per page</option>
                <option value={15}>15 per page</option>
                <option value={25}>25 per page</option>
              </select>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Previous</span>
              </button>

              {Array.from({ length: totalPages }, (_, idx) => idx + 1)
                .slice(
                  Math.max(0, safePage - 2),
                  Math.min(totalPages, safePage + 2)
                )
                .map((pageNum) => (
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
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Read-only Certificate Log Callout Strip */}
          <div className="px-4 py-3 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] flex items-center gap-2.5 text-xs text-[#1D4B2C]">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              <strong className="font-bold">Read-only certificate log:</strong>{' '}
              Certificate issuance and email delivery are managed by authorized
              department officers.
            </span>
          </div>
        </section>
      </div>
    </SidebarLayout>
  );
}