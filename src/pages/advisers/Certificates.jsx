import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Lock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  UserCheck,
  Calendar,
  ClipboardCheck,
  Award,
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
const DEFAULT_SEMESTER_OPTIONS = ['1st Semester', '2nd Semester', 'Summer'];

const normalizeSchoolYear = (sy) =>
  String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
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
  const explicit = String(
    cert?.semester ?? cert?.term ?? cert?.active_semester ?? ''
  ).trim();
  if (explicit) return explicit;

  const dateStr = cert?.issued_at || cert?.created_at || cert?.event_date || '';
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

function matchesCertificateTerm(cert, targetSY, targetSem) {
  if (!cert || typeof cert !== 'object') return true;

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

function formatIssueDate(ts) {
  if (!ts) return 'Date TBA';
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return String(ts);
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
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
  const [notifRefreshKey, setNotifRefreshKey] = useState(0);

  const [departmentInfo, setDepartmentInfo] = useState(null);
  const [certificates, setCertificates] = useState([]);
  const [eventOptions, setEventOptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [eventFilter, setEventFilter] = useState('all');
  const [pageSize, setPageSize] = useState(8);
  const [currentPage, setCurrentPage] = useState(1);

  const departmentName =
    departmentInfo?.department_name ||
    profile?.departments?.department_name ||
    'School of Information Technology';

  const handleSchoolYearChange = useCallback((val) => {
    userSelectedSYRef.current = true;
    setSchoolYear(normalizeSchoolYear(val));
  }, []);

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    setSemester(String(val || '').trim());
  }, []);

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

        if (!active) return;
        setAvailableSchoolYears((prev) =>
          Array.from(new Set([...years, ...prev, ...readSharedSchoolYears()])).sort(
            (a, b) => b.localeCompare(a, undefined, { numeric: true })
          )
        );
        if (sems.length > 0) {
          setAvailableSemesters(
            Array.from(new Set([...DEFAULT_SEMESTER_OPTIONS, ...sems]))
          );
        }

        if (!userSelectedSYRef.current) {
          const nextSY = normalizeSchoolYear(
            termData.activeSchoolYear || years[0] || ''
          );
          if (nextSY) {
            setSchoolYear((prev) => prev || nextSY);
          }
        }

        if (!userSelectedSemRef.current) {
          const nextSem = String(termData.activeSemester || '').trim();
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
    async ({ notifyOnRefresh = false } = {}) => {
      if (!departmentId) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setErrorMsg('');

      try {
        const data = await callProxy('getAdviserDepartmentCertificates', {
          department_id: departmentId,
          departmentId,
          school_year: schoolYear || undefined,
          schoolYear: schoolYear || undefined,
          semester: semester || undefined,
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

        if (notifyOnRefresh && profile?.user_id) {
          const syLabel = formatDisplaySchoolYear(schoolYear);
          const semLabel = semester || 'All Semesters';
          await dispatchNotification({
            userId: profile.user_id,
            title: 'Certificate Distribution Log Synced',
            messageBody: `Refreshed ${nextCerts.length} distributed certificate record(s) for ${syLabel} · ${semLabel}.`,
          });
        }

        if (
          Array.isArray(payload?.availableSchoolYears) &&
          payload.availableSchoolYears.length > 0
        ) {
          setAvailableSchoolYears((prev) =>
            Array.from(
              new Set([
                ...prev,
                ...payload.availableSchoolYears
                  .map(normalizeSchoolYear)
                  .filter(Boolean),
              ])
            ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
          );
        }

        if (
          Array.isArray(payload?.availableSemesters) &&
          payload.availableSemesters.length > 0
        ) {
          setAvailableSemesters((prev) =>
            Array.from(
              new Set([
                ...DEFAULT_SEMESTER_OPTIONS,
                ...prev,
                ...payload.availableSemesters
                  .map((s) => String(s || '').trim())
                  .filter(Boolean),
              ])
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
      }
    },
    [
      departmentId,
      schoolYear,
      semester,
      profile?.user_id,
      dispatchNotification,
    ]
  );

  useEffect(() => {
    if (!termsLoaded) return;
    loadCertificates();
  }, [termsLoaded, loadCertificates]);

  useEffect(() => {
    setEventFilter('all');
    setCurrentPage(1);
  }, [schoolYear, semester]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, eventFilter, pageSize]);

  const combinedSchoolYearOptions = useMemo(() => {
    const derivedFromCerts = certificates
      .map((cert) =>
        normalizeSchoolYear(
          cert.school_year ||
            cert.schoolYear ||
            getSchoolYearFromDate(
              cert.issued_at || cert.created_at || cert.event_date || ''
            )
        )
      )
      .filter(Boolean);
    return Array.from(
      new Set([
        ...availableSchoolYears.map(normalizeSchoolYear).filter(Boolean),
        ...derivedFromCerts,
        ...readSharedSchoolYears(),
      ])
    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [availableSchoolYears, certificates]);

  const semesterOptions = useMemo(() => {
    const base =
      availableSemesters.length > 0
        ? availableSemesters
        : DEFAULT_SEMESTER_OPTIONS;
    return semester && !base.includes(semester) ? [semester, ...base] : base;
  }, [availableSemesters, semester]);

  const termScopedCertificates = useMemo(() => {
    const targetSY = normalizeSchoolYear(schoolYear);
    const targetSem = String(semester || '').trim();
    return certificates.filter((cert) =>
      matchesCertificateTerm(cert, targetSY, targetSem)
    );
  }, [certificates, schoolYear, semester]);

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
    let delivered = 0;
    let sentToGmail = 0;
    const distinctEvents = new Set();

    termScopedCertificates.forEach((cert) => {
      if (cert.event_id) distinctEvents.add(String(cert.event_id));
      if (cert.delivery_status === 'Delivered') {
        delivered += 1;
      } else {
        sentToGmail += 1;
      }
    });

    return {
      issuedCount: termScopedCertificates.length,
      eventsCount: distinctEvents.size,
      deliveredCount: delivered,
      sentToGmailCount: sentToGmail,
    };
  }, [termScopedCertificates]);

  const filteredCertificates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return termScopedCertificates.filter((cert) => {
      if (eventFilter !== 'all' && String(cert.event_id) !== String(eventFilter)) {
        return false;
      }
      if (!q) return true;

      return (
        String(cert.certificate_code || '').toLowerCase().includes(q) ||
        String(cert.student_name || '').toLowerCase().includes(q) ||
        String(cert.dwcc_id_number || '').toLowerCase().includes(q) ||
        String(cert.event_title || '').toLowerCase().includes(q) ||
        String(cert.event_id || '').toLowerCase().includes(q)
      );
    });
  }, [termScopedCertificates, eventFilter, searchQuery]);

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

  const displaySY = formatDisplaySchoolYear(schoolYear);
  const displaySem = semester || 'All Semesters';

  const getDeliveryBadgeStyle = (status) => {
    if (status === 'Delivered') {
      return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]';
    }
    if (status === 'Failed') {
      return 'bg-red-50 text-red-700 border border-red-200/80';
    }
    return 'bg-[#F2F7F4] text-blue-700 border border-blue-200/70';
  };

  const headerSelectors = (
    <div className="flex items-center gap-4 lg:gap-5 flex-wrap">
      <div className="hidden sm:block">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          Assigned Department
        </p>
        <p className="text-xs font-bold text-gray-900 mt-1">{departmentName}</p>
      </div>

      <div className="hidden sm:block h-6 w-px bg-gray-200" />

      <div>
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          School Year
        </p>
        <select
          value={normalizeSchoolYear(schoolYear)}
          onChange={(e) => handleSchoolYearChange(e.target.value)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-1"
        >
          <option value="">All School Years</option>
          {combinedSchoolYearOptions.map((sy) => (
            <option key={sy} value={sy}>
              {formatDisplaySchoolYear(sy)}
            </option>
          ))}
        </select>
      </div>

      <div className="h-6 w-px bg-gray-200" />

      <div>
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          Semester
        </p>
        <select
          value={semester}
          onChange={(e) => handleSemesterChange(e.target.value)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-1"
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
  );

  return (
    <SidebarLayout
      key={notifRefreshKey}
      portalLabel="DEPARTMENT ADVISER"
      navItems={ADVISER_NAV_ITEMS}
      headerCenter={headerSelectors}
      footerTagline={`Department-scoped access · ${departmentName}`}
    >
      <div className="space-y-6">
        {/* TOP PAGE HEADER + SCHOOL YEAR PILL */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
              Distributed Certificates
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Look up issued certificates and review their email delivery status.
            </p>
          </div>

          <div className="inline-flex items-center px-3.5 py-1.5 rounded-full border border-gray-200 bg-white text-xs font-semibold text-gray-700 shadow-2xs shrink-0">
            {schoolYear ? `School year ${displaySY}` : displaySY}
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        {/* 3 SUMMARY KPI CARDS */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs">
            <p className="text-xs font-medium text-gray-500">
              Certificates issued
            </p>
            <p className="text-2xl font-bold text-gray-900 mt-2">
              {loading ? '—' : kpiStats.issuedCount}
            </p>
            <p className="text-[11px] text-gray-400 mt-1.5">
              Across {kpiStats.eventsCount} department{' '}
              {kpiStats.eventsCount === 1 ? 'event' : 'events'} · {displaySY} ·{' '}
              {displaySem}
            </p>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs">
            <p className="text-xs font-medium text-gray-500">Delivered</p>
            <p className="text-2xl font-bold text-[#1D4B2C] mt-2">
              {loading ? '—' : kpiStats.deliveredCount}
            </p>
            <p className="text-[11px] text-gray-400 mt-1.5">
              Email delivery confirmed
            </p>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs">
            <p className="text-xs font-medium text-gray-500">Sent to Gmail</p>
            <p className="text-2xl font-bold text-gray-900 mt-2">
              {loading ? '—' : kpiStats.sentToGmailCount}
            </p>
            <p className="text-[11px] text-gray-400 mt-1.5">
              Awaiting delivery confirmation
            </p>
          </div>
        </div>

        {/* CERTIFICATES LOG CARD */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
          {/* Card Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Certificates log
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Issued certificates for {displaySY} · {displaySem} · Newest first
              </p>
            </div>
            <p className="text-xs font-medium text-gray-400">
              {loading
                ? 'Loading...'
                : `${filteredCertificates.length} issued records`}
            </p>
          </div>

          {/* Search Input + Event Filter */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
            <div className="lg:col-span-8 space-y-1.5">
              <label
                htmlFor="certSearchInput"
                className="block text-xs font-medium text-gray-500"
              >
                Search issued certificates
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="certSearchInput"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by Student Name, DWCC ID, or Verification Code"
                  className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C]"
                />
              </div>
            </div>

            <div className="lg:col-span-4 space-y-1.5">
              <label
                htmlFor="certEventFilter"
                className="block text-xs font-medium text-gray-500"
              >
                Event filter
              </label>
              <div className="relative">
                <select
                  id="certEventFilter"
                  value={eventFilter}
                  onChange={(e) => setEventFilter(e.target.value)}
                  className="w-full appearance-none rounded-xl border border-gray-200 bg-white pl-3.5 pr-24 py-2.5 text-xs font-semibold text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                >
                  <option value="all">All events</option>
                  {scopedEventOptions.map((ev) => (
                    <option key={ev.event_id} value={String(ev.event_id)}>
                      {ev.title} ({ev.event_id})
                    </option>
                  ))}
                </select>
                <span className="pointer-events-none absolute right-9 top-1/2 -translate-y-1/2 text-[11px] text-gray-400">
                  {scopedEventOptions.length}{' '}
                  {scopedEventOptions.length === 1 ? 'event' : 'events'}
                </span>
                <ChevronDown className="pointer-events-none w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
              </div>
            </div>
          </div>

          {/* Certificates Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-y border-gray-100">
                  <th className="py-3 px-4">VERIFICATION CODE</th>
                  <th className="py-3 px-3">STUDENT NAME & DWCC ID</th>
                  <th className="py-3 px-3">EVENT TITLE</th>
                  <th className="py-3 px-3">ISSUE DATE</th>
                  <th className="py-3 px-4 text-right">EMAIL DELIVERY STATUS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan="5" className="py-10 text-center text-gray-400">
                      Loading distributed certificates...
                    </td>
                  </tr>
                ) : paginatedCertificates.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="py-10 text-center text-gray-400">
                      No distributed certificates match your current filter for{' '}
                      {displaySY} · {displaySem}.
                    </td>
                  </tr>
                ) : (
                  paginatedCertificates.map((cert) => {
                    const timeStr = formatIssueTime(cert.issued_at);

                    return (
                      <tr
                        key={cert.certificate_id}
                        className="hover:bg-[#F7FAF8] transition-colors"
                      >
                        <td className="py-4 px-4 whitespace-nowrap">
                          <span className="inline-block rounded-md bg-gray-100 px-2.5 py-1 font-mono text-[11px] font-medium text-gray-600">
                            {cert.certificate_code}
                          </span>
                        </td>

                        <td className="py-4 px-3">
                          <p className="font-bold text-gray-900">
                            {cert.student_name}
                          </p>
                          <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                            {cert.dwcc_id_number}
                          </p>
                        </td>

                        <td className="py-4 px-3">
                          <p className="font-semibold text-gray-900">
                            {cert.event_title}
                          </p>
                          <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                            {cert.event_id}
                          </p>
                        </td>

                        <td className="py-4 px-3 whitespace-nowrap">
                          <p className="font-semibold text-gray-900">
                            {formatIssueDate(cert.issued_at)}
                          </p>
                          {timeStr && (
                            <p className="text-[11px] text-gray-400 mt-0.5">
                              {timeStr}
                            </p>
                          )}
                        </td>

                        <td className="py-4 px-4 text-right whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-semibold ${getDeliveryBadgeStyle(
                              cert.delivery_status
                            )}`}
                          >
                            {cert.delivery_status}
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
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-gray-100 text-xs text-gray-500">
            <p>
              Showing {rangeStart}–{rangeEnd} of {filteredCertificates.length}{' '}
              certificates
            </p>

            <div className="flex items-center gap-2">
              <select
                aria-label="Rows per page"
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 focus:outline-none focus:border-[#1D4B2C]"
              >
                <option value={8}>8 per page</option>
                <option value={15}>15 per page</option>
                <option value={25}>25 per page</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-45 disabled:pointer-events-none"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Previous</span>
              </button>

              {Array.from({ length: totalPages }, (_, idx) => idx + 1).map(
                (pageNum) => (
                  <button
                    key={pageNum}
                    type="button"
                    onClick={() => setCurrentPage(pageNum)}
                    className={`w-8 h-8 rounded-lg text-xs font-bold transition-colors ${
                      pageNum === safePage
                        ? 'bg-[#1D4B2C] text-white'
                        : 'border border-gray-200 bg-white text-gray-700 hover:bg-[#F2F7F4]'
                    }`}
                  >
                    {pageNum}
                  </button>
                )
              )}

              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() =>
                  setCurrentPage((p) => Math.min(totalPages, p + 1))
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-45 disabled:pointer-events-none"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* READ-ONLY CERTIFICATE LOG BANNER */}
        <div className="rounded-xl border border-[#DCE8E0] bg-[#F2F7F4] px-4 py-3 flex items-center gap-2.5 text-xs text-[#1D4B2C]">
          <Lock className="w-4 h-4 shrink-0" />
          <span className="font-semibold">Read-only certificate log</span>
          <span className="text-[#365B43]">
            Certificate issuance and email delivery are managed by authorized officers.
          </span>
        </div>
      </div>
    </SidebarLayout>
  );
}