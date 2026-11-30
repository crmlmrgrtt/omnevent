import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Star,
  Lock,
  ChevronDown,
  LayoutGrid,
  UserCheck,
  Calendar,
  ClipboardCheck,
  Award,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const ADVISER_NAV_ITEMS = [
  {
    label: 'Overview',
    to: '/adviser/overview',
    icon: LayoutGrid,
  },
  {
    label: 'Officer Access Management',
    to: '/adviser/accounts',
    icon: UserCheck,
  },
  {
    label: 'Department Events',
    to: '/adviser/events',
    icon: Calendar,
  },
  {
    label: 'Department Evaluations',
    to: '/adviser/evaluations',
    icon: ClipboardCheck,
  },
  {
    label: 'Distributed Certificates',
    to: '/adviser/certificates',
    icon: Award,
  },
];

const SHARED_SY_STORAGE_KEY = 'omnevent_shared_academic_years_v1';
const SHARED_ACTIVE_SY_KEY = 'omnevent_shared_active_sy_v1';
const DEFAULT_SEMESTER_OPTIONS = ['1st Semester', '2nd Semester', 'Summer'];

const EMPTY_SUMMARY = {
  overallAverage: null,
  totalResponses: 0,
  allRatingsCount: 0,
  eligibleParticipants: 0,
  responseRate: 0,
  latestSubmittedAt: null,
};

const normalizeSchoolYear = (sy) =>
  String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();

const formatDisplaySchoolYear = (sy) => {
  const clean = normalizeSchoolYear(sy);
  const match = clean.match(/^(\d{4})-(\d{4})$/);
  return match ? `${match[1]} – ${match[2]}` : clean || 'All School Years';
};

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

