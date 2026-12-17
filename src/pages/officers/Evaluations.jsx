import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Download,
  ListChecks,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const SEMESTER_OPTIONS = ['1st Semester', '2nd Semester'];
const ALLOWED_EVAL_REVIEW_STATUSES = new Set(['published', 'completed']);

const QUESTION_TYPES = [
  'Multiple Choice (Radio Button)',
  'Multiple Choice (Checkbox)',
  'Open Text',
];

function getInitials(name = '') {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'S';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function isSummerSemester(sem) {
  return String(sem || '').trim().toLowerCase().includes('summer');
}

function sanitizeSemester(sem) {
  const clean = String(sem || '').trim();
  if (!clean || isSummerSemester(clean)) return '';
  return clean;
}

const normalizeSchoolYear = (sy) =>
  String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();

const formatDisplaySchoolYear = (sy) => {
  const clean = normalizeSchoolYear(sy);
  const match = clean.match(/^(\d{4})-(\d{4})$/);
  return match ? `${match[1]} – ${match[2]}` : clean || 'Assigned Term';
};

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

function resolveAssignedOfficerSchoolYear(profile = {}) {
  const explicit = normalizeSchoolYear(
    profile?.school_year ??
      profile?.schoolYear ??
      profile?.academic_year ??
      profile?.assigned_school_year ??
      profile?.officer_school_year ??
      profile?.term_school_year ??
      ''
  );
  if (explicit) return explicit;
  return getSchoolYearFromDate(profile?.created_at || '');
}

function resolveSemesterFromRecord(rowSem, dateStr) {
  const explicit = sanitizeSemester(rowSem);
  if (explicit) return explicit;
  if (!dateStr) return '';
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const month = match
    ? Number(match[2])
    : (() => {
        const dt = new Date(dateStr);
        return Number.isNaN(dt.getTime()) ? 0 : dt.getMonth() + 1;
      })();
  if (month >= 8 && month <= 12) return '1st Semester';
  if (month >= 1 && month <= 7) return '2nd Semester';
  return '';
}

function formatDateDisplay(dateStr, fallback = 'TBA') {
  if (!dateStr) return fallback;
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return String(dateStr);
  return dt.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatDateTimeDisplay(dateStr, fallback = '—') {
  if (!dateStr) return fallback;
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return String(dateStr);
  return dt.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function matchesSelectedTerm(ev, selectedSY, selectedSem) {
  const targetSY = normalizeSchoolYear(selectedSY);
  const targetSem = sanitizeSemester(selectedSem).toLowerCase();
  if (!targetSY && !targetSem) return true;

  const anchorDate =
    ev?.facility_clearances?.[0]?.event_date || ev?.created_at || '';
  const cleanSY =
    normalizeSchoolYear(ev?.school_year || '') ||
    getSchoolYearFromDate(anchorDate);
  const cleanSem = (
    sanitizeSemester(ev?.semester || '') ||
    resolveSemesterFromRecord('', anchorDate)
  ).toLowerCase();

  if (targetSY && cleanSY && cleanSY !== targetSY) return false;
  if (targetSem && cleanSem && cleanSem !== targetSem) return false;
  return true;
}

function getResolvedEventStatus(ev) {
  return String(ev?.event_status || ev?.approval_status || 'Unpublished').trim();
}

function getStatusBadgeClass(status = '') {
  const s = String(status || '').trim().toLowerCase();
  if (['completed', 'published', 'unlocked', 'active'].includes(s)) {
    return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]';
  }
  if (['cancelled', 'inactive', 'closed'].includes(s)) {
    return 'bg-red-50 text-red-700 border border-red-200';
  }
  return 'bg-amber-50 text-amber-800 border border-amber-200';
}

const isCheckboxType = (type = '') =>
  String(type || '').toLowerCase().includes('check');

const isChoiceType = (type = '') => {
  const lower = String(type || '').toLowerCase();
  return (
    lower.includes('multiple choice') ||
    lower.includes('radio') ||
    lower.includes('check')
  );
};

function parseQuestionOptions(q) {
  const raw =
    q?.options ?? q?.choices ?? q?.question_options ?? q?.questionOptions ?? [];
  if (Array.isArray(raw)) {
    return raw
      .map((item) =>
        typeof item === 'string' ? item : item?.label ?? item?.value ?? ''
      )
      .map((s) => String(s).trim())
      .filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map(String).map((s) => s.trim()).filter(Boolean);
      }
    } catch {
      // Fallback delimiter split
    }
    return raw
      .split(/\r?\n|\||,/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function parseSelectedChoices(rawAnswer, checkbox = false) {
  if (Array.isArray(rawAnswer)) {
    return rawAnswer.map((v) => String(v).trim()).filter(Boolean);
  }
  const str = String(rawAnswer ?? '').trim();
  if (!str || str === '—') return [];
  if (str.startsWith('[') && str.endsWith(']')) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v).trim()).filter(Boolean);
      }
    } catch {
      // Fallback delimiter split
    }
  }
  if (!checkbox) return [str];
  return str
    .split(/\s*(?:\||;|,)\s*/)
    .map((v) => v.trim())
    .filter(Boolean);
}

function emptyQuestionDraft() {
  return {
    text: '',
    type: 'Multiple Choice (Radio Button)',
    required: true,
    options: ['Option 1', 'Option 2'],
  };
}

function normEventKey(id) {
  return String(id ?? '').trim();
}

