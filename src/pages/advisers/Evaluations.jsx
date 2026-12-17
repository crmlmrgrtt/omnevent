import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Lock,
  ChevronDown,
  Download,
  Search,
  CheckSquare,
  CircleDot,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  MessageSquareText,
  BarChart3,
  ListChecks,
  X,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { ADVISER_NAV_ITEMS } from './Overview';

const DEFAULT_SEMESTER_OPTIONS = ['1st Semester', '2nd Semester'];

const EMPTY_SUMMARY = {
  totalResponses: 0,
  totalChoiceAnswers: 0,
  eligibleParticipants: 0,
  registeredParticipants: 0,
  certificatesIssued: 0,
  responseRate: 0,
  latestSubmittedAt: null,
};

function isSummerSemester(sem) {
  return String(sem || '').trim().toLowerCase().includes('summer');
}

function sanitizeSemester(sem) {
  const clean = String(sem || '').trim();
  if (!clean || isSummerSemester(clean)) return '';
  const lower = clean.toLowerCase();
  if (lower === '1st' || lower === '1st sem' || lower === '1st semester') {
    return '1st Semester';
  }
  if (lower === '2nd' || lower === '2nd sem' || lower === '2nd semester') {
    return '2nd Semester';
  }
  return clean;
}

const normalizeSchoolYear = (sy) =>
  String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .replace(/\s+/g, '')
    .trim();

const formatDisplaySchoolYear = (sy) => {
  const clean = normalizeSchoolYear(sy);
  const match = clean.match(/^(\d{4})-(\d{4})$/);
  return match ? `${match[1]} – ${match[2]}` : clean || 'All Academic Years';
};

function compareAcademicYearsDesc(a, b) {
  return String(b || '').localeCompare(String(a || ''), undefined, {
    numeric: true,
  });
}

function isChoiceType(type = '') {
  const lower = String(type || '').toLowerCase();
  return (
    lower.includes('multiple') ||
    lower.includes('radio') ||
    lower.includes('check') ||
    lower.includes('choice')
  );
}

function isCheckboxType(type = '', choiceMode = '') {
  const lowerType = String(type || '').toLowerCase();
  const lowerMode = String(choiceMode || '').toLowerCase();
  return lowerType.includes('check') || lowerMode === 'checkbox';
}

function parseQuestionOptions(rawOptions) {
  if (Array.isArray(rawOptions)) {
    return rawOptions
      .map((item) =>
        typeof item === 'string'
          ? item
          : String(item?.label ?? item?.text ?? item?.option_text ?? item?.value ?? '')
      )
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof rawOptions === 'string' && rawOptions.trim()) {
    try {
      const parsed = JSON.parse(rawOptions);
      if (Array.isArray(parsed)) return parseQuestionOptions(parsed);
    } catch {
      // Fallback to delimited string
    }
    return rawOptions
      .split(/\r?\n|\|/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function parseMultiSelectAnswer(rawVal, allowMulti = false) {
  if (Array.isArray(rawVal)) {
    return rawVal.map((v) => String(v || '').trim()).filter(Boolean);
  }
  const str = String(rawVal ?? '').trim();
  if (!str) return [];

  if (allowMulti) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v || '').trim()).filter(Boolean);
      }
    } catch {
      // Fallback to delimiter split
    }
    return str
      .split(/\s*[|;,]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  return [str];
}

function extractAcademicYearRowsFromDatabase(sourceObj = {}) {
  if (!sourceObj || typeof sourceObj !== 'object') return [];
  const rawRows = Array.isArray(sourceObj.academic_years)
    ? sourceObj.academic_years
    : Array.isArray(sourceObj.academicYears)
      ? sourceObj.academicYears
      : [];

  return rawRows.filter(
    (row) => row && typeof row === 'object' && Boolean(row.school_year)
  );
}

function getNumericAcademicYearId(row) {
  if (!row || typeof row !== 'object') return null;
  const num = Number(row.academic_year_id);
  return Number.isFinite(num) ? num : null;
}

function sortAcademicYearRowsByInsertionOrder(rows = []) {
  return [...rows].sort((a, b) => {
    const idA = getNumericAcademicYearId(a);
    const idB = getNumericAcademicYearId(b);
    if (idA !== null && idB !== null && idA !== idB) {
      return idA - idB;
    }
    const createdA = a?.created_at ? new Date(a.created_at).getTime() : 0;
    const createdB = b?.created_at ? new Date(b.created_at).getTime() : 0;
    return createdA - createdB;
  });
}

function getLastAcademicYearRow(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const ordered = sortAcademicYearRowsByInsertionOrder(rows);
  return ordered[ordered.length - 1] || null;
}

function extractSchoolYearsFromRows(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const years = rows
    .map((row) => normalizeSchoolYear(row?.school_year || ''))
    .filter(Boolean);

  return Array.from(new Set(years)).sort(compareAcademicYearsDesc);
}

function pickLastAcademicYearAndSemester(rows = []) {
  const lastRow = getLastAcademicYearRow(rows);
  if (!lastRow) {
    return { schoolYear: '', semester: '' };
  }

  return {
    schoolYear: normalizeSchoolYear(lastRow.school_year || ''),
    semester: sanitizeSemester(lastRow.active_semester || ''),
  };
}

