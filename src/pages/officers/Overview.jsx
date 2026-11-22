import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  LayoutGrid,
  Users,
  Plus,
  CalendarDays,
  Send,
  ClipboardCheck,
  Bell,
  Clock,
  Calendar,
  CheckCircle2,
  ChevronRight,
  ArrowRight,
  Info,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const OFFICER_NAV_ITEMS = [
  { label: 'Overview', to: '/officers/overview', icon: LayoutGrid },
  { label: 'Student Masterlist', to: '/officers/masterlist', icon: Users },
  { label: 'Events', to: '/officers/events', icon: CalendarDays },
  { label: 'Facility Requests & Schedule', to: '/officers/facilities', icon: CalendarDays },
  { label: 'Publish & Event Setup', to: '/officers/publish-event', icon: Send },
  { label: 'Attendance & Evaluation Control', to: '/officers/attendance', icon: ClipboardCheck },
];

const normalizeSchoolYear = (sy) =>
  String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();

export default function Overview() {
  const { profile } = useAuth();
  const navigate = useNavigate();

  // Header Academic Period State (normalized hyphens for Supabase queries)
  const [schoolYear, setSchoolYear] = useState('2026-2027');
  const [semester, setSemester] = useState('1st Semester');

  // Dashboard Metrics & Lists (100% Supabase-backed)
  const [totalStudents, setTotalStudents] = useState(0);
  const [attendanceRate, setAttendanceRate] = useState('0.0%');
  const [events, setEvents] = useState([]);
  const [venues, setVenues] = useState([]);
  const [loading, setLoading] = useState(true);

  // Event Requests Filter Tab
  const [requestTab, setRequestTab] = useState('all'); // 'all' | 'pending' | 'approved' | 'drafts'

  // Quick Draft Form State
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDate, setDraftDate] = useState('');
  const [draftVenueId, setDraftVenueId] = useState('');
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftFeedback, setDraftFeedback] = useState('');

  const fetchDashboardData = useCallback(async () => {
    if (!profile?.department_id) return;
    setLoading(true);

    const targetSY = normalizeSchoolYear(schoolYear);

    const [
      { data: deptUsers },
      { data: masterlistsData },
      { data: deptEvents },
      { data: activeVenues },
      { data: auditLogsData },
    ] = await Promise.all([
      supabase
        .from('users')
        .select('user_id, dwcc_id_number, account_status, roles!inner ( role_name )')
        .eq('department_id', profile.department_id),
      supabase
        .from('masterlists')
        .select('masterlist_id, school_year, semester, is_active, uploaded_at')
        .eq('department_id', profile.department_id)
        .eq('semester', semester)
        .order('uploaded_at', { ascending: false }),
      supabase
        .from('events')
        .select(`
          event_id,
          title,
          audience_scope,
          approval_status,
          evaluation_unlocked,
          created_at,
          facility_clearances (
            clearance_id,
            event_date,
            start_time,
            end_time,
            clearance_status,
            venues ( venue_name )
          ),
          event_registrations ( registration_id, registration_status ),
          attendance_logs ( attendance_id )
        `)
        .eq('organizing_department_id', profile.department_id)
        .order('created_at', { ascending: false }),
      supabase
        .from('venues')
        .select('venue_id, venue_name')
        .eq('is_active', true)
        .order('venue_name', { ascending: true }),
      supabase
        .from('audit_logs')
        .select('action_performed')
        .or('action_performed.ilike.EVENT_PUBLISHED|%,action_performed.ilike.EVENT_DRAFT_CREATED|%'),
    ]);

    // 1. Exclude Department Advisers & Admins from student counts
    const excludedIds = new Set();
    (deptUsers || []).forEach((u) => {
      const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
      const roleName = (roleObj?.role_name || '').toLowerCase();
      if (
        (roleName.includes('adviser') || roleName.includes('admin')) &&
        u.dwcc_id_number
      ) {
        excludedIds.add(u.dwcc_id_number.trim().toLowerCase());
      }
    });

    // 2. Count Enrolled Students from Active Term Masterlist (`masterlists` + `masterlist_entries`)
    const matchingLists = (masterlistsData || []).filter(
      (m) => normalizeSchoolYear(m.school_year) === targetSY
    );
    if (matchingLists.length > 0) {
      const activeMl =
        matchingLists.find((m) => m.is_active) || matchingLists[0];
      const { data: entries } = await supabase
        .from('masterlist_entries')
        .select('dwcc_id_number')
        .eq('masterlist_id', activeMl.masterlist_id);

      const validCount = (entries || []).filter((entry) => {
        const idNorm = (entry.dwcc_id_number || '').trim().toLowerCase();
        return idNorm && !excludedIds.has(idNorm);
      }).length;

      setTotalStudents(validCount);
    } else {
      setTotalStudents(0);
    }

    // 3. Track Published & Draft Event IDs from `audit_logs`
    const publishedIds = new Set();
    const draftIds = new Set();
    (auditLogsData || []).forEach((log) => {
      const parts = String(log.action_performed || '').split('|');
      if (parts[0] === 'EVENT_PUBLISHED' && parts[1]) {
        publishedIds.add(parts[1]);
      }
      if (parts[0] === 'EVENT_DRAFT_CREATED' && parts[1]) {
        draftIds.add(parts[1]);
      }
    });

    setVenues(activeVenues || []);

    const normalizedEvents = (deptEvents || []).map((ev) => {
      const clearances = Array.isArray(ev.facility_clearances)
        ? ev.facility_clearances
        : ev.facility_clearances
        ? [ev.facility_clearances]
        : [];
      const primaryFc =
        clearances.find((c) => c.clearance_status === 'Approved') ||
        clearances[0] ||
        null;
      const venueObj = Array.isArray(primaryFc?.venues)
        ? primaryFc.venues[0]
        : primaryFc?.venues;

      const validRegs = (ev.event_registrations || []).filter((r) =>
        ['Registered', 'Walk-In Pre-Added'].includes(r.registration_status)
      );

      const isPublished = publishedIds.has(String(ev.event_id));
      const isDraft =
        draftIds.has(String(ev.event_id)) &&
        ev.approval_status !== 'Approved' &&
        !isPublished;
      const hasPendingClearance = clearances.some(
        (c) => c.clearance_status === 'Pending Queue'
      );

      return {
        ...ev,
        displayCode: String(ev.event_id).startsWith('EVT-')
          ? ev.event_id
          : `EVT-${new Date(ev.created_at || Date.now()).getFullYear()}-${String(
              ev.event_id
            ).padStart(3, '0')}`,
        eventDate: primaryFc?.event_date || null,
        startTime: primaryFc?.start_time || null,
        endTime: primaryFc?.end_time || null,
        venueName: venueObj?.venue_name || 'Online / TBA',
        regCount: validRegs.length,
        attCount: (ev.attendance_logs || []).length,
        isPublished,
        isDraft,
        hasPendingClearance,
        displayStatus: isPublished
          ? 'Published'
          : isDraft
          ? 'Draft'
          : ev.approval_status === 'Approved' && hasPendingClearance
          ? 'Facility Pending'
          : ev.approval_status,
      };
    });

    setEvents(normalizedEvents);

    // 4. Compute Live Attendance Rate from Supabase Registrations & Attendance Logs
    const totalRegs = normalizedEvents.reduce((sum, e) => sum + e.regCount, 0);
    const totalAtt = normalizedEvents.reduce((sum, e) => sum + e.attCount, 0);
    if (totalRegs > 0) {
      const pct = Math.min(100, (totalAtt / totalRegs) * 100).toFixed(1);
      setAttendanceRate(`${pct}%`);
    } else {
      setAttendanceRate('0.0%');
    }

    setLoading(false);
  }, [profile?.department_id, schoolYear, semester]);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  // Derived Counts from Live Events & Facility Clearances
  const pendingEvents = useMemo(
    () =>
      events.filter((e) => {
        if (e.isDraft) return false;
        const isEventPending = ['Pending Queue', 'Pending Review'].includes(
          e.approval_status
        );
        return isEventPending || e.hasPendingClearance;
      }),
    [events]
  );

  const approvedEvents = useMemo(
    () =>
      events.filter(
        (e) => e.approval_status === 'Approved' && !e.isPublished
      ),
    [events]
  );

  const draftEvents = useMemo(
    () => events.filter((e) => e.isDraft),
    [events]
  );

  const upcomingEvents = useMemo(
    () =>
      events.filter(
        (e) => e.approval_status === 'Approved' || e.isPublished
      ),
    [events]
  );

  const openEvalEvents = useMemo(
    () => events.filter((e) => e.evaluation_unlocked),
    [events]
  );

  const filteredRequests = useMemo(() => {
    if (requestTab === 'pending') return pendingEvents;
    if (requestTab === 'approved') {
      return events.filter((e) => e.approval_status === 'Approved');
    }
    if (requestTab === 'drafts') return draftEvents;
    return events;
  }, [events, requestTab, pendingEvents, draftEvents]);

  const handleSaveQuickDraft = async (e) => {
    e.preventDefault();
    if (!draftTitle.trim() || !draftDate || !profile?.department_id) return;
    setSavingDraft(true);
    setDraftFeedback('');

    try {
      const generatedEventId = `EVT-${new Date().getFullYear()}-${String(
        Math.floor(100 + Math.random() * 900)
      )}`;

      const { data: createdEvent, error: evErr } = await supabase
        .from('events')
        .insert({
          event_id: generatedEventId,
          title: draftTitle.trim(),
          organizing_department_id: profile.department_id,
          created_by_officer_id: profile.user_id,
          audience_scope: 'Department Exclusive',
          approval_status: 'Pending Queue',
        })
        .select('event_id')
        .single();

      if (evErr) throw evErr;

      const targetEventId = createdEvent?.event_id || generatedEventId;

      if (draftVenueId) {
        await supabase.from('facility_clearances').insert({
          event_id: targetEventId,
          venue_id: Number(draftVenueId),
          event_date: draftDate,
          start_time: '08:00:00',
          end_time: '12:00:00',
          clearance_status: 'Pending Queue',
        });
      }

      await supabase.from('audit_logs').insert({
        user_id: profile.user_id,
        action_performed: `EVENT_DRAFT_CREATED|${targetEventId}|${draftTitle.trim()}`,
      });

      setDraftTitle('');
      setDraftDate('');
      setDraftVenueId('');
      setDraftFeedback(
        'Event draft saved! Complete full details under Create Event Request.'
      );
      await fetchDashboardData();
    } catch (err) {
      setDraftFeedback(`Unable to save draft: ${err.message}`);
    } finally {
      setSavingDraft(false);
    }
  };

  const formatDate = (isoDate) => {
    if (!isoDate) return 'Date TBA';
    const [y, m, d] = String(isoDate).split('-').map(Number);
    if (!y || !m || !d) return isoDate;
    return new Date(y, m - 1, d).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const formatTimeRange = (start, end) => {
    if (!start || !end) return 'Schedule TBA';
    const fmt = (t) => {
      const [h, m] = String(t).split(':');
      const hour = Number(h);
      const suffix = hour >= 12 ? 'PM' : 'AM';
      const h12 = hour % 12 || 12;
      return `${h12}:${m} ${suffix}`;
    };
    return `${fmt(start)} – ${fmt(end)}`;
  };

  const getMonthDayBadge = (isoDate) => {
    if (!isoDate) return { month: 'TBA', day: '--' };
    const [y, m, d] = String(isoDate).split('-').map(Number);
    const dt = y && m && d ? new Date(y, m - 1, d) : new Date(isoDate);
    return {
      month: dt.toLocaleDateString('en-US', { month: 'short' }).toUpperCase(),
      day: String(dt.getDate()).padStart(2, '0'),
    };
  };

  const getStatusBadgeStyle = (status) => {
    switch (status) {
      case 'Pending Queue':
      case 'Pending Review':
      case 'Facility Pending':
        return 'bg-amber-50 text-amber-800 border border-amber-200/80';
      case 'Approved':
        return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]';
      case 'Published':
        return 'bg-sky-50 text-sky-800 border border-sky-200/80';
      case 'Declined':
      case 'Cancelled':
        return 'bg-red-50 text-red-700 border border-red-200/80';
      default:
        return 'bg-gray-100 text-gray-600 border border-gray-200/80';
    }
  };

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
        onClick={() => navigate('/officers/facilities')}
        className="relative p-2 rounded-xl text-gray-500 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] transition-colors ml-2"
        aria-label="Notifications"
      >
        <Bell className="w-4 h-4" />
        {pendingEvents.length > 0 && (
          <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-amber-500" />
        )}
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
        {/* HERO SECTION */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
              {profile?.departments?.department_name || 'DEPARTMENT WORKSPACE'}
            </p>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
              Your department, at a glance.
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Manage students, coordinate events, and keep campus life moving.
            </p>
          </div>

          <button
            type="button"
            onClick={() => navigate('/officers/create-event')}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors shadow-2xs shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Create event request</span>
          </button>
        </div>

        {/* 4-CARD KPI SUMMARY STRIP */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Total Students */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500">
                Total students
              </span>
              <div className="w-8 h-8 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center">
                <Users className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-gray-900 tracking-tight">
                {loading ? '—' : totalStudents.toLocaleString()}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Enrolled this semester
              </p>
            </div>
          </div>

          {/* Pending Requests */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500">
                Pending requests
              </span>
              <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
                <Clock className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-gray-900 tracking-tight">
                {loading ? '—' : String(pendingEvents.length).padStart(2, '0')}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">Awaiting review</p>
            </div>
          </div>

          {/* Upcoming Events */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500">
                Upcoming events
              </span>
              <div className="w-8 h-8 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center">
                <Calendar className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-gray-900 tracking-tight">
                {loading ? '—' : String(upcomingEvents.length).padStart(2, '0')}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Scheduled this semester
              </p>
            </div>
          </div>

          {/* Attendance Rate */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-500">
                Attendance rate
              </span>
              <div className="w-8 h-8 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center">
                <CheckCircle2 className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-2xl font-bold text-gray-900 tracking-tight">
                {loading ? '—' : attendanceRate}
              </p>
              <p className="text-[11px] font-semibold text-[#1D4B2C] mt-1">
                Verified via RFID check-in
              </p>
            </div>
          </div>
        </div>

        {/* MIDDLE ROW: EVENT REQUESTS TABLE (8 cols) + COMING UP NEXT (4 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Event Requests Panel */}
          <section className="lg:col-span-8 rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-gray-900">
                    Event requests
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Track approvals and keep your activities on course.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => navigate('/officers/facilities')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:underline shrink-0"
                >
                  <span>View all</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Filter Pills */}
              <div className="flex items-center gap-2 mt-4 pb-4 border-b border-gray-100 flex-wrap">
                {[
                  { id: 'all', label: 'All requests' },
                  {
                    id: 'pending',
                    label: `Pending (${pendingEvents.length})`,
                  },
                  { id: 'approved', label: 'Approved' },
                  { id: 'drafts', label: `Drafts (${draftEvents.length})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRequestTab(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      requestTab === tab.id
                        ? 'bg-[#E1EFE6] text-[#1D4B2C]'
                        : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Table */}
              <div className="overflow-x-auto mt-2">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                      <th className="py-3 pr-4">EVENT NAME</th>
                      <th className="py-3 px-3">EVENT DATE</th>
                      <th className="py-3 px-3">VENUE</th>
                      <th className="py-3 pl-3 text-right">STATUS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-xs">
                    {loading ? (
                      <tr>
                        <td
                          colSpan="4"
                          className="py-8 text-center text-gray-400"
                        >
                          Loading department requests...
                        </td>
                      </tr>
                    ) : filteredRequests.length === 0 ? (
                      <tr>
                        <td
                          colSpan="4"
                          className="py-8 text-center text-gray-400"
                        >
                          No event requests match this filter.
                        </td>
                      </tr>
                    ) : (
                      filteredRequests.slice(0, 5).map((ev) => (
                        <tr
                          key={ev.event_id}
                          onClick={() => navigate('/officers/publish-event')}
                          className="hover:bg-[#F7FAF8] cursor-pointer transition-colors group"
                        >
                          <td className="py-3.5 pr-4">
                            <p className="font-bold text-gray-900 group-hover:text-[#1D4B2C] transition-colors">
                              {ev.title}
                            </p>
                            <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                              {ev.displayCode}
                            </p>
                          </td>
                          <td className="py-3.5 px-3 text-gray-600 whitespace-nowrap">
                            {formatDate(ev.eventDate)}
                          </td>
                          <td className="py-3.5 px-3 text-gray-600">
                            {ev.venueName}
                          </td>
                          <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <span
                                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${getStatusBadgeStyle(
                                  ev.displayStatus
                                )}`}
                              >
                                {ev.displayStatus}
                              </span>
                              <ChevronRight className="w-3.5 h-3.5 text-gray-300 group-hover:text-gray-600" />
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* Coming Up Next Card */}
          <section className="lg:col-span-4 rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-start justify-between">
                <div>
                  <h2 className="text-base font-bold text-gray-900">
                    Coming up next
                  </h2>
                  <p className="text-xs text-gray-400 mt-0.5">
                    {new Date().toLocaleDateString('en-US', {
                      month: 'long',
                      year: 'numeric',
                    })}
                  </p>
                </div>
                <div className="w-8 h-8 rounded-lg bg-[#F2F7F4] text-gray-500 flex items-center justify-center">
                  <Calendar className="w-4 h-4" />
                </div>
              </div>

              <div className="mt-5 space-y-4">
                {upcomingEvents.length === 0 ? (
                  <p className="text-xs text-gray-400 py-6 text-center">
                    No upcoming approved or published events yet.
                  </p>
                ) : (
                  upcomingEvents.slice(0, 3).map((ev) => {
                    const badge = getMonthDayBadge(ev.eventDate);
                    return (
                      <div
                        key={ev.event_id}
                        className="flex items-start gap-3.5 pb-3.5 border-b border-gray-100 last:border-b-0 last:pb-0"
                      >
                        <div className="w-11 h-12 rounded-xl bg-[#1D4B2C] text-white flex flex-col items-center justify-center shrink-0">
                          <span className="text-[9px] font-bold tracking-wider uppercase text-emerald-200">
                            {badge.month}
                          </span>
                          <span className="text-sm font-bold leading-tight">
                            {badge.day}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-gray-900 truncate">
                            {ev.title}
                          </p>
                          <p className="text-[11px] text-gray-500 mt-0.5">
                            {formatTimeRange(ev.startTime, ev.endTime)}
                          </p>
                          <p className="text-[11px] text-gray-400 truncate">
                            {ev.venueName}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigate('/officers/facilities')}
              className="mt-5 pt-4 border-t border-gray-100 w-full flex items-center justify-between text-xs font-semibold text-[#1D4B2C] hover:underline"
            >
              <span>View facility schedule</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </section>
        </div>

        {/* BOTTOM ROW: START A NEW EVENT REQUEST (8 cols) + YOUR NEXT STEPS (4 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Quick Draft Form Card */}
          <section className="lg:col-span-8 rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-base font-bold text-gray-900">
                  Start a new event request
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Plan something great for your department.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-md bg-gray-100 text-gray-600 text-[11px] font-semibold">
                Draft
              </span>
            </div>

            {draftFeedback && (
              <div className="mt-4 p-3 rounded-xl bg-[#F2F7F4] border border-[#D4E4DA] text-xs text-[#1D4B2C] font-medium">
                {draftFeedback}
              </div>
            )}

            <form onSubmit={handleSaveQuickDraft} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
                <div className="sm:col-span-5">
                  <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                    Event title <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. IT Innovation Summit"
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                    Proposed date <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={draftDate}
                    onChange={(e) => setDraftDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                    Preferred facility
                  </label>
                  <select
                    value={draftVenueId}
                    onChange={(e) => setDraftVenueId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                  >
                    <option value="">Select a facility (or Online)</option>
                    {venues.map((v) => (
                      <option key={v.venue_id} value={v.venue_id}>
                        {v.venue_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <p className="text-[11px] text-gray-400">* Required fields</p>

              <div className="pt-4 border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-[11px] text-gray-400">
                  <Info className="w-3.5 h-3.5 shrink-0" />
                  <span>Requests are subject to Admin Office approval.</span>
                </div>

                <button
                  type="submit"
                  disabled={savingDraft}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-50 shrink-0"
                >
                  <span>{savingDraft ? 'Saving...' : 'Save draft'}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          </section>

          {/* Your Next Steps Card */}
          <section className="lg:col-span-4 rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs flex flex-col justify-between">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Your next steps
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                A little progress goes a long way.
              </p>

              <div className="mt-5 space-y-3.5">
                {/* Step 1: Pending Requests (Events + Facility Clearances) */}
                <button
                  type="button"
                  onClick={() => navigate('/officers/facilities')}
                  className="w-full flex items-center justify-between gap-3 p-2.5 rounded-xl hover:bg-[#F7FAF8] transition-colors text-left group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-lg bg-amber-50 text-amber-800 text-xs font-bold flex items-center justify-center shrink-0">
                      {String(pendingEvents.length).padStart(2, '0')}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-gray-900 truncate">
                        Review pending requests
                      </p>
                      <p className="text-[11px] text-gray-400 truncate">
                        {pendingEvents.length} requests need your attention
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-gray-400 group-hover:text-[#1D4B2C] shrink-0" />
                </button>

                {/* Step 2: Approved Events Ready to Publish */}
                <button
                  type="button"
                  onClick={() => navigate('/officers/publish-event')}
                  className="w-full flex items-center justify-between gap-3 p-2.5 rounded-xl hover:bg-[#F7FAF8] transition-colors text-left group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-lg bg-sky-50 text-sky-800 text-xs font-bold flex items-center justify-center shrink-0">
                      {String(approvedEvents.length).padStart(2, '0')}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-gray-900 truncate">
                        Publish approved events
                      </p>
                      <p className="text-[11px] text-gray-400 truncate">
                        {approvedEvents.length} events are ready to go live
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-gray-400 group-hover:text-[#1D4B2C] shrink-0" />
                </button>

                {/* Step 3: Open Evaluations */}
                <button
                  type="button"
                  onClick={() => navigate('/officers/attendance')}
                  className="w-full flex items-center justify-between gap-3 p-2.5 rounded-xl hover:bg-[#F7FAF8] transition-colors text-left group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] text-xs font-bold flex items-center justify-center shrink-0">
                      {String(openEvalEvents.length).padStart(2, '0')}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-gray-900 truncate">
                        Manage event evaluations
                      </p>
                      <p className="text-[11px] text-gray-400 truncate">
                        {openEvalEvents.length} evaluation forms currently active
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-gray-400 group-hover:text-[#1D4B2C] shrink-0" />
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </SidebarLayout>
  );
}