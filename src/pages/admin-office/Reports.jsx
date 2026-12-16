import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  RefreshCw,
  Search,
  RotateCcw,
  FileText,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { callProxy } from '../../lib/backendProxy';
import SidebarLayout from '../../shared/SidebarLayout';
import { exportSystemReportPdf } from '../../utils/ExportReportsPdf';
import { exportSystemReportCsv } from '../../utils/ExportReportsCsv';
import { ADMIN_NAV_ITEMS } from './Overview';

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester'];
const ONLINE_VENUE_ID = 4;

const REPORT_TABS = [
  {
    id: 'events',
    label: 'Events & Facility Bookings',
    title: 'Department Events & Active Facility Bookings Register',
    description:
      'Monitors submitted events and latest active facility bookings across all departments, separated into atomic columns for modality, audience scope, required year level, venue, schedule, clearance status, and event status.',
  },
  {
    id: 'venues',
    label: 'Venue Utilization Summary',
    title: 'Campus Venue Utilization & Booking Summary',
    description:
      'Tracks operating hours, max capacity, active booking counts, total booked hours, reschedules, and departments served per campus venue.',
  },
  {
    id: 'reschedules',
    label: 'Reschedule & Change Log',
    title: 'Facility Reschedule & Schedule Modification Log',
    description:
      'Audits post-submission date, time, or venue modifications across departments, separating prior superseded slots from revised slots and officer reasons.',
  },
];

function isSummerSemester(sem = '') {
  return String(sem || '').trim().toLowerCase().includes('summer');
}

function sanitizeSemester(sem = '') {
  const clean = String(sem || '').trim();
  if (!clean || isSummerSemester(clean)) return '';
  return clean;
}

function normalizeSchoolYear(sy = '') {
  return String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();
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

function pickLastAcademicYearTerm(rawList = [], fallbackYears = []) {
  if (Array.isArray(rawList) && rawList.length > 0) {
    const objectRows = rawList.filter((row) => row && typeof row === 'object');
    if (objectRows.length > 0) {
      const hasNumericIds = objectRows.some(
        (row) => getNumericAcademicYearId(row) !== -Infinity
      );
      const highestRow = hasNumericIds
        ? objectRows.reduce((best, current) =>
            getNumericAcademicYearId(current) >= getNumericAcademicYearId(best)
              ? current
              : best
          )
        : objectRows[objectRows.length - 1];

      return {
        schoolYear: normalizeSchoolYear(
          highestRow?.school_year || highestRow?.schoolYear || ''
        ),
        semester: sanitizeSemester(
          highestRow?.active_semester || highestRow?.semester || ''
        ),
      };
    }

    const lastString = rawList[rawList.length - 1];
    if (typeof lastString === 'string') {
      return {
        schoolYear: normalizeSchoolYear(lastString),
        semester: '',
      };
    }
  }

  if (Array.isArray(fallbackYears) && fallbackYears.length > 0) {
    return {
      schoolYear: normalizeSchoolYear(fallbackYears[fallbackYears.length - 1]),
      semester: '',
    };
  }

  return { schoolYear: '', semester: '' };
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
  const explicit = sanitizeSemester(rowSem);
  if (explicit) return explicit;
  if (!dateStr) return '';
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const month = match
    ? Number(match[2])
    : (() => {
        const dt = new Date(dateStr);
        return Number.isNaN(dt.getTime()) ? 0 : dt.getMonth() + 1;
      })();

  if (month >= 8 && month <= 12) return '1st Semester';
  if (month >= 1 && month <= 7) return '2nd Semester';
  return '';
}

function computeDurationHours(startTime, endTime) {
  if (!startTime || !endTime) return 0;
  const [sh, sm] = String(startTime).split(':').map(Number);
  const [eh, em] = String(endTime).split(':').map(Number);
  if ([sh, sm, eh, em].some(Number.isNaN)) return 0;
  const diffMins = eh * 60 + em - (sh * 60 + sm);
  return diffMins > 0 ? Math.round((diffMins / 60) * 10) / 10 : 0;
}

function formatTimeShort(timeStr, fallback = '—') {
  if (!timeStr) return fallback;
  return String(timeStr).slice(0, 5);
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

function formatDateDisplay(dateStr, fallback = 'TBA') {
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

function formatRequiredYearLevel(ev) {
  const raw = ev?.required_year_level;
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return 'All Year Levels';
  }
  if (Array.isArray(raw)) {
    const clean = raw
      .map((y) => {
        const s = String(y).trim();
        return /^[1-6]$/.test(s) ? `Year ${s}` : s;
      })
      .filter(Boolean);
    return clean.length > 0 ? clean.join(', ') : 'All Year Levels';
  }
  const str = String(raw).trim();
  if (/^[1-6]$/.test(str)) {
    return `Year ${str}`;
  }
  return str;
}

function getEventLatestClearance(ev) {
  const clearances = Array.isArray(ev?.facility_clearances)
    ? ev.facility_clearances
    : ev?.facility_clearances
      ? [ev.facility_clearances]
      : [];

  if (clearances.length === 0) return null;

  const sorted = [...clearances].sort((a, b) => {
    const ta = new Date(a?.created_at || 0).getTime();
    const tb = new Date(b?.created_at || 0).getTime();
    if (!Number.isNaN(tb - ta) && tb !== ta) return tb - ta;
    return Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0);
  });

  return (
    sorted.find(
      (c) =>
        String(c?.clearance_status || '').trim().toLowerCase() !== 'superseded'
    ) || sorted[0]
  );
}

function getStatusBadgeClass(status = '') {
  const s = String(status || '').trim().toLowerCase();
  if (
    [
      'approved',
      'published',
      'completed',
      'active',
      'no approval required',
    ].includes(s)
  ) {
    return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]';
  }
  if (['rejected', 'cancelled'].includes(s)) {
    return 'bg-red-50 text-red-700 border border-red-200';
  }
  return 'bg-amber-50 text-amber-800 border border-amber-200';
}

function escapeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadCsvFile(filename, headers, rows) {
  const csvLines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([`\uFEFF${csvLines.join('\n')}`], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function AdminReports() {
  const { profile, profileError } = useAuth();
  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);

  const [schoolYear, setSchoolYear] = useState(() =>
    normalizeSchoolYear(localStorage.getItem(SHARED_ACTIVE_SY_KEY) || '')
  );
  const [semester, setSemester] = useState('');
  const [schoolYearOptions, setSchoolYearOptions] = useState(() =>
    readSharedSchoolYears()
  );
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);

  const [activeTab, setActiveTab] = useState('events');
  const [selectedDeptId, setSelectedDeptId] = useState('all');
  const [selectedVenueId, setSelectedVenueId] = useState('all');
  const [eventStatusFilter, setEventStatusFilter] = useState('all');
  const [venueStateFilter, setVenueStateFilter] = useState('all');
  const [rescheduleStatusFilter, setRescheduleStatusFilter] = useState('all');
  const [clearanceStatusFilter, setClearanceStatusFilter] = useState('all');
  const [modalityFilter, setModalityFilter] = useState('all');
  const [scopeFilter, setScopeFilter] = useState('all');
  const [yearLevelFilter, setYearLevelFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [generatedAt] = useState(() =>
    new Date().toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  );

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [rawData, setRawData] = useState({
    events: [],
    clearances: [],
    reschedules: [],
    venues: [],
    departments: [],
  });

  useEffect(() => {
    let active = true;

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId: profile?.department_id ?? 0,
          includeAllAcademicYears: true,
        });
        const termData = res?.data || res || {};

        const rawAyList = Array.isArray(termData.academicYears)
          ? termData.academicYears
          : [];

        const yearsFromRows =
          rawAyList.length > 0
            ? rawAyList
                .map((row) =>
                  typeof row === 'string'
                    ? row
                    : row?.school_year || row?.schoolYear
                )
                .filter(Boolean)
            : Array.isArray(termData.schoolYears)
              ? termData.schoolYears.filter(Boolean)
              : [];

        const years = Array.from(new Set(yearsFromRows.map(normalizeSchoolYear)));

        const sems = Array.isArray(termData.semesters)
          ? termData.semesters.map(sanitizeSemester).filter(Boolean)
          : [];

        const lastTerm = pickLastAcademicYearTerm(rawAyList, years);

        if (!active) return;

        setSchoolYearOptions((prev) =>
          Array.from(new Set([...years, ...prev, ...readSharedSchoolYears()]))
        );
        setSemesterOptions(
          Array.from(new Set([...DEFAULT_SEMESTERS, ...sems]))
        );

        if (!userSelectedSYRef.current && lastTerm.schoolYear) {
          setSchoolYear(lastTerm.schoolYear);
        }

        if (!userSelectedSemRef.current) {
          setSemester(lastTerm.semester || sems[sems.length - 1] || '');
        }
      } catch {
        if (!active) return;
        const fallbackYears = readSharedSchoolYears();
        setSchoolYearOptions(fallbackYears);
        if (!userSelectedSYRef.current && fallbackYears.length > 0) {
          setSchoolYear(
            normalizeSchoolYear(fallbackYears[fallbackYears.length - 1])
          );
        }
      }
    }

    loadAcademicTerms();
    return () => {
      active = false;
    };
  }, [profile?.department_id]);

  const fetchReports = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const cleanSY = normalizeSchoolYear(schoolYear);
      const cleanSem =
        semester && semester !== 'all' ? sanitizeSemester(semester) : '';

      const res = await callProxy('getAdminReportsData', {
        department_id:
          selectedDeptId !== 'all' ? Number(selectedDeptId) : undefined,
        school_year: cleanSY || undefined,
        semester: cleanSem || undefined,
      });

      const data = res?.data ?? res ?? {};
      const rawAyRows = Array.isArray(data?.academicYears)
        ? data.academicYears
        : [];

      if (rawAyRows.length > 0) {
        const ayFromRows = rawAyRows
          .map((row) =>
            typeof row === 'string' ? row : row?.school_year || row?.schoolYear
          )
          .filter(Boolean)
          .map(normalizeSchoolYear);

        if (ayFromRows.length > 0) {
          setSchoolYearOptions((prev) =>
            Array.from(new Set([...ayFromRows, ...prev]))
          );
        }

        const lastTerm = pickLastAcademicYearTerm(rawAyRows, ayFromRows);
        if (!userSelectedSYRef.current && lastTerm.schoolYear) {
          setSchoolYear(lastTerm.schoolYear);
        }
        if (!userSelectedSemRef.current && lastTerm.semester) {
          setSemester(lastTerm.semester);
        }
      }

      setRawData({
        events: Array.isArray(data?.events) ? data.events : [],
        clearances: Array.isArray(data?.clearances) ? data.clearances : [],
        reschedules: Array.isArray(data?.reschedules) ? data.reschedules : [],
        venues: Array.isArray(data?.venues) ? data.venues : [],
        departments: Array.isArray(data?.departments) ? data.departments : [],
      });
    } catch (err) {
      setLoadError(err?.message || 'Failed to load Admin Office report data.');
    } finally {
      setLoading(false);
    }
  }, [selectedDeptId, schoolYear, semester]);

  useEffect(() => {
    if (!profile && profileError) {
      setLoading(false);
      return;
    }
    fetchReports();
  }, [fetchReports, profile, profileError]);

  const combinedSchoolYearOptions = useMemo(() => {
    const fromEvents = rawData.events
      .map((ev) => {
        const latestFc = getEventLatestClearance(ev);
        const anchorDate =
          latestFc?.event_date || ev.proposed_event_date || ev.created_at;
        return normalizeSchoolYear(
          ev.school_year || getSchoolYearFromDate(anchorDate)
        );
      })
      .filter(Boolean);

    return Array.from(
      new Set([...schoolYearOptions, ...fromEvents, ...readSharedSchoolYears()])
    );
  }, [schoolYearOptions, rawData.events]);

  const matchesTerm = useCallback(
    (rowSY, rowSem, fallbackDate = '') => {
      const targetSY = normalizeSchoolYear(schoolYear);
      const targetSem =
        semester && semester !== 'all'
          ? sanitizeSemester(semester).toLowerCase()
          : '';

      const resolvedSY =
        normalizeSchoolYear(rowSY) || getSchoolYearFromDate(fallbackDate);
      const resolvedSem = resolveSemesterFromRecord(rowSem, fallbackDate);

      if (targetSY && resolvedSY && resolvedSY !== targetSY) return false;
      if (targetSem && resolvedSem && resolvedSem.toLowerCase() !== targetSem) {
        return false;
      }
      return true;
    },
    [schoolYear, semester]
  );

  const matchesDepartment = useCallback(
    (deptId) => {
      if (selectedDeptId === 'all') return true;
      return String(deptId || '') === String(selectedDeptId);
    },
    [selectedDeptId]
  );

  const venueMapById = useMemo(() => {
    const map = new Map();
    rawData.venues.forEach((v) => {
      if (v?.venue_id != null) {
        map.set(Number(v.venue_id), v);
      }
    });
    return map;
  }, [rawData.venues]);

  const scopedEvents = useMemo(() => {
    return rawData.events
      .filter((ev) => {
        if (!matchesDepartment(ev.organizing_department_id)) return false;
        const latestFc = getEventLatestClearance(ev);
        const anchorDate =
          latestFc?.event_date || ev.proposed_event_date || ev.created_at || '';
        return matchesTerm(ev.school_year, ev.semester, anchorDate);
      })
      .map((ev) => {
        const latestFc = getEventLatestClearance(ev);
        const rawVenueObj = Array.isArray(latestFc?.venues)
          ? latestFc.venues[0]
          : latestFc?.venues;
        const rawVenueId = latestFc?.venue_id ?? rawVenueObj?.venue_id ?? null;
        const venueRecord =
          rawVenueId != null ? venueMapById.get(Number(rawVenueId)) : null;
        const deptObj = Array.isArray(ev.departments)
          ? ev.departments[0]
          : ev.departments;

        const venueName =
          venueRecord?.venue_name ||
          rawVenueObj?.venue_name ||
          (rawVenueId != null ? `Venue #${rawVenueId}` : '—');

        const rawModality = String(ev.modality || '').trim();
        const isOnline =
          Number(rawVenueId) === ONLINE_VENUE_ID ||
          rawModality.toLowerCase().includes('online') ||
          venueName.trim().toLowerCase().includes('online');
        const modality = isOnline ? 'Online' : rawModality || 'Campus Facility';

        const resolvedClearanceStatus = latestFc
          ? latestFc.clearance_status || 'Pending'
          : isOnline
            ? 'No Approval Required'
            : 'Pending';

        return {
          ...ev,
          departmentId: Number(
            ev.organizing_department_id ?? deptObj?.department_id ?? 0
          ),
          departmentName: deptObj?.department_name || 'Unassigned Department',
          departmentCode: deptObj?.department_code || 'DWCC',
          modality,
          isOnline,
          audienceScope: ev.audience_scope || 'Department-Only',
          requiredYearLevel: formatRequiredYearLevel(ev),
          eventStatus: ev.event_status || 'Unpublished',
          venueId: rawVenueId,
          venueName,
          eventDate: latestFc?.event_date || ev.proposed_event_date || null,
          startTime: latestFc?.start_time || null,
          endTime: latestFc?.end_time || null,
          clearanceStatus: resolvedClearanceStatus,
        };
      });
  }, [rawData.events, venueMapById, matchesDepartment, matchesTerm]);

  const scopedClearances = useMemo(() => {
    return rawData.clearances.filter((fc) => {
      const evObj = Array.isArray(fc.events) ? fc.events[0] : fc.events;
      if (!matchesDepartment(evObj?.organizing_department_id)) return false;
      return matchesTerm(evObj?.school_year, evObj?.semester, fc.event_date);
    });
  }, [rawData.clearances, matchesDepartment, matchesTerm]);

  const navItemsWithCounts = useMemo(() => {
    const pendingEventsCount = scopedEvents.filter(
      (ev) => ev.eventStatus === 'Unpublished'
    ).length;

    const pendingFacilitiesCount = scopedClearances.filter(
      (fc) => fc.clearance_status === 'Pending'
    ).length;

    return ADMIN_NAV_ITEMS.map((item) => {
      if (item.to === '/admin-office/events') {
        return { ...item, badge: pendingEventsCount || null };
      }
      if (item.to === '/admin-office/facilities') {
        return { ...item, badge: pendingFacilitiesCount || null };
      }
      return item;
    });
  }, [scopedEvents, scopedClearances]);

  const yearLevelOptions = useMemo(() => {
    const set = new Set([
      'All Year Levels',
      'Year 1',
      'Year 2',
      'Year 3',
      'Year 4',
    ]);
    scopedEvents.forEach((ev) => {
      if (ev.requiredYearLevel) set.add(ev.requiredYearLevel);
    });
    return Array.from(set);
  }, [scopedEvents]);

  const eventReportRows = useMemo(() => {
    return scopedEvents
      .filter((ev) => {
        if (
          eventStatusFilter !== 'all' &&
          ev.eventStatus !== eventStatusFilter
        ) {
          return false;
        }
        if (
          clearanceStatusFilter !== 'all' &&
          ev.clearanceStatus !== clearanceStatusFilter
        ) {
          return false;
        }
        if (modalityFilter !== 'all' && ev.modality !== modalityFilter) {
          return false;
        }
        if (
          selectedVenueId !== 'all' &&
          String(ev.venueId ?? '') !== String(selectedVenueId)
        ) {
          return false;
        }
        if (
          scopeFilter !== 'all' &&
          ev.audienceScope.toLowerCase() !== scopeFilter.toLowerCase()
        ) {
          return false;
        }
        if (
          yearLevelFilter !== 'all' &&
          ev.requiredYearLevel.toLowerCase() !== yearLevelFilter.toLowerCase()
        ) {
          return false;
        }
        if (!matchesDateRange(ev.eventDate, startDate, endDate)) {
          return false;
        }

        const q = searchQuery.trim().toLowerCase();
        if (!q) return true;

        return (
          String(ev.event_id || '').toLowerCase().includes(q) ||
          String(ev.title || '').toLowerCase().includes(q) ||
          String(ev.departmentName || '').toLowerCase().includes(q) ||
          String(ev.departmentCode || '').toLowerCase().includes(q) ||
          String(ev.venueName || '').toLowerCase().includes(q) ||
          String(ev.modality || '').toLowerCase().includes(q) ||
          String(ev.audienceScope || '').toLowerCase().includes(q) ||
          String(ev.requiredYearLevel || '').toLowerCase().includes(q) ||
          String(ev.clearanceStatus || '').toLowerCase().includes(q) ||
          String(ev.eventStatus || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const da = new Date(a.eventDate || a.created_at || 0).getTime();
        const db = new Date(b.eventDate || b.created_at || 0).getTime();
        return (Number.isNaN(db) ? 0 : db) - (Number.isNaN(da) ? 0 : da);
      });
  }, [
    scopedEvents,
    eventStatusFilter,
    clearanceStatusFilter,
    modalityFilter,
    selectedVenueId,
    scopeFilter,
    yearLevelFilter,
    startDate,
    endDate,
    searchQuery,
  ]);

  const venueUtilizationRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return rawData.venues
      .filter((v) => {
        if (
          selectedVenueId !== 'all' &&
          String(v.venue_id) !== String(selectedVenueId)
        ) {
          return false;
        }
        if (venueStateFilter === 'active' && !v.is_active) return false;
        if (venueStateFilter === 'inactive' && v.is_active) return false;
        if (!q) return true;
        return String(v.venue_name || '').toLowerCase().includes(q);
      })
      .map((venue) => {
        const activeVenueClearances = scopedClearances.filter(
          (fc) =>
            Number(fc.venue_id) === Number(venue.venue_id) &&
            fc.clearance_status !== 'Superseded'
        );

        const approvedReqs = activeVenueClearances.filter(
          (fc) => fc.clearance_status === 'Approved'
        );
        const pendingReqs = activeVenueClearances.filter(
          (fc) => fc.clearance_status === 'Pending'
        );
        const rejectedReqs = activeVenueClearances.filter(
          (fc) => fc.clearance_status === 'Rejected'
        );

        const totalBookedHours = approvedReqs.reduce(
          (sum, fc) => sum + computeDurationHours(fc.start_time, fc.end_time),
          0
        );

        const venueRescheduleCount = rawData.reschedules.filter((r) => {
          const prevFc = Array.isArray(r.previous_clearance)
            ? r.previous_clearance[0]
            : r.previous_clearance;
          const nextFc = Array.isArray(r.new_clearance)
            ? r.new_clearance[0]
            : r.new_clearance;
          const evObj = Array.isArray(prevFc?.events)
            ? prevFc.events[0]
            : prevFc?.events ||
              (Array.isArray(nextFc?.events)
                ? nextFc.events[0]
                : nextFc?.events);

          if (!matchesDepartment(evObj?.organizing_department_id)) return false;
          if (
            !matchesTerm(
              evObj?.school_year,
              evObj?.semester,
              prevFc?.event_date || nextFc?.event_date || r.created_at
            )
          ) {
            return false;
          }
          return (
            Number(prevFc?.venue_id) === Number(venue.venue_id) ||
            Number(nextFc?.venue_id) === Number(venue.venue_id)
          );
        }).length;

        const deptCodes = Array.from(
          new Set(
            [...approvedReqs, ...pendingReqs]
              .map((fc) => {
                const evObj = Array.isArray(fc.events)
                  ? fc.events[0]
                  : fc.events;
                const deptObj = Array.isArray(evObj?.departments)
                  ? evObj.departments[0]
                  : evObj?.departments;
                return deptObj?.department_code || deptObj?.department_name;
              })
              .filter(Boolean)
          )
        );

        return {
          ...venue,
          statusLabel: venue.is_active ? 'Active' : 'Inactive',
          openingTime: formatTimeShort(venue.operating_hours_start),
          closingTime: formatTimeShort(venue.operating_hours_end),
          approvedCount: approvedReqs.length,
          pendingCount: pendingReqs.length,
          rejectedCount: rejectedReqs.length,
          totalBookedHours: Math.round(totalBookedHours * 10) / 10,
          rescheduleCount: venueRescheduleCount,
          departmentsServed:
            deptCodes.length > 0 ? deptCodes.join(', ') : 'None',
        };
      });
  }, [
    rawData.venues,
    rawData.reschedules,
    scopedClearances,
    selectedVenueId,
    venueStateFilter,
    searchQuery,
    matchesDepartment,
    matchesTerm,
  ]);

  const rescheduleRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return rawData.reschedules
      .filter((r) => {
        const prevFc = Array.isArray(r.previous_clearance)
          ? r.previous_clearance[0]
          : r.previous_clearance;
        const nextFc = Array.isArray(r.new_clearance)
          ? r.new_clearance[0]
          : r.new_clearance;
        const evObj = Array.isArray(prevFc?.events)
          ? prevFc.events[0]
          : prevFc?.events ||
            (Array.isArray(nextFc?.events) ? nextFc.events[0] : nextFc?.events);

        if (!matchesDepartment(evObj?.organizing_department_id)) return false;
        if (
          !matchesTerm(
            evObj?.school_year,
            evObj?.semester,
            prevFc?.event_date || nextFc?.event_date || r.created_at
          )
        ) {
          return false;
        }
        if (
          selectedVenueId !== 'all' &&
          String(prevFc?.venue_id || '') !== String(selectedVenueId) &&
          String(nextFc?.venue_id || '') !== String(selectedVenueId)
        ) {
          return false;
        }
        if (
          rescheduleStatusFilter !== 'all' &&
          r.reschedule_status !== rescheduleStatusFilter
        ) {
          return false;
        }
        const effectiveRescheduleDate =
          nextFc?.event_date || prevFc?.event_date || r.created_at || '';
        if (!matchesDateRange(effectiveRescheduleDate, startDate, endDate)) {
          return false;
        }
        if (!q) return true;

        const prevVenueObj = Array.isArray(prevFc?.venues)
          ? prevFc.venues[0]
          : prevFc?.venues;
        const nextVenueObj = Array.isArray(nextFc?.venues)
          ? nextFc.venues[0]
          : nextFc?.venues;
        const deptObj = Array.isArray(evObj?.departments)
          ? evObj.departments[0]
          : evObj?.departments;

        const hay = `${evObj?.event_id || ''} ${evObj?.title || ''} ${
          deptObj?.department_name || ''
        } ${deptObj?.department_code || ''} ${
          prevVenueObj?.venue_name || ''
        } ${nextVenueObj?.venue_name || ''} ${r.reason || ''} ${
          r.reschedule_status || ''
        }`.toLowerCase();
        return hay.includes(q);
      })
      .map((r) => {
        const prevFc = Array.isArray(r.previous_clearance)
          ? r.previous_clearance[0]
          : r.previous_clearance;
        const nextFc = Array.isArray(r.new_clearance)
          ? r.new_clearance[0]
          : r.new_clearance;
        const evObj = Array.isArray(prevFc?.events)
          ? prevFc.events[0]
          : prevFc?.events ||
            (Array.isArray(nextFc?.events) ? nextFc.events[0] : nextFc?.events);
        const prevVenueObj = Array.isArray(prevFc?.venues)
          ? prevFc.venues[0]
          : prevFc?.venues;
        const nextVenueObj = Array.isArray(nextFc?.venues)
          ? nextFc.venues[0]
          : nextFc?.venues;
        const deptObj = Array.isArray(evObj?.departments)
          ? evObj.departments[0]
          : evObj?.departments;

        return {
          rescheduleId: r.reschedule_id,
          eventId: evObj?.event_id || prevFc?.event_id || nextFc?.event_id || '—',
          eventTitle: evObj?.title || 'Untitled Event',
          departmentName:
            deptObj?.department_code ||
            deptObj?.department_name ||
            'Unassigned',
          priorVenue: prevVenueObj?.venue_name || '—',
          priorDate: formatDateDisplay(prevFc?.event_date, '—'),
          priorStartTime: formatTimeShort(prevFc?.start_time),
          priorEndTime: formatTimeShort(prevFc?.end_time),
          revisedVenue: nextVenueObj?.venue_name || '—',
          revisedDate: formatDateDisplay(nextFc?.event_date, '—'),
          revisedStartTime: formatTimeShort(nextFc?.start_time),
          revisedEndTime: formatTimeShort(nextFc?.end_time),
          status: r.reschedule_status || 'Pending',
          reason: r.reason || 'No justification provided',
        };
      });
  }, [
    rawData.reschedules,
    matchesDepartment,
    matchesTerm,
    selectedVenueId,
    rescheduleStatusFilter,
    startDate,
    endDate,
    searchQuery,
  ]);

  const selectedDepartmentName = useMemo(() => {
    if (selectedDeptId === 'all') return 'All Departments';
    const found = rawData.departments.find(
      (d) => String(d.department_id) === String(selectedDeptId)
    );
    return found?.department_name || 'Selected Department';
  }, [selectedDeptId, rawData.departments]);

  const currentTabMeta =
    REPORT_TABS.find((t) => t.id === activeTab) || REPORT_TABS[0];

  const resetTableFilters = () => {
    setSearchQuery('');
    setSelectedVenueId('all');
    setEventStatusFilter('all');
    setVenueStateFilter('all');
    setRescheduleStatusFilter('all');
    setClearanceStatusFilter('all');
    setModalityFilter('all');
    setScopeFilter('all');
    setYearLevelFilter('all');
    setStartDate('');
    setEndDate('');
  };

  const handleExportPdf = () => {
    const deptSlug =
      selectedDeptId === 'all' ? 'All_Depts' : `Dept_${selectedDeptId}`;
    const sySlug = normalizeSchoolYear(schoolYear) || 'All_Years';
    const semSlug =
      semester && semester !== 'all'
        ? semester.replace(/\s+/g, '_')
        : '1st_2nd_Sem';

    const academicTermLabel = `${
      schoolYear ? formatDisplaySY(schoolYear) : 'All Academic Years'
    } · ${!semester || semester === 'all' ? 'All Semesters' : semester}`;

    const commonPdfConfig = {
      profile,
      reportTitle: currentTabMeta.title,
      reportSubtitle: currentTabMeta.description,
      scopeLabel: selectedDepartmentName,
      academicTerm: academicTermLabel,
      generatedAt,
    };

    if (activeTab === 'events') {
      exportSystemReportPdf({
        ...commonPdfConfig,
        filename: `DWCC_Events_Facility_Bookings_${deptSlug}_${sySlug}_${semSlug}.pdf`,
        headers: [
          'Event ID',
          'Event Title',
          'Dept',
          'Modality',
          'Scope',
          'Year Level',
          'Current Venue',
          'Date',
          'Start',
          'End',
          'Clearance',
          'Status',
        ],
        rows: eventReportRows.map((ev) => [
          ev.event_id || '—',
          ev.title || 'Untitled Event',
          ev.departmentCode,
          ev.modality,
          ev.audienceScope,
          ev.requiredYearLevel,
          ev.venueName,
          formatDateDisplay(ev.eventDate, 'TBA'),
          formatTimeShort(ev.startTime),
          formatTimeShort(ev.endTime),
          ev.clearanceStatus,
          ev.eventStatus,
        ]),
        columnStyles: {
          0: { cellWidth: 16 },
          1: { cellWidth: 42 },
          7: { cellWidth: 22 },
          8: { cellWidth: 14 },
          9: { cellWidth: 14 },
        },
      });
      return;
    }

    if (activeTab === 'venues') {
      exportSystemReportPdf({
        ...commonPdfConfig,
        filename: `DWCC_Venue_Utilization_${deptSlug}_${sySlug}_${semSlug}.pdf`,
        headers: [
          'Venue Name',
          'Status',
          'Open',
          'Close',
          'Capacity',
          'Approved',
          'Pending',
          'Rejected',
          'Booked Hrs',
          'Reschedules',
          'Departments Served',
        ],
        rows: venueUtilizationRows.map((v) => [
          v.venue_name,
          v.statusLabel,
          v.openingTime,
          v.closingTime,
          v.max_capacity,
          v.approvedCount,
          v.pendingCount,
          v.rejectedCount,
          `${v.totalBookedHours} hrs`,
          v.rescheduleCount,
          v.departmentsServed,
        ]),
        columnStyles: {
          4: { halign: 'right' },
          5: { halign: 'right' },
          6: { halign: 'right' },
          7: { halign: 'right' },
          8: { halign: 'right' },
          9: { halign: 'right' },
        },
      });
      return;
    }

    exportSystemReportPdf({
      ...commonPdfConfig,
      filename: `DWCC_Facility_Reschedule_Log_${deptSlug}_${sySlug}_${semSlug}.pdf`,
      headers: [
        'Event ID',
        'Event Title',
        'Dept',
        'Prior Venue',
        'Prior Date',
        'Prior Time',
        'Revised Venue',
        'Revised Date',
        'Revised Time',
        'Status',
        'Officer Reason',
      ],
      rows: rescheduleRows.map((r) => [
        r.eventId,
        r.eventTitle,
        r.departmentName,
        r.priorVenue,
        r.priorDate,
        `${r.priorStartTime} - ${r.priorEndTime}`,
        r.revisedVenue,
        r.revisedDate,
        `${r.revisedStartTime} - ${r.revisedEndTime}`,
        r.status,
        r.reason,
      ]),
      columnStyles: {
        0: { cellWidth: 16 },
        1: { cellWidth: 34 },
        10: { cellWidth: 44 },
      },
    });
  };

  const handleExportCsv = () => {
    const deptSlug =
      selectedDeptId === 'all' ? 'All_Depts' : `Dept_${selectedDeptId}`;
    const sySlug = normalizeSchoolYear(schoolYear) || 'All_Years';
    const semSlug =
      semester && semester !== 'all'
        ? semester.replace(/\s+/g, '_')
        : '1st_2nd_Sem';

    const academicTermLabel = `${
      schoolYear ? formatDisplaySY(schoolYear) : 'All Academic Years'
    } · ${!semester || semester === 'all' ? 'All Semesters' : semester}`;

    const commonCsvConfig = {
      profile,
      reportTitle: currentTabMeta.title,
      reportSubtitle: currentTabMeta.description,
      scopeLabel: selectedDepartmentName,
      academicTerm: academicTermLabel,
      generatedAt,
    };

    if (activeTab === 'events') {
      exportSystemReportCsv({
        ...commonCsvConfig,
        filename: `DWCC_Events_Facility_Bookings_${deptSlug}_${sySlug}_${semSlug}.csv`,
        headers: [
          'Event ID',
          'Event Title',
          'Department',
          'Modality',
          'Audience Scope',
          'Required Year Level',
          'Current Venue',
          'Event Date',
          'Start Time',
          'End Time',
          'Clearance Status',
          'Event Status',
        ],
        rows: eventReportRows.map((ev) => [
          ev.event_id || '',
          ev.title || '',
          ev.departmentName || '',
          ev.modality,
          ev.audienceScope,
          ev.requiredYearLevel,
          ev.venueName,
          formatDateDisplay(ev.eventDate, 'TBA'),
          formatTimeShort(ev.startTime),
          formatTimeShort(ev.endTime),
          ev.clearanceStatus,
          ev.eventStatus,
        ]),
      });
      return;
    }

    if (activeTab === 'venues') {
      exportSystemReportCsv({
        ...commonCsvConfig,
        filename: `DWCC_Venue_Utilization_${deptSlug}_${sySlug}_${semSlug}.csv`,
        headers: [
          'Venue Name',
          'Venue Status',
          'Opening Time',
          'Closing Time',
          'Max Capacity',
          'Approved Bookings',
          'Pending Bookings',
          'Rejected Bookings',
          'Total Booked Hours',
          'Reschedule Count',
          'Departments Using Venue',
        ],
        rows: venueUtilizationRows.map((v) => [
          v.venue_name,
          v.statusLabel,
          v.openingTime,
          v.closingTime,
          v.max_capacity,
          v.approvedCount,
          v.pendingCount,
          v.rejectedCount,
          v.totalBookedHours,
          v.rescheduleCount,
          v.departmentsServed,
        ]),
      });
      return;
    }

    exportSystemReportCsv({
      ...commonCsvConfig,
      filename: `DWCC_Facility_Reschedule_Log_${deptSlug}_${sySlug}_${semSlug}.csv`,
      headers: [
        'Event ID',
        'Event Title',
        'Department',
        'Prior Venue',
        'Prior Date',
        'Prior Start Time',
        'Prior End Time',
        'Revised Venue',
        'Revised Date',
        'Revised Start Time',
        'Revised End Time',
        'Reschedule Status',
        'Officer Reason',
      ],
      rows: rescheduleRows.map((r) => [
        r.eventId,
        r.eventTitle,
        r.departmentName,
        r.priorVenue,
        r.priorDate,
        r.priorStartTime,
        r.priorEndTime,
        r.revisedVenue,
        r.revisedDate,
        r.revisedStartTime,
        r.revisedEndTime,
        r.status,
        r.reason,
      ]),
    });
  };

  const headerSelectors = (
    <div className="inline-flex items-center rounded-[18px] border border-[#DCE8E0] bg-[#F5F9F6] px-4 py-2 shadow-2xs">
      <div className="pr-4">
        <label
          htmlFor="admin-reports-academic-year"
          className="block text-[10px] font-semibold tracking-wider uppercase text-slate-400 leading-none"
        >
          ACADEMIC YEAR
        </label>
        <div className="relative mt-1 flex items-center">
          <select
            id="admin-reports-academic-year"
            value={schoolYear}
            onChange={(e) => {
              userSelectedSYRef.current = true;
              setSchoolYear(normalizeSchoolYear(e.target.value));
            }}
            className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none"
          >
            <option value="">All Academic Years</option>
            {combinedSchoolYearOptions.map((sy) => (
              <option key={sy} value={sy}>
                {formatDisplaySY(sy)}
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-slate-800 pointer-events-none -ml-4 shrink-0" />
        </div>
      </div>

      <div className="h-7 w-px bg-[#D7E4DC]" />

      <div className="pl-4">
        <label
          htmlFor="admin-reports-semester"
          className="block text-[10px] font-semibold tracking-wider uppercase text-slate-400 leading-none"
        >
          SEMESTER
        </label>
        <div className="relative mt-1 flex items-center">
          <select
            id="admin-reports-semester"
            value={semester}
            onChange={(e) => {
              userSelectedSemRef.current = true;
              setSemester(e.target.value);
            }}
            className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none"
          >
            <option value="all">All Semesters</option>
            {semesterOptions.map((sem) => (
              <option key={sem} value={sem}>
                {sem}
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-slate-800 pointer-events-none -ml-4 shrink-0" />
        </div>
      </div>
    </div>
  );

  const activeTermBadgeText = `${selectedDepartmentName} · ${
    schoolYear ? formatDisplaySY(schoolYear) : 'All Academic Years'
  } · ${!semester || semester === 'all' ? 'All Semesters' : semester}`;

  return (
    <SidebarLayout
      portalLabel="ADMIN OFFICE"
      sectionLabel="ADMINISTRATION"
      navItems={navItemsWithCounts}
      headerTitle="Administrative Reports"
      headerSubtitle="Monitoring campus events and facility bookings across all DWCC departments"
      headerCenter={headerSelectors}
      footerTagline="DWCC · Campus-wide administration"
    >
      <div className="space-y-6">
        {/* ACADEMIC REPORT HEADER & EXPORT ACTIONS */}
        <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE8E0] pb-4">
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                DIVINE WORD COLLEGE OF CALAPAN · OFFICE OF ADMINISTRATIVE SERVICES
              </p>
              <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 mt-1">
                Campus Events &amp; Facility Bookings Reports
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Official administrative monitoring report for{' '}
                <span className="font-semibold text-gray-900">
                  {activeTermBadgeText}
                </span>
                .
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={fetchReports}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] text-xs font-semibold text-gray-700 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                />
                <span>Sync Data</span>
              </button>

              <button
                type="button"
                onClick={handleExportCsv}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C5D9CE] bg-white hover:bg-[#F2F7F4] text-xs font-semibold text-[#1D4B2C] transition-colors shadow-2xs disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export as CSV</span>
              </button>

              <button
                type="button"
                onClick={handleExportPdf}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors shadow-2xs disabled:opacity-50 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Export as PDF</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 text-xs">
            <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                Academic Term
              </p>
              <p className="font-bold text-gray-900 mt-0.5">
                {schoolYear ? formatDisplaySY(schoolYear) : 'All Academic Years'}{' '}
                ·{' '}
                {!semester || semester === 'all' ? '1st & 2nd Sem' : semester}
              </p>
            </div>
            <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                Generated On
              </p>
              <p className="font-semibold text-gray-700 mt-0.5">
                {generatedAt}
              </p>
            </div>
          </div>
        </div>

        {loadError && (
          <div className="p-3.5 rounded-2xl border border-red-200 bg-red-50 text-xs font-medium text-red-700">
            {loadError}
          </div>
        )}

        {/* 3 FOCUSED REPORT TABS */}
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

        {/* REPORT TABLE & FILTERS */}
        <div className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                {currentTabMeta.title}
              </h2>
              <p className="text-xs text-gray-500 mt-1">
                {currentTabMeta.description}
              </p>
            </div>

            <button
              type="button"
              onClick={resetTableFilters}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-gray-50 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] text-xs font-semibold text-gray-600 transition-colors self-start md:self-auto shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Filters</span>
            </button>
          </div>

          {/* FILTER TOOLBAR */}
          <div className="space-y-3">
            <div className="relative w-full sm:max-w-sm">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ID, event, dept, venue, year..."
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-800 focus:border-[#1D4B2C] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Row 1, Col 1 */}
              <select
                value={selectedDeptId}
                onChange={(e) => setSelectedDeptId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none"
              >
                <option value="all">All Departments</option>
                {rawData.departments.map((d) => (
                  <option key={d.department_id} value={d.department_id}>
                    {d.department_name}
                  </option>
                ))}
              </select>

              {/* Row 1, Col 2 */}
              <select
                value={selectedVenueId}
                onChange={(e) => setSelectedVenueId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none"
              >
                <option value="all">All Venues</option>
                {rawData.venues.map((v) => (
                  <option key={v.venue_id} value={v.venue_id}>
                    {v.venue_name}
                  </option>
                ))}
              </select>

              {activeTab === 'events' && (
                <select
                  value={modalityFilter}
                  onChange={(e) => setModalityFilter(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none"
                >
                  <option value="all">All Modalities</option>
                  <option value="Campus Facility">Campus Facility</option>
                  <option value="Online">Online</option>
                </select>
              )}

              {activeTab === 'reschedules' && (
                <select
                  value={rescheduleStatusFilter}
                  onChange={(e) => setRescheduleStatusFilter(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none"
                >
                  <option value="all">All Reschedule Statuses</option>
                  <option value="Pending">Pending</option>
                  <option value="Approved">Approved</option>
                  <option value="Rejected">Rejected</option>
                </select>
              )}

              {/* Row 1, Col 3 */}
              {(activeTab === 'events' || activeTab === 'reschedules') && (
                <div className="w-full flex items-center gap-1.5 rounded-xl border border-gray-200 bg-gray-50/70 px-2.5 py-1 text-xs min-w-0">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 shrink-0">
                    Date Range
                  </span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    aria-label="Start date"
                    className="w-full min-w-0 rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none"
                  />
                  <span className="text-gray-400 shrink-0">–</span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    aria-label="End date"
                    className="w-full min-w-0 rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none"
                  />
                </div>
              )}

              {/* Row 1, Col 4 & Row 2 (Events Tab) */}
              {activeTab === 'events' && (
                <>
                  <select
                    value={scopeFilter}
                    onChange={(e) => setScopeFilter(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none"
                  >
                    <option value="all">All Audience Scopes</option>
                    <option value="Department-Only">Department-Only</option>
                    <option value="Campus-Wide">Campus-Wide</option>
                  </select>

                  <select
                    value={yearLevelFilter}
                    onChange={(e) => setYearLevelFilter(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none"
                  >
                    <option value="all">All Year Levels</option>
                    {yearLevelOptions.map((yl) => (
                      <option key={yl} value={yl}>
                        {yl}
                      </option>
                    ))}
                  </select>

                  <select
                    value={clearanceStatusFilter}
                    onChange={(e) => setClearanceStatusFilter(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none"
                  >
                    <option value="all">All Clearance Statuses</option>
                    <option value="Pending">Pending</option>
                    <option value="Approved">Approved</option>
                    <option value="Rejected">Rejected</option>
                    <option value="No Approval Required">
                      No Approval Required
                    </option>
                  </select>

                  <select
                    value={eventStatusFilter}
                    onChange={(e) => setEventStatusFilter(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none"
                  >
                    <option value="all">All Event Statuses</option>
                    <option value="Unpublished">Unpublished</option>
                    <option value="Published">Published</option>
                    <option value="Completed">Completed</option>
                    <option value="Cancelled">Cancelled</option>
                  </select>
                </>
              )}

              {activeTab === 'venues' && (
                <select
                  value={venueStateFilter}
                  onChange={(e) => setVenueStateFilter(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none"
                >
                  <option value="all">All Venue States</option>
                  <option value="active">Active Venues</option>
                  <option value="inactive">Inactive Venues</option>
                </select>
              )}
            </div>
          </div>

          {/* 1. DEPARTMENT EVENTS & ACTIVE FACILITY BOOKINGS REGISTER (ATOMIC COLUMNS) */}
          {activeTab === 'events' && (
            <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
              <table className="w-full min-w-[1480px] text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                    <th className="py-3.5 px-3">Event ID</th>
                    <th className="py-3.5 px-3">Event Title</th>
                    <th className="py-3.5 px-3">Department</th>
                    <th className="py-3.5 px-3">Modality</th>
                    <th className="py-3.5 px-3">Audience Scope</th>
                    <th className="py-3.5 px-3">Required Year Level</th>
                    <th className="py-3.5 px-3">Current Venue</th>
                    <th className="py-3.5 px-3">Event Date</th>
                    <th className="py-3.5 px-3">Start Time</th>
                    <th className="py-3.5 px-3">End Time</th>
                    <th className="py-3.5 px-3">Clearance Status</th>
                    <th className="py-3.5 px-3">Event Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {loading ? (
                    <tr>
                      <td
                        colSpan={12}
                        className="py-10 text-center text-gray-400"
                      >
                        Loading events and facility bookings report...
                      </td>
                    </tr>
                  ) : eventReportRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={12}
                        className="py-10 text-center text-gray-400"
                      >
                        No events or bookings matched the selected filters.
                      </td>
                    </tr>
                  ) : (
                    eventReportRows.map((ev, idx) => (
                      <tr
                        key={ev.event_id}
                        className={`transition-colors hover:bg-[#F2F7F4]/80 ${
                          idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                        }`}
                      >
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <span className="font-mono text-[11px] text-[#1D4B2C] bg-[#E1EFE6]/70 px-1.5 py-0.5 rounded font-semibold">
                            {ev.event_id}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 font-bold text-gray-900 max-w-[230px]">
                          {ev.title || 'Untitled Event'}
                        </td>
                        <td className="py-3.5 px-3 font-medium text-gray-800 whitespace-nowrap">
                          {ev.departmentCode}
                        </td>
                        <td className="py-3.5 px-3 text-gray-700 whitespace-nowrap">
                          {ev.modality}
                        </td>
                        <td className="py-3.5 px-3 text-gray-700 whitespace-nowrap">
                          {ev.audienceScope}
                        </td>
                        <td className="py-3.5 px-3 text-gray-700 whitespace-nowrap">
                          {ev.requiredYearLevel}
                        </td>
                        <td className="py-3.5 px-3 font-semibold text-gray-900 whitespace-nowrap">
                          {ev.venueName}
                        </td>
                        <td className="py-3.5 px-3 text-gray-700 whitespace-nowrap">
                          {formatDateDisplay(ev.eventDate, 'TBA')}
                        </td>
                        <td className="py-3.5 px-3 font-mono text-[11px] text-gray-600 whitespace-nowrap">
                          {formatTimeShort(ev.startTime)}
                        </td>
                        <td className="py-3.5 px-3 font-mono text-[11px] text-gray-600 whitespace-nowrap">
                          {formatTimeShort(ev.endTime)}
                        </td>
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${getStatusBadgeClass(
                              ev.clearanceStatus
                            )}`}
                          >
                            {ev.clearanceStatus}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${getStatusBadgeClass(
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
            </div>
          )}

          {/* 2. CAMPUS VENUE UTILIZATION SUMMARY (ATOMIC COLUMNS) */}
          {activeTab === 'venues' && (
            <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
              <table className="w-full min-w-[1260px] text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                    <th className="py-3.5 px-3">Venue Name</th>
                    <th className="py-3.5 px-3">Venue Status</th>
                    <th className="py-3.5 px-3">Opening Time</th>
                    <th className="py-3.5 px-3">Closing Time</th>
                    <th className="py-3.5 px-3 text-right">Max Capacity</th>
                    <th className="py-3.5 px-3 text-right">Approved Bookings</th>
                    <th className="py-3.5 px-3 text-right">Pending Bookings</th>
                    <th className="py-3.5 px-3 text-right">Rejected Bookings</th>
                    <th className="py-3.5 px-3 text-right">Booked Hours</th>
                    <th className="py-3.5 px-3 text-right">Reschedules</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {loading ? (
                    <tr>
                      <td
                        colSpan={10}
                        className="py-10 text-center text-gray-400"
                      >
                        Loading venue utilization report...
                      </td>
                    </tr>
                  ) : venueUtilizationRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={10}
                        className="py-10 text-center text-gray-400"
                      >
                        No venues matched the selected filters.
                      </td>
                    </tr>
                  ) : (
                    venueUtilizationRows.map((v, idx) => (
                      <tr
                        key={v.venue_id}
                        className={`transition-colors hover:bg-[#F2F7F4]/80 ${
                          idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                        }`}
                      >
                        <td className="py-3.5 px-3 font-bold text-gray-900 whitespace-nowrap">
                          {v.venue_name}
                        </td>
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${getStatusBadgeClass(
                              v.statusLabel
                            )}`}
                          >
                            {v.statusLabel}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 font-mono text-[11px] text-gray-600 whitespace-nowrap">
                          {v.openingTime}
                        </td>
                        <td className="py-3.5 px-3 font-mono text-[11px] text-gray-600 whitespace-nowrap">
                          {v.closingTime}
                        </td>
                        <td className="py-3.5 px-3 text-right tabular-nums text-gray-700 font-medium whitespace-nowrap">
                          {v.max_capacity}
                        </td>
                        <td className="py-3.5 px-3 text-right tabular-nums font-bold text-[#1D4B2C]">
                          {v.approvedCount}
                        </td>
                        <td className="py-3.5 px-3 text-right tabular-nums font-semibold text-amber-700">
                          {v.pendingCount}
                        </td>
                        <td className="py-3.5 px-3 text-right tabular-nums font-semibold text-red-700">
                          {v.rejectedCount}
                        </td>
                        <td className="py-3.5 px-3 text-right tabular-nums font-bold text-gray-900 whitespace-nowrap">
                          {v.totalBookedHours} hrs
                        </td>
                        <td className="py-3.5 px-3 text-right tabular-nums font-semibold text-amber-700">
                          {v.rescheduleCount}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* 3. RESCHEDULE & SCHEDULE MODIFICATION LOG (ATOMIC COLUMNS) */}
          {activeTab === 'reschedules' && (
            <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
              <table className="w-full min-w-[1580px] text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                    <th className="py-3.5 px-3">Event ID</th>
                    <th className="py-3.5 px-3">Event Title</th>
                    <th className="py-3.5 px-3">Department</th>
                    <th className="py-3.5 px-3">Prior Venue</th>
                    <th className="py-3.5 px-3">Prior Date</th>
                    <th className="py-3.5 px-3">Prior Start</th>
                    <th className="py-3.5 px-3">Prior End</th>
                    <th className="py-3.5 px-3">Revised Venue</th>
                    <th className="py-3.5 px-3">Revised Date</th>
                    <th className="py-3.5 px-3">Revised Start</th>
                    <th className="py-3.5 px-3">Revised End</th>
                    <th className="py-3.5 px-3">Status</th>
                    <th className="py-3.5 px-3">Officer Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {loading ? (
                    <tr>
                      <td
                        colSpan={13}
                        className="py-10 text-center text-gray-400"
                      >
                        Loading reschedule and schedule modification log...
                      </td>
                    </tr>
                  ) : rescheduleRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={13}
                        className="py-10 text-center text-gray-400"
                      >
                        No reschedule records matched the selected filters.
                      </td>
                    </tr>
                  ) : (
                    rescheduleRows.map((r, idx) => (
                      <tr
                        key={r.rescheduleId}
                        className={`align-top transition-colors hover:bg-[#F2F7F4]/80 ${
                          idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                        }`}
                      >
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <span className="font-mono text-[11px] text-[#1D4B2C] bg-[#E1EFE6]/70 px-1.5 py-0.5 rounded font-semibold">
                            {r.eventId}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 font-bold text-gray-900 max-w-[200px]">
                          {r.eventTitle}
                        </td>
                        <td className="py-3.5 px-3 font-medium text-gray-800 whitespace-nowrap">
                          {r.departmentName}
                        </td>
                        <td className="py-3.5 px-3 text-gray-600 whitespace-nowrap">
                          {r.priorVenue}
                        </td>
                        <td className="py-3.5 px-3 text-gray-600 whitespace-nowrap">
                          {r.priorDate}
                        </td>
                        <td className="py-3.5 px-3 font-mono text-[11px] text-gray-600 whitespace-nowrap">
                          {r.priorStartTime}
                        </td>
                        <td className="py-3.5 px-3 font-mono text-[11px] text-gray-600 whitespace-nowrap">
                          {r.priorEndTime}
                        </td>
                        <td className="py-3.5 px-3 font-semibold text-gray-900 whitespace-nowrap">
                          {r.revisedVenue}
                        </td>
                        <td className="py-3.5 px-3 font-semibold text-gray-900 whitespace-nowrap">
                          {r.revisedDate}
                        </td>
                        <td className="py-3.5 px-3 font-mono text-[11px] text-gray-700 whitespace-nowrap">
                          {r.revisedStartTime}
                        </td>
                        <td className="py-3.5 px-3 font-mono text-[11px] text-gray-700 whitespace-nowrap">
                          {r.revisedEndTime}
                        </td>
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold ${getStatusBadgeClass(
                              r.status
                            )}`}
                          >
                            {r.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 text-gray-600 max-w-[240px] leading-relaxed">
                          {r.reason}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </SidebarLayout>
  );
}