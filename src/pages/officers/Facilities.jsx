import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Eye,
  ChevronLeft,
  ChevronRight,
  Calendar,
  X,
  Clock,
  MapPin,
  Building2,
  CheckCircle2,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester'];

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
  border: 'border-[#C6DFCF]',
  titleText: 'text-[#1D4B2C]',
  subText: 'text-[#1D4B2C]/80',
};

const DAY_START_HOUR = 8;
const DAY_END_HOUR = 20;
const DAY_HOURS = Array.from(
  { length: DAY_END_HOUR - DAY_START_HOUR },
  (_, idx) => DAY_START_HOUR + idx
);
const ROW_HEIGHT_PX = 68;

function getDepartmentTheme(dept) {
  const code = String(dept?.department_code || '').trim().toLowerCase();
  const name = String(dept?.department_name || '').trim().toLowerCase();
  const haystack = `${code} ${name}`.trim();

  if (!haystack) return DEFAULT_FALLBACK_THEME;

  const matched = DEPARTMENT_PALETTE.find((entry) =>
    entry.match.some((term) => code === term || haystack.includes(term))
  );

  return matched || DEFAULT_FALLBACK_THEME;
}

function isSummerTerm(value = '') {
  return String(value || '').trim().toLowerCase() === 'summer';
}

const normalizeSchoolYear = (sy) =>
  String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();

const normalizeSemester = (sem = '') => {
  const clean = String(sem || '').trim();
  return isSummerTerm(clean) ? '' : clean;
};

const formatDisplaySY = (sy = '') => {
  const clean = normalizeSchoolYear(sy);
  return clean.includes('-') ? clean.replace('-', ' – ') : clean;
};

function getNumericAcademicYearId(row) {
  if (!row || typeof row !== 'object') return -Infinity;
  const rawId = row.academic_year_id ?? row.id ?? row.academicYearId;
  const num = Number(rawId);
  return Number.isFinite(num) ? num : -Infinity;
}

