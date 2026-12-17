import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ArrowLeft,
  CheckCircle2,
  Lock,
  Upload,
  Bold,
  Italic,
  Underline,
  List,
  Link2,
  GripVertical,
  ArrowUp,
  ArrowDown,
  Plus,
  Trash2,
  X,
  Image as ImageIcon,
  FileCheck2,
  MapPin,
  AlertCircle,
  LayoutTemplate,
  FilePlus2,
  EyeOff,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester'];
const DEFAULT_CERTIFICATE_MESSAGE =
  'Congratulations {{student_name}}! Thank you for participating in {{event_title}} on {{event_date}}. Your certificate is ready with verification code {{certificate_code}}.';

const DEFAULT_EVAL_QUESTIONS = [
  {
    localId: 'q-1',
    text: 'Are you satisfied with the event?',
    type: 'Multiple choice',
    choiceMode: 'radio',
    required: true,
    options: ['Very Satisfied', 'Satisfied', 'Neutral', 'Dissatisfied'],
  },
  {
    localId: 'q-2',
    text: 'What can we improve for our next event?',
    type: 'Open ended',
    choiceMode: 'radio',
    required: false,
    options: ['Option 1', 'Option 2'],
  },
];

function normalizeStatusLower(val = '') {
  return String(val || '').trim().toLowerCase();
}

function resolveEventLifecycleStatus(eventObj) {
  const rawEventStatus = String(eventObj?.event_status || '').trim();
  const rawApprovalStatus = String(eventObj?.approval_status || '').trim();
  const eventStatusLower = normalizeStatusLower(rawEventStatus);
  const approvalLower = normalizeStatusLower(rawApprovalStatus);

  if (eventStatusLower === 'published' || approvalLower === 'published') {
    return 'Published';
  }
  if (eventStatusLower === 'completed' || approvalLower === 'completed') {
    return 'Completed';
  }
  if (
    eventStatusLower === 'cancelled' ||
    eventStatusLower === 'canceled' ||
    approvalLower === 'cancelled' ||
    approvalLower === 'canceled'
  ) {
    return 'Cancelled';
  }
  if (eventStatusLower === 'unpublished') {
    return 'Unpublished';
  }
  if (approvalLower === 'approved' || eventStatusLower === 'approved') {
    return 'Approved';
  }

  return rawApprovalStatus || rawEventStatus || 'Unpublished';
}

function isSummerTerm(value = '') {
  return String(value || '').trim().toLowerCase() === 'summer';
}

function normalizeSemester(sem = '') {
  const clean = String(sem || '').trim();
  return isSummerTerm(clean) ? '' : clean;
}

function isOnlineEventModality(eventObj) {
  if (!eventObj) return false;
  const modalityLower = normalizeStatusLower(
    eventObj.modality ?? eventObj.event_modality ?? ''
  );
  return (
    modalityLower === 'online' ||
    modalityLower === 'virtual' ||
    modalityLower.includes('online') ||
    modalityLower.includes('virtual')
  );
}

function getClearancesArray(eventObj) {
  if (Array.isArray(eventObj?.facility_clearances)) {
    return eventObj.facility_clearances;
  }
  if (
    eventObj?.facility_clearances &&
    typeof eventObj.facility_clearances === 'object'
  ) {
    return [eventObj.facility_clearances];
  }
  return [];
}

function getActiveClearances(eventObj) {
  return getClearancesArray(eventObj).filter(
    (c) => normalizeStatusLower(c?.clearance_status) !== 'superseded'
  );
}

function pickActiveClearance(eventObj) {
  const clearances = getActiveClearances(eventObj);
  return (
    clearances.find(
      (c) => normalizeStatusLower(c?.clearance_status) === 'approved'
    ) ||
    clearances.find(
      (c) =>
        normalizeStatusLower(c?.clearance_status) === 'no approval required'
    ) ||
    clearances[0] ||
    null
  );
}

function resolveEventReferenceDate(eventObj) {
  const clearance = pickActiveClearance(eventObj);
  return (
    clearance?.event_date ||
    eventObj?.proposed_event_date ||
    eventObj?.event_date ||
    eventObj?.registration_deadline ||
    eventObj?.created_at ||
    ''
  );
}

function normalizeSchoolYear(sy = '') {
  return String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();
}

function formatDisplaySY(sy = '') {
  const clean = normalizeSchoolYear(sy);
  return clean.includes('-') ? clean.replace('-', ' – ') : clean;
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
  const explicit = normalizeSemester(rowSem);
  if (explicit) return explicit;

  if (!dateStr) return '';
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const month = Number(match[2]);
    if (month >= 8 && month <= 12) return '1st Semester';
    if (month >= 1 && month <= 7) return '2nd Semester';
    return '';
  }
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return '';
  const month = dt.getMonth() + 1;
  if (month >= 8 && month <= 12) return '1st Semester';
  if (month >= 1 && month <= 7) return '2nd Semester';
  return '';
}

