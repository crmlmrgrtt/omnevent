import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  EyeOff,
  Gift,
  Lock,
  Percent,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { STUDENT_NAV_ITEMS } from './BrowseEvents';

const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester'];

function normalizeSchoolYear(sy = '') {
  return String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();
}

function normalizeSemesterLabel(sem = '') {
  const clean = String(sem || '').trim();
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower === '1st' || lower === '1st sem' || lower === '1st semester') {
    return '1st Semester';
  }
  if (lower === '2nd' || lower === '2nd sem' || lower === '2nd semester') {
    return '2nd Semester';
  }
  return clean;
}

function formatDisplaySY(sy = '') {
  const clean = normalizeSchoolYear(sy);
  return clean.includes('-') ? clean.replace('-', ' – ') : clean;
}

function getNumericAcademicYearId(row) {
  if (!row || typeof row !== 'object') return -Infinity;
  const rawId = row.academic_year_id ?? row.id ?? row.academicYearId;
  const num = Number(rawId);
  return Number.isFinite(num) ? num : -Infinity;
}

function extractAcademicYearRows(termPayload = {}) {
  const rawList = Array.isArray(termPayload?.academicYears)
    ? termPayload.academicYears
    : Array.isArray(termPayload?.academic_years)
      ? termPayload.academic_years
      : [];

  return rawList.filter((row) => row && typeof row === 'object');
}

function pickLastAcademicYearRow(ayRows = []) {
  if (!Array.isArray(ayRows) || ayRows.length === 0) return null;
  const hasNumericIds = ayRows.some(
    (row) => getNumericAcademicYearId(row) !== -Infinity
  );
  if (hasNumericIds) {
    return ayRows.reduce((best, current) =>
      getNumericAcademicYearId(current) >= getNumericAcademicYearId(best)
        ? current
        : best
    );
  }
  return ayRows[ayRows.length - 1];
}