function getEventDateValue(ev) {
  if (!ev || typeof ev !== 'object') return '';
  if (ev.event_date) return ev.event_date;
  if (ev.active_clearance?.event_date) return ev.active_clearance.event_date;
  if (Array.isArray(ev.facility_clearances) && ev.facility_clearances.length > 0) {
    const approved = ev.facility_clearances.find(
      (c) => String(c?.clearance_status || '').toLowerCase() === 'approved'
    );
    const first = approved || ev.facility_clearances[0];
    if (first?.event_date) return first.event_date;
  }
  return ev.start_date || ev.created_at || '';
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

function resolveEventSchoolYear(ev) {
  const explicitSY = normalizeSchoolYear(
    ev?.school_year ?? ev?.schoolYear ?? ev?.academic_year ?? ''
  );
  if (explicitSY) return explicitSY;
  return getSchoolYearFromDate(getEventDateValue(ev));
}

function resolveEventSemester(ev) {
  const explicit = sanitizeSemester(
    ev?.semester ?? ev?.term ?? ev?.active_semester ?? ''
  );
  if (explicit) return explicit;

  const dateStr = getEventDateValue(ev);
  if (!dateStr) return '';
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const month = match
    ? Number(match[2])
    : (() => {
        const dt = new Date(dateStr);
        return Number.isNaN(dt.getTime()) ? 0 : dt.getMonth() + 1;
      })();

  if (month >= 8 && month <= 12) return '1st Semester';
  if (month >= 1 && month <= 5) return '2nd Semester';
  return '';
}

function matchesEventTerm(ev, targetSY, targetSem) {
  if (!ev || typeof ev !== 'object') return false;
  if (isSummerSemester(ev?.semester ?? ev?.term)) return false;

  const cleanTargetSY = normalizeSchoolYear(targetSY);
  const cleanTargetSem = sanitizeSemester(targetSem);

  if (cleanTargetSY) {
    const resolvedSY = resolveEventSchoolYear(ev);
    if (!resolvedSY || resolvedSY !== cleanTargetSY) {
      return false;
    }
  }

  if (cleanTargetSem) {
    const resolvedSem = resolveEventSemester(ev);
    if (!resolvedSem || resolvedSem.toLowerCase() !== cleanTargetSem.toLowerCase()) {
      return false;
    }
  }

  return true;
}

function isCompletedEvent(ev) {
  if (!ev || typeof ev !== 'object') return false;
  if (Boolean(ev.evaluation_unlocked) || Boolean(ev.is_completed)) return true;

  const statusCandidates = [
    ev.approval_status,
    ev.event_status,
    ev.oversight_status,
    ev.status,
    ev.status_label,
  ]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  return statusCandidates.some(
    (s) => s === 'completed' || s.startsWith('completed')
  );
}

function formatCompactDate(dateStr) {
  if (!dateStr) return 'Date TBA';
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const dt = y && m && d ? new Date(y, m - 1, d) : new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return String(dateStr);
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatCommentTimestamp(ts) {
  if (!ts) return 'Submitted post-event';
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return String(ts);
  const datePart = dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
  const timePart = dt.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${datePart} · ${timePart}`;
}

function formatGFormsTimestamp(ts) {
  if (!ts) return '';
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return String(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}/${pad(dt.getMonth() + 1)}/${pad(dt.getDate())} ${pad(
    dt.getHours()
  )}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
}

function escapeCsvCell(val) {
  return `"${String(val ?? '').replace(/"/g, '""')}"`;
}

