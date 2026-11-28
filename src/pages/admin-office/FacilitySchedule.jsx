import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Plus,
  X,
  Users,
  Pencil,
  Trash2,
  Check,
  AlertTriangle,
  ArrowLeft,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { ADMIN_NAV_ITEMS } from './Overview';

const normalizeSchoolYear = (sy) =>
  String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();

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
  const parts = String(dateStr).split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    const [y, m, d] = parts.map(Number);
    return new Date(y, m - 1, d);
  }
  const dt = new Date(dateStr);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function formatLongDate(dateObj) {
  return dateObj.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function formatDayBannerTitle(dateObj) {
  const weekday = dateObj.toLocaleDateString('en-US', { weekday: 'long' });
  const rest = dateObj.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  return `${weekday}, ${rest}`;
}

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

function parseHourDecimal(timeStr) {
  if (!timeStr) return null;
  const [hStr, mStr] = String(timeStr).split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr || '0', 10);
  if (Number.isNaN(h)) return null;
  return h + m / 60;
}

function matchesSemesterWindow(dateStr, schoolYear, semester) {
  const dt = parseLocalDate(dateStr);
  if (!dt) return true;

  const targetSY = normalizeSchoolYear(schoolYear);
  const targetSem = String(semester || '').trim();

  if (!targetSY && !targetSem) return true;

  const [startYearStr, endYearStr] = targetSY.split('-');
  const startYear = Number(startYearStr);
  const endYear = Number(endYearStr);
  if (!startYear || !endYear) return true;

  const year = dt.getFullYear();
  const month = dt.getMonth() + 1;
  const semLower = targetSem.toLowerCase();

  if (!semLower) {
    return year === startYear || year === endYear;
  }
  if (semLower.includes('1st')) {
    return year === startYear && month >= 6 && month <= 11;
  }
  if (semLower.includes('2nd')) {
    return (
      (year === startYear && month === 12) || (year === endYear && month >= 1 && month <= 3)
    );
  }
  if (semLower.includes('summer')) {
    return year === endYear && month >= 4 && month <= 6;
  }
  return true;
}

