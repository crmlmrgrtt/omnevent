import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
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
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester', 'Summer'];
const DEFAULT_CERTIFICATE_MESSAGE =
  'Congratulations {{student_name}}! Thank you for participating in {{event_title}} on {{event_date}}. Your certificate is ready with verification code {{certificate_code}}.';

const UNLOCKED_APPROVAL_STATUSES = new Set([
  'Approved',
  'Published',
  'Completed',
]);

const NON_PUBLISHED_DB_STATUSES = new Set([
  'Approved',
  'Pending',
  'Project Proposal Approved',
  'Rejected',
  'Declined',
  'Cancelled',
  'Draft',
]);

function pickActiveClearance(eventObj) {
  const clearances = Array.isArray(eventObj?.facility_clearances)
    ? eventObj.facility_clearances
    : [];
  return (
    clearances.find((c) => c.clearance_status === 'Approved') ||
    clearances.find((c) => c.clearance_status !== 'Superseded') ||
    clearances[0] ||
    null
  );
}

function resolveEventReferenceDate(eventObj) {
  const clearance = pickActiveClearance(eventObj);
  return (
    clearance?.event_date ||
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

function toDatetimeLocalValue(isoStr) {
  if (!isoStr) return '';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(
    dt.getDate()
  )}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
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
  if (dbType === 'Multiple Choice') return 'Multiple choice';
  if (dbType === 'Open Text') return 'Open ended';
  return 'Likert scale';
}

function uiTypeToDb(uiType) {
  if (uiType === 'Multiple choice') return 'Multiple Choice';
  if (uiType === 'Open ended') return 'Open Text';
  return 'Likert Scale';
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

export default function Publish() {
  const { profile } = useAuth();
  const descTextareaRef = useRef(null);
  const certMessageRef = useRef(null);
  const posterInputRef = useRef(null);
  const certFileInputRef = useRef(null);
  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);

  // Academic term options and active top selection
  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [schoolYearOptions, setSchoolYearOptions] = useState(() =>
    readSharedSchoolYears()
  );
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);
  const [termsLoaded, setTermsLoaded] = useState(false);

  // Live Department Events, Venues & Active Event Selection
  const [deptEvents, setDeptEvents] = useState([]);
  const [venues, setVenues] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState('');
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
  const [registrationCutoff, setRegistrationCutoff] = useState('');
  const [audienceScope, setAudienceScope] = useState('Department Exclusive');

  // Card 03: Evaluation Builder
  const [evalTab, setEvalTab] = useState('questions');
  const [questions, setQuestions] = useState([
    {
      localId: 'q-1',
      text: 'How satisfied are you with the event?',
      type: 'Likert scale',
      required: true,
      options: ['Option 1', 'Option 2'],
    },
    {
      localId: 'q-2',
      text: 'What can we improve for our next event?',
      type: 'Open ended',
      required: false,
      options: ['Option 1', 'Option 2'],
    },
  ]);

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

  // Save / Publish Status State
  const [savingDraft, setSavingDraft] = useState(false);
  const [publishingEvent, setPublishingEvent] = useState(false);
  const [isPublishedLive, setIsPublishedLive] = useState(false);
  const [draftSavedNotice, setDraftSavedNotice] = useState(false);
  const [banner, setBanner] = useState(null);

  const departmentName =
    profile?.departments?.department_name || 'Department Workspace';
  const departmentCode = profile?.departments?.department_code || 'DEPT';

  const handleSchoolYearChange = useCallback((val) => {
    userSelectedSYRef.current = true;
    setSchoolYear(normalizeSchoolYear(val));
    setBanner(null);
  }, []);

  const handleSemesterChange = useCallback((val) => {
    userSelectedSemRef.current = true;
    setSemester(String(val || '').trim());
    setBanner(null);
  }, []);

  const filteredDeptEvents = useMemo(
    () =>
      deptEvents.filter((ev) =>
        matchesAcademicTerm(
          {
            schoolYear: ev.school_year,
            semester: ev.semester,
            dateStr: resolveEventReferenceDate(ev),
          },
          schoolYear,
          semester
        )
      ),
    [deptEvents, schoolYear, semester]
  );

  const combinedSchoolYearOptions = useMemo(() => {
    const derivedFromEvents = deptEvents
      .map((ev) =>
        normalizeSchoolYear(
          ev.school_year || getSchoolYearFromDate(resolveEventReferenceDate(ev))
        )
      )
      .filter(Boolean);
    return Array.from(
      new Set([
        ...schoolYearOptions.map(normalizeSchoolYear).filter(Boolean),
        ...derivedFromEvents,
        ...readSharedSchoolYears(),
      ])
    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [schoolYearOptions, deptEvents]);

  const combinedSemesterOptions = useMemo(() => {
    const derivedFromEvents = deptEvents
      .map((ev) =>
        resolveSemesterFromRecord(ev.semester, resolveEventReferenceDate(ev))
      )
      .filter(Boolean);
    return Array.from(
      new Set([...DEFAULT_SEMESTERS, ...semesterOptions, ...derivedFromEvents])
    );
  }, [semesterOptions, deptEvents]);

  const activeEvent = useMemo(
    () =>
      filteredDeptEvents.find((e) => e.event_id === selectedEventId) || null,
    [filteredDeptEvents, selectedEventId]
  );

  const isApprovedByAdviser = UNLOCKED_APPROVAL_STATUSES.has(
    String(activeEvent?.approval_status || '').trim()
  );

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
          ? termData.semesters.map((s) => String(s || '').trim()).filter(Boolean)
          : [];

        if (!active) return;
        setSchoolYearOptions((prev) =>
          Array.from(
            new Set([...years, ...prev, ...readSharedSchoolYears()])
          ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        );
        if (sems.length > 0) {
          setSemesterOptions(
            Array.from(new Set([...DEFAULT_SEMESTERS, ...sems]))
          );
        }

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

  // Fetch Department Events + Venues via Worker Proxy
  const fetchDepartmentEvents = useCallback(async () => {
    if (!profile?.department_id) return;
    setLoadingEvents(true);

    try {
      const targetSY = normalizeSchoolYear(schoolYear);
      const targetSem = String(semester || '').trim();

      const [payload, scheduleRes] = await Promise.all([
        callProxy('getPublishableDepartmentEvents', {
          departmentId: profile.department_id,
          department_id: profile.department_id,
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
      setDeptEvents(list);

      const schedulePayload = scheduleRes?.data ?? scheduleRes ?? {};
      const venueList = Array.isArray(schedulePayload?.venues)
        ? schedulePayload.venues
        : Array.isArray(payload?.venues)
        ? payload.venues
        : [];
      setVenues(venueList);
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Failed to load events: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setLoadingEvents(false);
    }
  }, [profile?.department_id, schoolYear, semester]);

  useEffect(() => {
    if (!termsLoaded) return;
    fetchDepartmentEvents();
  }, [termsLoaded, fetchDepartmentEvents]);

  useEffect(() => {
    if (filteredDeptEvents.length > 0) {
      setSelectedEventId((prev) => {
        if (prev && filteredDeptEvents.some((item) => item.event_id === prev)) {
          return prev;
        }
        const approvedFirst = filteredDeptEvents.find((item) =>
          UNLOCKED_APPROVAL_STATUSES.has(
            String(item.approval_status || '').trim()
          )
        );
        return (approvedFirst || filteredDeptEvents[0]).event_id;
      });
    } else {
      setSelectedEventId('');
    }
  }, [filteredDeptEvents]);

  // Populate Setup Form + Linked Venue Whenever Active Event Changes
  useEffect(() => {
    if (!activeEvent) {
      setFinalDescription('');
      setSelectedVenueId('');
      setVenueEventDate('');
      setVenueStartTime('');
      setVenueEndTime('');
      setExistingBannerUrl('');
      setIsPublishedLive(false);
      setDraftSavedNotice(false);
      return;
    }

    const cleanDesc = String(activeEvent.description || '')
      .replace(/\n*\[Modality:\s*(Online|Campus Facility)\]/gi, '')
      .trim();

    const activeClearance = pickActiveClearance(activeEvent);
    const dbStatus = String(activeEvent.approval_status || '').trim();
    const dbPublished = dbStatus === 'Published';

    setFinalDescription(cleanDesc);
    setSelectedVenueId(
      activeClearance?.venue_id != null
        ? String(activeClearance.venue_id)
        : activeEvent.venue_id != null
        ? String(activeEvent.venue_id)
        : ''
    );
    setVenueEventDate(
      activeClearance?.event_date
        ? String(activeClearance.event_date).slice(0, 10)
        : activeEvent.event_date
        ? String(activeEvent.event_date).slice(0, 10)
        : ''
    );
    setVenueStartTime(
      activeClearance?.start_time ? String(activeClearance.start_time).slice(0, 5) : ''
    );
    setVenueEndTime(
      activeClearance?.end_time ? String(activeClearance.end_time).slice(0, 5) : ''
    );

    setExistingBannerUrl(activeEvent.banner_url || '');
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
      activeEvent.certificate_message ||
        activeEvent.certificate_delivery_message ||
        DEFAULT_CERTIFICATE_MESSAGE
    );
    setParticipantCap(
      activeEvent.max_registration_limit
        ? String(activeEvent.max_registration_limit)
        : ''
    );
    setRegistrationCutoff(
      toDatetimeLocalValue(activeEvent.registration_deadline)
    );
    setAudienceScope(activeEvent.audience_scope || 'Department Exclusive');
    setIsPublishedLive(dbPublished);
    setDraftSavedNotice(false);

    let cancelled = false;

    const loadRelatedSetup = async () => {
      try {
        const setup = await callProxy('getEventPublishSetup', {
          eventId: activeEvent.event_id,
          templateId: activeEvent.template_id || null,
          approvalStatus: activeEvent.approval_status,
        });

        if (cancelled) return;

        if (setup?.facilityClearance || setup?.clearance) {
          const fc = setup.facilityClearance || setup.clearance;
          if (fc.venue_id != null) setSelectedVenueId(String(fc.venue_id));
          if (fc.event_date) setVenueEventDate(String(fc.event_date).slice(0, 10));
          if (fc.start_time) setVenueStartTime(String(fc.start_time).slice(0, 5));
          if (fc.end_time) setVenueEndTime(String(fc.end_time).slice(0, 5));
        }

        if (Array.isArray(setup?.questions) && setup.questions.length > 0) {
          setQuestions(
            setup.questions.map((q) => ({
              localId: `db-${q.question_id}`,
              text: q.question_text,
              type: dbTypeToUi(q.question_type),
              required: Boolean(q.is_required),
              options: normalizeQuestionOptions(
                q.options ?? q.choices ?? q.question_options
              ),
            }))
          );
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

        if (dbPublished) {
          setIsPublishedLive(true);
        } else if (NON_PUBLISHED_DB_STATUSES.has(dbStatus)) {
          setIsPublishedLive(false);
        } else if (typeof setup?.isPublished === 'boolean') {
          setIsPublishedLive(setup.isPublished);
        } else {
          setIsPublishedLive(false);
        }
      } catch {
        setIsPublishedLive(dbPublished);
      }
    };

    loadRelatedSetup();

    return () => {
      cancelled = true;
    };
  }, [activeEvent]);

  const applyTextFormat = (formatType) => {
    const el = descTextareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? finalDescription.length;
    const end = el.selectionEnd ?? finalDescription.length;
    const selected = finalDescription.slice(start, end);

    let insertion = selected;
    if (formatType === 'bold') insertion = `**${selected || 'bold text'}**`;
    if (formatType === 'italic') insertion = `*${selected || 'italic text'}*`;
    if (formatType === 'underline') insertion = `<u>${selected || 'underlined text'}</u>`;
    if (formatType === 'list') insertion = `\n• ${selected || 'List item'}`;
    if (formatType === 'link') insertion = `[${selected || 'Link label'}](https://)`;

    const nextValue =
      finalDescription.slice(0, start) + insertion + finalDescription.slice(end);
    setFinalDescription(nextValue);
  };

  const handleInsertCertificateToken = (token) => {
    const el = certMessageRef.current;
    if (!el) {
      setCertificateMessage((prev) => `${prev}${prev.endsWith(' ') ? '' : ' '}${token}`);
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
    setQuestions((prev) => [
      ...prev,
      {
        localId: `q-${Date.now()}`,
        text: '',
        type: 'Likert scale',
        required: true,
        options: ['Option 1', 'Option 2'],
      },
    ]);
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
      setActiveFieldIdx(Math.max(0, Math.min(activeFieldIdx, filtered.length - 1)));
      return filtered;
    });
  };

  const persistEventSetup = async (publishNow = false) => {
    if (!activeEvent || !profile?.user_id) return;

    if (publishNow) {
      setPublishingEvent(true);
    } else {
      setSavingDraft(true);
    }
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

      const capNum = parseInt(participantCap, 10);
      const parsedVenueId = selectedVenueId ? Number(selectedVenueId) : null;
      const chosenVenueObj = venues.find(
        (v) => Number(v.venue_id) === Number(parsedVenueId)
      );
      const cleanCertificateMessage =
        certificateMessage.trim() || DEFAULT_CERTIFICATE_MESSAGE;

      const nextApprovalStatus =
        publishNow && activeEvent.approval_status !== 'Completed'
          ? 'Published'
          : activeEvent.approval_status;

      await callProxy('saveEventPublishSetup', {
        eventId: activeEvent.event_id,
        eventTitle: activeEvent.title,
        existingTemplateId: activeEvent.template_id || null,
        publishNow,
        approvalStatus: nextApprovalStatus,
        approval_status: nextApprovalStatus,
        schoolYear: normalizeSchoolYear(schoolYear),
        semester,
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
        maxRegistrationLimit: Number.isNaN(capNum) ? null : capNum,
        registrationDeadline: registrationCutoff
          ? new Date(registrationCutoff).toISOString()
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
      setDraftSavedNotice(true);

      if (publishNow) {
        setIsPublishedLive(true);
        setBanner({
          type: 'success',
          text: `${activeEvent.title} (${activeEvent.event_id}) is now live on the student portal!`,
        });
      } else {
        setBanner({
          type: 'success',
          text: 'Draft changes, venue, banner, and certificate layout saved successfully.',
        });
      }

      await fetchDepartmentEvents();
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Failed to save event setup: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setSavingDraft(false);
      setPublishingEvent(false);
    }
  };

  const resolvedEventDate = useMemo(() => {
    if (venueEventDate) return formatDateDisplay(venueEventDate);
    if (!activeEvent) return 'TBD';
    const clearance = pickActiveClearance(activeEvent);
    if (clearance?.event_date) return formatDateDisplay(clearance.event_date);
    if (activeEvent.registration_deadline) {
      return formatDateDisplay(activeEvent.registration_deadline);
    }
    return 'TBD';
  }, [activeEvent, venueEventDate]);

  const resolvedVenueLabel = useMemo(() => {
    const matched = venues.find(
      (v) => Number(v.venue_id) === Number(selectedVenueId)
    );
    if (matched?.venue_name) return matched.venue_name;
    const clearance = pickActiveClearance(activeEvent);
    return clearance?.venues?.venue_name || 'No venue assigned';
  }, [venues, selectedVenueId, activeEvent]);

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

      <div className="h-6 w-px bg-gray-200" />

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
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="space-y-2">
            <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
              {departmentName}
            </p>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
              Publish &amp; Event Setup
            </h1>
            <p className="text-xs text-gray-500">
              Finalize your event details, venue, registration, evaluation, and certificate before publishing.
            </p>

            {activeEvent && (
              <div className="pt-1">
                {isApprovedByAdviser ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      Unlocked — {activeEvent.approval_status} 
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#FBF4E4] text-[#8A5D10] border border-[#F1E1BE] text-[11px] font-semibold">
                    <Lock className="w-3.5 h-3.5" />
                    <span>
                      Locked ({activeEvent.approval_status}) — Adviser approval required before publishing
                    </span>
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Top Action Buttons */}
          <div className="flex flex-col items-start md:items-end gap-1.5 shrink-0">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={!activeEvent || savingDraft}
                onClick={() => persistEventSetup(false)}
                className="px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 shadow-2xs transition-colors disabled:opacity-40"
              >
                {savingDraft ? 'Saving...' : 'Save draft'}
              </button>

              <button
                type="button"
                disabled={!activeEvent || !isApprovedByAdviser || publishingEvent}
                onClick={() => persistEventSetup(true)}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-40"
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
                ? 'Live on the student portal'
                : 'Not yet live on the student portal'}
            </span>
          </div>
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

        {/* SELECTED EVENT SUMMARY BAR */}
        <div className="rounded-2xl border border-gray-200/90 bg-white px-5 py-4 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            {loadingEvents ? (
              <p className="text-xs text-gray-400">Loading department events...</p>
            ) : !activeEvent ? (
              <p className="text-xs text-gray-500">
                No department events found for the selected term. Create an event request first to configure publishing setup.
              </p>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center gap-3 flex-wrap">
                  <h2 className="text-sm font-bold text-gray-900">
                    {activeEvent.title}
                  </h2>

                  {filteredDeptEvents.length > 1 && (
                    <select
                      value={selectedEventId}
                      onChange={(e) => setSelectedEventId(e.target.value)}
                      className="px-2.5 py-1 rounded-lg border border-gray-200 bg-[#FAFDFB] text-[11px] font-semibold text-gray-700 focus:outline-none focus:border-[#1D4B2C]"
                    >
                      {filteredDeptEvents.map((ev) => (
                        <option key={ev.event_id} value={ev.event_id}>
                          Switch: {ev.event_id} · {ev.title} ({ev.approval_status})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <p className="text-[11px] text-gray-400">
                  {activeEvent.event_id} · Status: {activeEvent.approval_status} ·{' '}
                  {resolvedVenueLabel} · {departmentName}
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
                <p className="text-xs font-bold text-gray-900 mt-0.5">
                  {resolvedEventDate}
                </p>
              </div>

              {isPublishedLive ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#1D4B2C]" />
                  <span>Published</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-gray-100 text-gray-600 text-[11px] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-gray-400" />
                  <span>{activeEvent.approval_status || 'Unpublished'}</span>
                </span>
              )}
            </div>
          )}
        </div>

        {/* 2x2 SETUP CARDS GRID */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* CARD 01: EVENT DETAILS, VENUE & MATERIALS */}
          <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
            <div className="flex items-start gap-3">
              <span className="px-2 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-bold shrink-0">
                01
              </span>
              <div>
                <h3 className="text-base font-bold text-gray-900 leading-tight">
                  Event Details &amp; Materials
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Edit the venue, schedule details, description, and banner students will see.
                </p>
              </div>
            </div>

            {/* Venue & Schedule Editor */}
            <div className="rounded-2xl border border-[#C6DFCF]/80 bg-[#FAFDFB] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-800">
                  <MapPin className="w-3.5 h-3.5 text-[#1D4B2C]" />
                  <span>Event Venue</span>
                </label>
                <span className="text-[11px] text-gray-400">
                  {resolvedVenueLabel}
                </span>
              </div>

              <select
                value={selectedVenueId}
                onChange={(e) => setSelectedVenueId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
              >
                <option value="">No campus venue / Online</option>
                {venues.map((v) => (
                  <option key={v.venue_id} value={v.venue_id}>
                    {v.venue_name}
                    {v.max_capacity ? ` (${v.max_capacity} seats)` : ''}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                <div>
                  <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                    Venue Date
                  </label>
                  <input
                    type="date"
                    value={venueEventDate}
                    onChange={(e) => setVenueEventDate(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                    Start Time
                  </label>
                  <input
                    type="time"
                    value={venueStartTime}
                    onChange={(e) => setVenueStartTime(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                    End Time
                  </label>
                  <input
                    type="time"
                    value={venueEndTime}
                    onChange={(e) => setVenueEndTime(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                  />
                </div>
              </div>
            </div>

            {/* Final Event Description with Toolbar */}
            <div>
              <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                Final event description
              </label>
              <div className="rounded-xl border border-gray-200 overflow-hidden focus-within:border-[#1D4B2C] focus-within:ring-2 focus-within:ring-[#1D4B2C]/15">
                <div className="flex items-center gap-1 px-3 py-2 bg-[#FAFDFB] border-b border-gray-100 text-gray-600">
                  <button
                    type="button"
                    onClick={() => applyTextFormat('bold')}
                    className="p-1.5 rounded hover:bg-gray-200/60"
                    title="Bold"
                  >
                    <Bold className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => applyTextFormat('italic')}
                    className="p-1.5 rounded hover:bg-gray-200/60"
                    title="Italic"
                  >
                    <Italic className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => applyTextFormat('underline')}
                    className="p-1.5 rounded hover:bg-gray-200/60"
                    title="Underline"
                  >
                    <Underline className="w-3.5 h-3.5" />
                  </button>
                  <div className="h-4 w-px bg-gray-200 mx-1" />
                  <button
                    type="button"
                    onClick={() => applyTextFormat('list')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-gray-200/60 text-[11px] font-medium"
                  >
                    <List className="w-3 h-3" />
                    <span>List</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => applyTextFormat('link')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-gray-200/60 text-[11px] font-medium"
                  >
                    <Link2 className="w-3 h-3" />
                    <span>Link</span>
                  </button>
                </div>

                <textarea
                  ref={descTextareaRef}
                  rows={4}
                  value={finalDescription}
                  onChange={(e) => setFinalDescription(e.target.value)}
                  placeholder="Write the final student-facing description for your event..."
                  className="w-full p-3.5 text-xs text-gray-800 leading-relaxed focus:outline-none resize-y"
                />
              </div>
            </div>

            {/* Promotional Graphics / Event Banner Dropzone */}
            <div className="space-y-2.5">
              <label className="block text-xs font-semibold text-gray-800">
                Promotional graphics / event banner
              </label>

              {existingBannerUrl && posterFiles.length === 0 && (
                <div className="rounded-xl border border-[#C6DFCF] bg-[#F7FAF8] p-2.5 flex items-center justify-between gap-3">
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
                    className="text-gray-400 hover:text-red-600 p-1 shrink-0"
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
                className={`rounded-2xl border-2 border-dashed px-5 py-6 flex items-center justify-center gap-3.5 cursor-pointer transition-colors ${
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
                        className="text-gray-400 hover:text-red-600 p-1"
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
          <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
            <div className="flex items-start gap-3">
              <span className="px-2 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-bold shrink-0">
                02
              </span>
              <div>
                <h3 className="text-base font-bold text-gray-900 leading-tight">
                  Registration Setup
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Confirm who can register and when registration closes.
                </p>
              </div>
            </div>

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
                  className="w-32 px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                />
                <span className="text-[11px] text-gray-400">
                  Maximum number of registrants.
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                Registration Cutoff Date
              </label>
              <input
                type="datetime-local"
                value={registrationCutoff}
                onChange={(e) => setRegistrationCutoff(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                Audience Visibility
              </label>
              <select
                value={audienceScope}
                onChange={(e) => setAudienceScope(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
              >
                <option value="Department Exclusive">
                  Department-only · {departmentCode} students
                </option>
                <option value="Open to All DWCC">
                  Campus-wide · Open to all DWCC students
                </option>
              </select>
              <p className="text-[11px] text-gray-400 mt-1.5">
                {audienceScope === 'Department Exclusive'
                  ? 'Only students in your department can view and register.'
                  : 'All enrolled DWCC students across departments can view and register.'}
              </p>
            </div>
          </section>

          {/* CARD 03: EVALUATION BUILDER */}
          <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-4">
            <div className="flex items-start gap-3">
              <span className="px-2 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-bold shrink-0">
                03
              </span>
              <div>
                <h3 className="text-base font-bold text-gray-900 leading-tight">
                  Evaluation Builder
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Create the feedback form participants complete after the event.
                </p>
              </div>
            </div>

            <div className="flex items-center border-b border-gray-100">
              <button
                type="button"
                onClick={() => setEvalTab('questions')}
                className={`flex-1 py-2 text-xs font-bold border-b-2 transition-colors ${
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
                className={`flex-1 py-2 text-xs font-bold border-b-2 transition-colors ${
                  evalTab === 'preview'
                    ? 'border-[#1D4B2C] text-[#1D4B2C]'
                    : 'border-transparent text-gray-400 hover:text-gray-700'
                }`}
              >
                Preview form
              </button>
            </div>

            {evalTab === 'questions' ? (
              <div className="space-y-3">
                {questions.map((q, idx) => {
                  const isRequired = Boolean(q.required);
                  const choiceOptions = normalizeQuestionOptions(q.options);

                  return (
                    <div
                      key={q.localId}
                      className={`rounded-2xl border p-4 space-y-3 ${
                        idx === 0
                          ? 'border-[#9CC3AA] bg-[#FAFDFB]'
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
                            value={q.type}
                            onChange={(e) =>
                              handleUpdateQuestion(idx, { type: e.target.value })
                            }
                            className="px-2.5 py-1 rounded-lg border border-gray-200 bg-white text-[11px] font-semibold text-gray-700 focus:outline-none focus:border-[#1D4B2C]"
                          >
                            <option value="Likert scale">Likert scale</option>
                            <option value="Multiple choice">Multiple choice</option>
                            <option value="Open ended">Open ended</option>
                          </select>

                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMoveQuestion(idx, -1)}
                            className="p-1 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-30"
                            title="Move up"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === questions.length - 1}
                            onClick={() => handleMoveQuestion(idx, 1)}
                            className="p-1 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-30"
                            title="Move down"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          {questions.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveQuestion(idx)}
                              className="p-1 rounded-lg border border-gray-200 text-gray-400 hover:text-red-600 hover:bg-red-50"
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
                        className="w-full px-3.5 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                      />

                      {q.type === 'Likert scale' && (
                        <div className="space-y-1.5">
                          <div className="grid grid-cols-5 gap-2">
                            {[1, 2, 3, 4, 5].map((num) => (
                              <div
                                key={num}
                                className="py-1.5 rounded-lg border border-gray-200 bg-white text-center text-xs font-semibold text-gray-700"
                              >
                                {num}
                              </div>
                            ))}
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[10px] text-gray-400">
                            <span>Very dissatisfied</span>
                            <button
                              type="button"
                              aria-pressed={isRequired}
                              onClick={() => handleToggleQuestionRequired(idx)}
                              title={
                                isRequired
                                  ? 'Click to make Optional'
                                  : 'Click to make Required'
                              }
                              className={`px-2 py-0.5 rounded-md border font-semibold transition-colors cursor-pointer ${
                                isRequired
                                  ? 'bg-[#E1EFE6] text-[#1D4B2C] border-[#C6DFCF] hover:bg-[#d2e7d9]'
                                  : 'bg-gray-100 text-gray-600 border-gray-200 hover:bg-gray-200/70'
                              }`}
                            >
                              {isRequired ? 'Required' : 'Optional'}
                            </button>
                            <span>Very satisfied</span>
                          </div>
                        </div>
                      )}

                      {q.type === 'Multiple choice' && (
                        <div className="space-y-2.5">
                          <div className="space-y-1.5">
                            {choiceOptions.map((opt, optIdx) => (
                              <div
                                key={`${q.localId}-opt-${optIdx}`}
                                className="flex items-center gap-2"
                              >
                                <span className="w-3.5 h-3.5 rounded-full border border-gray-300 bg-white shrink-0" />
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
                                    className="p-1 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50"
                                    title="Remove choice"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[11px] text-gray-400">
                            <button
                              type="button"
                              onClick={() => handleAddQuestionOption(idx)}
                              className="inline-flex items-center gap-1 font-semibold text-[#1D4B2C] hover:underline"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Add choice</span>
                            </button>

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

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={handleAddQuestion}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add question</span>
                  </button>

                  <span className="text-[11px] text-gray-400">
                    Use ↑ ↓ to re-order questions.
                  </span>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-2xl border border-gray-200/80 bg-[#FAFDFB] space-y-4">
                {questions.map((q, idx) => (
                  <div key={q.localId} className="space-y-1.5">
                    <p className="text-xs font-bold text-gray-800">
                      {idx + 1}. {q.text || 'Untitled question'}{' '}
                      {q.required && <span className="text-red-500">*</span>}
                    </p>
                    {q.type === 'Likert scale' ? (
                      <div className="grid grid-cols-5 gap-2">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <div
                            key={n}
                            className="py-1.5 rounded-lg border border-gray-200 bg-white text-center text-xs text-gray-600"
                          >
                            {n}
                          </div>
                        ))}
                      </div>
                    ) : q.type === 'Multiple choice' ? (
                      <div className="space-y-1.5">
                        {normalizeQuestionOptions(q.options).map((opt, oIdx) => (
                          <div
                            key={`${q.localId}-prev-${oIdx}`}
                            className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-xs text-gray-700"
                          >
                            <span className="w-3.5 h-3.5 rounded-full border border-gray-300 shrink-0" />
                            <span>{opt || `Choice ${oIdx + 1}`}</span>
                          </div>
                        ))}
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
          <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-4">
            <div className="flex items-start gap-3">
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

            <div className="space-y-2">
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
                  className="flex-1 px-3.5 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                />
                <button
                  type="button"
                  onClick={() => setLoadedTemplateUrl(templatePath.trim())}
                  className="px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 shrink-0"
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
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#E1EFE6] hover:bg-[#d2e7d9] text-[#1D4B2C] text-xs font-semibold shrink-0"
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

            {/* Customizable Per-Event Certificate Delivery Message */}
            <div className="rounded-2xl border border-[#C6DFCF]/80 bg-[#FAFDFB] p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="certificate-delivery-message"
                  className="text-xs font-bold text-gray-800"
                >
                  Certificate delivery message (per event)
                </label>

                <div className="flex flex-wrap items-center gap-1.5">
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
                      className="px-2 py-0.5 rounded-md bg-white border border-[#C6DFCF] text-[10.5px] font-mono font-semibold text-[#1D4B2C] hover:bg-[#E1EFE6] transition-colors"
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
                rows={3}
                value={certificateMessage}
                onChange={(e) => setCertificateMessage(e.target.value)}
                placeholder={DEFAULT_CERTIFICATE_MESSAGE}
                className="w-full p-3 rounded-xl border border-gray-200 bg-white text-xs text-gray-800 leading-relaxed focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 resize-y"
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
                  className="text-[11px] font-semibold text-[#1D4B2C] hover:underline shrink-0"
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

              <div className="rounded-2xl border border-gray-200/90 bg-[#F7FAF8] p-4">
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
                  className="relative aspect-16/10 w-full rounded-xl bg-white border-4 border-[#DFD2B5] shadow-2xs overflow-hidden"
                >
                  {!activeCertificateBgUrl && (
                    <div className="absolute inset-0 flex flex-col items-center justify-between py-5 px-6 text-center pointer-events-none">
                      <div>
                        <p className="text-[9px] font-bold tracking-[0.2em] uppercase text-[#1D4B2C]">
                          DIVINE WORD COLLEGE OF CALAPAN
                        </p>
                        <h4 className="text-sm sm:text-base font-extrabold tracking-wide text-gray-900 mt-1">
                          CERTIFICATE OF PARTICIPATION
                        </h4>
                        <p className="text-[10px] text-gray-400 mt-1">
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
                        className={`absolute px-2.5 py-1 rounded-lg border border-dashed font-mono font-bold whitespace-nowrap transition-colors ${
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
              <div className="space-y-3 pt-1">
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
                      className="w-full px-2.5 py-2 rounded-xl border border-gray-200 text-xs font-medium text-gray-800 bg-white focus:outline-none focus:border-[#1D4B2C]"
                    >
                      <option value="Student name">Student name</option>
                      <option value="Event title">Event title</option>
                      <option value="Event date">Event date</option>
                      <option value="Certificate code">Certificate code</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                      X / Y position
                    </label>
                    <div className="flex items-center gap-1 px-2.5 py-2 rounded-xl border border-gray-200 text-xs font-medium text-gray-800 bg-white">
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
                        className="w-9 text-center focus:outline-none"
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
                        className="w-9 text-center focus:outline-none"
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
                      className="w-full px-2.5 py-2 rounded-xl border border-gray-200 text-xs font-medium text-gray-800 bg-white focus:outline-none focus:border-[#1D4B2C]"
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
                      className="w-full px-2.5 py-2 rounded-xl border border-gray-200 text-xs font-medium text-gray-800 bg-white focus:outline-none focus:border-[#1D4B2C]"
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
                      className="text-xs font-bold text-[#1D4B2C] hover:underline"
                    >
                      + Add dynamic text
                    </button>

                    {dynamicFields.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveDynamicText(activeFieldIdx)}
                        className="text-xs font-semibold text-red-600 hover:underline"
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
          <div>
            {draftSavedNotice ? (
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#1D4B2C]">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Draft changes saved</span>
              </span>
            ) : (
              <span className="text-gray-400">
                Save your draft anytime while configuring event details.
              </span>
            )}
          </div>

          <span className="text-[11px] text-gray-400">
            Publishing makes this event visible and opens registration to your selected audience.
          </span>
        </div>
      </div>
    </SidebarLayout>
  );
}