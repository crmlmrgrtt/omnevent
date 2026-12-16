import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Plus,
  X,
  Users,
  Pencil,
  Trash2,
  Check,
  AlertTriangle,
  ArrowLeft,
  RefreshCw,
  Clock,
  CheckCircle2,
  Filter,
  CalendarDays,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { ADMIN_NAV_ITEMS } from './Overview';

const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester'];

const normalizeSchoolYear = (sy) =>
  String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();

const normalizeSemester = (sem) => {
  const clean = String(sem || '').trim();
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower === 'summer') return '';
  if (lower === '1st semester' || lower === '1st') return '1st Semester';
  if (lower === '2nd semester' || lower === '2nd') return '2nd Semester';
  return clean;
};

const formatDisplaySY = (sy = '') => {
  const clean = normalizeSchoolYear(sy);
  return clean.includes('-') ? clean.replace('-', ' – ') : clean;
};

function toLocalISODate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseLocalDate(dateStr) {
  if (!dateStr) return null;
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    const [y, m, d] = parts.map(Number);
    return new Date(y, m - 1, d);
  }
  const dt = new Date(dateStr);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function resolveSemesterFromRecord(rowSem, dateStr) {
  const explicit = normalizeSemester(rowSem);
  if (explicit) return explicit;

  const dt = parseLocalDate(dateStr);
  if (!dt) return '';
  const month = dt.getMonth() + 1;
  if (month >= 8 && month <= 12) return '1st Semester';
  if (month >= 1 && month <= 5) return '2nd Semester';
  return '';
}