function resolveEventSemester(ev) {
  const explicit = String(
    ev?.semester ?? ev?.term ?? ev?.active_semester ?? ''
  ).trim();
  if (explicit) return explicit;

  const dateStr = ev?.event_date || ev?.start_date || ev?.created_at || '';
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

function matchesEventTerm(ev, targetSY, targetSem) {
  if (!ev || typeof ev !== 'object') return true;

  if (targetSY) {
    const explicitSY = normalizeSchoolYear(
      ev.school_year ?? ev.schoolYear ?? ev.academic_year ?? ''
    );
    const derivedSY = getSchoolYearFromDate(
      ev.event_date || ev.start_date || ev.created_at || ''
    );
    const resolvedSY = explicitSY || derivedSY;
    if (resolvedSY && resolvedSY !== targetSY) {
      return false;
    }
  }

  if (targetSem) {
    const resolvedSem = resolveEventSemester(ev);
    if (resolvedSem && resolvedSem.toLowerCase() !== targetSem.toLowerCase()) {
      return false;
    }
  }

  return true;
}

// Strictly Completed only when evaluation is unlocked or status is explicitly 'Completed'
function isCompletedEvent(ev) {
  if (!ev || typeof ev !== 'object') return false;
  if (Boolean(ev.evaluation_unlocked)) return true;

  const statusCandidates = [
    ev.approval_status,
    ev.event_status,
    ev.oversight_status,
    ev.status,
    ev.status_label,
  ]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  return statusCandidates.includes('completed');
}

function formatCompactDate(dateStr) {
  if (!dateStr) return 'Date TBA';
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const dt = y && m && d ? new Date(y, m - 1, d) : new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return String(dateStr);
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatCommentTimestamp(ts) {
  if (!ts) return 'Submitted post-event';
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return String(ts);
  const datePart = dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
  });
  const timePart = dt.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${datePart} · ${timePart}`;
}

function getSatisfactionLabel(avg) {
  if (avg == null) return 'No ratings recorded yet';
  if (avg >= 4.5) return 'Excellent overall satisfaction';
  if (avg >= 4.0) return 'Very good overall satisfaction';
  if (avg >= 3.0) return 'Satisfactory overall feedback';
  return 'Needs improvement based on feedback';
}

export default function AdviserEvaluations() {
  const { profile } = useAuth();

  const departmentId = Number(profile?.department_id || 0);

  const userSelectedSYRef = useRef(false);
  const userSelectedSemRef = useRef(false);

  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [availableSchoolYears, setAvailableSchoolYears] = useState(() =>
    readSharedSchoolYears()
  );
  const [availableSemesters, setAvailableSemesters] = useState(
    DEFAULT_SEMESTER_OPTIONS
  );
  const [termsLoaded, setTermsLoaded] = useState(false);
  const [notifRefreshKey, setNotifRefreshKey] = useState(0);

  const [departmentInfo, setDepartmentInfo] = useState(null);
  const [completedEvents, setCompletedEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState('');
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [ratingFilter, setRatingFilter] = useState('all');

  const [summary, setSummary] = useState(EMPTY_SUMMARY);
  const [questionAverages, setQuestionAverages] = useState([]);
  const [comments, setComments] = useState([]);

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const departmentName =
    departmentInfo?.department_name ||
    profile?.departments?.department_name ||
    'School of Information Technology';

  useEffect(() => {
    let active = true;

    async function loadAcademicTerms() {
      try {
        const res = await callProxy('getAcademicTerms', {
          departmentId,
        });
        const termData = res?.data || res || {};
        const years = Array.isArray(termData.schoolYears)
          ? termData.schoolYears.map(normalizeSchoolYear).filter(Boolean)
          : [];
        const sems = Array.isArray(termData.semesters)
          ? termData.semesters.map((s) => String(s || '').trim()).filter(Boolean)
          : [];

        if (!active) return;
        setAvailableSchoolYears((prev) =>
          Array.from(new Set([...years, ...prev, ...readSharedSchoolYears()])).sort(
            (a, b) => b.localeCompare(a, undefined, { numeric: true })
          )
        );
        if (sems.length > 0) {
          setAvailableSemesters(
            Array.from(new Set([...DEFAULT_SEMESTER_OPTIONS, ...sems]))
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
        setAvailableSchoolYears((prev) =>
          Array.from(new Set([...prev, ...readSharedSchoolYears()])).sort(
            (a, b) => b.localeCompare(a, undefined, { numeric: true })
          )
        );
      } finally {
        if (active) setTermsLoaded(true);
      }
    }

    loadAcademicTerms();
    return () => {
      active = false;
    };
  }, [departmentId]);

  const clearEvaluationDetails = useCallback((keepEventId = false) => {
    setSelectedEvent(null);
    if (!keepEventId) {
      setSelectedEventId('');
    }
    setSummary(EMPTY_SUMMARY);
    setQuestionAverages([]);
    setComments([]);
  }, []);

  const loadEvaluations = useCallback(
    async (
      overrideEventId = null,
      overrideRatingFilter = null,
      { notifyOnAction = false, actionNote = '' } = {}
    ) => {
      if (!departmentId) {
        setCompletedEvents([]);
        clearEvaluationDetails(false);
        setLoading(false);
        return;
      }

      setLoading(true);
      setErrorMsg('');

      try {
        const targetEvId =
          overrideEventId !== null ? overrideEventId : selectedEventId;
        const activeRatingFilter =
          overrideRatingFilter !== null ? overrideRatingFilter : ratingFilter;

        const data = await callProxy('getAdviserDepartmentEvaluations', {
          department_id: departmentId,
          departmentId,
          school_year: schoolYear || undefined,
          schoolYear: schoolYear || undefined,
          semester: semester || undefined,
          event_id: targetEvId || undefined,
          rating_filter: activeRatingFilter,
          only_completed: true,
        });

        const payload = data?.data ?? data ?? {};

        setDepartmentInfo(payload?.department || null);

        const rawList = Array.isArray(payload?.completedEvents)
          ? payload.completedEvents
          : [];
        const strictlyCompleted = rawList.filter(isCompletedEvent);
        setCompletedEvents(strictlyCompleted);

        const targetSY = normalizeSchoolYear(schoolYear);
        const targetSem = String(semester || '').trim();
        const termMatchingCompleted = strictlyCompleted.filter((ev) =>
          matchesEventTerm(ev, targetSY, targetSem)
        );

        const candidateEvent =
          (targetEvId &&
            termMatchingCompleted.find(
              (ev) => String(ev.event_id) === String(targetEvId)
            )) ||
          (payload?.selectedEvent &&
          isCompletedEvent(payload.selectedEvent) &&
          matchesEventTerm(payload.selectedEvent, targetSY, targetSem)
            ? payload.selectedEvent
            : null) ||
          termMatchingCompleted[0] ||
          null;

        if (!isCompletedEvent(candidateEvent)) {
          clearEvaluationDetails(false);
        } else {
          const nextSummary = payload?.summary || EMPTY_SUMMARY;
          const nextComments = Array.isArray(payload?.comments)
            ? payload.comments
            : [];

          let computedAverage = nextSummary.overallAverage;
          let computedResponses = nextSummary.totalResponses;

          if (activeRatingFilter !== 'all') {
            const numericTarget = Number(activeRatingFilter);
            const matchingComments = nextComments.filter(
              (c) => c.rating != null && Number(c.rating) === numericTarget
            );
            if (matchingComments.length > 0) {
              const sum = matchingComments.reduce(
                (acc, c) => acc + Number(c.rating),
                0
              );
              computedAverage = Number(
                (sum / matchingComments.length).toFixed(1)
              );
              computedResponses = matchingComments.length;
            }
          }

          setSelectedEvent({
            ...candidateEvent,
            status_label: 'Completed',
            is_completed: true,
          });
          setSelectedEventId(String(candidateEvent.event_id));
          setSummary({
            ...EMPTY_SUMMARY,
            ...nextSummary,
            overallAverage: computedAverage,
            totalResponses: computedResponses,
          });
          setQuestionAverages(
            Array.isArray(payload?.questionAverages)
              ? payload.questionAverages
              : []
          );
          setComments(nextComments);

          if (notifyOnAction && profile?.user_id) {
            const eventTitle = candidateEvent.title || candidateEvent.event_id;
            await dispatchNotification({
              userId: profile.user_id,
              title: 'Department Evaluation Reviewed',
              messageBody:
                actionNote ||
                `Loaded evaluation results for "${eventTitle}" (${
                  activeRatingFilter === 'all'
                    ? 'All ratings'
                    : `${activeRatingFilter} stars`
                }).`,
            });
          }
        }

        if (
          Array.isArray(payload?.availableSchoolYears) &&
          payload.availableSchoolYears.length > 0
        ) {
          setAvailableSchoolYears((prev) =>
            Array.from(
              new Set([
                ...prev,
                ...payload.availableSchoolYears
                  .map(normalizeSchoolYear)
                  .filter(Boolean),
              ])
            ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
          );
        }

        if (
          Array.isArray(payload?.availableSemesters) &&
          payload.availableSemesters.length > 0
        ) {
          setAvailableSemesters((prev) =>
            Array.from(
              new Set([
                ...DEFAULT_SEMESTER_OPTIONS,
                ...prev,
                ...payload.availableSemesters.map((s) => String(s || '').trim()),
              ].filter(Boolean))
            )
          );
        }
      } catch (err) {
        clearEvaluationDetails(true);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Failed to load department evaluations.'
        );
      } finally {
        setLoading(false);
      }
    },
    [
      departmentId,
      schoolYear,
      semester,
      selectedEventId,
      ratingFilter,
      clearEvaluationDetails,
      profile?.user_id,
      dispatchNotification,
    ]
  );

  useEffect(() => {
    if (!termsLoaded) return;
    loadEvaluations();
  }, [termsLoaded, loadEvaluations]);

  const handleTermChange = (nextSY, nextSem) => {
    userSelectedSYRef.current = true;
    userSelectedSemRef.current = true;
    clearEvaluationDetails(false);
    setSchoolYear(normalizeSchoolYear(nextSY));
    setSemester(String(nextSem || '').trim());
  };

  const combinedSchoolYearOptions = useMemo(() => {
    const derivedFromEvents = completedEvents
      .map((ev) =>
        normalizeSchoolYear(
          ev.school_year ||
            ev.schoolYear ||
            getSchoolYearFromDate(ev.event_date || ev.start_date || ev.created_at)
        )
      )
      .filter(Boolean);
    return Array.from(
      new Set([
        ...availableSchoolYears.map(normalizeSchoolYear).filter(Boolean),
        ...derivedFromEvents,
        ...readSharedSchoolYears(),
      ])
    ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [availableSchoolYears, completedEvents]);

  const semesterOptions = useMemo(() => {
    const base =
      availableSemesters.length > 0
        ? availableSemesters
        : DEFAULT_SEMESTER_OPTIONS;
    return semester && !base.includes(semester) ? [semester, ...base] : base;
  }, [availableSemesters, semester]);

  const termScopedCompletedEvents = useMemo(() => {
    const targetSY = normalizeSchoolYear(schoolYear);
    const targetSem = String(semester || '').trim();
    return completedEvents.filter((ev) =>
      matchesEventTerm(ev, targetSY, targetSem)
    );
  }, [completedEvents, schoolYear, semester]);

  const hasCompletedEvent = Boolean(isCompletedEvent(selectedEvent));
  const displaySY = formatDisplaySchoolYear(schoolYear);
  const displaySem = semester || 'All Semesters';

  const headerSelectors = (
    <div className="flex items-center gap-4 lg:gap-5 flex-wrap">
      <div className="hidden sm:block">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          Assigned Department
        </p>
        <p className="text-xs font-bold text-gray-900 mt-1">{departmentName}</p>
      </div>

      <div className="hidden sm:block h-6 w-px bg-gray-200" />

      <div>
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          School Year
        </p>
        <select
          value={normalizeSchoolYear(schoolYear)}
          onChange={(e) => handleTermChange(e.target.value, semester)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-1"
        >
          <option value="">All School Years</option>
          {combinedSchoolYearOptions.map((sy) => (
            <option key={sy} value={sy}>
              {formatDisplaySchoolYear(sy)}
            </option>
          ))}
        </select>
      </div>

      <div className="h-6 w-px bg-gray-200" />

      <div>
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          Semester
        </p>
        <select
          value={semester}
          onChange={(e) => handleTermChange(schoolYear, e.target.value)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-1"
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
      key={notifRefreshKey}
      portalLabel="DEPARTMENT ADVISER"
      navItems={ADVISER_NAV_ITEMS}
      headerCenter={headerSelectors}
      footerTagline={`Department-scoped access · ${departmentName}`}
    >
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
              Department Evaluations
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Understand student feedback and discover what to improve for your next event.
            </p>
          </div>

          <div className="inline-flex items-center px-3.5 py-1.5 rounded-full border border-gray-200 bg-white text-xs font-semibold text-gray-700 shadow-2xs shrink-0">
            {schoolYear ? `School year ${displaySY}` : displaySY}
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        {/* COMPLETED EVENT SELECTOR + RATING FILTER BAR */}
        <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-8 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="completedEventSelect"
                className="text-xs font-medium text-gray-500"
              >
                Completed event
              </label>
              <span className="text-[11px] text-gray-400">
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
                  loadEvaluations(nextId, ratingFilter, {
                    notifyOnAction: true,
                  });
                }}
                disabled={termScopedCompletedEvents.length === 0}
                className="w-full appearance-none rounded-xl border border-gray-200 bg-white pl-3.5 pr-28 py-2.5 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] disabled:bg-gray-50 disabled:text-gray-400"
              >
                {termScopedCompletedEvents.length === 0 ? (
                  <option value="">
                    No completed events available for {displaySY} · {displaySem}
                  </option>
                ) : (
                  termScopedCompletedEvents.map((ev) => (
                    <option key={ev.event_id} value={String(ev.event_id)}>
                      {ev.title} — {ev.event_id} · {formatCompactDate(ev.event_date)}
                    </option>
                  ))
                )}
              </select>

              {hasCompletedEvent && (
                <span className="pointer-events-none absolute right-9 top-1/2 -translate-y-1/2 inline-flex items-center px-2.5 py-0.5 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                  Completed
                </span>
              )}
              <ChevronDown className="pointer-events-none w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
            </div>
          </div>

          <div className="lg:col-span-4 space-y-1.5">
            <label
              htmlFor="ratingFilterSelect"
              className="block text-xs font-medium text-gray-500"
            >
              Rating filter
            </label>
            <div className="relative">
              <Star className="pointer-events-none w-3.5 h-3.5 text-amber-500 fill-amber-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <select
                id="ratingFilterSelect"
                value={ratingFilter}
                disabled={!hasCompletedEvent}
                onChange={(e) => {
                  const nextRating = e.target.value;
                  setRatingFilter(nextRating);
                  loadEvaluations(selectedEventId, nextRating, {
                    notifyOnAction: true,
                  });
                }}
                className="w-full appearance-none rounded-xl border border-gray-200 bg-white pl-9 pr-9 py-2.5 text-xs font-semibold text-gray-900 focus:outline-none focus:border-[#1D4B2C] disabled:bg-gray-50 disabled:text-gray-400"
              >
                <option value="all">All ratings</option>
                <option value="5">5 stars (Strongly agree)</option>
                <option value="4">4 stars (Agree)</option>
                <option value="3">3 stars (Neutral)</option>
                <option value="2">2 stars (Disagree)</option>
                <option value="1">1 star (Strongly disagree)</option>
              </select>
              <ChevronDown className="pointer-events-none w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
            </div>
          </div>
        </div>

        {/* 3 SUMMARY KPI CARDS */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-gray-500">
                Overall Average Rating
              </p>
              <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
            </div>
            <div className="flex items-baseline gap-1.5 mt-2">
              <span className="text-2xl font-bold text-gray-900">
                {loading
                  ? '—'
                  : hasCompletedEvent && summary.overallAverage != null
                  ? Number(summary.overallAverage).toFixed(1)
                  : '0.0'}
              </span>
              <span className="text-xs text-gray-400">/ 5.0</span>
            </div>
            <p className="text-[11px] font-semibold text-[#1D4B2C] mt-1.5">
              {loading
                ? 'Loading satisfaction score...'
                : hasCompletedEvent
                ? getSatisfactionLabel(summary.overallAverage)
                : 'Available once an event is completed'}
            </p>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-gray-500">Total Responses</p>
              <span className="text-[11px] text-gray-400">
                {ratingFilter === 'all' ? 'All ratings' : `${ratingFilter}★ filter`}
              </span>
            </div>
            <p className="text-2xl font-bold text-gray-900 mt-2">
              {loading ? '—' : hasCompletedEvent ? summary.totalResponses : 0}
            </p>
            <p className="text-[11px] text-gray-400 mt-1.5">
              Submitted post-event evaluations
            </p>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex flex-col justify-between">
            <p className="text-xs font-medium text-gray-500">Response Rate</p>
            <p className="text-2xl font-bold text-gray-900 mt-2">
              {loading
                ? '—'
                : hasCompletedEvent
                ? `${summary.responseRate}%`
                : '0%'}
            </p>
            <div className="mt-1.5 space-y-1">
              <p className="text-[11px] text-gray-400">
                {hasCompletedEvent
                  ? `${summary.totalResponses} of ${summary.eligibleParticipants} registered participants`
                  : '0 of 0 registered participants'}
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
        </div>

        {/* MAIN SPLIT SECTION: SURVEY QUESTION AVERAGES + OPEN-ENDED COMMENTS */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <section className="lg:col-span-7 rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Survey question averages
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Mean score per question ·{' '}
                {hasCompletedEvent ? summary.totalResponses : 0} responses
              </p>
            </div>

            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-gray-400 pb-2 border-b border-gray-100">
              <span>SURVEY STATEMENT</span>
              <div className="flex items-center gap-6">
                <span className="hidden sm:inline">AVERAGE SCORE (0–5)</span>
                <span>/ 5.0</span>
              </div>
            </div>

            {loading ? (
              <p className="py-8 text-center text-xs text-gray-400">
                Loading survey question averages...
              </p>
            ) : !hasCompletedEvent ? (
              <div className="rounded-xl border border-dashed border-gray-200 bg-[#FAFDFB] p-6 text-center text-xs text-gray-400">
                Evaluations are not loaded until an event is marked as{' '}
                <strong>Completed</strong>.
              </div>
            ) : questionAverages.length === 0 ? (
              <p className="py-8 text-center text-xs text-gray-400">
                No Likert survey questions or ratings recorded for this event yet.
              </p>
            ) : (
              <div className="divide-y divide-gray-100">
                {questionAverages.map((q) => {
                  const pct = Math.max(
                    0,
                    Math.min(100, (Number(q.average || 0) / 5) * 100)
                  );
                  return (
                    <div
                      key={q.question_id}
                      className="py-3.5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center text-xs"
                    >
                      <div className="sm:col-span-6 flex items-start gap-2.5 pr-2">
                        <span className="font-mono text-[11px] text-gray-400 shrink-0 mt-0.5">
                          {q.code}
                        </span>
                        <p className="font-medium text-gray-800 leading-snug">
                          {q.statement}
                        </p>
                      </div>

                      <div className="sm:col-span-4 flex items-center">
                        <div className="h-2.5 w-full rounded-full bg-[#F2F7F4] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#1D4B2C] transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>

                      <div className="sm:col-span-2 text-right font-bold text-gray-900 tabular-nums">
                        {Number(q.average || 0).toFixed(1)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <p className="text-[11px] text-gray-400 pt-2 border-t border-gray-100">
              Likert scale: 1 = Strongly disagree · 5 = Strongly agree
            </p>
          </section>

          <section className="lg:col-span-5 rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-gray-900">
                  Open-ended student comments
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  {hasCompletedEvent ? comments.length : 0} written{' '}
                  {(hasCompletedEvent ? comments.length : 0) === 1
                    ? 'comment'
                    : 'comments'}{' '}
                  · Anonymous
                </p>
              </div>
              <span className="text-[11px] font-medium text-gray-400 shrink-0">
                Newest first
              </span>
            </div>

            {loading ? (
              <p className="py-8 text-center text-xs text-gray-400">
                Loading student comments...
              </p>
            ) : !hasCompletedEvent ? (
              <div className="rounded-xl border border-dashed border-gray-200 bg-[#FAFDFB] p-6 text-center text-xs text-gray-400">
                Student comments are only shown once an event reaches{' '}
                <strong>Completed</strong> status.
              </div>
            ) : comments.length === 0 ? (
              <div className="rounded-xl border border-dashed border-gray-200 bg-[#FAFDFB] p-6 text-center text-xs text-gray-400">
                No written comments match this selection.
              </div>
            ) : (
              <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                {comments.map((item) => (
                  <article
                    key={item.id}
                    className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-gray-900">
                        {item.authorLabel || 'Anonymous student'}
                      </span>
                      {item.rating != null && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-bold">
                          {item.rating} / 5
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-gray-700 leading-relaxed">
                      {item.comment}
                    </p>

                    <p className="text-[11px] text-gray-400">
                      {formatCommentTimestamp(item.submitted_at)}
                    </p>
                  </article>
                ))}
              </div>
            )}

            {hasCompletedEvent && comments.length > 3 && (
              <p className="text-[11px] text-gray-400 pt-1">
                Scroll to read all student feedback
              </p>
            )}
          </section>
        </div>

        <div className="rounded-xl border border-[#DCE8E0] bg-[#F2F7F4] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2.5 text-[#1D4B2C]">
            <Lock className="w-4 h-4 shrink-0" />
            <span className="font-semibold">Student privacy protected</span>
            <span className="text-[#365B43]">
              Feedback is anonymous. Results are available for read-only departmental oversight.
            </span>
          </div>
          {hasCompletedEvent && summary.latestSubmittedAt && (
            <span className="text-[11px] text-[#365B43]/80 shrink-0">
              Latest response: {formatCommentTimestamp(summary.latestSubmittedAt)}
            </span>
          )}
        </div>
      </div>
    </SidebarLayout>
  );
}