function formatShortDate(rawDate = '') {
  if (!rawDate) return '—';
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) return String(rawDate);
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatPeso(amount = 0) {
  const num = Number(amount || 0);
  return `₱${num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function interpolateBracketPeso(pct, bracket) {
  const cleanPct = Math.min(100, Math.max(0, Math.round(Number(pct) || 0)));
  if (cleanPct <= 0 || !bracket) return 0;
  const minPct = Number(bracket.min_percentage ?? bracket.minPct ?? 0);
  const maxPct = Number(bracket.max_percentage ?? bracket.maxPct ?? 100);
  const minAmt = Number(bracket.min_amount ?? bracket.minAmount ?? 0);
  const maxAmt = Number(bracket.max_amount ?? bracket.maxAmount ?? 0);
  if (maxPct <= minPct) return Math.round(minAmt);
  const ratio = Math.min(1, Math.max(0, (cleanPct - minPct) / (maxPct - minPct)));
  return Math.round(minAmt + ratio * (maxAmt - minAmt));
}

function getSanctionBadgeClass(sanctionLabel = '') {
  const lower = String(sanctionLabel || '').toLowerCase();
  if (!lower || lower === 'none' || lower === 'no fine') {
    return 'bg-[#E8F5EC] text-[#1D4B2C] border border-[#C6DFCF]';
  }
  if (lower.includes('community service')) {
    return 'bg-purple-50 text-purple-800 border border-purple-200';
  }
  if (lower.includes('in-kind') || lower.includes('in kind')) {
    return 'bg-sky-50 text-sky-800 border border-sky-200';
  }
  if (lower.includes('pledge')) {
    return 'bg-indigo-50 text-indigo-800 border border-indigo-200';
  }
  if (lower.includes('monetary')) {
    return 'bg-amber-50 text-amber-800 border border-amber-200';
  }
  return 'bg-gray-100 text-gray-700 border border-gray-200';
}

export default function StudentFines() {
  const { profile } = useAuth();
  const userSelectedSemRef = useRef(false);

  const [viewMode, setViewMode] = useState('ledger'); // 'ledger' | 'equivalent'
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  // Academic Year & Semester scoping state
  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [academicYearsList, setAcademicYearsList] = useState([]);
  const [lastAcademicYearRow, setLastAcademicYearRow] = useState(null);
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);
  const [hasSecondSemesterData, setHasSecondSemesterData] = useState(false);
  const [termsLoaded, setTermsLoaded] = useState(false);

  const [isVisibleToStudents, setIsVisibleToStudents] = useState(false);
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState({
    totalRequiredPoints: 0,
    missedPoints: 0,
    percentage: 0,
    totalFines: 0,
    sanctionType: 'None',
    sanctionDetails: '',
    inKindDescription: '',
    serviceHoursRequired: 0,
    writtenOutputPages: 0,
    requiresPledge: false,
    settlementStatus: 'No Fines',
  });
  const [brackets, setBrackets] = useState([]);
  const [inKindOptions, setInKindOptions] = useState([]);

  const departmentId = useMemo(
    () =>
      Number(
        profile?.department_id ??
          profile?.departments?.department_id ??
          0
      ),
    [profile]
  );

  const studentAssignedSY = useMemo(
    () => normalizeSchoolYear(profile?.school_year || ''),
    [profile?.school_year]
  );

  const studentName =
    profile?.fullname || profile?.full_name || 'Student';
  const dwccIdDisplay =
    profile?.dwcc_id_number || profile?.idNumber || '';

  // Determine whether ANY academic year in academic_years is currently active
  const activeAcademicYearRow = useMemo(
    () =>
      (Array.isArray(academicYearsList) ? academicYearsList : []).find(
        (row) => row?.is_active === true
      ) || null,
    [academicYearsList]
  );

  const hasActiveAcademicYear = Boolean(activeAcademicYearRow);

  const lastRowSY = useMemo(
    () =>
      normalizeSchoolYear(
        lastAcademicYearRow?.school_year ?? lastAcademicYearRow?.schoolYear ?? ''
      ),
    [lastAcademicYearRow]
  );

  const lastRowSemester = useMemo(
    () =>
      normalizeSemesterLabel(
        lastAcademicYearRow?.active_semester ??
          lastAcademicYearRow?.semester ??
          ''
      ),
    [lastAcademicYearRow]
  );

  const displayedSY = useMemo(() => {
    const cleanSelected = normalizeSchoolYear(schoolYear);
    if (cleanSelected) return cleanSelected;
    if (studentAssignedSY) return studentAssignedSY;
    if (lastRowSY) return lastRowSY;
    return '';
  }, [schoolYear, studentAssignedSY, lastRowSY]);

  const displayedSYRows = useMemo(() => {
    const targetSY = normalizeSchoolYear(displayedSY);
    if (!targetSY) return [];
    return (Array.isArray(academicYearsList) ? academicYearsList : []).filter(
      (row) =>
        normalizeSchoolYear(row?.school_year ?? row?.schoolYear) === targetSY
    );
  }, [academicYearsList, displayedSY]);

  // Check whether 2nd Semester is already present for the displayed academic year
  const isSecondSemesterPresent = useMemo(() => {
    const has2ndInAYRows = displayedSYRows.some(
      (row) =>
        normalizeSemesterLabel(row?.active_semester ?? row?.semester) ===
        '2nd Semester'
    );
    return (
      has2ndInAYRows ||
      lastRowSemester === '2nd Semester' ||
      hasSecondSemesterData
    );
  }, [displayedSYRows, lastRowSemester, hasSecondSemesterData]);

  // When there is no active academic year, restrict strictly to:
  // - ['1st Semester'] if 2nd semester is not yet present
  // - ['1st Semester', '2nd Semester'] if 2nd semester is already present
  const availableViewSemesters = useMemo(() => {
    if (!hasActiveAcademicYear) {
      return isSecondSemesterPresent
        ? ['1st Semester', '2nd Semester']
        : ['1st Semester'];
    }

    return Array.from(
      new Set(
        [
          ...DEFAULT_SEMESTERS,
          ...(lastRowSemester ? [lastRowSemester] : []),
          ...(Array.isArray(semesterOptions)
            ? semesterOptions.map(normalizeSemesterLabel)
            : []),
        ].filter(Boolean)
      )
    );
  }, [
    hasActiveAcademicYear,
    isSecondSemesterPresent,
    lastRowSemester,
    semesterOptions,
  ]);

  // Keep selected semester valid within the permitted semesters when no academic year is active
  useEffect(() => {
    if (!termsLoaded) return;
    if (!hasActiveAcademicYear) {
      const normalizedCurrent = normalizeSemesterLabel(semester);
      if (
        !normalizedCurrent ||
        !availableViewSemesters.includes(normalizedCurrent)
      ) {
        setSemester(availableViewSemesters[0] || '1st Semester');
      }
    }
  }, [termsLoaded, hasActiveAcademicYear, availableViewSemesters, semester]);

  // Load academic_years to resolve active vs. inactive academic year & semester availability
  useEffect(() => {
    let active = true;
    async function loadTerms() {
      try {
        let academicYearRows = [];

        if (supabase) {
          const { data: ayData, error: ayError } = await supabase
            .from('academic_years')
            .select(
              'academic_year_id, school_year, active_semester, is_active, created_at'
            )
            .order('academic_year_id', { ascending: true });

          if (!ayError && Array.isArray(ayData)) {
            academicYearRows = ayData;
          }
        }

        let proxyData = {};
        if (academicYearRows.length === 0) {
          const res = await callProxy('getAcademicTerms', {
            departmentId,
            department_id: departmentId,
            includeAllAcademicYears: true,
          });
          proxyData =
            res?.data && !Array.isArray(res.data) ? res.data : res || {};
          academicYearRows = extractAcademicYearRows(proxyData);
        }

        const activeRow =
          academicYearRows.find((row) => row?.is_active === true) || null;

        const matchedStudentRow = studentAssignedSY
          ? academicYearRows.find(
              (row) =>
                normalizeSchoolYear(row?.school_year ?? row?.schoolYear) ===
                studentAssignedSY
            ) || null
          : null;

        const targetRow =
          activeRow ||
          matchedStudentRow ||
          pickLastAcademicYearRow(academicYearRows);

        const resolvedSY = normalizeSchoolYear(
          activeRow?.school_year ||
            activeRow?.schoolYear ||
            studentAssignedSY ||
            targetRow?.school_year ||
            targetRow?.schoolYear ||
            proxyData.activeSchoolYear ||
            ''
        );

        // Check if 2nd semester is already present for resolvedSY
        const matchingSYRows = academicYearRows.filter(
          (row) =>
            normalizeSchoolYear(row?.school_year ?? row?.schoolYear) ===
            resolvedSY
        );
        let detected2ndSem = matchingSYRows.some(
          (row) =>
            normalizeSemesterLabel(row?.active_semester ?? row?.semester) ===
            '2nd Semester'
        );

        if (!detected2ndSem && supabase && resolvedSY && departmentId) {
          const [{ data: semSettings }, { data: semEvents }] =
            await Promise.all([
              supabase
                .from('department_fine_settings')
                .select('semester')
                .eq('department_id', departmentId)
                .eq('school_year', resolvedSY)
                .ilike('semester', '%2nd%')
                .limit(1),
              supabase
                .from('events')
                .select('event_id')
                .eq('department_id', departmentId)
                .eq('school_year', resolvedSY)
                .ilike('semester', '%2nd%')
                .limit(1),
            ]);

          if (
            (Array.isArray(semSettings) && semSettings.length > 0) ||
            (Array.isArray(semEvents) && semEvents.length > 0)
          ) {
            detected2ndSem = true;
          }
        }

        const resolvedSem = normalizeSemesterLabel(
          targetRow?.active_semester ||
            targetRow?.semester ||
            proxyData.activeSemester ||
            '1st Semester'
        );

        const sems = Array.isArray(proxyData.semesters)
          ? proxyData.semesters.map(normalizeSemesterLabel).filter(Boolean)
          : [];

        if (!active) return;

        setAcademicYearsList(academicYearRows);
        setLastAcademicYearRow(targetRow);
        setSchoolYear(resolvedSY);
        setHasSecondSemesterData(detected2ndSem);

        if (sems.length > 0 || resolvedSem) {
          setSemesterOptions((prev) =>
            Array.from(
              new Set(
                [
                  ...DEFAULT_SEMESTERS,
                  ...(Array.isArray(prev)
                    ? prev.map(normalizeSemesterLabel)
                    : []),
                  ...sems,
                  ...(resolvedSem ? [resolvedSem] : []),
                ].filter(Boolean)
              )
            )
          );
        }

        if (!userSelectedSemRef.current) {
          if (!activeRow && !detected2ndSem) {
            setSemester('1st Semester');
          } else {
            setSemester(resolvedSem || '1st Semester');
          }
        }
      } catch {
        if (!active) return;
        setAcademicYearsList([]);
        setLastAcademicYearRow(null);
        setSchoolYear(studentAssignedSY || '');
        setHasSecondSemesterData(false);
        if (!userSelectedSemRef.current) {
          setSemester('1st Semester');
        }
      } finally {
        if (active) setTermsLoaded(true);
      }
    }
    loadTerms();
    return () => {
      active = false;
    };
  }, [departmentId, studentAssignedSY]);

  const loadStudentFines = useCallback(async () => {
    if (!departmentId) {
      setLoading(false);
      return;
    }

    const targetSY = normalizeSchoolYear(displayedSY);
    if (!hasActiveAcademicYear && !targetSY) {
      setItems([]);
      setBrackets([]);
      setInKindOptions([]);
      setLoading(false);
      return;
    }

    const permittedSemesters = hasActiveAcademicYear
      ? availableViewSemesters
      : isSecondSemesterPresent
        ? ['1st Semester', '2nd Semester']
        : ['1st Semester'];

    const normalizedSelectedSem = normalizeSemesterLabel(semester);
    const effectiveSem = !hasActiveAcademicYear
      ? permittedSemesters.includes(normalizedSelectedSem)
        ? normalizedSelectedSem
        : permittedSemesters[0]
      : normalizedSelectedSem;

    setLoading(true);
    setErrorMsg('');
    try {
      const res = await callProxy('getStudentFinesLedger', {
        departmentId,
        dwccIdNumber: profile?.dwcc_id_number || undefined,
        schoolYear: targetSY || undefined,
        semester: effectiveSem || undefined,
      });
      const data = res?.data && !Array.isArray(res.data) ? res.data : res || {};
      const visible = Boolean(data.isVisibleToStudents);

      const rawItems = Array.isArray(data.items) ? data.items : [];

      if (effectiveSem === '2nd Semester' && rawItems.length > 0) {
        setHasSecondSemesterData(true);
      }

      // Enforce client-side filtering to the academic year & semester when inactive
      const scopedItems = rawItems.filter((row) => {
        if (!hasActiveAcademicYear) {
          const rowSY = normalizeSchoolYear(
            row?.school_year ?? row?.schoolYear ?? ''
          );
          const rowSem = normalizeSemesterLabel(row?.semester ?? '');
          if (targetSY && rowSY && rowSY !== targetSY) return false;
          if (effectiveSem && rowSem && rowSem !== effectiveSem) return false;
        }
        return true;
      });

      const computedTotalFines = visible
        ? scopedItems.reduce(
            (sum, row) => sum + Number(row?.fineAmount ?? 0),
            0
          )
        : 0;

      const totalReqPts = Number(data.summary?.totalRequiredPoints ?? 0);
      const missedPts = Number(data.summary?.missedPoints ?? 0);
      const rawPct = data.summary?.percentage ?? data.summary?.percentageScore;
      const computedPct =
        rawPct !== undefined && rawPct !== null && Number.isFinite(Number(rawPct))
          ? Math.min(100, Math.max(0, Math.round(Number(rawPct))))
          : totalReqPts > 0
            ? Math.min(100, Math.max(0, Math.round((missedPts / totalReqPts) * 100)))
            : 0;

      setIsVisibleToStudents(visible);
      setItems(scopedItems);
      setSummary({
        totalRequiredPoints: totalReqPts,
        missedPoints: missedPts,
        percentage: visible ? computedPct : 0,
        totalFines: visible
          ? scopedItems.length !== rawItems.length
            ? computedTotalFines
            : Number(data.summary?.totalFines ?? computedTotalFines)
          : 0,
        sanctionType: visible ? data.summary?.sanctionType || 'None' : 'None',
        sanctionDetails: visible ? data.summary?.sanctionDetails || '' : '',
        inKindDescription: visible
          ? data.summary?.inKindDescription || ''
          : '',
        serviceHoursRequired: visible
          ? Number(data.summary?.serviceHoursRequired ?? 0)
          : 0,
        writtenOutputPages: visible
          ? Number(data.summary?.writtenOutputPages ?? 0)
          : 0,
        requiresPledge: visible
          ? Boolean(data.summary?.requiresPledge)
          : false,
        settlementStatus: data.summary?.settlementStatus || 'No Fines',
      });
      setBrackets(visible && Array.isArray(data.brackets) ? data.brackets : []);
      setInKindOptions(
        visible && Array.isArray(data.inKindOptions) ? data.inKindOptions : []
      );
      if (!visible) {
        setViewMode('ledger');
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to load event attendance and fines.'
      );
      setItems([]);
      setBrackets([]);
      setInKindOptions([]);
    } finally {
      setLoading(false);
    }
  }, [
    departmentId,
    profile?.dwcc_id_number,
    displayedSY,
    semester,
    hasActiveAcademicYear,
    availableViewSemesters,
    isSecondSemesterPresent,
  ]);

  useEffect(() => {
    if (!termsLoaded) return;
    loadStudentFines();
  }, [termsLoaded, loadStudentFines]);

  const displayedPercentage = useMemo(() => {
    if (!isVisibleToStudents) return 0;
    const explicitPct = Number(summary?.percentage);
    if (Number.isFinite(explicitPct) && explicitPct > 0) {
      return Math.min(100, Math.max(0, Math.round(explicitPct)));
    }
    if (Number(summary?.totalRequiredPoints) > 0) {
      return Math.min(
        100,
        Math.max(
          0,
          Math.round(
            (Number(summary?.missedPoints || 0) /
              Number(summary.totalRequiredPoints)) *
              100
          )
        )
      );
    }
    return 0;
  }, [
    isVisibleToStudents,
    summary?.percentage,
    summary?.missedPoints,
    summary?.totalRequiredPoints,
  ]);

  const matchedBracket = useMemo(() => {
    if (!isVisibleToStudents || !Array.isArray(brackets) || brackets.length === 0) {
      return null;
    }
    if (displayedPercentage <= 0 && Number(summary?.missedPoints || 0) <= 0) {
      return null;
    }
    const sorted = [...brackets].sort(
      (a, b) =>
        Number(a?.min_percentage ?? a?.minPct ?? 0) -
        Number(b?.min_percentage ?? b?.minPct ?? 0)
    );
    return (
      sorted.find(
        (b) =>
          displayedPercentage >= Number(b?.min_percentage ?? b?.minPct ?? 0) &&
          displayedPercentage <= Number(b?.max_percentage ?? b?.maxPct ?? 100)
      ) || null
    );
  }, [isVisibleToStudents, brackets, displayedPercentage, summary?.missedPoints]);

  const consequenceInfo = useMemo(() => {
    if (!isVisibleToStudents) {
      return {
        label: 'Hidden',
        notes: [],
      };
    }

    if (
      displayedPercentage <= 0 &&
      Number(summary?.missedPoints || 0) <= 0 &&
      Number(summary?.totalFines || 0) <= 0
    ) {
      return {
        label: 'None (No Fine)',
        notes: [],
      };
    }

    const rawSanction =
      matchedBracket?.sanction_type ||
      matchedBracket?.sanctionType ||
      summary?.sanctionType ||
      'None';

    const serviceHours = Number(
      matchedBracket?.service_hours ??
        matchedBracket?.serviceHours ??
        summary?.serviceHoursRequired ??
        0
    );
    const writtenPages = Number(
      matchedBracket?.written_pages ??
        matchedBracket?.writtenPages ??
        summary?.writtenOutputPages ??
        0
    );
    const requiresPledge = Boolean(
      matchedBracket?.requires_pledge ??
        matchedBracket?.requiresPledge ??
        summary?.requiresPledge
    );
    const inKindDesc =
      matchedBracket?.in_kind_description ??
      matchedBracket?.inKindDescription ??
      summary?.inKindDescription ??
      '';
    const bracketDesc = matchedBracket?.description ?? summary?.sanctionDetails ?? '';

    const notes = [];
    if (serviceHours > 0) {
      notes.push(`${serviceHours} hrs Community Service`);
    }
    if (writtenPages > 0) {
      notes.push(`${writtenPages} pages written output`);
    }
    if (requiresPledge && !String(rawSanction).toLowerCase().includes('pledge')) {
      notes.push('Pledge required');
    }
    if (inKindDesc) {
      notes.push(inKindDesc);
    } else if (
      String(rawSanction).toLowerCase().includes('in-kind') &&
      inKindOptions.length > 0
    ) {
      notes.push(`Approved items: ${inKindOptions.join(', ')}`);
    }
    if (bracketDesc && !notes.includes(bracketDesc)) {
      notes.push(bracketDesc);
    }

    return {
      label: rawSanction,
      notes,
    };
  }, [
    isVisibleToStudents,
    displayedPercentage,
    summary,
    matchedBracket,
    inKindOptions,
  ]);

  const lookupRows = useMemo(() => {
    const sorted = [...brackets].sort(
      (a, b) =>
        Number(a?.min_percentage ?? a?.minPct ?? 0) -
        Number(b?.min_percentage ?? b?.minPct ?? 0)
    );
    const findBracketForPct = (p) =>
      sorted.find(
        (b) =>
          p >= Number(b?.min_percentage ?? b?.minPct ?? 0) &&
          p <= Number(b?.max_percentage ?? b?.maxPct ?? 100)
      ) || null;

    const rows = [];
    for (let leftPct = 1; leftPct <= 50; leftPct += 1) {
      const rightPct = leftPct + 50;
      const leftBr = findBracketForPct(leftPct);
      const rightBr = findBracketForPct(rightPct);
      rows.push({
        leftPct,
        leftAmount: leftBr ? interpolateBracketPeso(leftPct, leftBr) : 0,
        rightPct,
        rightAmount: rightBr ? interpolateBracketPeso(rightPct, rightBr) : 0,
      });
    }
    return rows;
  }, [brackets]);

  const headerRight = (
    <div className="text-right">
      <p className="text-xs font-bold text-gray-900">{studentName}</p>
      {dwccIdDisplay && (
        <p className="text-[11px] text-gray-500">DWCC ID · {dwccIdDisplay}</p>
      )}
    </div>
  );

  return (
    <SidebarLayout
      portalLabel="STUDENT PORTAL"
      navItems={STUDENT_NAV_ITEMS}
      headerRight={headerRight}
      footerTagline="DWCC · Campus management"
    >
      {viewMode === 'equivalent' && isVisibleToStudents ? (
        <div className="space-y-5">
          <button
            type="button"
            onClick={() => setViewMode('ledger')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4B2C] hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Event Attendance &amp; Fines</span>
          </button>

          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#1D4B2C]">
              FINES ·{' '}
              {displayedSY ? formatDisplaySY(displayedSY) : 'No Academic Year'}{' '}
              · {semester || '1st Semester'}
            </p>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-0.5">
              Fines Equivalent
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              View fine tiers, percentage equivalents, and accepted in-kind
              contributions.
            </p>
          </div>

          {brackets.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {brackets.map((br) => {
                const minP = br.min_percentage ?? br.minPct ?? 0;
                const maxP = br.max_percentage ?? br.maxPct ?? 0;
                const minA = Number(br.min_amount ?? br.minAmount ?? 0);
                const maxA = Number(br.max_amount ?? br.maxAmount ?? 0);
                return (
                  <div
                    key={br.bracket_id ?? br.id ?? `${minP}-${maxP}`}
                    className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-gray-900">
                        {minP}% – {maxP}%
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-gray-100 text-gray-700 text-[11px] font-semibold">
                        ₱{minA.toLocaleString()} – ₱{maxA.toLocaleString()}
                      </span>
                    </div>
                    <p className="text-xs font-bold text-gray-900">
                      {br.sanction_type || br.sanctionType || 'Monetary'}
                    </p>
                    {br.description && (
                      <p className="text-xs text-gray-500 leading-relaxed">
                        {br.description}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <section className="lg:col-span-2 rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs space-y-3">
              <div>
                <h2 className="text-sm font-bold text-gray-900">
                  Fines &amp; Percentage Lookup Table
                </h2>
                <p className="text-xs text-gray-500">
                  Whole-peso equivalents by attendance missed percentage.
                </p>
              </div>

              <div className="overflow-x-auto border border-gray-100 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-gray-200 text-[11px] font-semibold text-gray-500 bg-[#FAFDFB]">
                      <th className="py-2.5 px-3">Percentage</th>
                      <th className="py-2.5 px-3 text-right">Fine Amount</th>
                      <th className="py-2.5 px-3 border-l border-gray-100">
                        Percentage
                      </th>
                      <th className="py-2.5 px-3 text-right">Fine Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 tabular-nums">
                    {lookupRows.map((row) => (
                      <tr key={row.leftPct} className="hover:bg-[#F7FAF8]">
                        <td className="py-2 px-3 text-gray-700">
                          {row.leftPct}%
                        </td>
                        <td className="py-2 px-3 text-right font-semibold text-[#1D4B2C]">
                          ₱{row.leftAmount.toLocaleString()}
                        </td>
                        <td className="py-2 px-3 text-gray-700 border-l border-gray-100">
                          {row.rightPct}%
                        </td>
                        <td className="py-2 px-3 text-right font-semibold text-[#1D4B2C]">
                          ₱{row.rightAmount.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs space-y-3 h-fit">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-gray-900">
                  Approved In-Kind Options
                </h2>
                <Gift className="w-4 h-4 text-[#1D4B2C]" />
              </div>
              {inKindOptions.length === 0 ? (
                <p className="text-xs text-gray-500">
                  No in-kind items listed for this term.
                </p>
              ) : (
                <ul className="space-y-2 text-xs text-gray-700">
                  {inKindOptions.map((opt) => (
                    <li
                      key={opt}
                      className="flex items-center gap-2 rounded-lg bg-[#FAFDFB] border border-gray-100 px-3 py-2 font-medium"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-[#1D4B2C]" />
                      <span>{opt}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                FINES ·{' '}
                {displayedSY
                  ? formatDisplaySY(displayedSY)
                  : 'No Academic Year'}{' '}
                · {semester || '1st Semester'}
              </p>
              <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-0.5">
                Event Attendance &amp; Fines
              </h1>
              <p className="text-xs text-gray-500 mt-1">
                Track your required campus events and view any applicable fines.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {availableViewSemesters.length > 1 && (
                <div className="inline-flex items-center p-1 rounded-xl bg-[#F2F7F4] border border-[#DCE8E0]">
                  {availableViewSemesters.map((sem) => {
                    const active = normalizeSemesterLabel(semester) === sem;
                    return (
                      <button
                        key={sem}
                        type="button"
                        onClick={() => {
                          userSelectedSemRef.current = true;
                          setSemester(sem);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#1D4B2C] text-white shadow-2xs'
                            : 'text-gray-700 hover:bg-white/70'
                        }`}
                      >
                        {sem}
                      </button>
                    );
                  })}
                </div>
              )}

              {isVisibleToStudents && (
                <button
                  type="button"
                  onClick={() => setViewMode('equivalent')}
                  className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold shadow-2xs transition-colors shrink-0 cursor-pointer"
                >
                  View Fines Equivalent
                </button>
              )}
            </div>
          </div>

          {!hasActiveAcademicYear && termsLoaded && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 font-medium flex items-center gap-2">
              <Lock className="w-4 h-4 shrink-0 text-amber-700" />
              <span>
                No active academic year is currently set. Showing your fines
                for{' '}
                <strong>
                  {displayedSY
                    ? formatDisplaySY(displayedSY)
                    : 'your academic year'}
                </strong>{' '}
                (
                {isSecondSemesterPresent
                  ? '1st Semester and 2nd Semester'
                  : '1st Semester only'}
                ).
              </span>
            </div>
          )}

          {!loading && !isVisibleToStudents && (
            <div className="rounded-xl border border-gray-200 bg-[#FAFDFB] px-4 py-3 flex items-center gap-2.5 text-xs text-gray-600">
              <EyeOff className="w-4 h-4 text-gray-500 shrink-0" />
              <span>
                Fine amounts and sanction equivalents are currently hidden by
                your department officers. You can still view your attendance
                status for required events below.
              </span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 font-medium">
              {errorMsg}
            </div>
          )}

          {!loading && items.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-gray-200/90 bg-[#FAFDFB] px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 text-gray-600 font-medium">
                  <Percent className="w-3.5 h-3.5 text-[#1D4B2C]" />
                  <span>Missed Percentage:</span>
                </span>
                {isVisibleToStudents ? (
                  <>
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#E8F5EC] text-[#1D4B2C] font-bold tabular-nums">
                      {displayedPercentage}%
                    </span>
                    {summary.totalRequiredPoints > 0 && (
                      <span className="text-[11px] text-gray-500 tabular-nums">
                        ({summary.missedPoints} / {summary.totalRequiredPoints} pts)
                      </span>
                    )}
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1 text-gray-400 font-semibold tabular-nums">
                    <Lock className="w-3 h-3" />
                    <span>0%</span>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-gray-600 font-medium">
                  <ShieldAlert className="w-3.5 h-3.5 text-[#1D4B2C]" />
                  <span>Consequence:</span>
                </span>
                {isVisibleToStudents ? (
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold ${getSanctionBadgeClass(
                      consequenceInfo.label
                    )}`}
                  >
                    {consequenceInfo.label}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-gray-400 font-semibold">
                    <Lock className="w-3 h-3" />
                    <span>Hidden</span>
                  </span>
                )}
                {isVisibleToStudents && consequenceInfo.notes.length > 0 && (
                  <span className="text-[11px] text-gray-600">
                    · {consequenceInfo.notes.join(' · ')}
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-gray-200/90 bg-white overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-gray-200 text-[11px] font-semibold text-gray-500 bg-[#FAFDFB]">
                    <th className="py-3.5 px-5">Required Event</th>
                    <th className="py-3.5 px-4">Date</th>
                    <th className="py-3.5 px-4">Attendance Status</th>
                    <th className="py-3.5 px-5 text-right">Fine Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {loading ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="py-10 text-center text-gray-400"
                      >
                        Loading required events...
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="py-10 text-center text-gray-400"
                      >
                        No required events found for your profile and term.
                      </td>
                    </tr>
                  ) : (
                    items.map((row) => {
                      const isAttended =
                        row.attended ||
                        String(row.attendanceStatus).toLowerCase() ===
                          'attended';
                      const rowFine = isVisibleToStudents
                        ? Number(row.fineAmount ?? 0)
                        : 0;

                      return (
                        <tr
                          key={row.event_id}
                          className="hover:bg-[#FAFDFB] transition-colors"
                        >
                          <td className="py-4 px-5 font-medium text-gray-900">
                            {row.title}
                          </td>
                          <td className="py-4 px-4 text-gray-500">
                            {formatShortDate(row.date)}
                          </td>
                          <td className="py-4 px-4">
                            {isAttended ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#E8F5EC] text-[#1D4B2C] text-[11px] font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Attended</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-50 text-red-600 text-[11px] font-semibold">
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Absent</span>
                              </span>
                            )}
                          </td>
                          <td
                            className={`py-4 px-5 text-right tabular-nums ${
                              isVisibleToStudents && rowFine > 0
                                ? 'font-bold text-gray-900'
                                : 'text-gray-500'
                            }`}
                          >
                            {isVisibleToStudents ? (
                              formatPeso(rowFine)
                            ) : (
                              <span className="inline-flex items-center gap-1 text-gray-400">
                                <Lock className="w-3 h-3" />
                                <span>{formatPeso(0)}</span>
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {!loading && items.length > 0 && (
                  <tfoot>
                    <tr className="border-t border-gray-200 bg-white text-xs font-bold">
                      <td colSpan={2} className="py-4 px-5 text-gray-900">
                        Total Fines
                      </td>
                      <td className="py-4 px-4 text-right text-gray-600 tabular-nums">
                        {isVisibleToStudents ? (
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#E8F5EC] text-[#1D4B2C] text-[11px] font-bold">
                              {displayedPercentage}%
                            </span>
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${getSanctionBadgeClass(
                                consequenceInfo.label
                              )}`}
                            >
                              {consequenceInfo.label}
                            </span>
                          </div>
                        ) : (
                          <span className="text-gray-400 text-[11px]">0%</span>
                        )}
                      </td>
                      <td
                        className={`py-4 px-5 text-right tabular-nums ${
                          isVisibleToStudents
                            ? 'text-[#1D4B2C]'
                            : 'text-gray-400'
                        }`}
                      >
                        {isVisibleToStudents
                          ? formatPeso(summary.totalFines)
                          : formatPeso(0)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}