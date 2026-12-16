import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Filter,
  Gift,
  HeartHandshake,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

const DEFAULT_SEMESTERS = ['1st Semester', '2nd Semester'];

const SETTLEMENT_STATUSES = {
  PENDING: 'Pending',
  SETTLED: 'Settled',
  NO_FINES: 'No Fines',
};

const SANCTION_CHOICES = [
  'Monetary',
  'In-kind',
  'Community Service',
  'Pledge',
];

const SANCTION_TYPES = {
  NONE: 'None',
  MONETARY: 'Monetary',
  IN_KIND: 'In-kind',
  COMMUNITY_SERVICE: 'Community Service',
  PLEDGE: 'Pledge',
};

const YEAR_LEVEL_TABS = [
  { label: 'First Year', yearNum: 1 },
  { label: 'Second Year', yearNum: 2 },
  { label: 'Third Year', yearNum: 3 },
  { label: 'Fourth Year', yearNum: 4 },
];

const YEAR_FILTER_OPTIONS = [
  { label: 'All Years', yearNum: null },
  ...YEAR_LEVEL_TABS,
];

const EXPORT_SCOPE_OPTIONS = [
  {
    value: 'CURRENT_VIEW',
    label: 'Current Filtered Table (Active Year Level & Filters)',
  },
  {
    value: 'ALL_YEAR_LEVELS',
    label: 'All Year Levels (Matching Status, Sanction & Search Filters)',
  },
  {
    value: 'DELINQUENT_ONLY',
    label: 'Students With Fines Only (Pending & Settled Across All Years)',
  },
  {
    value: 'PENDING_ONLY',
    label: 'Unsettled / Pending Fines Only (Across All Years)',
  },
  {
    value: 'YEAR_SUMMARY',
    label: 'Departmental Fines Summary by Year Level (Aggregated Report)',
  },
];

function asArray(val, fallback = []) {
  if (Array.isArray(val)) return val.filter(Boolean);
  return Array.isArray(fallback) ? fallback.filter(Boolean) : [];
}

function safeFilter(val, predicate) {
  const list = asArray(val);
  return typeof predicate === 'function' ? list.filter(predicate) : list;
}

function normalizeSchoolYear(sy = '') {
  return String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();
}

function buildSchoolYearVariants(sy = '') {
  const clean = normalizeSchoolYear(sy);
  if (!clean) return [];
  return Array.from(
    new Set([
      clean,
      clean.replace('-', ' - '),
      clean.replace('-', ' – '),
      clean.replace('-', ' — '),
    ])
  );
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

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function normalizeSettlementStatus(rawStatus = '', hasZeroPoints = false) {
  const clean = String(rawStatus || '')
    .trim()
    .toLowerCase();
  if (clean === 'settled') return SETTLEMENT_STATUSES.SETTLED;
  if (clean === 'pending') return SETTLEMENT_STATUSES.PENDING;
  if (clean === 'no fines' || clean === 'no fine' || clean === 'not applicable') {
    return SETTLEMENT_STATUSES.NO_FINES;
  }
  return hasZeroPoints ? SETTLEMENT_STATUSES.NO_FINES : SETTLEMENT_STATUSES.PENDING;
}

function getStudentIdentityKey(st = {}, fallbackIdx = 0) {
  const dwcc = String(st?.dwcc_id_number || st?.idNumber || '')
    .trim()
    .toLowerCase();
  if (dwcc) return `dwcc:${dwcc}`;
  const sid = Number(st?.student_id);
  if (Number.isInteger(sid) && sid > 0) return `sid:${sid}`;
  if (st?.entry_id) return `entry:${st.entry_id}`;
  return `row:${fallbackIdx}`;
}

function parseSanctionParts(sanctionValue = '') {
  const raw = String(sanctionValue || '').trim();
  if (
    !raw ||
    raw.toLowerCase() === 'none' ||
    raw.toLowerCase() === 'unconfigured'
  ) {
    return [];
  }

  const canonicalMap = {
    monetary: 'Monetary',
    'in-kind': 'In-kind',
    'in kind': 'In-kind',
    'community service': 'Community Service',
    pledge: 'Pledge',
  };

  const parts = raw
    .split(/\s*(?:\+|,|&|\band\b)\s*/i)
    .map((part) => part.trim())
    .filter(Boolean);

  const normalized = parts.map(
    (part) => canonicalMap[part.toLowerCase()] || part
  );
  return Array.from(new Set(normalized));
}

function formatSanctionCombination(sanctionValueOrList = '') {
  const rawList = Array.isArray(sanctionValueOrList)
    ? sanctionValueOrList
    : parseSanctionParts(sanctionValueOrList);

  const canonicalMap = {
    monetary: 'Monetary',
    'in-kind': 'In-kind',
    'in kind': 'In-kind',
    'community service': 'Community Service',
    pledge: 'Pledge',
  };

  const cleaned = rawList
    .map((item) => {
      const s = String(item || '').trim();
      if (!s || s.toLowerCase() === 'none') return '';
      return canonicalMap[s.toLowerCase()] || s;
    })
    .filter(Boolean);

  const unique = Array.from(new Set(cleaned));
  return unique.length > 0 ? unique.join(' + ') : 'None';
}

function hasSanctionPart(sanctionType = '', targetPart = '') {
  const parts = parseSanctionParts(sanctionType).map((p) => p.toLowerCase());
  return parts.includes(String(targetPart || '').trim().toLowerCase());
}

function isCompletedEvent(event = {}) {
  const status = String(
    event?.event_status ?? event?.approval_status ?? ''
  )
    .trim()
    .toLowerCase();
  return status === 'completed';
}

function parseYearNumFromCourseAndYear(courseAndYear = '') {
  const raw = String(courseAndYear || '')
    .trim()
    .toLowerCase();
  if (!raw) return null;
  if (/\b(4|4th|fourth|iv)\b/.test(raw) || /[^0-9]4$/.test(raw)) return 4;
  if (/\b(3|3rd|third|iii)\b/.test(raw) || /[^0-9]3$/.test(raw)) return 3;
  if (/\b(2|2nd|second|ii)\b/.test(raw) || /[^0-9]2$/.test(raw)) return 2;
  if (/\b(1|1st|first|i)\b/.test(raw) || /[^0-9]1$/.test(raw)) return 1;
  return null;
}

function resolveStudentYearNum(st = {}) {
  if (Number.isInteger(Number(st?.yearNum)) && Number(st.yearNum) >= 1) {
    return Number(st.yearNum);
  }
  if (Number.isInteger(Number(st?.year_level)) && Number(st.year_level) >= 1) {
    return Number(st.year_level);
  }
  const fromCourse = parseYearNumFromCourseAndYear(
    st?.course_and_year ?? st?.courseAndYear ?? ''
  );
  if (fromCourse) return fromCourse;

  const yrLabel = String(st?.yearLevel || st?.year_level || '')
    .trim()
    .toLowerCase();
  const matchedTab = YEAR_LEVEL_TABS.find(
    (t) => t.label.toLowerCase() === yrLabel
  );
  return matchedTab ? matchedTab.yearNum : 1;
}

function getCategoryFromScope(event = {}) {
  const rawScope = String(
    event?.audience_scope ?? event?.event_scope ?? event?.scope_label ?? ''
  )
    .trim()
    .toLowerCase();

  if (
    rawScope.includes('campus') ||
    rawScope.includes('open to all') ||
    rawScope.includes('institutional')
  ) {
    return 'Institutional';
  }
  return 'Departmental';
}

function getSanctionBadgeClass(type) {
  const clean = String(type || '').toLowerCase();
  if (!clean || clean === 'none') {
    return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]';
  }
  if (clean.includes('community service')) {
    return 'bg-purple-50 text-purple-800 border border-purple-200';
  }
  if (clean.includes('in-kind')) {
    return 'bg-sky-50 text-sky-800 border border-sky-200';
  }
  if (clean.includes('monetary')) {
    return 'bg-amber-50 text-amber-800 border border-amber-200';
  }
  if (clean.includes('pledge')) {
    return 'bg-indigo-50 text-indigo-800 border border-indigo-200';
  }
  return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]';
}

function getPctBadgeClass(pct) {
  if (pct <= 0) return 'bg-[#E1EFE6] text-[#1D4B2C]';
  if (pct <= 50) return 'bg-amber-50 text-amber-800 border border-amber-200';
  if (pct <= 75) return 'bg-orange-50 text-orange-800 border border-orange-200';
  return 'bg-red-50 text-red-700 border border-red-200';
}

function getStatusPillClass(status) {
  if (status === SETTLEMENT_STATUSES.SETTLED) {
    return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]';
  }
  if (status === SETTLEMENT_STATUSES.NO_FINES) {
    return 'bg-gray-100 text-gray-700 border border-gray-200';
  }
  return 'bg-amber-50 text-amber-800 border border-amber-200';
}

function normalizeYearLevelLabel(st = {}) {
  if (st?.yearLevel) return String(st.yearLevel);
  const num = resolveStudentYearNum(st);
  const match = YEAR_LEVEL_TABS.find((t) => t.yearNum === num);
  return match ? match.label : 'First Year';
}

function getDefaultWrittenPagesForBracket(minPct = 0, maxPct = 0) {
  const min = Number(minPct) || 0;
  const max = Number(maxPct) || 0;
  if (min >= 76 || max >= 100) return 10;
  if (min >= 51 || max >= 75) return 5;
  return 0;
}

function resolveBracketPesoBounds(bracket = {}) {
  const minPct = Number(bracket.minPct ?? bracket.min_percentage ?? 0);
  const maxPct = Number(bracket.maxPct ?? bracket.max_percentage ?? 0);
  const ratePerPoint = Number(
    bracket.ratePerPoint ?? bracket.rate_per_point ?? 0
  );

  let minAmt = Number(bracket.minAmount ?? bracket.min_amount ?? 0);
  let maxAmt = Number(bracket.maxAmount ?? bracket.max_amount ?? 0);

  if (minAmt <= 0 && maxAmt <= 0) {
    if (minPct >= 76 || maxPct >= 100) {
      minAmt = 400;
      maxAmt = ratePerPoint > 0 ? Math.max(400, Math.round(ratePerPoint * 100)) : 500;
    } else if (minPct >= 51 || maxPct >= 75) {
      minAmt = 280;
      maxAmt = ratePerPoint > 0 ? Math.max(280, Math.round(ratePerPoint * 100)) : 400;
    } else if (minPct > 0 || maxPct > 0) {
      minAmt = 50;
      maxAmt = ratePerPoint > 0 ? Math.max(50, Math.round(ratePerPoint * 100)) : 280;
    }
  } else if (maxAmt <= 0 && ratePerPoint > 0) {
    maxAmt = Math.max(minAmt, Math.round(ratePerPoint * 100));
  }

  return { minAmt, maxAmt, minPct, maxPct };
}

function calculatePesosFromPercentage(pct, bracket, missedPoints = 0) {
  const cleanPct = Math.min(100, Math.max(0, Math.round(Number(pct) || 0)));
  if (cleanPct <= 0 || !bracket) return 0;

  const { minAmt, maxAmt, minPct, maxPct } = resolveBracketPesoBounds(bracket);

  if (maxPct > minPct && (maxAmt > 0 || minAmt > 0)) {
    const ratio = Math.max(0, Math.min(1, (cleanPct - minPct) / (maxPct - minPct)));
    return Math.round(minAmt + ratio * (maxAmt - minAmt));
  }

  const ratePerPoint = Number(
    bracket.ratePerPoint ?? bracket.rate_per_point ?? 0
  );
  if (ratePerPoint > 0 && Number(missedPoints) > 0) {
    return Math.round(Number(missedPoints) * ratePerPoint);
  }

  if (maxPct <= minPct) return Math.round(minAmt);
  return 0;
}