function formatDateDisplay(dateStr) {
  if (!dateStr) return 'TBD';
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const dt = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function extractCutoffDatePart(val = '', fallbackDate = '') {
  if (val) {
    const str = String(val).trim();
    const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
    const dt = new Date(str);
    if (!Number.isNaN(dt.getTime())) {
      const pad = (n) => String(n).padStart(2, '0');
      return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(
        dt.getDate()
      )}`;
    }
  }
  return fallbackDate ? String(fallbackDate).slice(0, 10) : '';
}

function extractCutoffTimePart(val = '') {
  if (!val) return '23:59';
  const str = String(val).trim();
  const match = str.match(/[T\s](\d{2}:\d{2})/);
  if (match) return match[1];
  const dt = new Date(str);
  if (Number.isNaN(dt.getTime())) return '23:59';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

function dbTypeToUi(dbType) {
  if (dbType === 'Open Text') return 'Open ended';
  return 'Multiple choice';
}

function uiTypeToDb(uiType) {
  if (uiType === 'Open ended') return 'Open Text';
  return 'Multiple Choice';
}

function normalizeQuestionOptions(rawOptions) {
  if (Array.isArray(rawOptions)) {
    const cleaned = rawOptions
      .map((item) =>
        typeof item === 'string'
          ? item
          : String(item?.label ?? item?.text ?? item?.option_text ?? '')
      )
      .filter((s) => s.trim().length > 0);
    return cleaned.length > 0 ? cleaned : ['Option 1', 'Option 2'];
  }
  if (typeof rawOptions === 'string' && rawOptions.trim()) {
    try {
      const parsed = JSON.parse(rawOptions);
      if (Array.isArray(parsed)) return normalizeQuestionOptions(parsed);
    } catch {
      // Fallback to newline/pipe split
    }
    const split = rawOptions
      .split(/\r?\n|\|/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (split.length > 0) return split;
  }
  return ['Option 1', 'Option 2'];
}

function mapRawQuestionsToUi(rawQuestions = [], prefix = 'q') {
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    return DEFAULT_EVAL_QUESTIONS.map((q, i) => ({
      ...q,
      localId: `${prefix}-${i + 1}`,
      options: [...q.options],
    }));
  }

  return rawQuestions.map((q, idx) => ({
    localId:
      q.question_id != null
        ? `${prefix}-${q.question_id}`
        : `${prefix}-${idx + 1}`,
    text: String(q.question_text ?? q.text ?? '').trim(),
    type: dbTypeToUi(q.question_type ?? q.type),
    choiceMode:
      String(q.choice_mode ?? q.choiceMode ?? 'radio').toLowerCase() ===
      'checkbox'
        ? 'checkbox'
        : 'radio',
    required: Boolean(q.is_required ?? q.required ?? true),
    options: normalizeQuestionOptions(
      q.options ?? q.choices ?? q.question_options ?? q.options_json
    ),
  }));
}

function renderCertificateMessagePreview(templateText, { eventTitle, eventDate }) {
  const raw = String(templateText || '').trim();
  if (!raw) return DEFAULT_CERTIFICATE_MESSAGE;

  return raw
    .replace(/\{\{\s*student_name\s*\}\}/gi, 'Juan Dela Cruz')
    .replace(
      /\{\{\s*event_title\s*\}\}/gi,
      eventTitle || 'Department Event'
    )
    .replace(/\{\{\s*event_date\s*\}\}/gi, eventDate || 'TBD')
    .replace(/\{\{\s*certificate_code\s*\}\}/gi, 'CERT-EVT-2026-001');
}

function readRedirectedEventContext() {
  if (typeof window === 'undefined') {
    return { eventId: '', initialEvent: null };
  }

  const params = new URLSearchParams(window.location.search);
  const queryEventId =
    params.get('eventId') || params.get('event_id') || params.get('id') || '';

  const historyState = window.history.state;
  const nestedState =
    historyState?.usr || historyState?.state || historyState || {};
  const stateEvent =
    nestedState?.event ||
    nestedState?.eventData ||
    nestedState?.selectedEvent ||
    null;

  const stateEventId =
    stateEvent?.event_id ??
    stateEvent?.id ??
    nestedState?.eventId ??
    nestedState?.event_id ??
    '';

  return {
    eventId: String(queryEventId || stateEventId || '').trim(),
    initialEvent:
      stateEvent && typeof stateEvent === 'object' ? stateEvent : null,
  };
}

export default function Publish() {
  const { profile } = useAuth();
  const descTextareaRef = useRef(null);
  const certMessageRef = useRef(null);
  const posterInputRef = useRef(null);
  const certFileInputRef = useRef(null);
  const evalScrollContainerRef = useRef(null);
  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);
  const activeEventRef = useRef(null);
  const lastLoadedSetupEventIdRef = useRef('');

  const redirectedRef = useRef(readRedirectedEventContext());
  const targetEventId = redirectedRef.current.eventId;

  const officerAssignedSY = useMemo(
    () => normalizeSchoolYear(profile?.school_year || ''),
    [profile?.school_year]
  );

  const [schoolYear, setSchoolYear] = useState(() =>
    normalizeSchoolYear(profile?.school_year || '')
  );
  const [semester, setSemester] = useState('');
  const [schoolYearOptions, setSchoolYearOptions] = useState(() =>
    readSharedSchoolYears()
  );
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);
  const [termsLoaded, setTermsLoaded] = useState(false);

  const [deptEvents, setDeptEvents] = useState(() =>
    redirectedRef.current.initialEvent ? [redirectedRef.current.initialEvent] : []
  );
  const [venues, setVenues] = useState([]);
  const [loadingEvents, setLoadingEvents] = useState(true);

  // Card 01: Event Details, Venue & Materials
  const [finalDescription, setFinalDescription] = useState('');
  const [selectedVenueId, setSelectedVenueId] = useState('');
  const [venueEventDate, setVenueEventDate] = useState('');
  const [venueStartTime, setVenueStartTime] = useState('');
  const [venueEndTime, setVenueEndTime] = useState('');
  const [posterFiles, setPosterFiles] = useState([]);
  const [existingBannerUrl, setExistingBannerUrl] = useState('');
  const [isDraggingPoster, setIsDraggingPoster] = useState(false);

  // Card 02: Registration Setup
  const [participantCap, setParticipantCap] = useState('');
  const [cutoffDate, setCutoffDate] = useState('');
  const [cutoffTime, setCutoffTime] = useState('23:59');
  const [audienceScope, setAudienceScope] = useState('Department Exclusive');
  const [requirementType, setRequirementType] = useState('Optional');
  const [requiredYearLevel, setRequiredYearLevel] = useState(null);

  // Card 03: Evaluation Builder + Existing vs New Template Choice
  const [evalMode, setEvalMode] = useState('new'); // 'existing' | 'new'
  const [evaluationTemplates, setEvaluationTemplates] = useState([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [newTemplateName, setNewTemplateName] = useState('');
  const [evalTab, setEvalTab] = useState('questions');
  const [questions, setQuestions] = useState(() =>
    DEFAULT_EVAL_QUESTIONS.map((q) => ({ ...q, options: [...q.options] }))
  );

  // Card 04: Certificate Template & Customizable Recipient Message
  const [templatePath, setTemplatePath] = useState('');
  const [loadedTemplateUrl, setLoadedTemplateUrl] = useState('');
  const [certTemplateFile, setCertTemplateFile] = useState(null);
  const [certPreviewBlobUrl, setCertPreviewBlobUrl] = useState('');
  const [certificateMessage, setCertificateMessage] = useState(
    DEFAULT_CERTIFICATE_MESSAGE
  );
  const [dynamicFields, setDynamicFields] = useState([
    {
      id: 'df-1',
      fieldKey: 'Student name',
      tag: '{{student_name}}',
      xPercent: 50,
      yPercent: 54,
      fontSize: 32,
      alignment: 'Center',
    },
  ]);
  const [activeFieldIdx, setActiveFieldIdx] = useState(0);

  const [publishingEvent, setPublishingEvent] = useState(false);
  const [unpublishingEvent, setUnpublishingEvent] = useState(false);
  const [showUnpublishModal, setShowUnpublishModal] = useState(false);
  const [isPublishedLive, setIsPublishedLive] = useState(false);
  const [banner, setBanner] = useState(null);

  const departmentName =
    profile?.departments?.department_name || 'Department Workspace';
  const departmentCode = profile?.departments?.department_code || 'DEPT';

  // Keep schoolYear synced to the officer's assigned school_year once AuthContext loads `profile`
  useEffect(() => {
    if (officerAssignedSY && !userSelectedSYRef.current) {
      setSchoolYear(officerAssignedSY);
    }
  }, [officerAssignedSY]);

  const handleBackToEvents = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (window.history.length > 1) {
      window.history.back();
    } else {
      window.location.assign('/events');
    }
  }, []);

  const handleSchoolYearChange = useCallback((val) => {
    userSelectedSYRef.current = true;
    setSchoolYear(normalizeSchoolYear(val));
    setBanner(null);
  }, []);

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    setSemester(normalizeSemester(val));
    setBanner(null);
  }, []);

  const activeEvent = useMemo(() => {
    if (targetEventId) {
      const matched = deptEvents.find(
        (ev) => String(ev.event_id ?? ev.id ?? '').trim() === targetEventId
      );
      if (matched) return matched;
    }
    return redirectedRef.current.initialEvent || null;
  }, [deptEvents, targetEventId]);

  const activeEventId = activeEvent
    ? String(activeEvent.event_id ?? activeEvent.id ?? '').trim()
    : '';

  useEffect(() => {
    activeEventRef.current = activeEvent;
  }, [activeEvent]);

  const combinedSchoolYearOptions = useMemo(() => {
    const derivedFromEvents = deptEvents
      .map((ev) =>
        normalizeSchoolYear(
          ev.school_year || getSchoolYearFromDate(resolveEventReferenceDate(ev))
        )
      )
      .filter(Boolean);
    return Array.from(
      new Set(
        [
          officerAssignedSY,
          ...schoolYearOptions.map(normalizeSchoolYear),
          ...derivedFromEvents,
          ...readSharedSchoolYears(),
        ].filter(Boolean)
      )
    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [officerAssignedSY, schoolYearOptions, deptEvents]);

  const combinedSemesterOptions = useMemo(() => {
    const derivedFromEvents = deptEvents
      .map((ev) =>
        resolveSemesterFromRecord(ev.semester, resolveEventReferenceDate(ev))
      )
      .filter(Boolean);
    return Array.from(
      new Set(
        [
          ...DEFAULT_SEMESTERS,
          ...semesterOptions.map(normalizeSemester).filter(Boolean),
          ...derivedFromEvents,
        ].filter(Boolean)
      )
    );
  }, [semesterOptions, deptEvents]);

  const isOnlineEvent = useMemo(
    () => isOnlineEventModality(activeEvent),
    [activeEvent]
  );

  const activeRequirementSummary = useMemo(() => {
    const type = String(requirementType || '').trim() || 'Optional';
    const parsedYear = Number(requiredYearLevel);
    if (
      type === 'Year Level Required' &&
      Number.isInteger(parsedYear) &&
      parsedYear >= 1
    ) {
      return `Year Level Required : ${parsedYear}`;
    }
    return type;
  }, [requirementType, requiredYearLevel]);

  const activeCertificateBgUrl = useMemo(() => {
    if (certPreviewBlobUrl) return certPreviewBlobUrl;
    if (loadedTemplateUrl && /^https?:\/\//i.test(loadedTemplateUrl)) {
      return loadedTemplateUrl;
    }
    return '';
  }, [certPreviewBlobUrl, loadedTemplateUrl]);

  useEffect(() => {
    return () => {
      if (certPreviewBlobUrl) {
        URL.revokeObjectURL(certPreviewBlobUrl);
      }
      posterFiles.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
    };
  }, [certPreviewBlobUrl, posterFiles]);

  useEffect(() => {
    let active = true;

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId: profile?.department_id ?? 0,
        });
        const termData = res?.data || res || {};
        const years = Array.isArray(termData.schoolYears)
          ? termData.schoolYears.map(normalizeSchoolYear).filter(Boolean)
          : [];
        const sems = Array.isArray(termData.semesters)
          ? termData.semesters.map(normalizeSemester).filter(Boolean)
          : [];

        if (!active) return;
        setSchoolYearOptions((prev) =>
          Array.from(
            new Set(
              [
                officerAssignedSY,
                ...years,
                ...prev,
                ...readSharedSchoolYears(),
              ].filter(Boolean)
            )
          ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        );
        setSemesterOptions((prev) =>
          Array.from(
            new Set(
              [
                ...DEFAULT_SEMESTERS,
                ...prev.map(normalizeSemester),
                ...sems,
              ].filter(Boolean)
            )
          )
        );

        if (!userSelectedSYRef.current) {
          const nextSY = normalizeSchoolYear(
            officerAssignedSY || termData.activeSchoolYear || years[0] || ''
          );
          if (nextSY) {
            setSchoolYear(nextSY);
          }
        }

        if (!userSelectedSemRef.current) {
          const nextSem = normalizeSemester(termData.activeSemester || '');
          if (nextSem) {
            setSemester((prev) => prev || nextSem);
          }
        }
      } catch {
        if (!active) return;
        setSchoolYearOptions((prev) =>
          Array.from(
            new Set(
              [officerAssignedSY, ...prev, ...readSharedSchoolYears()].filter(
                Boolean
              )
            )
          ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        );
        if (!userSelectedSYRef.current && officerAssignedSY) {
          setSchoolYear(officerAssignedSY);
        }
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicTerms();
    return () => {
      active = false;
    };
  }, [profile?.department_id, officerAssignedSY]);

  const fetchDepartmentEvents = useCallback(async () => {
    if (!profile?.department_id) return;
    setLoadingEvents(true);

    try {
      const targetSY = normalizeSchoolYear(schoolYear || officerAssignedSY);
      const targetSem = normalizeSemester(semester);

      const [payload, scheduleRes] = await Promise.all([
        callProxy('getPublishableDepartmentEvents', {
          departmentId: profile.department_id,
          department_id: profile.department_id,
          ...(targetEventId ? { eventId: targetEventId } : {}),
          schoolYear: targetSY || undefined,
          school_year: targetSY || undefined,
          semester: targetSem || undefined,
        }),
        callProxy('getFacilityScheduleAndRequests', {
          departmentId: profile.department_id,
          department_id: profile.department_id,
          schoolYear: targetSY || undefined,
          school_year: targetSY || undefined,
          semester: targetSem || undefined,
        }).catch(() => null),
      ]);

      const list = Array.isArray(payload?.events) ? payload.events : [];
      const schedulePayload = scheduleRes?.data ?? scheduleRes ?? {};
      const allClearances = Array.isArray(schedulePayload?.clearances)
        ? schedulePayload.clearances
        : [];

      const enrichedList = list.map((ev) => {
        if (
          Array.isArray(ev.facility_clearances) &&
          ev.facility_clearances.length > 0
        ) {
          return ev;
        }
        const matchedClearances = allClearances.filter(
          (fc) => String(fc.event_id) === String(ev.event_id)
        );
        return {
          ...ev,
          facility_clearances: matchedClearances,
        };
      });

      setDeptEvents(enrichedList);

      const venueList = Array.isArray(schedulePayload?.venues)
        ? schedulePayload.venues
        : Array.isArray(payload?.venues)
        ? payload.venues
        : [];
      setVenues(venueList);
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Failed to load event: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setLoadingEvents(false);
    }
  }, [
    profile?.department_id,
    schoolYear,
    officerAssignedSY,
    semester,
    targetEventId,
  ]);

  useEffect(() => {
    if (!termsLoaded) return;
    fetchDepartmentEvents();
  }, [termsLoaded, fetchDepartmentEvents]);

  const handleSelectExistingTemplate = useCallback(
    (templateIdVal, templatesList = evaluationTemplates) => {
      setSelectedTemplateId(templateIdVal);
      if (!templateIdVal) return;

      const matched = templatesList.find(
        (t) => String(t.template_id ?? t.id) === String(templateIdVal)
      );
      if (!matched) return;

      const rawQs =
        matched.questions ??
        matched.evaluation_questions ??
        matched.items ??
        [];

      if (Array.isArray(rawQs) && rawQs.length > 0) {
        setQuestions(
          mapRawQuestionsToUi(
            rawQs,
            `tpl-${matched.template_id ?? matched.id}`
          )
        );
      }
    },
    [evaluationTemplates]
  );

  const handleSwitchEvalMode = (nextMode) => {
    setEvalMode(nextMode);
    if (nextMode === 'existing') {
      const targetId =
        selectedTemplateId ||
        (evaluationTemplates[0]
          ? String(
              evaluationTemplates[0].template_id ?? evaluationTemplates[0].id
            )
          : '');
      if (targetId) {
        handleSelectExistingTemplate(targetId, evaluationTemplates);
      }
    } else if (nextMode === 'new') {
      setSelectedTemplateId('');
    }
  };

  useEffect(() => {
    const currentEvent = activeEventRef.current;

    if (!activeEventId || !currentEvent) {
      lastLoadedSetupEventIdRef.current = '';
      setFinalDescription('');
      setSelectedVenueId('');
      setVenueEventDate('');
      setVenueStartTime('');
      setVenueEndTime('');
      setExistingBannerUrl('');
      setCutoffDate('');
      setCutoffTime('23:59');
      setRequirementType('Optional');
      setRequiredYearLevel(null);
      setIsPublishedLive(false);
      setEvalMode('new');
      setSelectedTemplateId('');
      setNewTemplateName('');
      return;
    }

    // Prevent re-fetching the same event when deptEvents updates in place
    if (lastLoadedSetupEventIdRef.current === activeEventId) {
      return;
    }
    lastLoadedSetupEventIdRef.current = activeEventId;

    const activeClearance = pickActiveClearance(currentEvent);
    const dbStatus = resolveEventLifecycleStatus(currentEvent);
    const dbPublished = dbStatus === 'Published';

    const resolvedVenueDate = activeClearance?.event_date
      ? String(activeClearance.event_date).slice(0, 10)
      : currentEvent.proposed_event_date
      ? String(currentEvent.proposed_event_date).slice(0, 10)
      : currentEvent.event_date
      ? String(currentEvent.event_date).slice(0, 10)
      : '';

    const nextReqType =
      String(currentEvent.requirement_type || '').trim() || 'Optional';
    const parsedYear = Number(currentEvent.required_year_level);
    const nextReqYear =
      nextReqType === 'Year Level Required' &&
      Number.isInteger(parsedYear) &&
      parsedYear >= 1
        ? parsedYear
        : null;

    setFinalDescription(
      String(
        currentEvent.description ?? currentEvent.event_description ?? ''
      ).trim()
    );
    setSelectedVenueId(
      activeClearance?.venue_id != null
        ? String(activeClearance.venue_id)
        : currentEvent.venue_id != null
        ? String(currentEvent.venue_id)
        : ''
    );
    setVenueEventDate(resolvedVenueDate);
    setVenueStartTime(
      activeClearance?.start_time
        ? String(activeClearance.start_time).slice(0, 5)
        : ''
    );
    setVenueEndTime(
      activeClearance?.end_time
        ? String(activeClearance.end_time).slice(0, 5)
        : ''
    );

    setExistingBannerUrl(currentEvent.banner_url || '');
    setPosterFiles((prev) => {
      prev.forEach((p) => p.previewUrl && URL.revokeObjectURL(p.previewUrl));
      return [];
    });
    setCertTemplateFile(null);
    setCertPreviewBlobUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return '';
    });
    setCertificateMessage(
      currentEvent.certificate_message ||
        currentEvent.certificate_delivery_message ||
        DEFAULT_CERTIFICATE_MESSAGE
    );
    setParticipantCap(
      currentEvent.max_registration_limit
        ? String(currentEvent.max_registration_limit)
        : ''
    );
    setCutoffDate(
      extractCutoffDatePart(
        currentEvent.registration_deadline,
        resolvedVenueDate
      )
    );
    setCutoffTime(extractCutoffTimePart(currentEvent.registration_deadline));
    setAudienceScope(currentEvent.audience_scope || 'Department Exclusive');
    setRequirementType(nextReqType);
    setRequiredYearLevel(nextReqYear);
    setIsPublishedLive(dbPublished);

    let cancelled = false;

    const loadRelatedSetup = async () => {
      try {
        const [setup, tplRes] = await Promise.all([
          callProxy('getEventPublishSetup', {
            eventId: activeEventId,
            departmentId: profile?.department_id ?? null,
            templateId: currentEvent.template_id || null,
          }),
          callProxy('getEvaluationTemplates', {
            departmentId: profile?.department_id ?? null,
            department_id: profile?.department_id ?? null,
          }).catch(() => null),
        ]);

        if (cancelled) return;

        const tplPayload = tplRes?.data ?? tplRes ?? {};
        const fetchedTemplates = Array.isArray(tplPayload?.templates)
          ? tplPayload.templates
          : Array.isArray(setup?.templates)
          ? setup.templates
          : [];

        setEvaluationTemplates(fetchedTemplates);

        const setupEvent = setup?.event || {};
        if (setupEvent.requirement_type) {
          const sType = String(setupEvent.requirement_type).trim() || 'Optional';
          const sYearNum = Number(setupEvent.required_year_level);
          setRequirementType(sType);
          setRequiredYearLevel(
            sType === 'Year Level Required' &&
              Number.isInteger(sYearNum) &&
              sYearNum >= 1
              ? sYearNum
              : null
          );
        }

        const fc = setup?.facilityClearance || setup?.clearance;
        if (fc) {
          if (fc.venue_id != null) setSelectedVenueId(String(fc.venue_id));
          if (fc.event_date) {
            const fcDate = String(fc.event_date).slice(0, 10);
            setVenueEventDate(fcDate);
            setCutoffDate((prev) => prev || fcDate);
          }
          if (fc.start_time) {
            setVenueStartTime(String(fc.start_time).slice(0, 5));
          }
          if (fc.end_time) setVenueEndTime(String(fc.end_time).slice(0, 5));

          setDeptEvents((prev) =>
            prev.map((ev) => {
              if (String(ev.event_id) !== activeEventId) {
                return ev;
              }
              const nextClearances = Array.isArray(
                setupEvent?.facility_clearances
              )
                ? setupEvent.facility_clearances
                : getActiveClearances(ev).length > 0
                ? [...getActiveClearances(ev), fc]
                : [fc];

              return {
                ...ev,
                ...(setupEvent?.event_status
                  ? { event_status: setupEvent.event_status }
                  : {}),
                facility_clearances: nextClearances,
              };
            })
          );
        }

        const boundTemplateId =
          setup?.templateId ??
          setup?.template_id ??
          setupEvent?.template_id ??
          currentEvent?.template_id ??
          '';

        if (
          boundTemplateId &&
          fetchedTemplates.some(
            (t) => String(t.template_id ?? t.id) === String(boundTemplateId)
          )
        ) {
          setEvalMode('existing');
          setSelectedTemplateId(String(boundTemplateId));
        } else {
          setEvalMode('new');
          setSelectedTemplateId('');
        }

        if (Array.isArray(setup?.questions) && setup.questions.length > 0) {
          setQuestions(mapRawQuestionsToUi(setup.questions, 'db'));
        } else if (boundTemplateId) {
          const matchedTpl = fetchedTemplates.find(
            (t) => String(t.template_id ?? t.id) === String(boundTemplateId)
          );
          const tplQs =
            matchedTpl?.questions ?? matchedTpl?.evaluation_questions ?? [];
          if (Array.isArray(tplQs) && tplQs.length > 0) {
            setQuestions(mapRawQuestionsToUi(tplQs, 'tpl'));
          }
        }

        const savedCertMessage =
          setup?.certificateMessage ??
          setup?.certificate_message ??
          setup?.certificateTemplate?.delivery_message ??
          setup?.certificateTemplate?.certificate_message ??
          setup?.certificateTemplate?.message_template ??
          '';

        if (savedCertMessage) {
          setCertificateMessage(String(savedCertMessage));
        }

        if (setup?.certificateTemplate) {
          const certData = setup.certificateTemplate;
          setTemplatePath(certData.template_file_path || '');
          setLoadedTemplateUrl(certData.template_file_path || '');
          try {
            const parsed = JSON.parse(
              certData.placeholder_positions_json || '[]'
            );
            if (Array.isArray(parsed) && parsed.length > 0) {
              setDynamicFields(parsed);
              setActiveFieldIdx(0);
            }
          } catch {
            // Keep default dynamic field if JSON is custom
          }
        } else {
          setTemplatePath('');
          setLoadedTemplateUrl('');
        }

        setIsPublishedLive(
          dbPublished ||
            Boolean(setup?.isPublished) ||
            normalizeStatusLower(setupEvent?.event_status) === 'published'
        );
      } catch {
        setIsPublishedLive(dbPublished);
      }
    };

    loadRelatedSetup();

    return () => {
      cancelled = true;
    };
  }, [activeEventId, profile?.department_id]);

  const applyTextFormat = (formatType) => {
    const el = descTextareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? finalDescription.length;
    const end = el.selectionEnd ?? finalDescription.length;
    const selected = finalDescription.slice(start, end);

    let insertion = selected;
    if (formatType === 'bold') insertion = `**${selected || 'bold text'}**`;
    if (formatType === 'italic') insertion = `*${selected || 'italic text'}*`;
    if (formatType === 'underline') {
      insertion = `<u>${selected || 'underlined text'}</u>`;
    }
    if (formatType === 'list') insertion = `\n• ${selected || 'List item'}`;
    if (formatType === 'link')
      insertion = `[${selected || 'Link label'}](https://)`;

    const nextValue =
      finalDescription.slice(0, start) + insertion + finalDescription.slice(end);
    setFinalDescription(nextValue);
  };

  const handleInsertCertificateToken = (token) => {
    const el = certMessageRef.current;
    if (!el) {
      setCertificateMessage(
        (prev) => `${prev}${prev.endsWith(' ') ? '' : ' '}${token}`
      );
      return;
    }
    const start = el.selectionStart ?? certificateMessage.length;
    const end = el.selectionEnd ?? certificateMessage.length;
    const nextValue =
      certificateMessage.slice(0, start) +
      token +
      certificateMessage.slice(end);
    setCertificateMessage(nextValue);

    requestAnimationFrame(() => {
      el.focus();
      const nextCursor = start + token.length;
      el.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const handlePosterFiles = (fileList) => {
    const incoming = Array.from(fileList || []).filter((f) => {
      const validType = /\.(png|jpe?g|webp|pdf)$/i.test(f.name);
      const validSize = f.size <= 10 * 1024 * 1024;
      return validType && validSize;
    });

    if (incoming.length === 0) {
      setBanner({
        type: 'error',
        text: 'Please upload a PNG, JPG, WEBP, or PDF file up to 10 MB.',
      });
      return;
    }

    const mapped = incoming.map((file) => ({
      file,
      name: file.name,
      sizeLabel: `${(file.size / (1024 * 1024)).toFixed(2)} MB`,
      previewUrl: file.type.startsWith('image/')
        ? URL.createObjectURL(file)
        : null,
    }));

    setPosterFiles((prev) => {
      prev.forEach((p) => p.previewUrl && URL.revokeObjectURL(p.previewUrl));
      return mapped.slice(0, 1);
    });
  };

  const handleCertificateFileSelect = (fileList) => {
    const file = fileList?.[0];
    if (!file) return;

    if (!/\.(png|jpe?g|webp)$/i.test(file.name)) {
      setBanner({
        type: 'error',
        text: 'Certificate template image must be a PNG, JPG, or WEBP file.',
      });
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setBanner({
        type: 'error',
        text: 'Certificate template image must be 10 MB or smaller.',
      });
      return;
    }

    setCertTemplateFile(file);
    const previewUrl = URL.createObjectURL(file);
    setCertPreviewBlobUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return previewUrl;
    });
    setTemplatePath(file.name);
  };

  const uploadFileViaProxy = async (fileObj, folderPrefix, eventId) => {
    const base64Data = await fileToBase64(fileObj);
    const uploaded = await callProxy('uploadEventAsset', {
      folderPrefix,
      departmentId: profile.department_id,
      eventId,
      fileName: fileObj.name,
      contentType: fileObj.type || 'application/octet-stream',
      base64Data,
    });

    if (!uploaded?.publicUrl) {
      throw new Error('Storage upload did not return a public URL.');
    }

    return uploaded.publicUrl;
  };

  const handleAddQuestion = () => {
    setEvalTab('questions');
    setQuestions((prev) => [
      ...prev,
      {
        localId: `q-${Date.now()}`,
        text: '',
        type: 'Multiple choice',
        choiceMode: 'checkbox',
        required: true,
        options: ['Option 1', 'Option 2'],
      },
    ]);

    requestAnimationFrame(() => {
      const container = evalScrollContainerRef.current;
      if (container) {
        container.scrollTo({
          top: container.scrollHeight,
          behavior: 'smooth',
        });
      }
    });
  };

  const handleUpdateQuestion = (index, patch) => {
    setQuestions((prev) =>
      prev.map((q, idx) => {
        if (idx !== index) return q;
        const next = { ...q, ...patch };
        if (
          patch.type === 'Multiple choice' &&
          (!Array.isArray(next.options) || next.options.length === 0)
        ) {
          next.options = ['Option 1', 'Option 2'];
        }
        return next;
      })
    );
  };

  const handleUpdateQuestionOption = (qIndex, optIndex, value) => {
    setQuestions((prev) =>
      prev.map((q, idx) => {
        if (idx !== qIndex) return q;
        const nextOpts = normalizeQuestionOptions(q.options).map((opt, oIdx) =>
          oIdx === optIndex ? value : opt
        );
        return { ...q, options: nextOpts };
      })
    );
  };

  const handleAddQuestionOption = (qIndex) => {
    setQuestions((prev) =>
      prev.map((q, idx) => {
        if (idx !== qIndex) return q;
        const currentOpts = normalizeQuestionOptions(q.options);
        return {
          ...q,
          options: [...currentOpts, `Option ${currentOpts.length + 1}`],
        };
      })
    );
  };

  const handleRemoveQuestionOption = (qIndex, optIndex) => {
    setQuestions((prev) =>
      prev.map((q, idx) => {
        if (idx !== qIndex) return q;
        const currentOpts = normalizeQuestionOptions(q.options);
        if (currentOpts.length <= 2) return q;
        return {
          ...q,
          options: currentOpts.filter((_, oIdx) => oIdx !== optIndex),
        };
      })
    );
  };

  const handleToggleQuestionRequired = (index) => {
    setQuestions((prev) =>
      prev.map((q, idx) =>
        idx === index ? { ...q, required: !Boolean(q.required) } : q
      )
    );
  };

  const handleMoveQuestion = (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= questions.length) return;
    setQuestions((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const handleRemoveQuestion = (index) => {
    setQuestions((prev) => prev.filter((_, idx) => idx !== index));
  };

  const activeDynamicField = dynamicFields[activeFieldIdx] || dynamicFields[0];

  const updateActiveDynamicField = (patch) => {
    setDynamicFields((prev) =>
      prev.map((f, idx) => (idx === activeFieldIdx ? { ...f, ...patch } : f))
    );
  };

  const handleAddDynamicText = () => {
    const options = [
      { fieldKey: 'Event title', tag: '{{event_title}}', y: 66 },
      { fieldKey: 'Event date', tag: '{{event_date}}', y: 74 },
      { fieldKey: 'Certificate code', tag: '{{certificate_code}}', y: 84 },
    ];
    const nextOpt = options[dynamicFields.length % options.length];

    const newField = {
      id: `df-${Date.now()}`,
      fieldKey: nextOpt.fieldKey,
      tag: nextOpt.tag,
      xPercent: 50,
      yPercent: nextOpt.y,
      fontSize: 16,
      alignment: 'Center',
    };

    setDynamicFields((prev) => {
      const updated = [...prev, newField];
      setActiveFieldIdx(updated.length - 1);
      return updated;
    });
  };

  const handleRemoveDynamicText = (idxToRemove) => {
    if (dynamicFields.length <= 1) return;
    setDynamicFields((prev) => {
      const filtered = prev.filter((_, idx) => idx !== idxToRemove);
      setActiveFieldIdx(
        Math.max(0, Math.min(activeFieldIdx, filtered.length - 1))
      );
      return filtered;
    });
  };

  const handlePublishEvent = async () => {
    if (!activeEvent || !profile?.user_id) return;

    setPublishingEvent(true);
    setBanner(null);

    try {
      let finalBannerUrl = existingBannerUrl || null;
      if (posterFiles.length > 0 && posterFiles[0]?.file) {
        finalBannerUrl = await uploadFileViaProxy(
          posterFiles[0].file,
          'banners',
          activeEvent.event_id
        );
      }

      let finalCertTemplatePath =
        loadedTemplateUrl.trim() ||
        templatePath.trim() ||
        'templates/dwcc_default_certificate.png';

      if (certTemplateFile) {
        finalCertTemplatePath = await uploadFileViaProxy(
          certTemplateFile,
          'certificates',
          activeEvent.event_id
        );
      }

      const validQuestions = questions
        .filter((q) => q.text.trim().length > 0)
        .map((q) => {
          const cleanedOptions =
            q.type === 'Multiple choice'
              ? normalizeQuestionOptions(q.options)
                  .map((opt) => opt.trim())
                  .filter(Boolean)
              : [];

          return {
            questionText: q.text.trim(),
            questionType: uiTypeToDb(q.type),
            choiceMode: q.choiceMode === 'checkbox' ? 'checkbox' : 'radio',
            isRequired: Boolean(q.required),
            ...(q.type === 'Multiple choice'
              ? {
                  options:
                    cleanedOptions.length > 0
                      ? cleanedOptions
                      : ['Option 1', 'Option 2'],
                }
              : {}),
          };
        });

      const resolvedTemplateId =
        evalMode === 'existing' && selectedTemplateId
          ? Number(selectedTemplateId) || selectedTemplateId
          : null;

      const capNum = parseInt(participantCap, 10);
      const parsedVenueId = selectedVenueId ? Number(selectedVenueId) : null;
      const chosenVenueObj = venues.find(
        (v) => Number(v.venue_id) === Number(parsedVenueId)
      );
      const cleanCertificateMessage =
        certificateMessage.trim() || DEFAULT_CERTIFICATE_MESSAGE;

      const cleanReqType = String(requirementType || '').trim() || 'Optional';
      const parsedReqYear = Number(requiredYearLevel);
      const cleanReqYear =
        cleanReqType === 'Year Level Required' &&
        Number.isInteger(parsedReqYear) &&
        parsedReqYear >= 1
          ? parsedReqYear
          : null;

      const combinedCutoffLocal =
        cutoffDate && cutoffTime
          ? `${cutoffDate}T${cutoffTime}`
          : cutoffDate
          ? `${cutoffDate}T23:59`
          : '';

      const resolvedPublishSY = normalizeSchoolYear(
        schoolYear || officerAssignedSY
      );

      await callProxy('saveEventPublishSetup', {
        eventId: activeEvent.event_id,
        eventTitle: activeEvent.title,
        modality: activeEvent.modality || null,
        evaluationMode: evalMode,
        templateId: resolvedTemplateId,
        template_id: resolvedTemplateId,
        existingTemplateId: resolvedTemplateId,
        createNewTemplate: evalMode === 'new',
        newTemplateName:
          evalMode === 'new'
            ? newTemplateName.trim() || `${activeEvent.title} Evaluation`
            : null,
        publishNow: true,
        eventStatus: 'Published',
        event_status: 'Published',
        approvalStatus: activeEvent.approval_status || 'Approved',
        schoolYear: resolvedPublishSY,
        semester: normalizeSemester(semester),
        description: finalDescription.trim(),
        bannerUrl: finalBannerUrl,
        venueId: parsedVenueId,
        venue_id: parsedVenueId,
        venueName: chosenVenueObj?.venue_name || null,
        eventDate: venueEventDate || null,
        event_date: venueEventDate || null,
        startTime: venueStartTime || null,
        start_time: venueStartTime || null,
        endTime: venueEndTime || null,
        end_time: venueEndTime || null,
        audienceScope,
        requirementType: cleanReqType,
        requirement_type: cleanReqType,
        requiredYearLevel: cleanReqYear,
        required_year_level: cleanReqYear,
        maxRegistrationLimit: Number.isNaN(capNum) ? null : capNum,
        registrationDeadline: combinedCutoffLocal
          ? new Date(combinedCutoffLocal).toISOString()
          : null,
        questions: validQuestions,
        certificateMessage: cleanCertificateMessage,
        certificate_message: cleanCertificateMessage,
        certificateTemplate: {
          templateFilePath: finalCertTemplatePath,
          placeholderPositionsJson: JSON.stringify(dynamicFields),
          certificateMessage: cleanCertificateMessage,
          deliveryMessage: cleanCertificateMessage,
        },
      });

      setExistingBannerUrl(finalBannerUrl || '');
      setPosterFiles((prev) => {
        prev.forEach((p) => p.previewUrl && URL.revokeObjectURL(p.previewUrl));
        return [];
      });
      setCertTemplateFile(null);
      setCertPreviewBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return '';
      });
      setTemplatePath(finalCertTemplatePath);
      setLoadedTemplateUrl(finalCertTemplatePath);
      setCertificateMessage(cleanCertificateMessage);
      setIsPublishedLive(true);

      setBanner({
        type: 'success',
        text: `${activeEvent.title} (${activeEvent.event_id}) is now live on the student portal!`,
      });

      await fetchDepartmentEvents();
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Failed to publish event: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setPublishingEvent(false);
    }
  };

  const handleUnpublishEvent = async () => {
    if (!activeEvent || !profile?.user_id || !isPublishedLive) return;

    setUnpublishingEvent(true);
    setBanner(null);

    try {
      const resolvedPublishSY = normalizeSchoolYear(
        schoolYear || officerAssignedSY
      );

      await callProxy('saveEventPublishSetup', {
        eventId: activeEvent.event_id,
        eventTitle: activeEvent.title,
        publishNow: false,
        eventStatus: 'Unpublished',
        event_status: 'Unpublished',
        approvalStatus: activeEvent.approval_status || 'Approved',
        schoolYear: resolvedPublishSY,
        semester: normalizeSemester(semester),
      });

      setIsPublishedLive(false);
      setShowUnpublishModal(false);
      setBanner({
        type: 'success',
        text: `${activeEvent.title} (${activeEvent.event_id}) has been unpublished and removed from the student portal.`,
      });

      await fetchDepartmentEvents();
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Failed to unpublish event: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setUnpublishingEvent(false);
    }
  };

  const resolvedEventDate = useMemo(() => {
    if (venueEventDate) return formatDateDisplay(venueEventDate);
    if (!activeEvent) return 'TBD';
    const clearance = pickActiveClearance(activeEvent);
    if (clearance?.event_date) return formatDateDisplay(clearance.event_date);
    if (activeEvent.proposed_event_date) {
      return formatDateDisplay(activeEvent.proposed_event_date);
    }
    if (activeEvent.registration_deadline) {
      return formatDateDisplay(activeEvent.registration_deadline);
    }
    return 'TBD';
  }, [activeEvent, venueEventDate]);

  const resolvedVenueLabel = useMemo(() => {
    if (isOnlineEvent && !selectedVenueId) {
      return 'Online / No Facility Required';
    }
    const matched = venues.find(
      (v) => Number(v.venue_id) === Number(selectedVenueId)
    );
    if (matched?.venue_name) return matched.venue_name;
    const clearance = pickActiveClearance(activeEvent);
    return (
      clearance?.venues?.venue_name ||
      (isOnlineEvent ? 'Online / No Facility Required' : 'No venue assigned')
    );
  }, [venues, selectedVenueId, activeEvent, isOnlineEvent]);

  const headerSelectors = (
    <div className="flex items-center gap-5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-3.5 py-1.5">
      <div>
        <label
          htmlFor="publish-sy-select"
          className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
        >
          Academic Year
        </label>
        <select
          id="publish-sy-select"
          value={normalizeSchoolYear(schoolYear)}
          onChange={(e) => handleSchoolYearChange(e.target.value)}
          disabled={Boolean(officerAssignedSY)}
          className={`text-xs font-bold text-gray-900 bg-transparent focus:outline-none mt-1 pr-2 ${
            officerAssignedSY
              ? 'cursor-not-allowed opacity-90'
              : 'cursor-pointer'
          }`}
        >
          {!officerAssignedSY && <option value="">All Academic Years</option>}
          {combinedSchoolYearOptions.map((sy) => (
            <option key={sy} value={sy}>
              {formatDisplaySY(sy)}
            </option>
          ))}
        </select>
      </div>

      <div className="h-6 w-px bg-[#C6DFCF]" />

      <div>
        <label
          htmlFor="publish-sem-select"
          className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
        >
          Semester
        </label>
        <select
          id="publish-sem-select"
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
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 rounded-2xl border border-[#DCE8E0] bg-gradient-to-r from-[#F7FAF8] via-white to-white p-5 sm:p-6 shadow-2xs">
          <div className="space-y-1.5">
            <div className="flex items-center gap-3 flex-wrap">
              <button
                type="button"
                onClick={handleBackToEvents}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#DCE8E0] bg-white hover:bg-[#F2F7F4] text-xs font-semibold text-[#1D4B2C] transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Events</span>
              </button>

              <div className="inline-flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-[#1D4B2C]" />
                <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                  {departmentName}
                </p>
              </div>
            </div>

            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
              Publish &amp; Event Setup
            </h1>
            <p className="text-xs text-gray-500">
              Showing only the specific event selected from the events table for publishing and setup.
            </p>

            {activeEvent && (
              <div className="pt-1.5">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F2F7F4] border border-[#DCE8E0] text-[#1D4B2C] text-[11px] font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    {isPublishedLive
                      ? 'Ongoing Event — Live on Student Portal'
                      : isOnlineEvent
                      ? 'Ready to Publish — Online Event'
                      : 'Ready to Publish'}
                  </span>
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-col items-start lg:items-end gap-1.5 shrink-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              {isPublishedLive && (
                <button
                  type="button"
                  disabled={!activeEvent || publishingEvent || unpublishingEvent}
                  onClick={() => setShowUnpublishModal(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>Unpublish Event</span>
                </button>
              )}

              <button
                type="button"
                disabled={!activeEvent || publishingEvent || unpublishingEvent}
                onClick={handlePublishEvent}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer"
              >
                <span>
                  {publishingEvent
                    ? 'Publishing...'
                    : isPublishedLive
                    ? 'Update Published Event'
                    : 'Publish Event'}
                </span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <span className="text-[11px] text-gray-400">
              {isPublishedLive
                ? 'Ongoing / live on the student portal'
                : 'Not yet live on the student portal'}
            </span>
          </div>
        </div>

        {banner && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-medium flex items-center gap-2.5 ${
              banner.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-[#F2F7F4] border-[#C6DFCF] text-[#1D4B2C]'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{banner.text}</span>
          </div>
        )}

        {/* SELECTED EVENT SUMMARY BAR */}
        <div className="rounded-2xl border border-gray-200/90 bg-white px-5 py-4 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            {loadingEvents && !activeEvent ? (
              <p className="text-xs text-gray-400">
                Loading selected event details...
              </p>
            ) : !activeEvent ? (
              <div className="flex items-center gap-2.5 text-xs text-amber-800">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-700" />
                <span>
                  No specific event was passed. Click <strong>Publish</strong> on a row in the events table to load that event here.
                </span>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="text-sm font-bold text-gray-900">
                    {activeEvent.title}
                  </h2>

                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#F2F7F4] border border-[#DCE8E0] text-[#1D4B2C] text-[10px] font-bold">
                    {activeRequirementSummary}
                  </span>
                </div>

                <p className="text-[11px] text-gray-400">
                  {activeEvent.event_id} · {activeRequirementSummary} · Status:{' '}
                  {isPublishedLive
                    ? 'Ongoing (Published)'
                    : 'To Be Published (Unpublished)'}{' '}
                  · {resolvedVenueLabel} · {departmentName}
                </p>
              </div>
            )}
          </div>

          {activeEvent && (
            <div className="flex items-center gap-6 shrink-0">
              <div className="sm:border-l sm:border-gray-100 sm:pl-6">
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  EVENT DATE
                </p>
                <p className="text-xs font-bold text-gray-900 mt-0.5 tabular-nums">
                  {resolvedEventDate}
                </p>
              </div>

              {isPublishedLive ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F2F7F4] border border-[#DCE8E0] text-[#1D4B2C] text-[11px] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#1D4B2C]" />
                  <span>Ongoing</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                  <span>To Be Published</span>
                </span>
              )}
            </div>
          )}
        </div>

        {/* 2x2 SETUP CARDS GRID */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
          {/* CARD 01: EVENT DETAILS, VENUE & MATERIALS */}
          <section className="h-full flex flex-col rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-4">
            <div className="flex items-start gap-3 pb-3.5 border-b border-gray-100">
              <span className="px-2 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-bold shrink-0">
                01
              </span>
              <div>
                <h3 className="text-base font-bold text-gray-900 leading-tight">
                  Event Details &amp; Materials
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Review the approved venue and schedule, and customize the description and banner students will see.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-800">
                  <MapPin className="w-3.5 h-3.5 text-[#1D4B2C]" />
                  <span>Event Venue</span>
                </label>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-400">
                  <Lock className="w-3 h-3" />
                  <span>Locked</span>
                </span>
              </div>

              <select
                value={selectedVenueId}
                disabled
                aria-readonly="true"
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 bg-gray-100/80 cursor-not-allowed"
              >
                <option value="">No campus venue / Online</option>
                {venues.map((v) => (
                  <option key={v.venue_id} value={v.venue_id}>
                    {v.venue_name}
                    {v.max_capacity ? ` (${v.max_capacity} seats)` : ''}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                    Venue Date
                  </label>
                  <input
                    type="date"
                    value={venueEventDate}
                    disabled
                    readOnly
                    className="w-full px-2.5 py-1.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-700 bg-gray-100/80 cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                    Start Time
                  </label>
                  <input
                    type="time"
                    value={venueStartTime}
                    disabled
                    readOnly
                    className="w-full px-2.5 py-1.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-700 bg-gray-100/80 cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                    End Time
                  </label>
                  <input
                    type="time"
                    value={venueEndTime}
                    disabled
                    readOnly
                    className="w-full px-2.5 py-1.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-700 bg-gray-100/80 cursor-not-allowed"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                Final event description
              </label>
              <div className="rounded-xl border border-gray-200 overflow-hidden focus-within:border-[#1D4B2C] focus-within:ring-2 focus-within:ring-[#1D4B2C]/15">
                <div className="flex items-center gap-1 px-3 py-1.5 bg-[#FAFDFB] border-b border-gray-100 text-gray-600">
                  <button
                    type="button"
                    onClick={() => applyTextFormat('bold')}
                    className="p-1.5 rounded hover:bg-gray-200/60 cursor-pointer"
                    title="Bold"
                  >
                    <Bold className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => applyTextFormat('italic')}
                    className="p-1.5 rounded hover:bg-gray-200/60 cursor-pointer"
                    title="Italic"
                  >
                    <Italic className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => applyTextFormat('underline')}
                    className="p-1.5 rounded hover:bg-gray-200/60 cursor-pointer"
                    title="Underline"
                  >
                    <Underline className="w-3.5 h-3.5" />
                  </button>
                  <div className="h-4 w-px bg-gray-200 mx-1" />
                  <button
                    type="button"
                    onClick={() => applyTextFormat('list')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-gray-200/60 text-[11px] font-medium cursor-pointer"
                  >
                    <List className="w-3 h-3" />
                    <span>List</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => applyTextFormat('link')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-gray-200/60 text-[11px] font-medium cursor-pointer"
                  >
                    <Link2 className="w-3 h-3" />
                    <span>Link</span>
                  </button>
                </div>

                <textarea
                  ref={descTextareaRef}
                  rows={3}
                  value={finalDescription}
                  onChange={(e) => setFinalDescription(e.target.value)}
                  placeholder="Write the final student-facing description for your event..."
                  className="w-full p-3 bg-[#FAFDFB] focus:bg-white text-xs text-gray-800 leading-relaxed focus:outline-none resize-y min-h-[76px]"
                />
              </div>
            </div>

            <div className="space-y-2 mt-auto">
              <label className="block text-xs font-semibold text-gray-800">
                Promotional graphics / event banner
              </label>

              {existingBannerUrl && posterFiles.length === 0 && (
                <div className="rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] p-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {/\.(png|jpe?g|webp)$/i.test(existingBannerUrl) ? (
                      <img
                        src={existingBannerUrl}
                        alt="Current event banner"
                        className="w-14 h-10 rounded-lg object-cover border border-gray-200 shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-10 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
                        <ImageIcon className="w-4 h-4" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#1D4B2C] truncate">
                        Saved event banner
                      </p>
                      <a
                        href={existingBannerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-gray-500 hover:underline truncate block"
                      >
                        View uploaded banner
                      </a>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExistingBannerUrl('')}
                    className="text-gray-400 hover:text-red-600 p-1 shrink-0 cursor-pointer"
                    title="Remove saved banner"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingPoster(true);
                }}
                onDragLeave={() => setIsDraggingPoster(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingPoster(false);
                  handlePosterFiles(e.dataTransfer.files);
                }}
                onClick={() => posterInputRef.current?.click()}
                className={`rounded-xl border-2 border-dashed px-4 py-4 flex items-center justify-center gap-3.5 cursor-pointer transition-colors ${
                  isDraggingPoster
                    ? 'border-[#1D4B2C] bg-[#E1EFE6]/50'
                    : 'border-[#C6DFCF] bg-[#F7FAF8] hover:border-[#1D4B2C]'
                }`}
              >
                <input
                  ref={posterInputRef}
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp,.pdf"
                  onChange={(e) => {
                    handlePosterFiles(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
                  <Upload className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs font-bold text-gray-900">
                    Click to upload or drag and drop
                  </p>
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    PNG, JPG, WEBP or PDF · Up to 10 MB
                  </p>
                </div>
              </div>

              {posterFiles.length > 0 && (
                <div className="space-y-1.5">
                  {posterFiles.map((file, idx) => (
                    <div
                      key={`${file.name}-${idx}`}
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#FAFDFB] border border-gray-200/80 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {file.previewUrl && (
                          <img
                            src={file.previewUrl}
                            alt={file.name}
                            className="w-10 h-8 rounded object-cover border border-gray-200 shrink-0"
                          />
                        )}
                        <span className="font-medium text-gray-800 truncate">
                          {file.name} ({file.sizeLabel})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setPosterFiles((prev) => {
                            const removed = prev[idx];
                            if (removed?.previewUrl) {
                              URL.revokeObjectURL(removed.previewUrl);
                            }
                            return prev.filter((_, i) => i !== idx);
                          })
                        }
                        className="text-gray-400 hover:text-red-600 p-1 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* CARD 02: REGISTRATION SETUP */}
          <section className="h-full flex flex-col rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
            <div className="flex items-start gap-3 pb-3.5 border-b border-gray-100">
              <span className="px-2 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-bold shrink-0">
                02
              </span>
              <div>
                <h3 className="text-base font-bold text-gray-900 leading-tight">
                  Registration Setup
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Confirm participant capacity, registration cutoff time, and audience visibility.
                </p>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                  Participant Cap
                </label>
                <div className="flex items-center gap-3">
                  <input
                    type="number"
                    min="1"
                    value={participantCap}
                    onChange={(e) => setParticipantCap(e.target.value)}
                    placeholder="100"
                    className="w-32 px-3.5 py-2.5 rounded-xl border border-gray-200 bg-[#FAFDFB] focus:bg-white text-xs font-semibold text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                  />
                  <span className="text-[11px] text-gray-400">
                    Maximum number of registrants.
                  </span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-semibold text-gray-800">
                    Registration Cutoff Time
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="date"
                    value={cutoffDate}
                    disabled
                    readOnly
                    aria-readonly="true"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-100/80 text-xs font-medium text-gray-600 cursor-not-allowed"
                  />
                  <input
                    type="time"
                    value={cutoffTime}
                    onChange={(e) => setCutoffTime(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-[#FAFDFB] focus:bg-white text-xs font-semibold text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-semibold text-gray-800">
                    Audience Visibility
                  </label>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-400">
                    <Lock className="w-3 h-3" />
                    <span>Locked</span>
                  </span>
                </div>
                <select
                  value={audienceScope}
                  disabled
                  aria-readonly="true"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-100/80 text-xs font-medium text-gray-700 cursor-not-allowed"
                >
                  <option value="Department Exclusive">
                    Department-only · {departmentCode} students
                  </option>
                  <option value="Department Only">
                    Department-only · {departmentCode} students
                  </option>
                  <option value="Open to All DWCC">
                    Campus-wide · Open to all DWCC students
                  </option>
                </select>
                <p className="text-[11px] text-gray-400 mt-1.5">
                  {audienceScope === 'Department Exclusive' ||
                  audienceScope === 'Department Only'
                    ? 'Only students in your department can view and register.'
                    : 'All enrolled DWCC students across departments can view and register.'}
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-semibold text-gray-800">
                    Attendance Requirement
                  </label>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-400">
                    <Lock className="w-3 h-3" />
                    <span>Locked</span>
                  </span>
                </div>
                <div className="px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-100/80 text-xs font-semibold text-gray-700">
                  {activeRequirementSummary}
                </div>
                <p className="text-[11px] text-gray-400 mt-1.5">
                  {requirementType === 'Optional' &&
                    'Optional attendance for eligible students.'}
                  {requirementType === 'Department Required' &&
                    `Mandatory for students under ${departmentName}.`}
                  {requirementType === 'Year Level Required' &&
                    `Mandatory for ${
                      requiredYearLevel || '—'
                    } Year students under ${departmentName}.`}
                </p>
              </div>
            </div>

            <div className="mt-auto rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] p-3.5 space-y-1">
              <p className="text-[11px] font-bold text-gray-800">
                Registration &amp; Eligibility Summary
              </p>
              <p className="text-[11px] text-gray-500 leading-relaxed">
                Students are verified against the active department semester masterlist ({activeRequirementSummary}) upon registration and RFID check-in.
              </p>
            </div>
          </section>

          {/* CARD 03: SCROLLABLE EVALUATION BUILDER */}
          <section className="h-full flex flex-col rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-3.5 min-w-0">
            <div className="flex items-start gap-3 pb-3.5 border-b border-gray-100">
              <span className="px-2 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-bold shrink-0">
                03
              </span>
              <div>
                <h3 className="text-base font-bold text-gray-900 leading-tight">
                  Evaluation Builder
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Pick an existing evaluation template or create a new one for participants after the event.
                </p>
              </div>
            </div>

            {/* Choice: Pick an Existing Template or Create a New One */}
            <div className="rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] p-3 space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleSwitchEvalMode('existing')}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                    evalMode === 'existing'
                      ? 'bg-[#1D4B2C] text-white border-[#1D4B2C]'
                      : 'bg-white text-gray-700 border-gray-200 hover:border-[#1D4B2C]'
                  }`}
                >
                  <LayoutTemplate className="w-3.5 h-3.5" />
                  <span>Use Existing Template</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSwitchEvalMode('new')}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                    evalMode === 'new'
                      ? 'bg-[#1D4B2C] text-white border-[#1D4B2C]'
                      : 'bg-white text-gray-700 border-gray-200 hover:border-[#1D4B2C]'
                  }`}
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  <span>Create New Template</span>
                </button>
              </div>

              {evalMode === 'existing' ? (
                <div>
                  <label
                    htmlFor="existing-eval-template-select"
                    className="block text-[11px] font-semibold text-gray-700 mb-1"
                  >
                    Select saved evaluation template
                  </label>
                  <select
                    id="existing-eval-template-select"
                    value={selectedTemplateId}
                    onChange={(e) => handleSelectExistingTemplate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-900 focus:outline-none focus:border-[#1D4B2C] cursor-pointer"
                  >
                    <option value="">
                      {evaluationTemplates.length > 0
                        ? 'Choose a template...'
                        : 'No saved templates found — switch to Create New Template'}
                    </option>
                    {evaluationTemplates.map((tpl) => {
                      const idVal = String(tpl.template_id ?? tpl.id);
                      const label =
                        tpl.template_name ||
                        tpl.title ||
                        tpl.name ||
                        `Template #${idVal}`;
                      const qCount = Array.isArray(
                        tpl.questions ?? tpl.evaluation_questions
                      )
                        ? (tpl.questions ?? tpl.evaluation_questions).length
                        : null;
                      return (
                        <option key={idVal} value={idVal}>
                          {label}
                          {qCount != null ? ` (${qCount} questions)` : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="new-eval-template-name"
                    className="block text-[11px] font-semibold text-gray-700 mb-1"
                  >
                    New evaluation template name (optional)
                  </label>
                  <input
                    id="new-eval-template-name"
                    type="text"
                    value={newTemplateName}
                    onChange={(e) => setNewTemplateName(e.target.value)}
                    placeholder={
                      activeEvent?.title
                        ? `${activeEvent.title} Evaluation`
                        : 'e.g., Seminar Post-Event Evaluation'
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center border-b border-gray-100">
              <button
                type="button"
                onClick={() => setEvalTab('questions')}
                className={`flex-1 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
                  evalTab === 'questions'
                    ? 'border-[#1D4B2C] text-[#1D4B2C]'
                    : 'border-transparent text-gray-400 hover:text-gray-700'
                }`}
              >
                Questions · {questions.length}
              </button>
              <button
                type="button"
                onClick={() => setEvalTab('preview')}
                className={`flex-1 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
                  evalTab === 'preview'
                    ? 'border-[#1D4B2C] text-[#1D4B2C]'
                    : 'border-transparent text-gray-400 hover:text-gray-700'
                }`}
              >
                Preview form
              </button>
            </div>

            {evalTab === 'questions' ? (
              <div className="flex-1 flex flex-col min-h-0 space-y-2.5">
                <div
                  ref={evalScrollContainerRef}
                  className="max-h-[430px] overflow-y-auto pr-1.5 space-y-3 scrollbar-thin"
                >
                  {questions.map((q, idx) => {
                    const isRequired = Boolean(q.required);
                    const choiceOptions = normalizeQuestionOptions(q.options);

                    return (
                      <div
                        key={q.localId}
                        className={`rounded-xl border p-3.5 space-y-2.5 ${
                          idx === 0
                            ? 'border-[#DCE8E0] bg-[#F7FAF8]'
                            : 'border-gray-200/90 bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-gray-700">
                            <GripVertical className="w-3.5 h-3.5 text-gray-300" />
                            <span>Question {idx + 1}</span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <select
                              value={
                                q.type === 'Open ended'
                                  ? 'open'
                                  : q.choiceMode === 'checkbox'
                                  ? 'checkbox'
                                  : 'radio'
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === 'open') {
                                  handleUpdateQuestion(idx, {
                                    type: 'Open ended',
                                    choiceMode: 'radio',
                                  });
                                } else if (val === 'checkbox') {
                                  handleUpdateQuestion(idx, {
                                    type: 'Multiple choice',
                                    choiceMode: 'checkbox',
                                  });
                                } else {
                                  handleUpdateQuestion(idx, {
                                    type: 'Multiple choice',
                                    choiceMode: 'radio',
                                  });
                                }
                              }}
                              className="px-2.5 py-1 rounded-lg border border-gray-200 bg-white text-[11px] font-semibold text-gray-700 focus:outline-none focus:border-[#1D4B2C] cursor-pointer"
                            >
                              <option value="radio">Multiple choice (Radio Button)</option>
                              <option value="checkbox">
                                Multiple choice (Checkboxes)
                              </option>
                              <option value="open">Open ended</option>
                            </select>

                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveQuestion(idx, -1)}
                              className="p-1 rounded-lg border border-gray-200 bg-white text-gray-500 hover:bg-[#F7FAF8] disabled:opacity-30 cursor-pointer"
                              title="Move up"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === questions.length - 1}
                              onClick={() => handleMoveQuestion(idx, 1)}
                              className="p-1 rounded-lg border border-gray-200 bg-white text-gray-500 hover:bg-[#F7FAF8] disabled:opacity-30 cursor-pointer"
                              title="Move down"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            {questions.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveQuestion(idx)}
                                className="p-1 rounded-lg border border-gray-200 bg-white text-gray-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                                title="Delete question"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        <input
                          type="text"
                          value={q.text}
                          onChange={(e) =>
                            handleUpdateQuestion(idx, { text: e.target.value })
                          }
                          placeholder="Enter your evaluation question..."
                          className="w-full px-3.5 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                        />

                        {q.type === 'Multiple choice' && (
                          <div className="space-y-2">
                            <div className="space-y-1.5">
                              {choiceOptions.map((opt, optIdx) => (
                                <div
                                  key={`${q.localId}-opt-${optIdx}`}
                                  className="flex items-center gap-2"
                                >
                                  <span
                                    className={`w-3.5 h-3.5 border border-gray-300 bg-white shrink-0 ${
                                      q.choiceMode === 'checkbox'
                                        ? 'rounded-xs'
                                        : 'rounded-full'
                                    }`}
                                  />
                                  <input
                                    type="text"
                                    value={opt}
                                    onChange={(e) =>
                                      handleUpdateQuestionOption(
                                        idx,
                                        optIdx,
                                        e.target.value
                                      )
                                    }
                                    placeholder={`Choice ${optIdx + 1}`}
                                    className="flex-1 px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-xs text-gray-800 focus:outline-none focus:border-[#1D4B2C]"
                                  />
                                  {choiceOptions.length > 2 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleRemoveQuestionOption(idx, optIdx)
                                      }
                                      className="p-1 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                                      title="Remove choice"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>

                            <div className="flex items-center justify-between gap-2 text-[11px] text-gray-400">
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => handleAddQuestionOption(idx)}
                                  className="inline-flex items-center gap-1 font-semibold text-[#1D4B2C] hover:underline cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>Add choice</span>
                                </button>

                                <select
                                  value={q.choiceMode || 'radio'}
                                  onChange={(e) =>
                                    handleUpdateQuestion(idx, {
                                      choiceMode: e.target.value,
                                    })
                                  }
                                  className="px-2 py-0.5 rounded-md border border-gray-200 bg-white text-[10px] font-semibold text-gray-600 focus:outline-none focus:border-[#1D4B2C] cursor-pointer"
                                >
                                  <option value="radio">Single select</option>
                                  <option value="checkbox">Multi select</option>
                                </select>
                              </div>

                              <button
                                type="button"
                                aria-pressed={isRequired}
                                onClick={() => handleToggleQuestionRequired(idx)}
                                title={
                                  isRequired
                                    ? 'Click to make Optional'
                                    : 'Click to make Required'
                                }
                                className={`px-2.5 py-0.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer ${
                                  isRequired
                                    ? 'bg-[#E1EFE6] text-[#1D4B2C] border-[#C6DFCF] hover:bg-[#d2e7d9]'
                                    : 'bg-gray-100 text-gray-600 border-gray-200 hover:bg-gray-200/70'
                                }`}
                              >
                                {isRequired ? 'Required' : 'Optional'}
                              </button>
                            </div>
                          </div>
                        )}

                        {q.type === 'Open ended' && (
                          <div className="flex items-center justify-between gap-2 text-[11px] text-gray-400">
                            <span>Long-answer response</span>
                            <button
                              type="button"
                              aria-pressed={isRequired}
                              onClick={() => handleToggleQuestionRequired(idx)}
                              title={
                                isRequired
                                  ? 'Click to make Optional'
                                  : 'Click to make Required'
                              }
                              className={`px-2.5 py-0.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer ${
                                isRequired
                                  ? 'bg-[#E1EFE6] text-[#1D4B2C] border-[#C6DFCF] hover:bg-[#d2e7d9]'
                                  : 'bg-gray-100 text-gray-600 border-gray-200 hover:bg-gray-200/70'
                              }`}
                            >
                              {isRequired ? 'Required' : 'Optional'}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between pt-2 mt-auto border-t border-gray-100">
                  <button
                    type="button"
                    onClick={handleAddQuestion}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#1D4B2C] text-xs font-semibold text-gray-700 hover:text-[#1D4B2C] transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add question</span>
                  </button>

                  <span className="text-[11px] text-gray-400">
                    Scroll list · Use ↑ ↓ to reorder
                  </span>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] space-y-4 max-h-[470px] overflow-y-auto pr-2">
                {questions.map((q, idx) => (
                  <div key={q.localId} className="space-y-1.5">
                    <p className="text-xs font-bold text-gray-800">
                      {idx + 1}. {q.text || 'Untitled question'}{' '}
                      {q.required && <span className="text-red-500">*</span>}
                    </p>
                    {q.type === 'Multiple choice' ? (
                      <div className="space-y-1.5">
                        {normalizeQuestionOptions(q.options).map(
                          (opt, oIdx) => (
                            <div
                              key={`${q.localId}-prev-${oIdx}`}
                              className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-xs text-gray-700"
                            >
                              <span
                                className={`w-3.5 h-3.5 border border-gray-300 shrink-0 ${
                                  q.choiceMode === 'checkbox'
                                    ? 'rounded-xs'
                                    : 'rounded-full'
                                }`}
                              />
                              <span>{opt || `Choice ${oIdx + 1}`}</span>
                            </div>
                          )
                        )}
                      </div>
                    ) : (
                      <div className="px-3 py-2 rounded-xl border border-gray-200 bg-white text-[11px] text-gray-400">
                        Student response field...
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <p className="text-[11px] text-gray-400 pt-1">
              Evaluation becomes available after attendance is recorded.
            </p>
          </section>

          {/* CARD 04: CERTIFICATE TEMPLATE & CUSTOMIZABLE MESSAGE */}
          <section className="h-full flex flex-col rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-3.5">
            <div className="flex items-start gap-3 pb-3.5 border-b border-gray-100">
              <span className="px-2 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-bold shrink-0">
                04
              </span>
              <div>
                <h3 className="text-base font-bold text-gray-900 leading-tight">
                  Certificate Template
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Upload a certificate background (PNG/JPG) or paste an image URL, customize the recipient message, and position dynamic student details.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-gray-800">
                Certificate background image (URL or upload PNG/JPG)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={templatePath}
                  onChange={(e) => {
                    setTemplatePath(e.target.value);
                    setCertTemplateFile(null);
                    setCertPreviewBlobUrl((prev) => {
                      if (prev) URL.revokeObjectURL(prev);
                      return '';
                    });
                  }}
                  placeholder="Paste direct image URL or upload PNG/JPG"
                  className="flex-1 px-3.5 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] focus:bg-white text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                />
                <button
                  type="button"
                  onClick={() => setLoadedTemplateUrl(templatePath.trim())}
                  className="px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#1D4B2C] text-xs font-semibold text-gray-700 hover:text-[#1D4B2C] transition-colors shrink-0 cursor-pointer"
                >
                  Load
                </button>
                <input
                  ref={certFileInputRef}
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp"
                  onChange={(e) => {
                    handleCertificateFileSelect(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => certFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#E1EFE6] hover:bg-[#d2e7d9] text-[#1D4B2C] text-xs font-semibold shrink-0 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload</span>
                </button>
              </div>

              {certTemplateFile && (
                <p className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#1D4B2C]">
                  <FileCheck2 className="w-3.5 h-3.5" />
                  <span>Ready to upload: {certTemplateFile.name}</span>
                </p>
              )}
            </div>

            <div className="rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="certificate-delivery-message"
                  className="text-xs font-bold text-gray-800"
                >
                  Certificate delivery message (per event)
                </label>

                <div className="flex flex-wrap items-center gap-1">
                  {[
                    '{{student_name}}',
                    '{{event_title}}',
                    '{{event_date}}',
                    '{{certificate_code}}',
                  ].map((token) => (
                    <button
                      key={token}
                      type="button"
                      onClick={() => handleInsertCertificateToken(token)}
                      className="px-2 py-0.5 rounded-md bg-white border border-[#C6DFCF] text-[10px] font-mono font-semibold text-[#1D4B2C] hover:bg-[#E1EFE6] transition-colors cursor-pointer"
                      title={`Insert ${token}`}
                    >
                      {token}
                    </button>
                  ))}
                </div>
              </div>

              <textarea
                id="certificate-delivery-message"
                ref={certMessageRef}
                rows={2}
                value={certificateMessage}
                onChange={(e) => setCertificateMessage(e.target.value)}
                placeholder={DEFAULT_CERTIFICATE_MESSAGE}
                className="w-full p-2.5 rounded-xl border border-gray-200 bg-white text-xs text-gray-800 leading-relaxed focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 resize-y"
              />

              <div className="flex items-center justify-between gap-2 text-[11px] text-gray-500">
                <span className="truncate">
                  Sample:{' '}
                  <strong className="font-medium text-gray-700">
                    {renderCertificateMessagePreview(certificateMessage, {
                      eventTitle: activeEvent?.title,
                      eventDate: resolvedEventDate,
                    })}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setCertificateMessage(DEFAULT_CERTIFICATE_MESSAGE)
                  }
                  className="text-[11px] font-semibold text-[#1D4B2C] hover:underline shrink-0 cursor-pointer"
                >
                  Reset default
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-gray-600">Live Preview</span>
                <span className="text-gray-400">
                  {activeCertificateBgUrl
                    ? 'Custom background loaded'
                    : 'Sample template'}{' '}
                  · Click a tag to adjust X/Y
                </span>
              </div>

              <div className="rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] p-3">
                <div
                  style={
                    activeCertificateBgUrl
                      ? {
                          backgroundImage: `url("${activeCertificateBgUrl}")`,
                          backgroundSize: 'cover',
                          backgroundPosition: 'center',
                        }
                      : undefined
                  }
                  className="relative aspect-16/9 max-h-[210px] w-full rounded-xl bg-white border-4 border-[#DFD2B5] shadow-2xs overflow-hidden"
                >
                  {!activeCertificateBgUrl && (
                    <div className="absolute inset-0 flex flex-col items-center justify-between py-4 px-5 text-center pointer-events-none">
                      <div>
                        <p className="text-[9px] font-bold tracking-[0.2em] uppercase text-[#1D4B2C]">
                          DIVINE WORD COLLEGE OF CALAPAN
                        </p>
                        <h4 className="text-sm font-extrabold tracking-wide text-gray-900 mt-0.5">
                          CERTIFICATE OF PARTICIPATION
                        </h4>
                        <p className="text-[10px] text-gray-400 mt-0.5">
                          This certificate is proudly presented to
                        </p>
                      </div>

                      <div>
                        <p className="text-[10px] text-gray-500">
                          for participating in{' '}
                          <span className="font-semibold text-gray-700">
                            {activeEvent?.title || 'Department Event'}
                          </span>
                        </p>
                        <p className="text-[9px] text-gray-400 mt-0.5">
                          {resolvedEventDate}
                        </p>
                      </div>
                    </div>
                  )}

                  {dynamicFields.map((field, idx) => {
                    const translateX =
                      field.alignment === 'Left'
                        ? '0%'
                        : field.alignment === 'Right'
                        ? '-100%'
                        : '-50%';

                    return (
                      <button
                        key={field.id}
                        type="button"
                        onClick={() => setActiveFieldIdx(idx)}
                        style={{
                          left: `${field.xPercent}%`,
                          top: `${field.yPercent}%`,
                          transform: `translate(${translateX}, -50%)`,
                          fontSize: `${Math.min(
                            22,
                            Math.max(10, Math.round(field.fontSize * 0.55))
                          )}px`,
                          textAlign: field.alignment.toLowerCase(),
                        }}
                        className={`absolute px-2.5 py-1 rounded-lg border border-dashed font-mono font-bold whitespace-nowrap transition-colors cursor-pointer ${
                          idx === activeFieldIdx
                            ? 'border-[#1D4B2C] bg-[#E1EFE6]/90 text-[#1D4B2C] shadow-xs z-10'
                            : 'border-gray-400 bg-white/85 text-gray-800 hover:border-[#1D4B2C]'
                        }`}
                      >
                        {field.tag}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {activeDynamicField && (
              <div className="space-y-2.5 mt-auto pt-1">
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                      Dynamic field
                    </label>
                    <select
                      value={activeDynamicField.fieldKey}
                      onChange={(e) => {
                        const map = {
                          'Student name': '{{student_name}}',
                          'Event title': '{{event_title}}',
                          'Event date': '{{event_date}}',
                          'Certificate code': '{{certificate_code}}',
                        };
                        updateActiveDynamicField({
                          fieldKey: e.target.value,
                          tag: map[e.target.value] || '{{student_name}}',
                        });
                      }}
                      className="w-full px-2.5 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] focus:bg-white text-xs font-medium text-gray-800 focus:outline-none focus:border-[#1D4B2C] cursor-pointer"
                    >
                      <option value="Student name">Student name</option>
                      <option value="Event title">Event title</option>
                      <option value="Event date">Event date</option>
                      <option value="Certificate code">
                        Certificate code
                      </option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                      X / Y position
                    </label>
                    <div className="flex items-center gap-1 px-2.5 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] text-xs font-medium text-gray-800 tabular-nums">
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={activeDynamicField.xPercent}
                        onChange={(e) =>
                          updateActiveDynamicField({
                            xPercent: Math.min(
                              100,
                              Math.max(0, Number(e.target.value) || 0)
                            ),
                          })
                        }
                        className="w-9 text-center bg-transparent focus:outline-none"
                      />
                      <span className="text-gray-400">% /</span>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={activeDynamicField.yPercent}
                        onChange={(e) =>
                          updateActiveDynamicField({
                            yPercent: Math.min(
                              100,
                              Math.max(0, Number(e.target.value) || 0)
                            ),
                          })
                        }
                        className="w-9 text-center bg-transparent focus:outline-none"
                      />
                      <span className="text-gray-400">%</span>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                      Font size
                    </label>
                    <select
                      value={activeDynamicField.fontSize}
                      onChange={(e) =>
                        updateActiveDynamicField({
                          fontSize: Number(e.target.value),
                        })
                      }
                      className="w-full px-2.5 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] focus:bg-white text-xs font-medium text-gray-800 focus:outline-none focus:border-[#1D4B2C] cursor-pointer"
                    >
                      {[14, 16, 20, 24, 28, 32, 36].map((sz) => (
                        <option key={sz} value={sz}>
                          {sz} pt
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="w-28">
                    <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                      Alignment
                    </label>
                    <select
                      value={activeDynamicField.alignment}
                      onChange={(e) =>
                        updateActiveDynamicField({ alignment: e.target.value })
                      }
                      className="w-full px-2.5 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] focus:bg-white text-xs font-medium text-gray-800 focus:outline-none focus:border-[#1D4B2C] cursor-pointer"
                    >
                      <option value="Left">Left</option>
                      <option value="Center">Center</option>
                      <option value="Right">Right</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-3 self-end pb-2">
                    <button
                      type="button"
                      onClick={handleAddDynamicText}
                      className="text-xs font-bold text-[#1D4B2C] hover:underline cursor-pointer"
                    >
                      + Add dynamic text
                    </button>

                    {dynamicFields.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveDynamicText(activeFieldIdx)}
                        className="text-xs font-semibold text-red-600 hover:underline cursor-pointer"
                      >
                        Remove selected
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* BOTTOM STATUS FOOTER */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 text-xs">
          <span className="text-gray-400">
            Showing only the event passed from the events table row action.
          </span>

          <span className="text-[11px] text-gray-400">
            Publishing makes this event visible and opens registration to your selected audience.
          </span>
        </div>
      </div>

      {/* UNPUBLISH CONFIRMATION MODAL */}
      {showUnpublishModal && activeEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[1px] p-4"
          onClick={() => {
            if (!unpublishingEvent) setShowUnpublishModal(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-100 text-red-600 flex items-center justify-center shrink-0">
                  <EyeOff className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-gray-900">
                    Unpublish Event?
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {activeEvent.title}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={unpublishingEvent}
                onClick={() => setShowUnpublishModal(false)}
                className="p-1 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 disabled:opacity-40 cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-gray-600 leading-relaxed">
              Students will no longer see or be able to register for{' '}
              <strong className="text-gray-900">{activeEvent.title}</strong> until you
              publish it again.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={unpublishingEvent}
                onClick={() => setShowUnpublishModal(false)}
                className="px-4 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 transition-colors disabled:opacity-40 cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={unpublishingEvent}
                onClick={handleUnpublishEvent}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer"
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span>{unpublishingEvent ? 'Unpublishing...' : 'Yes, Unpublish'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}