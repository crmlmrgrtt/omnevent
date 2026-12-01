import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    ArrowLeft,
    Lock,
    Info,
    ArrowRight,
    CheckCircle2,
    Building2,
    Globe,
    Calendar,
    Ticket,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const MAX_DESCRIPTION_CHARS = 1000;
const MIN_FACILITY_MINUTES = 7 * 60;  // 07:00 (7:00 AM)
const MAX_FACILITY_MINUTES = 22 * 60; // 22:00 (10:00 PM)

function normalizeSchoolYear(sy = '') {
    return String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();
}

function normalizeSemester(sem = '') {
    return String(sem || '').trim();
}

function formatDisplaySY(sy = '') {
    const clean = normalizeSchoolYear(sy);
    return clean.includes('-') ? clean.replace('-', ' – ') : clean;
}

function readSharedActiveSchoolYear() {
    try {
        return normalizeSchoolYear(localStorage.getItem(SHARED_ACTIVE_SY_KEY) || '');
    } catch {
        return '';
    }
}

function getSemesterRank(semester = '') {
    const s = String(semester || '').trim().toLowerCase();
    if (s.includes('1st')) return 1;
    if (s.includes('2nd')) return 2;
    if (s.includes('summer')) return 3;
    return 0;
}

// Maps a calendar date to academic term ordinal: (startYear * 10) + semesterRank
// Maps a calendar date to academic term ordinal: (startYear * 10) + semesterRank
// 1st Sem: Jun-Dec (1), 2nd Sem: Jan-Mar (2), Summer: Apr-May (3)
function getCurrentAcademicTermInfo(date = new Date()) {
    const year = date.getFullYear();
    const month = date.getMonth() + 1; // 1..12

    if (month >= 6 && month <= 12) {
        const sy = `${year}-${year + 1}`;
        return { schoolYear: sy, semester: '1st Semester', ordinal: year * 10 + 1 };
    }
    if (month >= 1 && month <= 3) {
        const startYear = year - 1;
        const sy = `${startYear}-${year}`;
        return { schoolYear: sy, semester: '2nd Semester', ordinal: startYear * 10 + 2 };
    }
    // April - May -> Summer of academic year ending this calendar year
    const startYear = year - 1;
    const sy = `${startYear}-${year}`;
    return { schoolYear: sy, semester: 'Summer', ordinal: startYear * 10 + 3 };
}

function isPastAcademicTerm(
    schoolYear = '',
    semester = '',
    activeTerm = null,
    now = new Date()
) {
    const cleanSY = normalizeSchoolYear(schoolYear);
    const cleanSem = normalizeSemester(semester);
    if (!cleanSY || !cleanSem) return false;

    // If it matches the configured active term, it is current, not past
    if (activeTerm?.schoolYear && activeTerm?.semester) {
        if (
            normalizeSchoolYear(activeTerm.schoolYear) === cleanSY &&
            normalizeSemester(activeTerm.semester).toLowerCase() === cleanSem.toLowerCase()
        ) {
            return false;
        }
    }

    const targetOrd = getTermOrdinal(cleanSY, cleanSem);
    if (targetOrd === null) return false;
    const current = getCurrentAcademicTermInfo(now);
    return targetOrd < current.ordinal;
}

function getTermOrdinal(schoolYear = '', semester = '') {
    const cleanSY = normalizeSchoolYear(schoolYear);
    const match = cleanSY.match(/^(\d{4})-(\d{4})$/);
    const semRank = getSemesterRank(semester);
    if (!match || !semRank) return null;
    const startYear = Number(match[1]);
    return startYear * 10 + semRank;
}

function getTodayLocalDateStr() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function parseTimeToMinutes(hhmm = '') {
    const match = String(hhmm || '').trim().match(/^(\d{2}):(\d{2})$/);
    if (!match) return null;
    const hours = Number(match[1]);
    const mins = Number(match[2]);
    if (hours < 0 || hours > 23 || mins < 0 || mins > 59) return null;
    return hours * 60 + mins;
}

function getVenueMaxCapacity(venue) {
    if (!venue) return null;
    const raw = venue.max_capacity ?? venue.capacity;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
}

function isOnlineVenueRecord(venue) {
    const name = String(venue?.venue_name || '').trim().toLowerCase();
    return name === 'online' || name === 'online / virtual';
}

