import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    ArrowLeft,
    Lock,
    Info,
    ArrowRight,
    CheckCircle2,
    AlertCircle,
    Building2,
    Globe,
    Ticket,
    FileText,
    Upload,
    X,
    Calendar,
    Clock,
} from 'lucide-react';
import { callProxy, uploadEventAsset } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const MAX_DESCRIPTION_CHARS = 1000;
const DEFAULT_MAX_YEAR_LEVEL = 4;
const MAX_LOI_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_LOI_TYPES = new Set([
    'application/pdf',
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
]);

const REQUIREMENT_TYPES = [
    'Optional',
    'Department Required',
    'Year Level Required',
];

const TERM_MONTH_WINDOWS = {
    '1st Semester': { startMonth: 8, endMonth: 12, yearOffset: 0 }, // Aug – Dec of startYear
    '2nd Semester': { startMonth: 1, endMonth: 5, yearOffset: 1 },  // Jan – May of endYear
};

function normalizeSchoolYear(sy = '') {
    return String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();
}

function normalizeSemester(sem = '') {
    const clean = String(sem || '').trim();
    const lower = clean.toLowerCase();
    if (lower.includes('1st')) return '1st Semester';
    if (lower.includes('2nd')) return '2nd Semester';
    return clean;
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
    const s = normalizeSemester(semester).toLowerCase();
    if (s.includes('1st')) return 1;
    if (s.includes('2nd')) return 2;
    return 0;
}

// Maps a calendar date to academic term ordinal: (startYear * 10) + semesterRank
// 1st Sem: Jun–Dec (1), 2nd Sem: Jan–May (2)
function getCurrentAcademicTermInfo(date = new Date()) {
    const year = date.getFullYear();
    const month = date.getMonth() + 1; // 1..12

    if (month >= 6 && month <= 12) {
        const sy = `${year}-${year + 1}`;
        return { schoolYear: sy, semester: '1st Semester', ordinal: year * 10 + 1 };
    }
    const startYear = year - 1;
    const sy = `${startYear}-${year}`;
    return { schoolYear: sy, semester: '2nd Semester', ordinal: startYear * 10 + 2 };
}

