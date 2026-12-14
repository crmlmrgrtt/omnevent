import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
    ArrowLeft,
    RotateCcw,
    AlertCircle,
    Building2,
    Globe,
    Calendar,
    Users,
    FileText,
    ListChecks,
    Sparkles,
    Upload,
    RefreshCw,
    X,
    CheckCircle2,
} from 'lucide-react';
import * as backendProxy from '../../lib/backendProxy';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const MAX_DESCRIPTION_CHARS = 1000;
const MAX_LOI_BYTES = 10 * 1024 * 1024; // 10 MB
const ACCEPTED_LOI_EXTENSIONS = '.jpg,.jpeg,.png,.webp,.pdf';
const ALLOWED_LOI_MIME_TYPES = new Set([
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'application/pdf',
]);

const REQUIREMENT_TYPES = [
    {
        value: 'Optional',
        title: 'Optional',
        desc: 'Voluntary attendance; no mandatory requirement',
    },
    {
        value: 'Department Required',
        title: 'Department Required',
        desc: 'Required for students in the organizing department',
    },
    {
        value: 'Year Level Required',
        title: 'Year Level Required',
        desc: 'Required for a specific year level in the department',
    },
];

function getTodayDateString() {
    const dt = new Date();
    const year = dt.getFullYear();
    const month = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function formatDateBadge(dateStr) {
    if (!dateStr) return 'Not set';
    const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    const dt = match
        ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
        : new Date(dateStr);
    if (Number.isNaN(dt.getTime())) return String(dateStr);
    return dt.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    });
}

function toDateInputValue(val) {
    if (!val) return '';
    const str = String(val).trim();
    const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
    const dt = new Date(str);
    if (Number.isNaN(dt.getTime())) return '';
    const year = dt.getFullYear();
    const month = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function normalizeModalityValue(raw = '') {
    const val = String(raw || '').trim().toLowerCase();
    if (
        val === 'online' ||
        val === 'virtual' ||
        val.includes('online') ||
        val.includes('virtual')
    ) {
        return 'Online';
    }
    return 'Campus Facility';
}

function normalizeRequirementTypeValue(raw = '') {
    const val = String(raw || '').trim().toLowerCase();
    if (val === 'department required' || val === 'department_required') {
        return 'Department Required';
    }
    if (val === 'year level required' || val === 'year_level_required') {
        return 'Year Level Required';
    }
    return 'Optional';
}

function inferLoiMimeType(file) {
    const rawType = String(file?.type || '').trim().toLowerCase();
    if (ALLOWED_LOI_MIME_TYPES.has(rawType)) return rawType;
    const ext = String(file?.name || '').split('.').pop()?.toLowerCase();
    if (ext === 'pdf') return 'application/pdf';
    if (ext === 'png') return 'image/png';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    return '';
}

function fileToBase64Payload(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const dataUrl = String(reader.result || '');
            const commaIdx = dataUrl.indexOf(',');
            resolve(commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl);
        };
        reader.onerror = () => reject(new Error('Failed to read selected file.'));
        reader.readAsDataURL(file);
    });
}

async function uploadLetterOfIntentFile({ file, eventId, departmentId }) {
    if (typeof backendProxy.uploadEventAsset === 'function') {
        return backendProxy.uploadEventAsset({
            file,
            assetType: 'letter_of_intent',
            eventId,
            departmentId,
        });
    }

    const mimeType = inferLoiMimeType(file);
    const base64Data = await fileToBase64Payload(file);
    return callProxy('uploadEventAsset', {
        assetType: 'letter_of_intent',
        folderPrefix: 'letters-of-intent',
        eventId,
        event_id: eventId,
        departmentId,
        department_id: departmentId,
        fileName: file.name,
        contentType: mimeType || file.type || 'application/octet-stream',
        base64Data,
    });
}

function extractRejectionReason(ev, logs = []) {
    const direct =
        ev?.rejection_reason ??
        ev?.admin_rejection_reason ??
        ev?.rejectionReason ??
        ev?.remarks ??
        '';
    if (String(direct).trim()) {
        return String(direct).trim();
    }

    const matched = (logs || []).find((log) => {
        const text = String(log?.action_performed || '');
        return (
            text.startsWith(`EVENT_REJECTED|${ev?.event_id}|`) ||
            text.startsWith(`EVENT_PROPOSAL_REJECTED|${ev?.event_id}|`) ||
            text.startsWith(`ADMIN_OFFICE_EVENT_REJECTED|${ev?.event_id}|`) ||
            text.startsWith(`ADVISER_EVENT_REJECTED|${ev?.event_id}|`)
        );
    });

    if (matched) {
        const parts = String(matched.action_performed).split('|');
        const reasonText = parts.slice(2).join('|').trim();
        if (reasonText) return reasonText;
    }

    return 'Reason required by Admin Office (no reason text recorded).';
}

