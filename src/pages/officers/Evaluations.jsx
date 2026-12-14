import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ClipboardCheck,
  Download,
  Edit3,
  Eye,
  FileText,
  ListChecks,
  Lock,
  MessageSquare,
  Plus,
  Search,
  Trash2,
  Unlock,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester'];
const REVIEWABLE_STATUSES = new Set(['published', 'completed']);
const EDITABLE_STATUSES = new Set(['completed', 'unpublished', 'published']);

const QUESTION_TYPES = [
  'Multiple Choice (Radio Button)',
  'Multiple Choice (Checkbox)',
  'Open Text',
];

const normEventKey = (id) => String(id ?? '').trim().toLowerCase();

const isChoiceQuestionType = (type = '', choiceMode = '') => {
  const lower = String(type || '').toLowerCase();
  const mode = String(choiceMode || '').toLowerCase();
  return (
    lower.includes('multiple choice') ||
    lower.includes('radio') ||
    lower.includes('checkbox') ||
    mode === 'radio' ||
    mode === 'checkbox'
  );
};

const isCheckboxQuestionType = (type = '', choiceMode = '') =>
  String(type || '').toLowerCase().includes('checkbox') ||
  String(choiceMode || '').toLowerCase() === 'checkbox';

const normalizeQuestionType = (rawType = '', choiceMode = '') => {
  const lower = String(rawType || '').trim().toLowerCase();
  const mode = String(choiceMode || '').trim().toLowerCase();
  if (lower.includes('checkbox') || mode === 'checkbox') {
    return 'Multiple Choice (Checkbox)';
  }
  if (lower.includes('radio') || lower.includes('multiple choice') || mode === 'radio') {
    return 'Multiple Choice (Radio Button)';
  }
  if (lower.includes('open') || lower.includes('text')) return 'Open Text';
  return rawType || 'Multiple Choice (Radio Button)';
};

const parseQuestionOptions = (q, fallback = ['Option 1', 'Option 2']) => {
  const raw = q?.options ?? q?.choices ?? q?.question_options;
  if (Array.isArray(raw)) {
    const cleaned = raw.map((opt) => String(opt ?? '').trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : fallback;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.map((opt) => String(opt ?? '').trim()).filter(Boolean);
        return cleaned.length > 0 ? cleaned : fallback;
      }
    } catch {
      const split = raw
        .split(/\r?\n|,/)
        .map((opt) => opt.trim())
        .filter(Boolean);
      return split.length > 0 ? split : fallback;
    }
  }
  return fallback;
};

const parseSelectedChoices = (answerText = '', isCheckbox = false) => {
  const raw = String(answerText ?? '').trim();
  if (!raw) return [];
  if (raw.startsWith('[') && raw.endsWith(']')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item).trim()).filter(Boolean);
      }
    } catch {
      // Fallback below
    }
  }
  if (!isCheckbox) return [raw];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
};

const normalizeSY = (sy = '') => String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();
const displaySY = (sy = '') =>
  normalizeSY(sy).includes('-') ? normalizeSY(sy).replace('-', ' – ') : normalizeSY(sy);
const normalizeSem = (sem = '') => {
  const s = String(sem || '').trim();
  return s.toLowerCase() === 'summer' ? '' : s;
};

function readSharedSchoolYears() {
  try {
    const raw = JSON.parse(localStorage.getItem(SHARED_SY_STORAGE_KEY) || '[]');
    const active = localStorage.getItem(SHARED_ACTIVE_SY_KEY) || '';
    return Array.from(
      new Set([...(Array.isArray(raw) ? raw : []), active].map(normalizeSY).filter(Boolean))
    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  } catch {
    return [];
  }
}

function inferTermFromDate(dateStr) {
  if (!dateStr) return { sy: '', sem: '' };
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    return {
      sy: month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`,
      sem: month >= 8 ? '1st Semester' : '2nd Semester',
    };
  }
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return { sy: '', sem: '' };
  const year = dt.getFullYear();
  const month = dt.getMonth() + 1;
  return {
    sy: month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`,
    sem: month >= 8 ? '1st Semester' : '2nd Semester',
  };
}

function resolveAssignedOfficerSchoolYear(profile) {
  if (!profile || typeof profile !== 'object') return '';

  const explicitSY = normalizeSY(
    profile.school_year ??
      profile.schoolYear ??
      profile.academic_year ??
      profile.assigned_school_year ??
      profile.officer_school_year ??
      profile.term_school_year ??
      ''
  );
  if (explicitSY) return explicitSY;

  return inferTermFromDate(profile.created_at || '').sy;
}

function matchesTerm(ev, selectedSY, selectedSem) {
  const targetSY = normalizeSY(selectedSY);
  const targetSem = normalizeSem(selectedSem).toLowerCase();
  if (!targetSY && !targetSem) return true;

  const fallback = inferTermFromDate(ev?.facility_clearances?.[0]?.event_date || ev?.created_at);
  const evSY = normalizeSY(ev?.school_year) || fallback.sy;
  const evSem = (normalizeSem(ev?.semester) || fallback.sem).toLowerCase();

  return (!targetSY || !evSY || evSY === targetSY) && (!targetSem || !evSem || evSem === targetSem);
}

const formatDate = (d, withTime = false) => {
  if (!d) return withTime ? '—' : 'TBD';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d);
  return dt.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
};

const statusBadgeClass = (status = '') => {
  switch (status.toLowerCase()) {
    case 'completed':
      return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]';
    case 'published':
      return 'bg-blue-50 text-blue-700 border border-blue-200';
    case 'unpublished':
      return 'bg-amber-50 text-amber-800 border border-amber-200';
    default:
      return 'bg-gray-100 text-gray-600 border border-gray-200';
  }
};