function formatLongDate(dateObj) {
  return dateObj.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatDayBannerTitle(dateObj) {
  const weekday = dateObj.toLocaleDateString('en-US', { weekday: 'long' });
  const rest = dateObj.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  return `${weekday}, ${rest}`;
}

function formatTime12h(timeStr) {
  if (!timeStr) return '';
  const [hStr, mStr] = String(timeStr).split(':');
  const h = parseInt(hStr, 10);
  const m = (mStr || '00').slice(0, 2);
  if (Number.isNaN(h)) return timeStr;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${m} ${suffix}`;
}

function parseHourDecimal(timeStr) {
  if (!timeStr) return null;
  const [hStr, mStr] = String(timeStr).split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr || '0', 10);
  if (Number.isNaN(h)) return null;
  return h + m / 60;
}

function matchesAcademicTerm(
  { schoolYear: rowSY, semester: rowSem, dateStr },
  selectedSY,
  selectedSem
) {
  const targetSY = normalizeSchoolYear(selectedSY);
  const targetSem = normalizeSemester(selectedSem);

  if (!targetSY && !targetSem) return true;

  if (rowSY || rowSem) {
    const syOk = !targetSY || normalizeSchoolYear(rowSY) === targetSY;
    const cleanRowSem = resolveSemesterFromRecord(rowSem, dateStr);
    const semOk =
      !targetSem ||
      !cleanRowSem ||
      cleanRowSem.toLowerCase() === targetSem.toLowerCase();
    return syOk && semOk;
  }

  const dt = parseLocalDate(dateStr);
  if (!dt || !targetSY) return true;

  const [startStr, endStr] = targetSY.split('-');
  const startYear = Number(startStr);
  const endYear = Number(endStr);
  if (!startYear || !endYear) return true;

  const year = dt.getFullYear();
  const month = dt.getMonth() + 1;
  const semLower = targetSem.toLowerCase();

  if (!semLower) {
    return year === startYear || year === endYear;
  }
  if (semLower.includes('1st')) {
    return year === startYear && month >= 8 && month <= 12;
  }
  if (semLower.includes('2nd')) {
    return year === endYear && month >= 1 && month <= 5;
  }
  return true;
}

function extractAcademicYearRows(sourceObj = {}) {
  if (Array.isArray(sourceObj?.academicYears)) return sourceObj.academicYears;
  if (Array.isArray(sourceObj?.academic_years)) return sourceObj.academic_years;
  return [];
}

function getNumericAcademicYearId(row) {
  if (!row || typeof row !== 'object') return -Infinity;
  const rawId = row.academic_year_id ?? row.id ?? row.academicYearId;
  const num = Number(rawId);
  return Number.isFinite(num) ? num : -Infinity;
}

function getLastAcademicYearRow(rawAcademicYears = []) {
  if (!Array.isArray(rawAcademicYears) || rawAcademicYears.length === 0) {
    return null;
  }

  const objectRows = rawAcademicYears.filter(
    (row) => row && typeof row === 'object'
  );
  if (objectRows.length === 0) {
    return rawAcademicYears[rawAcademicYears.length - 1];
  }

  const hasNumericIds = objectRows.some(
    (row) => getNumericAcademicYearId(row) !== -Infinity
  );

  if (hasNumericIds) {
    return objectRows.reduce((best, current) =>
      getNumericAcademicYearId(current) >= getNumericAcademicYearId(best)
        ? current
        : best
    );
  }

  return objectRows[objectRows.length - 1];
}

function extractSchoolYearOptionsFromRows(rawAcademicYears = []) {
  if (!Array.isArray(rawAcademicYears) || rawAcademicYears.length === 0) {
    return [];
  }

  const years = rawAcademicYears
    .map((row) =>
      typeof row === 'string'
        ? row
        : row?.school_year || row?.schoolYear || ''
    )
    .map(normalizeSchoolYear)
    .filter(Boolean);

  return Array.from(new Set(years));
}

function pickLastAcademicYearTermFromRows(rawAcademicYears = []) {
  const lastRow = getLastAcademicYearRow(rawAcademicYears);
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
      lastRow?.school_year || lastRow?.schoolYear || ''
    ),
    semester: normalizeSemester(
      lastRow?.active_semester ?? lastRow?.semester ?? lastRow?.activeSemester ?? ''
    ),
  };
}

const DEPARTMENT_PALETTE = [
  {
    key: 'safa',
    code: 'SAFA',
    baseColor: '#6C1A1A',
    match: ['safa', 'fine arts', 'architecture'],
    dot: 'bg-[#6C1A1A]',
    cardBg: 'bg-[#6C1A1A]/10 hover:bg-[#6C1A1A]/15',
    borderLeft: 'border-l-[#6C1A1A]',
    border: 'border-[#6C1A1A]/25',
    titleText: 'text-[#6C1A1A]',
    subText: 'text-[#6C1A1A]/80',
  },
  {
    key: 'sas',
    code: 'SAS',
    baseColor: '#0F42C0',
    match: ['sas', 'arts and sciences', 'arts & sciences'],
    dot: 'bg-[#0F42C0]',
    cardBg: 'bg-[#0F42C0]/10 hover:bg-[#0F42C0]/15',
    borderLeft: 'border-l-[#0F42C0]',
    border: 'border-[#0F42C0]/25',
    titleText: 'text-[#0F42C0]',
    subText: 'text-[#0F42C0]/85',
  },
  {
    key: 'sbhtm',
    code: 'SBHTM',
    baseColor: '#FFF83F',
    match: ['sbhtm', 'business', 'hospitality', 'tourism', 'management'],
    dot: 'bg-[#FFF83F]',
    cardBg: 'bg-[#FFF83F]/30 hover:bg-[#FFF83F]/45',
    borderLeft: 'border-l-[#D6CC00]',
    border: 'border-[#E6DC19]/60',
    titleText: 'text-[#5C5400]',
    subText: 'text-[#5C5400]/85',
  },
  {
    key: 'scje',
    code: 'SCJE',
    baseColor: '#1B365D',
    match: ['scje', 'criminal justice', 'criminology'],
    dot: 'bg-[#1B365D]',
    cardBg: 'bg-[#1B365D]/10 hover:bg-[#1B365D]/15',
    borderLeft: 'border-l-[#1B365D]',
    border: 'border-[#1B365D]/25',
    titleText: 'text-[#1B365D]',
    subText: 'text-[#1B365D]/85',
  },
  {
    key: 'sit',
    code: 'SIT',
    baseColor: '#E11A45',
    match: ['sit', 'information technology', 'computer'],
    dot: 'bg-[#E11A45]',
    cardBg: 'bg-[#E11A45]/10 hover:bg-[#E11A45]/15',
    borderLeft: 'border-l-[#E11A45]',
    border: 'border-[#E11A45]/25',
    titleText: 'text-[#A31030]',
    subText: 'text-[#A31030]/85',
  },
  {
    key: 'soa',
    code: 'SOA',
    baseColor: '#790D16',
    match: ['soa', 'accountancy'],
    dot: 'bg-[#790D16]',
    cardBg: 'bg-[#790D16]/10 hover:bg-[#790D16]/15',
    borderLeft: 'border-l-[#790D16]',
    border: 'border-[#790D16]/25',
    titleText: 'text-[#790D16]',
    subText: 'text-[#790D16]/85',
  },
  {
    key: 'soe',
    code: 'SOE',
    baseColor: '#2A7C13',
    match: ['soe', 'education', 'teaching'],
    dot: 'bg-[#2A7C13]',
    cardBg: 'bg-[#2A7C13]/10 hover:bg-[#2A7C13]/15',
    borderLeft: 'border-l-[#2A7C13]',
    border: 'border-[#2A7C13]/25',
    titleText: 'text-[#21630F]',
    subText: 'text-[#21630F]/85',
  },
];

const DEFAULT_FALLBACK_THEME = {
  key: 'default',
  code: 'DWCC',
  baseColor: '#1D4B2C',
  dot: 'bg-[#1D4B2C]',
  cardBg: 'bg-[#E1EFE6]/85 hover:bg-[#E1EFE6]',
  borderLeft: 'border-l-[#1D4B2C]',
  border: 'border-[#C5D9CE]',
  titleText: 'text-[#1D4B2C]',
  subText: 'text-[#1D4B2C]/80',
};

function getDepartmentTheme(deptName, deptCode = '') {
  const codeLower = String(deptCode || '').trim().toLowerCase();
  if (codeLower) {
    const byCode = DEPARTMENT_PALETTE.find(
      (p) => p.code.toLowerCase() === codeLower
    );
    if (byCode) return byCode;
  }

  const nameLower = String(deptName || '').toLowerCase();
  const byName = DEPARTMENT_PALETTE.find((p) =>
    p.match.some((kw) => nameLower.includes(kw))
  );
  return byName || DEFAULT_FALLBACK_THEME;
}

const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]; // 8 AM – 6 PM
const ROW_HEIGHT_PX = 62;

export default function FacilitySchedule() {
  const { profile } = useAuth();

  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [schoolYearOptions, setSchoolYearOptions] = useState([]);
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);
  const [termsLoaded, setTermsLoaded] = useState(false);

  const [viewMode, setViewMode] = useState('Day'); // 'Day' | 'Week' | 'Month'
  const [selectedDateISO, setSelectedDateISO] = useState(() =>
    toLocalISODate(new Date())
  );
  const [selectedVenueId, setSelectedVenueId] = useState('ALL');
  const [selectedDeptKey, setSelectedDeptKey] = useState('ALL');

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [venues, setVenues] = useState([]);
  const [allClearances, setAllClearances] = useState([]);
  const [allEvents, setAllEvents] = useState([]);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  const [selectedBooking, setSelectedBooking] = useState(null);

  const [manageVenuesOpen, setManageVenuesOpen] = useState(false);
  const [venueActionMode, setVenueActionMode] = useState('list');
  const [activeVenue, setActiveVenue] = useState(null);

  const [newVenueName, setNewVenueName] = useState('');
  const [newVenueCapacity, setNewVenueCapacity] = useState(100);
  const [editVenueName, setEditVenueName] = useState('');
  const [editVenueCapacity, setEditVenueCapacity] = useState(100);

  const [processingVenue, setProcessingVenue] = useState(false);
  const [venueFeedback, setVenueFeedback] = useState(null);

  useEffect(() => {
    let active = true;

    async function loadAcademicYearsOnly() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId: profile?.department_id ?? 0,
          includeAllAcademicYears: true,
          sourceTable: 'academic_years',
        });
        const termData = res?.data || res || {};
        const rawAyList = extractAcademicYearRows(termData);
        const years = extractSchoolYearOptionsFromRows(rawAyList);
        const lastTerm = pickLastAcademicYearTermFromRows(rawAyList);

        const sems = Array.isArray(termData.semesters)
          ? termData.semesters.map(normalizeSemester).filter(Boolean)
          : [];

        if (!active) return;
        setSchoolYearOptions(years);
        setSemesterOptions(
          Array.from(new Set([...DEFAULT_SEMESTERS, ...sems]))
        );
        setSchoolYear(lastTerm.schoolYear);
        setSemester(lastTerm.semester);
      } catch {
        if (!active) return;
        setSchoolYearOptions([]);
        setSemesterOptions(DEFAULT_SEMESTERS);
        setSchoolYear('');
        setSemester('');
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicYearsOnly();
    return () => {
      active = false;
    };
  }, [profile?.department_id]);

  const fetchScheduleData = useCallback(
    async (isManualRefresh = false, shouldApplyLastRowTerm = false) => {
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);

      try {
        const targetSY = normalizeSchoolYear(schoolYear);
        const targetSem = normalizeSemester(semester);

        const res = await callProxy('getAdminFacilitySchedule', {
          schoolYear: targetSY || undefined,
          school_year: targetSY || undefined,
          semester: targetSem || undefined,
        });
        const payload = res?.data ?? res ?? {};

        const venuesData = Array.isArray(payload?.venues) ? payload.venues : [];
        const clearancesData = Array.isArray(payload?.clearances)
          ? payload.clearances
          : [];
        const eventsData = Array.isArray(payload?.events) ? payload.events : [];

        const rawAyRows = extractAcademicYearRows(payload);
        if (rawAyRows.length > 0) {
          const normalizedYears = extractSchoolYearOptionsFromRows(rawAyRows);
          setSchoolYearOptions(normalizedYears);

          if (shouldApplyLastRowTerm) {
            const lastTerm = pickLastAcademicYearTermFromRows(rawAyRows);
            setSchoolYear(lastTerm.schoolYear);
            setSemester(lastTerm.semester);
          }
        }

        const physicalVenues = venuesData.filter(
          (v) => !String(v.venue_name || '').toLowerCase().includes('online')
        );

        setVenues(physicalVenues);
        setAllClearances(clearancesData);
        setAllEvents(eventsData);
        setLastUpdatedAt(new Date());
      } catch (err) {
        console.error('Failed to load facility schedule:', err);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [schoolYear, semester]
  );

  useEffect(() => {
    if (!termsLoaded) return;
    fetchScheduleData(false, true);
  }, [termsLoaded, fetchScheduleData]);

  const combinedSchoolYearOptions = useMemo(() => {
    const set = new Set(schoolYearOptions);
    const current = normalizeSchoolYear(schoolYear);
    if (current) set.add(current);
    return Array.from(set);
  }, [schoolYearOptions, schoolYear]);

  const combinedSemesterOptions = useMemo(() => {
    const set = new Set(DEFAULT_SEMESTERS);
    semesterOptions.forEach((s) => {
      const clean = normalizeSemester(s);
      if (clean) set.add(clean);
    });
    const current = normalizeSemester(semester);
    if (current) set.add(current);
    return Array.from(set);
  }, [semesterOptions, semester]);

  const termClearances = useMemo(
    () =>
      allClearances.filter((fc) => {
        const evObj = Array.isArray(fc.events) ? fc.events[0] : fc.events;
        return matchesAcademicTerm(
          {
            schoolYear: evObj?.school_year ?? fc.school_year,
            semester: evObj?.semester ?? fc.semester,
            dateStr: fc.event_date || fc.created_at,
          },
          schoolYear,
          semester
        );
      }),
    [allClearances, schoolYear, semester]
  );

  const approvedBookings = useMemo(
    () =>
      termClearances
        .filter((fc) => {
          if (fc.clearance_status !== 'Approved') return false;
          const evObj = Array.isArray(fc.events) ? fc.events[0] : fc.events;
          const evStatus = String(evObj?.event_status || '').trim();
          return evStatus !== 'Cancelled';
        })
        .map((fc) => {
          const venueObj = Array.isArray(fc.venues) ? fc.venues[0] : fc.venues;
          const evObj = Array.isArray(fc.events) ? fc.events[0] : fc.events;
          const deptObj = Array.isArray(evObj?.departments)
            ? evObj.departments[0]
            : evObj?.departments;

          const deptName = deptObj?.department_name || 'Campus Organization';
          const deptCode = deptObj?.department_code || '';
          const shortDept = deptName.replace(/^School of\s+/i, '');

          return {
            ...fc,
            normalizedDate: String(fc.event_date || '').slice(0, 10),
            venueName: venueObj?.venue_name || 'Campus Venue',
            venueCapacity: venueObj?.max_capacity ?? null,
            eventTitle: evObj?.title || 'Confirmed Campus Event',
            eventId: evObj?.event_id || fc.event_id,
            eventStatus: evObj?.event_status || 'Unpublished',
            departmentName: deptName,
            shortDepartmentName: shortDept,
            departmentCode: deptCode,
            theme: getDepartmentTheme(deptName, deptCode),
          };
        })
        .filter((b) =>
          selectedDeptKey === 'ALL' ? true : b.theme.key === selectedDeptKey
        ),
    [termClearances, selectedDeptKey]
  );

  const totalTermApprovedCount = useMemo(
    () =>
      termClearances.filter((fc) => {
        if (fc.clearance_status !== 'Approved') return false;
        const evObj = Array.isArray(fc.events) ? fc.events[0] : fc.events;
        return String(evObj?.event_status || '').trim() !== 'Cancelled';
      }).length,
    [termClearances]
  );

  const pendingFacilitiesCount = useMemo(
    () =>
      termClearances.filter((fc) => fc.clearance_status === 'Pending').length,
    [termClearances]
  );

  const pendingEventsCount = useMemo(
    () =>
      allEvents.filter((ev) => {
        const evStatus = String(ev.event_status || '').trim();
        if (['Published', 'Completed', 'Cancelled'].includes(evStatus)) {
          return false;
        }
        const fcs = Array.isArray(ev.facility_clearances)
          ? ev.facility_clearances
          : ev.facility_clearances
            ? [ev.facility_clearances]
            : [];
        const hasApproved = fcs.some((c) => c?.clearance_status === 'Approved');
        if (hasApproved) return false;
        const dt = fcs[0]?.event_date || ev.created_at;
        return matchesAcademicTerm(
          {
            schoolYear: ev.school_year,
            semester: ev.semester,
            dateStr: dt,
          },
          schoolYear,
          semester
        );
      }).length,
    [allEvents, schoolYear, semester]
  );

  const selectedDateObj = useMemo(
    () => parseLocalDate(selectedDateISO) || new Date(),
    [selectedDateISO]
  );

  const todayISO = useMemo(() => toLocalISODate(new Date()), []);
  const isViewingToday = selectedDateISO === todayISO;

  const currentTimeTopPx = useMemo(() => {
    if (!isViewingToday) return null;
    const now = new Date();
    const dec = now.getHours() + now.getMinutes() / 60;
    if (dec < 8 || dec > 19) return null;
    return (dec - 8) * ROW_HEIGHT_PX;
  }, [isViewingToday]);

  const displayedVenues = useMemo(() => {
    if (selectedVenueId === 'ALL') return venues;
    return venues.filter(
      (v) => String(v.venue_id) === String(selectedVenueId)
    );
  }, [venues, selectedVenueId]);

  const stepDate = (direction) => {
    const next = new Date(selectedDateObj);
    if (viewMode === 'Day') {
      next.setDate(next.getDate() + direction);
    } else if (viewMode === 'Week') {
      next.setDate(next.getDate() + direction * 7);
    } else {
      next.setMonth(next.getMonth() + direction);
    }
    setSelectedDateISO(toLocalISODate(next));
  };

  const dayBookings = useMemo(
    () =>
      approvedBookings.filter((b) => {
        if (b.normalizedDate !== selectedDateISO) return false;
        if (
          selectedVenueId !== 'ALL' &&
          String(b.venue_id) !== String(selectedVenueId)
        ) {
          return false;
        }
        return true;
      }),
    [approvedBookings, selectedDateISO, selectedVenueId]
  );

  const weekDays = useMemo(() => {
    const current = new Date(selectedDateObj);
    const dayOfWeek = current.getDay();
    const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(current);
    monday.setDate(current.getDate() + diffToMon);

    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      return {
        iso: toLocalISODate(d),
        dayName: d
          .toLocaleDateString('en-US', { weekday: 'short' })
          .toUpperCase(),
        dateLabel: d.toLocaleDateString('en-US', {
          day: 'numeric',
          month: 'short',
        }),
      };
    });
  }, [selectedDateObj]);

  const weekBookings = useMemo(() => {
    const weekSet = new Set(weekDays.map((d) => d.iso));
    return approvedBookings.filter((b) => {
      if (!weekSet.has(b.normalizedDate)) return false;
      if (
        selectedVenueId !== 'ALL' &&
        String(b.venue_id) !== String(selectedVenueId)
      ) {
        return false;
      }
      return true;
    });
  }, [approvedBookings, weekDays, selectedVenueId]);

  const monthGridDays = useMemo(() => {
    const year = selectedDateObj.getFullYear();
    const month = selectedDateObj.getMonth();
    const firstOfMonth = new Date(year, month, 1);
    const startOffset =
      firstOfMonth.getDay() === 0 ? 6 : firstOfMonth.getDay() - 1;
    const gridStart = new Date(year, month, 1 - startOffset);

    return Array.from({ length: 35 }, (_, idx) => {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + idx);
      return {
        iso: toLocalISODate(d),
        dayNum: d.getDate(),
        inMonth: d.getMonth() === month,
      };
    });
  }, [selectedDateObj]);

  const monthBookings = useMemo(() => {
    const monthSet = new Set(monthGridDays.map((d) => d.iso));
    return approvedBookings.filter((b) => {
      if (!monthSet.has(b.normalizedDate)) return false;
      if (
        selectedVenueId !== 'ALL' &&
        String(b.venue_id) !== String(selectedVenueId)
      ) {
        return false;
      }
      return true;
    });
  }, [approvedBookings, monthGridDays, selectedVenueId]);

  const activeCount =
    viewMode === 'Day'
      ? dayBookings.length
      : viewMode === 'Week'
        ? weekBookings.length
        : monthBookings.length;

  const totalPendingApprovals = pendingEventsCount + pendingFacilitiesCount;

  const navItemsWithCounts = useMemo(
    () =>
      ADMIN_NAV_ITEMS.map((item) => {
        if (item.to === '/admin-office/events') {
          return { ...item, badge: pendingEventsCount || null };
        }
        if (item.to === '/admin-office/facility-requests') {
          return { ...item, badge: pendingFacilitiesCount || null };
        }
        return item;
      }),
    [pendingEventsCount, pendingFacilitiesCount]
  );

  const activeTermLabel = useMemo(() => {
    const syLabel = schoolYear
      ? formatDisplaySY(schoolYear)
      : 'All Academic Years';
    const semLabel = semester || 'All Semesters';
    return `${syLabel} · ${semLabel}`;
  }, [schoolYear, semester]);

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

  const openAddVenueTab = () => {
    setVenueFeedback(null);
    setActiveVenue(null);
    setNewVenueName('');
    setNewVenueCapacity(100);
    setVenueActionMode('add');
  };

  const openEditVenueTab = (venue) => {
    setVenueFeedback(null);
    setActiveVenue(venue);
    setEditVenueName(venue.venue_name || '');
    setEditVenueCapacity(venue.max_capacity ?? 100);
    setVenueActionMode('edit');
  };

  const openDeleteVenueTab = (venue) => {
    setVenueFeedback(null);
    setActiveVenue(venue);
    setVenueActionMode('delete');
  };

  const returnToVenueList = () => {
    setVenueActionMode('list');
    setActiveVenue(null);
  };

  const handleAddVenue = async (e) => {
    e.preventDefault();
    if (!newVenueName.trim() || !profile?.user_id) return;
    setProcessingVenue(true);
    setVenueFeedback(null);

    try {
      const cleanName = newVenueName.trim();
      const cleanCap = Math.max(1, Number(newVenueCapacity) || 50);

      await callProxy('manageAdminVenue', {
        operation: 'create',
        venueName: cleanName,
        maxCapacity: cleanCap,
      });

      setVenueFeedback({
        type: 'success',
        text: `Added "${cleanName}" to the master schedule.`,
      });
      setNewVenueName('');
      setNewVenueCapacity(100);
      returnToVenueList();
      await fetchScheduleData(true, false);
    } catch (err) {
      setVenueFeedback({
        type: 'error',
        text: `Could not add venue: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setProcessingVenue(false);
    }
  };

  const handleUpdateVenue = async (e) => {
    e.preventDefault();
    if (!activeVenue || !editVenueName.trim() || !profile?.user_id) return;
    setProcessingVenue(true);
    setVenueFeedback(null);

    try {
      const cleanName = editVenueName.trim();
      const cleanCap = Math.max(1, Number(editVenueCapacity) || 1);

      await callProxy('manageAdminVenue', {
        operation: 'update',
        venueId: activeVenue.venue_id,
        venueName: cleanName,
        maxCapacity: cleanCap,
      });

      setVenueFeedback({
        type: 'success',
        text: `Updated "${cleanName}" (${cleanCap} capacity).`,
      });
      returnToVenueList();
      await fetchScheduleData(true, false);
    } catch (err) {
      setVenueFeedback({
        type: 'error',
        text: `Could not update venue: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setProcessingVenue(false);
    }
  };

  const handleDeleteVenue = async () => {
    if (!activeVenue || !profile?.user_id) return;
    setProcessingVenue(true);
    setVenueFeedback(null);

    try {
      await callProxy('manageAdminVenue', {
        operation: 'delete',
        venueId: activeVenue.venue_id,
        venueName: activeVenue.venue_name,
      });

      if (String(selectedVenueId) === String(activeVenue.venue_id)) {
        setSelectedVenueId('ALL');
      }

      setVenueFeedback({
        type: 'success',
        text: `Deleted "${activeVenue.venue_name}" from campus venues.`,
      });
      returnToVenueList();
      await fetchScheduleData(true, false);
    } catch (err) {
      setVenueFeedback({
        type: 'error',
        text: `Cannot delete venue: ${
          err?.message || 'Ensure no active clearances depend on it.'
        }`,
      });
    } finally {
      setProcessingVenue(false);
    }
  };

  const headerSelectors = (
    <div className="inline-flex items-center rounded-[18px] border border-[#DCE8E0] bg-[#F5F9F6] px-4 py-2 shadow-2xs">
      <div className="pr-4">
        <label
          htmlFor="admin-schedule-academic-year"
          className="block text-[10px] font-semibold tracking-wider uppercase text-slate-400 leading-none"
        >
          ACADEMIC YEAR
        </label>
        <div className="relative mt-1 flex items-center">
          <select
            id="admin-schedule-academic-year"
            value={normalizeSchoolYear(schoolYear)}
            onChange={(e) => setSchoolYear(normalizeSchoolYear(e.target.value))}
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
          htmlFor="admin-schedule-semester"
          className="block text-[10px] font-semibold tracking-wider uppercase text-slate-400 leading-none"
        >
          SEMESTER
        </label>
        <div className="relative mt-1 flex items-center">
          <select
            id="admin-schedule-semester"
            value={semester}
            onChange={(e) => setSemester(normalizeSemester(e.target.value))}
            className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none"
          >
            <option value="">All Semesters</option>
            {combinedSemesterOptions.map((sem) => (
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

  return (
    <SidebarLayout
      portalLabel="ADMIN OFFICE"
      sectionLabel="ADMINISTRATION"
      navItems={navItemsWithCounts}
      headerTitle="Approved Facility Schedule"
      headerSubtitle="Campus-wide calendar of confirmed physical facility bookings"
      headerCenter={headerSelectors}
      footerTagline="DWCC · Campus-wide administration"
      queueSummary={{
        total: totalPendingApprovals,
        eventsCount: pendingEventsCount,
        facilitiesCount: pendingFacilitiesCount,
      }}
    >
      <div className="space-y-6">
        <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE8E0] pb-4">
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                DIVINE WORD COLLEGE OF CALAPAN · OFFICE OF ADMINISTRATIVE SERVICES
              </p>
              <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 mt-1">
                Approved Facility Schedule
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Master venue schedule of confirmed facility reservations for{' '}
                <span className="font-semibold text-gray-900">
                  {activeTermLabel}
                </span>
                , color-coded by organizing department.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => fetchScheduleData(true, false)}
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
                onClick={() => {
                  setVenueFeedback(null);
                  returnToVenueList();
                  setManageVenuesOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors shadow-2xs cursor-pointer"
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>Manage Venues</span>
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
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]">
                <CheckCircle2 className="w-3 h-3" />
                Approved bookings only
              </span>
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

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Bookings in {viewMode.toLowerCase()} view
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : activeCount}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1">
                Confirmed in active window
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <CalendarDays className="w-4 h-4" />
            </div>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Physical campus venues
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : venues.length}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Showing {displayedVenues.length} in calendar
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Term approved clearances
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : totalTermApprovedCount}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1">
                Across selected academic term
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Pending venue clearances
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : pendingFacilitiesCount}
              </p>
              <p className="text-[11px] text-amber-700 font-medium mt-1">
                Held in Events &amp; Clearances
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4" />
            </div>
          </div>
        </div>

        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-gray-900">
                  {viewMode === 'Day'
                    ? formatDayBannerTitle(selectedDateObj)
                    : viewMode === 'Week'
                      ? `Week of ${weekDays[0]?.dateLabel} – ${weekDays[6]?.dateLabel}`
                      : selectedDateObj.toLocaleDateString('en-US', {
                          month: 'long',
                          year: 'numeric',
                        })}
                </h2>
                {isViewingToday && viewMode === 'Day' && (
                  <span className="px-2 py-0.5 rounded-full bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] text-[10.5px] font-semibold">
                    Today
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1 tabular-nums">
                {viewMode === 'Day'
                  ? 'Daily venue timeline'
                  : viewMode === 'Week'
                    ? 'Weekly venue matrix'
                    : 'Monthly venue overview'}{' '}
                · {activeCount} approved{' '}
                {activeCount === 1 ? 'booking' : 'bookings'} across{' '}
                {displayedVenues.length}{' '}
                {displayedVenues.length === 1 ? 'venue' : 'venues'}
              </p>
            </div>

            {(selectedVenueId !== 'ALL' || selectedDeptKey !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSelectedVenueId('ALL');
                  setSelectedDeptKey('ALL');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-gray-50 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] text-xs font-semibold text-gray-600 transition-colors self-start md:self-auto shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Reset Filters</span>
              </button>
            )}
          </div>

          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5">
                {['Day', 'Week', 'Month'].map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setViewMode(mode)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                      viewMode === mode
                        ? 'bg-[#1D4B2C] text-white shadow-2xs'
                        : 'bg-white border border-gray-200 text-gray-600 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C]'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>

              <div className="h-5 w-px bg-gray-200 mx-0.5 hidden sm:block" />

              <button
                type="button"
                onClick={() => stepDate(-1)}
                className="p-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#C6DFCF] text-gray-600 hover:text-[#1D4B2C] transition-colors cursor-pointer"
                aria-label="Previous"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              <label className="relative inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:border-[#1D4B2C] text-xs font-semibold text-gray-800 cursor-pointer transition-colors tabular-nums">
                <Calendar className="w-3.5 h-3.5 text-[#1D4B2C]" />
                <span>{formatLongDate(selectedDateObj)}</span>
                <input
                  type="date"
                  value={selectedDateISO}
                  onChange={(e) => {
                    if (e.target.value) setSelectedDateISO(e.target.value);
                  }}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                  aria-label="Select schedule date"
                />
              </label>

              <button
                type="button"
                onClick={() => stepDate(1)}
                className="p-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#C6DFCF] text-gray-600 hover:text-[#1D4B2C] transition-colors cursor-pointer"
                aria-label="Next"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setSelectedDateISO(toLocalISODate(new Date()))}
                disabled={isViewingToday}
                className={`px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                  isViewingToday
                    ? 'border-[#C5D9CE] bg-[#E1EFE6]/70 text-[#1D4B2C] cursor-default'
                    : 'border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] text-gray-700 cursor-pointer'
                }`}
              >
                Today
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-500">
                <Filter className="w-3.5 h-3.5 text-gray-400" />
                Venue
              </span>
              <select
                value={selectedVenueId}
                onChange={(e) => setSelectedVenueId(e.target.value)}
                className="min-w-[220px] px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
              >
                <option value="ALL">
                  All Venues ({venues.length} physical)
                </option>
                {venues.map((v) => (
                  <option key={v.venue_id} value={v.venue_id}>
                    {v.venue_name} (Cap {v.max_capacity})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {viewMode === 'Day' && (
            <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
              <div className="min-w-[920px]">
                <div
                  className="grid bg-[#EEF5F0] border-b border-[#D5E4DA]"
                  style={{
                    gridTemplateColumns: `76px repeat(${Math.max(
                      1,
                      displayedVenues.length
                    )}, minmax(165px, 1fr))`,
                  }}
                >
                  <div className="py-3.5 px-3 text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-r border-[#D5E4DA] flex items-center justify-center">
                    Time
                  </div>

                  {displayedVenues.map((venue) => {
                    const countForVenue = dayBookings.filter(
                      (b) => String(b.venue_id) === String(venue.venue_id)
                    ).length;

                    return (
                      <div
                        key={venue.venue_id}
                        className="py-3 px-3.5 border-r last:border-r-0 border-[#D5E4DA] flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#1D4B2C] truncate">
                            {venue.venue_name}
                          </p>
                          <p className="text-[11px] text-[#1D4B2C]/75 mt-0.5 tabular-nums">
                            Capacity {venue.max_capacity} pax
                          </p>
                        </div>
                        {countForVenue > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-white text-[#1D4B2C] border border-[#C5D9CE] text-[10px] font-bold tabular-nums shrink-0">
                            {countForVenue}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {loading ? (
                  <div className="py-14 text-center text-xs text-gray-400 bg-white">
                    Loading approved facility schedule...
                  </div>
                ) : displayedVenues.length === 0 ? (
                  <div className="py-14 text-center text-xs text-gray-400 bg-white">
                    No physical venues configured yet. Click &ldquo;Manage Venues&rdquo; to add one.
                  </div>
                ) : (
                  <div
                    className="grid relative bg-white"
                    style={{
                      gridTemplateColumns: `76px repeat(${displayedVenues.length}, minmax(165px, 1fr))`,
                    }}
                  >
                    {currentTimeTopPx !== null && (
                      <div
                        style={{ top: `${currentTimeTopPx}px` }}
                        className="absolute left-[76px] right-0 z-20 pointer-events-none flex items-center"
                      >
                        <span className="w-2 h-2 rounded-full bg-[#1D4B2C] -ml-1 shadow-xs" />
                        <div className="flex-1 h-[1.5px] bg-[#1D4B2C]/60" />
                      </div>
                    )}

                    <div className="border-r border-gray-100 bg-[#FAFDFB]">
                      {HOURS.map((hr) => {
                        const label =
                          hr === 12
                            ? '12 PM'
                            : hr > 12
                              ? `${hr - 12} PM`
                              : `${hr} AM`;
                        return (
                          <div
                            key={hr}
                            style={{ height: `${ROW_HEIGHT_PX}px` }}
                            className="border-b border-gray-100 px-2.5 pt-2 text-right text-[10px] font-mono font-semibold text-gray-400 tabular-nums"
                          >
                            {label}
                          </div>
                        );
                      })}
                    </div>

                    {displayedVenues.map((venue) => {
                      const venueEvents = dayBookings.filter(
                        (b) => String(b.venue_id) === String(venue.venue_id)
                      );

                      return (
                        <div
                          key={venue.venue_id}
                          className="relative border-r last:border-r-0 border-gray-100"
                          style={{
                            height: `${HOURS.length * ROW_HEIGHT_PX}px`,
                          }}
                        >
                          {HOURS.map((hr, idx) => (
                            <div
                              key={hr}
                              style={{ height: `${ROW_HEIGHT_PX}px` }}
                              className={`border-b border-gray-100 ${
                                idx % 2 === 1 ? 'bg-[#FAFDFB]/60' : 'bg-white'
                              }`}
                            />
                          ))}

                          {venueEvents.length === 0 && (
                            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                              <span className="px-2.5 py-1 rounded-full bg-[#F7FAF8] border border-gray-100 text-[11px] text-gray-400">
                                Available all day
                              </span>
                            </div>
                          )}

                          {venueEvents.map((booking) => {
                            const startDec =
                              parseHourDecimal(booking.start_time) ?? 8;
                            const endDec =
                              parseHourDecimal(booking.end_time) ??
                              startDec + 1;

                            const clampedStart = Math.max(8, startDec);
                            const clampedEnd = Math.min(
                              19,
                              Math.max(clampedStart + 0.75, endDec)
                            );

                            const topPx =
                              (clampedStart - 8) * ROW_HEIGHT_PX + 4;
                            const heightPx = Math.max(
                              54,
                              (clampedEnd - clampedStart) * ROW_HEIGHT_PX - 8
                            );
                            const isTallCard = heightPx >= 118;

                            return (
                              <button
                                key={booking.clearance_id}
                                type="button"
                                onClick={() => setSelectedBooking(booking)}
                                style={{
                                  top: `${topPx}px`,
                                  height: `${heightPx}px`,
                                }}
                                title="Click to view booking details"
                                className={`absolute left-1.5 right-1.5 text-left rounded-xl border border-l-[3px] p-2.5 flex flex-col justify-between overflow-hidden shadow-2xs transition-all cursor-pointer ${booking.theme.cardBg} ${booking.theme.border} ${booking.theme.borderLeft}`}
                              >
                                <div className="min-w-0 w-full">
                                  <div className="flex items-center justify-between gap-1">
                                    <p
                                      className={`text-[10px] font-mono font-bold leading-tight tabular-nums ${booking.theme.subText}`}
                                    >
                                      {formatTime12h(booking.start_time)} –{' '}
                                      {formatTime12h(booking.end_time)}
                                    </p>
                                    <span
                                      className={`text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/80 ${booking.theme.titleText}`}
                                    >
                                      {booking.departmentCode ||
                                        booking.theme.code}
                                    </span>
                                  </div>
                                  <p
                                    className={`text-xs font-bold mt-1 leading-snug line-clamp-2 ${booking.theme.titleText}`}
                                  >
                                    {booking.eventTitle}
                                  </p>
                                </div>

                                {isTallCard && (
                                  <p
                                    className={`text-[10px] font-medium truncate ${booking.theme.subText}`}
                                  >
                                    {booking.shortDepartmentName}
                                  </p>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {viewMode === 'Week' && (
            <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
              <table className="w-full min-w-[920px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#EEF5F0] border-b border-[#D5E4DA] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                    <th className="py-3.5 px-4 w-48 border-r border-[#D5E4DA]">
                      Venue &amp; Capacity
                    </th>
                    {weekDays.map((d) => {
                      const isTodayCol = d.iso === todayISO;
                      const isSelectedCol = d.iso === selectedDateISO;
                      return (
                        <th
                          key={d.iso}
                          className={`py-3 px-3 border-r last:border-r-0 border-[#D5E4DA] ${
                            isSelectedCol ? 'bg-[#DCECE2]' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span>{d.dayName}</span>
                            {isTodayCol && (
                              <span className="w-1.5 h-1.5 rounded-full bg-[#1D4B2C]" />
                            )}
                          </div>
                          <div className="text-[11px] font-semibold text-gray-800 normal-case mt-0.5 tabular-nums">
                            {d.dateLabel}
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs bg-white">
                  {displayedVenues.map((venue, idx) => (
                    <tr
                      key={venue.venue_id}
                      className={idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'}
                    >
                      <td className="py-4 px-4 border-r border-gray-100 align-top">
                        <p className="font-bold text-gray-900">
                          {venue.venue_name}
                        </p>
                        <p className="text-[11px] text-gray-500 mt-0.5 tabular-nums">
                          Capacity {venue.max_capacity} pax
                        </p>
                      </td>
                      {weekDays.map((day) => {
                        const cellBookings = weekBookings.filter(
                          (b) =>
                            String(b.venue_id) === String(venue.venue_id) &&
                            b.normalizedDate === day.iso
                        );
                        return (
                          <td
                            key={day.iso}
                            className="p-2 border-r last:border-r-0 border-gray-100 align-top"
                          >
                            {cellBookings.length === 0 ? (
                              <span className="text-[11px] text-gray-300 px-1.5">
                                —
                              </span>
                            ) : (
                              <div className="space-y-1.5">
                                {cellBookings.map((b) => (
                                  <button
                                    key={b.clearance_id}
                                    type="button"
                                    onClick={() => setSelectedBooking(b)}
                                    className={`w-full text-left p-2 rounded-xl border border-l-[3px] transition-all cursor-pointer ${b.theme.cardBg} ${b.theme.border} ${b.theme.borderLeft}`}
                                  >
                                    <p
                                      className={`text-[10px] font-mono font-bold tabular-nums ${b.theme.subText}`}
                                    >
                                      {formatTime12h(b.start_time)} –{' '}
                                      {formatTime12h(b.end_time)}
                                    </p>
                                    <p
                                      className={`text-[11px] font-bold mt-0.5 leading-snug line-clamp-2 ${b.theme.titleText}`}
                                    >
                                      {b.eventTitle}
                                    </p>
                                    <p
                                      className={`text-[10px] font-semibold mt-0.5 ${b.theme.subText}`}
                                    >
                                      {b.departmentCode ||
                                        b.shortDepartmentName}
                                    </p>
                                  </button>
                                ))}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {viewMode === 'Month' && (
            <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
              <div className="min-w-[820px]">
                <div className="grid grid-cols-7 bg-[#EEF5F0] border-b border-[#D5E4DA] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                  {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(
                    (d) => (
                      <div
                        key={d}
                        className="py-3 px-3 border-r last:border-r-0 border-[#D5E4DA]"
                      >
                        {d}
                      </div>
                    )
                  )}
                </div>
                <div className="grid grid-cols-7 divide-x divide-y divide-gray-100 bg-white">
                  {monthGridDays.map((cell) => {
                    const cellEvents = monthBookings.filter(
                      (b) => b.normalizedDate === cell.iso
                    );
                    const isTodayCell = cell.iso === todayISO;
                    return (
                      <div
                        key={cell.iso}
                        onClick={() => {
                          setSelectedDateISO(cell.iso);
                          setViewMode('Day');
                        }}
                        className={`min-h-[120px] p-2.5 cursor-pointer hover:bg-[#F2F7F4]/80 transition-colors ${
                          cell.inMonth ? 'bg-white' : 'bg-[#FAFDFB]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span
                            className={`text-xs font-bold tabular-nums ${
                              cell.iso === selectedDateISO
                                ? 'px-2 py-0.5 rounded-lg bg-[#1D4B2C] text-white'
                                : isTodayCell
                                  ? 'px-2 py-0.5 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]'
                                  : cell.inMonth
                                    ? 'text-gray-800'
                                    : 'text-gray-300'
                            }`}
                          >
                            {cell.dayNum}
                          </span>
                          {cellEvents.length > 0 && (
                            <span className="text-[10px] font-semibold text-[#1D4B2C] tabular-nums">
                              {cellEvents.length}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 space-y-1">
                          {cellEvents.slice(0, 3).map((b) => (
                            <div
                              key={b.clearance_id}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedBooking(b);
                              }}
                              className={`px-2 py-1 rounded-lg border border-l-2 text-[10px] truncate transition-colors ${b.theme.cardBg} ${b.theme.border} ${b.theme.borderLeft} ${b.theme.titleText}`}
                            >
                              <span className="font-bold">{b.venueName}:</span>{' '}
                              {b.eventTitle}
                            </div>
                          ))}
                          {cellEvents.length > 3 && (
                            <p className="text-[10px] font-semibold text-[#1D4B2C] pl-1">
                              +{cellEvents.length - 3} more
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          <div className="pt-2 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-[11px]">
            <div className="flex flex-wrap items-center gap-2 text-gray-600 font-medium">
              <span className="font-medium text-gray-500 mr-1">
                Filter by department:
              </span>
              {DEPARTMENT_PALETTE.map((dept) => {
                const isSelected = selectedDeptKey === dept.key;
                return (
                  <button
                    key={dept.key}
                    type="button"
                    onClick={() =>
                      setSelectedDeptKey(isSelected ? 'ALL' : dept.key)
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#1D4B2C] text-white border-[#1D4B2C] shadow-2xs'
                        : 'bg-white text-gray-700 border-gray-200 hover:bg-[#F2F7F4] hover:border-[#C6DFCF]'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-xs ${dept.dot} ${
                        dept.key === 'sbhtm' ? 'border border-amber-400' : ''
                      }`}
                    />
                    <span className="font-semibold">{dept.code}</span>
                  </button>
                );
              })}
            </div>

            <span className="text-gray-500 font-medium shrink-0 tabular-nums">
              {activeCount} {activeCount === 1 ? 'booking' : 'bookings'} shown
            </span>
          </div>
        </section>
      </div>

      {/* BOOKING DETAILS MODAL */}
      {selectedBooking && (
        <div
          onClick={() => setSelectedBooking(null)}
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white border border-gray-200 shadow-xl overflow-hidden"
          >
            <div
              className={`px-6 py-4 border-b border-gray-100 flex items-start justify-between gap-3 ${selectedBooking.theme.cardBg}`}
            >
              <div>
                <span
                  className={`inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider ${selectedBooking.theme.titleText}`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${selectedBooking.theme.dot}`}
                  />
                  {selectedBooking.departmentCode ||
                    selectedBooking.departmentName}
                </span>
                <h3 className="text-base font-bold text-gray-900 mt-1">
                  {selectedBooking.eventTitle}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setSelectedBooking(null)}
                className="p-1.5 rounded-lg bg-white/80 text-gray-500 hover:text-gray-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-3.5 text-xs">
              <div className="flex items-center justify-between py-2 border-b border-gray-100">
                <span className="text-gray-400 font-medium">Venue</span>
                <span className="font-bold text-gray-900">
                  {selectedBooking.venueName}
                  {selectedBooking.venueCapacity
                    ? ` (Cap ${selectedBooking.venueCapacity})`
                    : ''}
                </span>
              </div>

              <div className="flex items-center justify-between py-2 border-b border-gray-100">
                <span className="text-gray-400 font-medium">Department</span>
                <span className="font-semibold text-gray-800 text-right">
                  {selectedBooking.departmentName}
                </span>
              </div>

              <div className="flex items-center justify-between py-2 border-b border-gray-100">
                <span className="text-gray-400 font-medium">Date</span>
                <span className="font-semibold text-gray-800 tabular-nums">
                  {formatLongDate(
                    parseLocalDate(selectedBooking.normalizedDate) || new Date()
                  )}
                </span>
              </div>

              <div className="flex items-center justify-between py-2 border-b border-gray-100">
                <span className="text-gray-400 font-medium">Time Slot</span>
                <span className="inline-flex items-center gap-1.5 font-mono font-bold text-[#1D4B2C] tabular-nums">
                  <Clock className="w-3.5 h-3.5" />
                  {formatTime12h(selectedBooking.start_time)} –{' '}
                  {formatTime12h(selectedBooking.end_time)}
                </span>
              </div>

              <div className="flex items-center justify-between py-2">
                <span className="text-gray-400 font-medium">Status</span>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] text-[10.5px] font-semibold">
                  <CheckCircle2 className="w-3 h-3" />
                  Approved · {selectedBooking.eventStatus}
                </span>
              </div>

              <div className="pt-3 border-t border-gray-100 flex justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedBooking(null)}
                  className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MANAGE VENUES MODAL */}
      {manageVenuesOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-gray-200 shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE8E0] bg-[#F7FAF8] flex items-center justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                  CAMPUS FACILITIES MASTERLIST
                </p>
                <h3 className="text-base font-bold text-gray-900 mt-0.5">
                  {venueActionMode === 'add'
                    ? 'Add New Venue'
                    : venueActionMode === 'edit' && activeVenue
                      ? `Edit Venue · #${activeVenue.venue_id}`
                      : venueActionMode === 'delete' && activeVenue
                        ? `Delete Venue · #${activeVenue.venue_id}`
                        : 'Manage Venues'}
                </h3>
              </div>

              <div className="flex items-center gap-2">
                {venueActionMode === 'list' ? (
                  <button
                    type="button"
                    onClick={openAddVenueTab}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Venue</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={returnToVenueList}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-[#F2F7F4] hover:text-[#1D4B2C] text-gray-700 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to List</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    returnToVenueList();
                    setManageVenuesOpen(false);
                  }}
                  className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-4">
              {venueFeedback && (
                <div
                  className={`p-3 rounded-xl border text-xs font-medium ${
                    venueFeedback.type === 'success'
                      ? 'bg-[#E1EFE6] border-[#C5D9CE] text-[#1D4B2C]'
                      : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  {venueFeedback.text}
                </div>
              )}

              {venueActionMode === 'list' && (
                <>
                  <div className="max-h-72 overflow-y-auto divide-y divide-gray-100 border border-gray-200/90 rounded-xl">
                    {venues.length === 0 ? (
                      <div className="px-4 py-8 text-center text-xs text-gray-400">
                        No campus venues yet. Click &ldquo;+ Add Venue&rdquo; above to create one.
                      </div>
                    ) : (
                      venues.map((v, idx) => (
                        <div
                          key={v.venue_id}
                          className={`px-4 py-3 flex items-center justify-between gap-3 text-xs hover:bg-[#F2F7F4]/80 transition-colors ${
                            idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-gray-900 truncate">
                              {v.venue_name}
                            </p>
                            <p className="text-[11px] font-mono text-gray-400 mt-0.5 tabular-nums">
                              Venue #{v.venue_id}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F2F7F4] text-[#1D4B2C] border border-[#DCE6DF] font-semibold tabular-nums">
                              <Users className="w-3.5 h-3.5" />
                              {v.max_capacity} pax
                            </span>

                            <button
                              type="button"
                              onClick={() => openEditVenueTab(v)}
                              title="Edit venue"
                              className="p-1.5 rounded-lg border border-gray-200 bg-white text-gray-600 hover:border-[#1D4B2C] hover:text-[#1D4B2C] transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => openDeleteVenueTab(v)}
                              title="Delete venue"
                              className="p-1.5 rounded-lg border border-gray-200 bg-white text-gray-600 hover:border-red-300 hover:bg-red-50 hover:text-red-600 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="flex items-center justify-end pt-2 border-t border-gray-100">
                    <button
                      type="button"
                      onClick={() => {
                        returnToVenueList();
                        setManageVenuesOpen(false);
                      }}
                      className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                </>
              )}

              {venueActionMode === 'add' && (
                <form onSubmit={handleAddVenue} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                        Venue / Room Name
                      </label>
                      <input
                        type="text"
                        required
                        autoFocus
                        value={newVenueName}
                        onChange={(e) => setNewVenueName(e.target.value)}
                        placeholder="e.g., AVR 3 or Gymnasium"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                        Max Capacity
                      </label>
                      <input
                        type="number"
                        min={1}
                        required
                        value={newVenueCapacity}
                        onChange={(e) => setNewVenueCapacity(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 tabular-nums focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
                    <button
                      type="button"
                      onClick={returnToVenueList}
                      className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={processingVenue}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{processingVenue ? 'Adding...' : 'Add Venue'}</span>
                    </button>
                  </div>
                </form>
              )}

              {venueActionMode === 'edit' && activeVenue && (
                <form onSubmit={handleUpdateVenue} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                        Venue / Room Name
                      </label>
                      <input
                        type="text"
                        required
                        autoFocus
                        value={editVenueName}
                        onChange={(e) => setEditVenueName(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                        Max Capacity
                      </label>
                      <input
                        type="number"
                        min={1}
                        required
                        value={editVenueCapacity}
                        onChange={(e) => setEditVenueCapacity(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 tabular-nums focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
                    <button
                      type="button"
                      onClick={returnToVenueList}
                      className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={processingVenue}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>
                        {processingVenue ? 'Saving...' : 'Save Changes'}
                      </span>
                    </button>
                  </div>
                </form>
              )}

              {venueActionMode === 'delete' && activeVenue && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-red-50/70 border border-red-200 flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-xs font-bold text-red-900">
                        Delete &ldquo;{activeVenue.venue_name}&rdquo;?
                      </p>
                      <p className="text-[11px] text-red-700 mt-0.5">
                        This permanently removes Venue #{activeVenue.venue_id} ({activeVenue.max_capacity} capacity) from the campus facilities masterlist.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
                    <button
                      type="button"
                      onClick={returnToVenueList}
                      disabled={processingVenue}
                      className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleDeleteVenue}
                      disabled={processingVenue}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        {processingVenue ? 'Deleting...' : 'Confirm Delete'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}