function extractAcademicYearRows(source) {
  if (!source || typeof source !== 'object') return [];
  const rawList = Array.isArray(source.academicYears)
    ? source.academicYears
    : Array.isArray(source.academic_years)
      ? source.academic_years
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

function formatTime12h(timeStr) {
  if (!timeStr) return 'Time TBA';
  const [hStr, mStr] = String(timeStr).split(':');
  const h = parseInt(hStr, 10);
  const m = (mStr || '00').slice(0, 2);
  if (Number.isNaN(h)) return timeStr;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${m} ${suffix}`;
}

function formatHourLabel(hour24) {
  const suffix = hour24 >= 12 ? 'PM' : 'AM';
  const h12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${h12} ${suffix}`;
}

function parseTimeToDecimalHours(timeStr) {
  if (!timeStr) return null;
  const [hStr, mStr] = String(timeStr).split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt((mStr || '0').slice(0, 2), 10);
  if (Number.isNaN(h)) return null;
  return h + (Number.isNaN(m) ? 0 : m / 60);
}

function formatDateShort(dateStr) {
  if (!dateStr) return 'Date TBA';
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const dt = y && m && d ? new Date(y, m - 1, d) : new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return String(dateStr);
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function parseLocalDate(isoStr) {
  if (!isoStr) return null;
  const [y, m, d] = String(isoStr).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  const dt = new Date(y, m - 1, d);
  dt.setHours(0, 0, 0, 0);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function toIsoDateLocal(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeClearanceStatus(status) {
  return String(status || '').trim().toLowerCase();
}

function matchesAcademicTerm(
  { schoolYear: rowSY, semester: rowSem },
  selectedSY,
  selectedSem
) {
  const targetSY = normalizeSchoolYear(selectedSY);
  const targetSem = normalizeSemester(selectedSem);

  if (!targetSY && !targetSem) return true;

  const cleanRowSY = normalizeSchoolYear(rowSY);
  const cleanRowSem = normalizeSemester(rowSem);

  if (targetSY && cleanRowSY !== targetSY) {
    return false;
  }

  if (
    targetSem &&
    cleanRowSem &&
    cleanRowSem.toLowerCase() !== targetSem.toLowerCase()
  ) {
    return false;
  }

  return true;
}

function bookingMatchesVenue(booking, venue) {
  const venueObj = Array.isArray(booking.venues)
    ? booking.venues[0]
    : booking.venues;
  const bookingVenueId = String(
    booking.venue_id ?? venueObj?.venue_id ?? ''
  );
  const bookingVenueName = String(venueObj?.venue_name ?? '')
    .trim()
    .toLowerCase();

  return (
    (bookingVenueId && bookingVenueId === String(venue.venue_id)) ||
    (bookingVenueName &&
      bookingVenueName ===
        String(venue.venue_name || '')
          .trim()
          .toLowerCase())
  );
}

function layoutDayBookings(bookings) {
  const normalized = bookings
    .map((b, index) => {
      const rawStart = parseTimeToDecimalHours(b.start_time) ?? DAY_START_HOUR;
      const rawEnd =
        parseTimeToDecimalHours(b.end_time) ??
        Math.min(DAY_END_HOUR, rawStart + 1);
      const start = Math.max(
        DAY_START_HOUR,
        Math.min(DAY_END_HOUR - 0.5, rawStart)
      );
      const end = Math.min(DAY_END_HOUR, Math.max(start + 0.75, rawEnd));
      return { booking: b, start, end, order: index };
    })
    .sort((a, b) => a.start - b.start || a.end - b.end || a.order - b.order);

  const clusters = [];
  let activeCluster = [];
  let clusterMaxEnd = -1;

  normalized.forEach((item) => {
    if (activeCluster.length === 0 || item.start < clusterMaxEnd) {
      activeCluster.push(item);
      clusterMaxEnd = Math.max(clusterMaxEnd, item.end);
    } else {
      clusters.push(activeCluster);
      activeCluster = [item];
      clusterMaxEnd = item.end;
    }
  });
  if (activeCluster.length > 0) {
    clusters.push(activeCluster);
  }

  const placed = [];
  clusters.forEach((cluster) => {
    const columnEndTimes = [];
    const clusterPlaced = [];

    cluster.forEach((item) => {
      let colIndex = columnEndTimes.findIndex((endTime) => endTime <= item.start);
      if (colIndex === -1) {
        colIndex = columnEndTimes.length;
        columnEndTimes.push(item.end);
      } else {
        columnEndTimes[colIndex] = item.end;
      }
      clusterPlaced.push({ ...item, colIndex });
    });

    const totalCols = Math.max(1, columnEndTimes.length);
    clusterPlaced.forEach((item) => {
      const topPx = (item.start - DAY_START_HOUR) * ROW_HEIGHT_PX + 3;
      const heightPx = Math.max(50, (item.end - item.start) * ROW_HEIGHT_PX - 6);
      placed.push({
        booking: item.booking,
        colIndex: item.colIndex,
        totalCols,
        topPx,
        heightPx,
      });
    });
  });

  return placed;
}

export default function Facilities() {
  const { profile } = useAuth();
  const userSelectedSemRef = useRef(false);
  const userNavigatedDateRef = useRef(false);

  const officerAssignedSY = useMemo(
    () => normalizeSchoolYear(profile?.school_year || ''),
    [profile?.school_year]
  );

  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [academicYearRows, setAcademicYearRows] = useState([]);
  const [lastAcademicYearRow, setLastAcademicYearRow] = useState(null);
  const [activeAcademicYear, setActiveAcademicYear] = useState('');
  const [hasActiveAcademicYear, setHasActiveAcademicYear] = useState(false);
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);
  const [termsLoaded, setTermsLoaded] = useState(false);

  const [venues, setVenues] = useState([]);
  const [campusClearances, setCampusClearances] = useState([]);
  const [loadingData, setLoadingData] = useState(true);
  const [errorBanner, setErrorBanner] = useState('');

  const [viewMode, setViewMode] = useState('Week');
  const [selectedDateISO, setSelectedDateISO] = useState(() =>
    toIsoDateLocal(new Date())
  );
  const [scheduleVenueFilter, setScheduleVenueFilter] = useState('all');
  const [activeEventModal, setActiveEventModal] = useState(null);

  const departmentName =
    profile?.departments?.department_name || 'Department Workspace';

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

  const applyAcademicYearRows = useCallback(
    (rows) => {
      if (!Array.isArray(rows) || rows.length === 0) return;

      setAcademicYearRows(rows);

      const matchedOfficerRow = officerAssignedSY
        ? rows.find(
            (row) =>
              normalizeSchoolYear(row?.school_year ?? row?.schoolYear) ===
              officerAssignedSY
          ) || null
        : null;

      const targetRow = matchedOfficerRow || pickLastAcademicYearRow(rows);
      const activeAyRow =
        rows.find((r) => Boolean(r?.is_active) && !r?.closed_at) || null;

      const resolvedActiveSY = normalizeSchoolYear(
        activeAyRow?.school_year || activeAyRow?.schoolYear || ''
      );

      const resolvedTargetSY = normalizeSchoolYear(
        officerAssignedSY ||
          targetRow?.school_year ||
          targetRow?.schoolYear ||
          resolvedActiveSY
      );

      const resolvedTargetSem = normalizeSemester(
        targetRow?.active_semester ||
          targetRow?.semester ||
          activeAyRow?.active_semester ||
          activeAyRow?.semester ||
          ''
      );

      setLastAcademicYearRow(targetRow);
      if (resolvedActiveSY) {
        setHasActiveAcademicYear(true);
        setActiveAcademicYear(resolvedActiveSY);
      }
      if (resolvedTargetSY) {
        setSchoolYear(resolvedTargetSY);
      }
      if (!userSelectedSemRef.current && resolvedTargetSem) {
        setSemester(resolvedTargetSem);
      }
    },
    [officerAssignedSY]
  );

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    userNavigatedDateRef.current = false;
    setSemester(normalizeSemester(val));
    setErrorBanner('');
  }, []);

  const activeTermLabel = useMemo(() => {
    const syLabel = activeSchoolYear
      ? formatDisplaySY(activeSchoolYear)
      : 'All Academic Years';
    const semLabel = semester || 'All Semesters';
    return `${semLabel} (${syLabel})`;
  }, [activeSchoolYear, semester]);

  useEffect(() => {
    let active = true;

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId: profile?.department_id ?? 0,
          department_id: profile?.department_id ?? 0,
          includeAllAcademicYears: true,
        });
        const termData =
          res && !Array.isArray(res) && res.data && !res.academicYears
            ? res.data
            : res || {};

        if (!active) return;

        const rows = extractAcademicYearRows(termData);
        const isTermActive =
          termData?.termDeactivated !== true &&
          termData?.hasActiveTerm !== false &&
          Boolean(
            rows.some((r) => Boolean(r?.is_active) && !r?.closed_at) ||
              termData?.isActive === true ||
              termData?.is_active === true ||
              (termData?.hasActiveTerm === true &&
                (termData.activeSchoolYear || termData.active_school_year))
          );

        const activeAyRow =
          rows.find((r) => Boolean(r?.is_active) && !r?.closed_at) || null;
        const resolvedActiveSY = isTermActive
          ? normalizeSchoolYear(
              activeAyRow?.school_year ||
                termData.activeSchoolYear ||
                termData.active_school_year ||
                ''
            )
          : '';

        const confirmedActive = Boolean(isTermActive && resolvedActiveSY);
        setHasActiveAcademicYear(confirmedActive);
        setActiveAcademicYear(confirmedActive ? resolvedActiveSY : '');

        if (rows.length > 0) {
          applyAcademicYearRows(rows);
        } else {
          const fallbackYears = Array.isArray(termData.schoolYears)
            ? termData.schoolYears.map(normalizeSchoolYear).filter(Boolean)
            : [];
          const fallbackSY = normalizeSchoolYear(
            officerAssignedSY ||
              (fallbackYears.length > 0
                ? fallbackYears[fallbackYears.length - 1]
                : '') ||
              resolvedActiveSY
          );
          if (fallbackSY) {
            setSchoolYear(fallbackSY);
          }
        }

        const sems = Array.isArray(termData.semesters)
          ? termData.semesters.map(normalizeSemester).filter(Boolean)
          : [];
        if (sems.length > 0) {
          setSemesterOptions(
            Array.from(new Set([...DEFAULT_SEMESTERS, ...sems]))
          );
        }
      } catch {
        if (!active) return;
        setHasActiveAcademicYear(false);
        setActiveAcademicYear('');
        const shared = readSharedSchoolYears();
        setSchoolYear(
          officerAssignedSY ||
            (shared.length > 0 ? shared[shared.length - 1] : '')
        );
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicTerms();
    return () => {
      active = false;
    };
  }, [profile?.department_id, officerAssignedSY, applyAcademicYearRows]);

  const approvedClearances = useMemo(
    () =>
      campusClearances.filter((c) => {
        if (normalizeClearanceStatus(c.clearance_status) !== 'approved') {
          return false;
        }
        const evt = Array.isArray(c.events) ? c.events[0] : c.events;
        if (
          String(evt?.event_status || '')
            .trim()
            .toLowerCase() === 'cancelled'
        ) {
          return false;
        }
        return matchesAcademicTerm(
          {
            schoolYear: evt?.school_year ?? c.school_year,
            semester: evt?.semester ?? c.semester,
          },
          activeSchoolYear,
          semester
        );
      }),
    [campusClearances, activeSchoolYear, semester]
  );

  const scheduleVenues = useMemo(() => {
    const byId = new Map();

    venues.forEach((v) => {
      const key = String(v.venue_id ?? v.venue_name);
      byId.set(key, {
        ...v,
        is_active: v.is_active !== false,
      });
    });

    approvedClearances.forEach((c) => {
      const venueObj = Array.isArray(c.venues) ? c.venues[0] : c.venues;
      const venueId = c.venue_id ?? venueObj?.venue_id ?? venueObj?.venue_name;
      if (!venueId) return;

      const key = String(venueId);
      if (!byId.has(key)) {
        byId.set(key, {
          venue_id: venueId,
          venue_name: venueObj?.venue_name || `Venue #${venueId}`,
          max_capacity: venueObj?.max_capacity ?? null,
          is_active: true,
        });
      }
    });

    return Array.from(byId.values());
  }, [venues, approvedClearances]);

  const combinedSemesterOptions = useMemo(() => {
    const rowSems = academicYearRows
      .map((row) =>
        normalizeSemester(row?.active_semester || row?.semester || '')
      )
      .filter(Boolean);

    return Array.from(
      new Set([
        ...DEFAULT_SEMESTERS,
        ...(lastRowSemester ? [lastRowSemester] : []),
        ...semesterOptions,
        ...rowSems,
      ])
    );
  }, [academicYearRows, semesterOptions, lastRowSemester]);

  const selectedDateObj = useMemo(
    () => parseLocalDate(selectedDateISO) || new Date(),
    [selectedDateISO]
  );

  const todayISO = useMemo(() => toIsoDateLocal(new Date()), []);
  const isViewingToday = selectedDateISO === todayISO;

  const stepDate = (direction) => {
    userNavigatedDateRef.current = true;
    const next = new Date(selectedDateObj);
    if (viewMode === 'Day') {
      next.setDate(next.getDate() + direction);
    } else if (viewMode === 'Week') {
      next.setDate(next.getDate() + direction * 7);
    } else {
      next.setMonth(next.getMonth() + direction);
    }
    setSelectedDateISO(toIsoDateLocal(next));
  };

  const weekDays = useMemo(() => {
    const current = new Date(selectedDateObj);
    const dayOfWeek = current.getDay();
    const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(current);
    monday.setDate(current.getDate() + diffToMon);

    const dayLabels = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
    return dayLabels.map((label, idx) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + idx);
      return {
        iso: toIsoDateLocal(d),
        headerLabel: `${label} ${d.getDate()}`,
        dateObj: d,
      };
    });
  }, [selectedDateObj]);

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
        iso: toIsoDateLocal(d),
        dayNum: d.getDate(),
        inMonth: d.getMonth() === month,
        dateObj: d,
      };
    });
  }, [selectedDateObj]);

  useEffect(() => {
    if (userNavigatedDateRef.current || approvedClearances.length === 0) return;

    const matchingVenueClearances = approvedClearances.filter((c) => {
      if (!/^\d{4}-\d{2}-\d{2}/.test(String(c.event_date || ''))) return false;
      if (scheduleVenueFilter === 'all') return true;
      return String(c.venue_id) === String(scheduleVenueFilter);
    });

    if (matchingVenueClearances.length === 0) return;

    const visibleSet = new Set(
      viewMode === 'Day'
        ? [selectedDateISO]
        : viewMode === 'Week'
          ? weekDays.map((d) => d.iso)
          : monthGridDays.map((d) => d.iso)
    );

    const hasBookingInView = matchingVenueClearances.some((c) =>
      visibleSet.has(String(c.event_date || '').slice(0, 10))
    );

    if (!hasBookingInView && matchingVenueClearances[0]?.event_date) {
      setSelectedDateISO(
        String(matchingVenueClearances[0].event_date).slice(0, 10)
      );
    }
  }, [
    approvedClearances,
    viewMode,
    selectedDateISO,
    weekDays,
    monthGridDays,
    scheduleVenueFilter,
  ]);

  const dateRangeLabel = useMemo(() => {
    if (viewMode === 'Day') {
      return selectedDateObj.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    }
    if (viewMode === 'Month') {
      return selectedDateObj.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
      });
    }
    const mon = weekDays[0]?.dateObj;
    const sun = weekDays[6]?.dateObj;
    if (!mon || !sun) return '';
    const monMonth = mon.toLocaleDateString('en-US', { month: 'short' });
    const sunMonth = sun.toLocaleDateString('en-US', { month: 'short' });
    if (monMonth === sunMonth) {
      return `${monMonth} ${mon.getDate()} – ${sun.getDate()}, ${sun.getFullYear()}`;
    }
    return `${monMonth} ${mon.getDate()} – ${sunMonth} ${sun.getDate()}, ${sun.getFullYear()}`;
  }, [viewMode, selectedDateObj, weekDays]);

  const fetchFacilitySchedule = useCallback(async () => {
    if (!profile?.department_id) return;
    setLoadingData(true);
    setErrorBanner('');

    try {
      const response = await callProxy('getFacilityScheduleAndRequests', {
        departmentId: profile.department_id,
        campusWide: true,
      });

      const payload =
        response &&
        !Array.isArray(response) &&
        response.data &&
        !response.venues &&
        !response.clearances
          ? response.data
          : response || {};

      const rows = extractAcademicYearRows(payload);
      if (rows.length > 0) {
        applyAcademicYearRows(rows);
      }

      setVenues(Array.isArray(payload.venues) ? payload.venues : []);

      const allRows = Array.isArray(payload.clearances)
        ? payload.clearances
        : Array.isArray(payload.allClearances)
          ? payload.allClearances
          : Array.isArray(payload.campusClearances)
            ? payload.campusClearances
            : [];
      setCampusClearances(allRows);
    } catch (err) {
      setErrorBanner(
        `Failed to load facility schedule: ${err?.message || 'Unknown error'}`
      );
    } finally {
      setLoadingData(false);
    }
  }, [profile?.department_id, applyAcademicYearRows]);

  useEffect(() => {
    if (!termsLoaded) return;
    fetchFacilitySchedule();
  }, [termsLoaded, fetchFacilitySchedule]);

  const displayedScheduleVenues = useMemo(() => {
    if (scheduleVenueFilter === 'all') return scheduleVenues;
    return scheduleVenues.filter(
      (v) => String(v.venue_id) === String(scheduleVenueFilter)
    );
  }, [scheduleVenues, scheduleVenueFilter]);

  const monthFilteredBookings = useMemo(() => {
    const monthSet = new Set(monthGridDays.map((d) => d.iso));
    return approvedClearances.filter((c) => {
      const dateStr = String(c.event_date || '').slice(0, 10);
      if (!monthSet.has(dateStr)) return false;
      if (scheduleVenueFilter === 'all') return true;
      return String(c.venue_id) === String(scheduleVenueFilter);
    });
  }, [approvedClearances, monthGridDays, scheduleVenueFilter]);

  const handleOpenPlottedEvent = (booking, fallbackVenue = null) => {
    const evt = Array.isArray(booking.events)
      ? booking.events[0]
      : booking.events;
    const venueObj = Array.isArray(booking.venues)
      ? booking.venues[0]
      : booking.venues;
    const dept = Array.isArray(evt?.departments)
      ? evt.departments[0]
      : evt?.departments;
    const theme = getDepartmentTheme(dept);

    const placeName =
      venueObj?.venue_name ||
      fallbackVenue?.venue_name ||
      (evt?.modality === 'Online' ? 'Online' : 'Campus Facility');

    const deptLabel = dept?.department_name
      ? dept.department_code
        ? `${dept.department_name} (${dept.department_code})`
        : dept.department_name
      : theme.code;

    setActiveEventModal({
      eventId: evt?.event_id || booking.event_id,
      title: evt?.title || booking.event_id || 'Approved Event',
      description: evt?.description || '',
      place: placeName,
      maxCapacity: venueObj?.max_capacity ?? fallbackVenue?.max_capacity ?? null,
      dateLabel: formatDateShort(booking.event_date),
      timeLabel: `${formatTime12h(booking.start_time)} – ${formatTime12h(
        booking.end_time
      )}`,
      department: deptLabel,
      theme,
    });
  };

  const headerSelectors = (
    <div className="flex items-center gap-5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-3.5 py-1.5">
      <div>
        <span className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          ACADEMIC YEAR
        </span>
        <div
          id="facilities-sy-display"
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
          htmlFor="facilities-sem-select"
          className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
        >
          SEMESTER
        </label>
        <select
          id="facilities-sem-select"
          value={semester}
          onChange={(e) => handleSemesterChange(e.target.value)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
        >
          <option value="">All Semesters</option>
          {combinedSemesterOptions.map((sem) => (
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
        <div className="rounded-2xl border border-[#DCE8E0] bg-gradient-to-r from-[#F7FAF8] via-white to-white p-5 sm:p-6 shadow-2xs">
          <div className="inline-flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-[#1D4B2C]" />
            <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
              {departmentName}
            </p>
          </div>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
            Facility Schedule
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            Viewable calendar of approved events across all departments for{' '}
            <span className="font-semibold text-gray-700">
              {activeTermLabel}
            </span>
            . Switch between Day, Week, or Month views and click any plotted event to view its full details.
          </p>
        </div>

        {errorBanner && (
          <div className="p-3.5 rounded-xl border border-red-200 bg-red-50 text-xs font-medium text-red-700">
            {errorBanner}
          </div>
        )}

        {/* VIEWABLE COLOR-CODED CALENDAR (DAY / WEEK / MONTH) */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-gray-100">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Approved Events Calendar
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Color-coded by organizing department. Select a plotted event block to inspect event details.
              </p>
            </div>

            <div className="flex items-center gap-2.5 self-start sm:self-auto">
              <div className="inline-flex items-center rounded-xl border border-gray-200 bg-[#FAFDFB] p-1">
                {['Day', 'Week', 'Month'].map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setViewMode(mode)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      viewMode === mode
                        ? 'bg-[#1D4B2C] text-white shadow-2xs'
                        : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100/70'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>

              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F2F7F4] border border-[#DCE8E0] text-[11px] font-semibold text-[#1D4B2C] shrink-0">
                <Eye className="w-3 h-3" />
                <span>View only</span>
              </span>
            </div>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label
                  htmlFor="facilities-venue-select"
                  className="block text-[11px] font-semibold text-gray-700 mb-1.5"
                >
                  Venue
                </label>
                <select
                  id="facilities-venue-select"
                  value={scheduleVenueFilter}
                  onChange={(e) => {
                    userNavigatedDateRef.current = false;
                    setScheduleVenueFilter(e.target.value);
                  }}
                  className="px-3.5 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] text-xs font-semibold text-gray-800 focus:bg-white focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 cursor-pointer"
                >
                  <option value="all">
                    All facilities (
                    {scheduleVenues.filter((v) => v.is_active).length})
                  </option>
                  {scheduleVenues.map((v) => (
                    <option key={v.venue_id} value={v.venue_id}>
                      {v.venue_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="facilities-date-picker"
                  className="block text-[11px] font-semibold text-gray-700 mb-1.5"
                >
                  {viewMode === 'Day'
                    ? 'Selected date'
                    : viewMode === 'Week'
                      ? 'Date range'
                      : 'Active month'}
                </label>
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] text-xs font-semibold text-gray-800">
                  <Calendar className="w-3.5 h-3.5 text-[#1D4B2C]/80 shrink-0" />
                  <span>{dateRangeLabel}</span>
                  <input
                    id="facilities-date-picker"
                    type="date"
                    value={selectedDateISO}
                    onChange={(e) => {
                      if (!e.target.value) return;
                      userNavigatedDateRef.current = true;
                      setSelectedDateISO(e.target.value);
                    }}
                    aria-label="Jump to date"
                    className="w-5 bg-transparent text-xs text-transparent focus:outline-none cursor-pointer"
                  />
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => stepDate(-1)}
                  className="p-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#1D4B2C] text-[#1D4B2C] transition-colors cursor-pointer"
                  aria-label={`Previous ${viewMode.toLowerCase()}`}
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    userNavigatedDateRef.current = true;
                    setSelectedDateISO(todayISO);
                  }}
                  className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    isViewingToday
                      ? 'border-[#C6DFCF] bg-[#E1EFE6] text-[#1D4B2C]'
                      : 'border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#1D4B2C] text-gray-700'
                  }`}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => stepDate(1)}
                  className="p-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#1D4B2C] text-[#1D4B2C] transition-colors cursor-pointer"
                  aria-label={`Next ${viewMode.toLowerCase()}`}
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3 flex-wrap text-[11px] font-medium text-gray-600">
              {DEPARTMENT_PALETTE.map((deptTheme) => (
                <span
                  key={deptTheme.key}
                  className="inline-flex items-center gap-1.5"
                >
                  <span
                    className={`w-2.5 h-2.5 rounded-xs ${deptTheme.dot} ring-1 ring-black/15`}
                  />
                  <span>{deptTheme.code}</span>
                </span>
              ))}
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-gray-400" />
                <span>Unavailable</span>
              </span>
            </div>
          </div>

          {/* VIEW 1: DAY VIEW */}
          {viewMode === 'Day' && (
            <div className="overflow-x-auto border border-gray-200/90 rounded-xl">
              {loadingData ? (
                <div className="py-12 text-center text-xs text-gray-400">
                  Loading day schedule...
                </div>
              ) : displayedScheduleVenues.length === 0 ? (
                <div className="py-12 text-center text-xs text-gray-400">
                  No campus venues found.
                </div>
              ) : (
                <div
                  className="grid bg-white"
                  style={{
                    minWidth: `${Math.max(
                      840,
                      92 + displayedScheduleVenues.length * 220
                    )}px`,
                    gridTemplateColumns: `92px repeat(${displayedScheduleVenues.length}, minmax(220px, 1fr))`,
                  }}
                >
                  <div className="py-3.5 px-3 bg-[#FAFDFB] border-b border-r border-gray-100 text-[10px] font-bold uppercase tracking-wider text-gray-400 flex items-center">
                    TIME
                  </div>
                  {displayedScheduleVenues.map((venue) => (
                    <div
                      key={venue.venue_id}
                      className="py-3.5 px-3.5 bg-[#FAFDFB] border-b border-r last:border-r-0 border-gray-100"
                    >
                      <p className="text-xs font-bold text-gray-900 truncate">
                        {venue.venue_name}
                      </p>
                      <p className="text-[11px] text-gray-400 mt-0.5 tabular-nums">
                        {typeof venue.max_capacity === 'number'
                          ? `${venue.max_capacity} seats · `
                          : ''}
                        {venue.is_active ? 'Active' : 'Unavailable'}
                      </p>
                    </div>
                  ))}

                  <div className="border-r border-gray-100 bg-[#FAFDFB]/50">
                    {DAY_HOURS.map((hour) => (
                      <div
                        key={hour}
                        style={{ height: `${ROW_HEIGHT_PX}px` }}
                        className="px-3 pt-2 border-b last:border-b-0 border-gray-100 text-[11px] font-semibold text-gray-400 tabular-nums"
                      >
                        {formatHourLabel(hour)}
                      </div>
                    ))}
                  </div>

                  {displayedScheduleVenues.map((venue) => {
                    const venueDayBookings = approvedClearances.filter(
                      (c) =>
                        bookingMatchesVenue(c, venue) &&
                        String(c.event_date || '').slice(0, 10) ===
                          selectedDateISO
                    );
                    const laidOutEvents = layoutDayBookings(venueDayBookings);

                    return (
                      <div
                        key={venue.venue_id}
                        style={{
                          height: `${DAY_HOURS.length * ROW_HEIGHT_PX}px`,
                        }}
                        className="relative border-r last:border-r-0 border-gray-100"
                      >
                        {DAY_HOURS.map((hour) => (
                          <div
                            key={hour}
                            style={{ height: `${ROW_HEIGHT_PX}px` }}
                            className="border-b last:border-b-0 border-gray-100/80"
                          />
                        ))}

                        {!venue.is_active ? (
                          <div className="absolute inset-2 rounded-xl bg-gray-100/90 flex items-center justify-center text-xs font-medium text-gray-500">
                            Unavailable
                          </div>
                        ) : laidOutEvents.length === 0 ? (
                          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                            <span className="text-[11px] text-gray-300">
                              No approved events
                            </span>
                          </div>
                        ) : (
                          laidOutEvents.map(
                            ({
                              booking: b,
                              colIndex,
                              totalCols,
                              topPx,
                              heightPx,
                            }) => {
                              const evt = Array.isArray(b.events)
                                ? b.events[0]
                                : b.events;
                              const dept = Array.isArray(evt?.departments)
                                ? evt.departments[0]
                                : evt?.departments;
                              const theme = getDepartmentTheme(dept);
                              const deptLabel =
                                dept?.department_code ||
                                (theme.key !== 'default' ? theme.code : '');

                              const widthPct = 100 / totalCols;
                              const leftPct = colIndex * widthPct;

                              return (
                                <button
                                  key={b.clearance_id}
                                  type="button"
                                  onClick={() =>
                                    handleOpenPlottedEvent(b, venue)
                                  }
                                  style={{
                                    top: `${topPx}px`,
                                    height: `${heightPx}px`,
                                    left: `calc(${leftPct}% + 4px)`,
                                    width: `calc(${widthPct}% - 8px)`,
                                  }}
                                  className={`absolute text-left p-2 rounded-xl border border-l-4 shadow-2xs overflow-hidden transition-colors cursor-pointer ${theme.cardBg} ${theme.border} ${theme.borderLeft}`}
                                >
                                  <p
                                    className={`text-[10px] font-bold tabular-nums truncate ${theme.subText}`}
                                  >
                                    {formatTime12h(b.start_time)} –{' '}
                                    {formatTime12h(b.end_time)}
                                  </p>
                                  <p
                                    className={`text-[11px] font-bold mt-0.5 leading-snug line-clamp-2 ${theme.titleText}`}
                                  >
                                    {evt?.title || b.event_id}
                                    {deptLabel ? ` · ${deptLabel}` : ''}
                                  </p>
                                </button>
                              );
                            }
                          )
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* VIEW 2: WEEK VIEW */}
          {viewMode === 'Week' && (
            <div className="overflow-x-auto border border-gray-200/90 rounded-xl">
              <table className="w-full text-left border-collapse min-w-[1040px]">
                <thead>
                  <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                    <th className="py-3.5 px-4 w-48 border-r border-gray-100">
                      CAMPUS VENUE
                    </th>
                    {weekDays.map((day) => (
                      <th
                        key={day.iso}
                        className={`py-3.5 px-3 border-r last:border-r-0 border-gray-100 ${
                          day.iso === todayISO
                            ? 'text-[#1D4B2C] bg-[#F2F7F4]/70'
                            : ''
                        }`}
                      >
                        {day.headerLabel}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {loadingData ? (
                    <tr>
                      <td
                        colSpan="8"
                        className="py-10 text-center text-gray-400"
                      >
                        Loading approved events calendar...
                      </td>
                    </tr>
                  ) : displayedScheduleVenues.length === 0 ? (
                    <tr>
                      <td
                        colSpan="8"
                        className="py-10 text-center text-gray-400"
                      >
                        No campus venues found.
                      </td>
                    </tr>
                  ) : (
                    displayedScheduleVenues.map((venue, idx) => (
                      <tr
                        key={venue.venue_id}
                        className={`${
                          idx % 2 === 1 ? 'bg-[#FAFDFB]/60' : 'bg-white'
                        } align-top`}
                      >
                        <td className="py-4 px-4 border-r border-gray-100 bg-white">
                          <p className="font-bold text-gray-900">
                            {venue.venue_name}
                          </p>
                          <p className="text-[11px] text-gray-400 mt-0.5 tabular-nums">
                            {typeof venue.max_capacity === 'number'
                              ? `${venue.max_capacity} seats · `
                              : ''}
                            {venue.is_active ? 'Active' : 'Unavailable'}
                          </p>
                        </td>

                        {weekDays.map((day) => {
                          if (!venue.is_active) {
                            return (
                              <td
                                key={day.iso}
                                className="p-2.5 border-r last:border-r-0 border-gray-100"
                              >
                                <div className="p-2.5 rounded-xl bg-gray-100 text-gray-500">
                                  <p className="text-[10px] font-bold">
                                    All day
                                  </p>
                                  <p className="text-[11px] font-medium mt-0.5">
                                    Unavailable
                                  </p>
                                </div>
                              </td>
                            );
                          }

                          const cellBookings = approvedClearances.filter(
                            (c) =>
                              bookingMatchesVenue(c, venue) &&
                              String(c.event_date || '').slice(0, 10) ===
                                day.iso
                          );

                          return (
                            <td
                              key={day.iso}
                              className="p-2.5 border-r last:border-r-0 border-gray-100 align-top"
                            >
                              {cellBookings.length === 0 ? (
                                <span className="text-[11px] text-gray-300 px-2">
                                  No events
                                </span>
                              ) : (
                                <div className="space-y-2">
                                  {cellBookings.map((b) => {
                                    const evt = Array.isArray(b.events)
                                      ? b.events[0]
                                      : b.events;
                                    const dept = Array.isArray(evt?.departments)
                                      ? evt.departments[0]
                                      : evt?.departments;
                                    const theme = getDepartmentTheme(dept);
                                    const deptLabel =
                                      dept?.department_code ||
                                      (theme.key !== 'default'
                                        ? theme.code
                                        : '');

                                    return (
                                      <button
                                        key={b.clearance_id}
                                        type="button"
                                        onClick={() =>
                                          handleOpenPlottedEvent(b, venue)
                                        }
                                        className={`w-full text-left p-2.5 rounded-xl border border-l-4 transition-colors cursor-pointer ${theme.cardBg} ${theme.border} ${theme.borderLeft}`}
                                      >
                                        <p
                                          className={`text-[10px] font-bold tabular-nums truncate ${theme.subText}`}
                                        >
                                          {formatTime12h(b.start_time)} –{' '}
                                          {formatTime12h(b.end_time)}
                                        </p>
                                        <p
                                          className={`text-[11px] font-bold mt-0.5 leading-snug line-clamp-2 ${theme.titleText}`}
                                        >
                                          {evt?.title || b.event_id}
                                          {deptLabel ? ` · ${deptLabel}` : ''}
                                        </p>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* VIEW 3: MONTH VIEW */}
          {viewMode === 'Month' && (
            <div className="overflow-x-auto border border-gray-200/90 rounded-xl">
              {loadingData ? (
                <div className="py-12 text-center text-xs text-gray-400">
                  Loading monthly calendar...
                </div>
              ) : (
                <div className="min-w-[910px]">
                  <div className="grid grid-cols-7 bg-[#FAFDFB] border-b border-gray-100 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                    {['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map(
                      (dayName) => (
                        <div
                          key={dayName}
                          className="py-3 px-3 border-r last:border-r-0 border-gray-100"
                        >
                          {dayName}
                        </div>
                      )
                    )}
                  </div>

                  <div className="grid grid-cols-7 divide-x divide-y divide-gray-100">
                    {monthGridDays.map((cell) => {
                      const dayEvents = monthFilteredBookings.filter(
                        (b) =>
                          String(b.event_date || '').slice(0, 10) === cell.iso
                      );
                      const isTodayCell = cell.iso === todayISO;
                      const maxChips = 3;
                      const visibleChips = dayEvents.slice(0, maxChips);
                      const overflowCount = dayEvents.length - maxChips;

                      return (
                        <div
                          key={cell.iso}
                          className={`min-h-[132px] p-2.5 flex flex-col gap-1.5 overflow-hidden ${
                            cell.inMonth ? 'bg-white' : 'bg-[#FAFDFB]/80'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 shrink-0">
                            <span
                              className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold tabular-nums ${
                                isTodayCell
                                  ? 'bg-[#1D4B2C] text-white'
                                  : cell.inMonth
                                    ? 'text-gray-800'
                                    : 'text-gray-400'
                              }`}
                            >
                              {cell.dayNum}
                            </span>
                            {dayEvents.length > 0 && (
                              <span className="text-[10px] font-semibold text-gray-400 shrink-0">
                                {dayEvents.length}{' '}
                                {dayEvents.length === 1 ? 'event' : 'events'}
                              </span>
                            )}
                          </div>

                          <div className="space-y-1 min-w-0">
                            {visibleChips.map((b) => {
                              const evt = Array.isArray(b.events)
                                ? b.events[0]
                                : b.events;
                              const venueObj = Array.isArray(b.venues)
                                ? b.venues[0]
                                : b.venues;
                              const dept = Array.isArray(evt?.departments)
                                ? evt.departments[0]
                                : evt?.departments;
                              const theme = getDepartmentTheme(dept);
                              const deptLabel =
                                dept?.department_code ||
                                (theme.key !== 'default' ? theme.code : '');

                              return (
                                <button
                                  key={b.clearance_id}
                                  type="button"
                                  onClick={() => handleOpenPlottedEvent(b)}
                                  className={`w-full text-left px-2 py-1 rounded-lg border border-l-4 transition-colors cursor-pointer min-w-0 ${theme.cardBg} ${theme.border} ${theme.borderLeft}`}
                                >
                                  <p
                                    className={`text-[10px] font-bold truncate ${theme.titleText}`}
                                  >
                                    {evt?.title || b.event_id}
                                  </p>
                                  <p
                                    className={`text-[9px] font-medium truncate ${theme.subText}`}
                                  >
                                    {formatTime12h(b.start_time)}
                                    {venueObj?.venue_name
                                      ? ` · ${venueObj.venue_name}`
                                      : ''}
                                    {deptLabel ? ` (${deptLabel})` : ''}
                                  </p>
                                </button>
                              );
                            })}

                            {overflowCount > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  userNavigatedDateRef.current = true;
                                  setSelectedDateISO(cell.iso);
                                  setViewMode('Day');
                                }}
                                className="w-full text-left px-2 py-1 rounded-lg bg-[#F7FAF8] hover:bg-[#E1EFE6]/70 border border-[#DCE8E0] text-[10px] font-semibold text-[#1D4B2C] transition-colors cursor-pointer"
                              >
                                +{overflowCount} more · View day
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-gray-400">
            <span>
              Times shown in Philippine Time (UTC+8). Click any plotted event to view full details.
            </span>
            <span>
              View only · {viewMode} view · Approved events across all departments
            </span>
          </div>
        </section>
      </div>

      {/* PLOTTED EVENT DETAILS MODAL */}
      {activeEventModal && (
        <div
          onClick={() => setActiveEventModal(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-3.5">
              <div>
                <div className="inline-flex items-center gap-2">
                  <span
                    className={`w-2.5 h-2.5 rounded-xs ${activeEventModal.theme.dot} ring-1 ring-black/15`}
                  />
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                    Approved Event Details
                  </span>
                </div>
                <h2 className="text-lg font-bold text-gray-900 mt-1">
                  {activeEventModal.title}
                </h2>
                {activeEventModal.eventId && (
                  <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                    {activeEventModal.eventId}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => setActiveEventModal(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer"
                aria-label="Close event details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="flex items-start gap-3 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] p-3">
                <MapPin className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                    Place / Venue
                  </p>
                  <p className="font-bold text-gray-900 mt-0.5">
                    {activeEventModal.place}
                    {typeof activeEventModal.maxCapacity === 'number'
                      ? ` (${activeEventModal.maxCapacity} seats)`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] p-3">
                <Clock className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                    Date &amp; Time
                  </p>
                  <p className="font-bold text-gray-900 mt-0.5 tabular-nums">
                    {activeEventModal.dateLabel} · {activeEventModal.timeLabel}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] p-3">
                <Building2 className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                    Department
                  </p>
                  <p className="font-bold text-gray-900 mt-0.5">
                    {activeEventModal.department}
                  </p>
                </div>
              </div>

              {activeEventModal.description && (
                <div className="pt-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                    Description
                  </p>
                  <p className="text-xs text-gray-600 leading-relaxed">
                    {activeEventModal.description}
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-gray-100">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Approved Clearance</span>
              </span>

              <button
                type="button"
                onClick={() => setActiveEventModal(null)}
                className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}