function getTermOrdinal(schoolYear = '', semester = '') {
    const cleanSY = normalizeSchoolYear(schoolYear);
    const match = cleanSY.match(/^(\d{4})-(\d{4})$/);
    const semRank = getSemesterRank(semester);
    if (!match || !semRank) return null;
    const startYear = Number(match[1]);
    return startYear * 10 + semRank;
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

function getSemesterDateBounds(schoolYear = '', semester = '', activeTermRow = null) {
    const cleanSY = normalizeSchoolYear(schoolYear);
    const cleanSem = normalizeSemester(semester);
    const rowSY = normalizeSchoolYear(activeTermRow?.school_year || '');

    // Only use explicit DB dates if activeTermRow matches the officer's school year
    if (!rowSY || rowSY === cleanSY) {
        const explicitStart = String(activeTermRow?.start_date || activeTermRow?.startDate || '').slice(0, 10);
        const explicitEnd = String(activeTermRow?.end_date || activeTermRow?.endDate || '').slice(0, 10);
        if (explicitStart && explicitEnd) {
            return { startDate: explicitStart, endDate: explicitEnd };
        }
    }

    const match = cleanSY.match(/^(\d{4})-(\d{4})$/);
    const cfg = TERM_MONTH_WINDOWS[cleanSem];
    if (!match || !cfg) return null;

    const targetYear = Number(match[1]) + cfg.yearOffset;
    const startMonthStr = String(cfg.startMonth).padStart(2, '0');
    const endMonthStr = String(cfg.endMonth).padStart(2, '0');
    const lastDay = new Date(Date.UTC(targetYear, cfg.endMonth, 0))
        .getUTCDate()
        .toString()
        .padStart(2, '0');

    return {
        startDate: `${targetYear}-${startMonthStr}-01`,
        endDate: `${targetYear}-${endMonthStr}-${lastDay}`,
    };
}

function getTodayLocalDateStr() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function isOnlineVenueRecord(venue) {
    const name = String(venue?.venue_name || '').trim().toLowerCase();
    return name === 'online' || name === 'online / virtual';
}

function resolveMaxYearLevel(rawMax) {
    const num = Number(rawMax);
    if (Number.isInteger(num) && num >= 1 && num <= 10) {
        return num;
    }
    return DEFAULT_MAX_YEAR_LEVEL;
}

function formatTime12h(timeStr = '') {
    const clean = String(timeStr || '').slice(0, 5);
    const match = clean.match(/^(\d{2}):(\d{2})$/);
    if (!match) return clean;
    let hours = Number(match[1]);
    const mins = match[2];
    const suffix = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    return `${hours}:${mins} ${suffix}`;
}

function getFieldInputClass(hasError, extra = '') {
    return [
        'w-full px-3.5 py-2.5 rounded-xl border text-xs transition-colors focus:outline-none focus:ring-2',
        hasError
            ? 'border-red-400 bg-red-50/40 text-gray-900 focus:border-red-500 focus:ring-red-500/15'
            : 'border-gray-200 bg-[#FAFDFB] text-gray-900 placeholder:text-gray-400 focus:bg-white focus:border-[#1D4B2C] focus:ring-[#1D4B2C]/15',
        extra,
    ]
        .filter(Boolean)
        .join(' ');
}

export default function CreateEvent() {
    const { profile } = useAuth();
    const navigate = useNavigate();
    const loiInputRef = useRef(null);

    const currentTerm = useMemo(() => getCurrentAcademicTermInfo(new Date()), []);

    const officerAssignedSY = useMemo(
        () => normalizeSchoolYear(profile?.school_year || ''),
        [profile?.school_year]
    );

    // Active Academic Year & Active Semester state (prioritizing officer's assigned school_year)
    const [activeSchoolYear, setActiveSchoolYear] = useState(() =>
        normalizeSchoolYear(
            profile?.school_year ||
            readSharedActiveSchoolYear() ||
            currentTerm.schoolYear ||
            '2026-2027'
        )
    );
    const [activeSemester, setActiveSemester] = useState(() =>
        normalizeSemester(currentTerm.semester || '1st Semester')
    );
    const [activeTermRow, setActiveTermRow] = useState(null);

    // Auto-generated Event ID & Venues from Proxy
    const [generatedEventId, setGeneratedEventId] = useState('Generating...');
    const [venues, setVenues] = useState([]);

    // Form State
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [audienceScope, setAudienceScope] = useState('Department-Only'); // 'Department-Only' | 'Campus-Wide'
    const [requirementType, setRequirementType] = useState('Optional'); // 'Optional' | 'Department Required' | 'Year Level Required'
    const [requiredYearLevel, setRequiredYearLevel] = useState(null);
    const [participantLimit, setParticipantLimit] = useState('');
    const [registrationDeadline, setRegistrationDeadline] = useState('');
    const [modality, setModality] = useState('Campus Facility'); // 'Campus Facility' | 'Online'
    const [selectedVenueId, setSelectedVenueId] = useState('');
    const [eventDate, setEventDate] = useState('');
    const [startTime, setStartTime] = useState('08:00');
    const [endTime, setEndTime] = useState('17:00');
    const [isPaidEvent, setIsPaidEvent] = useState(false);
    const [registrationFee, setRegistrationFee] = useState('');

    // Approved Letter of Intent Attachment State
    const [loiFile, setLoiFile] = useState(null);

    // Track interacted fields so instant errors appear immediately as the user edits
    const [touched, setTouched] = useState({});

    // Submission & Feedback State
    const [submitting, setSubmitting] = useState(false);
    const [statusBanner, setStatusBanner] = useState(null);

    // Keep school year synced once AuthContext loads/updates `profile`
    useEffect(() => {
        if (officerAssignedSY) {
            setActiveSchoolYear(officerAssignedSY);
        }
    }, [officerAssignedSY]);

    const markTouched = useCallback((fieldName) => {
        setTouched((prev) => (prev[fieldName] ? prev : { ...prev, [fieldName]: true }));
    }, []);

    const currentYear = new Date().getFullYear();
    const todayDateStr = getTodayLocalDateStr();
    const departmentName =
        profile?.departments?.department_name || 'Department Workspace';

    const maxYearLevel = useMemo(
        () => resolveMaxYearLevel(profile?.departments?.max_year_level),
        [profile?.departments?.max_year_level]
    );

    const yearLevelOptions = useMemo(
        () => Array.from({ length: maxYearLevel }, (_, idx) => idx + 1),
        [maxYearLevel]
    );

    useEffect(() => {
        if (
            requirementType === 'Year Level Required' &&
            Number(requiredYearLevel) > maxYearLevel
        ) {
            setRequiredYearLevel(maxYearLevel);
        }
    }, [maxYearLevel, requirementType, requiredYearLevel]);

    const activeSchoolYearOptions = useMemo(
        () => (activeSchoolYear ? [activeSchoolYear] : []),
        [activeSchoolYear]
    );

    const activeSemesterOptions = useMemo(
        () => (activeSemester ? [activeSemester] : []),
        [activeSemester]
    );

    const semesterBounds = useMemo(
        () => getSemesterDateBounds(activeSchoolYear, activeSemester, activeTermRow),
        [activeSchoolYear, activeSemester, activeTermRow]
    );

    // Restrict event date from being earlier than today, semester start, or registration deadline
    const effectiveMinEventDateStr = useMemo(() => {
        const candidates = [todayDateStr];
        if (semesterBounds?.startDate) candidates.push(semesterBounds.startDate);
        if (registrationDeadline) candidates.push(registrationDeadline);
        return candidates.reduce((latest, curr) => (curr > latest ? curr : latest), todayDateStr);
    }, [todayDateStr, semesterBounds, registrationDeadline]);

    const maxEventDateStr = semesterBounds?.endDate || '';

    const physicalVenues = useMemo(
        () => venues.filter((v) => v.is_active !== false && !isOnlineVenueRecord(v)),
        [venues]
    );

    const selectedVenue = useMemo(
        () => physicalVenues.find((v) => String(v.venue_id) === String(selectedVenueId)) || null,
        [physicalVenues, selectedVenueId]
    );

    // Load active academic term from backend, keeping officer's assigned school year if set
    useEffect(() => {
        let active = true;
        async function loadActiveTerm() {
            try {
                const res = await callProxy('getAcademicTerms', {
                    departmentId: profile?.department_id ?? 0,
                });
                const termData = res?.data || res || {};
                const resolvedSY = normalizeSchoolYear(
                    officerAssignedSY ||
                    termData.activeSchoolYear ||
                    termData.active_school_year ||
                    termData.activeRow?.school_year ||
                    readSharedActiveSchoolYear() ||
                    ''
                );
                const resolvedSem = normalizeSemester(
                    termData.activeSemester ||
                    termData.active_semester ||
                    termData.activeRow?.active_semester ||
                    ''
                );
                if (!active) return;
                if (termData.activeRow) setActiveTermRow(termData.activeRow);
                if (resolvedSY) setActiveSchoolYear(resolvedSY);
                if (resolvedSem) setActiveSemester(resolvedSem);
            } catch {
                if (active && officerAssignedSY) {
                    setActiveSchoolYear(officerAssignedSY);
                }
            }
        }
        loadActiveTerm();
        return () => {
            active = false;
        };
    }, [profile?.department_id, officerAssignedSY]);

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

    // 2. Fetch active campus venues via Worker proxy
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

    // Instant live validation rules evaluated on every state change
    const validationResult = useMemo(() => {
        const errors = {};
        const cleanSY = normalizeSchoolYear(activeSchoolYear);
        const cleanSem = normalizeSemester(activeSemester);
        const cleanTitle = title.trim();
        const cleanDesc = description.trim();
        const limitNum = Number(participantLimit);

        if (!cleanSY || !cleanSem || !TERM_MONTH_WINDOWS[cleanSem]) {
            errors.term = 'Active school year and semester must be configured.';
        } else if (
            isPastAcademicTerm(cleanSY, cleanSem, {
                schoolYear: cleanSY,
                semester: cleanSem,
            })
        ) {
            errors.term = `Cannot create an event for ${cleanSem} (${cleanSY}) because that term has already passed.`;
        }

        if (!cleanTitle) {
            errors.title = 'Event title is required.';
        }

        if (!cleanDesc) {
            errors.description = 'Event description is required.';
        } else if (description.length > MAX_DESCRIPTION_CHARS) {
            errors.description = `Description cannot exceed ${MAX_DESCRIPTION_CHARS.toLocaleString()} characters.`;
        }

        if (!loiFile) {
            errors.loiFile = 'Please attach a scanned photo or PDF of your approved Letter of Intent.';
        } else if (!ALLOWED_LOI_TYPES.has(loiFile.type)) {
            errors.loiFile = 'Unsupported file type. Use PDF, JPG, PNG, or WEBP.';
        } else if (loiFile.size > MAX_LOI_BYTES) {
            errors.loiFile = 'Letter of Intent file must be 10 MB or smaller.';
        }

        const cleanReqType = REQUIREMENT_TYPES.includes(requirementType)
            ? requirementType
            : 'Optional';
        let cleanRequiredYear = null;

        if (cleanReqType === 'Year Level Required') {
            const parsedYear = Number(requiredYearLevel);
            if (!Number.isInteger(parsedYear) || parsedYear < 1 || parsedYear > maxYearLevel) {
                errors.requiredYearLevel = `Select a valid year level (1–${maxYearLevel}).`;
            } else {
                cleanRequiredYear = parsedYear;
            }
        }

        if (
            participantLimit === '' ||
            !Number.isInteger(limitNum) ||
            limitNum <= 0
        ) {
            errors.participantLimit = 'Participant limit must be a whole number greater than 0.';
        } else if (
            modality === 'Campus Facility' &&
            selectedVenue?.max_capacity &&
            limitNum > Number(selectedVenue.max_capacity)
        ) {
            errors.participantLimit = `Exceeds ${selectedVenue.venue_name} capacity (${selectedVenue.max_capacity}).`;
        }

        if (!registrationDeadline) {
            errors.registrationDeadline = 'Registration deadline is required.';
        } else {
            if (registrationDeadline < todayDateStr) {
                errors.registrationDeadline = 'Registration deadline cannot be in the past.';
            }
            if (semesterBounds?.endDate && registrationDeadline > semesterBounds.endDate) {
                errors.registrationDeadline = `Cannot be after semester end (${semesterBounds.endDate}).`;
            }
            if (eventDate && registrationDeadline > eventDate) {
                errors.registrationDeadline = 'Registration deadline cannot be after the event date.';
            }
        }

        if (modality === 'Campus Facility' && !selectedVenue) {
            errors.venue = 'Please select an active campus venue.';
        }

        if (!eventDate) {
            errors.eventDate = 'Event date is required.';
        } else {
            if (eventDate < todayDateStr) {
                errors.eventDate = 'Event date cannot be in the past.';
            }
            if (registrationDeadline && eventDate < registrationDeadline) {
                errors.eventDate = `Event date cannot be earlier than the registration deadline (${registrationDeadline}).`;
            }
            if (semesterBounds) {
                if (eventDate < semesterBounds.startDate || eventDate > semesterBounds.endDate) {
                    errors.eventDate = `Must be within active semester (${semesterBounds.startDate} to ${semesterBounds.endDate}).`;
                }
            }
        }

        if (!startTime || !endTime) {
            errors.scheduleTime = 'Both start time and end time are required.';
        } else if (endTime <= startTime) {
            errors.scheduleTime = 'End time must be later than start time.';
        } else if (modality === 'Campus Facility' && selectedVenue) {
            const opStart = String(selectedVenue.operating_hours_start || '').slice(0, 5);
            const opEnd = String(selectedVenue.operating_hours_end || '').slice(0, 5);
            if (opStart && opEnd && (startTime < opStart || endTime > opEnd)) {
                errors.scheduleTime = `Must be within ${selectedVenue.venue_name} hours (${formatTime12h(opStart)} – ${formatTime12h(opEnd)}).`;
            }
        }

        let cleanFee = 0;
        if (isPaidEvent) {
            const feeNum = Number(registrationFee);
            if (registrationFee === '' || !Number.isFinite(feeNum) || feeNum <= 0) {
                errors.registrationFee = 'Registration fee must be greater than ₱0.00.';
            } else {
                cleanFee = Number(feeNum.toFixed(2));
            }
        }

        return {
            isValid: Object.keys(errors).length === 0,
            errors,
            cleanSY,
            cleanSem,
            cleanTitle,
            cleanDesc,
            cleanReqType,
            cleanRequiredYear,
            limitNum,
            cleanFee,
        };
    }, [
        activeSchoolYear,
        activeSemester,
        title,
        description,
        loiFile,
        requirementType,
        requiredYearLevel,
        maxYearLevel,
        participantLimit,
        modality,
        selectedVenue,
        registrationDeadline,
        todayDateStr,
        semesterBounds,
        eventDate,
        startTime,
        endTime,
        isPaidEvent,
        registrationFee,
    ]);

    const shouldShowError = useCallback(
        (fieldKey) => Boolean(touched[fieldKey]) && Boolean(validationResult.errors[fieldKey]),
        [touched, validationResult.errors]
    );

    const activeViolationsList = useMemo(
        () =>
            Object.entries(validationResult.errors)
                .filter(([key]) => Boolean(touched[key]))
                .map(([, msg]) => msg),
        [validationResult.errors, touched]
    );

    const handleRequirementTypeChange = (nextType) => {
        markTouched('requirementType');
        setRequirementType(nextType);
        if (nextType === 'Year Level Required') {
            markTouched('requiredYearLevel');
            setRequiredYearLevel((prev) => {
                const n = Number(prev);
                if (Number.isInteger(n) && n >= 1 && n <= maxYearLevel) return n;
                return 1;
            });
        } else {
            setRequiredYearLevel(null);
        }
    };

    const handleLoiFileChange = (e) => {
        markTouched('loiFile');
        const file = e.target.files?.[0];
        if (!file) return;

        if (!ALLOWED_LOI_TYPES.has(file.type)) {
            setLoiFile(null);
            setStatusBanner({
                type: 'error',
                text: 'Invalid file format. Please upload a PDF, JPG, PNG, or WEBP copy of your approved Letter of Intent.',
            });
            e.target.value = '';
            return;
        }

        if (file.size > MAX_LOI_BYTES) {
            setLoiFile(null);
            setStatusBanner({
                type: 'error',
                text: 'Letter of Intent file must be 10 MB or smaller.',
            });
            e.target.value = '';
            return;
        }

        setStatusBanner(null);
        setLoiFile(file);
    };

    const clearLoiFile = () => {
        markTouched('loiFile');
        setLoiFile(null);
        if (loiInputRef.current) {
            loiInputRef.current.value = '';
        }
    };

    // Upload Letter of Intent & Submit Event + Facility Clearance Request via Worker proxy
    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!profile?.department_id || !profile?.user_id) return;

        // Mark all fields touched on submit so any remaining blank/invalid fields highlight immediately
        setTouched({
            term: true,
            title: true,
            description: true,
            loiFile: true,
            requirementType: true,
            requiredYearLevel: true,
            participantLimit: true,
            registrationDeadline: true,
            venue: true,
            eventDate: true,
            scheduleTime: true,
            registrationFee: true,
        });

        if (!validationResult.isValid) {
            const firstError = Object.values(validationResult.errors)[0];
            setStatusBanner({
                type: 'error',
                text: firstError || 'Please fix the highlighted validation errors before submitting.',
            });
            return;
        }

        const {
            cleanSY,
            cleanSem,
            cleanTitle,
            cleanDesc,
            cleanReqType,
            cleanRequiredYear,
            limitNum,
            cleanFee,
        } = validationResult;

        setSubmitting(true);
        setStatusBanner(null);

        try {
            const eventIdToSave = await fetchNextEventId();

            // 1. Upload scanned approved Letter of Intent
            const uploadRes = await uploadEventAsset({
                file: loiFile,
                assetType: 'letter_of_intent',
                eventId: eventIdToSave,
            });
            const uploadedLoiUrl =
                uploadRes?.publicUrl || uploadRes?.url || uploadRes?.path || '';

            if (!uploadedLoiUrl) {
                throw new Error('Failed to upload the Letter of Intent file.');
            }

            // 2. Both Campus Facility and Online events create a single Pending facility_clearances gate
            const facilityRequest = {
                venue_id:
                    modality === 'Campus Facility' && selectedVenue
                        ? Number(selectedVenue.venue_id)
                        : null,
                event_date: eventDate,
                start_time: startTime,
                end_time: endTime,
                clearance_status: 'Pending',
            };

            const result = await callProxy('createEventRequest', {
                event: {
                    event_id: eventIdToSave,
                    title: cleanTitle,
                    description: cleanDesc,
                    school_year: cleanSY,
                    semester: cleanSem,
                    modality,
                    organizing_department_id: profile.department_id,
                    created_by_officer_id: profile.user_id,
                    audience_scope: audienceScope,
                    requirement_type: cleanReqType,
                    required_year_level: cleanRequiredYear,
                    max_registration_limit: limitNum,
                    is_paid_event: Boolean(isPaidEvent),
                    registration_fee: isPaidEvent ? cleanFee : 0,
                    registration_deadline: registrationDeadline,
                    letter_of_intent_url: uploadedLoiUrl,
                    evaluation_unlocked: false,
                },
                facilityRequest,
                auditAction: `EVENT_SUBMITTED|${eventIdToSave}|${cleanTitle}|${modality}|${eventDate}|${cleanSY}|${cleanSem}`,
            });

            const savedEventId = result?.data?.event_id || result?.event_id || eventIdToSave;

            // Reset form & touched state
            setTitle('');
            setDescription('');
            setAudienceScope('Department-Only');
            setRequirementType('Optional');
            setRequiredYearLevel(null);
            setParticipantLimit('');
            setRegistrationDeadline('');
            setModality('Campus Facility');
            setSelectedVenueId('');
            setEventDate('');
            setStartTime('08:00');
            setEndTime('17:00');
            setIsPaidEvent(false);
            setRegistrationFee('');
            setLoiFile(null);
            if (loiInputRef.current) loiInputRef.current.value = '';
            setTouched({});

            await fetchNextEventId();

            setStatusBanner({
                type: 'success',
                text: `Event: ${savedEventId} has been submitted with your Letter of Intent. Please wait for the admin office's approval.`,
            });
        } catch (err) {
            setStatusBanner({
                type: 'error',
                text: `Could not submit event: ${err?.message || 'Unknown error'}`,
            });
        } finally {
            setSubmitting(false);
        }
    };

    const headerSelectors = (
        <div className="flex items-center gap-5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-3.5 py-1.5">
            <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
                    Academic Year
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

            <div className="h-6 w-px bg-[#C6DFCF]" />

            <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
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
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 rounded-2xl border border-[#DCE8E0] bg-gradient-to-r from-[#F7FAF8] via-white to-white p-5 sm:p-6 shadow-2xs">
                    <div>
                        <div className="inline-flex items-center gap-2">
                            <span className="h-2 w-2 rounded-full bg-[#1D4B2C]" />
                            <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                                {departmentName} · {activeSemester} ({formatDisplaySY(activeSchoolYear)})
                            </p>
                        </div>
                        <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
                            Create Event &amp; Facility Request
                        </h1>
                        <p className="text-xs text-gray-500 mt-1">
                            Attach your approved Letter of Intent and submit your event schedule for Admin Office verification.
                        </p>
                    </div>

                    <button
                        type="button"
                        onClick={() => navigate('/officers/events')}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#1D4B2C] text-xs font-semibold text-gray-700 hover:text-[#1D4B2C] transition-colors shadow-2xs shrink-0 cursor-pointer"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Back to Events</span>
                    </button>
                </div>

                {shouldShowError('term') && (
                    <div className="p-3.5 rounded-xl border bg-red-50 border-red-200 text-red-700 text-xs font-medium flex items-center gap-2.5">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{validationResult.errors.term}</span>
                    </div>
                )}

                {statusBanner && (
                    <div
                        className={`p-3.5 rounded-xl border text-xs font-medium flex items-center gap-2.5 ${statusBanner.type === 'error'
                            ? 'bg-red-50 border-red-200 text-red-700'
                            : 'bg-[#F2F7F4] border-[#C6DFCF] text-[#1D4B2C]'
                            }`}
                    >
                        {statusBanner.type === 'error' ? (
                            <AlertCircle className="w-4 h-4 shrink-0" />
                        ) : (
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                        )}
                        <span>{statusBanner.text}</span>
                    </div>
                )}

                {/* MAIN 2-COLUMN WORKSPACE GRID */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    {/* LEFT COLUMN: EVENT DETAILS & FACILITY REQUEST FORM (8 COLS) */}
                    <form
                        onSubmit={handleSubmit}
                        noValidate
                        className="lg:col-span-8 rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-6"
                    >
                        <div className="border-b border-gray-100 pb-4">
                            <h2 className="text-base font-bold text-gray-900">
                                Event &amp; facility details
                            </h2>
                            <p className="text-xs text-gray-500 mt-0.5">
                                Complete your event information, schedule, and approved Letter of Intent attachment.
                            </p>
                        </div>

                        {/* Event Title */}
                        <div>
                            <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                                Event Title <span className="text-red-500">*</span>
                            </label>
                            <input
                                type="text"
                                maxLength={150}
                                placeholder="e.g. IT Innovation Summit 2026"
                                value={title}
                                onFocus={() => markTouched('title')}
                                onChange={(e) => {
                                    markTouched('title');
                                    setTitle(e.target.value);
                                }}
                                className={getFieldInputClass(shouldShowError('title'))}
                            />
                            {shouldShowError('title') && (
                                <p className="text-[11px] font-medium text-red-600 mt-1 flex items-center gap-1">
                                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                    <span>{validationResult.errors.title}</span>
                                </p>
                            )}
                        </div>

                        {/* Description */}
                        <div>
                            <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                                Description <span className="text-red-500">*</span>
                            </label>
                            <textarea
                                rows={4}
                                maxLength={MAX_DESCRIPTION_CHARS}
                                placeholder="Describe the purpose, activities, and expected outcomes of your event."
                                value={description}
                                onFocus={() => markTouched('description')}
                                onChange={(e) => {
                                    markTouched('description');
                                    setDescription(e.target.value);
                                }}
                                className={getFieldInputClass(shouldShowError('description'), 'resize-y')}
                            />
                            <div className="flex items-center justify-between gap-2 mt-1">
                                {shouldShowError('description') ? (
                                    <p className="text-[11px] font-medium text-red-600 flex items-center gap-1">
                                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                        <span>{validationResult.errors.description}</span>
                                    </p>
                                ) : (
                                    <span />
                                )}
                                <p className="text-[11px] text-gray-400 tabular-nums">
                                    {description.length} / {MAX_DESCRIPTION_CHARS.toLocaleString()} characters
                                </p>
                            </div>
                        </div>

                        {/* Approved Letter of Intent Attachment */}
                        <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                                <label className="block text-xs font-semibold text-gray-800">
                                    Approved Letter of Intent (Scanned Copy) <span className="text-red-500">*</span>
                                </label>
                                <span className="text-[11px] text-gray-400">
                                    PDF, JPG, PNG, or WEBP · Max 10 MB
                                </span>
                            </div>

                            {!loiFile ? (
                                <label
                                    htmlFor="loi-upload-input"
                                    onClick={() => markTouched('loiFile')}
                                    className={`flex flex-col items-center justify-center gap-2 p-5 rounded-xl border-2 border-dashed transition-colors cursor-pointer text-center ${
                                        shouldShowError('loiFile')
                                            ? 'border-red-300 bg-red-50/40 hover:bg-red-50/70'
                                            : 'border-[#C6DFCF] bg-[#F7FAF8] hover:bg-[#F2F7F4] hover:border-[#1D4B2C]'
                                    }`}
                                >
                                    <div className="w-9 h-9 rounded-xl bg-white border border-[#DCE8E0] text-[#1D4B2C] flex items-center justify-center shadow-2xs">
                                        <Upload className="w-4 h-4" />
                                    </div>
                                    <div>
                                        <p className="text-xs font-bold text-gray-800">
                                            Click to upload scanned Letter of Intent
                                        </p>
                                        <p className="text-[11px] text-gray-500 mt-0.5">
                                            Attach a clear photo or PDF of your signed and approved paper Letter of Intent.
                                        </p>
                                    </div>
                                </label>
                            ) : (
                                <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-[#C6DFCF] bg-[#F2F7F4]">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="w-9 h-9 rounded-lg bg-white border border-[#DCE8E0] text-[#1D4B2C] flex items-center justify-center shrink-0">
                                            <FileText className="w-4 h-4" />
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-xs font-bold text-gray-900 truncate">
                                                {loiFile.name}
                                            </p>
                                            <p className="text-[11px] text-gray-500">
                                                {(loiFile.size / (1024 * 1024)).toFixed(2)} MB · Ready to upload
                                            </p>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={clearLoiFile}
                                        className="p-1.5 rounded-lg text-gray-500 hover:text-red-600 hover:bg-white transition-colors cursor-pointer"
                                        title="Remove file"
                                    >
                                        <X className="w-4 h-4" />
                                    </button>
                                </div>
                            )}

                            {shouldShowError('loiFile') && (
                                <p className="text-[11px] font-medium text-red-600 flex items-center gap-1">
                                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                    <span>{validationResult.errors.loiFile}</span>
                                </p>
                            )}

                            <input
                                ref={loiInputRef}
                                id="loi-upload-input"
                                type="file"
                                accept=".pdf,image/jpeg,image/png,image/webp"
                                onChange={handleLoiFileChange}
                                className="hidden"
                            />
                        </div>

                        {/* Audience Scope */}
                        <div>
                            <label className="block text-xs font-semibold text-gray-800 mb-2">
                                Audience Scope <span className="text-red-500">*</span>
                            </label>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                <button
                                    type="button"
                                    onClick={() => setAudienceScope('Department-Only')}
                                    className={`flex items-start gap-3 p-4 rounded-xl border text-left transition-all cursor-pointer ${audienceScope === 'Department-Only'
                                        ? 'border-[#1D4B2C] bg-[#F2F7F4]/90 ring-1 ring-[#1D4B2C]/20'
                                        : 'border-gray-200 bg-white hover:border-[#DCE8E0] hover:bg-[#FAFDFB]'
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

                                <button
                                    type="button"
                                    onClick={() => setAudienceScope('Campus-Wide')}
                                    className={`flex items-start gap-3 p-4 rounded-xl border text-left transition-all cursor-pointer ${audienceScope === 'Campus-Wide'
                                        ? 'border-[#1D4B2C] bg-[#F2F7F4]/90 ring-1 ring-[#1D4B2C]/20'
                                        : 'border-gray-200 bg-white hover:border-[#DCE8E0] hover:bg-[#FAFDFB]'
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

                        {/* Requirement Type & Dynamic Required Year Level */}
                        <div className="space-y-3">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div>
                                    <label
                                        htmlFor="event-requirement-type"
                                        className="block text-xs font-semibold text-gray-800 mb-1.5"
                                    >
                                        Requirement Type <span className="text-red-500">*</span>
                                    </label>
                                    <select
                                        id="event-requirement-type"
                                        value={requirementType}
                                        onChange={(e) => handleRequirementTypeChange(e.target.value)}
                                        className={getFieldInputClass(
                                            shouldShowError('requirementType'),
                                            'font-semibold'
                                        )}
                                    >
                                        {REQUIREMENT_TYPES.map((type) => (
                                            <option key={type} value={type}>
                                                {type}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                {requirementType === 'Year Level Required' && (
                                    <div>
                                        <label
                                            htmlFor="event-required-year-level"
                                            className="block text-xs font-semibold text-gray-800 mb-1.5"
                                        >
                                            Required Year Level <span className="text-red-500">*</span>
                                        </label>
                                        <select
                                            id="event-required-year-level"
                                            value={requiredYearLevel ?? ''}
                                            onFocus={() => markTouched('requiredYearLevel')}
                                            onChange={(e) => {
                                                markTouched('requiredYearLevel');
                                                setRequiredYearLevel(
                                                    e.target.value ? Number(e.target.value) : null
                                                );
                                            }}
                                            className={getFieldInputClass(
                                                shouldShowError('requiredYearLevel'),
                                                'font-semibold'
                                            )}
                                        >
                                            {yearLevelOptions.map((yr) => (
                                                <option key={yr} value={yr}>
                                                    {yr}
                                                </option>
                                            ))}
                                        </select>
                                        {shouldShowError('requiredYearLevel') && (
                                            <p className="text-[11px] font-medium text-red-600 mt-1 flex items-center gap-1">
                                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                                <span>{validationResult.errors.requiredYearLevel}</span>
                                            </p>
                                        )}
                                    </div>
                                )}
                            </div>

                            <p className="text-[11px] text-gray-500">
                                {requirementType === 'Optional' &&
                                    'Students can join optionally without a mandatory requirement.'}
                                {requirementType === 'Department Required' &&
                                    `Mandatory for students under ${departmentName}.`}
                                {requirementType === 'Year Level Required' &&
                                    `Mandatory for Year ${requiredYearLevel || '—'} students (up to Year ${maxYearLevel}) under ${departmentName}.`}
                            </p>
                        </div>

                        {/* Participant Limit & Registration Deadline */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div>
                                <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                                    Participant Limit <span className="text-red-500">*</span>
                                </label>
                                <input
                                    type="number"
                                    min="1"
                                    max={
                                        modality === 'Campus Facility' && selectedVenue?.max_capacity
                                            ? Number(selectedVenue.max_capacity)
                                            : undefined
                                    }
                                    placeholder="Enter max participants"
                                    value={participantLimit}
                                    onFocus={() => markTouched('participantLimit')}
                                    onChange={(e) => {
                                        markTouched('participantLimit');
                                        setParticipantLimit(e.target.value);
                                    }}
                                    className={getFieldInputClass(shouldShowError('participantLimit'))}
                                />
                                {shouldShowError('participantLimit') ? (
                                    <p className="text-[11px] font-medium text-red-600 mt-1 flex items-center gap-1">
                                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                        <span>{validationResult.errors.participantLimit}</span>
                                    </p>
                                ) : (
                                    modality === 'Campus Facility' &&
                                    selectedVenue?.max_capacity && (
                                        <p className="text-[10px] text-gray-500 mt-1">
                                            Max capacity for {selectedVenue.venue_name}:{' '}
                                            <span className="font-semibold text-gray-700">
                                                {selectedVenue.max_capacity}
                                            </span>
                                        </p>
                                    )
                                )}
                            </div>

                            <div>
                                <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                                    Registration Deadline <span className="text-red-500">*</span>
                                </label>
                                <input
                                    type="date"
                                    min={todayDateStr}
                                    max={eventDate || maxEventDateStr || undefined}
                                    value={registrationDeadline}
                                    onFocus={() => markTouched('registrationDeadline')}
                                    onChange={(e) => {
                                        markTouched('registrationDeadline');
                                        if (eventDate) markTouched('eventDate');
                                        setRegistrationDeadline(e.target.value);
                                    }}
                                    className={getFieldInputClass(shouldShowError('registrationDeadline'))}
                                />
                                {shouldShowError('registrationDeadline') ? (
                                    <p className="text-[11px] font-medium text-red-600 mt-1 flex items-center gap-1">
                                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                        <span>{validationResult.errors.registrationDeadline}</span>
                                    </p>
                                ) : (
                                    <p className="text-[10px] text-gray-400 mt-1">
                                        Required for both Campus Facility and Online events.
                                    </p>
                                )}
                            </div>
                        </div>

                        {/* Modality & Venue / Schedule Section */}
                        <div className="space-y-4">
                            <label className="block text-xs font-semibold text-gray-800">
                                Modality &amp; Schedule <span className="text-red-500">*</span>
                            </label>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setModality('Campus Facility');
                                        markTouched('venue');
                                        markTouched('scheduleTime');
                                    }}
                                    className={`flex items-start gap-3 p-4 rounded-xl border text-left transition-all cursor-pointer ${modality === 'Campus Facility'
                                        ? 'border-[#1D4B2C] bg-[#F2F7F4]/90 ring-1 ring-[#1D4B2C]/20'
                                        : 'border-gray-200 bg-white hover:border-[#DCE8E0] hover:bg-[#FAFDFB]'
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
                                            Book a campus venue &amp; verify Letter of Intent
                                        </p>
                                    </div>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        setModality('Online');
                                        setSelectedVenueId('');
                                        markTouched('scheduleTime');
                                    }}
                                    className={`flex items-start gap-3 p-4 rounded-xl border text-left transition-all cursor-pointer ${modality === 'Online'
                                        ? 'border-[#1D4B2C] bg-[#F2F7F4]/90 ring-1 ring-[#1D4B2C]/20'
                                        : 'border-gray-200 bg-white hover:border-[#DCE8E0] hover:bg-[#FAFDFB]'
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
                                            Virtual event · Admin verifies Letter of Intent
                                        </p>
                                    </div>
                                </button>
                            </div>

                            {/* Venue & Time Inputs */}
                            <div className="p-4 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] space-y-4">
                                {modality === 'Campus Facility' && (
                                    <div>
                                        <label
                                            htmlFor="facility-venue-select"
                                            className="block text-[11px] font-semibold text-gray-700 mb-1.5"
                                        >
                                            Select Campus Venue <span className="text-red-500">*</span>
                                        </label>
                                        <select
                                            id="facility-venue-select"
                                            value={selectedVenueId}
                                            onFocus={() => markTouched('venue')}
                                            onChange={(e) => {
                                                markTouched('venue');
                                                markTouched('scheduleTime');
                                                if (participantLimit) markTouched('participantLimit');
                                                setSelectedVenueId(e.target.value);
                                            }}
                                            className={getFieldInputClass(
                                                shouldShowError('venue'),
                                                'bg-white font-semibold'
                                            )}
                                        >
                                            <option value="">-- Choose an active campus facility --</option>
                                            {physicalVenues.map((v) => (
                                                <option key={v.venue_id} value={v.venue_id}>
                                                    {v.venue_name} (Cap: {v.max_capacity} ·{' '}
                                                    {formatTime12h(v.operating_hours_start)} –{' '}
                                                    {formatTime12h(v.operating_hours_end)})
                                                </option>
                                            ))}
                                        </select>
                                        {shouldShowError('venue') && (
                                            <p className="text-[11px] font-medium text-red-600 mt-1 flex items-center gap-1">
                                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                                <span>{validationResult.errors.venue}</span>
                                            </p>
                                        )}
                                    </div>
                                )}

                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                                    <div>
                                        <label className="flex items-center gap-1 text-[11px] font-semibold text-gray-700 mb-1.5">
                                            <Calendar className="w-3.5 h-3.5 text-[#1D4B2C]" />
                                            <span>Event Date <span className="text-red-500">*</span></span>
                                        </label>
                                        <input
                                            type="date"
                                            min={effectiveMinEventDateStr}
                                            max={maxEventDateStr || undefined}
                                            value={eventDate}
                                            onFocus={() => markTouched('eventDate')}
                                            onChange={(e) => {
                                                markTouched('eventDate');
                                                if (registrationDeadline) markTouched('registrationDeadline');
                                                setEventDate(e.target.value);
                                            }}
                                            className={getFieldInputClass(
                                                shouldShowError('eventDate'),
                                                'bg-white px-3 py-2'
                                            )}
                                        />
                                        {shouldShowError('eventDate') && (
                                            <p className="text-[11px] font-medium text-red-600 mt-1 flex items-center gap-1">
                                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                                <span>{validationResult.errors.eventDate}</span>
                                            </p>
                                        )}
                                    </div>

                                    <div>
                                        <label className="flex items-center gap-1 text-[11px] font-semibold text-gray-700 mb-1.5">
                                            <Clock className="w-3.5 h-3.5 text-[#1D4B2C]" />
                                            <span>Start Time <span className="text-red-500">*</span></span>
                                        </label>
                                        <input
                                            type="time"
                                            min={
                                                modality === 'Campus Facility' && selectedVenue?.operating_hours_start
                                                    ? String(selectedVenue.operating_hours_start).slice(0, 5)
                                                    : undefined
                                            }
                                            max={
                                                modality === 'Campus Facility' && selectedVenue?.operating_hours_end
                                                    ? String(selectedVenue.operating_hours_end).slice(0, 5)
                                                    : undefined
                                            }
                                            value={startTime}
                                            onFocus={() => markTouched('scheduleTime')}
                                            onChange={(e) => {
                                                markTouched('scheduleTime');
                                                setStartTime(e.target.value);
                                            }}
                                            className={getFieldInputClass(
                                                shouldShowError('scheduleTime'),
                                                'bg-white px-3 py-2'
                                            )}
                                        />
                                    </div>

                                    <div>
                                        <label className="flex items-center gap-1 text-[11px] font-semibold text-gray-700 mb-1.5">
                                            <Clock className="w-3.5 h-3.5 text-[#1D4B2C]" />
                                            <span>End Time <span className="text-red-500">*</span></span>
                                        </label>
                                        <input
                                            type="time"
                                            min={
                                                modality === 'Campus Facility' && selectedVenue?.operating_hours_start
                                                    ? String(selectedVenue.operating_hours_start).slice(0, 5)
                                                    : undefined
                                            }
                                            max={
                                                modality === 'Campus Facility' && selectedVenue?.operating_hours_end
                                                    ? String(selectedVenue.operating_hours_end).slice(0, 5)
                                                    : undefined
                                            }
                                            value={endTime}
                                            onFocus={() => markTouched('scheduleTime')}
                                            onChange={(e) => {
                                                markTouched('scheduleTime');
                                                setEndTime(e.target.value);
                                            }}
                                            className={getFieldInputClass(
                                                shouldShowError('scheduleTime'),
                                                'bg-white px-3 py-2'
                                            )}
                                        />
                                    </div>
                                </div>

                                {shouldShowError('scheduleTime') && (
                                    <p className="text-[11px] font-medium text-red-600 flex items-center gap-1">
                                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                        <span>{validationResult.errors.scheduleTime}</span>
                                    </p>
                                )}

                                {semesterBounds && (
                                    <p className="text-[10px] text-gray-500">
                                        Active semester window: {semesterBounds.startDate} to {semesterBounds.endDate}.
                                    </p>
                                )}
                            </div>
                        </div>

                        {/* Free vs. Paid Event & Registration Fee */}
                        <div className="space-y-3">
                            <div className="flex items-center justify-between gap-2">
                                <label className="block text-xs font-semibold text-gray-800">
                                    Registration <span className="text-red-500">*</span>
                                </label>
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-500">
                                    <Ticket className="w-3.5 h-3.5 text-[#1D4B2C]" />
                                    <span>{isPaidEvent ? 'Paid Event' : 'Free Event'}</span>
                                </span>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setIsPaidEvent(false);
                                        setRegistrationFee('');
                                    }}
                                    className={`flex items-start gap-3 p-4 rounded-xl border text-left transition-all cursor-pointer ${!isPaidEvent
                                        ? 'border-[#1D4B2C] bg-[#F2F7F4]/90 ring-1 ring-[#1D4B2C]/20'
                                        : 'border-gray-200 bg-white hover:border-[#DCE8E0] hover:bg-[#FAFDFB]'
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

                                <button
                                    type="button"
                                    onClick={() => {
                                        setIsPaidEvent(true);
                                        markTouched('registrationFee');
                                    }}
                                    className={`flex items-start gap-3 p-4 rounded-xl border text-left transition-all cursor-pointer ${isPaidEvent
                                        ? 'border-[#1D4B2C] bg-[#F2F7F4]/90 ring-1 ring-[#1D4B2C]/20'
                                        : 'border-gray-200 bg-white hover:border-[#DCE8E0] hover:bg-[#FAFDFB]'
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
                                <div className="p-4 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] space-y-2">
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
                                            placeholder="0.00"
                                            value={registrationFee}
                                            onFocus={() => markTouched('registrationFee')}
                                            onChange={(e) => {
                                                markTouched('registrationFee');
                                                setRegistrationFee(e.target.value);
                                            }}
                                            className={getFieldInputClass(
                                                shouldShowError('registrationFee'),
                                                'bg-white pl-8 pr-3.5 py-2'
                                            )}
                                        />
                                    </div>
                                    {shouldShowError('registrationFee') ? (
                                        <p className="text-[11px] font-medium text-red-600 flex items-center gap-1">
                                            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                            <span>{validationResult.errors.registrationFee}</span>
                                        </p>
                                    ) : (
                                        <p className="text-[11px] text-gray-500">
                                            Enter an amount greater than ₱0.00.
                                        </p>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* Live Validation Summary Callout when violations occur */}
                        {activeViolationsList.length > 0 && (
                            <div className="p-3.5 rounded-xl border border-red-200 bg-red-50/70 space-y-1.5">
                                <p className="text-xs font-bold text-red-700 flex items-center gap-1.5">
                                    <AlertCircle className="w-4 h-4 shrink-0" />
                                    <span>Validation issues detected ({activeViolationsList.length})</span>
                                </p>
                                <ul className="list-disc list-inside text-[11px] text-red-700 space-y-0.5 pl-1">
                                    {activeViolationsList.map((msg, idx) => (
                                        <li key={`${msg}-${idx}`}>{msg}</li>
                                    ))}
                                </ul>
                            </div>
                        )}

                        {/* Form Submit Footer */}
                        <div className="pt-4 border-t border-gray-100 space-y-3">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <p className="text-xs text-gray-500">
                                    Submitted to Admin Office for single-step verification.
                                </p>

                                <button
                                    type="submit"
                                    disabled={submitting || !validationResult.isValid}
                                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed shrink-0 cursor-pointer"
                                >
                                    <span>
                                        {submitting ? 'Submitting...' : 'Submit Event & Facility Request'}
                                    </span>
                                    <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                            </div>

                            <p className="text-[11px] text-gray-400">
                                Submitting does not immediately publish the event to students.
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

                            <div className="px-4 py-3.5 rounded-xl bg-[#F2F7F4] border border-[#DCE8E0]">
                                <p className="text-lg font-mono font-bold tracking-wide text-[#1D4B2C]">
                                    {generatedEventId}
                                </p>
                            </div>

                            <div className="space-y-1">
                                <p className="text-xs font-bold text-gray-800">
                                    Assigned to both Campus &amp; Online events.
                                </p>
                                <p className="text-[11px] text-gray-400 leading-relaxed">
                                    Used for tracking your facility clearance, student registrations, attendance, and certificates.
                                </p>
                            </div>
                        </div>

                        {/* Card 2: Locked Until Admin Verification */}
                        <div className="rounded-2xl border border-gray-200/90 bg-white overflow-hidden shadow-2xs">
                            <div className="px-5 py-3.5 bg-[#FBF4E4] border-b border-[#F1E1BE] flex items-center gap-3">
                                <div className="w-7 h-7 rounded-lg bg-[#F5E6C4] text-[#9A6B16] flex items-center justify-center shrink-0">
                                    <Lock className="w-3.5 h-3.5" />
                                </div>
                                <div>
                                    <p className="text-xs font-bold text-[#8A5D10]">
                                        Locked until Admin approval
                                    </p>
                                    <p className="text-[11px] text-[#A37424]">
                                        Single-step clearance verification
                                    </p>
                                </div>
                            </div>

                            <div className="p-5 space-y-4">
                                <div>
                                    <h3 className="text-sm font-bold text-gray-900">
                                        How the 3-step approval works
                                    </h3>
                                    <p className="text-[11px] text-gray-500 mt-0.5">
                                        Once the Admin Office approves your request, these tools unlock automatically:
                                    </p>
                                </div>

                                <div className="divide-y divide-gray-100">
                                    <div className="py-2.5 flex items-start gap-3">
                                        <Lock className="w-3.5 h-3.5 text-gray-400 mt-0.5 shrink-0" />
                                        <div>
                                            <p className="text-xs font-semibold text-gray-600">
                                                Publishing &amp; Visibility
                                            </p>
                                            <p className="text-[11px] text-gray-400">
                                                Make your event visible and open for student registration.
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
                                                Configure and manage event feedback forms.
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
                                    Unlocked automatically after Admin Office approval.
                                </p>
                            </div>
                        </div>

                        {/* Card 3: Before You Submit */}
                        <div className="rounded-2xl border border-[#DCE8E0] bg-[#F7FAF8] p-5 space-y-2">
                            <div className="flex items-center gap-2 text-xs font-bold text-gray-900">
                                <Info className="w-4 h-4 text-[#1D4B2C] shrink-0" />
                                <span>Before you submit</span>
                            </div>
                            <p className="text-[11px] text-gray-600 leading-relaxed pl-6">
                                Ensure your attached Letter of Intent is signed and legible, and your registration deadline is on or before the event date.
                            </p>
                        </div>
                    </div>
                </div>
            </div>
        </SidebarLayout>
    );
}