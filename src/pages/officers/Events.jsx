import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Bell,
    Plus,
    Search,
    Calendar,
    MapPin,
    Users,
    ArrowUpRight,
    Clock,
    CheckCircle2,
    ClipboardCheck,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const normalizeSchoolYear = (sy) =>
    String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();

function formatDateShort(dateStr) {
    if (!dateStr) return 'Date TBA';
    const [y, m, d] = String(dateStr).split('-').map(Number);
    const dt = y && m && d ? new Date(y, m - 1, d) : new Date(dateStr);
    if (Number.isNaN(dt.getTime())) return dateStr;
    return dt.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    });
}

function formatTimeRange(start, end) {
    if (!start || !end) return 'Schedule TBA';
    const fmt = (t) => {
        const [h, m] = String(t).split(':');
        const hour = Number(h);
        const suffix = hour >= 12 ? 'PM' : 'AM';
        const h12 = hour % 12 || 12;
        return `${h12}:${m} ${suffix}`;
    };
    return `${fmt(start)} – ${fmt(end)}`;
}

// Determine semester window for filtering events by event_date or created_at
function matchesSemesterWindow(dateStr, schoolYear, semester) {
    if (!dateStr) return true;
    const dt = new Date(dateStr);
    if (Number.isNaN(dt.getTime())) return true;

    const [startYearStr, endYearStr] = normalizeSchoolYear(schoolYear).split('-');
    const startYear = Number(startYearStr);
    const endYear = Number(endYearStr);
    if (!startYear || !endYear) return true;

    const year = dt.getFullYear();
    const month = dt.getMonth() + 1; // 1 - 12

    if (semester === '1st Semester') {
        return year === startYear && month >= 7 && month <= 12;
    }
    if (semester === '2nd Semester') {
        return year === endYear && month >= 1 && month <= 5;
    }
    if (semester === 'Summer') {
        return year === endYear && month >= 6 && month <= 7;
    }
    return true;
}