export default function OfficerEvaluations() {
  const { profile } = useAuth();
  const userPickedTermRef = useRef({ sy: false, sem: false });

  const assignedOfficerSY = useMemo(
    () => resolveAssignedOfficerSchoolYear(profile),
    [profile]
  );

  // Top-level navigation: 'events' (default list) | 'results' (single event drill-down) | 'questions'
  const [view, setView] = useState('events');
  // Sub-tab inside 'results' view: 'choices' | 'students' | 'comments'
  const [resultsTab, setResultsTab] = useState('choices');
  // Progressive toggle for Add Question form
  const [showAddQuestionForm, setShowAddQuestionForm] = useState(false);

  const [schoolYear, setSchoolYear] = useState(() =>
    resolveAssignedOfficerSchoolYear(profile)
  );
  const [semester, setSemester] = useState('');
  const [activeAcademicYear, setActiveAcademicYear] = useState('');
  const [hasActiveAcademicYear, setHasActiveAcademicYear] = useState(false);
  const [termsLoaded, setTermsLoaded] = useState(false);
  const [schoolYearOptions, setSchoolYearOptions] = useState(readSharedSchoolYears);
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);

  const [report, setReport] = useState({
    events: [],
    templates: [],
    questions: [],
    responses: [],
    attendanceLogs: [],
    individualSubmissionsByEvent: {},
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState({ type: '', text: '' });

  const [selectedEventId, setSelectedEventId] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [tableFilter, setTableFilter] = useState({ search: '', status: 'all' });
  const [respondentSearch, setRespondentSearch] = useState('');
  const [commentSearch, setCommentSearch] = useState('');

  const [editingEvent, setEditingEvent] = useState(null);
  const [manageTemplateId, setManageTemplateId] = useState('');
  const [newQuestion, setNewQuestion] = useState({
    text: '',
    type: 'Multiple Choice (Radio Button)',
    required: true,
    options: ['Option 1', 'Option 2'],
  });
  const [editingQuestion, setEditingQuestion] = useState(null);

  const departmentName = profile?.departments?.department_name || 'Department Workspace';
  const notify = (type, text) => setBanner({ type, text });

  useEffect(() => {
    if (assignedOfficerSY) {
      setSchoolYear(assignedOfficerSY);
    }
  }, [assignedOfficerSY]);

  const effectiveOfficerSY = useMemo(
    () => normalizeSY(assignedOfficerSY || schoolYear),
    [assignedOfficerSY, schoolYear]
  );

  const isSchoolYearActive = useMemo(() => {
    const cleanActiveSY = normalizeSY(activeAcademicYear);
    return Boolean(hasActiveAcademicYear && cleanActiveSY);
  }, [hasActiveAcademicYear, activeAcademicYear]);

  useEffect(() => {
    if (!isSchoolYearActive) {
      setEditingEvent(null);
      setEditingQuestion(null);
      setShowAddQuestionForm(false);
    }
  }, [isSchoolYearActive]);

  useEffect(() => {
    let active = true;
    callProxy('getAcademicTerms', { departmentId: profile?.department_id ?? 0 })
      .then((res) => {
        if (!active) return;
        const data = res?.data || res || {};
        const ayRows = Array.isArray(data.academicYears) ? data.academicYears : [];
        const activeAyRow =
          ayRows.find((r) => Boolean(r?.is_active) && !r?.closed_at) || null;

        const officerScopedSY = normalizeSY(
          assignedOfficerSY ||
            data.officerSchoolYear ||
            data.officer_school_year ||
            ''
        );

        const years = officerScopedSY
          ? [officerScopedSY]
          : (data.schoolYears || []).map(normalizeSY).filter(Boolean);
        const sems = (data.semesters || []).map(normalizeSem).filter(Boolean);

        const isTermActive =
          data?.termDeactivated !== true &&
          data?.hasActiveTerm !== false &&
          Boolean(
            activeAyRow ||
              data?.isActive === true ||
              data?.is_active === true ||
              (data?.hasActiveTerm === true &&
                (data.activeSchoolYear || data.active_school_year))
          );

        const resolvedActiveSY = isTermActive
          ? normalizeSY(
              activeAyRow?.school_year ||
                data.activeSchoolYear ||
                data.active_school_year ||
                ''
            )
          : '';

        const confirmedActive = Boolean(isTermActive && resolvedActiveSY);
        setHasActiveAcademicYear(confirmedActive);
        setActiveAcademicYear(confirmedActive ? resolvedActiveSY : '');

        if (officerScopedSY) {
          setSchoolYear(officerScopedSY);
          setSchoolYearOptions([officerScopedSY]);
        } else {
          setSchoolYearOptions((prev) =>
            Array.from(
              new Set([
                ...(confirmedActive && resolvedActiveSY ? [resolvedActiveSY] : []),
                ...years,
                ...prev,
                ...readSharedSchoolYears(),
              ])
            ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
          );
          if (!userPickedTermRef.current.sy && resolvedActiveSY) {
            setSchoolYear((prev) => prev || resolvedActiveSY);
          }
        }

        setSemesterOptions((prev) =>
          Array.from(new Set([...DEFAULT_SEMESTERS, ...prev, ...sems]))
        );

        if (confirmedActive && !userPickedTermRef.current.sem && data.activeSemester) {
          const cleanSem = normalizeSem(data.activeSemester);
          if (cleanSem) setSemester((prev) => prev || cleanSem);
        }
      })
      .catch(() => {
        if (!active) return;
        setHasActiveAcademicYear(false);
        setActiveAcademicYear('');
        if (assignedOfficerSY) {
          setSchoolYear(assignedOfficerSY);
          setSchoolYearOptions([assignedOfficerSY]);
        }
      })
      .finally(() => {
        if (active) setTermsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [profile?.department_id, assignedOfficerSY]);

  const loadReport = useCallback(async () => {
    if (!profile?.department_id) return;
    setLoading(true);
    try {
      const targetSY = normalizeSY(effectiveOfficerSY || schoolYear);
      const res = await callProxy('getOfficerEvaluationsReport', {
        departmentId: profile.department_id,
        schoolYear: targetSY || undefined,
        school_year: targetSY || undefined,
      });
      const data = res?.data ?? res ?? {};

      if (data?.hasActiveTerm === false || data?.termDeactivated === true) {
        setHasActiveAcademicYear(false);
        setActiveAcademicYear('');
      } else {
        const serverActiveSY = normalizeSY(
          data?.activeSchoolYear || data?.active_school_year || ''
        );
        if (serverActiveSY) {
          setHasActiveAcademicYear(true);
          setActiveAcademicYear(serverActiveSY);
        }
      }

      const lockedSY = normalizeSY(
        assignedOfficerSY ||
          data?.officerSchoolYear ||
          data?.officer_school_year ||
          ''
      );
      if (lockedSY) {
        setSchoolYear(lockedSY);
        setSchoolYearOptions([lockedSY]);
      }

      setReport({
        events: Array.isArray(data.events) ? data.events : [],
        templates: Array.isArray(data.templates) ? data.templates : [],
        questions: Array.isArray(data.questions) ? data.questions : [],
        responses: Array.isArray(data.responses) ? data.responses : [],
        attendanceLogs: Array.isArray(data.attendanceLogs) ? data.attendanceLogs : [],
        individualSubmissionsByEvent:
          data.individualSubmissionsByEvent && typeof data.individualSubmissionsByEvent === 'object'
            ? data.individualSubmissionsByEvent
            : {},
      });
    } catch (err) {
      notify('error', err?.message || 'Failed to load evaluation report.');
    } finally {
      setLoading(false);
    }
  }, [profile?.department_id, assignedOfficerSY, effectiveOfficerSY, schoolYear]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const templateMap = useMemo(
    () => new Map(report.templates.map((t) => [Number(t.template_id), t])),
    [report.templates]
  );

  // Normalized event_id -> Set of distinct respondents (with fallback to individualSubmissionsByEvent)
  const respondentCountByEvent = useMemo(() => {
    const map = new Map();
    report.responses.forEach((r) => {
      const key = normEventKey(r.event_id);
      if (!key) return;
      const respondentKey =
        r.student_id != null && String(r.student_id).trim() !== ''
          ? `stu_${String(r.student_id).trim()}`
          : `resp_${String(r.response_id ?? Math.random())}`;
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(respondentKey);
    });

    Object.entries(report.individualSubmissionsByEvent || {}).forEach(([evId, subs]) => {
      const key = normEventKey(evId);
      if (!key || !Array.isArray(subs)) return;
      if (!map.has(key)) map.set(key, new Set());
      subs.forEach((s, idx) => {
        const respondentKey =
          s?.studentId != null && String(s.studentId).trim() !== ''
            ? `stu_${String(s.studentId).trim()}`
            : `sub_${idx}`;
        map.get(key).add(respondentKey);
      });
    });

    return map;
  }, [report.responses, report.individualSubmissionsByEvent]);

  const activeFilterSY = normalizeSY(effectiveOfficerSY || schoolYear);

  const manageableEvents = useMemo(() => {
    const q = tableFilter.search.trim().toLowerCase();
    return report.events.filter((ev) => {
      const status = String(ev.event_status || 'Unpublished');
      const statusLower = status.toLowerCase();
      if (!EDITABLE_STATUSES.has(statusLower)) return false;
      if (!matchesTerm(ev, activeFilterSY, semester)) return false;
      if (tableFilter.status !== 'all' && statusLower !== tableFilter.status.toLowerCase()) return false;
      if (!q) return true;

      const tplName = templateMap.get(Number(ev.template_id))?.template_name || '';
      return (
        String(ev.event_id).toLowerCase().includes(q) ||
        String(ev.title).toLowerCase().includes(q) ||
        tplName.toLowerCase().includes(q)
      );
    });
  }, [report.events, activeFilterSY, semester, tableFilter, templateMap]);

  const activeEvent = useMemo(
    () => report.events.find((e) => normEventKey(e.event_id) === normEventKey(selectedEventId)) || null,
    [report.events, selectedEventId]
  );

  useEffect(() => {
    if (manageTemplateId && report.templates.some((t) => String(t.template_id) === String(manageTemplateId))) return;
    const fallbackId = activeEvent?.template_id ?? report.templates[0]?.template_id ?? '';
    setManageTemplateId(fallbackId !== '' ? String(fallbackId) : '');
  }, [activeEvent?.template_id, report.templates, manageTemplateId]);

  const eventResponses = useMemo(() => {
    const targetKey = normEventKey(selectedEventId);
    if (!targetKey) return [];
    return report.responses.filter((r) => normEventKey(r.event_id) === targetKey);
  }, [report.responses, selectedEventId]);

  // Include questions from activeEvent.template_id AND any questions actually answered in eventResponses
  const eventQuestions = useMemo(() => {
    const byId = new Map();
    const tplId = Number(activeEvent?.template_id || 0);

    if (tplId > 0) {
      report.questions
        .filter((q) => Number(q.template_id) === tplId)
        .forEach((q) => byId.set(Number(q.question_id), q));
    }

    const questionLookup = new Map(report.questions.map((q) => [Number(q.question_id), q]));
    eventResponses.forEach((r) => {
      const qId = Number(r.question_id);
      if (!qId || byId.has(qId)) return;
      const found = questionLookup.get(qId);
      if (found) {
        byId.set(qId, found);
      } else {
        byId.set(qId, {
          question_id: qId,
          template_id: tplId || null,
          question_text: `Question #${qId}`,
          question_type: 'Open Text',
          choice_mode: null,
          options: null,
          is_required: false,
        });
      }
    });

    return Array.from(byId.values()).sort((a, b) => Number(a.question_id) - Number(b.question_id));
  }, [report.questions, activeEvent?.template_id, eventResponses]);

  const metrics = useMemo(() => {
    const targetKey = normEventKey(selectedEventId);
    const attendees = new Set(
      report.attendanceLogs
        .filter((a) => normEventKey(a.event_id) === targetKey && (a.student_id != null || a.dwcc_id_number))
        .map((a) => (a.student_id != null ? `stu_${a.student_id}` : `id_${a.dwcc_id_number}`))
    ).size;
    const respondents = respondentCountByEvent.get(targetKey)?.size || 0;
    const rate = attendees > 0 ? Math.min(100, Math.round((respondents / attendees) * 100)) : 0;
    return { attendees, respondents, rate };
  }, [report.attendanceLogs, selectedEventId, respondentCountByEvent]);

  const questionAnalytics = useMemo(() => {
    return eventQuestions.map((q) => {
      const qResps = eventResponses.filter((r) => Number(r.question_id) === Number(q.question_id));
      const normalizedType = normalizeQuestionType(q.question_type, q.choice_mode);
      const isChoice = isChoiceQuestionType(q.question_type, q.choice_mode);

      if (isChoice) {
        const isCheckbox = isCheckboxQuestionType(q.question_type, q.choice_mode);
        const configuredOptions = parseQuestionOptions(q, []);
        const optionCounts = new Map(configuredOptions.map((opt) => [opt, 0]));
        let totalSelections = 0;

        qResps.forEach((r) => {
          const picked = parseSelectedChoices(r.answer_text, isCheckbox);
          picked.forEach((choice) => {
            optionCounts.set(choice, (optionCounts.get(choice) || 0) + 1);
            totalSelections += 1;
          });
        });

        return {
          ...q,
          normalizedType,
          isChoice: true,
          isCheckbox,
          optionBreakdown: Array.from(optionCounts.entries()).map(([label, count]) => ({
            label,
            count,
          })),
          respondentCount: qResps.length,
          totalSelections,
        };
      }

      return {
        ...q,
        normalizedType,
        isChoice: false,
        entries: qResps.map((r) => {
          const u = Array.isArray(r.users) ? r.users[0] : r.users;
          return {
            responseId: r.response_id,
            answerText: r.answer_text,
            submittedAt: r.submitted_at,
            studentName: u?.fullname?.trim() || `Student #${r.student_id}`,
            dwccId: u?.dwcc_id_number || '—',
          };
        }),
      };
    });
  }, [eventQuestions, eventResponses]);

  const individualSubmissions = useMemo(() => {
    const byStudent = new Map();
    eventResponses.forEach((r) => {
      const id = String(r.student_id ?? r.response_id);
      const u = Array.isArray(r.users) ? r.users[0] : r.users;
      if (!byStudent.has(id)) {
        byStudent.set(id, {
          studentId: r.student_id,
          studentName: u?.fullname?.trim() || `Student #${r.student_id}`,
          dwccId: u?.dwcc_id_number || '—',
          submittedAt: r.submitted_at || '',
          answers: new Map(),
        });
      }
      const entry = byStudent.get(id);
      if (r.submitted_at && (!entry.submittedAt || new Date(r.submitted_at) > new Date(entry.submittedAt))) {
        entry.submittedAt = r.submitted_at;
      }
      entry.answers.set(Number(r.question_id), r.answer_text);
    });

    const q = respondentSearch.trim().toLowerCase();
    return Array.from(byStudent.values())
      .filter(
        (s) =>
          !q ||
          s.studentName.toLowerCase().includes(q) ||
          s.dwccId.toLowerCase().includes(q) ||
          String(s.studentId).includes(q)
      )
      .sort((a, b) => a.studentName.localeCompare(b.studentName));
  }, [eventResponses, respondentSearch]);

  useEffect(() => {
    setSelectedStudentId((prev) =>
      individualSubmissions.some((s) => String(s.studentId) === prev)
        ? prev
        : String(individualSubmissions[0]?.studentId || '')
    );
  }, [individualSubmissions]);

  const activeSubmission =
    individualSubmissions.find((s) => String(s.studentId) === selectedStudentId) ||
    individualSubmissions[0] ||
    null;

  const handleOpenResults = (ev) => {
    setSelectedEventId(ev.event_id);
    setResultsTab('choices');
    setRespondentSearch('');
    setCommentSearch('');
    setView('results');
    notify('', '');
  };

  const handleBackToEvents = () => {
    setView('events');
    notify('', '');
  };

  const handleToggleLock = async () => {
    if (!isSchoolYearActive || !activeEvent || !profile?.user_id || busy) return;
    const nextUnlocked = !activeEvent.evaluation_unlocked;
    setBusy(true);
    notify('', '');
    try {
      const res = await callProxy('toggleEventEvaluations', {
        eventId: activeEvent.event_id,
        eventTitle: activeEvent.title,
        officerId: profile.user_id,
        unlock: nextUnlocked,
      });
      const data = res?.data ?? res ?? {};
      const resolved = typeof data.evaluationUnlocked === 'boolean' ? data.evaluationUnlocked : nextUnlocked;
      setReport((prev) => ({
        ...prev,
        events: prev.events.map((e) =>
          normEventKey(e.event_id) === normEventKey(activeEvent.event_id)
            ? { ...e, evaluation_unlocked: resolved }
            : e
        ),
      }));
      notify('success', `Evaluations ${resolved ? 'unlocked' : 'locked'} for "${activeEvent.title}".`);
    } catch (err) {
      notify('error', err?.message || 'Could not update evaluation lock state.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEventEdit = async (ev) => {
    if (!isSchoolYearActive || !editingEvent || !profile?.user_id || busy) return;
    const canUnlock = REVIEWABLE_STATUSES.has(String(ev.event_status || '').toLowerCase());
    const targetUnlocked = canUnlock ? Boolean(editingEvent.unlocked) : false;
    const targetTemplateId = editingEvent.templateId === '' ? null : Number(editingEvent.templateId);

    setBusy(true);
    notify('', '');
    try {
      await callProxy('updateEventEvaluation', {
        eventId: ev.event_id,
        templateId: targetTemplateId,
        evaluationUnlocked: targetUnlocked,
        officerId: profile.user_id,
      });
      setReport((prev) => ({
        ...prev,
        events: prev.events.map((item) =>
          normEventKey(item.event_id) === normEventKey(ev.event_id)
            ? { ...item, template_id: targetTemplateId, evaluation_unlocked: targetUnlocked }
            : item
        ),
      }));
      setEditingEvent(null);
      notify('success', `Updated evaluation settings for "${ev.title}".`);
    } catch (err) {
      notify('error', err?.message || 'Could not update evaluation event.');
    } finally {
      setBusy(false);
    }
  };

  const updateNewOption = (index, value) => {
    setNewQuestion((prev) => {
      const next = [...prev.options];
      next[index] = value;
      return { ...prev, options: next };
    });
  };

  const addNewOption = () => {
    if (!isSchoolYearActive) return;
    setNewQuestion((prev) => ({
      ...prev,
      options: [...prev.options, `Option ${prev.options.length + 1}`],
    }));
  };

  const removeNewOption = (index) => {
    if (!isSchoolYearActive) return;
    setNewQuestion((prev) => ({
      ...prev,
      options: prev.options.filter((_, idx) => idx !== index),
    }));
  };

  const updateEditOption = (index, value) => {
    setEditingQuestion((prev) => {
      if (!prev) return prev;
      const next = [...prev.options];
      next[index] = value;
      return { ...prev, options: next };
    });
  };

  const addEditOption = () => {
    if (!isSchoolYearActive) return;
    setEditingQuestion((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        options: [...prev.options, `Option ${prev.options.length + 1}`],
      };
    });
  };

  const removeEditOption = (index) => {
    if (!isSchoolYearActive) return;
    setEditingQuestion((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        options: prev.options.filter((_, idx) => idx !== index),
      };
    });
  };

  const handleAddQuestion = async (e) => {
    e.preventDefault();
    if (!isSchoolYearActive || !manageTemplateId || !newQuestion.text.trim() || busy) return;

    const isChoice = isChoiceQuestionType(newQuestion.type);
    const cleanedOptions = isChoice
      ? newQuestion.options.map((o) => o.trim()).filter(Boolean)
      : [];

    if (isChoice && cleanedOptions.length < 2) {
      notify('error', 'Please provide at least 2 options for a Multiple Choice question.');
      return;
    }

    const templateId = Number(manageTemplateId);
    const dbQuestionType = isChoice ? 'Multiple Choice' : 'Open Text';
    const dbChoiceMode = isChoice
      ? isCheckboxQuestionType(newQuestion.type)
        ? 'checkbox'
        : 'radio'
      : null;

    setBusy(true);
    notify('', '');
    try {
      const res = await callProxy('addEvaluationQuestion', {
        templateId,
        questionText: newQuestion.text.trim(),
        questionType: dbQuestionType,
        choiceMode: dbChoiceMode,
        isRequired: Boolean(newQuestion.required),
        options: isChoice ? cleanedOptions : null,
        officerId: profile?.user_id,
      });
      const created = res?.data?.question ?? res?.question ?? {
        question_id: Date.now(),
        template_id: templateId,
        question_text: newQuestion.text.trim(),
        question_type: dbQuestionType,
        choice_mode: dbChoiceMode,
        is_required: Boolean(newQuestion.required),
        options: isChoice ? cleanedOptions : null,
      };
      setReport((prev) => ({ ...prev, questions: [...prev.questions, created] }));
      setNewQuestion({
        text: '',
        type: 'Multiple Choice (Radio Button)',
        required: true,
        options: ['Option 1', 'Option 2'],
      });
      setShowAddQuestionForm(false);
      notify('success', 'Added evaluation question.');
    } catch (err) {
      notify('error', err?.message || 'Could not add evaluation question.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveQuestionEdit = async () => {
    if (!isSchoolYearActive || !editingQuestion || !editingQuestion.text.trim() || busy) return;

    const isChoice = isChoiceQuestionType(editingQuestion.type);
    const cleanedOptions = isChoice
      ? editingQuestion.options.map((o) => o.trim()).filter(Boolean)
      : [];

    if (isChoice && cleanedOptions.length < 2) {
      notify('error', 'Please provide at least 2 options for a Multiple Choice question.');
      return;
    }

    const dbQuestionType = isChoice ? 'Multiple Choice' : 'Open Text';
    const dbChoiceMode = isChoice
      ? isCheckboxQuestionType(editingQuestion.type)
        ? 'checkbox'
        : 'radio'
      : null;

    setBusy(true);
    notify('', '');
    try {
      await callProxy('updateEvaluationQuestion', {
        questionId: editingQuestion.question_id,
        templateId: editingQuestion.template_id,
        questionText: editingQuestion.text.trim(),
        questionType: dbQuestionType,
        choiceMode: dbChoiceMode,
        isRequired: Boolean(editingQuestion.required),
        options: isChoice ? cleanedOptions : null,
        officerId: profile?.user_id,
      });
      setReport((prev) => ({
        ...prev,
        questions: prev.questions.map((q) =>
          q.question_id === editingQuestion.question_id
            ? {
                ...q,
                question_text: editingQuestion.text.trim(),
                question_type: dbQuestionType,
                choice_mode: dbChoiceMode,
                is_required: Boolean(editingQuestion.required),
                options: isChoice ? cleanedOptions : null,
              }
            : q
        ),
      }));
      setEditingQuestion(null);
      notify('success', 'Updated evaluation question.');
    } catch (err) {
      notify('error', err?.message || 'Could not update evaluation question.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteQuestion = async (q) => {
    if (!isSchoolYearActive || busy) return;
    setBusy(true);
    notify('', '');
    try {
      await callProxy('deleteEvaluationQuestion', {
        questionId: q.question_id,
        templateId: q.template_id,
        officerId: profile?.user_id,
      });
      setReport((prev) => ({
        ...prev,
        questions: prev.questions.filter((item) => item.question_id !== q.question_id),
      }));
      if (editingQuestion?.question_id === q.question_id) setEditingQuestion(null);
      notify('success', 'Deleted evaluation question.');
    } catch (err) {
      notify('error', err?.message || 'Could not delete evaluation question.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCSV = () => {
    if (!activeEvent || !eventResponses.length) return;
    const qMap = new Map(eventQuestions.map((q) => [Number(q.question_id), q.question_text]));
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['Event ID', 'Event Title', 'Student ID', 'Student Name', 'Question', 'Response', 'Submitted At'].join(','),
      ...eventResponses.map((r) => {
        const u = Array.isArray(r.users) ? r.users[0] : r.users;
        return [
          activeEvent.event_id,
          esc(activeEvent.title),
          u?.dwcc_id_number || r.student_id,
          esc(u?.fullname),
          esc(qMap.get(Number(r.question_id))),
          esc(r.answer_text),
          r.submitted_at || '',
        ].join(',');
      }),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    Object.assign(document.createElement('a'), {
      href: url,
      download: `${activeEvent.event_id}-evaluations.csv`,
    }).click();
    URL.revokeObjectURL(url);
  };

  const managedQuestions = useMemo(
    () => report.questions.filter((q) => String(q.template_id) === String(manageTemplateId)),
    [report.questions, manageTemplateId]
  );

  const choiceQuestions = useMemo(() => questionAnalytics.filter((q) => q.isChoice), [questionAnalytics]);
  const openTextQuestions = useMemo(() => questionAnalytics.filter((q) => !q.isChoice), [questionAnalytics]);

  const headerSelectors = (
    <div className="flex items-center gap-5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-3.5 py-1.5">
      <div>
        <label htmlFor="eval-sy" className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400">
          Academic Year
        </label>
        {effectiveOfficerSY ? (
          <div
            id="eval-sy"
            className="text-xs font-bold text-gray-900 mt-1 pr-2 flex items-center gap-1.5"
          >
            <span>{displaySY(effectiveOfficerSY)}</span>
            {isSchoolYearActive && effectiveOfficerSY === activeAcademicYear && (
              <span className="text-[10px] font-semibold text-[#1D4B2C]">(Active)</span>
            )}
          </div>
        ) : (
          <select
            id="eval-sy"
            value={normalizeSY(schoolYear)}
            onChange={(e) => {
              userPickedTermRef.current.sy = true;
              setSchoolYear(assignedOfficerSY || normalizeSY(e.target.value));
            }}
            className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
          >
            <option value="">All Academic Years</option>
            {schoolYearOptions.map((sy) => (
              <option key={sy} value={sy}>
                {displaySY(sy)}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="h-6 w-px bg-[#C6DFCF]" />
      <div>
        <label htmlFor="eval-sem" className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400">
          Semester
        </label>
        <select
          id="eval-sem"
          value={semester}
          onChange={(e) => {
            userPickedTermRef.current.sem = true;
            setSemester(normalizeSem(e.target.value));
          }}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
        >
          <option value="">All Semesters</option>
          {semesterOptions.map((sem) => (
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
          <div>
            <p className="inline-flex items-center gap-2 text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
              <span className="h-2 w-2 rounded-full bg-[#1D4B2C]" />
              {departmentName}
            </p>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
              {view === 'results' && activeEvent ? activeEvent.title : 'Post-Event Evaluations'}
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              {view === 'results' && activeEvent
                ? `${activeEvent.event_id} · ${activeEvent.event_status} · ${
                    templateMap.get(Number(activeEvent.template_id))?.template_name || 'No Template'
                  }`
                : 'Select an event to inspect results, or manage evaluation templates and questions.'}
            </p>
          </div>

          {view === 'results' && activeEvent && (
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleToggleLock}
                disabled={!isSchoolYearActive || busy}
                title={
                  !isSchoolYearActive
                    ? 'Actions are disabled because the school year is not active'
                    : activeEvent.evaluation_unlocked
                    ? 'Lock student evaluations'
                    : 'Unlock student evaluations'
                }
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold border transition-colors disabled:opacity-40 disabled:pointer-events-none disabled:cursor-not-allowed cursor-pointer ${
                  activeEvent.evaluation_unlocked
                    ? 'border-[#1D4B2C] bg-[#1D4B2C] text-white hover:bg-[#153921]'
                    : 'border-[#C6DFCF] bg-[#F2F7F4] text-[#1D4B2C] hover:bg-[#E1EFE6]'
                }`}
              >
                {activeEvent.evaluation_unlocked ? (
                  <Lock className="w-3.5 h-3.5" />
                ) : (
                  <Unlock className="w-3.5 h-3.5" />
                )}
                <span>{activeEvent.evaluation_unlocked ? 'Lock Evaluation' : 'Unlock Evaluation'}</span>
              </button>

              <button
                type="button"
                onClick={handleExportCSV}
                disabled={!eventResponses.length}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#1D4B2C] text-xs font-bold text-gray-800 hover:text-[#1D4B2C] disabled:opacity-45 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#1D4B2C]" />
                <span>Export CSV</span>
              </button>
            </div>
          )}
        </div>

        {termsLoaded && !isSchoolYearActive && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-900 font-medium flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <span>
              Actions are disabled because the school year is not active. You can still view evaluation events, inspect
              results, and export responses.
            </span>
          </div>
        )}

        {/* TOP NAVIGATION BAR */}
        <div className="flex items-center justify-between gap-2 border-b border-gray-200 pb-2">
          <div className="flex items-center gap-2">
            {view === 'results' ? (
              <button
                type="button"
                onClick={handleBackToEvents}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-white text-gray-700 hover:bg-[#F7FAF8] hover:text-[#1D4B2C] border border-gray-200 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Events</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setView('events');
                    notify('', '');
                  }}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                    view === 'events'
                      ? 'bg-[#1D4B2C] text-white'
                      : 'bg-white text-gray-600 hover:bg-[#F7FAF8] hover:text-[#1D4B2C] border border-gray-200/80'
                  }`}
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  <span>Evaluation Events</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setView('questions');
                    notify('', '');
                  }}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                    view === 'questions'
                      ? 'bg-[#1D4B2C] text-white'
                      : 'bg-white text-gray-600 hover:bg-[#F7FAF8] hover:text-[#1D4B2C] border border-gray-200/80'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Manage Questions</span>
                </button>
              </>
            )}
          </div>
        </div>

        {banner.text && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-semibold ${
              banner.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-[#F2F7F4] border-[#DCE8E0] text-[#1D4B2C]'
            }`}
          >
            {banner.text}
          </div>
        )}

        {/* =====================================================================
            VIEW 1: MANAGE QUESTIONS
           ===================================================================== */}
        {view === 'questions' && (
          <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-gray-100">
              <div>
                <h2 className="text-base font-bold text-gray-900">Evaluation Template Questions</h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Configure Multiple Choice (Radio Button or Checkbox) and Open Text questions.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  value={manageTemplateId}
                  onChange={(e) => {
                    setManageTemplateId(e.target.value);
                    setEditingQuestion(null);
                  }}
                  className="w-full sm:w-64 h-9 px-3 rounded-xl border border-gray-200 bg-[#FAFDFB] text-xs font-bold text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                >
                  {report.templates.length === 0 ? (
                    <option value="">No templates available</option>
                  ) : (
                    report.templates.map((t) => (
                      <option key={t.template_id} value={t.template_id}>
                        {t.template_name}
                      </option>
                    ))
                  )}
                </select>

                <button
                  type="button"
                  disabled={!isSchoolYearActive || !manageTemplateId}
                  title={
                    !isSchoolYearActive
                      ? 'Actions are disabled because the school year is not active'
                      : 'Add a new question to this template'
                  }
                  onClick={() => setShowAddQuestionForm((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-bold disabled:opacity-40 disabled:pointer-events-none disabled:cursor-not-allowed cursor-pointer"
                >
                  {showAddQuestionForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>{showAddQuestionForm ? 'Close Form' : 'Add Question'}</span>
                </button>
              </div>
            </div>

            {/* Collapsible Add Question Form */}
            {isSchoolYearActive && showAddQuestionForm && (
              <form
                onSubmit={handleAddQuestion}
                className="rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] p-4 space-y-4"
              >
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="md:col-span-6">
                    <label className="block text-[11px] font-semibold text-gray-700 mb-1">Question Prompt</label>
                    <input
                      type="text"
                      required
                      value={newQuestion.text}
                      onChange={(e) => setNewQuestion((p) => ({ ...p, text: e.target.value }))}
                      placeholder="e.g., Which part of the event did you find most helpful?"
                      className="w-full h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs focus:outline-none focus:border-[#1D4B2C]"
                    />
                  </div>
                  <div className="md:col-span-4">
                    <label className="block text-[11px] font-semibold text-gray-700 mb-1">Question Type</label>
                    <select
                      value={newQuestion.type}
                      onChange={(e) => {
                        const nextType = e.target.value;
                        setNewQuestion((p) => ({
                          ...p,
                          type: nextType,
                          options:
                            isChoiceQuestionType(nextType) && p.options.length < 2
                              ? ['Option 1', 'Option 2']
                              : p.options,
                        }));
                      }}
                      className="w-full h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs"
                    >
                      {QUESTION_TYPES.map((qt) => (
                        <option key={qt} value={qt}>
                          {qt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="md:col-span-2 flex items-center justify-between gap-2 pb-1">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newQuestion.required}
                        onChange={(e) => setNewQuestion((p) => ({ ...p, required: e.target.checked }))}
                        className="rounded border-gray-300 text-[#1D4B2C]"
                      />
                      <span>Required</span>
                    </label>
                  </div>
                </div>

                {newQuestion.type === 'Open Text' && (
                  <div className="rounded-lg border border-gray-200/80 bg-white px-3.5 py-2 text-[11px] text-gray-500 italic">
                    Respondents will see a free-form text box to type their answer.
                  </div>
                )}

                {isChoiceQuestionType(newQuestion.type) && (
                  <div className="rounded-xl border border-gray-200 bg-white p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-gray-700">
                        Choices (
                        {isCheckboxQuestionType(newQuestion.type)
                          ? 'Checkboxes — multiple selections allowed'
                          : 'Radio Buttons — single selection'}
                        )
                      </span>
                      <button
                        type="button"
                        disabled={!isSchoolYearActive}
                        onClick={addNewOption}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[#1D4B2C] hover:underline disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add Option</span>
                      </button>
                    </div>
                    <div className="space-y-2">
                      {newQuestion.options.map((opt, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <span
                            className={`h-3.5 w-3.5 shrink-0 border border-gray-400 ${
                              isCheckboxQuestionType(newQuestion.type) ? 'rounded-xs' : 'rounded-full'
                            }`}
                          />
                          <input
                            type="text"
                            value={opt}
                            onChange={(e) => updateNewOption(idx, e.target.value)}
                            placeholder={`Option ${idx + 1}`}
                            className="flex-1 h-8 px-2.5 rounded-lg border border-gray-200 bg-[#FAFDFB] text-xs focus:outline-none focus:border-[#1D4B2C]"
                          />
                          {newQuestion.options.length > 2 && (
                            <button
                              type="button"
                              disabled={!isSchoolYearActive}
                              onClick={() => removeNewOption(idx)}
                              className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                              title="Remove option"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={!isSchoolYearActive || !newQuestion.text.trim() || busy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-bold disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Save Question</span>
                  </button>
                </div>
              </form>
            )}

            {managedQuestions.length === 0 ? (
              <p className="text-xs text-gray-400 py-8 text-center">
                No questions in this template yet. Click &ldquo;Add Question&rdquo; above to create one.
              </p>
            ) : (
              <div className="space-y-2.5">
                {managedQuestions.map((q, idx) => {
                  const isEditing = editingQuestion?.question_id === q.question_id;
                  const normalizedType = normalizeQuestionType(q.question_type, q.choice_mode);
                  const existingOptions = isChoiceQuestionType(q.question_type, q.choice_mode)
                    ? parseQuestionOptions(q)
                    : [];

                  return (
                    <div key={q.question_id} className="rounded-xl border border-gray-200/90 bg-[#FAFDFB] p-4">
                      {isEditing ? (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                            <input
                              type="text"
                              value={editingQuestion.text}
                              onChange={(e) => setEditingQuestion((p) => ({ ...p, text: e.target.value }))}
                              placeholder="Question prompt"
                              className="md:col-span-6 h-9 px-3 rounded-lg border border-[#1D4B2C] bg-white text-xs"
                            />
                            <select
                              value={editingQuestion.type}
                              onChange={(e) => {
                                const nextType = e.target.value;
                                setEditingQuestion((p) => ({
                                  ...p,
                                  type: nextType,
                                  options:
                                    isChoiceQuestionType(nextType) && p.options.length < 2
                                      ? ['Option 1', 'Option 2']
                                      : p.options,
                                }));
                              }}
                              className="md:col-span-4 h-9 px-3 rounded-lg border border-gray-200 bg-white text-xs"
                            >
                              {QUESTION_TYPES.map((qt) => (
                                <option key={qt} value={qt}>
                                  {qt}
                                </option>
                              ))}
                            </select>
                            <div className="md:col-span-2 flex items-center justify-end gap-2">
                              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700 mr-auto cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editingQuestion.required}
                                  onChange={(e) =>
                                    setEditingQuestion((p) => ({ ...p, required: e.target.checked }))
                                  }
                                />
                                <span>Required</span>
                              </label>
                            </div>
                          </div>

                          {editingQuestion.type === 'Open Text' && (
                            <div className="rounded-lg border border-gray-200/80 bg-white px-3.5 py-2 text-[11px] text-gray-500 italic">
                              Free-form open text response field.
                            </div>
                          )}

                          {isChoiceQuestionType(editingQuestion.type) && (
                            <div className="rounded-xl border border-gray-200 bg-white p-3.5 space-y-2.5">
                              <div className="flex items-center justify-between">
                                <span className="text-[11px] font-bold text-gray-700">
                                  Choices (
                                  {isCheckboxQuestionType(editingQuestion.type)
                                    ? 'Checkbox — multiple selections'
                                    : 'Radio Button — single selection'}
                                  )
                                </span>
                                <button
                                  type="button"
                                  disabled={!isSchoolYearActive}
                                  onClick={addEditOption}
                                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#1D4B2C] hover:underline disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>Add Option</span>
                                </button>
                              </div>
                              <div className="space-y-2">
                                {editingQuestion.options.map((opt, oIdx) => (
                                  <div key={oIdx} className="flex items-center gap-2">
                                    <span
                                      className={`h-3.5 w-3.5 shrink-0 border border-gray-400 ${
                                        isCheckboxQuestionType(editingQuestion.type)
                                          ? 'rounded-xs'
                                          : 'rounded-full'
                                      }`}
                                    />
                                    <input
                                      type="text"
                                      value={opt}
                                      onChange={(e) => updateEditOption(oIdx, e.target.value)}
                                      placeholder={`Option ${oIdx + 1}`}
                                      className="flex-1 h-8 px-2.5 rounded-lg border border-gray-200 bg-[#FAFDFB] text-xs focus:outline-none focus:border-[#1D4B2C]"
                                    />
                                    {editingQuestion.options.length > 2 && (
                                      <button
                                        type="button"
                                        disabled={!isSchoolYearActive}
                                        onClick={() => removeEditOption(oIdx)}
                                        className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                                        title="Remove option"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={handleSaveQuestionEdit}
                              disabled={!isSchoolYearActive || busy || !editingQuestion.text.trim()}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#1D4B2C] text-white text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingQuestion(null)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-700 text-xs font-semibold cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Cancel</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-bold text-gray-900">
                                {idx + 1}. {q.question_text}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#E1EFE6] text-[#1D4B2C]">
                                {normalizedType}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-gray-100 text-gray-600">
                                {q.is_required ? 'Required' : 'Optional'}
                              </span>
                            </div>

                            {existingOptions.length > 0 && (
                              <div className="flex flex-wrap items-center gap-2 pl-4 pt-0.5">
                                {existingOptions.map((opt, oIdx) => (
                                  <span
                                    key={oIdx}
                                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-gray-200 bg-white text-[11px] text-gray-700"
                                  >
                                    <span
                                      className={`h-2.5 w-2.5 border border-gray-400 inline-block ${
                                        isCheckboxQuestionType(q.question_type, q.choice_mode)
                                          ? 'rounded-xs'
                                          : 'rounded-full'
                                      }`}
                                    />
                                    {opt}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={!isSchoolYearActive}
                              title={
                                !isSchoolYearActive
                                  ? 'Actions are disabled because the school year is not active'
                                  : 'Edit question'
                              }
                              onClick={() =>
                                setEditingQuestion({
                                  question_id: q.question_id,
                                  template_id: q.template_id,
                                  text: q.question_text,
                                  type: normalizedType,
                                  required: Boolean(q.is_required),
                                  options: parseQuestionOptions(q),
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#C5D9CE] bg-white hover:bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold disabled:opacity-40 disabled:pointer-events-none disabled:cursor-not-allowed cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteQuestion(q)}
                              disabled={!isSchoolYearActive || busy}
                              title={
                                !isSchoolYearActive
                                  ? 'Actions are disabled because the school year is not active'
                                  : 'Delete question'
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-700 text-[11px] font-semibold disabled:opacity-40 disabled:pointer-events-none disabled:cursor-not-allowed cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* =====================================================================
            VIEW 2: DEFAULT EVENTS TABLE
           ===================================================================== */}
        {view === 'events' && (
          <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-gray-100">
              <div>
                <h2 className="text-base font-bold text-gray-900">
                  Department Evaluation Events ({manageableEvents.length})
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Configure evaluation templates or click <span className="font-semibold text-gray-700">Results</span> on a Published or Completed event to view analytics.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-56">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={tableFilter.search}
                    onChange={(e) => setTableFilter((p) => ({ ...p, search: e.target.value }))}
                    placeholder="Search event or template..."
                    className="w-full h-9 pl-8 pr-3 rounded-xl border border-gray-200 bg-[#FAFDFB] text-xs focus:outline-none focus:border-[#1D4B2C]"
                  />
                </div>
                <select
                  value={tableFilter.status}
                  onChange={(e) => setTableFilter((p) => ({ ...p, status: e.target.value }))}
                  className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700"
                >
                  <option value="all">All Statuses</option>
                  <option value="Completed">Completed</option>
                  <option value="Published">Published</option>
                  <option value="Unpublished">Unpublished</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto border border-gray-200/90 rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                    <th className="py-3 px-3">Event ID</th>
                    <th className="py-3 px-3">Event Title</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3">Template</th>
                    <th className="py-3 px-3">Gate</th>
                    <th className="py-3 px-3 text-right">Responses</th>
                    <th className="py-3 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-gray-400">
                        Loading events...
                      </td>
                    </tr>
                  ) : manageableEvents.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-gray-400">
                        No events found for the selected term.
                      </td>
                    </tr>
                  ) : (
                    manageableEvents.map((ev) => {
                      const status = String(ev.event_status || 'Unpublished');
                      const canInspect = REVIEWABLE_STATUSES.has(status.toLowerCase());
                      const isEditing = isSchoolYearActive && editingEvent?.event_id === ev.event_id;
                      const tpl = templateMap.get(Number(ev.template_id));
                      const respCount = respondentCountByEvent.get(normEventKey(ev.event_id))?.size || 0;

                      return (
                        <tr key={ev.event_id} className="hover:bg-[#F2F7F4] transition-colors">
                          <td className="py-3 px-3 font-mono text-[10.5px] font-semibold text-[#1D4B2C]">
                            {ev.event_id}
                          </td>
                          <td className="py-3 px-3 font-bold text-gray-900">{ev.title}</td>
                          <td className="py-3 px-3">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold ${statusBadgeClass(
                                status
                              )}`}
                            >
                              {status}
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            {isEditing ? (
                              <select
                                value={editingEvent.templateId}
                                onChange={(e) =>
                                  setEditingEvent((p) => ({ ...p, templateId: e.target.value }))
                                }
                                className="h-8 px-2.5 rounded-lg border border-[#1D4B2C] bg-white text-xs"
                              >
                                <option value="">No Template</option>
                                {report.templates.map((t) => (
                                  <option key={t.template_id} value={t.template_id}>
                                    {t.template_name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="text-gray-700 font-medium">
                                {tpl?.template_name || 'No Template Assigned'}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            {isEditing && canInspect ? (
                              <button
                                type="button"
                                disabled={!isSchoolYearActive}
                                onClick={() => setEditingEvent((p) => ({ ...p, unlocked: !p.unlocked }))}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border disabled:opacity-40 disabled:pointer-events-none cursor-pointer ${
                                  editingEvent.unlocked
                                    ? 'bg-[#E1EFE6] text-[#1D4B2C] border-[#C5D9CE]'
                                    : 'bg-gray-100 text-gray-700 border-gray-200'
                                }`}
                              >
                                {editingEvent.unlocked ? (
                                  <Unlock className="w-3 h-3" />
                                ) : (
                                  <Lock className="w-3 h-3" />
                                )}
                                <span>{editingEvent.unlocked ? 'Unlocked' : 'Locked'}</span>
                              </button>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold ${
                                  ev.evaluation_unlocked
                                    ? 'bg-[#E1EFE6] text-[#1D4B2C]'
                                    : 'bg-gray-100 text-gray-600'
                                }`}
                              >
                                {ev.evaluation_unlocked ? (
                                  <Unlock className="w-3 h-3" />
                                ) : (
                                  <Lock className="w-3 h-3" />
                                )}
                                <span>{ev.evaluation_unlocked ? 'Unlocked' : 'Locked'}</span>
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums font-bold text-gray-900">
                            {respCount}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {isEditing ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleSaveEventEdit(ev)}
                                    disabled={!isSchoolYearActive || busy}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1D4B2C] text-white text-[11px] font-semibold disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    <span>Save</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingEvent(null)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-700 text-[11px] font-semibold cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                    <span>Cancel</span>
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={!isSchoolYearActive}
                                    title={
                                      !isSchoolYearActive
                                        ? 'Actions are disabled because the school year is not active'
                                        : 'Edit evaluation settings'
                                    }
                                    onClick={() =>
                                      setEditingEvent({
                                        event_id: ev.event_id,
                                        templateId: ev.template_id != null ? String(ev.template_id) : '',
                                        unlocked: Boolean(ev.evaluation_unlocked),
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#C5D9CE] bg-[#F7FAF8] hover:bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold disabled:opacity-40 disabled:pointer-events-none disabled:cursor-not-allowed cursor-pointer"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                    <span>Edit</span>
                                  </button>
                                  {canInspect && (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenResults(ev)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1D4B2C] hover:bg-[#153921] text-white text-[11px] font-semibold cursor-pointer"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                      <span>Results</span>
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* =====================================================================
            VIEW 3: SINGLE EVENT RESULTS
           ===================================================================== */}
        {view === 'results' && activeEvent && (
          <div className="space-y-6">
            {/* KPI SUMMARY STRIP */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-gray-600">
                  <span>Evaluations Submitted</span>
                  <Users className="w-4 h-4 text-[#1D4B2C]" />
                </div>
                <p className="text-3xl font-extrabold text-gray-900 tabular-nums">
                  {metrics.respondents.toLocaleString()}
                </p>
                <p className="text-xs text-gray-400">
                  out of {metrics.attendees.toLocaleString()} verified attendees
                </p>
              </div>

              <div className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-gray-600">
                  <span>Completion Rate</span>
                  <ClipboardCheck className="w-4 h-4 text-[#1D4B2C]" />
                </div>
                <p className="text-3xl font-extrabold text-[#1D4B2C] tabular-nums">{metrics.rate}%</p>
                <div className="w-full h-1.5 rounded-full bg-gray-100 overflow-hidden">
                  <div className="h-full rounded-full bg-[#1D4B2C]" style={{ width: `${metrics.rate}%` }} />
                </div>
              </div>

              <div className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-gray-600">
                  <span>Form Questions</span>
                  <FileText className="w-4 h-4 text-[#1D4B2C]" />
                </div>
                <p className="text-3xl font-extrabold text-gray-900 tabular-nums">{eventQuestions.length}</p>
                <p className="text-xs text-gray-400">
                  {templateMap.get(Number(activeEvent.template_id))?.template_name || 'Attached Evaluation Form'}
                </p>
              </div>
            </div>

            {/* SUB-TABS FOR RESULTS SECTIONS */}
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: 'choices', label: `Choice Breakdown (${choiceQuestions.length})`, icon: ListChecks },
                { id: 'students', label: `Student Answers (${metrics.respondents})`, icon: UserCheck },
                { id: 'comments', label: `Open Comments (${openTextQuestions.length})`, icon: MessageSquare },
              ].map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setResultsTab(id)}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                    resultsTab === id
                      ? 'bg-[#1D4B2C] text-white'
                      : 'bg-white text-gray-600 hover:bg-[#F7FAF8] hover:text-[#1D4B2C] border border-gray-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {/* SUB-TAB A: MULTIPLE CHOICE BREAKDOWN */}
            {resultsTab === 'choices' && (
              <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
                {choiceQuestions.length === 0 ? (
                  <p className="text-xs text-gray-400 py-8 text-center">
                    No multiple choice questions configured for this event.
                  </p>
                ) : (
                  <div className="space-y-5 divide-y divide-gray-100">
                    {choiceQuestions.map((q, idx) => (
                      <div key={q.question_id} className={idx === 0 ? 'space-y-3' : 'pt-5 space-y-3'}>
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <p className="text-xs font-bold text-gray-900">
                            {idx + 1}. {q.question_text}
                          </p>
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F2F7F4] border border-[#DCE8E0] text-[#1D4B2C] text-xs font-bold tabular-nums">
                            {q.normalizedType} · {q.respondentCount}{' '}
                            {q.respondentCount === 1 ? 'response' : 'responses'}
                          </span>
                        </div>

                        <div className="space-y-2">
                          {q.optionBreakdown.length === 0 ? (
                            <p className="text-xs text-gray-400">No choice responses recorded yet.</p>
                          ) : (
                            q.optionBreakdown.map(({ label, count }) => {
                              const denom = q.respondentCount || 0;
                              const pct = denom > 0 ? Math.min(100, Math.round((count / denom) * 100)) : 0;
                              return (
                                <div
                                  key={label}
                                  className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-3 space-y-1.5 tabular-nums"
                                >
                                  <div className="flex items-center justify-between text-xs">
                                    <span className="font-semibold text-gray-800">{label}</span>
                                    <span className="text-gray-600 font-bold">
                                      {count} ({pct}%)
                                    </span>
                                  </div>
                                  <div className="w-full h-1.5 rounded-full bg-gray-200/70 overflow-hidden">
                                    <div className="h-full bg-[#1D4B2C]" style={{ width: `${pct}%` }} />
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* SUB-TAB B: INDIVIDUAL STUDENT ANSWERS */}
            {resultsTab === 'students' && (
              <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-gray-100">
                  <div>
                    <h2 className="text-base font-bold text-gray-900">Individual Student Answers</h2>
                    <p className="text-xs text-gray-500 mt-0.5">
                      Inspect each student&apos;s submitted answer sheet.
                    </p>
                  </div>
                  <div className="relative w-full md:w-64">
                    <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={respondentSearch}
                      onChange={(e) => setRespondentSearch(e.target.value)}
                      placeholder="Search student name or ID..."
                      className="w-full pl-8 pr-3 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] text-xs focus:outline-none focus:border-[#1D4B2C]"
                    />
                  </div>
                </div>

                {individualSubmissions.length === 0 ? (
                  <p className="text-xs text-gray-400 py-8 text-center">No student submissions found.</p>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                    <div className="lg:col-span-4 space-y-2 max-h-[460px] overflow-y-auto pr-1">
                      {individualSubmissions.map((sub) => {
                        const active = String(activeSubmission?.studentId) === String(sub.studentId);
                        return (
                          <button
                            key={sub.studentId}
                            type="button"
                            onClick={() => setSelectedStudentId(String(sub.studentId))}
                            className={`w-full text-left rounded-xl border p-3.5 cursor-pointer ${
                              active
                                ? 'border-[#1D4B2C] bg-[#F2F7F4]'
                                : 'border-gray-200/80 bg-[#FAFDFB] hover:bg-[#F7FAF8]'
                            }`}
                          >
                            <p className="text-xs font-bold text-gray-900 truncate">{sub.studentName}</p>
                            <div className="flex items-center justify-between text-[11px] text-gray-500 mt-1">
                              <span className="font-mono">{sub.dwccId}</span>
                              <span>{formatDate(sub.submittedAt)}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="lg:col-span-8 rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-4 sm:p-5 space-y-3">
                      {activeSubmission && (
                        <>
                          <div className="flex items-center justify-between pb-3 border-b border-gray-200/70">
                            <div className="flex items-center gap-2.5">
                              <UserCheck className="w-4 h-4 text-[#1D4B2C]" />
                              <div>
                                <h3 className="text-sm font-bold text-gray-900">{activeSubmission.studentName}</h3>
                                <p className="text-[11px] text-gray-500 font-mono">
                                  ID: {activeSubmission.dwccId} · {formatDate(activeSubmission.submittedAt, true)}
                                </p>
                              </div>
                            </div>
                          </div>

                          {eventQuestions.map((q, idx) => {
                            const answer = activeSubmission.answers.get(Number(q.question_id));
                            return (
                              <div key={q.question_id} className="rounded-xl border border-gray-200/70 bg-white p-3.5 space-y-1">
                                <p className="text-xs font-bold text-gray-800">
                                  {idx + 1}. {q.question_text}
                                </p>
                                <p className="text-xs text-gray-700">
                                  {answer || 'No answer recorded.'}
                                </p>
                              </div>
                            );
                          })}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* SUB-TAB C: OPEN-ENDED COMMENTS */}
            {resultsTab === 'comments' && (
              <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-gray-100">
                  <h2 className="text-base font-bold text-gray-900">Student Comments &amp; Open-Ended Feedback</h2>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={commentSearch}
                      onChange={(e) => setCommentSearch(e.target.value)}
                      placeholder="Search comments..."
                      className="w-full pl-8 pr-3 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] text-xs focus:outline-none focus:border-[#1D4B2C]"
                    />
                  </div>
                </div>

                {openTextQuestions.length === 0 ? (
                  <p className="text-xs text-gray-400 py-8 text-center">No open-ended questions configured.</p>
                ) : (
                  <div className="space-y-6">
                    {openTextQuestions.map((q) => {
                      const needle = commentSearch.trim().toLowerCase();
                      const comments = q.entries.filter(
                        (e) =>
                          !needle ||
                          e.answerText.toLowerCase().includes(needle) ||
                          e.studentName.toLowerCase().includes(needle) ||
                          e.dwccId.toLowerCase().includes(needle)
                      );
                      return (
                        <div key={q.question_id} className="space-y-3">
                          <div className="flex items-center gap-2 text-xs font-bold text-gray-800">
                            <MessageSquare className="w-3.5 h-3.5 text-[#1D4B2C]" />
                            <span>{q.question_text}</span>
                          </div>
                          {comments.length === 0 ? (
                            <p className="text-xs text-gray-400 pl-5">No responses recorded yet.</p>
                          ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              {comments.map((c) => (
                                <div
                                  key={c.responseId}
                                  className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-4 space-y-2"
                                >
                                  <p className="text-xs text-gray-800">&ldquo;{c.answerText}&rdquo;</p>
                                  <div className="flex items-center justify-between text-[11px] text-gray-400 pt-2 border-t border-gray-100">
                                    <span className="font-semibold text-gray-600">
                                      {c.studentName} ({c.dwccId})
                                    </span>
                                    <span>{formatDate(c.submittedAt)}</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </SidebarLayout>
  );
}