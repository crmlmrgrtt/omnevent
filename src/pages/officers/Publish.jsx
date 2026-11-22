import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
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
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

function formatDateDisplay(dateStr) {
  if (!dateStr) return 'TBD';
  const dt = new Date(dateStr);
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

// Map UI question type <-> PostgreSQL enum ('Likert Scale', 'Multiple Choice', 'Open Text')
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

export default function Publish() {
  const { profile } = useAuth();
  const descTextareaRef = useRef(null);
  const posterInputRef = useRef(null);

  // Header Academic Term State
  const [schoolYear, setSchoolYear] = useState('2026-2027');
  const [semester, setSemester] = useState('1st Semester');

  // Live Department Events & Active Event Selection
  const [deptEvents, setDeptEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState('');
  const [loadingEvents, setLoadingEvents] = useState(true);

  // Card 01: Event Details & Materials
  const [finalDescription, setFinalDescription] = useState('');
  const [posterFiles, setPosterFiles] = useState([]);
  const [isDraggingPoster, setIsDraggingPoster] = useState(false);

  // Card 02: Registration Setup
  const [participantCap, setParticipantCap] = useState('');
  const [registrationCutoff, setRegistrationCutoff] = useState('');
  const [audienceScope, setAudienceScope] = useState('Department Exclusive');

  // Card 03: Evaluation Builder
  const [evalTab, setEvalTab] = useState('questions'); // 'questions' | 'preview'
  const [questions, setQuestions] = useState([
    {
      localId: 'q-1',
      text: 'How satisfied are you with the event?',
      type: 'Likert scale',
      required: true,
    },
    {
      localId: 'q-2',
      text: 'What can we improve for our next event?',
      type: 'Open ended',
      required: false,
    },
  ]);

  // Card 04: Certificate Template
  const [templatePath, setTemplatePath] = useState('');
  const [loadedTemplateUrl, setLoadedTemplateUrl] = useState('');
  const [dynamicFields, setDynamicFields] = useState([
    {
      id: 'df-1',
      fieldKey: 'Student name',
      tag: '{{student_name}}',
      xPercent: 50,
      yPercent: 56,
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

  const activeEvent = useMemo(
    () => deptEvents.find((e) => e.event_id === selectedEventId) || null,
    [deptEvents, selectedEventId]
  );

  const isApprovedByAdmin = activeEvent?.approval_status === 'Approved';

  // Fetch Department Events + Linked Clearances, Evaluation Template & Certificate Template
  const fetchDepartmentEvents = useCallback(async () => {
    if (!profile?.department_id) return;
    setLoadingEvents(true);

    const { data: eventsData } = await supabase
      .from('events')
      .select(`
        event_id,
        title,
        description,
        organizing_department_id,
        template_id,
        audience_scope,
        max_registration_limit,
        registration_deadline,
        approval_status,
        created_at,
        facility_clearances (
          clearance_id,
          event_date,
          start_time,
          end_time,
          clearance_status
        )
      `)
      .eq('organizing_department_id', profile.department_id)
      .not('approval_status', 'in', '("Cancelled","Declined")')
      .order('created_at', { ascending: false });

    const list = eventsData || [];
    setDeptEvents(list);

    if (list.length > 0) {
      setSelectedEventId((prev) => {
        if (prev && list.some((item) => item.event_id === prev)) return prev;
        const approvedFirst = list.find((item) => item.approval_status === 'Approved');
        return (approvedFirst || list[0]).event_id;
      });
    }

    setLoadingEvents(false);
  }, [profile?.department_id]);

  useEffect(() => {
    fetchDepartmentEvents();
  }, [fetchDepartmentEvents]);

  // Populate Setup Form Whenever Active Event Changes
  useEffect(() => {
    if (!activeEvent) return;

    const cleanDesc = String(activeEvent.description || '')
      .replace(/\n*\[Modality:\s*(Online|Campus Facility)\]/gi, '')
      .trim();

    setFinalDescription(cleanDesc);
    setParticipantCap(
      activeEvent.max_registration_limit
        ? String(activeEvent.max_registration_limit)
        : ''
    );
    setRegistrationCutoff(
      toDatetimeLocalValue(activeEvent.registration_deadline)
    );
    setAudienceScope(activeEvent.audience_scope || 'Department Exclusive');
    setDraftSavedNotice(false);

    // Load Evaluation Questions if template_id exists
    const loadRelatedSetup = async () => {
      if (activeEvent.template_id) {
        const { data: qData } = await supabase
          .from('evaluation_questions')
          .select('question_id, question_text, question_type, is_required')
          .eq('template_id', activeEvent.template_id)
          .order('question_id', { ascending: true });

        if (qData && qData.length > 0) {
          setQuestions(
            qData.map((q) => ({
              localId: `db-${q.question_id}`,
              text: q.question_text,
              type: dbTypeToUi(q.question_type),
              required: q.is_required,
            }))
          );
        }
      }

      // Load Certificate Template if saved for this event
      const { data: certData } = await supabase
        .from('certificate_templates')
        .select('template_file_path, placeholder_positions_json')
        .eq('event_id', activeEvent.event_id)
        .maybeSingle();

      if (certData) {
        setTemplatePath(certData.template_file_path || '');
        setLoadedTemplateUrl(certData.template_file_path || '');
        try {
          const parsed = JSON.parse(certData.placeholder_positions_json || '[]');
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

      // Check audit_logs if event was already published
      const { data: pubLog } = await supabase
        .from('audit_logs')
        .select('log_id')
        .ilike('action_performed', `EVENT_PUBLISHED|${activeEvent.event_id}|%`)
        .limit(1);

      setIsPublishedLive(Boolean(pubLog && pubLog.length > 0));
    };

    loadRelatedSetup();
  }, [activeEvent]);

  // Rich Text Formatting Helpers for Description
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

  // Handle Poster Upload Selection
  const handlePosterFiles = (fileList) => {
    const incoming = Array.from(fileList || []).filter((f) =>
      /\.(png|jpe?g|pdf)$/i.test(f.name)
    );
    if (incoming.length === 0) return;

    const mapped = incoming.map((file) => ({
      name: file.name,
      sizeLabel: `${(file.size / (1024 * 1024)).toFixed(2)} MB`,
      previewUrl: file.type.startsWith('image/')
        ? URL.createObjectURL(file)
        : null,
    }));

    setPosterFiles((prev) => [...prev, ...mapped]);
  };

  // Evaluation Question Handlers
  const handleAddQuestion = () => {
    setQuestions((prev) => [
      ...prev,
      {
        localId: `q-${Date.now()}`,
        text: '',
        type: 'Likert scale',
        required: true,
      },
    ]);
  };

  const handleUpdateQuestion = (index, patch) => {
    setQuestions((prev) =>
      prev.map((q, idx) => (idx === index ? { ...q, ...patch } : q))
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

  // Certificate Dynamic Field Handlers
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
    const nextOpt =
      options[dynamicFields.length % options.length];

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

  // Persist All 4 Setup Sections to Supabase (Used by both "Save draft" and "Publish Event")
  const persistEventSetup = async (publishNow = false) => {
    if (!activeEvent || !profile?.user_id) return;

    if (publishNow) {
      setPublishingEvent(true);
    } else {
      setSavingDraft(true);
    }
    setBanner(null);

    try {
      // 1. Save or update Evaluation Template + Questions
      let templateIdToLink = activeEvent.template_id || null;
      const validQuestions = questions.filter((q) => q.text.trim().length > 0);

      if (validQuestions.length > 0) {
        if (!templateIdToLink) {
          const { data: newTpl, error: tplErr } = await supabase
            .from('evaluation_templates')
            .insert({
              template_name: `${activeEvent.title} Evaluation`,
              created_by_officer_id: profile.user_id,
              instructions: 'Complete this short evaluation after attending the event.',
            })
            .select('template_id')
            .single();

          if (tplErr) throw tplErr;
          templateIdToLink = newTpl.template_id;
        } else {
          await supabase
            .from('evaluation_questions')
            .delete()
            .eq('template_id', templateIdToLink);
        }

        const qPayloads = validQuestions.map((q) => ({
          template_id: templateIdToLink,
          question_text: q.text.trim(),
          question_type: uiTypeToDb(q.type),
          is_required: Boolean(q.required),
        }));

        const { error: qErr } = await supabase
          .from('evaluation_questions')
          .insert(qPayloads);

        if (qErr) throw qErr;
      }

      // 2. Update Events row (Description, Cap, Cutoff, Scope, Template ID)
      const capNum = parseInt(participantCap, 10);
      const { error: evtErr } = await supabase
        .from('events')
        .update({
          description: finalDescription.trim(),
          audience_scope: audienceScope,
          max_registration_limit: Number.isNaN(capNum) ? null : capNum,
          registration_deadline: registrationCutoff
            ? new Date(registrationCutoff).toISOString()
            : null,
          template_id: templateIdToLink,
        })
        .eq('event_id', activeEvent.event_id);

      if (evtErr) throw evtErr;

      // 3. Upsert Certificate Template row
      const cleanPath =
        templatePath.trim() ||
        loadedTemplateUrl.trim() ||
        'templates/dwcc_default_certificate.png';

      await supabase.from('certificate_templates').upsert(
        {
          event_id: activeEvent.event_id,
          template_file_path: cleanPath,
          placeholder_positions_json: JSON.stringify(dynamicFields),
        },
        { onConflict: 'event_id' }
      );

      // 4. Record audit log
      await supabase.from('audit_logs').insert({
        user_id: profile.user_id,
        action_performed: publishNow
          ? `EVENT_PUBLISHED|${activeEvent.event_id}|${activeEvent.title}|${schoolYear}|${semester}`
          : `EVENT_SETUP_DRAFT_SAVED|${activeEvent.event_id}|${activeEvent.title}`,
      });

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
          text: 'Draft changes saved successfully.',
        });
      }

      await fetchDepartmentEvents();
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Failed to save event setup: ${err.message}`,
      });
    } finally {
      setSavingDraft(false);
      setPublishingEvent(false);
    }
  };

  // Resolve Event Date from linked facility_clearances or registration_deadline
  const resolvedEventDate = useMemo(() => {
    if (!activeEvent) return 'TBD';
    const clearances = activeEvent.facility_clearances || [];
    const approved = clearances.find((c) => c.clearance_status === 'Approved');
    const first = approved || clearances[0];
    if (first?.event_date) return formatDateDisplay(first.event_date);
    if (activeEvent.registration_deadline) {
      return formatDateDisplay(activeEvent.registration_deadline);
    }
    return 'TBD';
  }, [activeEvent]);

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
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="space-y-2">
            <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
              {departmentName}
            </p>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
              Publish & Event Setup
            </h1>
            <p className="text-xs text-gray-500">
              Finalize your event experience before it goes live on the student portal.
            </p>

            {/* Approval Unlock Status Pill */}
            {activeEvent && (
              <div className="pt-1">
                {isApprovedByAdmin ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Unlocked — Approved by Admin Office</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#FBF4E4] text-[#8A5D10] border border-[#F1E1BE] text-[11px] font-semibold">
                    <Lock className="w-3.5 h-3.5" />
                    <span>
                      Locked ({activeEvent.approval_status}) — Admin Office approval required before publishing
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
                disabled={!activeEvent || !isApprovedByAdmin || publishingEvent}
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
                No department events found yet. Create an event request first to configure publishing setup.
              </p>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center gap-3 flex-wrap">
                  <h2 className="text-sm font-bold text-gray-900">
                    {activeEvent.title}
                  </h2>

                  {deptEvents.length > 1 && (
                    <select
                      value={selectedEventId}
                      onChange={(e) => setSelectedEventId(e.target.value)}
                      className="px-2.5 py-1 rounded-lg border border-gray-200 bg-[#FAFDFB] text-[11px] font-semibold text-gray-700 focus:outline-none focus:border-[#1D4B2C]"
                    >
                      {deptEvents.map((ev) => (
                        <option key={ev.event_id} value={ev.event_id}>
                          Switch: {ev.event_id} · {ev.title}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <p className="text-[11px] text-gray-400">
                  {activeEvent.event_id} · {departmentName}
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
                  <span>Unpublished</span>
                </span>
              )}
            </div>
          )}
        </div>

        {/* 2x2 SETUP CARDS GRID */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* CARD 01: EVENT DETAILS & MATERIALS */}
          <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
            <div className="flex items-start gap-3">
              <span className="px-2 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-bold shrink-0">
                01
              </span>
              <div>
                <h3 className="text-base font-bold text-gray-900 leading-tight">
                  Event Details & Materials
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Polish the information students will see.
                </p>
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

            {/* Promotional Graphics / Posters Dropzone */}
            <div className="space-y-2.5">
              <label className="block text-xs font-semibold text-gray-800">
                Promotional graphics / posters
              </label>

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
                  accept=".png,.jpg,.jpeg,.pdf"
                  multiple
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
                    PNG, JPG or PDF · Up to 10 MB per file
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
                      <span className="font-medium text-gray-800 truncate">
                        {file.name} ({file.sizeLabel})
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setPosterFiles((prev) =>
                            prev.filter((_, i) => i !== idx)
                          )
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

            {/* Participant Cap */}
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

            {/* Registration Cutoff Date */}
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

            {/* Audience Visibility */}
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

            {/* Questions / Preview Form Tabs */}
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
                {questions.map((q, idx) => (
                  <div
                    key={q.localId}
                    className={`rounded-2xl border p-4 space-y-3 ${
                      idx === 0
                        ? 'border-[#9CC3AA] bg-[#FAFDFB]'
                        : 'border-gray-200/90 bg-white'
                    }`}
                  >
                    {/* Question Header Row */}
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

                    {/* Question Prompt Input */}
                    <input
                      type="text"
                      value={q.text}
                      onChange={(e) =>
                        handleUpdateQuestion(idx, { text: e.target.value })
                      }
                      placeholder="Enter your evaluation question..."
                      className="w-full px-3.5 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                    />

                    {/* Likert Scale Visual Preview */}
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
                        <div className="flex items-center justify-between text-[10px] text-gray-400">
                          <span>Very dissatisfied</span>
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateQuestion(idx, {
                                required: !q.required,
                              })
                            }
                            className={`font-semibold ${
                              q.required ? 'text-[#1D4B2C]' : 'text-gray-400'
                            }`}
                          >
                            {q.required ? 'Required' : 'Optional'}
                          </button>
                          <span>Very satisfied</span>
                        </div>
                      </div>
                    )}

                    {/* Open Ended / Multiple Choice Footer */}
                    {q.type !== 'Likert scale' && (
                      <div className="flex items-center justify-between text-[11px] text-gray-400">
                        <span>
                          {q.type === 'Open ended'
                            ? 'Long-answer response'
                            : 'Single-select option response'}{' '}
                          · {q.required ? 'Required' : 'Optional'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateQuestion(idx, { required: !q.required })
                          }
                          className="font-semibold text-[#1D4B2C] hover:underline"
                        >
                          Toggle {q.required ? 'optional' : 'required'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}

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
              /* Preview Form Tab */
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

          {/* CARD 04: CERTIFICATE TEMPLATE */}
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
                  Connect a template and position personalized student details.
                </p>
              </div>
            </div>

            {/* Canva Template Link / File Path */}
            <div>
              <label className="block text-xs font-semibold text-gray-800 mb-1.5">
                Canva template link / file path
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={templatePath}
                  onChange={(e) => setTemplatePath(e.target.value)}
                  placeholder="Paste Canva link or template file path"
                  className="flex-1 px-3.5 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                />
                <button
                  type="button"
                  onClick={() => setLoadedTemplateUrl(templatePath.trim())}
                  className="px-4 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 shrink-0"
                >
                  Load
                </button>
              </div>
            </div>

            {/* Live Preview Canvas */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-gray-600">Live Preview</span>
                <span className="text-gray-400">
                  {loadedTemplateUrl ? 'Custom template loaded' : 'Sample template'} · Preview outline
                </span>
              </div>

              <div className="rounded-2xl border border-gray-200/90 bg-[#F7FAF8] p-4">
                <div className="relative aspect-16/10 w-full rounded-xl bg-white border-4 border-[#DFD2B5] shadow-2xs flex flex-col items-center justify-between py-5 px-6 text-center overflow-hidden">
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

                  {/* Dynamic Placeholder Tags */}
                  <div className="w-full space-y-1.5 my-1">
                    {dynamicFields.map((field, idx) => (
                      <button
                        key={field.id}
                        type="button"
                        onClick={() => setActiveFieldIdx(idx)}
                        style={{
                          fontSize: `${Math.min(22, Math.max(11, Math.round(field.fontSize * 0.55)))}px`,
                          textAlign: field.alignment.toLowerCase(),
                        }}
                        className={`w-full px-3 py-1.5 rounded-lg border border-dashed font-mono font-bold transition-colors ${
                          idx === activeFieldIdx
                            ? 'border-[#1D4B2C] bg-[#E1EFE6]/70 text-[#1D4B2C]'
                            : 'border-gray-300 bg-gray-50/70 text-gray-700'
                        }`}
                      >
                        {field.tag}
                      </button>
                    ))}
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
              </div>
            </div>

            {/* Dynamic Field Positioning Controls */}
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
                            xPercent: Number(e.target.value) || 0,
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
                            yPercent: Number(e.target.value) || 0,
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

                  <button
                    type="button"
                    onClick={handleAddDynamicText}
                    className="self-end pb-2 text-xs font-bold text-[#1D4B2C] hover:underline"
                  >
                    + Add dynamic text
                  </button>

                  <span className="self-end pb-2 text-[11px] text-gray-400">
                    Sample only
                  </span>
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