const DEPARTMENT_PALETTE = [
  {
    key: 'safa',
    code: 'SAFA',
    baseColor: '#6C1A1A',
    match: ['safa', 'fine arts', 'architecture'],
    dot: 'bg-[#6C1A1A]',
    cardBg: 'bg-[#6C1A1A]/10',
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
    cardBg: 'bg-[#0F42C0]/10',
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
    cardBg: 'bg-[#FFF83F]/30',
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
    cardBg: 'bg-[#1B365D]/10',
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
    cardBg: 'bg-[#E11A45]/10',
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
    cardBg: 'bg-[#790D16]/10',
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
    cardBg: 'bg-[#2A7C13]/10',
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
  cardBg: 'bg-[#E1EFE6]/85',
  borderLeft: 'border-l-[#1D4B2C]',
  border: 'border-[#C6DFCF]',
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
const ROW_HEIGHT_PX = 58;

export default function FacilitySchedule() {
  const { profile } = useAuth();

  // Academic term options and active top selection loaded from masterlists via getAcademicTerms
  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [schoolYearOptions, setSchoolYearOptions] = useState([]);
  const [semesterOptions, setSemesterOptions] = useState([]);
  const [termsLoaded, setTermsLoaded] = useState(false);

  // Schedule Filter & View Controls
  const [viewMode, setViewMode] = useState('Day'); // 'Day' | 'Week' | 'Month'
  const [selectedDateISO, setSelectedDateISO] = useState(() =>
    toLocalISODate(new Date())
  );
  const [selectedVenueId, setSelectedVenueId] = useState('ALL');

  // Live Data States via Worker Proxy
  const [loading, setLoading] = useState(true);
  const [venues, setVenues] = useState([]);
  const [approvedBookings, setApprovedBookings] = useState([]);
  const [unapprovedEventsCount, setUnapprovedEventsCount] = useState(0);
  const [pendingFacilitiesCount, setPendingFacilitiesCount] = useState(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  // Manage Venues Modal & Exclusive View States ('list' | 'add' | 'edit' | 'delete')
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

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId: profile?.department_id ?? 0,
        });
        const termData = res?.data || res || {};
        const years = Array.isArray(termData.schoolYears)
          ? termData.schoolYears
          : [];
        const sems = Array.isArray(termData.semesters)
          ? termData.semesters
          : [];

        if (!active) return;
        setSchoolYearOptions(years);
        setSemesterOptions(sems);
        setSchoolYear(
          normalizeSchoolYear(termData.activeSchoolYear || years[0] || '')
        );
        setSemester(String(termData.activeSemester || sems[0] || '').trim());
      } catch {
        if (!active) return;
        setSchoolYearOptions([]);
        setSemesterOptions([]);
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicTerms();
    return () => {
      active = false;
    };
  }, [profile?.department_id]);

  const fetchScheduleData = useCallback(async () => {
    setLoading(true);

    try {
      const payload = await callProxy('getAdminFacilitySchedule', {
        schoolYear: normalizeSchoolYear(schoolYear),
        semester,
      });

      const venuesData = Array.isArray(payload?.venues) ? payload.venues : [];
      const clearancesData = Array.isArray(payload?.clearances)
        ? payload.clearances
        : [];
      const eventsData = Array.isArray(payload?.events) ? payload.events : [];

      const physicalVenues = venuesData.filter(
        (v) => !String(v.venue_name || '').toLowerCase().includes('online')
      );

      const confirmedOnly = clearancesData
        .filter((fc) => fc.clearance_status === 'Approved')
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
            venueName: venueObj?.venue_name || 'Campus Venue',
            eventTitle: evObj?.title || 'Confirmed Campus Event',
            departmentName: deptName,
            shortDepartmentName: shortDept,
            departmentCode: deptCode,
            theme: getDepartmentTheme(deptName, deptCode),
          };
        });

      const pendingFacCount = clearancesData.filter(
        (fc) =>
          fc.clearance_status === 'Pending Queue' &&
          matchesSemesterWindow(fc.event_date, schoolYear, semester)
      ).length;

      const openEvCount = eventsData.filter((ev) => {
        if (['Approved', 'Rejected', 'Cancelled'].includes(ev.approval_status)) {
          return false;
        }
        const fcs = Array.isArray(ev.facility_clearances)
          ? ev.facility_clearances
          : ev.facility_clearances
          ? [ev.facility_clearances]
          : [];
        const dt = fcs[0]?.event_date || ev.created_at;
        if (!fcs[0]?.event_date) return true;
        return matchesSemesterWindow(dt, schoolYear, semester);
      }).length;

      setVenues(physicalVenues);
      setApprovedBookings(confirmedOnly);
      setPendingFacilitiesCount(pendingFacCount);
      setUnapprovedEventsCount(openEvCount);
      setLastUpdatedAt(new Date());
    } catch (err) {
      console.error('Failed to load facility schedule:', err);
    } finally {
      setLoading(false);
    }
  }, [schoolYear, semester]);

  useEffect(() => {
    if (!termsLoaded) return;
    fetchScheduleData();
  }, [termsLoaded, fetchScheduleData]);

  const selectedDateObj = useMemo(
    () => parseLocalDate(selectedDateISO) || new Date(),
    [selectedDateISO]
  );

  // Visible venue columns based on Venue filter dropdown
  const displayedVenues = useMemo(() => {
    if (selectedVenueId === 'ALL') return venues;
    return venues.filter(
      (v) => String(v.venue_id) === String(selectedVenueId)
    );
  }, [venues, selectedVenueId]);

  // Step date backward/forward based on active viewMode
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

  // Bookings for Day View
  const dayBookings = useMemo(
    () =>
      approvedBookings.filter((b) => {
        if (b.event_date !== selectedDateISO) return false;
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

  // Week Days (Mon - Sun) for Week View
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
        dateLabel: d.toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
        }),
      };
    });
  }, [selectedDateObj]);

  const weekBookings = useMemo(() => {
    const weekSet = new Set(weekDays.map((d) => d.iso));
    return approvedBookings.filter((b) => {
      if (!weekSet.has(b.event_date)) return false;
      if (
        selectedVenueId !== 'ALL' &&
        String(b.venue_id) !== String(selectedVenueId)
      ) {
        return false;
      }
      return true;
    });
  }, [approvedBookings, weekDays, selectedVenueId]);

  // Month Calendar Cells for Month View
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
      if (!monthSet.has(b.event_date)) return false;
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

  const totalPendingApprovals =
    unapprovedEventsCount + pendingFacilitiesCount;

  const navItemsWithCounts = useMemo(
    () =>
      ADMIN_NAV_ITEMS.map((item) => {
        if (item.to === '/admin-office/events') {
          return { ...item, badge: unapprovedEventsCount || null };
        }
        if (item.to === '/admin-office/facilities') {
          return { ...item, badge: pendingFacilitiesCount || null };
        }
        return item;
      }),
    [unapprovedEventsCount, pendingFacilitiesCount]
  );

  const activeTermLabel = useMemo(() => {
    const syLabel = schoolYear ? formatDisplaySY(schoolYear) : 'All School Years';
    const semLabel = semester || 'All Semesters';
    return `${syLabel} · ${semLabel}`;
  }, [schoolYear, semester]);

  // Switch Modal Views ('list' | 'add' | 'edit' | 'delete')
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

  // Create New Venue via Worker Proxy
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
      await fetchScheduleData();
    } catch (err) {
      setVenueFeedback({
        type: 'error',
        text: `Could not add venue: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setProcessingVenue(false);
    }
  };

  // Save Edited Venue via Worker Proxy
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
      await fetchScheduleData();
    } catch (err) {
      setVenueFeedback({
        type: 'error',
        text: `Could not update venue: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setProcessingVenue(false);
    }
  };

  // Delete Venue via Worker Proxy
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
      await fetchScheduleData();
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
    <div className="flex items-center gap-5">
      <div>
        <p className="text-[10px] font-medium text-gray-400 leading-none">
          School Year
        </p>
        <select
          value={schoolYear}
          onChange={(e) => setSchoolYear(e.target.value)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
        >
          <option value="">All School Years</option>
          {schoolYearOptions.map((sy) => (
            <option key={sy} value={sy}>
              {formatDisplaySY(sy)}
            </option>
          ))}
        </select>
      </div>

      <div className="h-6 w-px bg-gray-200" />

      <div>
        <p className="text-[10px] font-medium text-gray-400 leading-none">
          Semester
        </p>
        <select
          value={semester}
          onChange={(e) => setSemester(e.target.value)}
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
  );

  return (
    <SidebarLayout
      portalLabel="ADMIN OFFICE"
      sectionLabel="ADMINISTRATION"
      navItems={navItemsWithCounts}
      headerTitle="Admin Office"
      headerSubtitle="Campus-wide administration"
      headerCenter={headerSelectors}
      footerTagline="DWCC · Campus-wide administration"
      queueSummary={{
        total: totalPendingApprovals,
        eventsCount: unapprovedEventsCount,
        facilitiesCount: pendingFacilitiesCount,
      }}
    >
      <div className="space-y-5">
        {/* PAGE HEADER */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
              Approved Facility Schedule
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              A campus-wide view of confirmed facility bookings, organized by venue and department.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setVenueFeedback(null);
              returnToVenueList();
              setManageVenuesOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200/90 bg-white hover:border-[#1D4B2C] hover:text-[#1D4B2C] text-xs font-semibold text-gray-700 shadow-2xs transition-colors shrink-0 self-start sm:self-auto"
          >
            <Building2 className="w-3.5 h-3.5 text-[#1D4B2C]" />
            <span>Manage Venues</span>
          </button>
        </div>

        {/* SCHEDULE CONTROLS BAR (Day/Week/Month + Date Picker + Venue Filter) */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-3.5 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Left: View Switcher + Date Stepper */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Day / Week / Month Pill Group */}
            <div className="inline-flex items-center p-1 rounded-xl bg-gray-100/90 border border-gray-200/70">
              {['Day', 'Week', 'Month'].map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setViewMode(mode)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    viewMode === mode
                      ? 'bg-[#1D4B2C] text-white shadow-2xs'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            {/* Previous Date Button */}
            <button
              type="button"
              onClick={() => stepDate(-1)}
              className="p-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-600 transition-colors"
              aria-label="Previous"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>

            {/* Interactive Date Picker Display */}
            <label className="relative inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:border-gray-300 text-xs font-semibold text-gray-800 cursor-pointer">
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

            {/* Next Date Button */}
            <button
              type="button"
              onClick={() => stepDate(1)}
              className="p-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-600 transition-colors"
              aria-label="Next"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>

            {/* Today Button */}
            <button
              type="button"
              onClick={() => setSelectedDateISO(toLocalISODate(new Date()))}
              className="px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] text-xs font-semibold text-gray-700 transition-colors"
            >
              Today
            </button>
          </div>

          {/* Right: Venue Selector */}
          <div className="flex items-center gap-2.5">
            <span className="text-xs font-medium text-gray-400">Venue</span>
            <select
              value={selectedVenueId}
              onChange={(e) => setSelectedVenueId(e.target.value)}
              className="min-w-[210px] px-3.5 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-800 focus:outline-none focus:border-[#1D4B2C]"
            >
              <option value="ALL">
                All venues ({venues.length} venues)
              </option>
              {venues.map((v) => (
                <option key={v.venue_id} value={v.venue_id}>
                  {v.venue_name} (Cap {v.max_capacity})
                </option>
              ))}
            </select>
          </div>
        </section>

        {/* MAIN SCHEDULE MATRIX CARD */}
        <section className="rounded-2xl border border-gray-200/90 bg-white shadow-2xs overflow-hidden">
          {/* Card Top Header */}
          <div className="px-6 py-4 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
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
              <p className="text-xs text-gray-400 mt-0.5">
                {viewMode === 'Day'
                  ? 'Daily venue schedule'
                  : viewMode === 'Week'
                  ? 'Weekly venue schedule'
                  : 'Monthly venue schedule'}{' '}
                · {activeCount} approved{' '}
                {activeCount === 1 ? 'booking' : 'bookings'} across{' '}
                {displayedVenues.length}{' '}
                {displayedVenues.length === 1 ? 'venue' : 'venues'}
              </p>
            </div>

            <span className="inline-flex items-center px-3 py-1.5 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF] text-[11px] font-semibold self-start sm:self-auto">
              Approved bookings only
            </span>
          </div>

          {/* VIEW 1: DAY TIMELINE GRID (8 AM – 6 PM across Venues) */}
          {viewMode === 'Day' && (
            <div className="overflow-x-auto">
              <div className="min-w-[920px]">
                {/* Column Headers: TIME + Each Venue */}
                <div
                  className="grid border-b border-gray-100 bg-[#FAFDFB]"
                  style={{
                    gridTemplateColumns: `72px repeat(${Math.max(
                      1,
                      displayedVenues.length
                    )}, minmax(150px, 1fr))`,
                  }}
                >
                  <div className="py-3.5 px-3 text-[10px] font-bold uppercase tracking-wider text-gray-400 border-r border-gray-100 flex items-center justify-center">
                    TIME
                  </div>

                  {displayedVenues.map((venue) => (
                    <div
                      key={venue.venue_id}
                      className="py-3.5 px-3.5 border-r last:border-r-0 border-gray-100"
                    >
                      <p className="text-xs font-bold text-gray-900 truncate">
                        {venue.venue_name}
                      </p>
                      <p className="text-[11px] text-gray-400 mt-0.5">
                        Capacity {venue.max_capacity}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Timeline Body */}
                {loading ? (
                  <div className="py-16 text-center text-xs text-gray-400">
                    Loading approved facility schedule...
                  </div>
                ) : displayedVenues.length === 0 ? (
                  <div className="py-16 text-center text-xs text-gray-400">
                    No physical venues configured yet. Click &ldquo;Manage Venues&rdquo; to add one.
                  </div>
                ) : (
                  <div
                    className="grid relative"
                    style={{
                      gridTemplateColumns: `72px repeat(${displayedVenues.length}, minmax(150px, 1fr))`,
                    }}
                  >
                    {/* Left Hour Labels Column */}
                    <div className="border-r border-gray-100 bg-white">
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
                            className="border-b border-gray-100 px-2 pt-2 text-right text-[10px] font-medium text-gray-400"
                          >
                            {label}
                          </div>
                        );
                      })}
                    </div>

                    {/* Venue Columns with Positioned Event Cards */}
                    {displayedVenues.map((venue) => {
                      const venueEvents = dayBookings.filter(
                        (b) => b.venue_id === venue.venue_id
                      );

                      return (
                        <div
                          key={venue.venue_id}
                          className="relative border-r last:border-r-0 border-gray-100"
                          style={{
                            height: `${HOURS.length * ROW_HEIGHT_PX}px`,
                          }}
                        >
                          {/* Background Hour Grid Lines */}
                          {HOURS.map((hr) => (
                            <div
                              key={hr}
                              style={{ height: `${ROW_HEIGHT_PX}px` }}
                              className="border-b border-gray-100"
                            />
                          ))}

                          {/* Empty Venue Label */}
                          {venueEvents.length === 0 && (
                            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                              <span className="text-[11px] text-gray-300">
                                No approved bookings
                              </span>
                            </div>
                          )}

                          {/* Confirmed Event Blocks */}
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
                              52,
                              (clampedEnd - clampedStart) * ROW_HEIGHT_PX - 8
                            );
                            const isTallCard = heightPx >= 115;

                            return (
                              <div
                                key={booking.clearance_id}
                                style={{
                                  top: `${topPx}px`,
                                  height: `${heightPx}px`,
                                }}
                                title={`${booking.eventTitle} (${formatTime12h(
                                  booking.start_time
                                )} – ${formatTime12h(booking.end_time)})`}
                                className={`absolute left-1.5 right-1.5 rounded-xl border border-l-[3px] p-2.5 flex flex-col justify-between overflow-hidden shadow-2xs ${booking.theme.cardBg} ${booking.theme.border} ${booking.theme.borderLeft}`}
                              >
                                <div className="min-w-0">
                                  <p
                                    className={`text-[10px] font-bold leading-tight ${booking.theme.subText}`}
                                  >
                                    {formatTime12h(booking.start_time)} –{' '}
                                    {formatTime12h(booking.end_time)}
                                  </p>
                                  <p
                                    className={`text-xs font-bold mt-1 leading-snug line-clamp-2 ${booking.theme.titleText}`}
                                  >
                                    {booking.eventTitle}
                                  </p>
                                  <p
                                    className={`text-[11px] mt-0.5 truncate ${booking.theme.subText}`}
                                  >
                                    {booking.departmentCode ||
                                      booking.shortDepartmentName}
                                  </p>
                                </div>

                                {isTallCard && (
                                  <p
                                    className={`text-[10px] font-medium ${booking.theme.subText}`}
                                  >
                                    Confirmed facility booking
                                  </p>
                                )}
                              </div>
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

          {/* VIEW 2: WEEK MATRIX (Venues x 7 Days) */}
          {viewMode === 'Week' && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#FAFDFB] border-b border-gray-100 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                    <th className="py-3.5 px-4 w-48 border-r border-gray-100">
                      VENUE / CAPACITY
                    </th>
                    {weekDays.map((d) => (
                      <th
                        key={d.iso}
                        className={`py-3.5 px-3 border-r last:border-r-0 border-gray-100 ${
                          d.iso === selectedDateISO
                            ? 'bg-[#E1EFE6]/50 text-[#1D4B2C]'
                            : ''
                        }`}
                      >
                        <div>{d.dayName}</div>
                        <div className="text-[11px] font-semibold text-gray-700 normal-case mt-0.5">
                          {d.dateLabel}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {displayedVenues.map((venue) => (
                    <tr key={venue.venue_id}>
                      <td className="py-4 px-4 border-r border-gray-100 align-top">
                        <p className="font-bold text-gray-900">
                          {venue.venue_name}
                        </p>
                        <p className="text-[11px] text-gray-400 mt-0.5">
                          Capacity {venue.max_capacity}
                        </p>
                      </td>
                      {weekDays.map((day) => {
                        const cellBookings = weekBookings.filter(
                          (b) =>
                            b.venue_id === venue.venue_id &&
                            b.event_date === day.iso
                        );
                        return (
                          <td
                            key={day.iso}
                            className="p-2 border-r last:border-r-0 border-gray-100 align-top"
                          >
                            {cellBookings.length === 0 ? (
                              <span className="text-[11px] text-gray-300 px-1.5">
                                No bookings
                              </span>
                            ) : (
                              <div className="space-y-1.5">
                                {cellBookings.map((b) => (
                                  <div
                                    key={b.clearance_id}
                                    className={`p-2 rounded-lg border border-l-2 ${b.theme.cardBg} ${b.theme.border} ${b.theme.borderLeft}`}
                                  >
                                    <p
                                      className={`text-[10px] font-bold ${b.theme.subText}`}
                                    >
                                      {formatTime12h(b.start_time)} –{' '}
                                      {formatTime12h(b.end_time)}
                                    </p>
                                    <p
                                      className={`text-[11px] font-bold mt-0.5 leading-snug ${b.theme.titleText}`}
                                    >
                                      {b.eventTitle}
                                    </p>
                                    <p
                                      className={`text-[10px] mt-0.5 ${b.theme.subText}`}
                                    >
                                      {b.departmentCode ||
                                        b.shortDepartmentName}
                                    </p>
                                  </div>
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

          {/* VIEW 3: MONTH CALENDAR GRID */}
          {viewMode === 'Month' && (
            <div className="overflow-x-auto">
              <div className="min-w-[820px]">
                <div className="grid grid-cols-7 bg-[#FAFDFB] border-b border-gray-100 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  {['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map(
                    (d) => (
                      <div
                        key={d}
                        className="py-3 px-3 border-r last:border-r-0 border-gray-100"
                      >
                        {d}
                      </div>
                    )
                  )}
                </div>
                <div className="grid grid-cols-7 divide-x divide-y divide-gray-100">
                  {monthGridDays.map((cell) => {
                    const cellEvents = monthBookings.filter(
                      (b) => b.event_date === cell.iso
                    );
                    return (
                      <div
                        key={cell.iso}
                        onClick={() => {
                          setSelectedDateISO(cell.iso);
                          setViewMode('Day');
                        }}
                        className={`min-h-[115px] p-2.5 cursor-pointer hover:bg-[#F7FAF8] transition-colors ${
                          cell.inMonth ? 'bg-white' : 'bg-gray-50/60'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span
                            className={`text-xs font-bold ${
                              cell.iso === selectedDateISO
                                ? 'px-2 py-0.5 rounded-md bg-[#1D4B2C] text-white'
                                : cell.inMonth
                                ? 'text-gray-800'
                                : 'text-gray-300'
                            }`}
                          >
                            {cell.dayNum}
                          </span>
                        </div>
                        <div className="mt-1.5 space-y-1">
                          {cellEvents.slice(0, 3).map((b) => (
                            <div
                              key={b.clearance_id}
                              className={`px-2 py-1 rounded border border-l-2 text-[10px] truncate ${b.theme.cardBg} ${b.theme.border} ${b.theme.borderLeft} ${b.theme.titleText}`}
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

          {/* DEPARTMENT COLOR LEGEND FOOTER */}
          <div className="px-6 py-3.5 border-t border-gray-100 bg-[#FAFDFB] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[11px]">
            <div className="flex flex-wrap items-center gap-5 text-gray-600 font-medium">
              <span className="font-medium text-gray-400">
                Color by department
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#6C1A1A]" />
                SAFA
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#0F42C0]" />
                SAS
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#FFF83F] border border-amber-300" />
                SBHTM
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#1B365D]" />
                SCJE
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#E11A45]" />
                SIT
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#790D16]" />
                SOA
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#2A7C13]" />
                SOE
              </span>
            </div>

            <span className="text-gray-400 font-medium shrink-0">
              {activeCount} {activeCount === 1 ? 'booking' : 'bookings'} shown
            </span>
          </div>
        </section>

        {/* BOTTOM STATUS & FOOTER LINE */}
        <div className="space-y-2 pt-1">
          <div className="flex flex-wrap items-center gap-3 text-xs px-1">
            <span className="font-bold text-[#1D4B2C]">
              Approved bookings only
            </span>
            <span className="text-gray-400">
              Pending and on-hold requests remain in Facility Requests Review.
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-gray-400 px-1">
            <span>
              Campus local time · {activeTermLabel}
            </span>
            <span>
              {lastUpdatedAt
                ? `Last updated today at ${lastUpdatedAt.toLocaleTimeString('en-US', {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}`
                : 'Syncing...'}
            </span>
          </div>
        </div>
      </div>

      {/* MANAGE VENUES MODAL */}
      {manageVenuesOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-gray-200 shadow-xl overflow-hidden">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                  CAMPUS FACILITIES MASTERLIST
                </p>
                <h3 className="text-base font-bold text-gray-900">
                  {venueActionMode === 'add'
                    ? 'Add New Venue'
                    : venueActionMode === 'edit' && activeVenue
                    ? `Edit Venue · Venue #${activeVenue.venue_id}`
                    : venueActionMode === 'delete' && activeVenue
                    ? `Delete Venue · Venue #${activeVenue.venue_id}`
                    : 'Manage Venues'}
                </h3>
              </div>

              <div className="flex items-center gap-2">
                {venueActionMode === 'list' ? (
                  <button
                    type="button"
                    onClick={openAddVenueTab}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Venue</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={returnToVenueList}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 text-xs font-semibold transition-colors"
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
                  className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700"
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
                      ? 'bg-[#E1EFE6] border-[#C6DFCF] text-[#1D4B2C]'
                      : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  {venueFeedback.text}
                </div>
              )}

              {/* VIEW 0: VENUE LIST */}
              {venueActionMode === 'list' && (
                <>
                  <div className="max-h-72 overflow-y-auto divide-y divide-gray-100 border border-gray-200 rounded-xl">
                    {venues.length === 0 ? (
                      <div className="px-4 py-8 text-center text-xs text-gray-400">
                        No campus venues yet. Click &ldquo;+ Add Venue&rdquo; above to create one.
                      </div>
                    ) : (
                      venues.map((v) => (
                        <div
                          key={v.venue_id}
                          className="px-4 py-3 flex items-center justify-between gap-3 text-xs hover:bg-gray-50/70 transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-gray-900 truncate">
                              {v.venue_name}
                            </p>
                            <p className="text-[11px] text-gray-400 mt-0.5">
                              Venue #{v.venue_id}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-gray-100 text-gray-700 font-semibold">
                              <Users className="w-3.5 h-3.5 text-gray-500" />
                              {v.max_capacity} capacity
                            </span>

                            <button
                              type="button"
                              onClick={() => openEditVenueTab(v)}
                              title="Edit venue"
                              className="p-1.5 rounded-lg border border-gray-200 bg-white text-gray-600 hover:border-[#1D4B2C] hover:text-[#1D4B2C] transition-colors"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => openDeleteVenueTab(v)}
                              title="Delete venue"
                              className="p-1.5 rounded-lg border border-gray-200 bg-white text-gray-600 hover:border-red-300 hover:bg-red-50 hover:text-red-600 transition-colors"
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
                      className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                    >
                      Close
                    </button>
                  </div>
                </>
              )}

              {/* VIEW 1: ADD NEW CAMPUS VENUE TAB */}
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
                        className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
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
                        className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
                    <button
                      type="button"
                      onClick={returnToVenueList}
                      className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={processingVenue}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{processingVenue ? 'Adding...' : 'Add Venue'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* VIEW 2: EDIT VENUE TAB */}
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
                        className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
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
                        className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
                    <button
                      type="button"
                      onClick={returnToVenueList}
                      className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={processingVenue}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>
                        {processingVenue ? 'Saving...' : 'Save Changes'}
                      </span>
                    </button>
                  </div>
                </form>
              )}

              {/* VIEW 3: DELETE VENUE TAB */}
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
                      className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleDeleteVenue}
                      disabled={processingVenue}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50"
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