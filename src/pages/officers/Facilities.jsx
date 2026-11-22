import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Eye,
  ChevronLeft,
  ChevronRight,
  Calendar,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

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

// Format "2026-11-26" -> "Nov 26, 2026"
function formatDateShort(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = String(dateStr).split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

// Get Monday of the week for a given Date object
function getMondayOfWeek(baseDate) {
  const d = new Date(baseDate);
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

const ALLOWED_FACILITY_EVENT_STATUSES = new Set([
  'Approved',
  'Project Proposal Approved',
]);

export default function Facilities() {
  const { profile } = useAuth();

  // Header Academic Term State
  const [schoolYear, setSchoolYear] = useState('2026-2027');
  const [semester, setSemester] = useState('1st Semester');

  // Live Supabase Data States
  const [venues, setVenues] = useState([]);
  const [deptEvents, setDeptEvents] = useState([]);
  const [deptRequests, setDeptRequests] = useState([]);
  const [campusClearances, setCampusClearances] = useState([]);
  const [loadingData, setLoadingData] = useState(true);

  // New Facility Request Form State
  const [selectedVenueId, setSelectedVenueId] = useState('');
  const [selectedEventId, setSelectedEventId] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState(null);

  // Schedule Grid Filter & Week Navigation State
  const [scheduleVenueFilter, setScheduleVenueFilter] = useState('all');
  const [weekStart, setWeekStart] = useState(() => getMondayOfWeek(new Date()));

  // Reschedule Modal State
  const [rescheduleTarget, setRescheduleTarget] = useState(null);
  const [reschedVenueId, setReschedVenueId] = useState('');
  const [reschedDate, setReschedDate] = useState('');
  const [reschedStart, setReschedStart] = useState('');
  const [reschedEnd, setReschedEnd] = useState('');
  const [reschedReason, setReschedReason] = useState('');
  const [submittingResched, setSubmittingResched] = useState(false);

  const departmentName =
    profile?.departments?.department_name || 'Department Workspace';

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

  // Find the currently selected event in the dropdown/form
  const selectedEvent = useMemo(
    () =>
      deptEvents.find((ev) => String(ev.event_id) === String(selectedEventId)) ||
      null,
    [deptEvents, selectedEventId]
  );

  // Disable submit facility request button if the event is not yet approved
  const isEventEligibleForFacility = Boolean(
    selectedEvent &&
      ALLOWED_FACILITY_EVENT_STATUSES.has(
        String(selectedEvent.approval_status || '').trim()
      )
  );

  // 1. Fetch Venues, Department Events, Department Clearances & Campus-Wide Schedule
  const fetchFacilityData = useCallback(async () => {
    if (!profile?.department_id) return;
    setLoadingData(true);

    const [
      { data: venuesData },
      { data: eventsData },
      { data: allClearancesData },
    ] = await Promise.all([
      supabase
        .from('venues')
        .select('*')
        .order('venue_name', { ascending: true }),
      supabase
        .from('events')
        .select('event_id, title, approval_status, created_at')
        .eq('organizing_department_id', profile.department_id)
        .not('approval_status', 'in', '("Cancelled","Declined")')
        .order('created_at', { ascending: false }),
      supabase
        .from('facility_clearances')
        .select(`
          clearance_id,
          event_id,
          venue_id,
          event_date,
          start_time,
          end_time,
          clearance_status,
          remarks,
          created_at,
          venues ( venue_id, venue_name, max_capacity ),
          events!inner (
            event_id,
            title,
            organizing_department_id,
            departments ( department_code )
          )
        `)
        .order('event_date', { ascending: true }),
    ]);

    const activeVenues = venuesData || [];
    setVenues(activeVenues);

    const eligibleEvents = eventsData || [];
    setDeptEvents(eligibleEvents);
    if (eligibleEvents.length > 0) {
      setSelectedEventId((prev) => prev || eligibleEvents[0].event_id);
    }

    const allRows = allClearancesData || [];
    setCampusClearances(allRows);

    // Filter department-specific requests
    const myDeptRows = allRows
      .filter((row) => {
        const evt = Array.isArray(row.events) ? row.events[0] : row.events;
        return evt?.organizing_department_id === profile.department_id;
      })
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    setDeptRequests(myDeptRows);
    setLoadingData(false);
  }, [profile?.department_id]);

  useEffect(() => {
    fetchFacilityData();
  }, [fetchFacilityData]);

  // Submit New Facility Request
  const handleSubmitFacilityRequest = async (e) => {
    e.preventDefault();
    if (!profile?.department_id || !profile?.user_id) return;

    if (!selectedEventId || !selectedEvent) {
      setBanner({
        type: 'error',
        text: 'Please select an event first before requesting a campus venue.',
      });
      return;
    }

    if (!isEventEligibleForFacility) {
      setBanner({
        type: 'error',
        text: `Facility requests can only be submitted once the event status is "Project Proposal Approved" or "Approved" (current status: ${selectedEvent.approval_status}).`,
      });
      return;
    }

    if (!selectedVenueId || !eventDate || !startTime || !endTime) {
      setBanner({
        type: 'error',
        text: 'Please select a venue, date, start time, and end time.',
      });
      return;
    }

    if (endTime <= startTime) {
      setBanner({
        type: 'error',
        text: 'End time must be later than start time.',
      });
      return;
    }

    const chosenVenue = venues.find(
      (v) => String(v.venue_id) === String(selectedVenueId)
    );
    if (chosenVenue && !chosenVenue.is_active) {
      setBanner({
        type: 'error',
        text: `${chosenVenue.venue_name} is currently unavailable / under maintenance.`,
      });
      return;
    }

    // Check against approved bookings for conflict warning
    const conflict = campusClearances.find(
      (c) =>
        String(c.venue_id) === String(selectedVenueId) &&
        c.event_date === eventDate &&
        c.clearance_status === 'Approved' &&
        startTime < String(c.end_time).slice(0, 5) &&
        endTime > String(c.start_time).slice(0, 5)
    );

    if (conflict) {
      setBanner({
        type: 'error',
        text: `Time conflict: ${chosenVenue?.venue_name || 'This venue'} already has an approved booking on ${formatDateShort(eventDate)} during that slot.`,
      });
      return;
    }

    setSubmitting(true);
    setBanner(null);

    try {
      const { error: insertErr } = await supabase
        .from('facility_clearances')
        .insert({
          event_id: selectedEventId,
          venue_id: Number(selectedVenueId),
          event_date: eventDate,
          start_time: startTime,
          end_time: endTime,
          clearance_status: 'Pending Queue',
        });

      if (insertErr) throw insertErr;

      await supabase.from('audit_logs').insert({
        user_id: profile.user_id,
        action_performed: `FACILITY_REQUEST_SUBMITTED|${selectedEventId}|${chosenVenue?.venue_name || selectedVenueId}|${eventDate}|${startTime}-${endTime}`,
      });

      setSelectedVenueId('');
      setEventDate('');
      setStartTime('');
      setEndTime('');

      setBanner({
        type: 'success',
        text: 'Facility request submitted and queued for Admin Office clearance.',
      });

      await fetchFacilityData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Failed to submit facility request: ${err.message}`,
      });
    } finally {
      setSubmitting(false);
    }
  };

  // Open Reschedule Modal
  const openRescheduleModal = (reqRow) => {
    setRescheduleTarget(reqRow);
    setReschedVenueId(String(reqRow.venue_id));
    setReschedDate(reqRow.event_date || '');
    setReschedStart(String(reqRow.start_time || '').slice(0, 5));
    setReschedEnd(String(reqRow.end_time || '').slice(0, 5));
    setReschedReason('');
  };

  // Submit Reschedule Request (inserts new facility_clearance + reschedule row)
  const handleConfirmReschedule = async (e) => {
    e.preventDefault();
    if (!rescheduleTarget || !profile?.user_id) return;

    if (
      !reschedVenueId ||
      !reschedDate ||
      !reschedStart ||
      !reschedEnd ||
      !reschedReason.trim()
    ) {
      return;
    }

    setSubmittingResched(true);
    try {
      const { data: newClearance, error: newErr } = await supabase
        .from('facility_clearances')
        .insert({
          event_id: rescheduleTarget.event_id,
          venue_id: Number(reschedVenueId),
          event_date: reschedDate,
          start_time: reschedStart,
          end_time: reschedEnd,
          clearance_status: 'Pending Queue',
          remarks: `Reschedule requested: ${reschedReason.trim()}`,
        })
        .select('clearance_id')
        .single();

      if (newErr) throw newErr;

      await supabase.from('reschedule').insert({
        previous_clearance_id: rescheduleTarget.clearance_id,
        new_clearance_id: newClearance.clearance_id,
        requested_by_officer_id: profile.user_id,
        reason: reschedReason.trim(),
        reschedule_status: 'Pending',
      });

      await supabase.from('audit_logs').insert({
        user_id: profile.user_id,
        action_performed: `FACILITY_RESCHEDULE_REQUESTED|${rescheduleTarget.event_id}|${reschedDate}|${reschedStart}-${reschedEnd}`,
      });

      setRescheduleTarget(null);
      setBanner({
        type: 'success',
        text: 'Reschedule request submitted for Admin Office review.',
      });

      await fetchFacilityData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Reschedule request failed: ${err.message}`,
      });
    } finally {
      setSubmittingResched(false);
    }
  };

  // Map DB clearance_status to visual badge styling
  const renderClearanceBadge = (status) => {
    if (status === 'Approved') {
      return (
        <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
          Approved
        </span>
      );
    }
    if (status === 'Declined') {
      return (
        <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-red-50 text-red-700 border border-red-200/70 text-[11px] font-semibold">
          Rejected
        </span>
      );
    }
    if (status === 'Superseded') {
      return (
        <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-purple-50 text-purple-700 border border-purple-200/70 text-[11px] font-semibold">
          Revoked
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200/70 text-[11px] font-semibold">
        Pending
      </span>
    );
  };

  const displayedScheduleVenues = useMemo(() => {
    if (scheduleVenueFilter === 'all') return venues;
    return venues.filter(
      (v) => String(v.venue_id) === String(scheduleVenueFilter)
    );
  }, [venues, scheduleVenueFilter]);

  const headerSelectors = (
    <div className="flex items-center gap-6">
      <div>
        <p className="text-[10px] font-medium text-gray-400 leading-none">
          School Year
        </p>
        <select
          value={schoolYear}
          onChange={(e) => setSchoolYear(e.target.value)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
        >
          <option value="2026-2027">2026 – 2027</option>
          <option value="2025-2026">2025 – 2026</option>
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
          <option value="1st Semester">1st Semester</option>
          <option value="2nd Semester">2nd Semester</option>
          <option value="Summer">Summer</option>
        </select>
      </div>

      <button
        type="button"
        className="relative p-2 rounded-xl text-gray-500 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] transition-colors ml-2"
        aria-label="Notifications"
      >
        <Bell className="w-4 h-4" />
      </button>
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
            Facility Requests & Schedule
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            Request a campus venue, track clearance, and check availability before you book.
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

        {/* SECTION 1: NEW FACILITY REQUEST */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                New facility request
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Check the schedule below before choosing a venue and time.
              </p>
            </div>

            {deptEvents.length > 0 && (
              <div className="flex items-center gap-2">
                <label className="text-[11px] font-semibold text-gray-500 whitespace-nowrap">
                  For Event:
                </label>
                <select
                  value={selectedEventId}
                  onChange={(e) => setSelectedEventId(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-800 bg-[#FAFDFB] focus:outline-none focus:border-[#1D4B2C] max-w-xs truncate"
                >
                  {deptEvents.map((ev) => (
                    <option key={ev.event_id} value={ev.event_id}>
                      {ev.event_id} · {ev.title} ({ev.approval_status})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Event Selector Status Lock Notice */}
          {selectedEvent && !isEventEligibleForFacility && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200/80 text-xs text-amber-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span>
                Facility requests are locked until the Admin Office sets this event to{' '}
                <strong>Project Proposal Approved</strong> or <strong>Approved</strong>.
              </span>
              <span className="px-2.5 py-0.5 rounded bg-amber-100 font-semibold shrink-0 w-fit">
                Current: {selectedEvent.approval_status}
              </span>
            </div>
          )}

          <form onSubmit={handleSubmitFacilityRequest} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3.5">
              {/* Available Campus Venue */}
              <div className="lg:col-span-4">
                <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                  Available Campus Venue <span className="text-red-500">*</span>
                </label>
                <select
                  required
                  value={selectedVenueId}
                  onChange={(e) => setSelectedVenueId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                >
                  <option value="">Select an available venue</option>
                  {venues
                    .filter((v) => v.is_active)
                    .map((v) => (
                      <option key={v.venue_id} value={v.venue_id}>
                        {v.venue_name} ({v.max_capacity} seats)
                      </option>
                    ))}
                </select>
              </div>

              {/* Event Date */}
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                  Event Date <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                />
              </div>

              {/* Start Time */}
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                  Start Time <span className="text-red-500">*</span>
                </label>
                <input
                  type="time"
                  required
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                />
              </div>

              {/* End Time */}
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                  End Time <span className="text-red-500">*</span>
                </label>
                <input
                  type="time"
                  required
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-[11px] text-gray-400">
                All fields are required. Venue use is subject to Admin Office clearance.
              </p>

              {/* Submit Facility Request Button */}
              <button
                type="submit"
                disabled={!isEventEligibleForFacility || submitting}
                title={
                  !selectedEvent
                    ? 'Select an event first'
                    : !isEventEligibleForFacility
                      ? 'Event must be Approved or Project Proposal Approved before requesting a facility'
                      : 'Submit facility request'
                }
                className="px-5 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#1D4B2C] shrink-0"
              >
                {submitting ? 'Submitting...' : 'Submit Facility Request'}
              </button>
            </div>
          </form>
        </section>

        {/* SECTION 2: DEPARTMENT VENUE REQUESTS */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Department venue requests
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Track clearance and review remarks from the Admin Office.
              </p>
            </div>

            <span className="px-3 py-1 rounded-full bg-[#F2F7F4] border border-gray-200/80 text-[11px] font-semibold text-gray-600 shrink-0">
              {deptRequests.length}{' '}
              {deptRequests.length === 1 ? 'request' : 'requests'}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-y border-gray-100">
                  <th className="py-3 pr-4">VENUE</th>
                  <th className="py-3 px-3">DATE & TIME</th>
                  <th className="py-3 px-3">CLEARANCE STATUS</th>
                  <th className="py-3 px-3">ADMIN OFFICE REMARKS</th>
                  <th className="py-3 pl-3 text-right">ACTION</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {loadingData ? (
                  <tr>
                    <td colSpan="5" className="py-8 text-center text-gray-400">
                      Loading department venue requests...
                    </td>
                  </tr>
                ) : deptRequests.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="py-8 text-center text-gray-400">
                      No venue requests submitted yet for your department.
                    </td>
                  </tr>
                ) : (
                  deptRequests.map((req) => {
                    const venueObj = Array.isArray(req.venues)
                      ? req.venues[0]
                      : req.venues;
                    const evtObj = Array.isArray(req.events)
                      ? req.events[0]
                      : req.events;

                    return (
                      <tr
                        key={req.clearance_id}
                        className="hover:bg-[#F7FAF8] transition-colors"
                      >
                        <td className="py-3.5 pr-4">
                          <p className="font-bold text-gray-900">
                            {venueObj?.venue_name || `Venue #${req.venue_id}`}
                          </p>
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            {evtObj?.title || req.event_id}
                          </p>
                        </td>

                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <p className="font-semibold text-gray-800">
                            {formatDateShort(req.event_date)}
                          </p>
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            {formatTime12h(req.start_time)} –{' '}
                            {formatTime12h(req.end_time)}
                          </p>
                        </td>

                        <td className="py-3.5 px-3 whitespace-nowrap">
                          {renderClearanceBadge(req.clearance_status)}
                        </td>

                        <td className="py-3.5 px-3 text-gray-500">
                          {req.remarks ||
                            (req.clearance_status === 'Pending Queue'
                              ? 'Awaiting venue coordinator review.'
                              : req.clearance_status === 'Approved'
                                ? 'Cleared by Admin Office.'
                                : 'No remarks provided.')}
                        </td>

                        <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openRescheduleModal(req)}
                            className="px-3.5 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 shadow-2xs transition-colors"
                          >
                            Request Reschedule
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <p className="text-[11px] text-gray-400 pt-1">
            Showing all {deptRequests.length} department{' '}
            {deptRequests.length === 1 ? 'request' : 'requests'}
          </p>
        </section>

        {/* SECTION 3: FACILITY SCHEDULE (VIEW-ONLY MATRIX, MON–SUN, APPROVED ONLY) */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Facility schedule
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Campus-wide approved bookings across all active facilities. Check open slots before requesting.
              </p>
            </div>

            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F2F7F4] border border-gray-200/80 text-[11px] font-semibold text-gray-500 shrink-0">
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
                  onChange={(e) => setScheduleVenueFilter(e.target.value)}
                  className="px-3.5 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-800 bg-white focus:outline-none focus:border-[#1D4B2C]"
                >
                  <option value="all">
                    All active facilities ({venues.filter((v) => v.is_active).length})
                  </option>
                  {venues.map((v) => (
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
                <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-800">
                  <Calendar className="w-3.5 h-3.5 text-gray-400" />
                  <span>{dateRangeLabel}</span>
                </div>
              </div>
            </div>

            {/* Legend & Prev/Next Week Buttons */}
            <div className="flex items-center justify-between sm:justify-end gap-5">
              <div className="flex items-center gap-4 text-[11px] font-medium text-gray-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#1D4B2C]" />
                  Approved
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-gray-400" />
                  Unavailable
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setWeekStart((prev) => {
                      const d = new Date(prev);
                      d.setDate(d.getDate() - 7);
                      return d;
                    })
                  }
                  className="p-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-600"
                  aria-label="Previous week"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setWeekStart((prev) => {
                      const d = new Date(prev);
                      d.setDate(d.getDate() + 7);
                      return d;
                    })
                  }
                  className="p-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-600"
                  aria-label="Next week"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Weekly Facility Matrix Table (MON–SUN) */}
          <div className="overflow-x-auto border border-gray-200/80 rounded-2xl">
            <table className="w-full text-left border-collapse min-w-[1040px]">
              <thead>
                <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-500 border-b border-gray-200/80">
                  <th className="py-3.5 px-4 w-48 border-r border-gray-100">
                    CAMPUS VENUE
                  </th>
                  {weekDays.map((day) => (
                    <th
                      key={day.iso}
                      className="py-3.5 px-3 border-r last:border-r-0 border-gray-100"
                    >
                      {day.headerLabel}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {loadingData ? (
                  <tr>
                    <td colSpan="8" className="py-10 text-center text-gray-400">
                      Loading campus facility schedule...
                    </td>
                  </tr>
                ) : displayedScheduleVenues.length === 0 ? (
                  <tr>
                    <td colSpan="8" className="py-10 text-center text-gray-400">
                      No active campus venues found in Supabase.
                    </td>
                  </tr>
                ) : (
                  displayedScheduleVenues.map((venue) => (
                    <tr key={venue.venue_id} className="align-top">
                      {/* Venue Info Column */}
                      <td className="py-4 px-4 border-r border-gray-100 bg-white">
                        <p className="font-bold text-gray-900">
                          {venue.venue_name}
                        </p>
                        <p className="text-[11px] text-gray-400 mt-0.5">
                          {venue.max_capacity} seats ·{' '}
                          {venue.is_active ? 'Active' : 'Unavailable'}
                        </p>
                      </td>

                      {/* Day Cells (MON–SUN, Approved Clearances Only) */}
                      {weekDays.map((day) => {
                        if (!venue.is_active) {
                          return (
                            <td
                              key={day.iso}
                              className="p-2.5 border-r last:border-r-0 border-gray-100"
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

                        const cellBookings = campusClearances.filter(
                          (c) =>
                            c.venue_id === venue.venue_id &&
                            c.event_date === day.iso &&
                            c.clearance_status === 'Approved'
                        );

                        return (
                          <td
                            key={day.iso}
                            className="p-2.5 border-r last:border-r-0 border-gray-100 align-middle"
                          >
                            {cellBookings.length === 0 ? (
                              <span className="text-[11px] text-gray-300 px-2">
                                No bookings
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
              Times shown in Philippine Time (UTC+8). Only Admin-approved facility clearances are displayed on the schedule.
            </span>
            <span>View only · No direct booking</span>
          </div>
        </section>
      </div>

      {/* REQUEST RESCHEDULE MODAL */}
      {rescheduleTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmReschedule}
            className="bg-white rounded-2xl border border-gray-200 max-w-lg w-full p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-3.5">
              <div>
                <h3 className="text-base font-bold text-gray-900">
                  Request Facility Reschedule
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Submit an updated venue or schedule proposal for Admin Office approval.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                  Campus Venue
                </label>
                <select
                  required
                  value={reschedVenueId}
                  onChange={(e) => setReschedVenueId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                >
                  {venues
                    .filter((v) => v.is_active)
                    .map((v) => (
                      <option key={v.venue_id} value={v.venue_id}>
                        {v.venue_name} ({v.max_capacity} seats)
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                  New Event Date
                </label>
                <input
                  type="date"
                  required
                  value={reschedDate}
                  onChange={(e) => setReschedDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                    Start
                  </label>
                  <input
                    type="time"
                    required
                    value={reschedStart}
                    onChange={(e) => setReschedStart(e.target.value)}
                    className="w-full px-2.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                    End
                  </label>
                  <input
                    type="time"
                    required
                    value={reschedEnd}
                    onChange={(e) => setReschedEnd(e.target.value)}
                    className="w-full px-2.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                  />
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                  Reason for Rescheduling <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  placeholder="Explain why the date, time, or venue needs to be updated..."
                  value={reschedReason}
                  onChange={(e) => setReschedReason(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingResched}
                className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50"
              >
                {submittingResched ? 'Submitting...' : 'Submit Reschedule'}
              </button>
            </div>
          </form>
        </div>
      )}
    </SidebarLayout>
  );
}