export default function CreateEvent() {
    const { profile } = useAuth();
    const navigate = useNavigate();

    const currentTerm = useMemo(() => getCurrentAcademicTermInfo(new Date()), []);

    // Active Academic Year & Active Semester state (restricted to active term only)
    const [activeSchoolYear, setActiveSchoolYear] = useState(() =>
        normalizeSchoolYear(readSharedActiveSchoolYear() || currentTerm.schoolYear || '2026-2027')
    );
    const [activeSemester, setActiveSemester] = useState(() =>
        normalizeSemester(currentTerm.semester || '1st Semester')
    );

    // Auto-generated Event ID & Venues from Proxy
    const [generatedEventId, setGeneratedEventId] = useState('Generating...');
    const [venues, setVenues] = useState([]);

    // Form State
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [audienceScope, setAudienceScope] = useState('Department-Only'); // 'Department-Only' | 'Campus-Wide'
    const [participantLimit, setParticipantLimit] = useState('');
    const [registrationDeadline, setRegistrationDeadline] = useState('');
    const [modality, setModality] = useState('Online'); // 'Online' | 'Campus Facility'
    const [isPaidEvent, setIsPaidEvent] = useState(false);
    const [registrationFee, setRegistrationFee] = useState('');

    // Campus Facility Booking Fields (required when Campus Facility is selected)
    const [selectedVenueId, setSelectedVenueId] = useState('');
    const [eventDate, setEventDate] = useState('');
    const [startTime, setStartTime] = useState('08:00');
    const [endTime, setEndTime] = useState('12:00');

    // Submission & Feedback State
    const [submitting, setSubmitting] = useState(false);
    const [statusBanner, setStatusBanner] = useState(null);

    const currentYear = new Date().getFullYear();
    const todayDateStr = getTodayLocalDateStr();
    const departmentName =
        profile?.departments?.department_name || 'Department Workspace';

    const activeSchoolYearOptions = useMemo(
        () => (activeSchoolYear ? [activeSchoolYear] : []),
        [activeSchoolYear]
    );

    const activeSemesterOptions = useMemo(
        () => (activeSemester ? [activeSemester] : []),
        [activeSemester]
    );

    const onlineVenue = useMemo(
        () => venues.find((v) => isOnlineVenueRecord(v)) || null,
        [venues]
    );

    const physicalVenues = useMemo(
        () => venues.filter((v) => !isOnlineVenueRecord(v)),
        [venues]
    );

    const selectedVenue =
        modality === 'Campus Facility'
            ? physicalVenues.find((v) => String(v.venue_id) === String(selectedVenueId)) || null
            : null;
    const selectedVenueCapacity = getVenueMaxCapacity(selectedVenue);

    // Load active academic term from backend if available
    useEffect(() => {
        let active = true;
        async function loadActiveTerm() {
            try {
                const res = await callProxy('getAcademicTerms', {
                    departmentId: profile?.department_id ?? 0,
                });
                const termData = res?.data || res || {};
                const resolvedSY = normalizeSchoolYear(
                    termData.activeSchoolYear ||
                    termData.active_school_year ||
                    readSharedActiveSchoolYear() ||
                    ''
                );
                const resolvedSem = normalizeSemester(
                    termData.activeSemester ||
                    termData.active_semester ||
                    ''
                );
                if (!active) return;
                if (resolvedSY) setActiveSchoolYear(resolvedSY);
                if (resolvedSem) setActiveSemester(resolvedSem);
            } catch {
                // Keep shared/current active term fallback
            }
        }
        loadActiveTerm();
        return () => {
            active = false;
        };
    }, [profile?.department_id]);

    // 1. Compute next sequential EVT-YYYY-NNN ID via Worker proxy
    const fetchNextEventId = useCallback(async () => {
        const prefix = `EVT-${currentYear}-`;
        try {
            const data = await callProxy('getNextEventId', { prefix });
            if (data?.nextEventId) {
                setGeneratedEventId(data.nextEventId);
                return data.nextEventId;
            }

            const existingIds = Array.isArray(data?.eventIds) ? data.eventIds : [];
            let maxNum = 0;
            existingIds.forEach((id) => {
                const match = String(id || '').match(/(\d+)$/);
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
        } catch {
            const fallbackId = `${prefix}001`;
            setGeneratedEventId(fallbackId);
            return fallbackId;
        }
    }, [currentYear]);

    // 2. Fetch active venues via Worker proxy
    const fetchActiveVenues = useCallback(async () => {
        try {
            const data = await callProxy('getActiveVenues');
            const list = Array.isArray(data) ? data : data?.venues || [];
            setVenues(list);
        } catch {
            setVenues([]);
        }
    }, []);

    useEffect(() => {
        fetchNextEventId();
        fetchActiveVenues();
    }, [fetchNextEventId, fetchActiveVenues]);

    const validateForm = () => {
        const cleanSY = normalizeSchoolYear(activeSchoolYear);
        const cleanSem = normalizeSemester(activeSemester);
        const cleanTitle = title.trim();
        const cleanDesc = description.trim();
        const limitNum = Number(participantLimit);

        if (
            !cleanSY ||
            !cleanSem ||
            !cleanTitle ||
            !cleanDesc ||
            !audienceScope ||
            !registrationDeadline ||
            !modality ||
            !Number.isInteger(limitNum) ||
            limitNum <= 0
        ) {
            return {
                ok: false,
                error: 'All required event fields must be completed with a valid participant limit.',
            };
        }

        let cleanFee = 0;
        if (isPaidEvent) {
            const feeNum = Number(registrationFee);
            if (!Number.isFinite(feeNum) || feeNum <= 0) {
                return {
                    ok: false,
                    error: 'Please enter a registration fee greater than 0.00 for a paid event.',
                };
            }
            cleanFee = Number(feeNum.toFixed(2));
        }

        if (
            isPastAcademicTerm(cleanSY, cleanSem, {
                schoolYear: cleanSY,
                semester: cleanSem,
            })
        ) {
            return {
                ok: false,
                error: `Cannot create an event for ${cleanSem} (${cleanSY}) because that term has already passed.`,
            };
        }

        if (modality === 'Campus Facility') {
            if (!selectedVenueId || !eventDate || !startTime || !endTime) {
                return {
                    ok: false,
                    error: 'Please select a venue, event date, start time, and end time for the campus facility.',
                };
            }

            if (eventDate < todayDateStr) {
                return {
                    ok: false,
                    error: 'Campus facility event date cannot be in the past.',
                };
            }

            const startMins = parseTimeToMinutes(startTime);
            const endMins = parseTimeToMinutes(endTime);

            if (startMins === null || endMins === null) {
                return {
                    ok: false,
                    error: 'Please enter valid start and end times.',
                };
            }

            if (startMins < MIN_FACILITY_MINUTES || endMins > MAX_FACILITY_MINUTES) {
                return {
                    ok: false,
                    error: 'Campus facility events can only be scheduled between 7:00 AM and 10:00 PM.',
                };
            }

            if (endMins <= startMins) {
                return {
                    ok: false,
                    error: 'End time must be later than start time.',
                };
            }

            if (selectedVenueCapacity !== null && limitNum > selectedVenueCapacity) {
                return {
                    ok: false,
                    error: `Participant limit (${limitNum}) must be less than or equal to ${selectedVenue.venue_name}'s maximum capacity (${selectedVenueCapacity}).`,
                };
            }
        }

        return {
            ok: true,
            cleanSY,
            cleanSem,
            cleanTitle,
            cleanDesc,
            limitNum,
            cleanFee,
        };
    };

    // Submit Event Request via Worker proxy
    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!profile?.department_id || !profile?.user_id) return;

        const validation = validateForm();
        if (!validation.ok) {
            setStatusBanner({
                type: 'error',
                text: validation.error,
            });
            return;
        }

        const { cleanSY, cleanSem, cleanTitle, cleanDesc, limitNum, cleanFee } = validation;

        setSubmitting(true);
        setStatusBanner(null);

        try {
            // Re-verify latest ID right before insert to prevent collisions
            const eventIdToSave = await fetchNextEventId();

            const fullDescription =
                modality === 'Online'
                    ? `${cleanDesc}\n\n[Modality: Online]`
                    : `${cleanDesc}\n\n[Modality: Campus Facility]`;

            const facilityRequest =
                modality === 'Online'
                    ? {
                        venue_id: onlineVenue?.venue_id ? Number(onlineVenue.venue_id) : null,
                        event_date: registrationDeadline.slice(0, 10) || todayDateStr,
                        start_time: '08:00',
                        end_time: '17:00',
                        clearance_status: 'No Approval Required',
                        remarks: 'Online activity — tracked in schedule; no facility clearance required.',
                    }
                    : {
                        venue_id: Number(selectedVenueId),
                        event_date: eventDate,
                        start_time: startTime,
                        end_time: endTime,
                        clearance_status: 'Draft',
                    };

            const result = await callProxy('createEventRequest', {
                event: {
                    event_id: eventIdToSave,
                    title: cleanTitle,
                    description: fullDescription,
                    school_year: cleanSY,
                    semester: cleanSem,
                    organizing_department_id: profile.department_id,
                    created_by_officer_id: profile.user_id,
                    audience_scope: audienceScope,
                    max_registration_limit: limitNum,
                    is_paid_event: Boolean(isPaidEvent),
                    registration_fee: isPaidEvent ? cleanFee : 0,
                    registration_deadline: new Date(registrationDeadline).toISOString(),
                    approval_status: 'Pending',
                    evaluation_unlocked: false,
                },
                facilityRequest,
                auditAction: `EVENT_REQUEST_SUBMITTED|${eventIdToSave}|${cleanTitle}|${modality}|${cleanSY}|${cleanSem}`,
            });

            const savedEventId = result?.event_id || eventIdToSave;

            // Reset form and advance to next Event ID
            setTitle('');
            setDescription('');
            setAudienceScope('Department-Only');
            setParticipantLimit('');
            setRegistrationDeadline('');
            setModality('Online');
            setIsPaidEvent(false);
            setRegistrationFee('');
            setSelectedVenueId('');
            setEventDate('');
            setStartTime('08:00');
            setEndTime('12:00');

            await fetchNextEventId();

            const feeSummary = isPaidEvent
                ? `Paid (₱${cleanFee.toFixed(2)})`
                : 'Free (₱0.00)';

            setStatusBanner({
                type: 'success',
                text:
                    modality === 'Campus Facility'
                        ? `Event request ${savedEventId} ("${cleanTitle}") for ${cleanSem} (${cleanSY}) · ${feeSummary} submitted with a Draft facility request.`
                        : `Event request ${savedEventId} ("${cleanTitle}") for ${cleanSem} (${cleanSY}) · ${feeSummary} submitted (Facility status: No Approval Required).`,
            });
        } catch (err) {
            setStatusBanner({
                type: 'error',
                text: `Could not submit event request: ${err?.message || 'Unknown error'}`,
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
                    disabled
                    value={activeSchoolYearOptions[0] || ''}
                    className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-not-allowed mt-1 pr-2 opacity-90"
                >
                    {activeSchoolYearOptions.length === 0 ? (
                        <option value="">No active SY</option>
                    ) : (
                        activeSchoolYearOptions.map((sy) => (
                            <option key={sy} value={sy}>
                                {formatDisplaySY(sy)}
                            </option>
                        ))
                    )}
                </select>
            </div>

            <div className="h-6 w-px bg-gray-200" />

            <div>
                <p className="text-[10px] font-medium text-gray-400 leading-none">
                    Semester
                </p>
                <select
                    disabled
                    value={activeSemesterOptions[0] || ''}
                    className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-not-allowed mt-1 pr-2 opacity-90"
                >
                    {activeSemesterOptions.length === 0 ? (
                        <option value="">No active semester</option>
                    ) : (
                        activeSemesterOptions.map((sem) => (
                            <option key={sem} value={sem}>
                                {sem}
                            </option>
                        ))
                    )}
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
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                        <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                            {departmentName} · {activeSemester} ({formatDisplaySY(activeSchoolYear)})
                        </p>
                        <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
                            Create Event Request
                        </h1>
                        <p className="text-xs text-gray-500 mt-1">
                            Plan your activity for the active academic term and send it to the Adviser for approval.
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
                                    onClick={() => setAudienceScope('Department-Only')}
                                    className={`flex items-start gap-3 p-4 rounded-xl border text-left transition-all ${audienceScope === 'Department-Only'
                                        ? 'border-[#1D4B2C] bg-[#F2F7F4]/80 ring-1 ring-[#1D4B2C]/20'
                                        : 'border-gray-200 bg-white hover:border-gray-300'
                                        }`}
                                >
                                    <span
                                        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${audienceScope === 'Department-Only'
                                            ? 'border-[#1D4B2C]'
                                            : 'border-gray-300'
                                            }`}
                                    >
                                        {audienceScope === 'Department-Only' && (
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
                                    onClick={() => setAudienceScope('Campus-Wide')}
                                    className={`flex items-start gap-3 p-4 rounded-xl border text-left transition-all ${audienceScope === 'Campus-Wide'
                                        ? 'border-[#1D4B2C] bg-[#F2F7F4]/80 ring-1 ring-[#1D4B2C]/20'
                                        : 'border-gray-200 bg-white hover:border-gray-300'
                                        }`}
                                >
                                    <span
                                        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${audienceScope === 'Campus-Wide'
                                            ? 'border-[#1D4B2C]'
                                            : 'border-gray-300'
                                            }`}
                                    >
                                        {audienceScope === 'Campus-Wide' && (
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
                                    max={selectedVenueCapacity || undefined}
                                    required
                                    placeholder={
                                        selectedVenueCapacity
                                            ? `Up to ${selectedVenueCapacity}`
                                            : 'Enter maximum participants'
                                    }
                                    value={participantLimit}
                                    onChange={(e) => setParticipantLimit(e.target.value)}
                                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                />
                                {selectedVenueCapacity !== null && (
                                    <p className="text-[11px] text-gray-500 mt-1">
                                        Max capacity for {selectedVenue.venue_name}:{' '}
                                        <span className="font-semibold text-gray-700">
                                            {selectedVenueCapacity}
                                        </span>
                                    </p>
                                )}
                            </div>

                            <div className="sm:col-span-7">
                                <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                                    Registration Deadline <span className="text-red-500">*</span>
                                </label>
                                <div className="relative">
                                    <input
                                        type="date"
                                        required
                                        min={todayDateStr}
                                        value={registrationDeadline}
                                        onChange={(e) => setRegistrationDeadline(e.target.value)}
                                        className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                    />
                                </div>
                            </div>
                        </div>

                        {/* Free vs. Paid Event & Registration Fee */}
                        <div className="space-y-3">
                            <div className="flex items-center justify-between gap-2">
                                <label className="block text-xs font-semibold text-gray-800">
                                    Registration Fee
                                </label>
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-500">
                                    <Ticket className="w-3.5 h-3.5 text-[#1D4B2C]" />
                                    <span>{isPaidEvent ? 'Paid Event' : 'Free Event'}</span>
                                </span>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                {/* Free Event */}
                                <button
                                    type="button"
                                    onClick={() => {
                                        setIsPaidEvent(false);
                                        setRegistrationFee('');
                                    }}
                                    className={`flex items-start gap-3 p-4 rounded-xl border text-left transition-all ${!isPaidEvent
                                        ? 'border-[#1D4B2C] bg-[#F2F7F4]/80 ring-1 ring-[#1D4B2C]/20'
                                        : 'border-gray-200 bg-white hover:border-gray-300'
                                        }`}
                                >
                                    <span
                                        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${!isPaidEvent
                                            ? 'border-[#1D4B2C]'
                                            : 'border-gray-300'
                                            }`}
                                    >
                                        {!isPaidEvent && (
                                            <span className="w-2 h-2 rounded-full bg-[#1D4B2C]" />
                                        )}
                                    </span>
                                    <div>
                                        <p className="text-xs font-bold text-gray-900">
                                            Free Event
                                        </p>
                                        <p className="text-[11px] text-gray-500 mt-0.5">
                                            No registration fee (₱0.00)
                                        </p>
                                    </div>
                                </button>

                                {/* Paid Event */}
                                <button
                                    type="button"
                                    onClick={() => setIsPaidEvent(true)}
                                    className={`flex items-start gap-3 p-4 rounded-xl border text-left transition-all ${isPaidEvent
                                        ? 'border-[#1D4B2C] bg-[#F2F7F4]/80 ring-1 ring-[#1D4B2C]/20'
                                        : 'border-gray-200 bg-white hover:border-gray-300'
                                        }`}
                                >
                                    <span
                                        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${isPaidEvent
                                            ? 'border-[#1D4B2C]'
                                            : 'border-gray-300'
                                            }`}
                                    >
                                        {isPaidEvent && (
                                            <span className="w-2 h-2 rounded-full bg-[#1D4B2C]" />
                                        )}
                                    </span>
                                    <div>
                                        <p className="text-xs font-bold text-gray-900">
                                            Paid Event
                                        </p>
                                        <p className="text-[11px] text-gray-500 mt-0.5">
                                            Set a registration fee amount
                                        </p>
                                    </div>
                                </button>
                            </div>

                            {isPaidEvent && (
                                <div className="p-4 rounded-xl bg-[#F7FAF8] border border-gray-200/80 space-y-2">
                                    <label className="block text-[11px] font-semibold text-gray-700">
                                        Registration Fee Amount (PHP) <span className="text-red-500">*</span>
                                    </label>
                                    <div className="relative max-w-xs">
                                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-gray-500">
                                            ₱
                                        </span>
                                        <input
                                            type="number"
                                            step="0.01"
                                            min="0.01"
                                            required
                                            placeholder="0.00"
                                            value={registrationFee}
                                            onChange={(e) => setRegistrationFee(e.target.value)}
                                            className="w-full pl-8 pr-3.5 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                        />
                                    </div>
                                    <p className="text-[11px] text-gray-500">
                                        Enter an amount greater than ₱0.00.
                                    </p>
                                </div>
                            )}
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
                                    onClick={() => {
                                        setModality('Online');
                                        setSelectedVenueId('');
                                        setEventDate('');
                                    }}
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
                                            Logged as No Approval Required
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
                                            Saved as Draft until proposal approval
                                        </p>
                                    </div>
                                </button>
                            </div>

                            {/* Required Venue & Schedule Selector when Campus Facility is chosen */}
                            {modality === 'Campus Facility' && (
                                <div className="mt-3 p-4 rounded-xl bg-[#F7FAF8] border border-gray-200/80 space-y-3">
                                    <div className="flex items-center gap-2 text-xs font-bold text-[#1D4B2C]">
                                        <Calendar className="w-3.5 h-3.5" />
                                        <span>
                                            Campus Facility Draft Request (7:00 AM – 10:00 PM; sent after proposal approval)
                                        </span>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div>
                                            <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                                                Campus Venue <span className="text-red-500">*</span>
                                            </label>
                                            <select
                                                required
                                                value={selectedVenueId}
                                                onChange={(e) => setSelectedVenueId(e.target.value)}
                                                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                                            >
                                                <option value="">Select a venue...</option>
                                                {physicalVenues.map((v) => {
                                                    const cap = getVenueMaxCapacity(v);
                                                    return (
                                                        <option key={v.venue_id} value={v.venue_id}>
                                                            {v.venue_name}
                                                            {cap !== null ? ` (Max: ${cap})` : ''}
                                                        </option>
                                                    );
                                                })}
                                            </select>
                                        </div>

                                        <div>
                                            <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                                                Event Date <span className="text-red-500">*</span>
                                            </label>
                                            <input
                                                type="date"
                                                required
                                                min={todayDateStr}
                                                value={eventDate}
                                                onChange={(e) => setEventDate(e.target.value)}
                                                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                                            />
                                        </div>

                                        <div>
                                            <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                                                Start Time <span className="text-red-500">*</span>
                                            </label>
                                            <input
                                                type="time"
                                                required
                                                min="07:00"
                                                max="22:00"
                                                value={startTime}
                                                onChange={(e) => setStartTime(e.target.value)}
                                                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                                            />
                                        </div>

                                        <div>
                                            <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                                                End Time <span className="text-red-500">*</span>
                                            </label>
                                            <input
                                                type="time"
                                                required
                                                min="07:00"
                                                max="22:00"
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
                                    Your request will be reviewed by the Adviser.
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
                                    Reserved for this request. Keep it for tracking and correspondence with the Adviser.
                                </p>
                            </div>
                        </div>

                        {/* Card 2: Locked Until Approval */}
                        <div className="rounded-2xl border border-gray-200/90 bg-white overflow-hidden shadow-2xs">
                            <div className="px-5 py-3.5 bg-[#FBF4E4] border-b border-[#F1E1BE] flex items-center gap-3">
                                <div className="w-7 h-7 rounded-lg bg-[#F5E6C4] text-[#9A6B16] flex items-center justify-center shrink-0">
                                    <Lock className="w-3.5 h-3.5" />
                                </div>
                                <div>
                                    <p className="text-xs font-bold text-[#8A5D10]">
                                        Locked until approval
                                    </p>
                                    <p className="text-[11px] text-[#A37424]">
                                        Adviser review required
                                    </p>
                                </div>
                            </div>

                            <div className="p-5 space-y-4">
                                <div>
                                    <h3 className="text-sm font-bold text-gray-900">
                                        Approval comes first
                                    </h3>
                                    <p className="text-[11px] text-gray-500 mt-0.5">
                                        These features remain locked until the Adviser approves your event request.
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
                                Review your details and use the Event ID in your project proposal. Submission sends your request to the Adviser; it does not publish the event.
                            </p>
                        </div>
                    </div>
                </div>
            </div>
        </SidebarLayout>
    );
}