export default function OfficerEvaluations() {
  const { profile } = useAuth();
  const userSelectedSemRef = useRef(false);

  const assignedOfficerSY = useMemo(
    () => resolveAssignedOfficerSchoolYear(profile),
    [profile]
  );

  // Views: 'events' | 'results' | 'questions'
  const [view, setView] = useState('events');
  const [resultTab, setResultTab] = useState('summary'); // 'summary' | 'individual' | 'comments'

  const [schoolYear, setSchoolYear] = useState(assignedOfficerSY);
  const [semester, setSemester] = useState('');
  const [isSchoolYearActive, setIsSchoolYearActive] = useState(false);

  const [events, setEvents] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [responses, setResponses] = useState([]);
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [individualSubmissionsByEvent, setIndividualSubmissionsByEvent] =
    useState({});

  const [selectedEventId, setSelectedEventId] = useState('');
  const [respondentIndex, setRespondentIndex] = useState(0);
  const [respondentSearch, setRespondentSearch] = useState('');
  const [commentSearch, setCommentSearch] = useState('');

  const [tableSearch, setTableSearch] = useState('');
  const [tableStatusFilter, setTableStatusFilter] = useState('all');
  const [evalGateFilter, setEvalGateFilter] = useState('all');

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [togglingEventId, setTogglingEventId] = useState('');
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Manage Questions state
  const [manageTemplateId, setManageTemplateId] = useState('');
  const [showAddQuestionForm, setShowAddQuestionForm] = useState(false);
  const [newQuestion, setNewQuestion] = useState(() => emptyQuestionDraft());
  const [savingQuestion, setSavingQuestion] = useState(false);
  const [editingQuestionId, setEditingQuestionId] = useState(null);
  const [editDraft, setEditDraft] = useState(() => emptyQuestionDraft());
  const [deletingQuestionId, setDeletingQuestionId] = useState(null);

  const departmentName =
    profile?.departments?.department_name || 'Assigned Department';
  const effectiveOfficerSY = assignedOfficerSY || schoolYear;
  const displaySY = formatDisplaySchoolYear(effectiveOfficerSY);
  const displaySem = sanitizeSemester(semester) || '1st & 2nd Semesters';
  const activeTermLabel = `${displaySY} · ${displaySem}`;

  const syncedTimestampText = useMemo(() => {
    if (!lastUpdatedAt) return 'Syncing...';
    return lastUpdatedAt.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [lastUpdatedAt]);

  const flashNotice = (msg) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((prev) => (prev === msg ? '' : prev));
    }, 3500);
  };

  useEffect(() => {
    let active = true;
    async function loadTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId: profile?.department_id ?? 0,
        });
        const termData = res?.data || res || {};

        const activeYearObj = Array.isArray(termData?.academicYears)
          ? termData.academicYears.find((row) => row?.is_active === true) ||
            null
          : termData?.activeAcademicYear || null;

        const isDeactivated =
          termData?.termDeactivated === true ||
          termData?.hasActiveTerm === false ||
          Boolean(activeYearObj?.closed_at);

        const resolvedActiveSY = normalizeSchoolYear(
          termData.activeSchoolYear ||
            termData.active_school_year ||
            activeYearObj?.school_year ||
            ''
        );

        const officerSY =
          assignedOfficerSY ||
          normalizeSchoolYear(
            termData.officerSchoolYear || termData.officer_school_year || ''
          ) ||
          resolvedActiveSY;

        if (!active) return;
        if (officerSY) setSchoolYear(officerSY);

        const syMatchesActive =
          !isDeactivated &&
          Boolean(resolvedActiveSY) &&
          (!officerSY || officerSY === resolvedActiveSY) &&
          (activeYearObj?.is_active === true ||
            termData?.isActive === true ||
            termData?.is_active === true ||
            termData?.hasActiveTerm === true);

        setIsSchoolYearActive(syMatchesActive);

        const activeSem = sanitizeSemester(
          termData.activeSemester || activeYearObj?.active_semester || ''
        );
        if (!userSelectedSemRef.current && activeSem) {
          setSemester(activeSem);
        }
      } catch {
        if (!active) return;
        setIsSchoolYearActive(false);
      }
    }
    loadTerms();
    return () => {
      active = false;
    };
  }, [profile?.department_id, assignedOfficerSY]);

  const loadReport = useCallback(
    async (isManualRefresh = false) => {
      if (!profile?.department_id) {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);
      setErrorMsg('');
      try {
        const res = await callProxy('getOfficerEvaluationsReport', {
          departmentId: profile.department_id,
        });
        const data = res?.data ?? res ?? {};
        const loadedTemplates = Array.isArray(data.templates)
          ? data.templates
          : [];
        setEvents(Array.isArray(data.events) ? data.events : []);
        setTemplates(loadedTemplates);
        setQuestions(Array.isArray(data.questions) ? data.questions : []);
        setResponses(Array.isArray(data.responses) ? data.responses : []);
        setAttendanceLogs(
          Array.isArray(data.attendanceLogs) ? data.attendanceLogs : []
        );
        setIndividualSubmissionsByEvent(
          data.individualSubmissionsByEvent &&
            typeof data.individualSubmissionsByEvent === 'object'
            ? data.individualSubmissionsByEvent
            : {}
        );
        if (loadedTemplates.length > 0 && !manageTemplateId) {
          setManageTemplateId(String(loadedTemplates[0].template_id));
        }
        setLastUpdatedAt(new Date());
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Failed to load evaluation report.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [profile?.department_id, manageTemplateId]
  );

  useEffect(() => {
    loadReport(false);
  }, [loadReport]);

  const templateMap = useMemo(
    () => new Map(templates.map((t) => [Number(t.template_id), t])),
    [templates]
  );

  const respondentCountByEvent = useMemo(() => {
    const map = new Map();
    responses.forEach((r) => {
      const key = normEventKey(r.event_id);
      if (!key) return;
      const stuKey =
        r.student_id != null && String(r.student_id).trim() !== ''
          ? `stu_${String(r.student_id).trim()}`
          : `resp_${String(r.response_id ?? '')}`;
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(stuKey);
    });

    Object.entries(individualSubmissionsByEvent || {}).forEach(
      ([evId, subs]) => {
        const key = normEventKey(evId);
        if (!key || !Array.isArray(subs)) return;
        if (!map.has(key)) map.set(key, new Set());
        subs.forEach((s, idx) => {
          const stuKey =
            s?.studentId != null && String(s.studentId).trim() !== ''
              ? `stu_${String(s.studentId).trim()}`
              : `sub_${idx}`;
          map.get(key).add(stuKey);
        });
      }
    );

    return map;
  }, [responses, individualSubmissionsByEvent]);

  const filteredEvents = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    return events.filter((ev) => {
      const status = getResolvedEventStatus(ev);
      const statusLower = status.toLowerCase();
      if (!ALLOWED_EVAL_REVIEW_STATUSES.has(statusLower)) return false;
      if (!matchesSelectedTerm(ev, effectiveOfficerSY, semester)) return false;
      if (
        tableStatusFilter !== 'all' &&
        statusLower !== tableStatusFilter.toLowerCase()
      ) {
        return false;
      }
      if (evalGateFilter !== 'all') {
        const gate = ev.evaluation_unlocked ? 'Unlocked' : 'Locked';
        if (gate !== evalGateFilter) return false;
      }
      if (!q) return true;
      const tplName =
        templateMap.get(Number(ev.template_id))?.template_name || '';
      return (
        String(ev.event_id).toLowerCase().includes(q) ||
        String(ev.title || '').toLowerCase().includes(q) ||
        tplName.toLowerCase().includes(q)
      );
    });
  }, [
    events,
    effectiveOfficerSY,
    semester,
    tableSearch,
    tableStatusFilter,
    evalGateFilter,
    templateMap,
  ]);

  const hasTableFilters = Boolean(
    tableSearch.trim() ||
      tableStatusFilter !== 'all' ||
      evalGateFilter !== 'all'
  );

  const termOverview = useMemo(() => {
    const totalEvents = filteredEvents.length;
    const unlockedForms = filteredEvents.filter((ev) =>
      Boolean(ev.evaluation_unlocked)
    ).length;
    const totalResponses = filteredEvents.reduce((sum, ev) => {
      return (
        sum + (respondentCountByEvent.get(normEventKey(ev.event_id))?.size || 0)
      );
    }, 0);
    const totalTemplates = templates.length;
    return { totalEvents, unlockedForms, totalResponses, totalTemplates };
  }, [filteredEvents, respondentCountByEvent, templates.length]);

  const activeEvent = useMemo(
    () =>
      events.find(
        (e) => normEventKey(e.event_id) === normEventKey(selectedEventId)
      ) || null,
    [events, selectedEventId]
  );

  const eventQuestions = useMemo(() => {
    if (!activeEvent?.template_id) return [];
    return questions.filter(
      (q) => Number(q.template_id) === Number(activeEvent.template_id)
    );
  }, [activeEvent, questions]);

  const eventResponses = useMemo(() => {
    if (!activeEvent) return [];
    return responses.filter(
      (r) => normEventKey(r.event_id) === normEventKey(activeEvent.event_id)
    );
  }, [activeEvent, responses]);

  const eventAttendanceCount = useMemo(() => {
    if (!activeEvent) return 0;
    return new Set(
      attendanceLogs
        .filter(
          (a) => normEventKey(a.event_id) === normEventKey(activeEvent.event_id)
        )
        .map((a) => String(a.student_id))
    ).size;
  }, [activeEvent, attendanceLogs]);

  const individualSubmissions = useMemo(() => {
    if (!activeEvent) return [];
    const evKey = normEventKey(activeEvent.event_id);
    const serverSubs = individualSubmissionsByEvent?.[evKey];
    let list = [];

    if (Array.isArray(serverSubs) && serverSubs.length > 0) {
      list = serverSubs.map((sub) => {
        const answersMap = {};
        if (Array.isArray(sub.answers)) {
          sub.answers.forEach((a) => {
            answersMap[Number(a.questionId ?? a.question_id)] =
              a.answerText ?? a.answer_text ?? '';
          });
        } else if (sub.answers && typeof sub.answers === 'object') {
          Object.assign(answersMap, sub.answers);
        }
        return {
          studentId: sub.studentId ?? sub.student_id,
          studentName:
            sub.studentName || sub.student_name || `Student #${sub.studentId}`,
          dwccId: sub.dwccId || sub.dwcc_id_number || '—',
          submittedAt: sub.submittedAt || sub.submitted_at || '',
          answers: answersMap,
        };
      });
    } else {
      const grouped = new Map();
      eventResponses.forEach((r) => {
        const stuKey = String(r.student_id);
        const u = Array.isArray(r.users) ? r.users[0] : r.users;
        if (!grouped.has(stuKey)) {
          grouped.set(stuKey, {
            studentId: r.student_id,
            studentName:
              String(u?.fullname || '').trim() || `Student #${r.student_id}`,
            dwccId: u?.dwcc_id_number || '—',
            submittedAt: r.submitted_at || '',
            answers: {},
          });
        }
        const entry = grouped.get(stuKey);
        entry.answers[Number(r.question_id)] = r.answer_text ?? '';
      });
      list = Array.from(grouped.values());
    }

    const q = respondentSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.studentName.toLowerCase().includes(q) ||
        String(s.dwccId).toLowerCase().includes(q)
    );
  }, [
    activeEvent,
    individualSubmissionsByEvent,
    eventResponses,
    respondentSearch,
  ]);

  const currentSubmission =
    individualSubmissions[
      Math.min(respondentIndex, Math.max(0, individualSubmissions.length - 1))
    ] || null;

  // Percentage breakdown for Multiple Choice (Radio Button & Checkbox) questions
  const summaryStats = useMemo(() => {
    const choiceQuestions = eventQuestions.filter((q) =>
      isChoiceType(q.question_type)
    );

    const questionBreakdowns = choiceQuestions.map((q) => {
      const checkbox = isCheckboxType(q.question_type);
      const definedOptions = parseQuestionOptions(q);
      const countMap = new Map(definedOptions.map((opt) => [opt, 0]));

      const qResps = eventResponses.filter(
        (r) => Number(r.question_id) === Number(q.question_id)
      );

      let respondentsAnswered = 0;
      qResps.forEach((r) => {
        const selected = parseSelectedChoices(r.answer_text, checkbox);
        if (selected.length === 0) return;
        respondentsAnswered += 1;

        selected.forEach((val) => {
          const matchKey = Array.from(countMap.keys()).find(
            (k) => k.toLowerCase() === val.toLowerCase()
          );
          if (matchKey) {
            countMap.set(matchKey, (countMap.get(matchKey) || 0) + 1);
          } else {
            countMap.set(val, (countMap.get(val) || 0) + 1);
          }
        });
      });

      const options = Array.from(countMap.entries())
        .map(([label, count]) => ({
          label,
          count,
          pct:
            respondentsAnswered > 0
              ? Math.round((count / respondentsAnswered) * 100)
              : 0,
        }))
        .sort((a, b) => b.count - a.count);

      const topOption =
        options[0] && options[0].count > 0 ? options[0] : null;

      return {
        ...q,
        isCheckbox: checkbox,
        respondentsAnswered,
        options,
        topOption,
      };
    });

    const totalRespondents =
      respondentCountByEvent.get(normEventKey(activeEvent?.event_id))?.size ||
      0;
    const responseRate =
      eventAttendanceCount > 0
        ? Math.min(
            100,
            Math.round((totalRespondents / eventAttendanceCount) * 100)
          )
        : 0;

    return {
      choiceCount: choiceQuestions.length,
      questionBreakdowns,
      totalRespondents,
      responseRate,
    };
  }, [
    eventQuestions,
    eventResponses,
    respondentCountByEvent,
    activeEvent,
    eventAttendanceCount,
  ]);

  const openComments = useMemo(() => {
    const textQuestionIds = new Set(
      eventQuestions
        .filter((q) => !isChoiceType(q.question_type))
        .map((q) => Number(q.question_id))
    );
    const q = commentSearch.trim().toLowerCase();
    return eventResponses
      .filter((r) => textQuestionIds.has(Number(r.question_id)))
      .filter((r) => String(r.answer_text || '').trim().length > 0)
      .map((r) => {
        const u = Array.isArray(r.users) ? r.users[0] : r.users;
        const qMeta = eventQuestions.find(
          (item) => Number(item.question_id) === Number(r.question_id)
        );
        return {
          responseId: r.response_id,
          questionText: qMeta?.question_text || 'Open Feedback',
          answerText: String(r.answer_text).trim(),
          studentName: u?.fullname || `Student #${r.student_id}`,
          submittedAt: r.submitted_at,
        };
      })
      .filter((item) => {
        if (!q) return true;
        return (
          item.answerText.toLowerCase().includes(q) ||
          item.studentName.toLowerCase().includes(q) ||
          item.questionText.toLowerCase().includes(q)
        );
      });
  }, [eventQuestions, eventResponses, commentSearch]);

  const handleToggleEvaluationGate = async (ev) => {
    if (!isSchoolYearActive) return;
    const evId = ev.event_id;
    const nextUnlocked = !Boolean(ev.evaluation_unlocked);
    setTogglingEventId(String(evId));
    setErrorMsg('');
    try {
      await callProxy('toggleEventEvaluations', {
        eventId: evId,
        event_id: evId,
        evaluationUnlocked: nextUnlocked,
        evaluation_unlocked: nextUnlocked,
      });
      setEvents((prev) =>
        prev.map((item) =>
          normEventKey(item.event_id) === normEventKey(evId)
            ? { ...item, evaluation_unlocked: nextUnlocked }
            : item
        )
      );
      flashNotice(
        `Evaluation form ${nextUnlocked ? 'unlocked' : 'locked'} for "${ev.title}".`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Failed to update evaluation gate status.'
      );
    } finally {
      setTogglingEventId('');
    }
  };

  const handleExportCsv = () => {
    if (!activeEvent) return;
    const headers = [
      'Student Name',
      'DWCC ID',
      'Submitted At',
      ...eventQuestions.map((q, idx) => `Q${idx + 1}: ${q.question_text}`),
    ];

    const rows = individualSubmissions.map((sub) => [
      sub.studentName,
      sub.dwccId,
      formatDateTimeDisplay(sub.submittedAt),
      ...eventQuestions.map((q) => {
        const raw = sub.answers[Number(q.question_id)] ?? '';
        if (isCheckboxType(q.question_type)) {
          return parseSelectedChoices(raw, true).join('; ');
        }
        return raw;
      }),
    ]);

    const escapeCsv = (val) =>
      `"${String(val ?? '').replace(/"/g, '""')}"`;
    const csvContent = [
      headers.map(escapeCsv).join(','),
      ...rows.map((r) => r.map(escapeCsv).join(',')),
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `evaluations_${String(activeEvent.event_id)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveNewQuestion = async (e) => {
    e.preventDefault();
    if (!isSchoolYearActive || !manageTemplateId || !newQuestion.text.trim()) {
      return;
    }
    setSavingQuestion(true);
    setErrorMsg('');
    try {
      const options = isChoiceType(newQuestion.type)
        ? newQuestion.options.map((o) => o.trim()).filter(Boolean)
        : [];
      await callProxy('addEvaluationQuestion', {
        templateId: Number(manageTemplateId),
        template_id: Number(manageTemplateId),
        questionText: newQuestion.text.trim(),
        question_text: newQuestion.text.trim(),
        questionType: newQuestion.type,
        question_type: newQuestion.type,
        isRequired: Boolean(newQuestion.required),
        is_required: Boolean(newQuestion.required),
        options,
        questionOptions: options,
      });
      setNewQuestion(emptyQuestionDraft());
      setShowAddQuestionForm(false);
      await loadReport(true);
      flashNotice('Evaluation question added.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to add question.'
      );
    } finally {
      setSavingQuestion(false);
    }
  };

  const handleSaveEditQuestion = async () => {
    if (!isSchoolYearActive || !editingQuestionId || !editDraft.text.trim()) {
      return;
    }
    setSavingQuestion(true);
    setErrorMsg('');
    try {
      const options = isChoiceType(editDraft.type)
        ? editDraft.options.map((o) => o.trim()).filter(Boolean)
        : [];
      await callProxy('updateEvaluationQuestion', {
        questionId: editingQuestionId,
        question_id: editingQuestionId,
        questionText: editDraft.text.trim(),
        question_text: editDraft.text.trim(),
        questionType: editDraft.type,
        question_type: editDraft.type,
        isRequired: Boolean(editDraft.required),
        is_required: Boolean(editDraft.required),
        options,
        questionOptions: options,
      });
      setEditingQuestionId(null);
      await loadReport(true);
      flashNotice('Evaluation question updated.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to update question.'
      );
    } finally {
      setSavingQuestion(false);
    }
  };

  const handleDeleteQuestion = async (questionId) => {
    if (!isSchoolYearActive) return;
    setDeletingQuestionId(questionId);
    setErrorMsg('');
    try {
      await callProxy('deleteEvaluationQuestion', {
        questionId,
        question_id: questionId,
      });
      await loadReport(true);
      flashNotice('Evaluation question deleted.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to delete question.'
      );
    } finally {
      setDeletingQuestionId(null);
    }
  };

  const managedQuestions = useMemo(
    () =>
      questions.filter(
        (q) => Number(q.template_id) === Number(manageTemplateId)
      ),
    [questions, manageTemplateId]
  );

  const headerSelectors = (
    <div className="flex items-center gap-4 rounded-2xl border border-[#DCE8E0] bg-[#F7FAF8] px-4 py-2">
      <div className="flex items-center gap-2.5">
        <div>
          <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 leading-none">
            ACADEMIC YEAR
          </span>
          <p className="text-xs font-bold text-gray-900 mt-1.5 leading-none flex items-center gap-1.5">
            <span>{displaySY}</span>
            {isSchoolYearActive && (
              <span className="text-[10px] font-semibold text-[#1D4B2C]">
                (Active)
              </span>
            )}
          </p>
        </div>
      </div>

      <div className="h-7 w-px bg-[#C6DFCF]" />

      <div>
        <label
          htmlFor="eval-sem-select"
          className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 leading-none"
        >
          SEMESTER
        </label>
        <select
          id="eval-sem-select"
          value={sanitizeSemester(semester)}
          onChange={(e) => {
            userSelectedSemRef.current = true;
            setSemester(sanitizeSemester(e.target.value));
          }}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-3 leading-none"
        >
          <option value="">All Semesters</option>
          {SEMESTER_OPTIONS.map((sem) => (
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
      portalLabel="DEPARTMENT OFFICER"
      sectionLabel="WORKSPACE"
      navItems={OFFICER_NAV_ITEMS}
      headerTitle="Event Evaluations"
      headerSubtitle="Manage post-event evaluation forms, choice percentages, and student responses"
      headerCenter={headerSelectors}
      footerTagline={`Term-scoped access · ${departmentName} (${displaySY})`}
    >
      <div className="space-y-6">
        {notice && (
          <div className="rounded-xl border border-[#C6DFCF] bg-[#E8F5EC] px-4 py-3 text-xs font-semibold text-[#1D4B2C] flex items-center gap-2 shadow-2xs">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {errorMsg && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}
        {!isSchoolYearActive && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 flex items-center gap-2.5">
            <Lock className="w-4 h-4 shrink-0 text-amber-700" />
            <span>
              The assigned school year is currently inactive.{' '}
              <strong className="font-semibold">Read-only mode:</strong> you
              can inspect results and export CSV, while locking/unlocking and
              question edits are disabled.
            </span>
          </div>
        )}

        {/* VIEW 1: EVENTS LIST */}
        {view === 'events' && (
          <>
            {/* INSTITUTIONAL BANNER HEADER */}
            <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE8E0] pb-4">
                <div>
                  <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                    DIVINE WORD COLLEGE OF CALAPAN · {departmentName.toUpperCase()}
                  </p>
                  <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 mt-1">
                    Event Evaluations
                  </h1>
                  <p className="text-xs text-gray-600 mt-1">
                    Review multiple choice percentage distributions, unlock post-event forms, and inspect individual student submissions for{' '}
                    <span className="font-semibold text-gray-900">
                      {activeTermLabel}
                    </span>
                    .
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => loadReport(true)}
                    disabled={loading || refreshing}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] text-xs font-semibold text-gray-700 transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        loading || refreshing ? 'animate-spin' : ''
                      }`}
                    />
                    <span>Sync Data</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setView('questions')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#163B22] text-white text-xs font-semibold transition-colors shadow-2xs cursor-pointer"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    <span>Manage Questions</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 text-xs">
                <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                      Assigned Officer Term
                    </p>
                    <p className="font-bold text-gray-900 mt-0.5">
                      {activeTermLabel}
                    </p>
                  </div>
                  {!loading && filteredEvents.length > 0 ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums">
                      <CheckCircle2 className="w-3 h-3" />
                      {filteredEvents.length}{' '}
                      {filteredEvents.length === 1 ? 'event' : 'events'} in scope
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                      <AlertCircle className="w-3 h-3" />
                      No events in selected term
                    </span>
                  )}
                </div>

                <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                    Last Synced
                  </p>
                  <p className="font-semibold text-gray-700 mt-0.5 tabular-nums">
                    {syncedTimestampText}
                  </p>
                </div>
              </div>
            </div>

            {/* 4-CARD KPI SUMMARY STRIP */}
            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-gray-500">
                    Reviewable Events
                  </p>
                  <p className="mt-2.5 text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 tabular-nums">
                    {loading ? '—' : termOverview.totalEvents}
                  </p>
                  <p className="mt-1 text-[11px] font-medium text-[#1D4B2C]">
                    Published &amp; completed
                  </p>
                </div>
                <span className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] inline-flex items-center justify-center shrink-0">
                  <BarChart3 className="w-4 h-4" />
                </span>
              </div>

              <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-gray-500">
                    Unlocked Forms
                  </p>
                  <p className="mt-2.5 text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 tabular-nums">
                    {loading ? '—' : termOverview.unlockedForms}
                  </p>
                  <p className="mt-1 text-[11px] text-gray-500">
                    Open for student feedback
                  </p>
                </div>
                <span className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] inline-flex items-center justify-center shrink-0">
                  <Unlock className="w-4 h-4" />
                </span>
              </div>

              <div className="rounded-2xl border border-[#C5D9CE] bg-[#FAFDFB] p-5 shadow-2xs flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-[#1D4B2C]">
                    Total Responses
                  </p>
                  <p className="mt-2.5 text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 tabular-nums">
                    {loading ? '—' : termOverview.totalResponses.toLocaleString()}
                  </p>
                  <p className="mt-1 text-[11px] text-gray-500">
                    Unique student submissions
                  </p>
                </div>
                <span className="w-9 h-9 rounded-xl bg-[#1D4B2C] text-white inline-flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4" />
                </span>
              </div>

              <div
                onClick={() => setView('questions')}
                className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3 cursor-pointer hover:border-[#1D4B2C] transition-colors"
              >
                <div>
                  <p className="text-xs font-medium text-gray-500">
                    Survey Templates
                  </p>
                  <p className="mt-2.5 text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 tabular-nums">
                    {loading ? '—' : termOverview.totalTemplates}
                  </p>
                  <p className="mt-1 text-[11px] font-medium text-[#1D4B2C]">
                    Manage questions →
                  </p>
                </div>
                <span className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] inline-flex items-center justify-center shrink-0">
                  <ListChecks className="w-4 h-4" />
                </span>
              </div>
            </section>

            {/* MAIN TABLE CARD */}
            <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-gray-100 pb-4">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <ClipboardCheck className="w-4 h-4 text-[#1D4B2C]" />
                    <h2 className="text-base font-bold text-gray-900">
                      Department Event Evaluation Forms
                    </h2>
                    {!loading && (
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums">
                        {filteredEvents.length}{' '}
                        {filteredEvents.length === 1 ? 'event' : 'events'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 mt-1">
                    Toggle evaluation form access or click any row to inspect percentage breakdowns and individual responses.
                  </p>
                </div>

                {hasTableFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setTableSearch('');
                      setTableStatusFilter('all');
                      setEvalGateFilter('all');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-gray-50 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] text-xs font-semibold text-gray-600 transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset Filters</span>
                  </button>
                )}
              </div>

              {/* Filter Toolbar */}
              <div className="space-y-2.5">
                <div className="relative w-full">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Search Event ID, title, or evaluation template..."
                    className="w-full h-9 pl-8 pr-8 rounded-xl border border-gray-200 bg-white text-xs text-gray-800 placeholder:text-gray-400 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none transition-colors"
                  />
                  {tableSearch && (
                    <button
                      type="button"
                      onClick={() => setTableSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={tableStatusFilter}
                    onChange={(e) => setTableStatusFilter(e.target.value)}
                    className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
                  >
                    <option value="all">All Event Statuses</option>
                    <option value="Published">Published</option>
                    <option value="Completed">Completed</option>
                  </select>

                  <select
                    value={evalGateFilter}
                    onChange={(e) => setEvalGateFilter(e.target.value)}
                    className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-700 hover:border-[#C5D9CE] focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
                  >
                    <option value="all">All Evaluation Gates</option>
                    <option value="Unlocked">Unlocked</option>
                    <option value="Locked">Locked</option>
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#EEF5F0] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C] border-b border-[#D5E4DA]">
                      <th className="py-3 px-3">Event ID</th>
                      <th className="py-3 px-3">Event Title</th>
                      <th className="py-3 px-3">Evaluation Template</th>
                      <th className="py-3 px-3">Date</th>
                      <th className="py-3 px-3 text-center">Status</th>
                      <th className="py-3 px-3 text-right">Respondents</th>
                      <th className="py-3 px-3 text-center">Eval Gate</th>
                      <th className="py-3 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {loading ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-gray-400">
                          Loading evaluation events...
                        </td>
                      </tr>
                    ) : filteredEvents.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-gray-400">
                          No published or completed events found for this term.
                        </td>
                      </tr>
                    ) : (
                      filteredEvents.map((ev, idx) => {
                        const status = getResolvedEventStatus(ev);
                        const respCount =
                          respondentCountByEvent.get(normEventKey(ev.event_id))
                            ?.size || 0;
                        const unlocked = Boolean(ev.evaluation_unlocked);
                        const dateVal =
                          ev?.facility_clearances?.[0]?.event_date ||
                          ev?.created_at;
                        const tplName =
                          templateMap.get(Number(ev.template_id))
                            ?.template_name || 'No Template Linked';

                        return (
                          <tr
                            key={ev.event_id}
                            onClick={() => {
                              setSelectedEventId(String(ev.event_id));
                              setRespondentIndex(0);
                              setResultTab('summary');
                              setView('results');
                            }}
                            className={`group cursor-pointer transition-colors hover:bg-[#EDF5F0] ${
                              idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                            }`}
                          >
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span className="font-mono text-[10.5px] text-[#1D4B2C] bg-[#E1EFE6]/70 px-1.5 py-0.5 rounded font-semibold">
                                {ev.event_id}
                              </span>
                            </td>
                            <td className="py-3 px-3 font-bold text-gray-900">
                              <div className="flex items-center gap-1">
                                <span className="group-hover:text-[#1D4B2C] group-hover:underline">
                                  {ev.title}
                                </span>
                                <ArrowUpRight className="w-3.5 h-3.5 text-gray-400 group-hover:text-[#1D4B2C] shrink-0" />
                              </div>
                            </td>
                            <td className="py-3 px-3 text-gray-700">{tplName}</td>
                            <td className="py-3 px-3 text-gray-600 whitespace-nowrap">
                              {formatDateDisplay(dateVal)}
                            </td>
                            <td className="py-3 px-3 text-center whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${getStatusBadgeClass(
                                  status
                                )}`}
                              >
                                {status}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-right font-bold text-gray-900 tabular-nums">
                              {respCount}
                            </td>
                            <td
                              className="py-3 px-3 text-center"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                disabled={
                                  !isSchoolYearActive ||
                                  togglingEventId === String(ev.event_id)
                                }
                                onClick={() => handleToggleEvaluationGate(ev)}
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border transition-colors ${getStatusBadgeClass(
                                  unlocked ? 'Unlocked' : 'Locked'
                                )} ${
                                  !isSchoolYearActive
                                    ? 'opacity-60 cursor-not-allowed'
                                    : 'cursor-pointer hover:opacity-90'
                                }`}
                              >
                                {unlocked ? (
                                  <Unlock className="w-3 h-3" />
                                ) : (
                                  <Lock className="w-3 h-3" />
                                )}
                                <span>{unlocked ? 'Unlocked' : 'Locked'}</span>
                              </button>
                            </td>
                            <td
                              className="py-3 px-3 text-right whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedEventId(String(ev.event_id));
                                  setRespondentIndex(0);
                                  setResultTab('summary');
                                  setView('results');
                                }}
                                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#1D4B2C] hover:bg-[#163B22] text-white text-[11px] font-semibold transition-colors cursor-pointer"
                              >
                                <BarChart3 className="w-3 h-3" />
                                <span>Results</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="px-4 py-3 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] flex items-center gap-2.5 text-xs text-[#1D4B2C]">
                <Lock className="w-4 h-4 shrink-0" />
                <span>
                  <strong className="font-bold">Term-scoped evaluation access:</strong>{' '}
                  All evaluation records reflect verified database submissions scoped strictly to{' '}
                  <strong>{departmentName}</strong> during your assigned term ({activeTermLabel}).
                </span>
              </div>
            </section>
          </>
        )}

        {/* VIEW 2: EVENT RESULTS DRILL-DOWN */}
        {view === 'results' && activeEvent && (
          <div className="space-y-5">
            <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => setView('events')}
                  className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#1D4B2C] hover:underline cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Evaluations</span>
                </button>
                <h1 className="text-2xl font-bold tracking-tight text-gray-900">
                  {activeEvent.title}
                </h1>
                <p className="text-xs text-gray-600">
                  <span className="font-mono text-[#1D4B2C] font-semibold">
                    {activeEvent.event_id}
                  </span>{' '}
                  · Status: {getResolvedEventStatus(activeEvent)} ·{' '}
                  {activeEvent.evaluation_unlocked ? 'Form Unlocked' : 'Form Locked'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={
                    !isSchoolYearActive ||
                    togglingEventId === String(activeEvent.event_id)
                  }
                  onClick={() => handleToggleEvaluationGate(activeEvent)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                    activeEvent.evaluation_unlocked
                      ? 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                      : 'border-[#C5D9CE] bg-[#E1EFE6] text-[#1D4B2C]'
                  } ${
                    !isSchoolYearActive
                      ? 'opacity-60 cursor-not-allowed'
                      : 'cursor-pointer'
                  }`}
                >
                  {activeEvent.evaluation_unlocked ? (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      <span>Lock Form</span>
                    </>
                  ) : (
                    <>
                      <Unlock className="w-3.5 h-3.5" />
                      <span>Unlock Form</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#163B22] text-white text-xs font-semibold shadow-2xs cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export as CSV</span>
                </button>
              </div>
            </div>

            {/* KPI Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-gray-500">
                    Choice Questions
                  </p>
                  <p className="mt-2 text-2xl sm:text-[28px] font-bold text-gray-900 tabular-nums">
                    {summaryStats.choiceCount}
                  </p>
                  <p className="mt-1 text-[11px] text-gray-500">
                    Radio &amp; checkbox breakdown
                  </p>
                </div>
                <span className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] inline-flex items-center justify-center shrink-0">
                  <ListChecks className="w-4 h-4" />
                </span>
              </div>

              <div className="rounded-2xl border border-[#C5D9CE] bg-[#FAFDFB] p-5 shadow-2xs flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-[#1D4B2C]">
                    Respondents
                  </p>
                  <p className="mt-2 text-2xl sm:text-[28px] font-bold text-gray-900 tabular-nums">
                    {summaryStats.totalRespondents}
                  </p>
                  <p className="mt-1 text-[11px] text-gray-500 tabular-nums">
                    {eventAttendanceCount > 0
                      ? `${summaryStats.responseRate}% of ${eventAttendanceCount} attendees`
                      : 'Unique submissions'}
                  </p>
                </div>
                <span className="w-9 h-9 rounded-xl bg-[#1D4B2C] text-white inline-flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4" />
                </span>
              </div>

              <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-gray-500">
                    Open Comments
                  </p>
                  <p className="mt-2 text-2xl sm:text-[28px] font-bold text-gray-900 tabular-nums">
                    {openComments.length}
                  </p>
                  <p className="mt-1 text-[11px] text-gray-500">
                    Qualitative feedback entries
                  </p>
                </div>
                <span className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] inline-flex items-center justify-center shrink-0">
                  <MessageSquare className="w-4 h-4" />
                </span>
              </div>
            </div>

            {/* Sub-Tabs */}
            <div className="flex flex-wrap gap-2 border-b border-gray-200 pb-3">
              {[
                { id: 'summary', label: 'Choice Breakdown (%)' },
                {
                  id: 'individual',
                  label: `Individual Responses (${individualSubmissions.length})`,
                },
                { id: 'comments', label: `Open Comments (${openComments.length})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setResultTab(tab.id)}
                  className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                    resultTab === tab.id
                      ? 'bg-[#1D4B2C] text-white shadow-2xs'
                      : 'bg-white border border-gray-200 text-gray-600 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {resultTab === 'summary' && (
              <div className="space-y-4">
                {summaryStats.questionBreakdowns.length === 0 ? (
                  <div className="rounded-2xl border border-gray-200 bg-white p-10 text-center text-xs text-gray-400">
                    No multiple choice (radio or checkbox) questions found for this event.
                  </div>
                ) : (
                  summaryStats.questionBreakdowns.map((qb, idx) => (
                    <div
                      key={qb.question_id}
                      className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs space-y-4"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-bold text-gray-900">
                            <span className="font-mono text-[#1D4B2C] mr-1.5">
                              Q{idx + 1}.
                            </span>
                            {qb.question_text}
                          </p>
                          <p className="text-[11px] text-gray-500 mt-1">
                            {qb.isCheckbox
                              ? 'Multiple Choice (Checkbox) · % of respondents who selected each option'
                              : 'Multiple Choice (Radio Button) · % of respondents'}
                          </p>
                        </div>
                        <span className="px-2.5 py-1 rounded-full bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] text-[10.5px] font-bold tabular-nums shrink-0">
                          {qb.respondentsAnswered} responses
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        {qb.options.map((opt) => {
                          const isLeader =
                            qb.topOption &&
                            opt.label === qb.topOption.label &&
                            opt.count > 0;
                          return (
                            <div key={opt.label} className="space-y-1">
                              <div className="flex items-center justify-between text-xs">
                                <span
                                  className={
                                    isLeader
                                      ? 'font-bold text-[#1D4B2C]'
                                      : 'font-medium text-gray-700'
                                  }
                                >
                                  {opt.label}
                                </span>
                                <span className="font-bold text-gray-900 tabular-nums">
                                  {opt.pct}%{' '}
                                  <span className="font-medium text-gray-400">
                                    ({opt.count})
                                  </span>
                                </span>
                              </div>
                              <div className="h-2.5 rounded-full bg-[#EAF2ED] overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all duration-300 ${
                                    isLeader ? 'bg-[#1D4B2C]' : 'bg-[#1D4B2C]/45'
                                  }`}
                                  style={{ width: `${opt.pct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {resultTab === 'individual' && (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-gray-200/90 bg-white p-4 shadow-2xs">
                  <div className="relative flex-1 max-w-xs">
                    <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={respondentSearch}
                      onChange={(e) => {
                        setRespondentSearch(e.target.value);
                        setRespondentIndex(0);
                      }}
                      placeholder="Filter respondent..."
                      className="w-full h-9 pl-8 pr-3 rounded-xl border border-gray-200 text-xs focus:outline-none focus:border-[#1D4B2C]"
                    />
                  </div>

                  {individualSubmissions.length > 0 && (
                    <div className="flex items-center gap-2">
                      <select
                        value={respondentIndex}
                        onChange={(e) =>
                          setRespondentIndex(Number(e.target.value))
                        }
                        className="h-9 px-3 rounded-xl border border-gray-200 text-xs font-semibold text-gray-800 bg-white focus:outline-none focus:border-[#1D4B2C]"
                      >
                        {individualSubmissions.map((s, idx) => (
                          <option key={String(s.studentId) + idx} value={idx}>
                            {s.studentName} ({s.dwccId})
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        disabled={respondentIndex <= 0}
                        onClick={() =>
                          setRespondentIndex((i) => Math.max(0, i - 1))
                        }
                        className="p-2 rounded-xl border border-gray-200 text-gray-600 hover:bg-[#F2F7F4] disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="text-xs font-semibold text-gray-500 tabular-nums min-w-[52px] text-center">
                        {respondentIndex + 1} / {individualSubmissions.length}
                      </span>
                      <button
                        type="button"
                        disabled={
                          respondentIndex >= individualSubmissions.length - 1
                        }
                        onClick={() =>
                          setRespondentIndex((i) =>
                            Math.min(individualSubmissions.length - 1, i + 1)
                          )
                        }
                        className="p-2 rounded-xl border border-gray-200 text-gray-600 hover:bg-[#F2F7F4] disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {!currentSubmission ? (
                  <div className="rounded-2xl border border-gray-200 bg-white p-10 text-center text-xs text-gray-400">
                    No student submissions found.
                  </div>
                ) : (
                  <div className="space-y-3.5 max-w-3xl mx-auto">
                    <div className="rounded-2xl border border-[#C5D9CE] border-t-4 border-t-[#1D4B2C] bg-[#FAFDFB] p-5 shadow-2xs flex items-center gap-4">
                      <div className="w-11 h-11 rounded-full bg-[#E1EFE6] text-[#1D4B2C] font-bold text-sm flex items-center justify-center shrink-0">
                        {getInitials(currentSubmission.studentName)}
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-base font-bold text-gray-900 truncate">
                          {currentSubmission.studentName}
                        </h2>
                        <p className="text-xs text-gray-500 mt-0.5">
                          DWCC ID: {currentSubmission.dwccId} · Submitted{' '}
                          {formatDateTimeDisplay(currentSubmission.submittedAt)}
                        </p>
                      </div>
                    </div>

                    {eventQuestions.map((q, idx) => {
                      const rawAns =
                        currentSubmission.answers[Number(q.question_id)] ?? '';
                      const checkbox = isCheckboxType(q.question_type);
                      const opts = parseQuestionOptions(q);
                      const selectedSet = new Set(
                        parseSelectedChoices(rawAns, checkbox).map((v) =>
                          v.toLowerCase()
                        )
                      );

                      return (
                        <div
                          key={q.question_id}
                          className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs space-y-3"
                        >
                          <p className="text-xs font-bold text-gray-900">
                            <span className="font-mono text-[#1D4B2C] mr-1.5">
                              Q{idx + 1}.
                            </span>
                            {q.question_text}
                          </p>

                          {isChoiceType(q.question_type) && opts.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {opts.map((opt) => {
                                const selected = selectedSet.has(
                                  opt.toLowerCase()
                                );
                                return (
                                  <span
                                    key={opt}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs ${
                                      selected
                                        ? 'bg-[#E1EFE6] border-[#C5D9CE] text-[#1D4B2C] font-semibold'
                                        : 'bg-gray-50 border-gray-200/70 text-gray-400'
                                    }`}
                                  >
                                    {selected && <Check className="w-3 h-3" />}
                                    <span>{opt}</span>
                                  </span>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="rounded-xl bg-[#FAFDFB] border border-gray-200/70 px-4 py-3 text-xs text-gray-800 leading-relaxed">
                              {String(rawAns || '').trim() || (
                                <span className="italic text-gray-400">
                                  No response provided
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {resultTab === 'comments' && (
              <div className="space-y-4">
                <div className="relative max-w-sm">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={commentSearch}
                    onChange={(e) => setCommentSearch(e.target.value)}
                    placeholder="Search comments..."
                    className="w-full h-9 pl-9 pr-3 rounded-xl border border-gray-200 bg-white text-xs shadow-2xs focus:outline-none focus:border-[#1D4B2C]"
                  />
                </div>

                {openComments.length === 0 ? (
                  <div className="rounded-2xl border border-gray-200 bg-white p-10 text-center text-xs text-gray-400">
                    No open-text comments submitted for this event.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {openComments.map((c) => (
                      <div
                        key={c.responseId}
                        className="rounded-2xl border border-gray-200/90 border-l-4 border-l-[#1D4B2C] bg-white p-4 shadow-2xs space-y-2.5 flex flex-col justify-between"
                      >
                        <div className="space-y-1.5">
                          <p className="text-[10.5px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                            {c.questionText}
                          </p>
                          <p className="text-xs text-gray-800 leading-relaxed">
                            “{c.answerText}”
                          </p>
                        </div>
                        <div className="flex items-center gap-2 pt-2 border-t border-gray-100">
                          <div className="w-6 h-6 rounded-full bg-[#E1EFE6] text-[#1D4B2C] text-[10px] font-bold flex items-center justify-center shrink-0">
                            {getInitials(c.studentName)}
                          </div>
                          <span className="text-[11px] font-semibold text-gray-700 truncate">
                            {c.studentName}
                          </span>
                          <span className="text-[11px] text-gray-400 ml-auto whitespace-nowrap">
                            {formatDateDisplay(c.submittedAt)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* VIEW 3: MANAGE QUESTIONS */}
        {view === 'questions' && (
          <div className="space-y-5">
            <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => setView('events')}
                  className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#1D4B2C] hover:underline cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Evaluations</span>
                </button>
                <h1 className="text-2xl font-bold tracking-tight text-gray-900">
                  Manage Evaluation Questions
                </h1>
                <p className="text-xs text-gray-600">
                  Configure multiple choice (radio or checkbox) and open-text questions per template.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  value={manageTemplateId}
                  onChange={(e) => setManageTemplateId(e.target.value)}
                  className="h-9 px-3.5 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-800 shadow-2xs focus:outline-none focus:border-[#1D4B2C]"
                >
                  {templates.map((t) => (
                    <option key={t.template_id} value={String(t.template_id)}>
                      {t.template_name}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={!isSchoolYearActive || !manageTemplateId}
                  onClick={() => setShowAddQuestionForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#163B22] text-white text-xs font-semibold shadow-2xs disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {showAddQuestionForm ? (
                    <X className="w-3.5 h-3.5" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {showAddQuestionForm ? 'Cancel' : 'Add Question'}
                  </span>
                </button>
              </div>
            </div>

            {showAddQuestionForm && isSchoolYearActive && (
              <form
                onSubmit={handleSaveNewQuestion}
                className="rounded-2xl border border-[#C5D9CE] bg-[#FAFDFB] p-5 space-y-4 shadow-2xs"
              >
                <p className="text-xs font-bold uppercase tracking-wider text-[#1D4B2C]">
                  New Question
                </p>
                <input
                  type="text"
                  required
                  value={newQuestion.text}
                  onChange={(e) =>
                    setNewQuestion((p) => ({ ...p, text: e.target.value }))
                  }
                  placeholder="Enter question text..."
                  className="w-full h-9 px-3.5 rounded-xl border border-gray-200 bg-white text-xs focus:outline-none focus:border-[#1D4B2C]"
                />
                <div className="flex flex-wrap items-center gap-4">
                  <select
                    value={newQuestion.type}
                    onChange={(e) =>
                      setNewQuestion((p) => ({ ...p, type: e.target.value }))
                    }
                    className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-medium focus:outline-none focus:border-[#1D4B2C]"
                  >
                    {QUESTION_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newQuestion.required}
                      onChange={(e) =>
                        setNewQuestion((p) => ({
                          ...p,
                          required: e.target.checked,
                        }))
                      }
                      className="rounded border-gray-300 text-[#1D4B2C] focus:ring-[#1D4B2C]"
                    />
                    Required question
                  </label>
                </div>

                {isChoiceType(newQuestion.type) && (
                  <div className="space-y-2 pt-1">
                    {newQuestion.options.map((opt, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={opt}
                          onChange={(e) =>
                            setNewQuestion((p) => {
                              const next = [...p.options];
                              next[idx] = e.target.value;
                              return { ...p, options: next };
                            })
                          }
                          className="flex-1 h-8 px-3 rounded-lg border border-gray-200 bg-white text-xs"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setNewQuestion((p) => ({
                              ...p,
                              options: p.options.filter((_, i) => i !== idx),
                            }))
                          }
                          className="p-1.5 text-gray-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setNewQuestion((p) => ({
                          ...p,
                          options: [
                            ...p.options,
                            `Option ${p.options.length + 1}`,
                          ],
                        }))
                      }
                      className="text-xs font-semibold text-[#1D4B2C] hover:underline cursor-pointer"
                    >
                      + Add Option
                    </button>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingQuestion}
                    className="px-5 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#163B22] text-white text-xs font-semibold cursor-pointer"
                  >
                    {savingQuestion ? 'Saving...' : 'Save Question'}
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-3">
              {managedQuestions.length === 0 ? (
                <div className="rounded-2xl border border-gray-200 bg-white p-10 text-center text-xs text-gray-400">
                  No questions found in this template.
                </div>
              ) : (
                managedQuestions.map((q, idx) => {
                  const isEditing = editingQuestionId === q.question_id;
                  const opts = parseQuestionOptions(q);
                  return (
                    <div
                      key={q.question_id}
                      className="rounded-2xl border border-gray-200/90 bg-white p-4 shadow-2xs hover:border-[#C5D9CE] transition-colors"
                    >
                      {isEditing ? (
                        <div className="space-y-3">
                          <input
                            type="text"
                            value={editDraft.text}
                            onChange={(e) =>
                              setEditDraft((p) => ({
                                ...p,
                                text: e.target.value,
                              }))
                            }
                            className="w-full h-9 px-3 rounded-xl border border-gray-200 text-xs focus:outline-none focus:border-[#1D4B2C]"
                          />
                          <div className="flex flex-wrap items-center gap-3">
                            <select
                              value={editDraft.type}
                              onChange={(e) =>
                                setEditDraft((p) => ({
                                  ...p,
                                  type: e.target.value,
                                }))
                              }
                              className="h-8 px-3 rounded-lg border border-gray-200 text-xs"
                            >
                              {QUESTION_TYPES.map((t) => (
                                <option key={t} value={t}>
                                  {t}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={savingQuestion}
                              onClick={handleSaveEditQuestion}
                              className="px-3.5 py-1.5 rounded-lg bg-[#1D4B2C] text-white text-xs font-semibold cursor-pointer"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingQuestionId(null)}
                              className="px-3.5 py-1.5 rounded-lg bg-gray-100 text-gray-700 text-xs font-semibold cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-4">
                          <div className="space-y-2">
                            <p className="text-xs font-bold text-gray-900">
                              <span className="font-mono text-[#1D4B2C] mr-1.5">
                                Q{idx + 1}.
                              </span>
                              {q.question_text}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="px-2 py-0.5 rounded-full bg-gray-100 border border-gray-200 text-gray-700 text-[10px] font-semibold">
                                {q.question_type}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                  q.is_required
                                    ? 'bg-[#E1EFE6] text-[#1D4B2C] border-[#C5D9CE]'
                                    : 'bg-gray-50 text-gray-500 border-gray-200'
                                }`}
                              >
                                {q.is_required ? 'Required' : 'Optional'}
                              </span>
                            </div>
                            {isChoiceType(q.question_type) &&
                              opts.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                  {opts.map((opt) => (
                                    <span
                                      key={opt}
                                      className="px-2 py-0.5 rounded-lg border border-gray-200 bg-gray-50 text-[10px] text-gray-600"
                                    >
                                      {opt}
                                    </span>
                                  ))}
                                </div>
                              )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={!isSchoolYearActive}
                              onClick={() => {
                                setEditingQuestionId(q.question_id);
                                setEditDraft({
                                  text: q.question_text || '',
                                  type:
                                    q.question_type ||
                                    'Multiple Choice (Radio Button)',
                                  required: Boolean(q.is_required),
                                  options: parseQuestionOptions(q),
                                });
                              }}
                              className="p-2 rounded-lg text-gray-500 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] disabled:opacity-40 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={
                                !isSchoolYearActive ||
                                deletingQuestionId === q.question_id
                              }
                              onClick={() =>
                                handleDeleteQuestion(q.question_id)
                              }
                              className="p-2 rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </SidebarLayout>
  );
}