export default function EditEvent() {
    const { profile } = useAuth();
    const navigate = useNavigate();
    const location = useLocation();
    const [searchParams] = useSearchParams();
    const loiInputRef = useRef(null);

    const stateEvent = location.state?.event || null;
    const targetEventId = String(
        location.state?.eventId ||
            stateEvent?.event_id ||
            searchParams.get('eventId') ||
            ''
    ).trim();

    const departmentName =
        profile?.departments?.department_name || 'Department Workspace';
    const maxYearLevel = useMemo(() => {
        const rawMax = Number(
            profile?.departments?.max_year_level ??
                eventRecordMaxFallback(stateEvent) ??
                4
        );
        return Number.isInteger(rawMax) && rawMax >= 1 ? rawMax : 4;
    }, [profile?.departments?.max_year_level, stateEvent]);

    const [eventRecord, setEventRecord] = useState(stateEvent);
    const [venues, setVenues] = useState([]);
    const [loading, setLoading] = useState(!stateEvent);
    const [submitting, setSubmitting] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');

    // Re-upload state for Letter of Intent
    const [newLoiFile, setNewLoiFile] = useState(null);
    const [newLoiPreviewUrl, setNewLoiPreviewUrl] = useState('');
    const [loiError, setLoiError] = useState('');

    const [formState, setFormState] = useState({
        title: '',
        description: '',
        audience_scope: 'Department-Only',
        requirement_type: 'Optional',
        required_year_level: '',
        modality: 'Campus Facility',
        venue_id: '',
        proposed_event_date: '',
        registration_deadline: '',
        max_registration_limit: '',
        is_paid_event: false,
        registration_fee: '',
        letter_of_intent_url: '',
    });

    function eventRecordMaxFallback(ev) {
        const yr = Number(ev?.required_year_level);
        return Number.isInteger(yr) && yr > 4 ? yr : 4;
    }

    useEffect(() => {
        if (!newLoiFile) {
            setNewLoiPreviewUrl('');
            return undefined;
        }
        const isImage = inferLoiMimeType(newLoiFile).startsWith('image/');
        if (!isImage) {
            setNewLoiPreviewUrl('');
            return undefined;
        }
        const objectUrl = URL.createObjectURL(newLoiFile);
        setNewLoiPreviewUrl(objectUrl);
        return () => URL.revokeObjectURL(objectUrl);
    }, [newLoiFile]);

    const handleLoiFileChange = (e) => {
        const file = e.target.files?.[0] || null;
        setLoiError('');
        setErrorMsg('');

        if (!file) return;

        const mime = inferLoiMimeType(file);
        if (!ALLOWED_LOI_MIME_TYPES.has(mime)) {
            setLoiError(
                'Unsupported file format. Please upload a JPG, PNG, WEBP image or PDF document.'
            );
            e.target.value = '';
            return;
        }

        if (file.size > MAX_LOI_BYTES) {
            setLoiError('File size must not exceed 10 MB.');
            e.target.value = '';
            return;
        }

        setNewLoiFile(file);
    };

    const handleClearReplacementFile = () => {
        setNewLoiFile(null);
        setLoiError('');
        if (loiInputRef.current) {
            loiInputRef.current.value = '';
        }
    };

    const populateFormFromEvent = useCallback((ev, venueList = []) => {
        if (!ev) return;

        const clearances = Array.isArray(ev.facility_clearances)
            ? ev.facility_clearances
            : ev.facility_clearances
                ? [ev.facility_clearances]
                : [];
        const activeClearances = clearances.filter(
            (c) =>
                String(c?.clearance_status || '').trim().toLowerCase() !==
                'superseded'
        );
        const primaryFc = activeClearances[0] || clearances[0] || null;
        const venueObj = Array.isArray(primaryFc?.venues)
            ? primaryFc.venues[0]
            : primaryFc?.venues;

        const evModality = normalizeModalityValue(
            ev.modality || ev.event_modality || ev.delivery_mode || ''
        );
        const evReqType = normalizeRequirementTypeValue(ev.requirement_type);
        const existingVenueId =
            ev.venueId ??
            ev.venue_id ??
            primaryFc?.venue_id ??
            venueObj?.venue_id ??
            '';

        const activeVenues = venueList.filter((v) => v?.is_active !== false);
        const listToUse = activeVenues.length > 0 ? activeVenues : venueList;
        const defaultFacilityId =
            evModality === 'Campus Facility'
                ? existingVenueId || listToUse[0]?.venue_id || ''
                : '';

        setFormState({
            title: ev.title || '',
            description: String(ev.description ?? ev.event_description ?? ''),
            audience_scope: ev.audience_scope || 'Department-Only',
            requirement_type: evReqType,
            required_year_level:
                evReqType === 'Year Level Required' &&
                ev.required_year_level != null
                    ? String(ev.required_year_level)
                    : '',
            modality: evModality,
            venue_id: defaultFacilityId ? String(defaultFacilityId) : '',
            proposed_event_date: toDateInputValue(
                ev.proposed_event_date || ev.eventDate || ev.event_date
            ),
            registration_deadline: toDateInputValue(ev.registration_deadline),
            max_registration_limit:
                ev.max_registration_limit != null
                    ? String(ev.max_registration_limit)
                    : '',
            is_paid_event: Boolean(ev.is_paid_event),
            registration_fee:
                ev.registration_fee != null ? String(ev.registration_fee) : '',
            letter_of_intent_url: ev.letter_of_intent_url || '',
        });
    }, []);

    useEffect(() => {
        let active = true;

        async function loadEditPageData() {
            if (!profile?.department_id) {
                setLoading(false);
                return;
            }

            setLoading(!stateEvent);
            setErrorMsg('');

            try {
                const [eventsPayload, facilityPayload] = await Promise.all([
                    callProxy('getOfficerEventsDirectory', {
                        departmentId: profile.department_id,
                        department_id: profile.department_id,
                    }),
                    callProxy('getFacilityScheduleAndRequests', {
                        departmentId: profile.department_id,
                    }).catch(() => null),
                ]);

                if (!active) return;

                const facilityData = facilityPayload?.data || facilityPayload || {};
                const venueList = Array.isArray(facilityData?.venues)
                    ? facilityData.venues
                    : [];
                setVenues(venueList);

                const data = eventsPayload?.data || eventsPayload || {};
                const deptEvents = Array.isArray(data?.events) ? data.events : [];
                const allLogs = Array.isArray(data?.auditLogs)
                    ? data.auditLogs
                    : Array.isArray(data?.publishedLogs)
                        ? data.publishedLogs
                        : [];

                const matched = deptEvents.find(
                    (ev) => String(ev?.event_id || '').trim() === targetEventId
                );

                const resolvedEv = matched
                    ? {
                          ...matched,
                          rejectionReason:
                              matched.rejectionReason ||
                              extractRejectionReason(matched, allLogs),
                      }
                    : stateEvent
                        ? {
                              ...stateEvent,
                              rejectionReason:
                                  stateEvent.rejectionReason ||
                                  extractRejectionReason(stateEvent, allLogs),
                          }
                        : null;

                if (!resolvedEv) {
                    setErrorMsg(
                        targetEventId
                            ? `Unable to find event "${targetEventId}".`
                            : 'No event selected for editing.'
                    );
                    return;
                }

                setEventRecord(resolvedEv);
                populateFormFromEvent(resolvedEv, venueList);
            } catch (err) {
                if (!active) return;
                setErrorMsg(
                    err instanceof Error
                        ? err.message
                        : 'Failed to load event details.'
                );
            } finally {
                if (active) setLoading(false);
            }
        }

        loadEditPageData();
        return () => {
            active = false;
        };
    }, [profile?.department_id, targetEventId, stateEvent, populateFormFromEvent]);

    const availableVenues = useMemo(() => {
        const active = venues.filter((v) => v?.is_active !== false);
        return active.length > 0 ? active : venues;
    }, [venues]);

    const yearLevelChoices = useMemo(
        () => Array.from({ length: maxYearLevel }, (_, idx) => idx + 1),
        [maxYearLevel]
    );

    const selectedVenueObj = useMemo(
        () =>
            availableVenues.find(
                (v) => String(v?.venue_id) === String(formState.venue_id)
            ) || null,
        [availableVenues, formState.venue_id]
    );

    const handleSubmit = async (e) => {
        e.preventDefault();
        const activeEventId = eventRecord?.event_id || targetEventId;
        if (!activeEventId) {
            setErrorMsg('Missing Event ID for resubmission.');
            return;
        }

        const cleanTitle = formState.title.trim();
        if (!cleanTitle) {
            setErrorMsg('Event title is required before resubmitting.');
            return;
        }
        if (cleanTitle.length > 150) {
            setErrorMsg('Event title must be 150 characters or fewer.');
            return;
        }

        const cleanDescription = formState.description.trim();
        if (!cleanDescription) {
            setErrorMsg(
                'Event description / objectives is required before resubmitting.'
            );
            return;
        }
        if (cleanDescription.length > MAX_DESCRIPTION_CHARS) {
            setErrorMsg(
                `Description must be ${MAX_DESCRIPTION_CHARS} characters or fewer.`
            );
            return;
        }

        const normalizedReqType = normalizeRequirementTypeValue(
            formState.requirement_type
        );
        let parsedYearLevel = null;
        if (normalizedReqType === 'Year Level Required') {
            const yrNum = Number(formState.required_year_level);
            if (
                !Number.isInteger(yrNum) ||
                yrNum < 1 ||
                yrNum > maxYearLevel
            ) {
                setErrorMsg(
                    `Please select a valid required year level (1 to ${maxYearLevel}).`
                );
                return;
            }
            parsedYearLevel = yrNum;
        }

        const normalizedModality = normalizeModalityValue(formState.modality);
        const parsedFacilityId =
            normalizedModality === 'Campus Facility'
                ? Number(formState.venue_id)
                : null;

        if (
            normalizedModality === 'Campus Facility' &&
            (!Number.isInteger(parsedFacilityId) || parsedFacilityId <= 0)
        ) {
            setErrorMsg(
                'Please select a chosen facility for Campus Facility events.'
            );
            return;
        }

        const todayStr = getTodayDateString();
        const deadlineVal = formState.registration_deadline.trim();
        const proposedDateVal = formState.proposed_event_date.trim();

        if (!/^\d{4}-\d{2}-\d{2}$/.test(proposedDateVal)) {
            setErrorMsg('Please provide a valid proposed event date.');
            return;
        }
        if (proposedDateVal < todayStr) {
            setErrorMsg('Proposed event date cannot be in the past.');
            return;
        }

        if (!/^\d{4}-\d{2}-\d{2}$/.test(deadlineVal)) {
            setErrorMsg('Please provide a valid registration deadline.');
            return;
        }
        if (deadlineVal < todayStr) {
            setErrorMsg('Registration deadline cannot be in the past.');
            return;
        }
        if (deadlineVal > proposedDateVal) {
            setErrorMsg(
                'Registration deadline cannot be later than the proposed event date.'
            );
            return;
        }

        let parsedCap = null;
        if (String(formState.max_registration_limit).trim() !== '') {
            const capNum = Number(formState.max_registration_limit);
            if (!Number.isInteger(capNum) || capNum <= 0) {
                setErrorMsg(
                    'Participant cap must be a positive whole number.'
                );
                return;
            }
            parsedCap = capNum;
        }

        let parsedFee = 0;
        if (formState.is_paid_event) {
            const feeNum = Number(formState.registration_fee);
            if (!Number.isFinite(feeNum) || feeNum <= 0) {
                setErrorMsg(
                    'Paid events require a registration fee greater than ₱0.00.'
                );
                return;
            }
            parsedFee = Number(feeNum.toFixed(2));
        }

        if (loiError) {
            setErrorMsg(loiError);
            return;
        }

        let resolvedLoiUrl = formState.letter_of_intent_url.trim() || null;

        try {
            setSubmitting(true);
            setErrorMsg('');

            if (newLoiFile) {
                const uploadRes = await uploadLetterOfIntentFile({
                    file: newLoiFile,
                    eventId: activeEventId,
                    departmentId: profile?.department_id,
                });

                if (uploadRes?.error) {
                    throw new Error(uploadRes.error);
                }

                const uploadData = uploadRes?.data || uploadRes || {};
                const uploadedRef = String(
                    uploadData.publicUrl ||
                        uploadData.signedUrl ||
                        uploadData.url ||
                        uploadData.filePath ||
                        ''
                ).trim();

                if (!uploadedRef) {
                    throw new Error(
                        'Letter of Intent uploaded, but no file path or URL was returned.'
                    );
                }

                resolvedLoiUrl = uploadedRef;
                setFormState((prev) => ({
                    ...prev,
                    letter_of_intent_url: uploadedRef,
                }));
            }

            if (
                resolvedLoiUrl &&
                !/^https?:\/\//i.test(resolvedLoiUrl) &&
                !/^[a-zA-Z0-9._/-]+$/.test(resolvedLoiUrl)
            ) {
                setErrorMsg(
                    'Please enter a valid Letter of Intent URL or storage path.'
                );
                setSubmitting(false);
                return;
            }

            const payload = {
                eventId: activeEventId,
                event_id: activeEventId,
                departmentId: profile?.department_id,
                department_id: profile?.department_id,
                officerId: profile?.user_id,
                title: cleanTitle,
                description: cleanDescription,
                audience_scope: formState.audience_scope,
                requirement_type: normalizedReqType,
                required_year_level: parsedYearLevel,
                modality: normalizedModality,
                venue_id: parsedFacilityId,
                venueId: parsedFacilityId,
                facilityRequest:
                    normalizedModality === 'Campus Facility'
                        ? {
                              venue_id: parsedFacilityId,
                              event_date: proposedDateVal,
                          }
                        : null,
                proposed_event_date: proposedDateVal,
                registration_deadline: deadlineVal,
                max_registration_limit: parsedCap,
                is_paid_event: Boolean(formState.is_paid_event),
                registration_fee: parsedFee,
                letter_of_intent_url: resolvedLoiUrl,
                approval_status: 'Pending',
                resubmit: true,
            };

            const res = await callProxy('editAndResubmitEvent', payload);
            if (res?.error) {
                throw new Error(res.error);
            }

            navigate('/officers/events', {
                state: {
                    resubmitNotice: `"${cleanTitle}" was updated and resubmitted for approval.`,
                },
            });
        } catch (err) {
            setErrorMsg(
                err instanceof Error
                    ? err.message
                    : 'Unable to edit and resubmit this event.'
            );
        } finally {
            setSubmitting(false);
        }
    };

    const displayedEventId = eventRecord?.event_id || targetEventId || 'EVENT';
    const rejectionReason =
        eventRecord?.rejectionReason ||
        extractRejectionReason(eventRecord || {});

    const requirementSummaryText =
        formState.requirement_type === 'Year Level Required' &&
        formState.required_year_level
            ? `Year ${formState.required_year_level} Required`
            : formState.requirement_type;

    const existingLoiValue = formState.letter_of_intent_url.trim();
    const isExistingLoiImage =
        /^https?:\/\//i.test(existingLoiValue) &&
        /\.(png|jpe?g|webp)(\?.*)?$/i.test(existingLoiValue);

    return (
        <SidebarLayout
            portalLabel="OFFICER PORTAL"
            navItems={OFFICER_NAV_ITEMS}
            footerTagline="DWCC · Campus management"
        >
            <div className="max-w-4xl mx-auto space-y-5">
                {/* Top Navigation & Status Pill */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                        type="button"
                        onClick={() => navigate('/officers/events')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#C6DFCF] text-xs font-semibold text-gray-700 hover:text-[#1D4B2C] transition-colors cursor-pointer"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Back to Department Events</span>
                    </button>

                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-50 text-red-700 border border-red-200 text-[11px] font-semibold">
                        <span className="w-1.5 h-1.5 rounded-full bg-red-600" />
                        <span>Rejected · Ready for Revision</span>
                    </span>
                </div>

                {/* Hero Header with Event ID Pill at Top of Title */}
                <div className="rounded-2xl border border-[#DCE8E0] bg-gradient-to-br from-[#F2F7F4] via-white to-[#FAFDFB] p-5 sm:p-6 shadow-2xs space-y-4">
                    <div>
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold tracking-wider uppercase text-[#1D4B2C] bg-[#E1EFE6] border border-[#C6DFCF] px-2.5 py-0.5 rounded-md">
                            {displayedEventId}
                        </span>
                        <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-2">
                            Edit Event Request
                        </h1>
                        <p className="text-xs text-gray-500 mt-1">
                            {departmentName} · Revise your proposal details, attendance requirement, chosen facility, and Letter of Intent before resubmitting.
                        </p>
                    </div>

                    {/* Quick Live Snapshot Strip */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                        <div className="rounded-xl border border-[#DCE8E0] bg-white/90 px-3.5 py-2.5 flex items-center gap-2.5">
                            <span className="w-8 h-8 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
                                <ListChecks className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                                    Requirement
                                </p>
                                <p className="text-xs font-bold text-gray-900 truncate">
                                    {requirementSummaryText}
                                </p>
                            </div>
                        </div>

                        <div className="rounded-xl border border-[#DCE8E0] bg-white/90 px-3.5 py-2.5 flex items-center gap-2.5">
                            <span className="w-8 h-8 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
                                {formState.modality === 'Online' ? (
                                    <Globe className="w-4 h-4" />
                                ) : (
                                    <Building2 className="w-4 h-4" />
                                )}
                            </span>
                            <div className="min-w-0">
                                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                                    Venue / Modality
                                </p>
                                <p className="text-xs font-bold text-gray-900 truncate">
                                    {formState.modality === 'Online'
                                        ? 'Online / Virtual'
                                        : selectedVenueObj?.venue_name ||
                                          'Select Facility'}
                                </p>
                            </div>
                        </div>

                        <div className="rounded-xl border border-[#DCE8E0] bg-white/90 px-3.5 py-2.5 flex items-center gap-2.5">
                            <span className="w-8 h-8 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
                                <Calendar className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                                    Proposed Date
                                </p>
                                <p className="text-xs font-bold text-gray-900 truncate">
                                    {formatDateBadge(
                                        formState.proposed_event_date
                                    )}
                                </p>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Rejection Reason Callout */}
                <div className="flex items-start gap-3 rounded-2xl border border-red-200/90 bg-red-50/80 px-4 py-3.5 text-xs text-red-900 shadow-2xs">
                    <span className="w-7 h-7 rounded-lg bg-red-100 text-red-700 flex items-center justify-center shrink-0 mt-0.5">
                        <AlertCircle className="w-4 h-4" />
                    </span>
                    <div className="leading-relaxed">
                        <p className="font-bold text-red-800">
                            Reviewer Rejection Feedback
                        </p>
                        <p className="text-red-700 mt-0.5">{rejectionReason}</p>
                    </div>
                </div>

                {loading ? (
                    <div className="rounded-2xl border border-gray-200/90 bg-white p-10 text-center text-xs text-gray-400 shadow-2xs">
                        Loading event details...
                    </div>
                ) : (
                    <form onSubmit={handleSubmit} className="space-y-5">
                        {/* SECTION 1: BASIC INFORMATION */}
                        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-4">
                            <div className="flex items-center gap-2.5 border-b border-gray-100 pb-3.5">
                                <span className="w-8 h-8 rounded-xl bg-[#F2F7F4] border border-[#DCE8E0] text-[#1D4B2C] flex items-center justify-center shrink-0">
                                    <Sparkles className="w-4 h-4" />
                                </span>
                                <div>
                                    <h2 className="text-sm font-bold text-gray-900">
                                        1. Basic Event Information
                                    </h2>
                                    <p className="text-[11px] text-gray-500">
                                        Update the event title and clear objectives for reviewers.
                                    </p>
                                </div>
                            </div>

                            <div>
                                <label
                                    htmlFor="edit-event-title"
                                    className="block text-xs font-semibold text-gray-700 mb-1.5"
                                >
                                    Event Title{' '}
                                    <span className="text-red-600">*</span>
                                </label>
                                <input
                                    id="edit-event-title"
                                    type="text"
                                    required
                                    maxLength={150}
                                    value={formState.title}
                                    onChange={(e) =>
                                        setFormState((prev) => ({
                                            ...prev,
                                            title: e.target.value,
                                        }))
                                    }
                                    placeholder="e.g., Annual IT Symposium 2026"
                                    className="w-full rounded-xl border border-gray-200 bg-[#FAFDFB] px-3.5 py-2.5 text-xs font-medium text-gray-900 focus:outline-none focus:bg-white focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                />
                            </div>

                            <div>
                                <div className="flex items-center justify-between mb-1.5">
                                    <label
                                        htmlFor="edit-event-description"
                                        className="block text-xs font-semibold text-gray-700"
                                    >
                                        Event Description &amp; Objectives{' '}
                                        <span className="text-red-600">*</span>
                                    </label>
                                    <span className="text-[11px] font-medium text-gray-400 tabular-nums">
                                        {formState.description.length} /{' '}
                                        {MAX_DESCRIPTION_CHARS.toLocaleString()}
                                    </span>
                                </div>
                                <textarea
                                    id="edit-event-description"
                                    rows={4}
                                    required
                                    maxLength={MAX_DESCRIPTION_CHARS}
                                    value={formState.description}
                                    onChange={(e) =>
                                        setFormState((prev) => ({
                                            ...prev,
                                            description: e.target.value,
                                        }))
                                    }
                                    placeholder="Describe the event purpose, target participants, and objectives..."
                                    className="w-full rounded-xl border border-gray-200 bg-[#FAFDFB] px-3.5 py-2.5 text-xs text-gray-900 leading-relaxed focus:outline-none focus:bg-white focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                />
                            </div>
                        </section>

                        {/* SECTION 2: AUDIENCE SCOPE & REQUIREMENT TYPE */}
                        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
                            <div className="flex items-center gap-2.5 border-b border-gray-100 pb-3.5">
                                <span className="w-8 h-8 rounded-xl bg-[#F2F7F4] border border-[#DCE8E0] text-[#1D4B2C] flex items-center justify-center shrink-0">
                                    <Users className="w-4 h-4" />
                                </span>
                                <div>
                                    <h2 className="text-sm font-bold text-gray-900">
                                        2. Audience Scope &amp; Requirement Type
                                    </h2>
                                    <p className="text-[11px] text-gray-500">
                                        Specify who can join and whether attendance is optional or required.
                                    </p>
                                </div>
                            </div>

                            {/* Audience Scope */}
                            <div>
                                <span className="block text-xs font-semibold text-gray-700 mb-2">
                                    Audience Scope
                                </span>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {[
                                        {
                                            value: 'Department-Only',
                                            title: 'Department-Only',
                                            desc: `Restricted to ${departmentName}`,
                                        },
                                        {
                                            value: 'Campus-Wide',
                                            title: 'Campus-Wide',
                                            desc: 'Open across campus departments',
                                        },
                                    ].map((opt) => {
                                        const selected =
                                            formState.audience_scope ===
                                            opt.value;
                                        return (
                                            <button
                                                key={opt.value}
                                                type="button"
                                                onClick={() =>
                                                    setFormState((prev) => ({
                                                        ...prev,
                                                        audience_scope: opt.value,
                                                    }))
                                                }
                                                className={`text-left rounded-xl border p-3.5 transition-all cursor-pointer ${
                                                    selected
                                                        ? 'border-[#1D4B2C] bg-[#F2F7F4] ring-2 ring-[#1D4B2C]/15'
                                                        : 'border-gray-200 bg-[#FAFDFB] hover:border-[#C6DFCF] hover:bg-white'
                                                }`}
                                            >
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="text-xs font-bold text-gray-900">
                                                        {opt.title}
                                                    </span>
                                                    <span
                                                        className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                                            selected
                                                                ? 'border-[#1D4B2C] bg-[#1D4B2C]'
                                                                : 'border-gray-300 bg-white'
                                                        }`}
                                                    >
                                                        {selected && (
                                                            <span className="w-1.5 h-1.5 rounded-full bg-white" />
                                                        )}
                                                    </span>
                                                </div>
                                                <p className="text-[11px] text-gray-500 mt-1">
                                                    {opt.desc}
                                                </p>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Requirement Type */}
                            <div className="space-y-3 pt-1">
                                <span className="block text-xs font-semibold text-gray-700">
                                    Requirement Type{' '}
                                    <span className="text-red-600">*</span>
                                </span>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                    {REQUIREMENT_TYPES.map((req) => {
                                        const selected =
                                            formState.requirement_type ===
                                            req.value;
                                        return (
                                            <button
                                                key={req.value}
                                                type="button"
                                                onClick={() =>
                                                    setFormState((prev) => ({
                                                        ...prev,
                                                        requirement_type: req.value,
                                                        required_year_level:
                                                            req.value ===
                                                            'Year Level Required'
                                                                ? prev.required_year_level ||
                                                                  '1'
                                                                : '',
                                                    }))
                                                }
                                                className={`text-left rounded-xl border p-3.5 transition-all cursor-pointer ${
                                                    selected
                                                        ? 'border-[#1D4B2C] bg-[#F2F7F4] ring-2 ring-[#1D4B2C]/15'
                                                        : 'border-gray-200 bg-[#FAFDFB] hover:border-[#C6DFCF] hover:bg-white'
                                                }`}
                                            >
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="text-xs font-bold text-gray-900">
                                                        {req.title}
                                                    </span>
                                                    <span
                                                        className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                                            selected
                                                                ? 'border-[#1D4B2C] bg-[#1D4B2C]'
                                                                : 'border-gray-300 bg-white'
                                                        }`}
                                                    >
                                                        {selected && (
                                                            <span className="w-1.5 h-1.5 rounded-full bg-white" />
                                                        )}
                                                    </span>
                                                </div>
                                                <p className="text-[11px] text-gray-500 mt-1 leading-snug">
                                                    {req.desc}
                                                </p>
                                            </button>
                                        );
                                    })}
                                </div>

                                {formState.requirement_type ===
                                    'Year Level Required' && (
                                    <div className="rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] p-3.5">
                                        <label
                                            htmlFor="edit-required-year-level"
                                            className="block text-xs font-semibold text-gray-700 mb-1.5"
                                        >
                                            Required Year Level{' '}
                                            <span className="text-red-600">*</span>
                                        </label>
                                        <select
                                            id="edit-required-year-level"
                                            required
                                            value={formState.required_year_level}
                                            onChange={(e) =>
                                                setFormState((prev) => ({
                                                    ...prev,
                                                    required_year_level:
                                                        e.target.value,
                                                }))
                                            }
                                            className="w-full sm:w-56 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                        >
                                            <option value="">
                                                Select year level...
                                            </option>
                                            {yearLevelChoices.map((yr) => (
                                                <option key={yr} value={yr}>
                                                    Year {yr}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                )}
                            </div>
                        </section>

                        {/* SECTION 3: MODALITY, FACILITY & SCHEDULE */}
                        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
                            <div className="flex items-center gap-2.5 border-b border-gray-100 pb-3.5">
                                <span className="w-8 h-8 rounded-xl bg-[#F2F7F4] border border-[#DCE8E0] text-[#1D4B2C] flex items-center justify-center shrink-0">
                                    <Building2 className="w-4 h-4" />
                                </span>
                                <div>
                                    <h2 className="text-sm font-bold text-gray-900">
                                        3. Modality, Facility &amp; Schedule
                                    </h2>
                                    <p className="text-[11px] text-gray-500">
                                        Choose Online or Campus Facility, pick the venue, and set dates and capacity.
                                    </p>
                                </div>
                            </div>

                            {/* Modality */}
                            <div className="space-y-3">
                                <span className="block text-xs font-semibold text-gray-700">
                                    Modality &amp; Chosen Facility
                                </span>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {[
                                        {
                                            value: 'Campus Facility',
                                            title: 'Campus Facility',
                                            desc: 'Select a campus venue for approval',
                                            Icon: Building2,
                                        },
                                        {
                                            value: 'Online',
                                            title: 'Online',
                                            desc: 'Virtual session · No facility needed',
                                            Icon: Globe,
                                        },
                                    ].map((mod) => {
                                        const selected =
                                            formState.modality === mod.value;
                                        const ModIcon = mod.Icon;
                                        return (
                                            <button
                                                key={mod.value}
                                                type="button"
                                                onClick={() => {
                                                    setFormState((prev) => ({
                                                        ...prev,
                                                        modality: mod.value,
                                                        venue_id:
                                                            mod.value ===
                                                            'Campus Facility'
                                                                ? prev.venue_id ||
                                                                  String(
                                                                      availableVenues[0]
                                                                          ?.venue_id ||
                                                                          ''
                                                                  )
                                                                : '',
                                                    }));
                                                }}
                                                className={`text-left rounded-xl border p-3.5 transition-all cursor-pointer ${
                                                    selected
                                                        ? 'border-[#1D4B2C] bg-[#F2F7F4] ring-2 ring-[#1D4B2C]/15'
                                                        : 'border-gray-200 bg-[#FAFDFB] hover:border-[#C6DFCF] hover:bg-white'
                                                }`}
                                            >
                                                <div className="flex items-center gap-2.5">
                                                    <span
                                                        className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                                                            selected
                                                                ? 'bg-[#E1EFE6] text-[#1D4B2C]'
                                                                : 'bg-gray-100 text-gray-500'
                                                        }`}
                                                    >
                                                        <ModIcon className="w-4 h-4" />
                                                    </span>
                                                    <span className="text-xs font-bold text-gray-900">
                                                        {mod.title}
                                                    </span>
                                                </div>
                                                <p className="text-[11px] text-gray-500 mt-1.5">
                                                    {mod.desc}
                                                </p>
                                            </button>
                                        );
                                    })}
                                </div>

                                {formState.modality === 'Campus Facility' ? (
                                    <div className="rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] p-3.5">
                                        <label
                                            htmlFor="edit-chosen-facility"
                                            className="block text-xs font-semibold text-gray-700 mb-1.5"
                                        >
                                            Chosen Facility{' '}
                                            <span className="text-red-600">*</span>
                                        </label>
                                        <select
                                            id="edit-chosen-facility"
                                            required
                                            value={formState.venue_id}
                                            onChange={(e) =>
                                                setFormState((prev) => ({
                                                    ...prev,
                                                    venue_id: e.target.value,
                                                }))
                                            }
                                            className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-medium text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                        >
                                            <option value="">
                                                Select chosen facility...
                                            </option>
                                            {availableVenues.map((v) => (
                                                <option
                                                    key={v.venue_id}
                                                    value={v.venue_id}
                                                >
                                                    {v.venue_name}
                                                    {v.max_capacity
                                                        ? ` (Cap: ${v.max_capacity})`
                                                        : ''}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                ) : (
                                    <div className="rounded-xl border border-gray-200 bg-[#FAFDFB] px-3.5 py-2.5 text-xs text-gray-500">
                                        Chosen Facility:{' '}
                                        <span className="font-semibold text-gray-700">
                                            Online / Virtual (No Campus Facility Required)
                                        </span>
                                    </div>
                                )}
                            </div>

                            {/* Proposed Date, Registration Deadline, and Participant Limit */}
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                                <div>
                                    <label
                                        htmlFor="edit-proposed-event-date"
                                        className="block text-xs font-semibold text-gray-700 mb-1.5"
                                    >
                                        Proposed Event Date{' '}
                                        <span className="text-red-600">*</span>
                                    </label>
                                    <input
                                        id="edit-proposed-event-date"
                                        type="date"
                                        required
                                        min={
                                            formState.registration_deadline ||
                                            getTodayDateString()
                                        }
                                        value={formState.proposed_event_date}
                                        onChange={(e) =>
                                            setFormState((prev) => ({
                                                ...prev,
                                                proposed_event_date:
                                                    e.target.value,
                                            }))
                                        }
                                        className="w-full rounded-xl border border-gray-200 bg-[#FAFDFB] px-3 py-2 text-xs text-gray-900 focus:outline-none focus:bg-white focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                    />
                                </div>

                                <div>
                                    <label
                                        htmlFor="edit-registration-deadline"
                                        className="block text-xs font-semibold text-gray-700 mb-1.5"
                                    >
                                        Registration Deadline{' '}
                                        <span className="text-red-600">*</span>
                                    </label>
                                    <input
                                        id="edit-registration-deadline"
                                        type="date"
                                        required
                                        min={getTodayDateString()}
                                        max={
                                            formState.proposed_event_date ||
                                            undefined
                                        }
                                        value={formState.registration_deadline}
                                        onChange={(e) =>
                                            setFormState((prev) => ({
                                                ...prev,
                                                registration_deadline:
                                                    e.target.value,
                                            }))
                                        }
                                        className="w-full rounded-xl border border-gray-200 bg-[#FAFDFB] px-3 py-2 text-xs text-gray-900 focus:outline-none focus:bg-white focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                    />
                                </div>

                                <div>
                                    <label
                                        htmlFor="edit-event-cap"
                                        className="block text-xs font-semibold text-gray-700 mb-1.5"
                                    >
                                        Participant Limit
                                    </label>
                                    <input
                                        id="edit-event-cap"
                                        type="number"
                                        min="1"
                                        step="1"
                                        value={formState.max_registration_limit}
                                        onChange={(e) =>
                                            setFormState((prev) => ({
                                                ...prev,
                                                max_registration_limit:
                                                    e.target.value,
                                            }))
                                        }
                                        placeholder="Unlimited"
                                        className="w-full rounded-xl border border-gray-200 bg-[#FAFDFB] px-3 py-2 text-xs text-gray-900 focus:outline-none focus:bg-white focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                    />
                                </div>
                            </div>
                        </section>

                        {/* SECTION 4: DOCUMENTATION & REGISTRATION FEE */}
                        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-4">
                            <div className="flex items-center gap-2.5 border-b border-gray-100 pb-3.5">
                                <span className="w-8 h-8 rounded-xl bg-[#F2F7F4] border border-[#DCE8E0] text-[#1D4B2C] flex items-center justify-center shrink-0">
                                    <FileText className="w-4 h-4" />
                                </span>
                                <div>
                                    <h2 className="text-sm font-bold text-gray-900">
                                        4. Documentation &amp; Registration Fee
                                    </h2>
                                    <p className="text-[11px] text-gray-500">
                                        Re-upload a replacement Letter of Intent image or PDF if the previous upload was incorrect, or update the link directly.
                                    </p>
                                </div>
                            </div>

                            {/* Re-upload Letter of Intent Block */}
                            <div className="rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] p-4 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <span className="block text-xs font-semibold text-gray-800">
                                            Letter of Intent File (Re-upload / Replace)
                                        </span>
                                        <p className="text-[11px] text-gray-500">
                                            Accepts JPG, PNG, WEBP, or PDF up to 10 MB. Uploaded when you click Save &amp; Resubmit.
                                        </p>
                                    </div>

                                    <div className="flex items-center gap-2">
                                        <input
                                            ref={loiInputRef}
                                            id="edit-loi-file-input"
                                            type="file"
                                            accept={ACCEPTED_LOI_EXTENSIONS}
                                            onChange={handleLoiFileChange}
                                            className="hidden"
                                        />
                                        <button
                                            type="button"
                                            onClick={() =>
                                                loiInputRef.current?.click()
                                            }
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#1D4B2C] bg-white hover:bg-[#E1EFE6]/60 text-[#1D4B2C] text-xs font-semibold transition-colors cursor-pointer"
                                        >
                                            {newLoiFile || existingLoiValue ? (
                                                <>
                                                    <RefreshCw className="w-3.5 h-3.5" />
                                                    <span>
                                                        {newLoiFile
                                                            ? 'Change File'
                                                            : 'Re-upload Letter'}
                                                    </span>
                                                </>
                                            ) : (
                                                <>
                                                    <Upload className="w-3.5 h-3.5" />
                                                    <span>Upload Letter</span>
                                                </>
                                            )}
                                        </button>

                                        {newLoiFile && (
                                            <button
                                                type="button"
                                                onClick={handleClearReplacementFile}
                                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 text-gray-600 text-xs font-semibold transition-colors cursor-pointer"
                                            >
                                                <X className="w-3.5 h-3.5" />
                                                <span>Cancel Replacement</span>
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {newLoiFile ? (
                                    <div className="rounded-xl border border-[#C6DFCF] bg-white p-3 space-y-2.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2 min-w-0">
                                                <CheckCircle2 className="w-4 h-4 text-[#1D4B2C] shrink-0" />
                                                <span className="text-xs font-bold text-gray-900 truncate">
                                                    New file ready: {newLoiFile.name}
                                                </span>
                                            </div>
                                            <span className="text-[11px] font-medium text-gray-500 shrink-0 tabular-nums">
                                                {(
                                                    newLoiFile.size /
                                                    (1024 * 1024)
                                                ).toFixed(2)}{' '}
                                                MB
                                            </span>
                                        </div>

                                        {newLoiPreviewUrl && (
                                            <div className="rounded-lg border border-gray-200 bg-[#FAFDFB] p-2">
                                                <img
                                                    src={newLoiPreviewUrl}
                                                    alt="New Letter of Intent preview"
                                                    className="max-h-56 w-full object-contain rounded-md mx-auto"
                                                />
                                            </div>
                                        )}
                                    </div>
                                ) : existingLoiValue ? (
                                    <div className="rounded-xl border border-gray-200 bg-white p-3 space-y-2">
                                        <div className="flex items-center justify-between gap-2 text-xs">
                                            <span className="font-semibold text-gray-700 shrink-0">
                                                Current Letter of Intent:
                                            </span>
                                            <span className="font-mono text-[11px] text-gray-500 truncate">
                                                {existingLoiValue}
                                            </span>
                                        </div>
                                        {isExistingLoiImage && (
                                            <div className="rounded-lg border border-gray-200 bg-[#FAFDFB] p-2">
                                                <img
                                                    src={existingLoiValue}
                                                    alt="Current Letter of Intent"
                                                    className="max-h-48 w-full object-contain rounded-md mx-auto"
                                                />
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <div className="rounded-xl border border-dashed border-gray-300 bg-white px-3.5 py-2.5 text-xs text-gray-500">
                                        No Letter of Intent uploaded yet. Click{' '}
                                        <span className="font-semibold text-gray-700">
                                            Upload Letter
                                        </span>{' '}
                                        to attach an image or PDF.
                                    </div>
                                )}

                                {loiError && (
                                    <p className="text-xs font-medium text-red-600">
                                        {loiError}
                                    </p>
                                )}
                            </div>

                            <div>
                                <label
                                    htmlFor="edit-letter-of-intent-url"
                                    className="block text-xs font-semibold text-gray-700 mb-1.5"
                                >
                                    Letter of Intent URL / Storage Path
                                </label>
                                <input
                                    id="edit-letter-of-intent-url"
                                    type="text"
                                    value={formState.letter_of_intent_url}
                                    onChange={(e) => {
                                        setFormState((prev) => ({
                                            ...prev,
                                            letter_of_intent_url:
                                                e.target.value,
                                        }));
                                    }}
                                    placeholder="https://... or letters-of-intent/..."
                                    className="w-full rounded-xl border border-gray-200 bg-[#FAFDFB] px-3.5 py-2.5 text-xs text-gray-900 focus:outline-none focus:bg-white focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                                />
                            </div>

                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-3.5">
                                <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-gray-700 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={formState.is_paid_event}
                                        onChange={(e) =>
                                            setFormState((prev) => ({
                                                ...prev,
                                                is_paid_event: e.target.checked,
                                                registration_fee: e.target.checked
                                                    ? prev.registration_fee
                                                    : '',
                                            }))
                                        }
                                        className="rounded border-gray-300 text-[#1D4B2C] focus:ring-[#1D4B2C]"
                                    />
                                    <span>Paid Registration Event</span>
                                </label>

                                {formState.is_paid_event && (
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-bold text-gray-500">
                                            ₱
                                        </span>
                                        <input
                                            type="number"
                                            min="0.01"
                                            step="0.01"
                                            value={formState.registration_fee}
                                            onChange={(e) =>
                                                setFormState((prev) => ({
                                                    ...prev,
                                                    registration_fee:
                                                        e.target.value,
                                                }))
                                            }
                                            placeholder="0.00"
                                            className="w-28 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                                        />
                                    </div>
                                )}
                            </div>

                            {errorMsg && (
                                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                                    {errorMsg}
                                </div>
                            )}

                            {/* Only Action Button Difference: Save & Resubmit */}
                            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-gray-100">
                                <button
                                    type="submit"
                                    disabled={submitting}
                                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold shadow-2xs transition-colors disabled:opacity-50 cursor-pointer"
                                >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span>
                                        {submitting
                                            ? newLoiFile
                                                ? 'Uploading & Resubmitting...'
                                                : 'Resubmitting...'
                                            : 'Save & Resubmit'}
                                    </span>
                                </button>
                            </div>
                        </section>
                    </form>
                )}
            </div>
        </SidebarLayout>
    );
}