function computeStudentFine({
  missedPoints = 0,
  totalRequiredPoints = 0,
  brackets = [],
}) {
  const safeTotal = Math.max(0, Number(totalRequiredPoints) || 0);
  const safeMissed = Math.max(0, Number(missedPoints) || 0);
  const pct =
    safeTotal > 0 ? Math.min(100, Math.round((safeMissed / safeTotal) * 100)) : 0;

  if (safeMissed <= 0 || pct <= 0) {
    return {
      totalRequiredPoints: safeTotal,
      missedPoints: 0,
      pct: 0,
      bracket: null,
      sanctionType: SANCTION_TYPES.NONE,
      sanctionDetails: 'No Fine',
      fineAmount: 0,
      requiresPledge: false,
    };
  }

  const sortedBrackets = [...asArray(brackets)].sort(
    (a, b) => Number(a?.minPct ?? 0) - Number(b?.minPct ?? 0)
  );
  const matchedBracket =
    sortedBrackets.find(
      (b) => pct >= Number(b?.minPct ?? 0) && pct <= Number(b?.maxPct ?? 100)
    ) ||
    sortedBrackets[sortedBrackets.length - 1] ||
    null;

  if (!matchedBracket) {
    return {
      totalRequiredPoints: safeTotal,
      missedPoints: safeMissed,
      pct,
      bracket: null,
      sanctionType: 'Unconfigured',
      sanctionDetails: 'Configure semester brackets in Fines Settings',
      fineAmount: 0,
      requiresPledge: false,
    };
  }

  const sanctionType = formatSanctionCombination(
    matchedBracket.sanctionType || SANCTION_TYPES.MONETARY
  );
  const includesMonetary = hasSanctionPart(sanctionType, 'Monetary');
  const includesInKind = hasSanctionPart(sanctionType, 'In-kind');
  const includesService = hasSanctionPart(sanctionType, 'Community Service');
  const includesPledge =
    hasSanctionPart(sanctionType, 'Pledge') ||
    Boolean(matchedBracket.requiresPledge);

  const fineAmount = includesMonetary
    ? calculatePesosFromPercentage(pct, matchedBracket, safeMissed)
    : 0;
  const serviceHours = Number(matchedBracket.serviceHours ?? 0);
  const writtenPages = Number(
    matchedBracket.writtenPages ??
      getDefaultWrittenPagesForBracket(
        matchedBracket.minPct,
        matchedBracket.maxPct
      )
  );

  const detailParts = [];
  if (includesMonetary) {
    detailParts.push(`₱${fineAmount.toLocaleString()} Monetary`);
  }
  if (includesInKind) {
    detailParts.push('In-kind');
  }
  if (includesService) {
    detailParts.push(
      serviceHours > 0
        ? `${serviceHours} hrs Community Service`
        : 'Community Service'
    );
  }
  if (writtenPages > 0) {
    detailParts.push(`${writtenPages} pages written output (back-to-back)`);
  }
  if (includesPledge) {
    detailParts.push('Pledge');
  }

  return {
    totalRequiredPoints: safeTotal,
    missedPoints: safeMissed,
    pct,
    bracket: matchedBracket,
    sanctionType,
    sanctionDetails: detailParts.join(' + ') || sanctionType,
    fineAmount,
    requiresPledge: includesPledge,
  };
}

