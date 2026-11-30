import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  ChevronLeft,
  ChevronRight,
  Calendar,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester', 'Summer'];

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
  const explicit = String(rowSem || '').trim();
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

// Format "14:00:00" or "14:00" -> "2:00 PM"
function formatTime12h(timeStr) {
  if (!timeStr) return '';
  const [hStr, mStr] = String(timeStr).split(':');
  const h = parseInt(hStr, 10);
  const m = mStr || '00';
  if (Number.isNaN(h)) return timeStr;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${m} ${suffix}`;
}

// Get Monday of the week for a given Date object or ISO date string
function getMondayOfWeek(baseDate) {
  let d;
  if (
    typeof baseDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(baseDate.slice(0, 10))
  ) {
    const [y, m, dayNum] = baseDate.slice(0, 10).split('-').map(Number);
    d = new Date(y, m - 1, dayNum);
  } else {
    d = new Date(baseDate);
  }
  d.setHours(0, 0, 0, 0);
  const day = d.getDay(); // 0 = Sun, 1 = Mon, ...
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

// Format Date -> "YYYY-MM-DD" in local time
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
  { schoolYear: rowSY, semester: rowSem, dateStr },
  selectedSY,
  selectedSem
) {
  const targetSY = normalizeSchoolYear(selectedSY);
  const targetSem = String(selectedSem || '').trim();

  if (!targetSY && !targetSem) return true;

  const cleanRowSY =
    normalizeSchoolYear(rowSY) || getSchoolYearFromDate(dateStr);
  const cleanRowSem = resolveSemesterFromRecord(rowSem, dateStr);

  if (targetSY && cleanRowSY && cleanRowSY !== targetSY) {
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

export default function Facilities() {
  const { profile } = useAuth();
  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);
  const userNavigatedWeekRef = useRef(false);

  // Academic term options and active top selection
  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [schoolYearOptions, setSchoolYearOptions] = useState(() =>
    readSharedSchoolYears()
  );
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);
  const [termsLoaded, setTermsLoaded] = useState(false);

  // Schedule Data States via Worker Proxy
  const [venues, setVenues] = useState([]);
  const [campusClearances, setCampusClearances] = useState([]);
  const [loadingData, setLoadingData] = useState(true);
  const [banner, setBanner] = useState(null);

  // Schedule Grid Filter & Week Navigation State
  const [scheduleVenueFilter, setScheduleVenueFilter] = useState('all');
  const [weekStart, setWeekStart] = useState(() => getMondayOfWeek(new Date()));

  const departmentName =
    profile?.departments?.department_name || 'Department Workspace';

  const handleSchoolYearChange = useCallback((val) => {
    userSelectedSYRef.current = true;
    userNavigatedWeekRef.current = false;
    setSchoolYear(normalizeSchoolYear(val));
    setBanner(null);
  }, []);

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    userNavigatedWeekRef.current = false;
    setSemester(String(val || '').trim());
    setBanner(null);
  }, []);

  const activeTermLabel = useMemo(() => {
    const syLabel = schoolYear ? formatDisplaySY(schoolYear) : 'All School Years';
    const semLabel = semester || 'All Semesters';
    return `${semLabel} (${syLabel})`;
  }, [schoolYear, semester]);

  useEffect(() => {
    let active = true;

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId: profile?.department_id ?? 0,
        });
        const termData =
          res && !Array.isArray(res) && res.data && !res.schoolYears
            ? res.data
            : res || {};
        const years = Array.isArray(termData.schoolYears)
          ? termData.schoolYears.map(normalizeSchoolYear).filter(Boolean)
          : [];
        const sems = Array.isArray(termData.semesters)
          ? termData.semesters.map((s) => String(s || '').trim()).filter(Boolean)
          : [];

        if (!active) return;
        setSchoolYearOptions((prev) =>
          Array.from(
            new Set([...years, ...prev, ...readSharedSchoolYears()])
          ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        );
        setSemesterOptions(
          Array.from(new Set([...DEFAULT_SEMESTERS, ...sems]))
        );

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
        setSchoolYearOptions((prev) =>
          Array.from(
            new Set([...prev, ...readSharedSchoolYears()])
          ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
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

  const filteredCampusClearances = useMemo(
    () =>
      campusClearances.filter((row) => {
        const evt = Array.isArray(row.events) ? row.events[0] : row.events;
        return matchesAcademicTerm(
          {
            schoolYear: evt?.school_year ?? row.school_year,
            semester: evt?.semester ?? row.semester,
            dateStr: row.event_date || row.created_at,
          },
          schoolYear,
          semester
        );
      }),
    [campusClearances, schoolYear, semester]
  );

  // Only facilities/clearances with an Approved clearance status are plotted
  const approvedClearances = useMemo(
    () =>
      filteredCampusClearances.filter(
        (c) => normalizeClearanceStatus(c.clearance_status) === 'approved'
      ),
    [filteredCampusClearances]
  );

  // Combine active venues with any facility referenced on an approved clearance row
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
          max_capacity: venueObj?.max_capacity ?? venueObj?.capacity ?? '—',
          is_active: true,
        });
      }
    });

    return Array.from(byId.values());
  }, [venues, approvedClearances]);

  const combinedSchoolYearOptions = useMemo(() => {
    const derivedFromClearances = campusClearances
      .map((row) => {
        const evt = Array.isArray(row.events) ? row.events[0] : row.events;
        return normalizeSchoolYear(
          evt?.school_year ??
            row.school_year ??
            getSchoolYearFromDate(row.event_date || row.created_at)
        );
      })
      .filter(Boolean);

    return Array.from(
      new Set([
        ...schoolYearOptions.map(normalizeSchoolYear).filter(Boolean),
        ...derivedFromClearances,
        ...readSharedSchoolYears(),
      ])
    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [schoolYearOptions, campusClearances]);

  const combinedSemesterOptions = useMemo(() => {
    const derivedFromClearances = campusClearances
      .map((row) => {
        const evt = Array.isArray(row.events) ? row.events[0] : row.events;
        return resolveSemesterFromRecord(
          evt?.semester ?? row.semester,
          row.event_date || row.created_at
        );
      })
      .filter(Boolean);

    return Array.from(
      new Set([
        ...DEFAULT_SEMESTERS,
        ...semesterOptions,
        ...derivedFromClearances,
      ])
    );
  }, [semesterOptions, campusClearances]);

  // Build Monday–Sunday columns for the active week
  const weekDays = useMemo(() => {
    const dayLabels = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
    return dayLabels.map((label, idx) => {
      const d = new Date(weekStart);
      d.setDate(weekStart.getDate() + idx);
      return {
        iso: toIsoDateLocal(d),
        headerLabel: `${label} ${d.getDate()}`,
        dateObj: d,
      };
    });
  }, [weekStart]);

  // Automatically focus the week containing approved clearances when the current week has none
  useEffect(() => {
    if (userNavigatedWeekRef.current || approvedClearances.length === 0) return;

    const weekSet = new Set(weekDays.map((d) => d.iso));
    const hasBookingInCurrentWeek = approvedClearances.some((c) => {
      const dateStr = String(c.event_date || '').slice(0, 10);
      if (!weekSet.has(dateStr)) return false;
      if (scheduleVenueFilter === 'all') return true;
      return String(c.venue_id) === String(scheduleVenueFilter);
    });

    if (!hasBookingInCurrentWeek) {
      const firstMatch = approvedClearances.find((c) => {
        const hasDate = /^\d{4}-\d{2}-\d{2}/.test(String(c.event_date || ''));
        if (!hasDate) return false;
        if (scheduleVenueFilter === 'all') return true;
        return String(c.venue_id) === String(scheduleVenueFilter);
      });

      if (firstMatch?.event_date) {
        setWeekStart(getMondayOfWeek(firstMatch.event_date));
      }
    }
  }, [approvedClearances, weekDays, scheduleVenueFilter]);

  const dateRangeLabel = useMemo(() => {
    const mon = weekDays[0]?.dateObj;
    const sun = weekDays[6]?.dateObj;
    if (!mon || !sun) return '';
    const monMonth = mon.toLocaleDateString('en-US', { month: 'short' });
    const sunMonth = sun.toLocaleDateString('en-US', { month: 'short' });
    if (monMonth === sunMonth) {
      return `${monMonth} ${mon.getDate()} – ${sun.getDate()}, ${sun.getFullYear()}`;
    }
    return `${monMonth} ${mon.getDate()} – ${sunMonth} ${sun.getDate()}, ${sun.getFullYear()}`;
  }, [weekDays]);

  // Fetch Venues & Campus-Wide Schedule via Worker Proxy
  const fetchFacilitySchedule = useCallback(async () => {
    if (!profile?.department_id) return;
    setLoadingData(true);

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

      const activeVenues = Array.isArray(payload.venues) ? payload.venues : [];
      setVenues(activeVenues);

      const allRows = Array.isArray(payload.clearances)
        ? payload.clearances
        : Array.isArray(payload.allClearances)
        ? payload.allClearances
        : Array.isArray(payload.campusClearances)
        ? payload.campusClearances
        : [];
      setCampusClearances(allRows);
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Failed to load facility schedule: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setLoadingData(false);
    }
  }, [profile?.department_id]);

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

      <div className="h-6 w-px bg-[#C6DFCF]/70" />

      <div>
        <p className="text-[10px] font-medium text-gray-400 leading-none">
          Semester
        </p>
        <select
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
        <div>
          <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
            {departmentName}
          </p>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
            Activity Schedule
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            View scheduled campus activities and approved facility bookings for{' '}
            <span className="font-semibold text-gray-700">{activeTermLabel}</span>.
          </p>
        </div>

        {banner && (
          <div
            className={`p-3.5 rounded-2xl border text-xs font-medium flex items-center gap-2.5 ${
              banner.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-[#E1EFE6]/80 border-[#C6DFCF] text-[#1D4B2C]'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{banner.text}</span>
          </div>
        )}

        {/* SCHEDULE MATRIX (VIEW-ONLY, MON–SUN, APPROVED CLEARANCES AUTO-PLOTTED) */}
        <section className="rounded-2xl border border-[#C6DFCF]/70 bg-white p-6 shadow-2xs space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Facility &amp; Activity Schedule
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Facilities with an Approved clearance status are automatically plotted for {activeTermLabel}.
              </p>
            </div>

            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F2F7F4] border border-[#C6DFCF]/70 text-[11px] font-semibold text-[#1D4B2C] shrink-0">
              <Eye className="w-3 h-3" />
              <span>View only</span>
            </span>
          </div>

          {/* Filter & Week Controls Row */}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-gray-600 mb-1.5">
                  Venue
                </label>
                <select
                  value={scheduleVenueFilter}
                  onChange={(e) => {
                    userNavigatedWeekRef.current = false;
                    setScheduleVenueFilter(e.target.value);
                  }}
                  className="px-3.5 py-2 rounded-xl border border-[#C6DFCF] text-xs font-semibold text-gray-800 bg-white focus:outline-none focus:border-[#1D4B2C]"
                >
                  <option value="all">
                    All facilities ({scheduleVenues.filter((v) => v.is_active).length})
                  </option>
                  {scheduleVenues.map((v) => (
                    <option key={v.venue_id} value={v.venue_id}>
                      {v.venue_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-600 mb-1.5">
                  Date range
                </label>
                <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[#C6DFCF] bg-[#FAFDFB] text-xs font-semibold text-gray-800">
                  <Calendar className="w-3.5 h-3.5 text-[#1D4B2C]/70" />
                  <span>{dateRangeLabel}</span>
                </div>
              </div>
            </div>

            {/* Legend & Prev/Next Week Buttons */}
            <div className="flex items-center justify-between sm:justify-end gap-5">
              <div className="flex items-center gap-4 text-[11px] font-medium text-gray-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#1D4B2C]" />
                  Approved Clearance
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-gray-400" />
                  Unavailable
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    userNavigatedWeekRef.current = true;
                    setWeekStart((prev) => {
                      const d = new Date(prev);
                      d.setDate(d.getDate() - 7);
                      return d;
                    });
                  }}
                  className="p-2 rounded-xl border border-[#C6DFCF] bg-white hover:bg-[#F2F7F4] text-[#1D4B2C]"
                  aria-label="Previous week"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    userNavigatedWeekRef.current = true;
                    setWeekStart((prev) => {
                      const d = new Date(prev);
                      d.setDate(d.getDate() + 7);
                      return d;
                    });
                  }}
                  className="p-2 rounded-xl border border-[#C6DFCF] bg-white hover:bg-[#F2F7F4] text-[#1D4B2C]"
                  aria-label="Next week"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Weekly Facility Matrix Table (MON–SUN) */}
          <div className="overflow-x-auto border border-[#C6DFCF]/80 rounded-2xl">
            <table className="w-full text-left border-collapse min-w-[1040px]">
              <thead>
                <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]/70 border-b border-[#E1EFE6]">
                  <th className="py-3.5 px-4 w-48 border-r border-[#E1EFE6]">
                    CAMPUS VENUE
                  </th>
                  {weekDays.map((day) => (
                    <th
                      key={day.iso}
                      className="py-3.5 px-3 border-r last:border-r-0 border-[#E1EFE6]"
                    >
                      {day.headerLabel}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E1EFE6]/70 text-xs">
                {loadingData ? (
                  <tr>
                    <td colSpan="8" className="py-10 text-center text-gray-400">
                      Loading activity schedule...
                    </td>
                  </tr>
                ) : displayedScheduleVenues.length === 0 ? (
                  <tr>
                    <td colSpan="8" className="py-10 text-center text-gray-400">
                      No campus venues found.
                    </td>
                  </tr>
                ) : (
                  displayedScheduleVenues.map((venue) => (
                    <tr key={venue.venue_id} className="align-top">
                      {/* Venue Info Column */}
                      <td className="py-4 px-4 border-r border-[#E1EFE6] bg-white">
                        <p className="font-bold text-gray-900">
                          {venue.venue_name}
                        </p>
                        <p className="text-[11px] text-gray-400 mt-0.5">
                          {typeof venue.max_capacity === 'number'
                            ? `${venue.max_capacity} seats · `
                            : ''}
                          {venue.is_active ? 'Active' : 'Unavailable'}
                        </p>
                      </td>

                      {/* Day Cells (MON–SUN, Approved Clearances Auto-Plotted) */}
                      {weekDays.map((day) => {
                        if (!venue.is_active) {
                          return (
                            <td
                              key={day.iso}
                              className="p-2.5 border-r last:border-r-0 border-[#E1EFE6]"
                            >
                              <div className="p-2.5 rounded-xl bg-gray-100 text-gray-500">
                                <p className="text-[10px] font-bold">All day</p>
                                <p className="text-[11px] font-medium mt-0.5">
                                  Maintenance
                                </p>
                              </div>
                            </td>
                          );
                        }

                        const cellBookings = approvedClearances.filter((c) => {
                          const venueObj = Array.isArray(c.venues)
                            ? c.venues[0]
                            : c.venues;
                          const bookingVenueId = String(
                            c.venue_id ?? venueObj?.venue_id ?? ''
                          );
                          const bookingVenueName = String(
                            venueObj?.venue_name ?? ''
                          )
                            .trim()
                            .toLowerCase();

                          const matchesVenue =
                            (bookingVenueId &&
                              bookingVenueId === String(venue.venue_id)) ||
                            (bookingVenueName &&
                              bookingVenueName ===
                                String(venue.venue_name || '')
                                  .trim()
                                  .toLowerCase());

                          return (
                            matchesVenue &&
                            String(c.event_date || '').slice(0, 10) === day.iso
                          );
                        });

                        return (
                          <td
                            key={day.iso}
                            className="p-2.5 border-r last:border-r-0 border-[#E1EFE6] align-middle"
                          >
                            {cellBookings.length === 0 ? (
                              <span className="text-[11px] text-gray-300 px-2">
                                No activities
                              </span>
                            ) : (
                              <div className="space-y-1.5">
                                {cellBookings.map((b) => {
                                  const evt = Array.isArray(b.events)
                                    ? b.events[0]
                                    : b.events;
                                  const dept = Array.isArray(evt?.departments)
                                    ? evt.departments[0]
                                    : evt?.departments;

                                  return (
                                    <div
                                      key={b.clearance_id}
                                      className="p-2.5 rounded-xl border bg-[#E1EFE6]/85 border-[#C6DFCF] text-[#1D4B2C]"
                                    >
                                      <p className="text-[10px] font-bold">
                                        {formatTime12h(b.start_time)} –{' '}
                                        {formatTime12h(b.end_time)}
                                      </p>
                                      <p className="text-[11px] font-bold mt-0.5 leading-snug">
                                        {evt?.title || b.event_id}
                                        {dept?.department_code
                                          ? ` · ${dept.department_code}`
                                          : ''}
                                      </p>
                                    </div>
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

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-gray-400">
            <span>
              Times shown in Philippine Time (UTC+8). Facilities with an Approved clearance status are automatically plotted.
            </span>
            <span>View only · Schedule overview</span>
          </div>
        </section>
      </div>
    </SidebarLayout>
  );
}