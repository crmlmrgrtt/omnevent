import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    ArrowLeft,
    Bell,
    Lock,
    Info,
    ArrowRight,
    CheckCircle2,
    Building2,
    Globe,
    Calendar,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const MAX_DESCRIPTION_CHARS = 1000;

export default function CreateEvent() {
    const { profile } = useAuth();
    const navigate = useNavigate();

    // Header Academic Term State
    const [schoolYear, setSchoolYear] = useState('2026-2027');
    const [semester, setSemester] = useState('1st Semester');

    // Auto-generated Event ID & Venues from Supabase
    const [generatedEventId, setGeneratedEventId] = useState('Generating...');
    const [venues, setVenues] = useState([]);

    // Form State
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [audienceScope, setAudienceScope] = useState('Department Exclusive'); // 'Department Exclusive' | 'Open to All DWCC'
    const [participantLimit, setParticipantLimit] = useState('');
    const [registrationDeadline, setRegistrationDeadline] = useState('');
    const [modality, setModality] = useState('Online'); // 'Online' | 'Campus Facility'

    // Optional Campus Facility Booking Fields (when Campus Facility is selected)
    const [selectedVenueId, setSelectedVenueId] = useState('');
    const [eventDate, setEventDate] = useState('');
    const [startTime, setStartTime] = useState('08:00');
    const [endTime, setEndTime] = useState('12:00');

    // Submission & Feedback State
    const [submitting, setSubmitting] = useState(false);
    const [statusBanner, setStatusBanner] = useState(null);

    const currentYear = new Date().getFullYear();
    const departmentName =
        profile?.departments?.department_name || 'Department Workspace';

    // 1. Compute next sequential EVT-YYYY-NNN ID from public.events
    const fetchNextEventId = useCallback(async () => {
        const prefix = `EVT-${currentYear}-`;
        const { data, error } = await supabase
            .from('events')
            .select('event_id')
            .ilike('event_id', `${prefix}%`);

        if (error) {
            setGeneratedEventId(`${prefix}001`);
            return `${prefix}001`;
        }

        let maxNum = 0;
        (data || []).forEach((row) => {
            const match = String(row.event_id || '').match(/(\d+)$/);
            if (match) {
                const num = parseInt(match[1], 10);
                if (!Number.isNaN(num) && num > maxNum) {
                    maxNum = num;
                }
            }
        });

        const nextId = `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
        setGeneratedEventId(nextId);
        return nextId;
    }, [currentYear]);

    // 2. Fetch active venues from public.venues for Campus Facility modality
    const fetchActiveVenues = useCallback(async () => {
        const { data } = await supabase
            .from('venues')
            .select('venue_id, venue_name, max_capacity')
            .eq('is_active', true)
            .order('venue_name', { ascending: true });

        if (data) {
            setVenues(data);
        }
    }, []);

    useEffect(() => {
        fetchNextEventId();
        fetchActiveVenues();
    }, [fetchNextEventId, fetchActiveVenues]);

    // Submit Event Request to Supabase
    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!profile?.department_id || !profile?.user_id) return;

        const cleanTitle = title.trim();
        const cleanDesc = description.trim();
        const limitNum = parseInt(participantLimit, 10);

        if (!cleanTitle || !cleanDesc || !registrationDeadline || Number.isNaN(limitNum) || limitNum <= 0) {
            setStatusBanner({
                type: 'error',
                text: 'Please complete all required event details before submitting.',
            });
            return;
        }

        if (modality === 'Campus Facility' && selectedVenueId && !eventDate) {
            setStatusBanner({
                type: 'error',
                text: 'Please select an event date for your requested campus facility.',
            });
            return;
        }

        setSubmitting(true);
        setStatusBanner(null);

        try {
            // Re-verify latest ID right before insert to prevent collisions
            const eventIdToSave = await fetchNextEventId();

            const fullDescription =
                modality === 'Online'
                    ? `${cleanDesc}\n\n[Modality: Online]`
                    : `${cleanDesc}\n\n[Modality: Campus Facility]`;

            const { error: insertErr } = await supabase.from('events').insert({
                event_id: eventIdToSave,
                title: cleanTitle,
                description: fullDescription,
                organizing_department_id: profile.department_id,
                created_by_officer_id: profile.user_id,
                audience_scope: audienceScope,
                max_registration_limit: limitNum,
                registration_deadline: new Date(registrationDeadline).toISOString(),
                approval_status: 'Pending Admin Clearance',
                evaluation_unlocked: false,
            });

            if (insertErr) throw insertErr;

            // If Campus Facility and a venue + date were chosen, create initial facility clearance request
            if (modality === 'Campus Facility' && selectedVenueId && eventDate) {
                const { error: clearanceErr } = await supabase
                    .from('facility_clearances')
                    .insert({
                        event_id: eventIdToSave,
                        venue_id: Number(selectedVenueId),
                        event_date: eventDate,
                        start_time: startTime,
                        end_time: endTime,
                        clearance_status: 'Pending Queue',
                    });

                if (clearanceErr) throw clearanceErr;
            }

            // Record in audit_logs
            await supabase.from('audit_logs').insert({
                user_id: profile.user_id,
                action_performed: `EVENT_REQUEST_SUBMITTED|${eventIdToSave}|${cleanTitle}|${modality}|${schoolYear}|${semester}`,
            });

            // Reset form and advance to next Event ID
            setTitle('');
            setDescription('');
            setAudienceScope('Department Exclusive');
            setParticipantLimit('');
            setRegistrationDeadline('');
            setModality('Online');
            setSelectedVenueId('');
            setEventDate('');

            await fetchNextEventId();

            setStatusBanner({
                type: 'success',
                text: `Event request ${eventIdToSave} ("${cleanTitle}") has been submitted to the Admin Office for review.`,
            });
        } catch (err) {
            setStatusBanner({
                type: 'error',
                text: `Could not submit event request: ${err.message}`,
            });
        } finally {
            setSubmitting(false);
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
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                        <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                            {departmentName}
                        </p>
                        <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
                            Create Event Request
                        </h1>
                        <p className="text-xs text-gray-500 mt-1">
                            Plan your activity and send it to the Admin Office for approval.
                        </p>
                    </div>

                    {/* Back to Events Button */}
                    <div className="mb-4">
                        <button
                            type="button"
                            onClick={() => navigate('/officers/events')}
                            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#C6DFCF] text-xs font-semibold text-gray-700 hover:text-[#1D4B2C] transition-colors shadow-2xs"
                        >
                            <ArrowLeft className="w-3.5 h-3.5" />
                            <span>Back to Events</span>
                        </button>
                    </div>
                </div>

                {statusBanner && (
                    <div
                        className={`p-3.5 rounded-2xl border text-xs font-medium flex items-center gap-2.5 ${statusBanner.type === 'error'
                                ? 'bg-red-50 border-red-200 text-red-700'
                                : 'bg-[#E1EFE6]/80 border-[#C6DFCF] text-[#1D4B2C]'
                            }`}
                    >
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>{statusBanner.text}</span>
                    </div>
                )}

                {/* MAIN 2-COLUMN WORKSPACE GRID */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    {/* LEFT COLUMN: EVENT DETAILS FORM (8 COLS) */}
                    <form
                        onSubmit={handleSubmit}
                        className="lg:col-span-8 rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-6"
                    >
                        <div className="border-b border-gray-100 pb-4">
                            <h2 className="text-base font-bold text-gray-900">
                                Event details
                            </h2>
                            <p className="text-xs text-gray-500 mt-0.5">
                                Tell us what you&apos;re planning. All fields are required.
                            </p>
                        </div>

                        {/* Event Title */}
                        <div>
                            <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                                Event Title <span className="text-red-500">*</span>
                            </label>
                            <input
                                type="text"
                                required
                                maxLength={150}
                                placeholder="e.g. IT Innovation Summit 2026"
                                value={title}
                                onChange={(e) => setTitle(e.target.value)}
                                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                            />
                        </div>

                        {/* Description */}
                        <div>
                            <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                                Description <span className="text-red-500">*</span>
                            </label>
                            <textarea
                                rows={4}
                                required
                                maxLength={MAX_DESCRIPTION_CHARS}
                                placeholder="Describe the purpose, activities, and expected outcomes of your event."
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 resize-y"
                            />
                            <p className="text-right text-[11px] text-gray-400 mt-1">
                                {description.length} / {MAX_DESCRIPTION_CHARS.toLocaleString()} characters
                            </p>
                        </div>

                        {/* Audience Scope */}
                        <div>
                            <label className="block text-xs font-semibold text-gray-800 mb-2">
                                Audience Scope <span className="text-red-500">*</span>
                            </label>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                {/* Department-Only */}
                                <button
                                    type="button"
                                    onClick={() => setAudienceScope('Department Exclusive')}
                                    className={`flex items-start gap-3 p-4 rounded-xl border text-left transition-all ${audienceScope === 'Department Exclusive'
                                            ? 'border-[#1D4B2C] bg-[#F2F7F4]/80 ring-1 ring-[#1D4B2C]/20'
                                            : 'border-gray-200 bg-white hover:border-gray-300'
                                        }`}
                                >
                                    <span
                                        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${audienceScope === 'Department Exclusive'
                                                ? 'border-[#1D4B2C]'
                                                : 'border-gray-300'
                                            }`}
                                    >
                                        {audienceScope === 'Department Exclusive' && (
                                            <span className="w-2 h-2 rounded-full bg-[#1D4B2C]" />
                                        )}
                                    </span>
                                    <div className="min-w-0">
                                        <p className="text-xs font-bold text-gray-900">
                                            Department-Only
                                        </p>
                                        <p className="text-[11px] text-gray-500 mt-0.5 truncate">
                                            {departmentName}
                                        </p>
                                    </div>
                                </button>

                                {/* Campus-Wide */}
                                <button
                                    type="button"
                                    onClick={() => setAudienceScope('Open to All DWCC')}
                                    className={`flex items-start gap-3 p-4 rounded-xl border text-left transition-all ${audienceScope === 'Open to All DWCC'
                                            ? 'border-[#1D4B2C] bg-[#F2F7F4]/80 ring-1 ring-[#1D4B2C]/20'
                                            : 'border-gray-200 bg-white hover:border-gray-300'
                                        }`}
                                >
                                    <span
                                        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${audienceScope === 'Open to All DWCC'
                                                ? 'border-[#1D4B2C]'
                                                : 'border-gray-300'
                                            }`}
                                    >
                                        {audienceScope === 'Open to All DWCC' && (
                                            <span className="w-2 h-2 rounded-full bg-[#1D4B2C]" />
                                        )}
                                    </span>
                                    <div className="min-w-0">
                                        <p className="text-xs font-bold text-gray-900">
                                            Campus-Wide
                                        </p>
                                        <p className="text-[11px] text-gray-500 mt-0.5">
                                            Open to all departments
                                        </p>
                                    </div>
                                </button>
                            </div>
                        </div>

                        {/* Participant Limit & Registration Deadline */}
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                            <div className="sm:col-span-5">
                                <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                                    Participant Limit <span className="text-red-500">*</span>
                                </label>
                                <input
                                    type="number"
                                    min="1"
                                    required
                                    placeholder="Enter maximum participants"
                                    value={participantLimit}
                                    onChange={(e) => setParticipantLimit(e.target.value)}
                                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                />
                            </div>

                            <div className="sm:col-span-7">
                                <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                                    Registration Deadline <span className="text-red-500">*</span>
                                </label>
                                <div className="relative">
                                    <input
                                        type="datetime-local"
                                        required
                                        value={registrationDeadline}
                                        onChange={(e) => setRegistrationDeadline(e.target.value)}
                                        className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                    />
                                </div>
                            </div>
                        </div>

                        {/* Modality */}
                        <div className="space-y-3">
                            <label className="block text-xs font-semibold text-gray-800">
                                Modality <span className="text-red-500">*</span>
                            </label>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                {/* Online */}
                                <button
                                    type="button"
                                    onClick={() => setModality('Online')}
                                    className={`flex items-start gap-3 p-4 rounded-xl border text-left transition-all ${modality === 'Online'
                                            ? 'border-[#1D4B2C] bg-[#F2F7F4]/80 ring-1 ring-[#1D4B2C]/20'
                                            : 'border-gray-200 bg-white hover:border-gray-300'
                                        }`}
                                >
                                    <span
                                        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${modality === 'Online'
                                                ? 'border-[#1D4B2C]'
                                                : 'border-gray-300'
                                            }`}
                                    >
                                        {modality === 'Online' && (
                                            <span className="w-2 h-2 rounded-full bg-[#1D4B2C]" />
                                        )}
                                    </span>
                                    <div>
                                        <div className="flex items-center gap-1.5">
                                            <Globe className="w-3.5 h-3.5 text-[#1D4B2C]" />
                                            <p className="text-xs font-bold text-gray-900">Online</p>
                                        </div>
                                        <p className="text-[11px] text-gray-500 mt-0.5">
                                            Host your event virtually
                                        </p>
                                    </div>
                                </button>

                                {/* Campus Facility */}
                                <button
                                    type="button"
                                    onClick={() => setModality('Campus Facility')}
                                    className={`flex items-start gap-3 p-4 rounded-xl border text-left transition-all ${modality === 'Campus Facility'
                                            ? 'border-[#1D4B2C] bg-[#F2F7F4]/80 ring-1 ring-[#1D4B2C]/20'
                                            : 'border-gray-200 bg-white hover:border-gray-300'
                                        }`}
                                >
                                    <span
                                        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${modality === 'Campus Facility'
                                                ? 'border-[#1D4B2C]'
                                                : 'border-gray-300'
                                            }`}
                                    >
                                        {modality === 'Campus Facility' && (
                                            <span className="w-2 h-2 rounded-full bg-[#1D4B2C]" />
                                        )}
                                    </span>
                                    <div>
                                        <div className="flex items-center gap-1.5">
                                            <Building2 className="w-3.5 h-3.5 text-[#1D4B2C]" />
                                            <p className="text-xs font-bold text-gray-900">
                                                Campus Facility
                                            </p>
                                        </div>
                                        <p className="text-[11px] text-gray-500 mt-0.5">
                                            Hold your event on campus
                                        </p>
                                    </div>
                                </button>
                            </div>

                            <p className="text-[11px] text-gray-400">
                                Choose how participants will attend your event.
                            </p>

                            {/* Conditional Venue & Schedule Selector when Campus Facility is chosen */}
                            {modality === 'Campus Facility' && (
                                <div className="mt-3 p-4 rounded-xl bg-[#F7FAF8] border border-gray-200/80 space-y-3">
                                    <div className="flex items-center gap-2 text-xs font-bold text-[#1D4B2C]">
                                        <Calendar className="w-3.5 h-3.5" />
                                        <span>Campus Facility & Schedule Request (Optional now, or set in Facility Requests)</span>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div>
                                            <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                                                Preferred Venue
                                            </label>
                                            <select
                                                value={selectedVenueId}
                                                onChange={(e) => setSelectedVenueId(e.target.value)}
                                                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                                            >
                                                <option value="">Select venue later...</option>
                                                {venues.map((v) => (
                                                    <option key={v.venue_id} value={v.venue_id}>
                                                        {v.venue_name} (Cap: {v.max_capacity})
                                                    </option>
                                                ))}
                                            </select>
                                        </div>

                                        <div>
                                            <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                                                Event Date
                                            </label>
                                            <input
                                                type="date"
                                                value={eventDate}
                                                onChange={(e) => setEventDate(e.target.value)}
                                                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                                            />
                                        </div>

                                        <div>
                                            <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                                                Start Time
                                            </label>
                                            <input
                                                type="time"
                                                value={startTime}
                                                onChange={(e) => setStartTime(e.target.value)}
                                                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                                            />
                                        </div>

                                        <div>
                                            <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                                                End Time
                                            </label>
                                            <input
                                                type="time"
                                                value={endTime}
                                                onChange={(e) => setEndTime(e.target.value)}
                                                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Form Submit Footer */}
                        <div className="pt-4 border-t border-gray-100 space-y-3">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <p className="text-xs text-gray-500">
                                    Your request will be reviewed by the Admin Office.
                                </p>

                                <button
                                    type="submit"
                                    disabled={submitting}
                                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-50 shrink-0"
                                >
                                    <span>
                                        {submitting ? 'Submitting...' : 'Submit Event Request'}
                                    </span>
                                    <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                            </div>

                            <p className="text-[11px] text-gray-400">
                                Submitting a request does not publish the event.
                            </p>
                        </div>
                    </form>

                    {/* RIGHT COLUMN: EVENT ID, APPROVAL LOCK & REMINDER CARDS (4 COLS) */}
                    <div className="lg:col-span-4 space-y-5">
                        {/* Card 1: Your Event ID */}
                        <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs space-y-3.5">
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="text-sm font-bold text-gray-900">
                                    Your Event ID
                                </h3>
                                <span className="px-2.5 py-0.5 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[10px] font-semibold">
                                    Auto-generated
                                </span>
                            </div>

                            <div className="px-4 py-3.5 rounded-xl bg-[#E1EFE6]/70 border border-[#C6DFCF]">
                                <p className="text-lg font-mono font-bold tracking-wide text-[#1D4B2C]">
                                    {generatedEventId}
                                </p>
                            </div>

                            <div className="space-y-1">
                                <p className="text-xs font-bold text-gray-800">
                                    Include this ID in your project proposal.
                                </p>
                                <p className="text-[11px] text-gray-400 leading-relaxed">
                                    Reserved for this request. Keep it for tracking and correspondence with the Admin Office.
                                </p>
                            </div>
                        </div>

                        {/* Card 2: Locked Until Approval */}
                        <div className="rounded-2xl border border-gray-200/90 bg-white overflow-hidden shadow-2xs">
                            {/* Warm Amber Banner */}
                            <div className="px-5 py-3.5 bg-[#FBF4E4] border-b border-[#F1E1BE] flex items-center gap-3">
                                <div className="w-7 h-7 rounded-lg bg-[#F5E6C4] text-[#9A6B16] flex items-center justify-center shrink-0">
                                    <Lock className="w-3.5 h-3.5" />
                                </div>
                                <div>
                                    <p className="text-xs font-bold text-[#8A5D10]">
                                        Locked until approval
                                    </p>
                                    <p className="text-[11px] text-[#A37424]">
                                        Admin Office review required
                                    </p>
                                </div>
                            </div>

                            <div className="p-5 space-y-4">
                                <div>
                                    <h3 className="text-sm font-bold text-gray-900">
                                        Approval comes first
                                    </h3>
                                    <p className="text-[11px] text-gray-500 mt-0.5">
                                        These features remain locked until the Admin Office approves your event request.
                                    </p>
                                </div>

                                <div className="divide-y divide-gray-100">
                                    <div className="py-2.5 flex items-start gap-3">
                                        <Lock className="w-3.5 h-3.5 text-gray-400 mt-0.5 shrink-0" />
                                        <div>
                                            <p className="text-xs font-semibold text-gray-600">
                                                Publishing
                                            </p>
                                            <p className="text-[11px] text-gray-400">
                                                Make your event visible to students.
                                            </p>
                                        </div>
                                    </div>

                                    <div className="py-2.5 flex items-start gap-3">
                                        <Lock className="w-3.5 h-3.5 text-gray-400 mt-0.5 shrink-0" />
                                        <div>
                                            <p className="text-xs font-semibold text-gray-600">
                                                Evaluations
                                            </p>
                                            <p className="text-[11px] text-gray-400">
                                                Configure and manage event feedback.
                                            </p>
                                        </div>
                                    </div>

                                    <div className="py-2.5 flex items-start gap-3">
                                        <Lock className="w-3.5 h-3.5 text-gray-400 mt-0.5 shrink-0" />
                                        <div>
                                            <p className="text-xs font-semibold text-gray-600">
                                                Certificate Setup
                                            </p>
                                            <p className="text-[11px] text-gray-400">
                                                Prepare certificates for participants.
                                            </p>
                                        </div>
                                    </div>
                                </div>

                                <p className="text-[11px] font-semibold text-[#1D4B2C] pt-1">
                                    Unlocked automatically after approval.
                                </p>
                            </div>
                        </div>

                        {/* Card 3: Before You Submit */}
                        <div className="rounded-2xl border border-[#DCE8E0] bg-[#EEF5F0] p-5 space-y-2">
                            <div className="flex items-center gap-2 text-xs font-bold text-gray-900">
                                <Info className="w-4 h-4 text-[#1D4B2C] shrink-0" />
                                <span>Before you submit</span>
                            </div>
                            <p className="text-[11px] text-gray-600 leading-relaxed pl-6">
                                Review your details and use the Event ID in your project proposal. Submission sends your request to the Admin Office; it does not publish the event.
                            </p>
                        </div>
                    </div>
                </div>
            </div>
        </SidebarLayout>
    );
}