export default function Fines() {
  const { profile } = useAuth();
  const userSelectedSemRef = useRef(false);

  const departmentId = useMemo(
    () =>
      Number(
        profile?.department_id ??
          profile?.departments?.department_id ??
          0
      ),
    [profile]
  );

  const officerAssignedSY = useMemo(
    () => normalizeSchoolYear(profile?.school_year || ''),
    [profile?.school_year]
  );

  const [schoolYear, setSchoolYear] = useState('');
  const [semester, setSemester] = useState('');
  const [academicYearsList, setAcademicYearsList] = useState([]);
  const [lastAcademicYearRow, setLastAcademicYearRow] = useState(null);
  const [semesterOptions, setSemesterOptions] = useState(DEFAULT_SEMESTERS);
  const [hasSecondSemesterData, setHasSecondSemesterData] = useState(false);
  const [termsLoaded, setTermsLoaded] = useState(false);

  // 'ledger' | 'equivalent'
  const [viewMode, setViewMode] = useState('ledger');
  const [studentVisibility, setStudentVisibility] = useState(false);

  const [semesterPoints, setSemesterPoints] = useState({
    Departmental: 0,
    Institutional: 0,
  });

  const [brackets, setBrackets] = useState([]);
  const [inKindOptions, setInKindOptions] = useState([]);
  const [newInKindItem, setNewInKindItem] = useState('');

  // Separated Filter Controls
  const [yearFilter, setYearFilter] = useState('All Years');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sanctionFilter, setSanctionFilter] = useState('ALL');
  const [pledgeFilter, setPledgeFilter] = useState('ALL');
  const [minPctFilter, setMinPctFilter] = useState('');
  const [maxPctFilter, setMaxPctFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [filtersExpanded, setFiltersExpanded] = useState(true);
  const [savingRowStatus, setSavingRowStatus] = useState(false);

  // Pop-up modal state when clicking a table row
  const [selectedRowDetail, setSelectedRowDetail] = useState(null);

  // Export Report Modal State
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState('PDF'); // 'PDF' | 'CSV'
  const [exportScope, setExportScope] = useState('CURRENT_VIEW');
  const [exportIncludeEventBreakdown, setExportIncludeEventBreakdown] =
    useState(false);
  const [exportIncludeSettlementNotes, setExportIncludeSettlementNotes] =
    useState(true);

  // Modal state for updating a student's status via row action button
  const [editingStudent, setEditingStudent] = useState(null);
  const [editingStatus, setEditingStatus] = useState(
    SETTLEMENT_STATUSES.PENDING
  );
  const [editingInKind, setEditingInKind] = useState('');
  const [editingServiceHours, setEditingServiceHours] = useState(0);
  const [editingPledgeSubmitted, setEditingPledgeSubmitted] = useState(false);

  const [loading, setLoading] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [rawEvents, setRawEvents] = useState([]);
  const [students, setStudents] = useState([]);

  const departmentName =
    profile?.departments?.department_name || 'Department Workspace';

  const safeBrackets = useMemo(() => asArray(brackets), [brackets]);
  const safeInKindOptions = useMemo(() => asArray(inKindOptions), [inKindOptions]);

  // Close row detail modal on Escape
  useEffect(() => {
    if (!selectedRowDetail) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setSelectedRowDetail(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedRowDetail]);

  // Determine whether ANY academic year in academic_years is currently active
  const activeAcademicYearRow = useMemo(
    () =>
      asArray(academicYearsList).find((row) => row?.is_active === true) || null,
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
    if (officerAssignedSY) return officerAssignedSY;
    if (lastRowSY) return lastRowSY;
    return '';
  }, [schoolYear, officerAssignedSY, lastRowSY]);

  // All academic_years rows matching the displayed school year
  const displayedSYRows = useMemo(() => {
    const targetSY = normalizeSchoolYear(displayedSY);
    if (!targetSY) return [];
    return asArray(academicYearsList).filter(
      (row) =>
        normalizeSchoolYear(row?.school_year ?? row?.schoolYear) === targetSY
    );
  }, [academicYearsList, displayedSY]);

  const isDisplayedSYActive = useMemo(
    () => displayedSYRows.some((row) => row?.is_active === true),
    [displayedSYRows]
  );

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

  // Semesters the user is allowed to view for the displayed academic year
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
          ...asArray(semesterOptions).map(normalizeSemesterLabel),
        ].filter(Boolean)
      )
    );
  }, [
    hasActiveAcademicYear,
    isSecondSemesterPresent,
    lastRowSemester,
    semesterOptions,
  ]);

  // Ensure selected semester stays within the permitted semesters when no academic year is active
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

  // Fetch rows from public.academic_years so the officer's assigned / latest record displays in the table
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

        const matchedOfficerRow = officerAssignedSY
          ? academicYearRows.find(
              (row) =>
                normalizeSchoolYear(row?.school_year ?? row?.schoolYear) ===
                officerAssignedSY
            ) || null
          : null;

        const targetRow =
          activeRow ||
          matchedOfficerRow ||
          pickLastAcademicYearRow(academicYearRows);

        const resolvedSY = normalizeSchoolYear(
          activeRow?.school_year ||
            activeRow?.schoolYear ||
            officerAssignedSY ||
            targetRow?.school_year ||
            targetRow?.schoolYear ||
            proxyData.activeSchoolYear ||
            ''
        );

        // Check if 2nd semester already exists for resolvedSY in academic_years or semester_fine_settings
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
          const syVariants = buildSchoolYearVariants(resolvedSY);
          const [{ data: semSettings }, { data: semEvents }] =
            await Promise.all([
              supabase
                .from('semester_fine_settings')
                .select('semester')
                .eq('department_id', departmentId)
                .in('school_year', syVariants)
                .ilike('semester', '%2nd%')
                .limit(1),
              supabase
                .from('events')
                .select('event_id')
                .eq('organizing_department_id', departmentId)
                .in('school_year', syVariants)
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

        const sems = Array.from(
          new Set(
            [
              ...DEFAULT_SEMESTERS,
              ...(Array.isArray(proxyData.semesters)
                ? proxyData.semesters.map(normalizeSemesterLabel)
                : []),
            ].filter(Boolean)
          )
        );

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
                  ...asArray(prev).map(normalizeSemesterLabel),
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
        setSchoolYear(officerAssignedSY || '');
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
  }, [departmentId, officerAssignedSY]);

  const loadFinesLedgerData = useCallback(async () => {
    if (!departmentId) {
      setStudents([]);
      setRawEvents([]);
      setBrackets([]);
      setInKindOptions([]);
      setLoading(false);
      return;
    }

    const targetSY = normalizeSchoolYear(displayedSY);
    if (!hasActiveAcademicYear && !targetSY) {
      setStudents([]);
      setRawEvents([]);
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
      const res = await callProxy('getOfficerFinesLedger', {
        departmentId,
        schoolYear: targetSY || undefined,
        semester: effectiveSem || undefined,
      });
      const data = res?.data && !Array.isArray(res.data) ? res.data : res || {};

      let resolvedSettings = data.settings || null;
      let resolvedBrackets = asArray(data.brackets);
      let resolvedInKind = asArray(data.inKindOptions);

      // Direct fallback to semester_fine_settings, semester_fine_brackets, and semester_in_kind_options
      if (
        supabase &&
        departmentId &&
        (!resolvedSettings ||
          resolvedBrackets.length === 0 ||
          resolvedInKind.length === 0)
      ) {
        const syVariants = buildSchoolYearVariants(targetSY);

        let settingsQuery = supabase
          .from('semester_fine_settings')
          .select('*')
          .eq('department_id', departmentId);

        let bracketsQuery = supabase
          .from('semester_fine_brackets')
          .select('*')
          .eq('department_id', departmentId)
          .order('sort_order', { ascending: true })
          .order('min_percentage', { ascending: true });

        let inKindQuery = supabase
          .from('semester_in_kind_options')
          .select('*')
          .eq('department_id', departmentId);

        if (syVariants.length > 0) {
          settingsQuery = settingsQuery.in('school_year', syVariants);
          bracketsQuery = bracketsQuery.in('school_year', syVariants);
          inKindQuery = inKindQuery.in('school_year', syVariants);
        }

        if (effectiveSem) {
          settingsQuery = settingsQuery.eq('semester', effectiveSem);
          bracketsQuery = bracketsQuery.eq('semester', effectiveSem);
          inKindQuery = inKindQuery.eq('semester', effectiveSem);
        }

        const [
          { data: fbSettings },
          { data: fbBrackets },
          { data: fbInKind },
        ] = await Promise.all([settingsQuery, bracketsQuery, inKindQuery]);

        if (!resolvedSettings && Array.isArray(fbSettings) && fbSettings[0]) {
          resolvedSettings = fbSettings[0];
        }
        if (resolvedBrackets.length === 0 && Array.isArray(fbBrackets)) {
          resolvedBrackets = fbBrackets;
        }
        if (resolvedInKind.length === 0 && Array.isArray(fbInKind)) {
          resolvedInKind = fbInKind;
        }
      }

      if (
        effectiveSem === '2nd Semester' &&
        (asArray(data.events).length > 0 || resolvedBrackets.length > 0)
      ) {
        setHasSecondSemesterData(true);
      }

      setSemesterPoints({
        Departmental: Number(
          resolvedSettings?.departmental_event_points ?? 0
        ),
        Institutional: Number(
          resolvedSettings?.institutional_event_points ?? 0
        ),
      });
      setStudentVisibility(Boolean(resolvedSettings?.is_visible_to_students));

      setBrackets(
        resolvedBrackets.map((b, idx) => {
          const rawSanction =
            b.sanction_type || b.sanctionType || SANCTION_TYPES.MONETARY;
          const normalizedSanction = formatSanctionCombination(rawSanction);
          const minPctVal = Number(b.min_percentage ?? b.minPct ?? 0);
          const maxPctVal = Number(b.max_percentage ?? b.maxPct ?? 0);
          const ratePerPoint = Number(
            b.rate_per_point ?? b.ratePerPoint ?? 0
          );
          const { minAmt, maxAmt } = resolveBracketPesoBounds({
            minPct: minPctVal,
            maxPct: maxPctVal,
            ratePerPoint,
            minAmount: b.min_amount ?? b.minAmount ?? 0,
            maxAmount: b.max_amount ?? b.maxAmount ?? 0,
          });
          const rawWrittenPages = Number(b.written_pages ?? b.writtenPages ?? 0);
          const writtenPages =
            rawWrittenPages > 0
              ? rawWrittenPages
              : getDefaultWrittenPagesForBracket(minPctVal, maxPctVal);
          const requiresPledge = Boolean(
            b.requires_pledge ??
              b.requiresPledge ??
              hasSanctionPart(normalizedSanction, 'Pledge')
          );

          return {
            id: String(b.bracket_id ?? b.id ?? `br-${idx}`),
            minPct: minPctVal,
            maxPct: maxPctVal,
            sanctionType: normalizedSanction,
            ratePerPoint,
            minAmount: minAmt,
            maxAmount: maxAmt,
            serviceHours: Number(b.service_hours ?? b.serviceHours ?? 0),
            writtenPages,
            requiresPledge,
            description: b.description || '',
          };
        })
      );

      const labels = safeFilter(
        resolvedInKind.map((o) =>
          typeof o === 'string' ? o : o?.item_label
        ),
        Boolean
      );
      setInKindOptions(labels);

      // Filter events to completed events matching selected term
      const filteredEvents = safeFilter(data.events, (ev) => {
        if (!isCompletedEvent(ev)) return false;
        const evSY = normalizeSchoolYear(ev?.school_year ?? ev?.schoolYear);
        const evSem = normalizeSemesterLabel(ev?.semester);
        if (targetSY && evSY && evSY !== targetSY) return false;
        if (effectiveSem && evSem && evSem !== effectiveSem) return false;
        return true;
      });
      setRawEvents(filteredEvents);

      const rawRoster = asArray(
        data.students ?? data.entries ?? data.masterlistEntries
      );
      setStudents(
        rawRoster.map((st, idx) => {
          const idNumber = String(
            st?.dwcc_id_number ?? st?.idNumber ?? st?.student_number ?? ''
          ).trim();
          const fullName = String(
            st?.full_name ?? st?.fullname ?? st?.name ?? 'Unnamed Student'
          ).trim();
          const courseAndYear = String(
            st?.course_and_year ?? st?.courseAndYear ?? ''
          ).trim();
          const yearNum = resolveStudentYearNum({
            ...st,
            course_and_year: courseAndYear,
          });
          const yearLabel =
            YEAR_LEVEL_TABS.find((t) => t.yearNum === yearNum)?.label ||
            st?.yearLevel ||
            'First Year';
          const numericUserId =
            Number.isInteger(Number(st?.student_id)) && Number(st.student_id) > 0
              ? Number(st.student_id)
              : Number.isInteger(Number(st?.user_id)) && Number(st.user_id) > 0
                ? Number(st.user_id)
                : null;

          return {
            ...st,
            student_id:
              numericUserId ?? st?.student_id ?? `ml-${st?.entry_id ?? idx + 1}`,
            numericStudentId: numericUserId,
            hasAccount: Boolean(numericUserId),
            idNumber,
            dwcc_id_number: idNumber,
            name: fullName,
            full_name: fullName,
            courseAndYear,
            course_and_year: courseAndYear,
            yearNum,
            yearLevel: yearLabel,
          };
        })
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to load fines ledger.'
      );
      setRawEvents([]);
      setStudents([]);
      setBrackets([]);
      setInKindOptions([]);
    } finally {
      setLoading(false);
    }
  }, [
    departmentId,
    displayedSY,
    semester,
    hasActiveAcademicYear,
    availableViewSemesters,
    isSecondSemesterPresent,
  ]);

  useEffect(() => {
    if (!termsLoaded) return;
    loadFinesLedgerData();
  }, [termsLoaded, loadFinesLedgerData]);

  const completedEvents = useMemo(
    () => safeFilter(rawEvents, isCompletedEvent),
    [rawEvents]
  );

  const computedEvents = useMemo(() => {
    return completedEvents.map((ev) => {
      const reqType = ev?.requirement_type || 'Optional';
      const category = getCategoryFromScope(ev);
      const effectivePoints =
        reqType === 'Optional'
          ? 0
          : ev?.fine_points !== null &&
              ev?.fine_points !== undefined &&
              ev?.fine_points !== ''
            ? Number(ev.fine_points)
            : Number(semesterPoints?.[category] ?? 0);

      return {
        ...ev,
        category,
        requirement_type: reqType,
        effectivePoints: Number.isFinite(effectivePoints) ? effectivePoints : 0,
      };
    });
  }, [completedEvents, semesterPoints]);

  const isAllYearsSelected = yearFilter === 'All Years';

  const activeYearNum = useMemo(() => {
    if (isAllYearsSelected) return null;
    const tab = YEAR_LEVEL_TABS.find((t) => t.label === yearFilter);
    return tab ? tab.yearNum : 1;
  }, [yearFilter, isAllYearsSelected]);

  const activeYearRequiredPoints = useMemo(() => {
    if (isAllYearsSelected) return null;
    return safeFilter(computedEvents, (ev) => {
      if (ev.requirement_type === 'Optional') return false;
      if (ev.requirement_type === 'Year Level Required') {
        return Number(ev.required_year_level) === activeYearNum;
      }
      return true;
    }).reduce((sum, ev) => sum + Number(ev.effectivePoints || 0), 0);
  }, [computedEvents, activeYearNum, isAllYearsSelected]);

  const evaluateStudent = useCallback(
    (st = {}) => {
      let studentTotalRequiredPoints = 0;
      let missedPoints = 0;
      const completedEventIds = new Set(
        completedEvents.map((ev) => ev.event_id).filter(Boolean)
      );
      const missedSet = new Set(
        safeFilter(st?.missedEventIds, (id) => completedEventIds.has(id))
      );
      const stYearNum = resolveStudentYearNum(st);

      const cells = asArray(computedEvents).map((ev) => {
        if (ev.requirement_type === 'Optional') {
          return {
            eventId: ev.event_id,
            title: ev.title,
            text: 'Optional',
            isMissed: false,
          };
        }

        const appliesToStudent =
          ev.requirement_type === 'Department Required' ||
          (ev.requirement_type === 'Year Level Required' &&
            Number(ev.required_year_level) === stYearNum);

        if (!appliesToStudent) {
          return {
            eventId: ev.event_id,
            title: ev.title,
            text: '—',
            isMissed: false,
          };
        }

        const pts = Number(ev.effectivePoints || 0);
        studentTotalRequiredPoints += pts;

        if (missedSet.has(ev.event_id)) {
          missedPoints += pts;
          return {
            eventId: ev.event_id,
            title: ev.title,
            text: `+${pts} pts`,
            isMissed: true,
          };
        }

        return {
          eventId: ev.event_id,
          title: ev.title,
          text: 'Present',
          isMissed: false,
        };
      });

      const backendMissed = Number(st?.missedPoints ?? st?.missed_points ?? 0);
      const backendTotal = Number(
        st?.totalRequiredPoints ?? st?.total_required_points ?? 0
      );

      const finalMissedPoints =
        missedPoints > 0 ? missedPoints : backendMissed;
      const finalTotalPoints =
        studentTotalRequiredPoints > 0
          ? studentTotalRequiredPoints
          : backendTotal;

      const computed = computeStudentFine({
        missedPoints: finalMissedPoints,
        totalRequiredPoints: finalTotalPoints,
        brackets: safeBrackets,
      });

      const effectiveStatus = normalizeSettlementStatus(
        st?.settlement_status ?? st?.status,
        computed.missedPoints <= 0
      );

      return {
        ...computed,
        effectiveStatus,
        cells,
      };
    },
    [completedEvents, computedEvents, safeBrackets]
  );

  // Shared non-year filter matcher
  const matchesNonYearFilters = useCallback(
    (st, summary) => {
      const q = String(searchQuery || '')
        .trim()
        .toLowerCase();

      const matchesStatus =
        !statusFilter ||
        statusFilter === 'ALL' ||
        summary.effectiveStatus.toLowerCase() ===
          String(statusFilter).trim().toLowerCase();

      const matchesSanction =
        !sanctionFilter ||
        sanctionFilter === 'ALL' ||
        (sanctionFilter === 'NONE'
          ? summary.missedPoints <= 0 ||
            String(summary.sanctionType || '').toLowerCase() === 'none'
          : hasSanctionPart(summary.sanctionType, sanctionFilter));

      const matchesPledge =
        !pledgeFilter ||
        pledgeFilter === 'ALL' ||
        (pledgeFilter === 'REQUIRED_PENDING' &&
          summary.requiresPledge &&
          !st?.pledgeSubmitted) ||
        (pledgeFilter === 'SUBMITTED' && Boolean(st?.pledgeSubmitted)) ||
        (pledgeFilter === 'NOT_REQUIRED' && !summary.requiresPledge);

      const minPct =
        minPctFilter !== '' && Number.isFinite(Number(minPctFilter))
          ? Number(minPctFilter)
          : null;
      const maxPct =
        maxPctFilter !== '' && Number.isFinite(Number(maxPctFilter))
          ? Number(maxPctFilter)
          : null;

      const matchesMinPct = minPct === null || summary.pct >= minPct;
      const matchesMaxPct = maxPct === null || summary.pct <= maxPct;

      const matchesQuery =
        !q ||
        String(st?.full_name || st?.name || st?.fullname || '')
          .toLowerCase()
          .includes(q) ||
        String(st?.dwcc_id_number || st?.idNumber || '')
          .toLowerCase()
          .includes(q) ||
        String(st?.course_and_year || st?.courseAndYear || '')
          .toLowerCase()
          .includes(q) ||
        String(summary.sanctionType || '')
          .toLowerCase()
          .includes(q) ||
        summary.effectiveStatus.toLowerCase().includes(q);

      return (
        matchesStatus &&
        matchesSanction &&
        matchesPledge &&
        matchesMinPct &&
        matchesMaxPct &&
        matchesQuery
      );
    },
    [
      searchQuery,
      statusFilter,
      sanctionFilter,
      pledgeFilter,
      minPctFilter,
      maxPctFilter,
    ]
  );

  // Filter or search students for the active Year Level tab (supports 'All Years')
  const visibleStudents = useMemo(() => {
    return safeFilter(students, (st) => {
      if (yearFilter && yearFilter !== 'All Years') {
        const normalizedYear = normalizeYearLevelLabel(st);
        if (normalizedYear !== yearFilter) return false;
      }
      const summary = evaluateStudent(st);
      return matchesNonYearFilters(st, summary);
    });
  }, [students, yearFilter, evaluateStudent, matchesNonYearFilters]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (yearFilter !== 'All Years') count += 1;
    if (statusFilter !== 'ALL') count += 1;
    if (sanctionFilter !== 'ALL') count += 1;
    if (pledgeFilter !== 'ALL') count += 1;
    if (minPctFilter !== '' || maxPctFilter !== '') count += 1;
    if (searchQuery.trim()) count += 1;
    return count;
  }, [
    yearFilter,
    statusFilter,
    sanctionFilter,
    pledgeFilter,
    minPctFilter,
    maxPctFilter,
    searchQuery,
  ]);

  const handleResetFilters = () => {
    setYearFilter('All Years');
    setStatusFilter('ALL');
    setSanctionFilter('ALL');
    setPledgeFilter('ALL');
    setMinPctFilter('');
    setMaxPctFilter('');
    setSearchQuery('');
  };

  // Preview count & totals for the selected export report scope
  const exportPreviewStats = useMemo(() => {
    const allList = asArray(students);
    let targetList = [];

    if (exportScope === 'CURRENT_VIEW') {
      targetList = visibleStudents;
    } else if (exportScope === 'ALL_YEAR_LEVELS') {
      targetList = allList.filter((st) =>
        matchesNonYearFilters(st, evaluateStudent(st))
      );
    } else if (exportScope === 'DELINQUENT_ONLY') {
      targetList = allList.filter((st) => evaluateStudent(st).missedPoints > 0);
    } else if (exportScope === 'PENDING_ONLY') {
      targetList = allList.filter((st) => {
        const s = evaluateStudent(st);
        return (
          s.missedPoints > 0 && s.effectiveStatus === SETTLEMENT_STATUSES.PENDING
        );
      });
    } else if (exportScope === 'YEAR_SUMMARY') {
      return {
        rowCount: YEAR_LEVEL_TABS.length,
        totalMonetary: allList.reduce(
          (sum, st) => sum + evaluateStudent(st).fineAmount,
          0
        ),
        pendingCount: allList.filter(
          (st) =>
            evaluateStudent(st).effectiveStatus === SETTLEMENT_STATUSES.PENDING
        ).length,
        settledCount: allList.filter(
          (st) =>
            evaluateStudent(st).effectiveStatus === SETTLEMENT_STATUSES.SETTLED
        ).length,
      };
    }

    let totalMonetary = 0;
    let pendingCount = 0;
    let settledCount = 0;

    targetList.forEach((st) => {
      const s = evaluateStudent(st);
      totalMonetary += Number(s.fineAmount || 0);
      if (s.effectiveStatus === SETTLEMENT_STATUSES.PENDING) pendingCount += 1;
      if (s.effectiveStatus === SETTLEMENT_STATUSES.SETTLED) settledCount += 1;
    });

    return {
      rowCount: targetList.length,
      totalMonetary,
      pendingCount,
      settledCount,
    };
  }, [
    students,
    visibleStudents,
    exportScope,
    evaluateStudent,
    matchesNonYearFilters,
  ]);

  const openEditStudentStatus = (st, idx = 0) => {
    if (!hasActiveAcademicYear) return;
    const summary = st?._summary || evaluateStudent(st);
    if (summary.effectiveStatus === SETTLEMENT_STATUSES.NO_FINES) return;

    setSelectedRowDetail(null);
    setEditingStudent({
      ...st,
      _rowKey: st?._rowKey || getStudentIdentityKey(st, idx),
      _summary: summary,
    });
    setEditingStatus(summary.effectiveStatus);
    setEditingInKind(
      typeof st?.inKindSubmitted === 'string'
        ? st.inKindSubmitted
        : st?.in_kind_submitted || ''
    );
    setEditingServiceHours(Number(st?.serviceHoursCompleted ?? 0));
    setEditingPledgeSubmitted(Boolean(st?.pledgeSubmitted));
  };

  const closeEditStudentStatus = () => {
    if (savingRowStatus) return;
    setEditingStudent(null);
  };

  const handleSaveStudentStatusModal = async (e) => {
    e.preventDefault();
    if (!editingStudent || !hasActiveAcademicYear) return;

    const summary = editingStudent._summary || evaluateStudent(editingStudent);
    const nextStatus = normalizeSettlementStatus(
      editingStatus,
      summary.missedPoints <= 0
    );

    const numericId =
      Number.isInteger(Number(editingStudent?.numericStudentId)) &&
      Number(editingStudent.numericStudentId) > 0
        ? Number(editingStudent.numericStudentId)
        : Number.isInteger(Number(editingStudent?.student_id)) &&
            Number(editingStudent.student_id) > 0
          ? Number(editingStudent.student_id)
          : null;

    const dwccId = String(
      editingStudent?.dwcc_id_number || editingStudent?.idNumber || ''
    ).trim();

    if (!numericId && !dwccId) {
      setErrorMsg(
        'Cannot update settlement status: student has no Student ID or DWCC ID Number.'
      );
      return;
    }

    setSavingRowStatus(true);
    setErrorMsg('');
    setNotice('');

    const previousStudents = asArray(students);
    const targetKey = editingStudent._rowKey;
    const cleanHours = Math.max(0, Number(editingServiceHours) || 0);
    const cleanInKind = String(editingInKind || '').trim() || null;

    setStudents(
      previousStudents.map((s, sIdx) =>
        getStudentIdentityKey(s, sIdx) === targetKey
          ? {
              ...s,
              status: nextStatus,
              settlement_status: nextStatus,
              inKindSubmitted: Boolean(cleanInKind),
              in_kind_submitted: cleanInKind,
              serviceHoursCompleted: cleanHours,
              pledgeSubmitted: Boolean(editingPledgeSubmitted),
            }
          : s
      )
    );

    try {
      const targetSY = normalizeSchoolYear(displayedSY);
      await callProxy('updateStudentFineSettlement', {
        departmentId,
        studentId: numericId ?? undefined,
        dwccIdNumber: dwccId || undefined,
        schoolYear: targetSY,
        semester: normalizeSemesterLabel(semester),
        settlementStatus: nextStatus,
        inKindSubmitted: cleanInKind,
        serviceHoursCompleted: cleanHours,
        pledgeSubmitted: Boolean(editingPledgeSubmitted),
        missedPoints: summary.missedPoints,
        totalRequiredPoints: summary.totalRequiredPoints,
      });
      setNotice(
        `Updated ${
          editingStudent?.name || editingStudent?.full_name || dwccId
        } status to "${nextStatus}".`
      );
      setEditingStudent(null);
    } catch (err) {
      setStudents(previousStudents);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to update student fine settlement status.'
      );
    } finally {
      setSavingRowStatus(false);
    }
  };

  const handleToggleVisibility = async () => {
    if (!hasActiveAcademicYear) return;
    const nextVal = !studentVisibility;
    setStudentVisibility(nextVal);
    try {
      const targetSY = normalizeSchoolYear(displayedSY);
      await callProxy('updateStudentFinesVisibility', {
        departmentId,
        schoolYear: targetSY,
        semester: normalizeSemesterLabel(semester),
        isVisibleToStudents: nextVal,
      });
    } catch {
      // Optimistic state retained
    }
  };

  const handleAddInKindOption = (e) => {
    e.preventDefault();
    if (!hasActiveAcademicYear) return;
    const trimmed = String(newInKindItem || '').trim();
    if (!trimmed) return;
    setInKindOptions((prev) =>
      Array.from(new Set([...asArray(prev), trimmed]))
    );
    setNewInKindItem('');
  };

  const handleRemoveInKindOption = (indexToRemove) => {
    if (!hasActiveAcademicYear) return;
    setInKindOptions((prev) =>
      asArray(prev).filter((_, idx) => idx !== indexToRemove)
    );
  };

  const handleToggleBracketChoice = (bracketId, choice) => {
    if (!hasActiveAcademicYear) return;
    setBrackets((prev) =>
      asArray(prev).map((x) => {
        if (x.id !== bracketId) return x;
        const currentParts = parseSanctionParts(x.sanctionType);
        const exists = currentParts.some(
          (p) => p.toLowerCase() === choice.toLowerCase()
        );
        const nextParts = exists
          ? currentParts.filter(
              (p) => p.toLowerCase() !== choice.toLowerCase()
            )
          : [...currentParts, choice];
        const nextCombination = formatSanctionCombination(nextParts);
        return {
          ...x,
          sanctionType: nextCombination,
          requiresPledge: hasSanctionPart(nextCombination, 'Pledge'),
        };
      })
    );
  };

  const handleSaveEquivalentConfig = async () => {
    if (!hasActiveAcademicYear) return;
    setSavingConfig(true);
    setNotice('');
    setErrorMsg('');
    try {
      const targetSY = normalizeSchoolYear(displayedSY);
      const normalizedBracketsPayload = safeBrackets.map((br, idx) => {
        const cleanSanction = formatSanctionCombination(br.sanctionType);
        const computedRate =
          Number(br.ratePerPoint ?? 0) > 0
            ? Number(br.ratePerPoint)
            : Number(br.maxAmount ?? 0) > 0
              ? Number((Number(br.maxAmount) / 100).toFixed(2))
              : Number(br.minAmount ?? 0) > 0
                ? Number((Number(br.minAmount) / 100).toFixed(2))
                : 0;

        return {
          ...br,
          min_percentage: Number(br.minPct ?? 0),
          max_percentage: Number(br.maxPct ?? 0),
          sanction_type: cleanSanction,
          rate_per_point: computedRate,
          min_amount: Number(br.minAmount ?? 0),
          max_amount: Number(br.maxAmount ?? 0),
          service_hours: Number(br.serviceHours ?? 0),
          written_pages: Number(br.writtenPages ?? 0),
          requires_pledge: Boolean(
            br.requiresPledge || hasSanctionPart(cleanSanction, 'Pledge')
          ),
          sort_order: idx + 1,
        };
      });

      await callProxy('saveSemesterFineConfig', {
        departmentId,
        schoolYear: targetSY,
        semester: normalizeSemesterLabel(semester),
        departmentalEventPoints: Number(semesterPoints.Departmental || 0),
        institutionalEventPoints: Number(semesterPoints.Institutional || 0),
        isVisibleToStudents: studentVisibility,
        brackets: normalizedBracketsPayload,
        inKindOptions: safeInKindOptions,
      });
      setNotice('Fines settings, point weights, and sanction brackets saved.');
      setViewMode('ledger');
      await loadFinesLedgerData();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to save fines configuration.'
      );
    } finally {
      setSavingConfig(false);
    }
  };

  // Build shared tabular report dataset for both CSV and PDF exports
  const buildReportDataset = useCallback(() => {
    const syLabel = displayedSY
      ? formatDisplaySY(displayedSY)
      : 'No Academic Year';
    const semLabel = semester || '1st Semester';
    const generatedAt = new Date().toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });

    const scopeMeta =
      EXPORT_SCOPE_OPTIONS.find((o) => o.value === exportScope) ||
      EXPORT_SCOPE_OPTIONS[0];

    const activeFilterSummary = [
      `Year Level: ${
        exportScope === 'CURRENT_VIEW' ? yearFilter : 'All Year Levels'
      }`,
      `Status: ${statusFilter === 'ALL' ? 'All' : statusFilter}`,
      `Sanction: ${sanctionFilter === 'ALL' ? 'All' : sanctionFilter}`,
      `Pledge: ${pledgeFilter === 'ALL' ? 'All' : pledgeFilter}`,
      minPctFilter !== '' || maxPctFilter !== ''
        ? `Absence %: ${minPctFilter || '0'}% – ${maxPctFilter || '100'}%`
        : null,
      searchQuery.trim() ? `Search: "${searchQuery.trim()}"` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    let tableHeaders = [];
    let tableRows = [];
    let totalRow = null;

    if (exportScope === 'YEAR_SUMMARY') {
      tableHeaders = [
        'Year Level',
        'Total Students',
        'No Fines',
        'With Fines',
        'Pending',
        'Settled',
        'Missed Pts',
        'Total Fines (PHP)',
        'Pending Balance (PHP)',
        'Settled Collected (PHP)',
        'Pledges (Sub/Req)',
        'Service Hrs',
      ];

      let grandStudents = 0;
      let grandNoFines = 0;
      let grandWithFines = 0;
      let grandPending = 0;
      let grandSettled = 0;
      let grandMissedPts = 0;
      let grandTotalPhp = 0;
      let grandPendingPhp = 0;
      let grandSettledPhp = 0;
      let grandPledgeSub = 0;
      let grandPledgeReq = 0;
      let grandHours = 0;

      tableRows = YEAR_LEVEL_TABS.map((tab) => {
        const cohort = asArray(students).filter(
          (st) => normalizeYearLevelLabel(st) === tab.label
        );
        let noFines = 0;
        let withFines = 0;
        let pending = 0;
        let settled = 0;
        let missedPts = 0;
        let totalPhp = 0;
        let pendingPhp = 0;
        let settledPhp = 0;
        let pledgeSub = 0;
        let pledgeReq = 0;
        let hours = 0;

        cohort.forEach((st) => {
          const s = evaluateStudent(st);
          missedPts += s.missedPoints;
          totalPhp += s.fineAmount;
          hours += Number(st?.serviceHoursCompleted ?? 0);
          if (s.requiresPledge) {
            pledgeReq += 1;
            if (st?.pledgeSubmitted) pledgeSub += 1;
          }
          if (s.missedPoints <= 0) {
            noFines += 1;
          } else {
            withFines += 1;
            if (s.effectiveStatus === SETTLEMENT_STATUSES.SETTLED) {
              settled += 1;
              settledPhp += s.fineAmount;
            } else {
              pending += 1;
              pendingPhp += s.fineAmount;
            }
          }
        });

        grandStudents += cohort.length;
        grandNoFines += noFines;
        grandWithFines += withFines;
        grandPending += pending;
        grandSettled += settled;
        grandMissedPts += missedPts;
        grandTotalPhp += totalPhp;
        grandPendingPhp += pendingPhp;
        grandSettledPhp += settledPhp;
        grandPledgeSub += pledgeSub;
        grandPledgeReq += pledgeReq;
        grandHours += hours;

        return [
          tab.label,
          cohort.length,
          noFines,
          withFines,
          pending,
          settled,
          missedPts,
          totalPhp,
          pendingPhp,
          settledPhp,
          `${pledgeSub} / ${pledgeReq}`,
          hours,
        ];
      });

      totalRow = [
        'TOTAL (ALL YEAR LEVELS)',
        grandStudents,
        grandNoFines,
        grandWithFines,
        grandPending,
        grandSettled,
        grandMissedPts,
        grandTotalPhp,
        grandPendingPhp,
        grandSettledPhp,
        `${grandPledgeSub} / ${grandPledgeReq}`,
        grandHours,
      ];
    } else {
      const allList = asArray(students);
      let targetStudents = [];

      if (exportScope === 'CURRENT_VIEW') {
        targetStudents = visibleStudents;
      } else if (exportScope === 'ALL_YEAR_LEVELS') {
        targetStudents = allList.filter((st) =>
          matchesNonYearFilters(st, evaluateStudent(st))
        );
      } else if (exportScope === 'DELINQUENT_ONLY') {
        targetStudents = allList.filter(
          (st) => evaluateStudent(st).missedPoints > 0
        );
      } else if (exportScope === 'PENDING_ONLY') {
        targetStudents = allList.filter((st) => {
          const s = evaluateStudent(st);
          return (
            s.missedPoints > 0 &&
            s.effectiveStatus === SETTLEMENT_STATUSES.PENDING
          );
        });
      }

      const eventHeaders = exportIncludeEventBreakdown
        ? computedEvents.map(
            (ev) =>
              `${ev.title} (${
                ev.requirement_type === 'Optional'
                  ? 'Optional'
                  : `${ev.effectivePoints} pts`
              })`
          )
        : [];

      const settlementHeaders = exportIncludeSettlementNotes
        ? ['Service Hrs', 'In-Kind Submitted', 'Pledge Status']
        : [];

      tableHeaders = [
        'DWCC ID',
        'Student Name',
        'Course & Year',
        'Year Level',
        ...eventHeaders,
        'Missed Pts',
        'Max Pts',
        'Absence %',
        'Sanction Type',
        'Sanction Requirements',
        'Fines (PHP)',
        'Status',
        ...settlementHeaders,
      ];

      let totalMonetaryPhp = 0;
      let totalMissedPts = 0;

      tableRows = targetStudents.map((st) => {
        const evSummary = evaluateStudent(st);
        totalMonetaryPhp += Number(evSummary.fineAmount || 0);
        totalMissedPts += Number(evSummary.missedPoints || 0);

        const idNum = st?.dwcc_id_number || st?.idNumber || '';
        const studentName = st?.full_name || st?.name || st?.fullname || '';
        const courseYr = st?.course_and_year || st?.courseAndYear || '';
        const yrLabel = normalizeYearLevelLabel(st);

        const eventCols = exportIncludeEventBreakdown
          ? asArray(evSummary.cells).map((c) => c.text)
          : [];

        const inKindLabel =
          typeof st?.in_kind_submitted === 'string' && st.in_kind_submitted
            ? st.in_kind_submitted
            : st?.inKindSubmitted
              ? 'Submitted'
              : '—';

        const pledgeLabel = !evSummary.requiresPledge
          ? 'Not Required'
          : st?.pledgeSubmitted
            ? 'Submitted'
            : 'Pending';

        const settlementCols = exportIncludeSettlementNotes
          ? [
              Number(st?.serviceHoursCompleted ?? 0),
              inKindLabel,
              pledgeLabel,
            ]
          : [];

        return [
          idNum,
          studentName,
          courseYr,
          yrLabel,
          ...eventCols,
          evSummary.missedPoints,
          evSummary.totalRequiredPoints,
          `${evSummary.pct}%`,
          evSummary.sanctionType || 'None',
          evSummary.sanctionDetails || 'No Fine',
          evSummary.fineAmount,
          evSummary.effectiveStatus,
          ...settlementCols,
        ];
      });

      if (tableRows.length > 0) {
        const emptyEventPad = exportIncludeEventBreakdown
          ? computedEvents.map(() => '')
          : [];
        const emptySettlementPad = exportIncludeSettlementNotes
          ? ['', '', '']
          : [];

        totalRow = [
          'TOTAL',
          `${tableRows.length} Student(s)`,
          '',
          '',
          ...emptyEventPad,
          totalMissedPts,
          '',
          '',
          '',
          '',
          totalMonetaryPhp,
          '',
          ...emptySettlementPad,
        ];
      }
    }

    return {
      syLabel,
      semLabel,
      generatedAt,
      scopeMeta,
      activeFilterSummary,
      tableHeaders,
      tableRows,
      totalRow,
    };
  }, [
    displayedSY,
    semester,
    exportScope,
    yearFilter,
    statusFilter,
    sanctionFilter,
    pledgeFilter,
    minPctFilter,
    maxPctFilter,
    searchQuery,
    students,
    visibleStudents,
    computedEvents,
    exportIncludeEventBreakdown,
    exportIncludeSettlementNotes,
    evaluateStudent,
    matchesNonYearFilters,
  ]);

  const handleExportCsv = () => {
    const {
      syLabel,
      semLabel,
      generatedAt,
      scopeMeta,
      activeFilterSummary,
      tableHeaders,
      tableRows,
      totalRow,
    } = buildReportDataset();

    const metadataBlock = [
      ['DIVINE WORD COLLEGE OF CALAPAN (DWCC) — STUDENT FINES REPORT'],
      ['Department', departmentName],
      ['Academic Term', `${syLabel} · ${semLabel}`],
      ['Report Scope', scopeMeta.label],
      ['Applied Filters', activeFilterSummary],
      ['Generated At', generatedAt],
      [],
    ];

    const allRows = totalRow ? [...tableRows, totalRow] : tableRows;
    const csvLines = [
      ...metadataBlock.map((row) => row.map(escapeCsvCell).join(',')),
      tableHeaders.map(escapeCsvCell).join(','),
      ...allRows.map((row) => row.map(escapeCsvCell).join(',')),
    ];

    const csvContent = '\uFEFF' + csvLines.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const scopeSlug = exportScope.toLowerCase().replace(/_/g, '-');
    const termSlug = normalizeSchoolYear(displayedSY) || 'all-terms';
    link.href = url;
    link.download = `fines-report-${scopeSlug}-${termSlug}.csv`;
    link.click();
    URL.revokeObjectURL(url);

    setExportModalOpen(false);
    setNotice(
      `Exported "${scopeMeta.label}" (${exportPreviewStats.rowCount} row(s)) as CSV.`
    );
  };

  const handleExportPdf = () => {
    const {
      syLabel,
      semLabel,
      generatedAt,
      scopeMeta,
      activeFilterSummary,
      tableHeaders,
      tableRows,
      totalRow,
    } = buildReportDataset();

    const printWindow = window.open('', '_blank', 'width=1150,height=800');
    if (!printWindow) {
      setErrorMsg(
        'Pop-up blocked by browser. Please allow pop-ups for this site to export as PDF.'
      );
      return;
    }

    const officerName =
      profile?.full_name || profile?.name || 'Department Officer';

    const theadHtml = `<tr>${tableHeaders
      .map((h) => `<th>${escapeHtml(h)}</th>`)
      .join('')}</tr>`;

    const tbodyHtml = tableRows
      .map(
        (row) =>
          `<tr>${row
            .map((cell) => `<td>${escapeHtml(cell)}</td>`)
            .join('')}</tr>`
      )
      .join('');

    const tfootHtml = totalRow
      ? `<tfoot><tr>${totalRow
          .map((cell) => `<td>${escapeHtml(cell)}</td>`)
          .join('')}</tr></tfoot>`
      : '';

    const htmlDoc = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>DWCC Student Fines Report — ${escapeHtml(departmentName)}</title>
  <style>
    @page { size: landscape; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #111827;
      margin: 0;
      padding: 0;
      font-size: 11px;
      line-height: 1.4;
    }
    .header {
      border-bottom: 2px solid #1D4B2C;
      padding-bottom: 10px;
      margin-bottom: 14px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
    }
    .org-tag {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #1D4B2C;
      margin: 0 0 3px 0;
    }
    h1 {
      font-size: 18px;
      margin: 0;
      color: #111827;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px 20px;
      background: #F7FAF8;
      border: 1px solid #DCE8E0;
      border-radius: 6px;
      padding: 8px 12px;
      margin-bottom: 12px;
      font-size: 10.5px;
    }
    .meta-grid strong { color: #1D4B2C; }
    .summary-strip {
      display: flex;
      gap: 16px;
      margin-bottom: 12px;
      font-size: 10.5px;
    }
    .summary-pill {
      border: 1px solid #DCE8E0;
      border-radius: 6px;
      padding: 5px 10px;
      background: #FFFFFF;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 9.5px;
    }
    th {
      background-color: #1D4B2C;
      color: #FFFFFF;
      font-weight: 700;
      text-align: left;
      padding: 6px 7px;
      border: 1px solid #1D4B2C;
      white-space: nowrap;
    }
    td {
      padding: 5px 7px;
      border: 1px solid #E5E7EB;
      vertical-align: top;
    }
    tbody tr:nth-child(even) { background-color: #FAFDFB; }
    tfoot td {
      background-color: #EAF2EC;
      font-weight: 700;
      border-top: 2px solid #1D4B2C;
      color: #111827;
    }
    .signatures {
      margin-top: 28px;
      display: flex;
      justify-content: space-between;
      gap: 40px;
      page-break-inside: avoid;
    }
    .sig-box {
      width: 240px;
      border-top: 1px solid #374151;
      padding-top: 4px;
      font-size: 10px;
    }
    .sig-box .name { font-weight: 700; font-size: 11px; }
    .sig-box .role { color: #6B7280; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <p class="org-tag">DIVINE WORD COLLEGE OF CALAPAN · ${escapeHtml(departmentName)}</p>
      <h1>Student Attendance &amp; Fines Report</h1>
    </div>
    <div style="text-align:right;font-size:10px;color:#4B5563;">
      <div><strong>Generated:</strong> ${escapeHtml(generatedAt)}</div>
      <div><strong>Term:</strong> ${escapeHtml(syLabel)} · ${escapeHtml(semLabel)}</div>
    </div>
  </div>

  <div class="meta-grid">
    <div><strong>Report Scope:</strong> ${escapeHtml(scopeMeta.label)}</div>
    <div><strong>Total Records:</strong> ${exportPreviewStats.rowCount}</div>
    <div style="grid-column: span 2;"><strong>Applied Filters:</strong> ${escapeHtml(activeFilterSummary)}</div>
  </div>

  <div class="summary-strip">
    <div class="summary-pill"><strong>Pending Settlements:</strong> ${exportPreviewStats.pendingCount}</div>
    <div class="summary-pill"><strong>Settled Cases:</strong> ${exportPreviewStats.settledCount}</div>
    <div class="summary-pill"><strong>Total Monetary Equivalent:</strong> ₱${exportPreviewStats.totalMonetary.toLocaleString()}</div>
  </div>

  <table>
    <thead>${theadHtml}</thead>
    <tbody>${tbodyHtml}</tbody>
    ${tfootHtml}
  </table>

  <div class="signatures">
    <div class="sig-box">
      <div class="name">${escapeHtml(officerName)}</div>
      <div class="role">Prepared by · Department Officer</div>
    </div>
    <div class="sig-box">
      <div class="name">Department Adviser / Dean</div>
      <div class="role">Noted &amp; Verified by</div>
    </div>
  </div>

  <script>
    window.onload = function () {
      window.focus();
      window.print();
    };
  </script>
</body>
</html>`;

    printWindow.document.open();
    printWindow.document.write(htmlDoc);
    printWindow.document.close();

    setExportModalOpen(false);
    setNotice(
      `Opened print-ready PDF report for "${scopeMeta.label}" (${exportPreviewStats.rowCount} row(s)). Choose "Save as PDF" in the print dialog.`
    );
  };

  const handleConfirmExport = () => {
    if (exportFormat === 'PDF') {
      handleExportPdf();
    } else {
      handleExportCsv();
    }
  };

  const headerSelectors = (
    <div className="flex items-center gap-5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-3.5 py-1.5">
      <div>
        <span className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          ACADEMIC YEAR
        </span>
        <div
          id="fines-sy-display"
          className="text-xs font-bold text-gray-900 mt-1 pr-2 flex items-center gap-1.5"
        >
          <span>
            {displayedSY ? formatDisplaySY(displayedSY) : 'No Academic Year'}
          </span>
          {displayedSY &&
            (isDisplayedSYActive ? (
              <span className="text-[10px] font-semibold text-[#1D4B2C]">
                (Active)
              </span>
            ) : (
              <span className="text-[10px] font-semibold text-amber-700">
                (Inactive · View Only)
              </span>
            ))}
        </div>
      </div>

      <div className="h-6 w-px bg-[#C6DFCF]" />

      <div>
        <label
          htmlFor="fines-sem-select"
          className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none"
        >
          SEMESTER
        </label>
        <select
          id="fines-sem-select"
          value={semester}
          onChange={(e) => {
            userSelectedSemRef.current = true;
            setSemester(normalizeSemesterLabel(e.target.value));
          }}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
        >
          {hasActiveAcademicYear && <option value="">All Semesters</option>}
          {availableViewSemesters.map((sem) => (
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
      {viewMode === 'equivalent' ? (
        <div className="space-y-5">
          <button
            type="button"
            onClick={() => setViewMode('ledger')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4B2C] hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Student Attendance &amp; Fines Ledger</span>
          </button>

          {!hasActiveAcademicYear && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 font-medium flex items-center gap-2">
              <Lock className="w-4 h-4 shrink-0 text-amber-700" />
              <span>
                No active academic year found. Viewing fines for{' '}
                <strong>
                  {displayedSY
                    ? formatDisplaySY(displayedSY)
                    : 'this academic year'}
                </strong>{' '}
                (
                {isSecondSemesterPresent
                  ? '1st Semester & 2nd Semester'
                  : '1st Semester only'}
                ) in read-only mode.
              </span>
            </div>
          )}

          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-[#DCE8E0] bg-white p-5 sm:p-6 shadow-2xs">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                {departmentName} · FINES SETTINGS
              </p>
              <h1 className="text-2xl font-bold text-gray-900 mt-0.5">
                Fines Settings &amp; Sanction Brackets
              </h1>
              <p className="text-xs text-gray-500 mt-1">
                Configure event point weights, student portal visibility,
                percentage-to-peso ranges, mix-and-match sanctions (Monetary,
                In-kind, Community Service, Pledge), and approved in-kind items.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={!hasActiveAcademicYear}
                onClick={() => {
                  if (!hasActiveAcademicYear) return;
                  setBrackets([]);
                  setSemesterPoints({ Departmental: 0, Institutional: 0 });
                  setInKindOptions([]);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear All</span>
              </button>
              <button
                type="button"
                onClick={handleSaveEquivalentConfig}
                disabled={savingConfig || !hasActiveAcademicYear}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingConfig ? 'Saving...' : 'Save Settings'}</span>
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 font-medium">
              {errorMsg}
            </div>
          )}

          {/* Section 1: Semester Point Allocation & Student Portal Visibility */}
          <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-3">
              <div>
                <h2 className="text-sm font-bold text-gray-900">
                  1. Semester Point Allocation ({semester || '1st Semester'} ·{' '}
                  {displayedSY ? formatDisplaySY(displayedSY) : 'No Academic Year'})
                </h2>
                <p className="text-xs text-gray-500">
                  Department-Only maps to Departmental points; Campus-Wide maps
                  to Institutional points. Optional events never earn fines.
                </p>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <span className="text-xs font-semibold text-gray-600">
                  Student Portal Visibility:
                </span>
                <button
                  type="button"
                  disabled={!hasActiveAcademicYear}
                  onClick={() => {
                    if (!hasActiveAcademicYear) return;
                    setStudentVisibility((v) => !v);
                  }}
                  className={`w-10 h-5 rounded-full transition-colors p-0.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                    studentVisibility ? 'bg-[#1D4B2C]' : 'bg-gray-300'
                  }`}
                  aria-label="Toggle student fines visibility"
                >
                  <span
                    className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                      studentVisibility ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
                <span className="text-[11px] font-bold text-gray-700">
                  {studentVisibility ? 'Visible' : 'Hidden'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-xl border border-gray-200 bg-[#FAFDFB] p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-gray-900">
                    Departmental (Department-Only)
                  </p>
                  <p className="text-[11px] text-gray-500">
                    Points per missed required department-only event
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    disabled={!hasActiveAcademicYear}
                    value={semesterPoints.Departmental}
                    onChange={(e) =>
                      setSemesterPoints((p) => ({
                        ...p,
                        Departmental: Number(e.target.value),
                      }))
                    }
                    className="w-20 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-bold text-right disabled:opacity-60"
                  />
                  <span className="text-xs font-semibold text-gray-500">
                    pts
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-gray-200 bg-[#FAFDFB] p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-gray-900">
                    Institutional (Campus-Wide)
                  </p>
                  <p className="text-[11px] text-gray-500">
                    Points per missed required campus-wide event
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    disabled={!hasActiveAcademicYear}
                    value={semesterPoints.Institutional}
                    onChange={(e) =>
                      setSemesterPoints((p) => ({
                        ...p,
                        Institutional: Number(e.target.value),
                      }))
                    }
                    className="w-20 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-bold text-right disabled:opacity-60"
                  />
                  <span className="text-xs font-semibold text-gray-500">
                    pts
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* Section 2: Bracket Summary Cards */}
          {safeBrackets.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {safeBrackets.map((br) => (
                <div
                  key={br.id}
                  className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-gray-900">
                      {br.minPct}% – {br.maxPct}%
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-md text-[11px] font-semibold ${getSanctionBadgeClass(
                        br.sanctionType
                      )}`}
                    >
                      {formatSanctionCombination(br.sanctionType)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <label className="block text-[10px] font-semibold text-gray-500 mb-1">
                        Min Equivalent (₱)
                      </label>
                      <input
                        type="number"
                        min={0}
                        disabled={!hasActiveAcademicYear}
                        value={br.minAmount ?? 0}
                        onChange={(e) =>
                          setBrackets((prev) =>
                            asArray(prev).map((x) =>
                              x.id === br.id
                                ? { ...x, minAmount: Number(e.target.value) }
                                : x
                            )
                          )
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 bg-[#FAFDFB] font-bold text-right disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-gray-500 mb-1">
                        Max Equivalent (₱)
                      </label>
                      <input
                        type="number"
                        min={0}
                        disabled={!hasActiveAcademicYear}
                        value={br.maxAmount ?? 0}
                        onChange={(e) =>
                          setBrackets((prev) =>
                            asArray(prev).map((x) =>
                              x.id === br.id
                                ? { ...x, maxAmount: Number(e.target.value) }
                                : x
                            )
                          )
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 bg-[#FAFDFB] font-bold text-right disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    disabled={!hasActiveAcademicYear}
                    value={br.description || ''}
                    onChange={(e) =>
                      setBrackets((prev) =>
                        asArray(prev).map((x) =>
                          x.id === br.id
                            ? { ...x, description: e.target.value }
                            : x
                        )
                      )
                    }
                    placeholder="Sanction guidelines shown to officers and students..."
                    className="w-full rounded-xl border border-gray-200 bg-[#FAFDFB] p-2.5 text-xs text-gray-700 focus:outline-none focus:border-[#1D4B2C] disabled:opacity-60"
                  />
                </div>
              ))}
            </div>
          )}

          {/* Section 3: Detailed Bracket Rules & Approved In-Kind Items */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <section className="lg:col-span-2 rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-gray-900">
                    2. Percentage Brackets &amp; Mix-and-Match Sanctions
                  </h2>
                  <p className="text-xs text-gray-500">
                    Combine any mix of Monetary, In-kind, Community Service, and
                    Pledge per bracket.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!hasActiveAcademicYear}
                  onClick={() => {
                    if (!hasActiveAcademicYear) return;
                    setBrackets((prev) => [
                      ...asArray(prev),
                      {
                        id: `br-${Date.now()}`,
                        minPct: 0,
                        maxPct: 0,
                        sanctionType: SANCTION_TYPES.MONETARY,
                        ratePerPoint: 0,
                        minAmount: 0,
                        maxAmount: 0,
                        serviceHours: 0,
                        writtenPages: 0,
                        requiresPledge: false,
                        description: '',
                      },
                    ]);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Bracket</span>
                </button>
              </div>

              {safeBrackets.length === 0 ? (
                <div className="rounded-xl border border-dashed border-gray-200 bg-[#FAFDFB] p-6 text-center text-xs text-gray-500">
                  No sanction brackets configured for this term yet.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {safeBrackets.map((br) => {
                    const combinedLabel = formatSanctionCombination(
                      br.sanctionType
                    );
                    const includesService = hasSanctionPart(
                      combinedLabel,
                      'Community Service'
                    );
                    const includesPledge =
                      hasSanctionPart(combinedLabel, 'Pledge') ||
                      Boolean(br.requiresPledge);

                    return (
                      <div
                        key={br.id}
                        className="rounded-xl border border-gray-200/90 bg-[#FAFDFB] p-3.5 space-y-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              disabled={!hasActiveAcademicYear}
                              value={br.minPct ?? 0}
                              onChange={(e) =>
                                setBrackets((prev) =>
                                  asArray(prev).map((x) =>
                                    x.id === br.id
                                      ? { ...x, minPct: Number(e.target.value) }
                                      : x
                                  )
                                )
                              }
                              className="w-14 px-2 py-1 rounded-lg border border-gray-200 bg-white text-center font-bold disabled:opacity-60"
                            />
                            <span>% –</span>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              disabled={!hasActiveAcademicYear}
                              value={br.maxPct ?? 0}
                              onChange={(e) =>
                                setBrackets((prev) =>
                                  asArray(prev).map((x) =>
                                    x.id === br.id
                                      ? { ...x, maxPct: Number(e.target.value) }
                                      : x
                                  )
                                )
                              }
                              className="w-14 px-2 py-1 rounded-lg border border-gray-200 bg-white text-center font-bold disabled:opacity-60"
                            />
                            <span>%</span>
                          </div>

                          <input
                            type="text"
                            disabled={!hasActiveAcademicYear}
                            value={br.sanctionType ?? ''}
                            onChange={(e) => {
                              const nextText = e.target.value;
                              setBrackets((prev) =>
                                asArray(prev).map((x) =>
                                  x.id === br.id
                                    ? {
                                        ...x,
                                        sanctionType: nextText,
                                        requiresPledge: hasSanctionPart(
                                          nextText,
                                          'Pledge'
                                        ),
                                      }
                                    : x
                                )
                              );
                            }}
                            onBlur={(e) => {
                              const formatted = formatSanctionCombination(
                                e.target.value
                              );
                              setBrackets((prev) =>
                                asArray(prev).map((x) =>
                                  x.id === br.id
                                    ? {
                                        ...x,
                                        sanctionType: formatted,
                                        requiresPledge: hasSanctionPart(
                                          formatted,
                                          'Pledge'
                                        ),
                                      }
                                    : x
                                )
                              );
                            }}
                            placeholder="e.g. Monetary + Community Service + Pledge"
                            className="flex-1 min-w-[210px] px-3 py-1.5 rounded-xl border border-gray-200 bg-white font-semibold text-gray-800 focus:outline-none focus:border-[#1D4B2C] disabled:opacity-60"
                          />

                          <button
                            type="button"
                            disabled={!hasActiveAcademicYear}
                            onClick={() =>
                              setBrackets((prev) =>
                                safeFilter(prev, (x) => x.id !== br.id)
                              )
                            }
                            className="p-1.5 rounded-lg border border-gray-200 bg-white text-gray-500 hover:text-red-600 hover:bg-red-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                            aria-label="Remove bracket"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-gray-100">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {SANCTION_CHOICES.map((choice) => {
                              const active = hasSanctionPart(
                                combinedLabel,
                                choice
                              );
                              return (
                                <button
                                  key={choice}
                                  type="button"
                                  disabled={!hasActiveAcademicYear}
                                  onClick={() =>
                                    handleToggleBracketChoice(br.id, choice)
                                  }
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer ${
                                    active
                                      ? 'bg-[#1D4B2C] text-white border-[#1D4B2C]'
                                      : 'bg-white text-gray-700 border-gray-200 hover:bg-[#F2F7F4]'
                                  }`}
                                >
                                  {choice}
                                </button>
                              );
                            })}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {includesService && (
                              <div className="flex items-center gap-1">
                                <HeartHandshake className="w-3.5 h-3.5 text-purple-700" />
                                <input
                                  type="number"
                                  min={0}
                                  disabled={!hasActiveAcademicYear}
                                  value={br.serviceHours ?? 0}
                                  onChange={(e) =>
                                    setBrackets((prev) =>
                                      asArray(prev).map((x) =>
                                        x.id === br.id
                                          ? {
                                              ...x,
                                              serviceHours: Number(
                                                e.target.value
                                              ),
                                            }
                                          : x
                                      )
                                    )
                                  }
                                  className="w-14 px-2 py-1 rounded-lg border border-gray-200 bg-white text-center font-bold disabled:opacity-60"
                                />
                                <span className="text-[11px] text-gray-500">
                                  hrs
                                </span>
                              </div>
                            )}

                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                min={0}
                                disabled={!hasActiveAcademicYear}
                                value={br.writtenPages ?? 0}
                                onChange={(e) =>
                                  setBrackets((prev) =>
                                    asArray(prev).map((x) =>
                                      x.id === br.id
                                        ? {
                                            ...x,
                                            writtenPages: Number(e.target.value),
                                          }
                                        : x
                                    )
                                  )
                                }
                                className="w-14 px-2 py-1 rounded-lg border border-gray-200 bg-white text-center font-bold disabled:opacity-60"
                              />
                              <span className="text-[11px] text-gray-500">
                                pages
                              </span>
                            </div>

                            <label className="inline-flex items-center gap-1 px-2 py-1 rounded bg-purple-50 text-purple-800 border border-purple-200 text-[10px] font-semibold cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={!hasActiveAcademicYear}
                                checked={includesPledge}
                                onChange={(e) =>
                                  setBrackets((prev) =>
                                    asArray(prev).map((x) =>
                                      x.id === br.id
                                        ? {
                                            ...x,
                                            requiresPledge: e.target.checked,
                                          }
                                        : x
                                    )
                                  )
                                }
                                className="accent-purple-700"
                              />
                              <FileCheck2 className="w-3 h-3" />
                              <span>Pledge</span>
                            </label>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Manage Approved In-Kind Options */}
            <section className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-gray-900">
                  3. Approved In-Kind Items
                </h2>
                <Gift className="w-4 h-4 text-[#1D4B2C]" />
              </div>
              <p className="text-xs text-gray-500">
                Add or remove accepted supplies for students in the In-kind
                sanction.
              </p>

              <form
                onSubmit={handleAddInKindOption}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  disabled={!hasActiveAcademicYear}
                  value={newInKindItem}
                  onChange={(e) => setNewInKindItem(e.target.value)}
                  placeholder="Enter approved item..."
                  className="flex-1 px-3 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] text-xs text-gray-800 focus:outline-none focus:bg-white focus:border-[#1D4B2C] disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={!hasActiveAcademicYear}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </form>

              {safeInKindOptions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-gray-200 bg-[#FAFDFB] p-4 text-center text-xs text-gray-500">
                  No approved in-kind items configured for this semester yet.
                </div>
              ) : (
                <ul className="divide-y divide-gray-100 border border-gray-200/80 rounded-xl max-h-56 overflow-y-auto bg-[#FAFDFB]">
                  {safeInKindOptions.map((item, idx) => (
                    <li
                      key={`${item}-${idx}`}
                      className="px-3 py-2 flex items-center justify-between gap-2 text-xs text-gray-800"
                    >
                      <span className="truncate font-medium">{item}</span>
                      <button
                        type="button"
                        disabled={!hasActiveAcademicYear}
                        onClick={() => handleRemoveInKindOption(idx)}
                        className="p-1 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        aria-label={`Remove ${item}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Page Header */}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 rounded-2xl border border-[#DCE8E0] bg-gradient-to-r from-[#F7FAF8] via-white to-white p-5 sm:p-6 shadow-2xs">
            <div>
              <div className="inline-flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-[#1D4B2C]" />
                <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                  {departmentName} · OFFICER MANAGEMENT
                </p>
              </div>
              <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
                Student Attendance &amp; Fines Ledger
              </h1>
              <p className="text-xs text-gray-500 mt-1">
                Manage student fine settlements, filter records by sanction or
                absence threshold, and export reports as PDF or CSV.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('equivalent')}
                className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>
                  {hasActiveAcademicYear
                    ? 'Fines Settings & Brackets'
                    : 'View Fines Settings & Brackets'}
                </span>
              </button>
            </div>
          </div>

          {!hasActiveAcademicYear && termsLoaded && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 font-medium flex items-center gap-2">
              <Lock className="w-4 h-4 shrink-0 text-amber-700" />
              <span>
                No active academic year is currently set. You can only view
                fines for{' '}
                <strong>
                  {displayedSY
                    ? formatDisplaySY(displayedSY)
                    : 'your assigned academic year'}
                </strong>{' '}
                (
                {isSecondSemesterPresent
                  ? '1st Semester and 2nd Semester'
                  : '1st Semester only'}
                ). Settlement edits are disabled.
              </span>
            </div>
          )}

          {notice && (
            <div className="rounded-xl border border-[#C6DFCF] bg-[#F2F7F4] px-4 py-3 text-xs text-[#1D4B2C] font-medium">
              {notice}
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 font-medium">
              {errorMsg}
            </div>
          )}

          {/* Student Portal Visibility Card */}
          <div className="rounded-2xl border border-gray-200/90 bg-white px-5 py-4 shadow-2xs flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold text-gray-900">
                Student Fines Visibility
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                When enabled, students can view their calculated fine equivalents
                and sanction brackets in the Student Portal.
              </p>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={!hasActiveAcademicYear}
                onClick={handleToggleVisibility}
                className={`w-10 h-5 rounded-full transition-colors p-0.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                  studentVisibility ? 'bg-[#1D4B2C]' : 'bg-gray-300'
                }`}
                aria-label="Toggle student fines visibility"
              >
                <span
                  className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                    studentVisibility ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
              <span className="text-[11px] font-bold text-gray-600">
                {studentVisibility ? 'ON' : 'OFF'}
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-gray-100 text-gray-600 text-[11px] font-medium">
                {studentVisibility ? (
                  <>
                    <Eye className="w-3 h-3 text-[#1D4B2C]" />
                    <span>Visible to Students</span>
                  </>
                ) : (
                  <>
                    <EyeOff className="w-3 h-3" />
                    <span>Hidden from Students</span>
                  </>
                )}
              </span>
            </div>
          </div>

          {/* Dedicated Filters Card (Separated from Ledger Table) */}
          <section className="rounded-2xl border border-[#DCE8E0] bg-white p-5 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center">
                  <Filter className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-bold text-gray-900">
                      Ledger &amp; Report Filters
                    </h2>
                    {activeFilterCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-[#1D4B2C] text-white text-[10px] font-bold">
                        {activeFilterCount} Active
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-gray-500">
                    Refine displayed student records and exported reports by
                    cohort, settlement state, sanction, or absence percentage.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset All</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setFiltersExpanded((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] hover:bg-[#EAF2EC] text-xs font-semibold text-[#1D4B2C] cursor-pointer"
                >
                  <span>
                    {filtersExpanded ? 'Hide Criteria' : 'Show Criteria'}
                  </span>
                </button>
              </div>
            </div>

            {/* Cohort Segmented Bar + Search */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-3 border-t border-gray-100">
              <div className="inline-flex items-center p-1 rounded-xl bg-[#F2F7F4] border border-[#DCE8E0] flex-wrap gap-1">
                {YEAR_FILTER_OPTIONS.map((tab) => {
                  const active = yearFilter === tab.label;
                  return (
                    <button
                      key={tab.label}
                      type="button"
                      onClick={() => setYearFilter(tab.label)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                        active
                          ? 'bg-[#1D4B2C] text-white shadow-2xs'
                          : 'text-gray-700 hover:bg-white/70'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full md:w-72">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search student name, DWCC ID, course..."
                  className="w-full pl-8 pr-8 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] text-xs text-gray-800 focus:outline-none focus:bg-white focus:border-[#1D4B2C]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Expandable Attribute Filters */}
            {filtersExpanded && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-gray-100">
                <div className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-2.5">
                  <label
                    htmlFor="filter-settlement-status"
                    className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1"
                  >
                    Settlement Status
                  </label>
                  <select
                    id="filter-settlement-status"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-800 focus:outline-none focus:border-[#1D4B2C] cursor-pointer"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value={SETTLEMENT_STATUSES.PENDING}>
                      {SETTLEMENT_STATUSES.PENDING}
                    </option>
                    <option value={SETTLEMENT_STATUSES.SETTLED}>
                      {SETTLEMENT_STATUSES.SETTLED}
                    </option>
                    <option value={SETTLEMENT_STATUSES.NO_FINES}>
                      {SETTLEMENT_STATUSES.NO_FINES}
                    </option>
                  </select>
                </div>

                <div className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-2.5">
                  <label
                    htmlFor="filter-sanction-type"
                    className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1"
                  >
                    Sanction Type
                  </label>
                  <select
                    id="filter-sanction-type"
                    value={sanctionFilter}
                    onChange={(e) => setSanctionFilter(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-800 focus:outline-none focus:border-[#1D4B2C] cursor-pointer"
                  >
                    <option value="ALL">All Sanctions</option>
                    <option value="NONE">No Sanction (0 pts)</option>
                    {SANCTION_CHOICES.map((choice) => (
                      <option key={choice} value={choice}>
                        {choice}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-2.5">
                  <label
                    htmlFor="filter-pledge-status"
                    className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1"
                  >
                    Pledge Requirement
                  </label>
                  <select
                    id="filter-pledge-status"
                    value={pledgeFilter}
                    onChange={(e) => setPledgeFilter(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-800 focus:outline-none focus:border-[#1D4B2C] cursor-pointer"
                  >
                    <option value="ALL">All Pledge States</option>
                    <option value="REQUIRED_PENDING">
                      Pledge Required (Pending)
                    </option>
                    <option value="SUBMITTED">Pledge Submitted</option>
                    <option value="NOT_REQUIRED">No Pledge Required</option>
                  </select>
                </div>

                <div className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-2.5">
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                    Absence Percentage (%)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={minPctFilter}
                      onChange={(e) => setMinPctFilter(e.target.value)}
                      placeholder="Min"
                      aria-label="Minimum absence percentage"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-800 focus:outline-none focus:border-[#1D4B2C]"
                    />
                    <span className="text-xs font-semibold text-gray-400">
                      to
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={maxPctFilter}
                      onChange={(e) => setMaxPctFilter(e.target.value)}
                      placeholder="Max"
                      aria-label="Maximum absence percentage"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-800 focus:outline-none focus:border-[#1D4B2C]"
                    />
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Student Fines Ledger Card */}
          <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-gray-900">
                  {isAllYearsSelected
                    ? 'All Year Levels Masterlist Ledger'
                    : `${yearFilter} Masterlist Ledger`}
                </h2>
                <p className="text-xs text-gray-500">
                  Showing {visibleStudents.length} of {students.length} total
                  department students · Click any row for full details · Required
                  Cohort Points:{' '}
                  <strong className="text-gray-800">
                    {isAllYearsSelected
                      ? 'Varies by year level'
                      : `${activeYearRequiredPoints} pts`}
                  </strong>
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setExportModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Export Report (PDF / CSV)</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto border border-gray-200/80 rounded-xl">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#EAF2EC] border-b border-gray-200 text-[11px] font-bold text-gray-800">
                    <th className="py-3 px-3">ID Number</th>
                    <th className="py-3 px-3">Student Name</th>
                    {computedEvents.map((ev) => (
                      <th key={ev.event_id} className="py-3 px-3 text-center">
                        <div>{ev.title}</div>
                        <div className="text-[10px] font-normal text-gray-600">
                          {ev.requirement_type === 'Optional'
                            ? 'Optional · No Fine'
                            : `${ev.category} (${ev.effectivePoints} pts)`}
                        </div>
                      </th>
                    ))}
                    <th className="py-3 px-3 text-center">
                      {isAllYearsSelected
                        ? 'Total Points'
                        : `Total Points (${activeYearRequiredPoints})`}
                    </th>
                    <th className="py-3 px-3 text-center">Percentage</th>
                    <th className="py-3 px-3">Fines Equivalent &amp; Sanction</th>
                    <th className="py-3 px-3 text-center">Status</th>
                    <th className="py-3 px-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {loading ? (
                    <tr>
                      <td
                        colSpan={computedEvents.length + 7}
                        className="py-10 text-center text-gray-400"
                      >
                        Loading fines ledger...
                      </td>
                    </tr>
                  ) : visibleStudents.length === 0 ? (
                    <tr>
                      <td
                        colSpan={computedEvents.length + 7}
                        className="py-10 text-center text-gray-400"
                      >
                        No masterlist students match your current filter/search.
                      </td>
                    </tr>
                  ) : (
                    visibleStudents.map((st, idx) => {
                      const summary = evaluateStudent(st);
                      const studentKey = getStudentIdentityKey(st, idx);
                      const idNum = st?.dwcc_id_number || st?.idNumber || '—';
                      const studentName =
                        st?.full_name || st?.name || st?.fullname || '—';
                      const hasZeroPoints = summary.missedPoints <= 0;
                      const statusText = summary.effectiveStatus;
                      const isNoFines =
                        statusText === SETTLEMENT_STATUSES.NO_FINES;
                      const isActionDisabled =
                        isNoFines || !hasActiveAcademicYear;

                      return (
                        <tr
                          key={studentKey}
                          onClick={() =>
                            setSelectedRowDetail({
                              ...st,
                              _rowKey: studentKey,
                              _summary: summary,
                            })
                          }
                          className={`cursor-pointer transition-colors ${
                            idx % 2 === 1
                              ? 'bg-[#FAFDFB]/70 hover:bg-[#F2F7F4]'
                              : 'bg-white hover:bg-[#F2F7F4]'
                          }`}
                        >
                          <td className="py-3 px-3 text-gray-500 font-mono">
                            {idNum}
                          </td>
                          <td className="py-3 px-3 font-semibold text-gray-900">
                            <div>{studentName}</div>
                            {st?.course_and_year && (
                              <div className="text-[10px] font-normal text-gray-500">
                                {st.course_and_year}
                              </div>
                            )}
                          </td>
                          {asArray(summary.cells).map((cell) => (
                            <td
                              key={cell.eventId}
                              className={`py-3 px-3 text-center text-[11px] ${
                                cell.isMissed
                                  ? 'text-red-700 font-bold'
                                  : 'text-gray-500'
                              }`}
                            >
                              {cell.text}
                            </td>
                          ))}
                          <td className="py-3 px-3 text-center font-bold text-gray-900 tabular-nums">
                            {summary.missedPoints}
                            {isAllYearsSelected && (
                              <span className="text-[10px] font-normal text-gray-400">
                                {' '}
                                / {summary.totalRequiredPoints}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-center">
                            <span
                              className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold ${getPctBadgeClass(
                                summary.pct
                              )}`}
                            >
                              {summary.pct}%
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            {hasZeroPoints ? (
                              <span className="text-[11px] font-semibold text-[#1D4B2C]">
                                ₱0
                              </span>
                            ) : (
                              <div>
                                <p className="font-bold text-gray-900 tabular-nums">
                                  {hasSanctionPart(
                                    summary.sanctionType,
                                    'Monetary'
                                  )
                                    ? `₱${summary.fineAmount.toLocaleString()} · `
                                    : ''}
                                  {summary.sanctionType}
                                </p>
                                {summary.sanctionDetails &&
                                  summary.sanctionDetails !==
                                    summary.sanctionType && (
                                    <p className="text-[10px] text-gray-600 mt-0.5">
                                      {summary.sanctionDetails}
                                    </p>
                                  )}
                                {summary.requiresPledge && (
                                  <p className="inline-flex items-center gap-1 text-[10px] font-semibold text-purple-700 mt-0.5">
                                    <HeartHandshake className="w-3 h-3" />
                                    <span>
                                      Pledge:{' '}
                                      {st?.pledgeSubmitted
                                        ? 'Submitted'
                                        : 'Pending'}
                                    </span>
                                  </p>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-center">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${getStatusPillClass(
                                statusText
                              )}`}
                            >
                              {statusText === SETTLEMENT_STATUSES.SETTLED && (
                                <CheckCircle2 className="w-3 h-3" />
                              )}
                              <span>{statusText}</span>
                            </span>
                          </td>
                          <td
                            className="py-3 px-3 text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={isActionDisabled}
                              title={
                                !hasActiveAcademicYear
                                  ? 'Disabled because there is no active academic year'
                                  : isNoFines
                                    ? 'Student has no fines'
                                    : 'Update fine settlement status'
                              }
                              onClick={() => openEditStudentStatus(st, idx)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                                isActionDisabled
                                  ? 'border-gray-100 bg-gray-50 text-gray-400 cursor-not-allowed opacity-60'
                                  : 'border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#1D4B2C] text-gray-800 cursor-pointer'
                              }`}
                            >
                              <Edit3
                                className={`w-3 h-3 ${
                                  isActionDisabled
                                    ? 'text-gray-400'
                                    : 'text-[#1D4B2C]'
                                }`}
                              />
                              <span>Update Status</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-gray-500">
              <span>
                Filtered Cohort:{' '}
                <strong className="text-gray-700">{yearFilter}</strong> (
                {visibleStudents.length} displayed)
              </span>
              <span>
                Academic Term:{' '}
                {displayedSY
                  ? formatDisplaySY(displayedSY)
                  : 'No Academic Year'}{' '}
                · {semester || '1st Semester'}
              </span>
            </div>
          </section>
        </div>
      )}

      {/* Row Click Pop-Up Detail Modal */}
      {selectedRowDetail && (
        <div
          onClick={() => setSelectedRowDetail(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="student-row-detail-title"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-2xl border border-[#DCE8E0] bg-white p-5 sm:p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            {(() => {
              const detailSummary =
                selectedRowDetail._summary || evaluateStudent(selectedRowDetail);
              const detailId =
                selectedRowDetail?.dwcc_id_number ||
                selectedRowDetail?.idNumber ||
                '—';
              const detailName =
                selectedRowDetail?.full_name ||
                selectedRowDetail?.name ||
                selectedRowDetail?.fullname ||
                'Student';
              const detailYearLabel = normalizeYearLevelLabel(selectedRowDetail);
              const detailStatus = detailSummary.effectiveStatus;
              const detailInKind =
                typeof selectedRowDetail?.in_kind_submitted === 'string' &&
                selectedRowDetail.in_kind_submitted
                  ? selectedRowDetail.in_kind_submitted
                  : selectedRowDetail?.inKindSubmitted
                    ? 'Submitted'
                    : '—';
              const detailServiceHrs = Number(
                selectedRowDetail?.serviceHoursCompleted ?? 0
              );
              const detailPledgeLabel = !detailSummary.requiresPledge
                ? 'Not Required'
                : selectedRowDetail?.pledgeSubmitted
                  ? 'Submitted'
                  : 'Pending';
              const canEditFromModal =
                hasActiveAcademicYear &&
                detailStatus !== SETTLEMENT_STATUSES.NO_FINES;

              return (
                <>
                  <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-3.5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center rounded-full border border-[#C6DFCF] bg-[#E1EFE6]/70 px-2.5 py-0.5 text-[11px] font-semibold text-[#1D4B2C]">
                          {detailYearLabel}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${getStatusPillClass(
                            detailStatus
                          )}`}
                        >
                          {detailStatus === SETTLEMENT_STATUSES.SETTLED && (
                            <CheckCircle2 className="w-3 h-3" />
                          )}
                          <span>{detailStatus}</span>
                        </span>
                      </div>
                      <h2
                        id="student-row-detail-title"
                        className="text-lg font-bold text-gray-900 mt-1.5"
                      >
                        {detailName}
                      </h2>
                      <p className="text-xs text-gray-500 mt-0.5">
                        ID: <span className="font-mono">{detailId}</span>
                        {selectedRowDetail?.course_and_year
                          ? ` · ${selectedRowDetail.course_and_year}`
                          : ''}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedRowDetail(null)}
                      aria-label="Close student detail modal"
                      className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Points & Sanction Summary */}
                  <div className="grid grid-cols-3 gap-2.5 rounded-xl border border-[#DCE8E0] bg-[#F2F7F4]/75 p-3.5 text-xs">
                    <div>
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-500">
                        Missed / Max Pts
                      </span>
                      <p className="mt-1 text-sm font-bold text-gray-900 tabular-nums">
                        {detailSummary.missedPoints} /{' '}
                        {detailSummary.totalRequiredPoints} pts
                      </p>
                    </div>

                    <div>
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-500">
                        Absence Rate
                      </span>
                      <p className="mt-1">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-xs font-bold ${getPctBadgeClass(
                            detailSummary.pct
                          )}`}
                        >
                          {detailSummary.pct}%
                        </span>
                      </p>
                    </div>

                    <div>
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-500">
                        Monetary Equivalent
                      </span>
                      <p className="mt-1 text-sm font-bold text-gray-900 tabular-nums">
                        ₱{Number(detailSummary.fineAmount || 0).toLocaleString()}
                      </p>
                    </div>
                  </div>

                  {/* Sanction & Settlement Details */}
                  <div className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-4 space-y-3 text-xs">
                    <div>
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-400">
                        Sanction &amp; Requirements
                      </span>
                      <p className="mt-1 font-semibold text-gray-900">
                        {detailSummary.sanctionType || 'None'}
                      </p>
                      <p className="mt-0.5 text-gray-600">
                        {detailSummary.sanctionDetails || 'No Fine'}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2.5 border-t border-gray-200/70">
                      <div>
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-400">
                          Service Hours
                        </span>
                        <p className="mt-0.5 font-semibold text-gray-800 tabular-nums">
                          {detailServiceHrs} hrs
                        </p>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-400">
                          In-Kind Submitted
                        </span>
                        <p className="mt-0.5 font-semibold text-gray-800">
                          {detailInKind}
                        </p>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-400">
                          Pledge Status
                        </span>
                        <p className="mt-0.5 font-semibold text-gray-800">
                          {detailPledgeLabel}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Event Breakdown */}
                  {asArray(detailSummary.cells).length > 0 && (
                    <div className="space-y-2 text-xs">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-400">
                        Completed Event Breakdown ({detailSummary.cells.length})
                      </span>
                      <div className="divide-y divide-gray-100 rounded-xl border border-gray-200/80 bg-white max-h-44 overflow-y-auto">
                        {asArray(detailSummary.cells).map((cell) => (
                          <div
                            key={cell.eventId}
                            className="flex items-center justify-between gap-3 px-3.5 py-2"
                          >
                            <span className="font-medium text-gray-800 truncate">
                              {cell.title || cell.eventId}
                            </span>
                            <span
                              className={`text-[11px] font-semibold shrink-0 ${
                                cell.isMissed
                                  ? 'text-red-700 font-bold'
                                  : 'text-gray-500'
                              }`}
                            >
                              {cell.text}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100">
                    {canEditFromModal && (
                      <button
                        type="button"
                        onClick={() => openEditStudentStatus(selectedRowDetail)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Update Status</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedRowDetail(null)}
                      className="px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* Export Fines Report Modal (PDF or CSV) */}
      {exportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-[#DCE8E0] bg-white p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                  OFFICER REPORT GENERATOR
                </p>
                <h2 className="text-base font-bold text-gray-900 mt-0.5">
                  Export Student Fines Report
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  {departmentName} ·{' '}
                  {displayedSY
                    ? formatDisplaySY(displayedSY)
                    : 'No Academic Year'}{' '}
                  · {semester || '1st Semester'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExportModalOpen(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer"
                aria-label="Close export modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              {/* Format Selector: PDF vs CSV */}
              <div>
                <p className="font-bold text-gray-800 mb-1.5">Export Format</p>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setExportFormat('PDF')}
                    className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      exportFormat === 'PDF'
                        ? 'border-[#1D4B2C] bg-[#F2F7F4] text-[#1D4B2C]'
                        : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    <FileText className="w-5 h-5 shrink-0" />
                    <div>
                      <div className="font-bold text-xs">PDF Document</div>
                      <div className="text-[10px] opacity-80">
                        Formatted landscape report with signatory lines
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setExportFormat('CSV')}
                    className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      exportFormat === 'CSV'
                        ? 'border-[#1D4B2C] bg-[#F2F7F4] text-[#1D4B2C]'
                        : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    <FileSpreadsheet className="w-5 h-5 shrink-0" />
                    <div>
                      <div className="font-bold text-xs">CSV Spreadsheet</div>
                      <div className="text-[10px] opacity-80">
                        Excel / Google Sheets compatible data table
                      </div>
                    </div>
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="export-report-scope"
                  className="block font-bold text-gray-800 mb-1.5"
                >
                  Select Report Scope
                </label>
                <select
                  id="export-report-scope"
                  value={exportScope}
                  onChange={(e) => setExportScope(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 bg-[#FAFDFB] font-semibold text-gray-900 focus:outline-none focus:bg-white focus:border-[#1D4B2C] cursor-pointer"
                >
                  {EXPORT_SCOPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {exportScope !== 'YEAR_SUMMARY' && (
                <div className="space-y-2 rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-3.5">
                  <p className="text-[11px] font-bold text-gray-700">
                    Additional Report Columns
                  </p>
                  <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={exportIncludeEventBreakdown}
                      onChange={(e) =>
                        setExportIncludeEventBreakdown(e.target.checked)
                      }
                      className="rounded border-gray-300 text-[#1D4B2C] focus:ring-[#1D4B2C]"
                    />
                    <span>
                      Include per-event attendance &amp; point breakdown (
                      {computedEvents.length} completed event(s))
                    </span>
                  </label>

                  <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={exportIncludeSettlementNotes}
                      onChange={(e) =>
                        setExportIncludeSettlementNotes(e.target.checked)
                      }
                      className="rounded border-gray-300 text-[#1D4B2C] focus:ring-[#1D4B2C]"
                    />
                    <span>
                      Include service hours, in-kind submission, and pledge
                      status
                    </span>
                  </label>
                </div>
              )}

              {/* Live Export Summary Preview */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-xl border border-[#DCE8E0] bg-[#F2F7F4]/70 p-3">
                <div>
                  <p className="text-[10px] font-semibold uppercase text-gray-500">
                    Rows
                  </p>
                  <p className="text-sm font-bold text-gray-900 mt-0.5 tabular-nums">
                    {exportPreviewStats.rowCount}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase text-gray-500">
                    Pending
                  </p>
                  <p className="text-sm font-bold text-amber-800 mt-0.5 tabular-nums">
                    {exportPreviewStats.pendingCount}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase text-gray-500">
                    Settled
                  </p>
                  <p className="text-sm font-bold text-[#1D4B2C] mt-0.5 tabular-nums">
                    {exportPreviewStats.settledCount}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase text-gray-500">
                    Total Fines
                  </p>
                  <p className="text-sm font-bold text-gray-900 mt-0.5 tabular-nums">
                    ₱{exportPreviewStats.totalMonetary.toLocaleString()}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setExportModalOpen(false)}
                className="px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmExport}
                disabled={exportPreviewStats.rowCount === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {exportFormat === 'PDF' ? (
                  <>
                    <Printer className="w-3.5 h-3.5" />
                    <span>Generate PDF Report</span>
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5" />
                    <span>Download CSV Report</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Row Action Status Editor Modal */}
      {editingStudent && hasActiveAcademicYear && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#DCE8E0] bg-white p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                  UPDATE FINE STATUS
                </p>
                <h2 className="text-base font-bold text-gray-900 mt-0.5">
                  {editingStudent?.full_name ||
                    editingStudent?.name ||
                    'Student'}
                </h2>
                <p className="text-xs text-gray-500">
                  ID:{' '}
                  {editingStudent?.dwcc_id_number ||
                    editingStudent?.idNumber ||
                    '—'}
                  {editingStudent?.course_and_year
                    ? ` · ${editingStudent.course_and_year}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={closeEditStudentStatus}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 cursor-pointer"
                aria-label="Close status modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveStudentStatusModal} className="space-y-4">
              <div>
                <label
                  htmlFor="row-settlement-status"
                  className="block text-xs font-semibold text-gray-700 mb-1"
                >
                  Settlement Status
                </label>
                <select
                  id="row-settlement-status"
                  value={editingStatus}
                  onChange={(e) => setEditingStatus(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] text-xs font-semibold text-gray-900 focus:outline-none focus:bg-white focus:border-[#1D4B2C]"
                >
                  <option value={SETTLEMENT_STATUSES.PENDING}>
                    {SETTLEMENT_STATUSES.PENDING}
                  </option>
                  <option value={SETTLEMENT_STATUSES.SETTLED}>
                    {SETTLEMENT_STATUSES.SETTLED}
                  </option>
                  <option value={SETTLEMENT_STATUSES.NO_FINES}>
                    {SETTLEMENT_STATUSES.NO_FINES}
                  </option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label
                    htmlFor="row-service-hours"
                    className="block text-[11px] font-semibold text-gray-600 mb-1"
                  >
                    Service Hours Completed
                  </label>
                  <input
                    id="row-service-hours"
                    type="number"
                    min={0}
                    step="0.5"
                    value={editingServiceHours}
                    onChange={(e) => setEditingServiceHours(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] font-semibold text-gray-800"
                  />
                </div>

                <div>
                  <label
                    htmlFor="row-inkind-submitted"
                    className="block text-[11px] font-semibold text-gray-600 mb-1"
                  >
                    In-Kind Submitted
                  </label>
                  <input
                    id="row-inkind-submitted"
                    type="text"
                    value={editingInKind}
                    onChange={(e) => setEditingInKind(e.target.value)}
                    placeholder="Optional item label..."
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] text-gray-800"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingPledgeSubmitted}
                  onChange={(e) => setEditingPledgeSubmitted(e.target.checked)}
                  className="rounded border-gray-300 text-[#1D4B2C] focus:ring-[#1D4B2C]"
                />
                <span>Pledge Submitted</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={closeEditStudentStatus}
                  disabled={savingRowStatus}
                  className="px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRowStatus}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingRowStatus ? 'Saving...' : 'Save Status'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}
