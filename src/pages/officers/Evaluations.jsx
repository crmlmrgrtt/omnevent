import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ClipboardCheck,
  Download,
  Lock,
  Unlock,
  MessageSquare,
  Search,
  Star,
  Users,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester', 'Summer'];
const ALLOWED_EVAL_REVIEW_STATUSES = new Set(['published', 'completed']);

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

function formatDateShort(dateStr) {
  if (!dateStr) return 'TBD';
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function matchesSelectedTerm(ev, selectedSY, selectedSem) {
  const targetSY = normalizeSchoolYear(selectedSY);
  const targetSem = String(selectedSem || '').trim().toLowerCase();
  if (!targetSY && !targetSem) return true;

  const anchorDate =
    ev?.facility_clearances?.[0]?.event_date || ev?.created_at || '';
  const cleanSY =
    normalizeSchoolYear(ev?.school_year || '') ||
    getSchoolYearFromDate(anchorDate);
  const cleanSem = (
    String(ev?.semester || '').trim() ||
    resolveSemesterFromRecord('', anchorDate)
  ).toLowerCase();

  if (targetSY && cleanSY && cleanSY !== targetSY) return false;
  if (targetSem && cleanSem && cleanSem !== targetSem) return false;
  return true;
}

export default function OfficerEvaluations() {
  const { profile } = useAuth();
  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);

  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [schoolYearOptions, setSchoolYearOptions] = useState(() =>
    readSharedSchoolYears()
  );
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);

  const [events, setEvents] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [responses, setResponses] = useState([]);
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [commentSearch, setCommentSearch] = useState('');

  const departmentName =
    profile?.departments?.department_name || 'Department Workspace';

  useEffect(() => {
    let active = true;
    async function loadTerms() {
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
          setSemesterOptions(Array.from(new Set([...DEFAULT_SEMESTERS, ...sems])));
        }
        if (!userSelectedSYRef.current && termData.activeSchoolYear) {
          setSchoolYear(
            (prev) => prev || normalizeSchoolYear(termData.activeSchoolYear)
          );
        }
        if (!userSelectedSemRef.current && termData.activeSemester) {
          setSemester((prev) => prev || String(termData.activeSemester).trim());
        }
      } catch {
        // Non-blocking
      }
    }
    loadTerms();
    return () => {
      active = false;
    };
  }, [profile?.department_id]);

  const fetchEvaluationsReport = useCallback(async () => {
    if (!profile?.department_id) return;
    setLoading(true);
    setErrorMsg('');

    try {
      const res = await callProxy('getOfficerEvaluationsReport', {
        departmentId: profile.department_id,
      });
      const payload = res?.data ?? res ?? {};
      setEvents(Array.isArray(payload.events) ? payload.events : []);
      setTemplates(Array.isArray(payload.templates) ? payload.templates : []);
      setQuestions(Array.isArray(payload.questions) ? payload.questions : []);
      setResponses(Array.isArray(payload.responses) ? payload.responses : []);
      setAttendanceLogs(
        Array.isArray(payload.attendanceLogs) ? payload.attendanceLogs : []
      );
    } catch (err) {
      setErrorMsg(err?.message || 'Failed to load evaluation report.');
    } finally {
      setLoading(false);
    }
  }, [profile?.department_id]);

  useEffect(() => {
    fetchEvaluationsReport();
  }, [fetchEvaluationsReport]);

  // Only show Published or Completed events (hide unpublished/pending/draft events)
  const filteredEvents = useMemo(
    () =>
      events.filter((ev) => {
        const statusLower = String(ev?.approval_status || '')
          .trim()
          .toLowerCase();
        if (
          !ALLOWED_EVAL_REVIEW_STATUSES.has(statusLower) &&
          !ev?.evaluation_unlocked
        ) {
          return false;
        }
        return matchesSelectedTerm(ev, schoolYear, semester);
      }),
    [events, schoolYear, semester]
  );

  useEffect(() => {
    if (filteredEvents.length === 0) {
      setSelectedEventId('');
      return;
    }
    setSelectedEventId((prev) => {
      if (prev && filteredEvents.some((e) => e.event_id === prev)) return prev;
      const withResponses = filteredEvents.find((e) =>
        responses.some((r) => r.event_id === e.event_id)
      );
      const completedOrUnlocked = filteredEvents.find(
        (e) =>
          e.evaluation_unlocked ||
          String(e.approval_status || '').toLowerCase() === 'completed'
      );
      return (withResponses || completedOrUnlocked || filteredEvents[0]).event_id;
    });
  }, [filteredEvents, responses]);

  const activeEvent = useMemo(
    () => filteredEvents.find((e) => e.event_id === selectedEventId) || null,
    [filteredEvents, selectedEventId]
  );

  const activeTemplate = useMemo(
    () =>
      templates.find((t) => t.template_id === activeEvent?.template_id) || null,
    [templates, activeEvent]
  );

  const eventQuestions = useMemo(
    () =>
      questions.filter((q) => q.template_id === activeEvent?.template_id),
    [questions, activeEvent]
  );

  const eventResponses = useMemo(
    () => responses.filter((r) => r.event_id === selectedEventId),
    [responses, selectedEventId]
  );

  const eventAttendeesCount = useMemo(() => {
    const uniqueAttendees = new Set(
      attendanceLogs
        .filter((a) => a.event_id === selectedEventId)
        .map((a) => a.student_id)
    );
    return uniqueAttendees.size;
  }, [attendanceLogs, selectedEventId]);

  const uniqueRespondentsCount = useMemo(() => {
    const uniqueStudents = new Set(eventResponses.map((r) => r.student_id));
    return uniqueStudents.size;
  }, [eventResponses]);

  const responseRate =
    eventAttendeesCount > 0
      ? Math.min(
          100,
          Math.round((uniqueRespondentsCount / eventAttendeesCount) * 100)
        )
      : 0;

  // Separate Likert/Rating questions from Open-Text questions
  const questionAnalytics = useMemo(() => {
    return eventQuestions.map((q) => {
      const qResps = eventResponses.filter(
        (r) => r.question_id === q.question_id
      );
      const isLikert = String(q.question_type || '')
        .toLowerCase()
        .includes('likert');

      if (isLikert) {
        const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
        let sum = 0;
        let validCount = 0;
        qResps.forEach((r) => {
          const val = Number(r.answer_text);
          if (Number.isInteger(val) && val >= 1 && val <= 5) {
            counts[val] += 1;
            sum += val;
            validCount += 1;
          }
        });
        const average = validCount > 0 ? (sum / validCount).toFixed(2) : '0.00';
        return {
          ...q,
          isLikert: true,
          counts,
          validCount,
          average,
        };
      }

      return {
        ...q,
        isLikert: false,
        textEntries: qResps.map((r) => {
          const u = Array.isArray(r.users) ? r.users[0] : r.users;
          return {
            responseId: r.response_id,
            answerText: r.answer_text,
            submittedAt: r.submitted_at,
            studentName:
              String(u?.fullname || '').trim() || `Student #${r.student_id}`,
            dwccId: u?.dwcc_id_number || '—',
          };
        }),
      };
    });
  }, [eventQuestions, eventResponses]);

  const overallLikertAverage = useMemo(() => {
    const likertItems = questionAnalytics.filter(
      (q) => q.isLikert && q.validCount > 0
    );
    if (likertItems.length === 0) return '—';
    const totalAvg =
      likertItems.reduce((acc, q) => acc + Number(q.average), 0) /
      likertItems.length;
    return `${totalAvg.toFixed(2)} / 5.00`;
  }, [questionAnalytics]);

  const openTextQuestions = useMemo(
    () => questionAnalytics.filter((q) => !q.isLikert),
    [questionAnalytics]
  );

  const handleExportCSV = () => {
    if (!activeEvent || eventResponses.length === 0) return;
    const qMap = new Map(
      eventQuestions.map((q) => [q.question_id, q.question_text])
    );
    const headers = [
      'Event ID',
      'Event Title',
      'Student ID',
      'Student Name',
      'Question',
      'Response',
      'Submitted At',
    ];
    const rows = eventResponses.map((r) => {
      const u = Array.isArray(r.users) ? r.users[0] : r.users;
      return [
        activeEvent.event_id,
        `"${String(activeEvent.title || '').replace(/"/g, '""')}"`,
        u?.dwcc_id_number || r.student_id,
        `"${String(u?.fullname || '').replace(/"/g, '""')}"`,
        `"${String(qMap.get(r.question_id) || '').replace(/"/g, '""')}"`,
        `"${String(r.answer_text || '').replace(/"/g, '""')}"`,
        r.submitted_at || '',
      ].join(',');
    });

    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeEvent.event_id}-evaluations.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const headerSelectors = (
    <div className="flex items-center gap-6">
      <div>
        <p className="text-[10px] font-medium text-gray-400 leading-none">
          School Year
        </p>
        <select
          value={normalizeSchoolYear(schoolYear)}
          onChange={(e) => {
            userSelectedSYRef.current = true;
            setSchoolYear(normalizeSchoolYear(e.target.value));
          }}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
        >
          <option value="">All School Years</option>
          {schoolYearOptions.map((sy) => (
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
          onChange={(e) => {
            userSelectedSemRef.current = true;
            setSemester(String(e.target.value || '').trim());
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
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
              {departmentName}
            </p>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
              Post-Event Evaluations
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Review student satisfaction ratings and qualitative feedback from published and completed events.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleExportCSV}
              disabled={!activeEvent || eventResponses.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#1D4B2C]/40 text-xs font-bold text-gray-800 transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#1D4B2C]" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* EVENT SELECTOR BAR */}
        <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex-1 min-w-0">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
              Select Event to Review
            </label>
            {loading ? (
              <p className="text-xs text-gray-400">
                Loading published &amp; completed events...
              </p>
            ) : filteredEvents.length === 0 ? (
              <p className="text-xs text-gray-500">
                No published or completed events with evaluations available for the selected School Year and Semester.
              </p>
            ) : (
              <select
                value={selectedEventId}
                onChange={(e) => setSelectedEventId(e.target.value)}
                className="w-full sm:max-w-xl px-3.5 py-2.5 rounded-xl border border-gray-200 bg-[#FAFDFB] text-xs font-bold text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
              >
                {filteredEvents.map((ev) => (
                  <option key={ev.event_id} value={ev.event_id}>
                    {ev.event_id} · {ev.title} ({ev.approval_status})
                  </option>
                ))}
              </select>
            )}
          </div>

          {activeEvent && (
            <div className="flex items-center gap-2 shrink-0">
              {activeEvent.evaluation_unlocked ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#E1EFE6] text-[#1D4B2C] text-xs font-semibold">
                  <Unlock className="w-3.5 h-3.5" />
                  <span>Evaluations Open</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gray-100 text-gray-600 text-xs font-semibold">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Evaluations Locked</span>
                </span>
              )}
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        {/* KPI SUMMARY STRIP */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-gray-500">
              <span>Evaluations Submitted</span>
              <Users className="w-4 h-4 text-[#1D4B2C]" />
            </div>
            <p className="text-3xl font-extrabold text-gray-900">
              {loading ? '—' : uniqueRespondentsCount.toLocaleString()}
            </p>
            <p className="text-xs text-gray-400">
              out of {eventAttendeesCount.toLocaleString()} verified attendees
            </p>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-gray-500">
              <span>Completion Rate</span>
              <ClipboardCheck className="w-4 h-4 text-[#1D4B2C]" />
            </div>
            <p className="text-3xl font-extrabold text-[#1D4B2C]">
              {loading ? '—' : `${responseRate}%`}
            </p>
            <div className="w-full h-1.5 rounded-full bg-gray-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#1D4B2C] transition-all"
                style={{ width: `${responseRate}%` }}
              />
            </div>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-gray-500">
              <span>Overall Rating Average</span>
              <Star className="w-4 h-4 text-amber-500 fill-amber-400" />
            </div>
            <p className="text-3xl font-extrabold text-gray-900">
              {loading ? '—' : overallLikertAverage}
            </p>
            <p className="text-xs text-gray-400">
              {activeTemplate?.template_name || 'Attached Evaluation Form'}
            </p>
          </div>
        </div>

        {/* LIKERT SCALE RATING BREAKDOWN */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
          <div>
            <h2 className="text-base font-bold text-gray-900">
              Quantitative Survey Results (Likert Scale 1–5)
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Average scores and rating distributions across survey questions.
            </p>
          </div>

          {loading ? (
            <p className="text-xs text-gray-400 py-6 text-center">
              Loading survey analytics...
            </p>
          ) : questionAnalytics.filter((q) => q.isLikert).length === 0 ? (
            <p className="text-xs text-gray-400 py-6 text-center">
              No Likert-scale questions configured for this event.
            </p>
          ) : (
            <div className="space-y-5 divide-y divide-gray-100">
              {questionAnalytics
                .filter((q) => q.isLikert)
                .map((q, idx) => (
                  <div
                    key={q.question_id}
                    className={idx === 0 ? 'space-y-3' : 'pt-5 space-y-3'}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <p className="text-xs font-bold text-gray-900">
                        {idx + 1}. {q.question_text}
                      </p>
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] text-xs font-bold shrink-0">
                        <Star className="w-3.5 h-3.5 fill-[#1D4B2C]" />
                        <span>{q.average} / 5.00</span>
                        <span className="text-[11px] font-normal text-[#1D4B2C]/75">
                          ({q.validCount}{' '}
                          {q.validCount === 1 ? 'response' : 'responses'})
                        </span>
                      </span>
                    </div>

                    <div className="grid grid-cols-5 gap-2">
                      {[5, 4, 3, 2, 1].map((score) => {
                        const count = q.counts[score] || 0;
                        const pct =
                          q.validCount > 0
                            ? Math.round((count / q.validCount) * 100)
                            : 0;
                        return (
                          <div
                            key={score}
                            className="rounded-xl border border-gray-100 bg-[#FAFDFB] p-2.5 text-center space-y-1"
                          >
                            <p className="text-[11px] font-bold text-gray-700">
                              {score} ★
                            </p>
                            <div className="w-full h-1.5 rounded-full bg-gray-200/70 overflow-hidden">
                              <div
                                className="h-full bg-[#1D4B2C]"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <p className="text-[11px] text-gray-500">
                              {count} ({pct}%)
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
            </div>
          )}
        </section>

        {/* OPEN-ENDED FEEDBACK & COMMENTS */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Student Comments &amp; Open-Ended Feedback
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Qualitative responses submitted by verified attendees.
              </p>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={commentSearch}
                onChange={(e) => setCommentSearch(e.target.value)}
                placeholder="Search comments or student..."
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C]"
              />
            </div>
          </div>

          {openTextQuestions.length === 0 ? (
            <p className="text-xs text-gray-400 py-6 text-center">
              No open-ended feedback questions configured for this event.
            </p>
          ) : (
            <div className="space-y-6">
              {openTextQuestions.map((q) => {
                const needle = commentSearch.trim().toLowerCase();
                const filteredComments = q.textEntries.filter(
                  (entry) =>
                    !needle ||
                    entry.answerText.toLowerCase().includes(needle) ||
                    entry.studentName.toLowerCase().includes(needle) ||
                    entry.dwccId.toLowerCase().includes(needle)
                );

                return (
                  <div key={q.question_id} className="space-y-3">
                    <div className="flex items-center gap-2 text-xs font-bold text-gray-800">
                      <MessageSquare className="w-3.5 h-3.5 text-[#1D4B2C]" />
                      <span>{q.question_text}</span>
                    </div>

                    {filteredComments.length === 0 ? (
                      <p className="text-xs text-gray-400 pl-5">
                        No responses recorded yet for this prompt.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {filteredComments.map((entry) => (
                          <div
                            key={entry.responseId}
                            className="rounded-xl border border-gray-100 bg-[#FAFDFB] p-4 space-y-2"
                          >
                            <p className="text-xs text-gray-800 leading-relaxed">
                              &ldquo;{entry.answerText}&rdquo;
                            </p>
                            <div className="flex items-center justify-between text-[11px] text-gray-400 pt-1 border-t border-gray-100">
                              <span className="font-semibold text-gray-600">
                                {entry.studentName} ({entry.dwccId})
                              </span>
                              <span>{formatDateShort(entry.submittedAt)}</span>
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
      </div>
    </SidebarLayout>
  );
}