export default function AdviserEvaluations() {
  const { profile } = useAuth();

  const departmentId = Number(profile?.department_id || 0);

  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);
  const lastAcademicYearAppliedRef = useRef(false);

  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [availableSchoolYears, setAvailableSchoolYears] = useState([]);
  const [semesterBySchoolYear, setSemesterBySchoolYear] = useState({});
  const [availableSemesters, setAvailableSemesters] = useState(
    DEFAULT_SEMESTER_OPTIONS
  );
  const [termsLoaded, setTermsLoaded] = useState(false);

  const [departmentInfo, setDepartmentInfo] = useState(null);
  const [completedEvents, setCompletedEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState('');
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [commentSearch, setCommentSearch] = useState('');

  const [summary, setSummary] = useState(EMPTY_SUMMARY);
  const [choiceBreakdowns, setChoiceBreakdowns] = useState([]);
  const [comments, setComments] = useState([]);
  const [formQuestions, setFormQuestions] = useState([]);
  const [formResponses, setFormResponses] = useState([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const normalizedSchoolYear = useMemo(
    () => normalizeSchoolYear(schoolYear),
    [schoolYear]
  );

  const departmentName =
    departmentInfo?.department_name ||
    profile?.departments?.department_name ||
    'School of Information Technology';

  const clearEvaluationDetails = useCallback((keepEventId = false) => {
    setSelectedEvent(null);
    if (!keepEventId) {
      setSelectedEventId('');
    }
    setSummary(EMPTY_SUMMARY);
    setChoiceBreakdowns([]);
    setComments([]);
    setFormQuestions([]);
    setFormResponses([]);
  }, []);

  const handleSchoolYearFilterChange = useCallback(
    (nextVal) => {
      userSelectedSYRef.current = true;
      clearEvaluationDetails(false);
      const cleanSY = normalizeSchoolYear(nextVal);
      setSchoolYear(cleanSY);

      if (!userSelectedSemRef.current && cleanSY && semesterBySchoolYear[cleanSY]) {
        setSemester(semesterBySchoolYear[cleanSY]);
      }
    },
    [clearEvaluationDetails, semesterBySchoolYear]
  );

  const handleSemesterChange = useCallback(
    (nextSem) => {
      userSelectedSemRef.current = true;
      clearEvaluationDetails(false);
      setSemester(sanitizeSemester(nextSem));
    },
    [clearEvaluationDetails]
  );

  useEffect(() => {
    let active = true;

    async function loadAcademicYearsFromTable() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId,
          table: 'academic_years',
          sourceTable: 'academic_years',
        });
        const termData = res?.data || res || {};
        const ayRows = extractAcademicYearRowsFromDatabase(termData);
        const yearsFromTable = extractSchoolYearsFromRows(ayRows);
        const lastTerm = pickLastAcademicYearAndSemester(ayRows);

        const semMap = {};
        const semsFromTable = [];
        sortAcademicYearRowsByInsertionOrder(ayRows).forEach((row) => {
          const sy = normalizeSchoolYear(row?.school_year || '');
          const sem = sanitizeSemester(row?.active_semester || '');
          if (sy && sem) {
            semMap[sy] = sem;
          }
          if (sem && !semsFromTable.includes(sem)) {
            semsFromTable.push(sem);
          }
        });

        if (!active) return;

        setAvailableSchoolYears(yearsFromTable);
        setSemesterBySchoolYear(semMap);
        if (semsFromTable.length > 0 || lastTerm.semester) {
          setAvailableSemesters(
            Array.from(
              new Set([
                ...DEFAULT_SEMESTER_OPTIONS,
                ...(lastTerm.semester ? [lastTerm.semester] : []),
                ...semsFromTable,
              ])
            )
          );
        }

        if (!lastAcademicYearAppliedRef.current) {
          lastAcademicYearAppliedRef.current = true;
          if (!userSelectedSYRef.current) {
            setSchoolYear(lastTerm.schoolYear);
          }
          if (!userSelectedSemRef.current) {
            setSemester(lastTerm.semester);
          }
        }
      } catch {
        if (!active) return;
        setAvailableSchoolYears([]);
        if (!lastAcademicYearAppliedRef.current) {
          lastAcademicYearAppliedRef.current = true;
          if (!userSelectedSYRef.current) setSchoolYear('');
          if (!userSelectedSemRef.current) setSemester('');
        }
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicYearsFromTable();
    return () => {
      active = false;
    };
  }, [departmentId]);

  const loadEvaluations = useCallback(
    async (overrideEventId = null, isManualRefresh = false) => {
      if (!departmentId) {
        setCompletedEvents([]);
        clearEvaluationDetails(false);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);
      setErrorMsg('');

      try {
        const targetEvId =
          overrideEventId !== null ? overrideEventId : selectedEventId;
        const targetSY = normalizedSchoolYear;
        const cleanSem = sanitizeSemester(semester);

        const data = await callProxy('getAdviserDepartmentEvaluations', {
          department_id: departmentId,
          departmentId,
          school_year: targetSY || undefined,
          schoolYear: targetSY || undefined,
          semester: cleanSem || undefined,
          event_id: targetEvId || undefined,
          only_completed: true,
        });

        const payload = data?.data ?? data ?? {};

        setDepartmentInfo(payload?.department || null);

        const payloadAyRows = extractAcademicYearRowsFromDatabase(payload);
        if (payloadAyRows.length > 0) {
          const yearsFromPayload = extractSchoolYearsFromRows(payloadAyRows);
          setAvailableSchoolYears(yearsFromPayload);

          const semMap = {};
          sortAcademicYearRowsByInsertionOrder(payloadAyRows).forEach((row) => {
            const sy = normalizeSchoolYear(row?.school_year || '');
            const sem = sanitizeSemester(row?.active_semester || '');
            if (sy && sem) semMap[sy] = sem;
          });
          setSemesterBySchoolYear((prev) => ({ ...prev, ...semMap }));

          if (!lastAcademicYearAppliedRef.current) {
            const lastTerm = pickLastAcademicYearAndSemester(payloadAyRows);
            lastAcademicYearAppliedRef.current = true;
            if (!userSelectedSYRef.current) {
              setSchoolYear(lastTerm.schoolYear);
            }
            if (!userSelectedSemRef.current) {
              setSemester(lastTerm.semester);
            }
          }
        }

        const rawList = Array.isArray(payload?.completedEvents)
          ? payload.completedEvents
          : Array.isArray(payload?.events)
            ? payload.events
            : [];

        const normalizedList = rawList.map((ev) => ({
          ...ev,
          event_date: getEventDateValue(ev),
        }));

        const strictlyCompleted = normalizedList.filter(
          (ev) =>
            isCompletedEvent(ev) && !isSummerSemester(ev?.semester ?? ev?.term)
        );
        setCompletedEvents(strictlyCompleted);

        const termMatchingCompleted = strictlyCompleted.filter((ev) =>
          matchesEventTerm(ev, targetSY, cleanSem)
        );

        const candidateEvent =
          (targetEvId &&
            termMatchingCompleted.find(
              (ev) => String(ev.event_id) === String(targetEvId)
            )) ||
          (payload?.selectedEvent &&
          isCompletedEvent(payload.selectedEvent) &&
          matchesEventTerm(payload.selectedEvent, targetSY, cleanSem)
            ? {
                ...payload.selectedEvent,
                event_date: getEventDateValue(payload.selectedEvent),
              }
            : null) ||
          termMatchingCompleted[0] ||
          null;

        if (!candidateEvent || !isCompletedEvent(candidateEvent)) {
          clearEvaluationDetails(false);
        } else {
          if (
            !targetEvId &&
            payload?.selectedEvent?.event_id &&
            String(payload.selectedEvent.event_id) !==
              String(candidateEvent.event_id)
          ) {
            setSelectedEventId(String(candidateEvent.event_id));
            return;
          }

          const rawSummary = payload?.summary || {};
          const eligibleCount = Number(
            rawSummary.eligibleParticipants ??
              rawSummary.attendance_count ??
              candidateEvent.attendance_count ??
              0
          );

          const respondentsCount = Number(
            rawSummary.totalResponses ??
              rawSummary.respondents_count ??
              candidateEvent.respondents_count ??
              0
          );

          const registeredCount = Number(
            rawSummary.registeredParticipants ??
              rawSummary.registered_count ??
              candidateEvent.registered_count ??
              eligibleCount
          );

          const issuedCertsCount = Number(
            rawSummary.certificatesIssued ??
              rawSummary.certificates_issued ??
              candidateEvent.certificates_issued ??
              respondentsCount
          );

          const rawFormQuestions = Array.isArray(payload?.form_questions)
            ? payload.form_questions
            : Array.isArray(payload?.formQuestions)
              ? payload.formQuestions
              : Array.isArray(payload?.questionAverages)
                ? payload.questionAverages
                : Array.isArray(payload?.question_breakdown)
                  ? payload.question_breakdown
                  : [];

          const normalizedFormQuestions = rawFormQuestions.map((q, idx) => ({
            question_id: q.question_id ?? idx + 1,
            code: q.code || `Q${idx + 1}`,
            question_text: q.question_text ?? q.statement ?? '',
            statement: q.statement ?? q.question_text ?? '',
            question_type: q.question_type ?? q.type ?? 'Multiple Choice',
            choice_mode:
              q.choice_mode ??
              q.choiceMode ??
              (isCheckboxType(q.question_type ?? q.type) ? 'checkbox' : 'radio'),
            options: parseQuestionOptions(
              q.options ?? q.choices ?? q.question_options ?? q.options_json
            ),
            option_counts: q.option_counts ?? q.distribution ?? null,
            responsesCount: Number(
              q.responsesCount ?? q.responses_count ?? respondentsCount
            ),
          }));

          const rawFormResponses = Array.isArray(payload?.form_responses)
            ? payload.form_responses
            : Array.isArray(payload?.formResponses)
              ? payload.formResponses
              : [];
          const eventFormResponses = rawFormResponses.filter(
            (sub) =>
              !sub.event_id ||
              String(sub.event_id) === String(candidateEvent.event_id)
          );

          // Build per-question Multiple Choice (Radio & Checkbox) percentage breakdowns
          let totalChoiceAnswers = 0;
          const computedBreakdowns = normalizedFormQuestions
            .filter((q) => isChoiceType(q.question_type))
            .map((q) => {
              const allowMulti = isCheckboxType(q.question_type, q.choice_mode);
              const countsMap = new Map();

              // Seed configured options with 0
              q.options.forEach((opt) => {
                countsMap.set(opt, 0);
              });

              let respondentsWhoAnswered = 0;

              if (eventFormResponses.length > 0) {
                eventFormResponses.forEach((sub) => {
                  const rawAns = sub.answers?.[String(q.question_id)];
                  const selections = parseMultiSelectAnswer(rawAns, allowMulti);
                  if (selections.length > 0) {
                    respondentsWhoAnswered += 1;
                    selections.forEach((choice) => {
                      const matchedKey =
                        Array.from(countsMap.keys()).find(
                          (k) => k.toLowerCase() === choice.toLowerCase()
                        ) || choice;
                      countsMap.set(
                        matchedKey,
                        (countsMap.get(matchedKey) || 0) + 1
                      );
                      totalChoiceAnswers += 1;
                    });
                  }
                });
              } else if (
                q.option_counts &&
                typeof q.option_counts === 'object'
              ) {
                Object.entries(q.option_counts).forEach(([opt, cnt]) => {
                  const num = Number(cnt || 0);
                  countsMap.set(opt, num);
                  totalChoiceAnswers += num;
                });
                respondentsWhoAnswered = Number(q.responsesCount || 0);
              }

              const totalSelections = Array.from(countsMap.values()).reduce(
                (a, b) => a + b,
                0
              );
              const denominator =
                respondentsWhoAnswered > 0
                  ? respondentsWhoAnswered
                  : totalSelections;

              const optionStats = Array.from(countsMap.entries())
                .map(([label, count]) => ({
                  label,
                  count,
                  pct:
                    denominator > 0
                      ? Math.round((count / denominator) * 100)
                      : 0,
                }))
                .sort((a, b) => b.count - a.count);

              return {
                question_id: q.question_id,
                code: q.code,
                statement: q.statement || q.question_text,
                isCheckbox: allowMulti,
                typeLabel: allowMulti
                  ? 'Multiple Choice (Check Box)'
                  : 'Multiple Choice (Radio)',
                respondentsCount: respondentsWhoAnswered,
                totalSelections,
                options: optionStats,
                topOption:
                  optionStats.length > 0 && optionStats[0].count > 0
                    ? optionStats[0]
                    : null,
              };
            });

          const rawComments = Array.isArray(payload?.comments)
            ? payload.comments
            : [];
          const normalizedComments = rawComments
            .filter(
              (c) =>
                !c.event_id ||
                String(c.event_id) === String(candidateEvent.event_id)
            )
            .map((c, idx) => ({
              id: c.id ?? c.response_id ?? `comment-${idx}`,
              authorLabel:
                c.authorLabel || c.respondent_label || 'Anonymous student',
              questionText: c.questionText || c.question_text || '',
              comment: c.comment ?? c.comment_text ?? '',
              submitted_at: c.submitted_at ?? null,
            }));

          const latestTs =
            rawSummary.latestSubmittedAt ||
            normalizedComments[0]?.submitted_at ||
            null;

          setSelectedEvent({
            ...candidateEvent,
            status_label: 'Completed',
            is_completed: true,
          });
          setSelectedEventId(String(candidateEvent.event_id));
          setSummary({
            totalResponses: respondentsCount,
            totalChoiceAnswers,
            eligibleParticipants: eligibleCount,
            registeredParticipants: registeredCount,
            certificatesIssued: issuedCertsCount,
            responseRate: Number(
              rawSummary.responseRate ??
                rawSummary.response_rate_pct ??
                candidateEvent.response_rate_pct ??
                (eligibleCount > 0
                  ? Math.min(
                      100,
                      Math.round((respondentsCount / eligibleCount) * 100)
                    )
                  : 0)
            ),
            latestSubmittedAt: latestTs,
          });
          setChoiceBreakdowns(computedBreakdowns);
          setComments(normalizedComments);
          setFormQuestions(normalizedFormQuestions);
          setFormResponses(eventFormResponses);
        }

        setLastUpdatedAt(new Date());
      } catch (err) {
        clearEvaluationDetails(true);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Failed to load department evaluations.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      departmentId,
      normalizedSchoolYear,
      semester,
      selectedEventId,
      clearEvaluationDetails,
    ]
  );

  useEffect(() => {
    if (!termsLoaded) return;
    loadEvaluations();
  }, [termsLoaded, loadEvaluations]);

  const semesterOptions = useMemo(() => {
    const base =
      availableSemesters.length > 0
        ? availableSemesters.map(sanitizeSemester).filter(Boolean)
        : DEFAULT_SEMESTER_OPTIONS;
    const cleanSem = sanitizeSemester(semester);
    const merged =
      cleanSem && !base.includes(cleanSem) ? [cleanSem, ...base] : base;
    return Array.from(new Set([...merged, ...DEFAULT_SEMESTER_OPTIONS]));
  }, [availableSemesters, semester]);

  const termScopedCompletedEvents = useMemo(() => {
    const targetSY = normalizedSchoolYear;
    const targetSem = sanitizeSemester(semester);
    return completedEvents.filter((ev) =>
      matchesEventTerm(ev, targetSY, targetSem)
    );
  }, [completedEvents, normalizedSchoolYear, semester]);

  const filteredComments = useMemo(() => {
    const q = commentSearch.trim().toLowerCase();
    if (!q) return comments;
    return comments.filter(
      (c) =>
        String(c.comment || '').toLowerCase().includes(q) ||
        String(c.questionText || '').toLowerCase().includes(q)
    );
  }, [comments, commentSearch]);

  const hasCompletedEvent = Boolean(isCompletedEvent(selectedEvent));
  const displaySY = normalizedSchoolYear
    ? formatDisplaySchoolYear(normalizedSchoolYear)
    : 'All Academic Years';
  const displaySem = sanitizeSemester(semester) || 'All Semesters';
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

  const handleExportEvaluationReport = () => {
    if (!hasCompletedEvent || !selectedEvent) return;

    const headers = [
      escapeCsvCell('Timestamp'),
      escapeCsvCell('Student Name'),
      escapeCsvCell('DWCC ID'),
      ...formQuestions.map((q) =>
        escapeCsvCell(q.question_text || q.statement || '')
      ),
    ];

    const eventScopedSubmissions = formResponses.filter(
      (sub) =>
        !sub.event_id || String(sub.event_id) === String(selectedEvent.event_id)
    );

    const rows = eventScopedSubmissions.map((sub) => [
      escapeCsvCell(formatGFormsTimestamp(sub.submitted_at)),
      escapeCsvCell(sub.student_name || 'Anonymous Student'),
      escapeCsvCell(sub.dwcc_id_number || '—'),
      ...formQuestions.map((q) =>
        escapeCsvCell(sub.answers?.[String(q.question_id)] ?? '')
      ),
    ]);

    const csvContent =
      '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeSlug = String(selectedEvent.title || selectedEvent.event_id)
      .replace(/[^a-z0-9-_]+/gi, '_')
      .replace(/^_+|_+$/g, '');
    link.href = url;
    link.download = `${safeSlug || selectedEvent.event_id}-evaluation-responses.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const headerSelectors = (
    <div className="flex items-center gap-4 lg:gap-5 flex-wrap">
      <div className="flex items-center gap-5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-3.5 py-1.5">
        <div>
          <label
            htmlFor="adviser-school-year"
            className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
          >
            ACADEMIC YEAR
          </label>
          <select
            id="adviser-school-year"
            value={normalizedSchoolYear}
            onChange={(e) => handleSchoolYearFilterChange(e.target.value)}
            className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
          >
            <option value="">All Academic Years</option>
            {availableSchoolYears.map((yr) => {
              const norm = normalizeSchoolYear(yr);
              return (
                <option key={norm} value={norm}>
                  {formatDisplaySchoolYear(norm)}
                </option>
              );
            })}
          </select>
        </div>

        <div className="h-6 w-px bg-[#C6DFCF]" />

        <div>
          <label
            htmlFor="adviser-semester"
            className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
          >
            SEMESTER
          </label>
          <select
            id="adviser-semester"
            value={sanitizeSemester(semester)}
            onChange={(e) => handleSemesterChange(e.target.value)}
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
    </div>
  );

  return (
    <SidebarLayout
      portalLabel="DEPARTMENT ADVISER"
      sectionLabel="WORKSPACE"
      navItems={ADVISER_NAV_ITEMS}
      headerTitle="Department Evaluations"
      headerSubtitle="Post-event student feedback analytics and choice breakdowns"
      headerCenter={headerSelectors}
      footerTagline={`Department-scoped access · ${departmentName}`}
    >
      <div className="space-y-6">
        {/* INSTITUTIONAL BANNER HEADER */}
        <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE8E0] pb-4">
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                DIVINE WORD COLLEGE OF CALAPAN · {departmentName.toUpperCase()}
              </p>
              <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 mt-1">
                Department Evaluations
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Review multiple-choice (radio &amp; checkbox) percentage distributions and open-text student feedback for{' '}
                <span className="font-semibold text-gray-900">
                  {activeTermLabel}
                </span>
                .
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => loadEvaluations(selectedEventId, true)}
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
                disabled={!hasCompletedEvent || loading}
                onClick={handleExportEvaluationReport}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors shadow-2xs disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Event Report (CSV)</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 text-xs">
            <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  Academic Term
                </p>
                <p className="font-bold text-gray-900 mt-0.5">
                  {activeTermLabel}
                </p>
              </div>
              {!loading && termScopedCompletedEvents.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums">
                  <CheckCircle2 className="w-3 h-3" />
                  {termScopedCompletedEvents.length} completed{' '}
                  {termScopedCompletedEvents.length === 1 ? 'event' : 'events'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                  <AlertCircle className="w-3 h-3" />
                  Awaiting completed events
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

        {/* ERROR BANNER */}
        {errorMsg && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        {/* COMPLETED EVENT SELECTOR */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="completedEventSelect"
              className="text-xs font-semibold text-gray-700"
            >
              Completed Event
            </label>
            <span className="text-[11px] text-gray-400 tabular-nums">
              {termScopedCompletedEvents.length} completed events available
            </span>
          </div>

          <div className="relative">
            <select
              id="completedEventSelect"
              value={selectedEventId}
              onChange={(e) => {
                const nextId = e.target.value;
                if (!nextId) {
                  clearEvaluationDetails(false);
                  return;
                }
                setSelectedEventId(nextId);
                loadEvaluations(nextId);
              }}
              disabled={termScopedCompletedEvents.length === 0}
              className="w-full appearance-none rounded-xl border border-gray-200 bg-white pl-3.5 pr-28 py-2.5 text-xs font-medium text-gray-900 focus:outline-none focus:border-[#1D4B2C] disabled:bg-gray-50 disabled:text-gray-400 cursor-pointer"
            >
              {termScopedCompletedEvents.length === 0 ? (
                <option value="">
                  No completed events available for {activeTermLabel}
                </option>
              ) : (
                termScopedCompletedEvents.map((ev) => (
                  <option key={ev.event_id} value={String(ev.event_id)}>
                    {ev.title} — {ev.event_id} ·{' '}
                    {formatCompactDate(ev.event_date)}
                  </option>
                ))
              )}
            </select>

            {hasCompletedEvent && (
              <span className="pointer-events-none absolute right-9 top-1/2 -translate-y-1/2 inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] text-[10.5px] font-semibold">
                Completed
              </span>
            )}
            <ChevronDown className="pointer-events-none w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
          </div>
        </section>

        {/* 3-CARD KPI SUMMARY STRIP */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Card 1: Choice Questions */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Choice questions
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading
                  ? '—'
                  : hasCompletedEvent
                    ? choiceBreakdowns.length
                    : 0}
              </p>
              <p className="text-[11px] font-medium text-[#1D4B2C] mt-1 tabular-nums">
                {loading
                  ? 'Loading choice breakdown...'
                  : hasCompletedEvent
                    ? `${summary.totalChoiceAnswers} total selections recorded`
                    : 'Available once event completes'}
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <ListChecks className="w-4 h-4" />
            </div>
          </div>

          {/* Card 2: Total Responses */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Total responses
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : hasCompletedEvent ? summary.totalResponses : 0}
              </p>
              <p className="text-[11px] text-gray-400 mt-1 tabular-nums">
                {hasCompletedEvent
                  ? `${comments.length} open-text comments submitted`
                  : 'No submissions yet'}
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <MessageSquareText className="w-4 h-4" />
            </div>
          </div>

          {/* Card 3: Response Rate */}
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-gray-500">Response rate</p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading
                  ? '—'
                  : hasCompletedEvent
                    ? `${summary.responseRate}%`
                    : '0%'}
              </p>
              <div className="mt-1 space-y-1.5">
                <p className="text-[11px] text-[#1D4B2C] font-medium tabular-nums truncate">
                  {hasCompletedEvent
                    ? `${summary.totalResponses} of ${summary.eligibleParticipants} checked-in attendees`
                    : '0 of 0 checked-in attendees'}
                </p>
                <div className="h-1.5 w-full rounded-full bg-gray-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#1D4B2C] transition-all"
                    style={{
                      width: `${
                        hasCompletedEvent
                          ? Math.min(100, Number(summary.responseRate || 0))
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4" />
            </div>
          </div>
        </div>

        {/* PARTICIPATION FUNNEL */}
        {hasCompletedEvent && !loading && (
          <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-4">
            <div className="border-b border-gray-100 pb-3">
              <h2 className="text-base font-bold text-gray-900">
                Participation Funnel
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Checked-in attendee evaluation completion status
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center">
              <div className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-3.5">
                <p className="text-[11px] font-medium text-gray-500">
                  Checked-In
                </p>
                <p className="text-lg font-bold text-gray-900 mt-1 tabular-nums">
                  {summary.eligibleParticipants}
                </p>
                <p className="text-[10px] text-gray-400 mt-0.5">
                  Verified attendance
                </p>
              </div>

              <div className="rounded-xl border border-[#C5D9CE] bg-[#F7FAF8] p-3.5">
                <p className="text-[11px] font-medium text-gray-500">
                  Evaluated
                </p>
                <p className="text-lg font-bold text-[#1D4B2C] mt-1 tabular-nums">
                  {summary.totalResponses}
                </p>
                <p className="text-[10px] text-[#1D4B2C]/80 mt-0.5 tabular-nums">
                  {summary.responseRate}% completion
                </p>
              </div>

              <div className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-3.5">
                <p className="text-[11px] font-medium text-gray-500">
                  Pending Eval
                </p>
                <p className="text-lg font-bold text-amber-700 mt-1 tabular-nums">
                  {Math.max(
                    0,
                    summary.eligibleParticipants - summary.totalResponses
                  )}
                </p>
                <p className="text-[10px] text-gray-400 mt-0.5">
                  Awaiting submission
                </p>
              </div>
            </div>
          </section>
        )}

        {/* MAIN SPLIT SECTION: MULTIPLE CHOICE BREAKDOWN + OPEN-ENDED COMMENTS */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Multiple Choice (Radio & Checkbox) Percentages */}
          <section className="lg:col-span-7 rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
            <div className="border-b border-gray-100 pb-4">
              <h2 className="text-base font-bold text-gray-900">
                Multiple Choice Breakdown (Radio &amp; Check Box)
              </h2>
              <p className="text-xs text-gray-500 mt-1 tabular-nums">
                Selection percentages across {hasCompletedEvent ? summary.totalResponses : 0} responses
              </p>
            </div>

            {loading ? (
              <p className="py-8 text-center text-xs text-gray-400">
                Loading choice distributions...
              </p>
            ) : !hasCompletedEvent ? (
              <div className="rounded-xl border border-dashed border-gray-200 bg-[#FAFDFB] p-6 text-center text-xs text-gray-400">
                Evaluations are not loaded until an event is marked as{' '}
                <strong>Completed</strong> for <strong>{activeTermLabel}</strong>.
              </div>
            ) : choiceBreakdowns.length === 0 ? (
              <p className="py-8 text-center text-xs text-gray-400">
                No multiple choice (radio or checkbox) questions found for this event.
              </p>
            ) : (
              <div className="space-y-4">
                {choiceBreakdowns.map((q) => (
                  <div
                    key={q.question_id}
                    className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2">
                        <span className="inline-block px-1.5 py-0.5 rounded bg-[#E1EFE6] text-[#1D4B2C] font-mono text-[10.5px] font-semibold shrink-0 mt-0.5">
                          {q.code}
                        </span>
                        <p className="text-xs font-semibold text-gray-900 leading-snug">
                          {q.statement}
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-gray-200 text-[10px] font-semibold text-gray-600 shrink-0">
                        {q.isCheckbox ? (
                          <CheckSquare className="w-3 h-3 text-[#1D4B2C]" />
                        ) : (
                          <CircleDot className="w-3 h-3 text-[#1D4B2C]" />
                        )}
                        {q.isCheckbox ? 'Check Box' : 'Radio'}
                      </span>
                    </div>

                    {q.options.length === 0 ? (
                      <p className="text-[11px] text-gray-400 italic pl-7">
                        No responses recorded for this question yet.
                      </p>
                    ) : (
                      <div className="space-y-2.5 pl-1">
                        {q.options.map((opt) => (
                          <div key={opt.label} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="text-gray-700 font-medium flex items-center gap-1.5">
                                <span
                                  aria-hidden="true"
                                  className={`w-2.5 h-2.5 border border-[#1D4B2C]/60 shrink-0 ${
                                    q.isCheckbox
                                      ? 'rounded-[2px]'
                                      : 'rounded-full'
                                  }`}
                                />
                                {opt.label}
                              </span>
                              <span className="text-gray-900 font-semibold tabular-nums shrink-0">
                                {opt.count}{' '}
                                <span className="text-gray-500 font-normal">
                                  ({opt.pct}%)
                                </span>
                              </span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-[#E8F1EC] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[#1D4B2C] transition-all"
                                style={{ width: `${opt.pct}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <p className="text-[10.5px] text-gray-400 pt-1 tabular-nums">
                      {q.respondentsCount} respondent
                      {q.respondentsCount === 1 ? '' : 's'} ·{' '}
                      {q.totalSelections} selection
                      {q.totalSelections === 1 ? '' : 's'}
                      {q.isCheckbox ? ' (multiple answers allowed)' : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Open-Ended Text Comments */}
          <section className="lg:col-span-5 rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-4">
            <div className="flex items-start justify-between gap-2 border-b border-gray-100 pb-4">
              <div>
                <h2 className="text-base font-bold text-gray-900">
                  Open-Ended Student Comments
                </h2>
                <p className="text-xs text-gray-500 mt-1 tabular-nums">
                  {hasCompletedEvent ? filteredComments.length : 0} written{' '}
                  {(hasCompletedEvent ? filteredComments.length : 0) === 1
                    ? 'comment'
                    : 'comments'}{' '}
                  · Anonymous
                </p>
              </div>
              <span className="text-[11px] font-medium text-gray-400 shrink-0">
                Newest first
              </span>
            </div>

            {hasCompletedEvent && comments.length > 0 && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={commentSearch}
                  onChange={(e) => setCommentSearch(e.target.value)}
                  placeholder="Filter comments by keyword..."
                  className="w-full pl-9 pr-8 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C]"
                />
                {commentSearch && (
                  <button
                    type="button"
                    onClick={() => setCommentSearch('')}
                    aria-label="Clear comment filter"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {loading ? (
              <p className="py-8 text-center text-xs text-gray-400">
                Loading student comments...
              </p>
            ) : !hasCompletedEvent ? (
              <div className="rounded-xl border border-dashed border-gray-200 bg-[#FAFDFB] p-6 text-center text-xs text-gray-400">
                Student comments are only shown once an event reaches{' '}
                <strong>Completed</strong> status for <strong>{activeTermLabel}</strong>.
              </div>
            ) : filteredComments.length === 0 ? (
              <div className="rounded-xl border border-dashed border-gray-200 bg-[#FAFDFB] p-6 text-center text-xs text-gray-400">
                No written comments match this selection.
              </div>
            ) : (
              <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
                {filteredComments.map((item) => (
                  <article
                    key={item.id}
                    className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] hover:border-[#C5D9CE] transition-colors p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-gray-900">
                        {item.authorLabel || 'Anonymous student'}
                      </span>
                      <span className="text-[10.5px] text-gray-400 tabular-nums">
                        {formatCommentTimestamp(item.submitted_at)}
                      </span>
                    </div>

                    {item.questionText && (
                      <p className="text-[10.5px] font-medium text-[#1D4B2C]">
                        {item.questionText}
                      </p>
                    )}

                    <p className="text-xs text-gray-700 leading-relaxed">
                      {item.comment}
                    </p>
                  </article>
                ))}
              </div>
            )}

            {hasCompletedEvent && filteredComments.length > 3 && (
              <p className="text-[11px] text-gray-400 pt-1">
                Scroll to read all student feedback
              </p>
            )}
          </section>
        </div>

        {/* PRIVACY & OVERSIGHT CALLOUT STRIP */}
        <div className="rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2.5 text-[#1D4B2C]">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              <strong className="font-bold">Student privacy protected:</strong>{' '}
              Feedback is anonymous and available for read-only departmental oversight.
            </span>
          </div>
          {hasCompletedEvent && summary.latestSubmittedAt && (
            <span className="text-[11px] text-gray-500 shrink-0 tabular-nums">
              Latest response: {formatCommentTimestamp(summary.latestSubmittedAt)}
            </span>
          )}
        </div>
      </div>
    </SidebarLayout>
  );
}