export default function Events() {
    const { profile } = useAuth();
    const navigate = useNavigate();

    // Header Academic Period State
    const [schoolYear, setSchoolYear] = useState('2026-2027');
    const [semester, setSemester] = useState('1st Semester');

    // Live Supabase Events State
    const [events, setEvents] = useState([]);
    const [loading, setLoading] = useState(true);

    // Filters
    const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'Published' | 'Approved' | 'Pending' | 'Declined'
    const [searchQuery, setSearchQuery] = useState('');

    const departmentName =
        profile?.departments?.department_name || 'Department Workspace';

    const fetchSemesterEvents = useCallback(async () => {
        if (!profile?.department_id) return;
        setLoading(true);

        const [{ data: deptEvents }, { data: pubLogs }] = await Promise.all([
            supabase
                .from('events')
                .select(`
          event_id,
          title,
          description,
          audience_scope,
          max_registration_limit,
          registration_deadline,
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
                .from('audit_logs')
                .select('action_performed')
                .ilike('action_performed', 'EVENT_PUBLISHED|%'),
        ]);

        const publishedSet = new Set();
        (pubLogs || []).forEach((log) => {
            const parts = String(log.action_performed || '').split('|');
            if (parts[1]) publishedSet.add(parts[1]);
        });

        const mapped = (deptEvents || []).map((ev) => {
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

            const isPublished = publishedSet.has(String(ev.event_id));
            const regCount = (ev.event_registrations || []).filter((r) =>
                ['Registered', 'Walk-In Pre-Added'].includes(r.registration_status)
            ).length;
            const attCount = (ev.attendance_logs || []).length;

            const anchorDate =
                primaryFc?.event_date || ev.registration_deadline || ev.created_at;

            return {
                ...ev,
                eventDate: primaryFc?.event_date || null,
                startTime: primaryFc?.start_time || null,
                endTime: primaryFc?.end_time || null,
                venueName: venueObj?.venue_name || 'Online / Campus TBA',
                clearanceStatus: primaryFc?.clearance_status || null,
                regCount,
                attCount,
                isPublished,
                anchorDate,
                displayStatus: isPublished ? 'Published' : ev.approval_status,
            };
        });

        setEvents(mapped);
        setLoading(false);
    }, [profile?.department_id]);

    useEffect(() => {
        fetchSemesterEvents();
    }, [fetchSemesterEvents]);

    // Filter by Selected School Year & Semester
    const semesterScopedEvents = useMemo(
        () =>
            events.filter((ev) =>
                matchesSemesterWindow(ev.anchorDate, schoolYear, semester)
            ),
        [events, schoolYear, semester]
    );

    // Filter by Status Pill & Search Query
    const filteredEvents = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return semesterScopedEvents.filter((ev) => {
            if (statusFilter === 'Published' && !ev.isPublished) return false;
            if (
                statusFilter === 'Approved' &&
                !(ev.approval_status === 'Approved' && !ev.isPublished)
            ) {
                return false;
            }
            if (
                statusFilter === 'Pending' &&
                !['Pending Queue', 'Pending Review'].includes(ev.approval_status)
            ) {
                return false;
            }
            if (
                statusFilter === 'Declined' &&
                !['Declined', 'Cancelled'].includes(ev.approval_status)
            ) {
                return false;
            }

            if (!q) return true;
            return (
                ev.title.toLowerCase().includes(q) ||
                String(ev.event_id).toLowerCase().includes(q) ||
                ev.venueName.toLowerCase().includes(q)
            );
        });
    }, [semesterScopedEvents, statusFilter, searchQuery]);

    // Semester KPI Counts
    const kpiCounts = useMemo(() => {
        let published = 0;
        let approved = 0;
        let pending = 0;

        semesterScopedEvents.forEach((ev) => {
            if (ev.isPublished) published += 1;
            else if (ev.approval_status === 'Approved') approved += 1;
            else if (['Pending Queue', 'Pending Review'].includes(ev.approval_status)) {
                pending += 1;
            }
        });

        return {
            total: semesterScopedEvents.length,
            published,
            approved,
            pending,
        };
    }, [semesterScopedEvents]);

    const getStatusBadgeStyle = (status) => {
        switch (status) {
            case 'Published':
                return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]';
            case 'Approved':
                return 'bg-sky-50 text-sky-800 border border-sky-200/80';
            case 'Pending Queue':
            case 'Pending Review':
                return 'bg-amber-50 text-amber-800 border border-amber-200/80';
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
                {/* PAGE HEADER WITH CREATE EVENT BUTTON */}
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                    <div>
                        <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                            {departmentName}
                        </p>
                        <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
                            Department Events
                        </h1>
                        <p className="text-xs text-gray-500 mt-1">
                            View and manage all scheduled, approved, and pending events across {semester} ({normalizeSchoolYear(schoolYear)}).
                        </p>
                    </div>

                    <button
                        type="button"
                        onClick={() => navigate('/officers/events/create')}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors shadow-2xs shrink-0"
                    >
                        <Plus className="w-4 h-4" />
                        <span>Create Event</span>
                    </button>
                </div>

                {/* SEMESTER SUMMARY KPI STRIP */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-center justify-between">
                        <div>
                            <p className="text-xs font-medium text-gray-500">Total Events</p>
                            <p className="text-2xl font-bold text-gray-900 mt-1">
                                {loading ? '—' : kpiCounts.total}
                            </p>
                        </div>
                        <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center">
                            <Calendar className="w-4 h-4" />
                        </div>
                    </div>

                    <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-center justify-between">
                        <div>
                            <p className="text-xs font-medium text-gray-500">Published Live</p>
                            <p className="text-2xl font-bold text-gray-900 mt-1">
                                {loading ? '—' : kpiCounts.published}
                            </p>
                        </div>
                        <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center">
                            <CheckCircle2 className="w-4 h-4" />
                        </div>
                    </div>

                    <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-center justify-between">
                        <div>
                            <p className="text-xs font-medium text-gray-500">Ready to Publish</p>
                            <p className="text-2xl font-bold text-gray-900 mt-1">
                                {loading ? '—' : kpiCounts.approved}
                            </p>
                        </div>
                        <div className="w-9 h-9 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center">
                            <ArrowUpRight className="w-4 h-4" />
                        </div>
                    </div>

                    <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-center justify-between">
                        <div>
                            <p className="text-xs font-medium text-gray-500">Pending Approval</p>
                            <p className="text-2xl font-bold text-gray-900 mt-1">
                                {loading ? '—' : kpiCounts.pending}
                            </p>
                        </div>
                        <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
                            <Clock className="w-4 h-4" />
                        </div>
                    </div>
                </div>

                {/* SEMESTER EVENTS DIRECTORY CARD */}
                <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
                    {/* Filter Tabs + Search */}
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-gray-100">
                        <div className="flex items-center gap-2 flex-wrap">
                            {[
                                { id: 'all', label: `All (${kpiCounts.total})` },
                                { id: 'Published', label: `Published (${kpiCounts.published})` },
                                { id: 'Approved', label: `Approved (${kpiCounts.approved})` },
                                { id: 'Pending', label: `Pending (${kpiCounts.pending})` },
                                { id: 'Declined', label: 'Declined / Cancelled' },
                            ].map((tab) => (
                                <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() => setStatusFilter(tab.id)}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${statusFilter === tab.id
                                            ? 'bg-[#E1EFE6] text-[#1D4B2C]'
                                            : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800'
                                        }`}
                                >
                                    {tab.label}
                                </button>
                            ))}
                        </div>

                        <div className="relative w-full md:w-64">
                            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Search event title, ID, or venue..."
                                className="w-full pl-8 pr-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C]"
                            />
                        </div>
                    </div>

                    {/* Events Table */}
                    <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-y border-gray-100">
                                    <th className="py-3 px-4">EVENT</th>
                                    <th className="py-3 px-3">DATE & TIME</th>
                                    <th className="py-3 px-3">VENUE</th>
                                    <th className="py-3 px-3">PARTICIPATION</th>
                                    <th className="py-3 px-3">STATUS</th>
                                    <th className="py-3 px-4 text-right">ACTIONS</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 text-xs">
                                {loading ? (
                                    <tr>
                                        <td colSpan="6" className="py-10 text-center text-gray-400">
                                            Loading semester events from Supabase...
                                        </td>
                                    </tr>
                                ) : filteredEvents.length === 0 ? (
                                    <tr>
                                        <td colSpan="6" className="py-10 text-center text-gray-400">
                                            No events found for {semester} ({normalizeSchoolYear(schoolYear)}). Click{' '}
                                            <button
                                                type="button"
                                                onClick={() => navigate('/officers/create-event')}
                                                className="font-bold text-[#1D4B2C] underline"
                                            >
                                                Create Event
                                            </button>{' '}
                                            to propose one.
                                        </td>
                                    </tr>
                                ) : (
                                    filteredEvents.map((ev) => (
                                        <tr
                                            key={ev.event_id}
                                            className="hover:bg-[#F7FAF8] transition-colors"
                                        >
                                            <td className="py-4 px-4">
                                                <p className="font-bold text-gray-900">{ev.title}</p>
                                                <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                                                    {ev.event_id} · {ev.audience_scope}
                                                </p>
                                            </td>

                                            <td className="py-4 px-3 whitespace-nowrap">
                                                <p className="font-semibold text-gray-800">
                                                    {formatDateShort(ev.eventDate)}
                                                </p>
                                                <p className="text-[11px] text-gray-400 mt-0.5">
                                                    {formatTimeRange(ev.startTime, ev.endTime)}
                                                </p>
                                            </td>

                                            <td className="py-4 px-3">
                                                <div className="flex items-center gap-1.5 text-gray-700 font-medium">
                                                    <MapPin className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                                                    <span>{ev.venueName}</span>
                                                </div>
                                            </td>

                                            <td className="py-4 px-3 whitespace-nowrap">
                                                <div className="flex items-center gap-1.5 text-gray-700">
                                                    <Users className="w-3.5 h-3.5 text-gray-400" />
                                                    <span className="font-bold text-gray-900">
                                                        {ev.regCount}
                                                    </span>
                                                    <span className="text-gray-400">
                                                        / {ev.max_registration_limit || '∞'} reg
                                                    </span>
                                                </div>
                                                {ev.attCount > 0 && (
                                                    <p className="text-[11px] font-semibold text-[#1D4B2C] mt-0.5">
                                                        {ev.attCount} checked in
                                                    </p>
                                                )}
                                            </td>

                                            <td className="py-4 px-3 whitespace-nowrap">
                                                <span
                                                    className={`inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-semibold ${getStatusBadgeStyle(
                                                        ev.displayStatus
                                                    )}`}
                                                >
                                                    {ev.displayStatus}
                                                </span>
                                            </td>

                                            <td className="py-4 px-4 text-right whitespace-nowrap">
                                                <div className="inline-flex items-center gap-2">
                                                    {ev.isPublished ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => navigate('/officers/attendance')}
                                                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-[11px] font-semibold transition-colors"
                                                        >
                                                            <ClipboardCheck className="w-3.5 h-3.5" />
                                                            <span>Attendance</span>
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            disabled={ev.approval_status !== 'Approved'}
                                                            onClick={() => navigate('/officers/publish-event')}
                                                            title={
                                                                ev.approval_status !== 'Approved'
                                                                    ? 'Setup is locked because this event is not yet Approved'
                                                                    : 'Configure event setup'
                                                            }
                                                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-gray-200 hover:border-[#1D4B2C] hover:text-[#1D4B2C] text-gray-700 text-[11px] font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:border-gray-200 disabled:hover:text-gray-700"
                                                        >
                                                            <span>Setup</span>
                                                            <ArrowUpRight className="w-3.5 h-3.5" />
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </section>
            </div>
        </SidebarLayout>
    );
}