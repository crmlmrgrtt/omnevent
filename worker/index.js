import { createClient } from '@supabase/supabase-js';

// ==========================================================
// Constants & Configuration
// ==========================================================
const SESSION_COOKIE_NAME = 'omnevent_session';

// Proxy actions allowed without an active authenticated session

const PUBLIC_PROXY_ACTIONS = new Set([
  'getDepartments',
  'getPublicLandingData',
  'verifyPublicCredential',
  'signUp',
  'requestSignupOtp',
  'verifySignUpOtp',
  'resendSignUpOtp',
  'resetPassword',
  'submitAccountPetition',
  'verifyStudentActivation',
  'requestActivationOtp',
  'getAcademicTerms',
]);

// Allowed campus facility operating window: 07:00 AM (420m) to 10:00 PM (1320m)
const MIN_FACILITY_MINUTES = 7 * 60;  //(7:00 AM)
const MAX_FACILITY_MINUTES = 22 * 60; //(10:00 PM)

// Event statuses that permit live attendance check-ins and evaluation unlocks
const ACTIVE_ATTENDANCE_STATUSES = new Set(['published']);

// Schema CHECK constraint values
const ALLOWED_AUDIENCE_SCOPES = new Set(['Department-Only', 'Campus-Wide']);

const ALLOWED_APPROVAL_STATUSES = new Set([
  'Pending',
  'Approved',
  'Published',
  'Completed',
  'Rejected',
  'Cancelled',
]);

const ALLOWED_USER_ACCOUNT_STATUSES = new Set(['Active', 'Inactive', 'Pending',]);

const ALLOWED_MASTERLIST_SEMESTERS = new Set([
  '1st Semester',
  '2nd Semester',
]);

const ALLOWED_MODALITIES = new Set(['Campus Facility', 'Online']);

// 5-Year Data Retention threshold (in milliseconds)
const RETENTION_YEARS = 5;
const NEARING_PURGE_WINDOW_DAYS = 30;

// ==========================================================
// Helper Functions
// (Internal utility functions — not HTTP routes or proxy actions)
// ==========================================================

const TERM_MONTH_WINDOWS = {
  '1st Semester': { startMonth: 8, endMonth: 12, yearOffset: 0 }, // Aug – Dec of startYear
  '2nd Semester': { startMonth: 1, endMonth: 5, yearOffset: 1 },  // Jan – May of endYear
};

function getSemesterDateBounds(activeTerm, schoolYear = '', semester = '') {
  // Prefer explicit dates from activeTerm if your academic_years table defines them
  const explicitStart = normalizeDateOnly(activeTerm?.start_date ?? activeTerm?.startDate);
  const explicitEnd = normalizeDateOnly(activeTerm?.end_date ?? activeTerm?.endDate);
  if (explicitStart && explicitEnd) {
    return { startDate: explicitStart, endDate: explicitEnd };
  }

  const cleanSY = normalizeSchoolYear(
    schoolYear || activeTerm?.school_year || activeTerm?.schoolYear || ''
  );
  const cleanSem = normalizeSemesterValue(
    semester || activeTerm?.active_semester || activeTerm?.semester || ''
  );

  const syMatch = cleanSY.match(/^(\d{4})-(\d{4})$/);
  const cfg = TERM_MONTH_WINDOWS[cleanSem];
  if (!syMatch || !cfg) return null;

  const targetYear = Number(syMatch[1]) + cfg.yearOffset;
  const startMonthStr = String(cfg.startMonth).padStart(2, '0');
  const endMonthStr = String(cfg.endMonth).padStart(2, '0');
  const lastDay = new Date(Date.UTC(targetYear, cfg.endMonth, 0))
    .getUTCDate()
    .toString()
    .padStart(2, '0');

  return {
    startDate: `${targetYear}-${startMonthStr}-01`,
    endDate: `${targetYear}-${endMonthStr}-${lastDay}`,
  };
}

async function getActiveAcademicTermFromDb(dbClient) {
  const { data: rows, error } = await dbClient
    .from('academic_years')
    .select('academic_year_id, school_year, active_semester, is_active, created_at')
    .order('is_active', { ascending: false })
    .order('school_year', { ascending: false });

  if (error) {
    return {
      error: error.message,
      activeRow: null,
      activeSchoolYear: '',
      activeSemester: '1st Semester',
      allYears: [],
    };
  }

  const list = Array.isArray(rows) ? rows : [];
  const activeRow = list.find((r) => Boolean(r.is_active)) || list[0] || null;
  const activeSchoolYear = normalizeSchoolYear(activeRow?.school_year || '');
  const activeSemester = normalizeSemesterValue(activeRow?.active_semester || '1st Semester');

  const allYears = Array.from(
    new Set(list.map((r) => normalizeSchoolYear(r.school_year)).filter(Boolean))
  ).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

  return {
    error: null,
    activeRow,
    activeSchoolYear,
    activeSemester,
    allYears,
    rows: list,
  };
}

function getSemesterDateWindow(schoolYear, semester) {
  const match = String(schoolYear || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim()
    .match(/^(\d{4})-(\d{4})$/);
  const config = TERM_MONTH_WINDOWS[String(semester || '').trim()];
  if (!match || !config) return null;

  const baseYear = Number(match[1]) + config.yearOffset;
  const startMonth = String(config.startMonth).padStart(2, '0');
  const endMonth = String(config.endMonth).padStart(2, '0');

  // Last calendar day of endMonth (handles 28/29/30/31 automatically)
  const lastDay = new Date(Date.UTC(baseYear, config.endMonth, 0))
    .getUTCDate()
    .toString()
    .padStart(2, '0');

  return {
    startDate: `${baseYear}-${startMonth}-01`,
    endDate: `${baseYear}-${endMonth}-${lastDay}`,
  };
}

function validateEventWithinActiveSemester({
  activeSchoolYear,
  activeSemester,
  eventDate,
  registrationDeadline,
}) {
  const window = getSemesterDateWindow(activeSchoolYear, activeSemester);
  if (!window) {
    return { ok: false, error: 'Active school year or semester is invalid.' };
  }

  // Block events scheduled after the active semester ends
  if (eventDate && eventDate > window.endDate) {
    return {
      ok: false,
      error: `Event date (${eventDate}) is past the active ${activeSemester} (${activeSchoolYear}), which ends on ${window.endDate}.`,
    };
  }

  // Optional: also block events scheduled before the active semester starts
  if (eventDate && eventDate < window.startDate) {
    return {
      ok: false,
      error: `Event date (${eventDate}) is earlier than the active ${activeSemester} (${activeSchoolYear}) start date (${window.startDate}).`,
    };
  }

  // Ensure registration deadline does not exceed the active semester either
  if (registrationDeadline && registrationDeadline > window.endDate) {
    return {
      ok: false,
      error: `Registration deadline (${registrationDeadline}) cannot extend past ${activeSemester} (${window.endDate}).`,
    };
  }

  return { ok: true, window };
}

// [HELPER] Builds CORS headers dynamically for same-origin and cross-origin dev/prod requests.
function getCorsHeaders(request) {
  const origin = request?.headers?.get('Origin');
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Credentials': 'true',
    'Vary': 'Origin',
  };
}

// [HELPER] Formats a JSON Response with standard and optional CORS headers.
function jsonResponse(body, status = 200, extraHeaders = {}, request = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...getCorsHeaders(request),
      ...extraHeaders,
    },
  });
}

// [HELPER] Parses a Cookie header string into a key-value map.
function parseCookies(cookieHeader = '') {
  return cookieHeader
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce((acc, pair) => {
      const idx = pair.indexOf('=');
      if (idx > -1) {
        const rawVal = pair.slice(idx + 1).trim();
        try {
          acc[pair.slice(0, idx).trim()] = decodeURIComponent(rawVal);
        } catch {
          acc[pair.slice(0, idx).trim()] = rawVal;
        }
      }
      return acc;
    }, {});
}

// [HELPER] Builds the Set-Cookie header for an active session token.
function buildSessionCookie(
  token,
  maxAgeSeconds = 60 * 60 * 24,
  isCrossOrigin = false,
  isHttps = true
) {
  if (isCrossOrigin && isHttps) {
    return `${SESSION_COOKIE_NAME}=${encodeURIComponent(
      token
    )}; HttpOnly; Path=/; SameSite=None; Secure; Max-Age=${maxAgeSeconds}`;
  }
  const securePart = isHttps ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(
    token
  )}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAgeSeconds}${securePart}`;
}

// [HELPER] Builds a Set-Cookie header that clears/expires the session cookie.
function clearSessionCookie(isCrossOrigin = false, isHttps = true) {
  if (isCrossOrigin && isHttps) {
    return `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=None; Secure; Max-Age=0`;
  }
  const securePart = isHttps ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${securePart}`;
}

// [HELPER] Sanitizes user input for PostgREST .or() / .ilike() filter expressions.
function sanitizeFilterValue(val = '') {
  return String(val).replace(/[,%()*]/g, '').trim();
}

// [HELPER] Creates database (service role) and auth Supabase clients from env vars.
function getSupabaseClients(env) {
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const anonKey = env.SUPABASE_ANON_KEY;

  const dbClient =
    url && serviceKey
      ? createClient(url, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
      : null;

  const authClient =
    url && (anonKey || serviceKey)
      ? createClient(url, anonKey || serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
      : null;

  return { dbClient, authClient };
}

// [HELPER] Loads the public.users profile along with role and department metadata.
async function resolveProfileByAuthUser(dbClient, authUser) {
  if (!dbClient || !authUser) {
    return {
      profile: null,
      debugError: 'Missing dbClient or authUser.',
    };
  }

  let query = dbClient.from('users').select('*');
  query = authUser.email
    ? query.or(
      `auth_user_id.eq.${sanitizeFilterValue(authUser.id)},email.ilike.${sanitizeFilterValue(authUser.email)}`
    )
    : query.eq('auth_user_id', authUser.id);

  const { data: userRow, error } = await query.maybeSingle();
  if (error) {
    return {
      profile: null,
      debugError: `users query error: ${error.message}`,
    };
  }
  if (!userRow) {
    return {
      profile: null,
      debugError: `No row in public.users for auth_user_id=${authUser.id} or email=${authUser.email}`,
    };
  }

  const [roleRes, deptRes] = await Promise.all([
    userRow.role_id
      ? dbClient
        .from('roles')
        .select('role_id, role_name')
        .eq('role_id', userRow.role_id)
        .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    userRow.department_id
      ? dbClient
        .from('departments')
        .select('department_id, department_code, department_name')
        .eq('department_id', userRow.department_id)
        .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  const queryErrors = [
    roleRes?.error ? `roles: ${roleRes.error.message}` : null,
    deptRes?.error ? `departments: ${deptRes.error.message}` : null,
  ].filter(Boolean);

  const roleObj = roleRes?.data || null;
  const deptObj = deptRes?.data || null;

  return {
    profile: {
      ...userRow,
      roles: roleObj,
      departments: deptObj,
      role_name: roleObj?.role_name || null,
      department_code: deptObj?.department_code || null,
    },
    debugError: queryErrors.length ? queryErrors.join(' | ') : null,
  };
}

// [HELPER] Extracts the session token from Bearer header or session cookie.
function extractSessionToken(request) {
  const authHeader = request.headers.get('Authorization') || '';
  const cookies = parseCookies(request.headers.get('Cookie') || '');
  return authHeader.startsWith('Bearer ')
    ? authHeader.slice('Bearer '.length).trim()
    : cookies[SESSION_COOKIE_NAME] || '';
}

// [HELPER] Verifies the request's Bearer/cookie token and returns the authenticated profile.
async function getAuthenticatedSession(request, env) {
  const { dbClient, authClient } = getSupabaseClients(env);
  if (!dbClient || !authClient) {
    return { error: 'Server Supabase configuration is missing.', status: 500 };
  }

  const token = extractSessionToken(request);
  if (!token) {
    return { error: 'Unauthorized or missing session.', status: 401 };
  }

  const { data: authData, error: authErr } = await authClient.auth.getUser(token);
  if (authErr || !authData?.user) {
    return { error: 'Invalid or expired session.', status: 401 };
  }

  const { profile, debugError } = await resolveProfileByAuthUser(
    dbClient,
    authData.user
  );
  if (!profile) {
    return { error: debugError || 'User profile not found.', status: 404 };
  }

  // Matches public.users.account_status ('Active', 'Inactive', 'Pending', 'Closed')
  const normalizedStatus = String(profile.account_status || '')
    .trim()
    .toLowerCase();

  if (normalizedStatus === 'closed') {
    return {
      error: 'This account is closed and cannot sign in or be reactivated.',
      code: 'ACCOUNT_CLOSED',
      status: 403,
    };
  }

  if (normalizedStatus !== 'active' && normalizedStatus !== 'inactive') {
    return {
      error: `Account is ${profile.account_status || 'not active'}.`,
      code: 'ACCOUNT_NOT_ACTIVE',
      status: 403,
    };
  }

  const isInactiveAccount = normalizedStatus === 'inactive';

  return {
    profile,
    user: authData.user,
    dbClient,
    authClient,
    isClosedAccount: false,
    isInactiveAccount,
    restrictedAccess: isInactiveAccount,
    finesAndCertificatesOnly: isInactiveAccount,
    status: 200,
  };
}

// [HELPER] Checks whether a profile's role matches any allowed role keyword.
function hasAllowedRole(profile, allowedKeywords = []) {
  const roleLower = String(profile?.role_name || '').trim().toLowerCase();
  if (!roleLower) return false;
  return allowedKeywords.some((kw) => roleLower.includes(kw.toLowerCase()));
}

// [HELPER] Checks whether a profile or role string belongs to ISSO / Super Admin governance.
function isIssoSuperAdmin(profile) {
  if (!profile) return false;
  const roleId = Number(profile.role_id);
  const roleName = String(profile.role_name || profile.roles?.role_name || '')
    .trim()
    .toLowerCase();
  return roleId === 5 || roleName === 'isso system admin' || roleName.includes('isso');
}
// [HELPER] Checks whether a profile or role string belongs to Admin Office
function isAdminOfficePersonnel(profile) {
  if (!profile) return false;
  const roleId = Number(profile.role_id);
  const roleName = String(profile.role_name || profile.roles?.role_name || '')
    .trim()
    .toLowerCase();
  return (
    roleId === 4 ||
    roleName === 'admin office personnel' ||
    roleName.includes('admin office')
  );
}

// [HELPER] Counts total rows and rows older than the 5-year DPA cutoff for a table.
async function countRetentionTableRows(dbClient, table, timestampColumn, cutoffIso) {
  const [
    { count: totalCount, error: totalErr },
    { count: expiredCount, error: expiredErr },
  ] = await Promise.all([
    dbClient.from(table).select('*', { count: 'exact', head: true }),
    dbClient
      .from(table)
      .select('*', { count: 'exact', head: true })
      .lt(timestampColumn, cutoffIso),
  ]);

  if (totalErr) throw totalErr;
  if (expiredErr) throw expiredErr;

  return {
    totalCount: Number(totalCount ?? 0),
    expiredCount: Number(expiredCount ?? 0),
  };
}

// [HELPER] Computes 5-year retention age metadata for a record timestamp.
function buildRetentionMeta(dateValue, nowMs = Date.now()) {
  const parsedMs = dateValue ? new Date(dateValue).getTime() : 0;
  const fiveYearsMs = RETENTION_YEARS * 365.25 * 24 * 60 * 60 * 1000;
  const thirtyDaysMs = NEARING_PURGE_WINDOW_DAYS * 24 * 60 * 60 * 1000;

  if (!parsedMs || Number.isNaN(parsedMs)) {
    return {
      age_label: '—',
      retention_status: 'Within 5 years',
      is_expired: false,
      is_expiring_soon: false,
      age_ms: 0,
    };
  }

  const ageMs = Math.max(0, nowMs - parsedMs);
  const totalMonths = Math.floor(ageMs / (30.4375 * 24 * 60 * 60 * 1000));
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;
  const ageLabel = years > 0 ? `${years}y ${months}m` : `${months}m`;

  const cutoffMs = nowMs - fiveYearsMs;
  const soonCutoffMs = cutoffMs + thirtyDaysMs;
  const daysUntilExpiry = Math.max(
    1,
    Math.ceil((parsedMs + fiveYearsMs - nowMs) / (24 * 60 * 60 * 1000))
  );

  if (parsedMs <= cutoffMs) {
    return {
      age_label: ageLabel,
      retention_status: 'Over 5 years',
      is_expired: true,
      is_expiring_soon: false,
      age_ms: ageMs,
    };
  }

  if (parsedMs <= soonCutoffMs) {
    return {
      age_label: ageLabel,
      retention_status: `Expires in ${daysUntilExpiry}d`,
      is_expired: false,
      is_expiring_soon: true,
      age_ms: ageMs,
    };
  }

  return {
    age_label: ageLabel,
    retention_status: 'Within 5 years',
    is_expired: false,
    is_expiring_soon: false,
    age_ms: ageMs,
  };
}

// [HELPER] Normalizes school year strings (e.g., "2026 – 2027" -> "2026-2027").
function normalizeSchoolYear(sy) {
  return String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();
}

// [HELPER] Normalizes semester labels to match masterlists_semester_check ('1st Semester', '2nd Semester').
function normalizeSemesterValue(sem = '') {
  const raw = String(sem || '').trim();
  const lower = raw.toLowerCase();
  if (!lower) return '';
  if (lower.includes('1st') || lower === 'first' || lower === 'first semester') {
    return '1st Semester';
  }
  if (lower.includes('2nd') || lower === 'second' || lower === 'second semester') {
    return '2nd Semester';
  }
  return raw;
}

// [HELPER] Extracts and normalizes schoolYear and semester filter values from payload.
function parseTermFilter(payload = {}) {
  const rawSY = String(payload.schoolYear || payload.academicYear || '').trim();
  const rawSem = String(payload.semester || '').trim();

  return {
    schoolYear: rawSY.toLowerCase() === 'all' ? '' : normalizeSchoolYear(rawSY),
    semester: rawSem.toLowerCase() === 'all' ? '' : normalizeSemesterValue(rawSem),
  };
}

// [HELPER] Checks whether a masterlist row matches the target school year and semester.
function matchesTerm(row, schoolYear, semester) {
  const syOk = !schoolYear || normalizeSchoolYear(row?.school_year) === schoolYear;
  const semOk =
    !semester ||
    normalizeSemesterValue(row?.semester).toLowerCase() ===
    normalizeSemesterValue(semester).toLowerCase();
  return syOk && semOk;
}

// [HELPER] Resolves active masterlist metadata and available terms for a department or globally.
async function resolveMasterlistTermContext(dbClient, departmentId = 0) {
  const cleanDeptId = Number(departmentId || 0);
  let deptRows = [];

  if (cleanDeptId) {
    const { data: dRows, error: dErr } = await dbClient
      .from('masterlists')
      .select('masterlist_id, department_id, school_year, semester, is_active, uploaded_at')
      .eq('department_id', cleanDeptId)
      .order('is_active', { ascending: false })
      .order('uploaded_at', { ascending: false });

    if (dErr) {
      return {
        error: dErr.message,
        activeMasterlist: null,
        masterlists: [],
        availableSchoolYears: [],
        availableSemesters: [],
      };
    }
    deptRows = dRows ?? [];
  }

  const { data: globalRows, error: gErr } = await dbClient
    .from('masterlists')
    .select('masterlist_id, department_id, school_year, semester, is_active, uploaded_at')
    .order('is_active', { ascending: false })
    .order('uploaded_at', { ascending: false })
    .limit(50);

  if (gErr) {
    return {
      error: gErr.message,
      activeMasterlist: null,
      masterlists: [],
      availableSchoolYears: [],
      availableSemesters: [],
    };
  }

  const activeDeptRow = deptRows.find((row) => Boolean(row.is_active)) || null;
  const activeGlobalRow =
    (globalRows || []).find((row) => Boolean(row.is_active)) ||
    globalRows?.[0] ||
    null;

  const activeMasterlist =
    activeDeptRow || activeGlobalRow || deptRows?.[0] || null;
  const masterlists = deptRows.length > 0 ? deptRows : (globalRows ?? []);

  const sourceForOptions = deptRows.length > 0 ? deptRows : (globalRows ?? []);
  const availableSchoolYears = Array.from(
    new Set(
      sourceForOptions
        .map((row) => normalizeSchoolYear(row?.school_year))
        .filter(Boolean)
    )
  );
  const availableSemesters = Array.from(
    new Set(
      sourceForOptions
        .map((row) => String(row?.semester || '').trim())
        .filter(Boolean)
    )
  );

  return {
    error: null,
    activeMasterlist,
    masterlists,
    availableSchoolYears,
    availableSemesters,
  };
}

// [HELPER] Computes the immediately preceding academic semester/school year.
function getPreviousTerm(schoolYear, semester) {
  const cleanSY = normalizeSchoolYear(schoolYear);
  const cleanSem = normalizeSemesterValue(semester);
  const match = cleanSY.match(/^(\d{4})-(\d{4})$/);
  const startYear = match ? Number(match[1]) : null;
  const endYear = match ? Number(match[2]) : null;

  if (cleanSem === '2nd Semester') {
    return { schoolYear: cleanSY, semester: '1st Semester' };
  }
  if (startYear && endYear) {
    return {
      schoolYear: `${startYear - 1}-${endYear - 1}`,
      semester: '2nd Semester',
    };
  }
  return { schoolYear: cleanSY, semester: '2nd Semester' };
}

// [HELPER] Returns an approximate start/end date range for a given school year and semester.
function getTermDateRange(schoolYear, semester = '') {
  const match = normalizeSchoolYear(schoolYear).match(/^(\d{4})-(\d{4})$/);
  if (!match) return null;

  const startYear = Number(match[1]);
  const endYear = Number(match[2]);
  const semLower = String(semester || '').trim().toLowerCase();

  if (semLower.includes('1st')) {
    return { startDate: `${startYear}-06-01`, endDate: `${startYear}-12-31` };
  }
  if (semLower.includes('2nd')) {
    return { startDate: `${endYear}-01-01`, endDate: `${endYear}-03-31` };
  }
  if (semLower.includes('summer')) {
    return { startDate: `${endYear}-04-01`, endDate: `${endYear}-06-30` };
  }
  return { startDate: `${startYear}-06-01`, endDate: `${endYear}-05-31` };
}

// [HELPER] Returns numeric semester rank (1st=1, 2nd=2).
function getSemesterOrdinal(semester = '') {
  const s = String(semester || '').trim().toLowerCase();
  if (s.includes('1st')) return 1;
  if (s.includes('2nd')) return 2;
  return 0;
}

// [HELPER] Computes ordinal (startYear * 10 + semOrd) for the current calendar date.
// function getCurrentAcademicTermOrdinal(now = new Date()) {
//   const year = now.getFullYear();
//   const month = now.getMonth() + 1;
//   if (month >= 6 && month <= 11) return year * 10 + 1;
//   if (month === 12) return year * 10 + 2;
//   if (month >= 1 && month <= 3) return (year - 1) * 10 + 2;
//   return (year - 1) * 10 + 3;
// }

// [HELPER] Returns true if the given schoolYear and semester have already passed.
function isPastTerm(schoolYear, semester, activeTerm = null) {
  const cleanSY = normalizeSchoolYear(schoolYear);
  const cleanSem = String(semester || '').trim();
  if (!cleanSY || !cleanSem) return false;

  // 1. Never treat the currently active term in the database as a past term
  if (activeTerm?.school_year && activeTerm?.active_semester) {
    const activeSY = normalizeSchoolYear(activeTerm.school_year);
    const activeSem = String(activeTerm.active_semester).trim().toLowerCase();
    if (cleanSY === activeSY && cleanSem.toLowerCase() === activeSem) {
      return false;
    }
  }

  // 2. Compare term window against today's date (YYYY-MM-DD)
  const range = getTermDateRange(cleanSY, cleanSem);
  if (!range?.endDate) return false;

  const todayStr = getTodayDateStr();
  return todayStr > range.endDate;
}

// [HELPER] Checks whether an event matches a school year and semester (explicit columns first, date range fallback).
function eventMatchesTerm(ev, schoolYear, semester) {
  const cleanSY = normalizeSchoolYear(schoolYear);
  const cleanSem = normalizeSemesterValue(semester);

  if (ev?.school_year || ev?.semester) {
    const syMatch =
      !cleanSY || normalizeSchoolYear(ev?.school_year) === cleanSY;
    const semMatch =
      !cleanSem ||
      normalizeSemesterValue(ev?.semester).toLowerCase() === cleanSem.toLowerCase();
    return syMatch && semMatch;
  }

  if (!cleanSY) return true;
  const range = getTermDateRange(cleanSY, cleanSem);
  if (!range) return true;

  const clearances = Array.isArray(ev?.facility_clearances)
    ? ev.facility_clearances
    : ev?.facility_clearances
      ? [ev.facility_clearances]
      : [];

  const candidateDates = [
    ...clearances.map((fc) => String(fc?.event_date || '').slice(0, 10)),
    String(ev?.created_at || '').slice(0, 10),
  ].filter(Boolean);

  if (candidateDates.length === 0) return false;
  return candidateDates.some(
    (dateStr) => dateStr >= range.startDate && dateStr <= range.endDate
  );
}

// [HELPER] Splits department users into student records and excluded non-student IDs.
function partitionDepartmentUsers(usersData = []) {
  const students = [];
  const excludedIds = [];

  usersData.forEach((u) => {
    const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
    const deptObj = Array.isArray(u.departments)
      ? u.departments[0]
      : u.departments;
    const roleName = String(roleObj?.role_name || '').toLowerCase();
    const isNonStudent =
      roleName.includes('adviser') || roleName.includes('admin');

    if (isNonStudent) {
      if (u.dwcc_id_number) {
        excludedIds.push(String(u.dwcc_id_number).trim().toLowerCase());
      }
      return;
    }

    students.push({
      ...u,
      departments: deptObj || null,
      roles: roleObj || null,
    });
  });

  return { students, excludedIds };
}

// [HELPER] Queries department masterlists filtered by optional term and entry inclusion.
async function fetchDepartmentMasterlists(
  dbClient,
  { departmentId, schoolYear = '', semester = '', includeEntries = false }
) {
  const selectCols = includeEntries
    ? `
      masterlist_id,
      department_id,
      uploaded_by_officer_id,
      school_year,
      semester,
      file_name,
      is_active,
      uploaded_at,
      masterlist_entries ( entry_id, dwcc_id_number )
    `
    : `
      masterlist_id,
      department_id,
      uploaded_by_officer_id,
      school_year,
      semester,
      file_name,
      is_active,
      uploaded_at
    `;

  let query = dbClient
    .from('masterlists')
    .select(selectCols)
    .eq('department_id', departmentId);

  const normalizedSem = normalizeSemesterValue(semester);
  if (normalizedSem && ALLOWED_MASTERLIST_SEMESTERS.has(normalizedSem)) {
    query = query.eq('semester', normalizedSem);
  }

  const { data, error } = await query.order('uploaded_at', {
    ascending: false,
  });

  if (error) {
    return { error, masterlists: [] };
  }

  const filtered = (data || []).filter((row) =>
    matchesTerm(row, schoolYear, normalizedSem || semester)
  );
  return { error: null, masterlists: filtered };
}

// [HELPER] Resolves active or previous-term masterlists for a department roster query.
async function resolveMasterlistsForScope(
  dbClient,
  { departmentId, schoolYear, semester, rosterScope = 'active' }
) {
  const scope = rosterScope === 'previous' ? 'previous' : 'active';
  const targetTerm =
    scope === 'previous'
      ? getPreviousTerm(schoolYear, semester)
      : {
        schoolYear: normalizeSchoolYear(schoolYear),
        semester: normalizeSemesterValue(semester),
      };

  const { error, masterlists } = await fetchDepartmentMasterlists(dbClient, {
    departmentId,
    schoolYear: targetTerm.schoolYear,
    semester: targetTerm.semester,
  });

  if (error) {
    return { error, masterlists: [], targetTerm, scope };
  }

  const hasExplicitTerm = Boolean(targetTerm.schoolYear || targetTerm.semester);
  const scopedMasterlists =
    scope === 'previous'
      ? masterlists.filter((m) => m.is_active === false)
      : hasExplicitTerm
        ? masterlists.filter((m) => m.is_active === true).slice(0, 1)
        : masterlists.filter((m) => m.is_active === true);

  return { error: null, masterlists: scopedMasterlists, targetTerm, scope };
}

// [HELPER] Formats separate first, middle, and last names into "Last Name, First Name Middle Name".
function formatLastFirstMiddle({ firstName = '', middleName = '', lastName = '' } = {}) {
  const first = String(firstName || '').trim().replace(/\s+/g, ' ');
  const middle = String(middleName || '').trim().replace(/\s+/g, ' ');
  const last = String(lastName || '').trim().replace(/\s+/g, ' ');

  const givenAndMiddle = [first, middle].filter(Boolean).join(' ');
  if (last && givenAndMiddle) {
    return `${last}, ${givenAndMiddle}`;
  }
  return [last, givenAndMiddle].filter(Boolean).join(' ');
}

// [HELPER] Normalizes a person's name for case-, punctuation-, and comma-order-insensitive matching.
function normalizePersonName(name = '') {
  const cleaned = String(name)
    .toLowerCase()
    .replace(/\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  const parts = cleaned.includes(',')
    ? cleaned
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .reverse()
      .join(' ')
      .split(' ')
    : cleaned.split(' ');

  return parts.filter(Boolean).sort().join(' ');
}

// [HELPER] Normalizes email addresses by trimming whitespace and lowercasing.
function normalizeEmailValue(email = '') {
  return String(email).trim().toLowerCase();
}

// [HELPER] Returns today's date in YYYY-MM-DD format using server local time.
function getTodayDateStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// [HELPER] Converts an HH:MM (or HH:MM:SS) string to minutes since midnight.
function parseTimeMinutes(timeStr = '') {
  const match = String(timeStr || '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  if (hours < 0 || hours > 23 || mins < 0 || mins > 59) return null;
  return hours * 60 + mins;
}

// [HELPER] Normalizes audience_scope to match events_audience_scope_check ('Department-Only' | 'Campus-Wide').
function normalizeAudienceScope(rawScope = '') {
  const normalized = String(rawScope || '').trim().toLowerCase();
  if (normalized === 'campus-wide' || normalized === 'campus wide') {
    return 'Campus-Wide';
  }
  if (
    normalized === 'department-only' ||
    normalized === 'department only' ||
    normalized === 'department exclusive'
  ) {
    return 'Department-Only';
  }
  return '';
}

// [HELPER] Validates and normalizes a YYYY-MM-DD date string for PostgreSQL `date` columns.
function normalizeDateOnly(rawDate = '') {
  const trimmed = String(rawDate || '').trim();
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (!match) return '';
  const dateOnly = match[1];
  const parsed = new Date(`${dateOnly}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10) === dateOnly ? dateOnly : '';
}

// [HELPER] Normalizes HH:MM or HH:MM:SS into HH:MM:SS for PostgreSQL `time without time zone`.
function normalizeTimeString(rawTime = '') {
  const trimmed = String(rawTime || '').trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return '';
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] ? Number(match[3]) : 0;
  if (
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59 ||
    seconds < 0 ||
    seconds > 59
  ) {
    return '';
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

// [HELPER] Checks whether schedule minutes fit within global campus bounds and venues.operating_hours_start/end.
function isWithinVenueOperatingWindow(startMins, endMins, venueRecord) {
  const venueStartMins =
    parseTimeMinutes(venueRecord?.operating_hours_start) ?? MIN_FACILITY_MINUTES;
  const venueEndMins =
    parseTimeMinutes(venueRecord?.operating_hours_end) ?? MAX_FACILITY_MINUTES;

  const effectiveStart = Math.max(MIN_FACILITY_MINUTES, venueStartMins);
  const effectiveEnd = Math.min(MAX_FACILITY_MINUTES, venueEndMins);

  return startMins >= effectiveStart && endMins <= effectiveEnd;
}

// [HELPER] Validates event creation payload, academic term, registration fee, and facility clearance payload.
function normalizeModality(rawModality, description = '') {
  const clean = String(rawModality || '').trim().toLowerCase();
  if (clean === 'online' || clean.includes('online') || clean.includes('virtual')) {
    return 'Online';
  }
  if (
    clean === 'campus facility' ||
    clean === 'campus' ||
    clean === 'facility' ||
    clean === 'in-person' ||
    clean.includes('campus') ||
    clean.includes('facility')
  ) {
    return 'Campus Facility';
  }
  if (String(description || '').includes('[Modality: Online]')) {
    return 'Online';
  }
  return '';
}

function validateEventCreationPayload(
  payload = {},
  venueRecord = null,
  activeTerm = null,
  maxYearLevel = 4
) {
  const ev = payload?.event || {};
  const fr = payload?.facilityRequest || {};

  const eventId = String(ev.event_id || '').trim();
  const title = String(ev.title || '').trim();
  const cleanDescription = String(ev.description || '')
    .replace(/\n*\[Modality:\s*(Online|Campus Facility)\]/gi, '')
    .trim();
  const schoolYear = normalizeSchoolYear(ev.school_year || '');
  const semester = normalizeSemesterValue(ev.semester || '');
  const modality = normalizeModality(ev.modality, ev.description);
  const audienceScope = normalizeAudienceScope(ev.audience_scope);
  const maxLimit = Number(ev.max_registration_limit);
  const regDeadline = normalizeDateOnly(ev.registration_deadline);
  const letterOfIntentUrl = String(ev.letter_of_intent_url || '').trim();

  const eventDate = normalizeDateOnly(fr?.event_date);
  const startTime = normalizeTimeString(fr?.start_time);
  const endTime = normalizeTimeString(fr?.end_time);

  const rawRequirementType = String(ev.requirement_type ?? 'Optional').trim();
  const requirementType = VALID_REQUIREMENT_TYPES.has(rawRequirementType)
    ? rawRequirementType
    : 'Optional';

  const yearCeiling =
    Number.isInteger(Number(maxYearLevel)) && Number(maxYearLevel) >= 1
      ? Number(maxYearLevel)
      : 4;

  let cleanRequiredYearLevel = null;
  if (requirementType === 'Year Level Required') {
    const rawYear = ev.required_year_level;
    const parsedYear =
      rawYear === '' || rawYear === null || rawYear === undefined
        ? NaN
        : Number(rawYear);

    if (
      !Number.isInteger(parsedYear) ||
      parsedYear < 1 ||
      parsedYear > yearCeiling
    ) {
      return {
        ok: false,
        error: `Required year level must be an integer between 1 and ${yearCeiling} when Requirement Type is "Year Level Required".`,
      };
    }
    cleanRequiredYearLevel = parsedYear;
  }

  const isPaidEvent = Boolean(ev.is_paid_event);
  const rawFee = ev.registration_fee;
  let cleanFee = 0;

  if (
    !eventId ||
    !title ||
    !cleanDescription ||
    !schoolYear ||
    !semester ||
    !modality ||
    !audienceScope ||
    !eventDate ||
    !startTime ||
    !endTime ||
    !String(ev.registration_deadline || '').trim()
  ) {
    return {
      ok: false,
      error:
        'All required event, schedule, and registration deadline fields must be provided.',
    };
  }

  if (!letterOfIntentUrl) {
    return {
      ok: false,
      error:
        'Please attach a scanned photo or PDF of your approved Letter of Intent.',
    };
  }

  if (!ALLOWED_MODALITIES.has(modality)) {
    return {
      ok: false,
      error: 'Modality must be either "Campus Facility" or "Online".',
    };
  }

  if (!TERM_MONTH_WINDOWS[semester]) {
    return {
      ok: false,
      error: 'Semester must be either "1st Semester" or "2nd Semester".',
    };
  }

  if (!ALLOWED_AUDIENCE_SCOPES.has(audienceScope)) {
    return {
      ok: false,
      error: 'Audience scope must be either "Department-Only" or "Campus-Wide".',
    };
  }

  const effectiveActiveTerm =
    activeTerm ||
    payload?.activeAcademicYear || {
      school_year: schoolYear,
      active_semester: semester,
    };

  if (isPastTerm(schoolYear, semester, effectiveActiveTerm)) {
    return {
      ok: false,
      error: `Cannot create an event for ${semester} (${schoolYear}) because that term has already passed.`,
    };
  }

  const activeSY = normalizeSchoolYear(
    effectiveActiveTerm?.school_year ?? effectiveActiveTerm?.schoolYear ?? ''
  );
  const activeSem = normalizeSemesterValue(
    effectiveActiveTerm?.active_semester ?? effectiveActiveTerm?.semester ?? ''
  );
  if (activeSY && activeSem && (schoolYear !== activeSY || semester !== activeSem)) {
    return {
      ok: false,
      error: `Events can only be created for the active semester (${activeSem}, SY ${activeSY}).`,
    };
  }

  if (!regDeadline) {
    return {
      ok: false,
      error: 'Registration deadline must be a valid YYYY-MM-DD date.',
    };
  }

  if (eventDate < getTodayDateStr()) {
    return {
      ok: false,
      error: 'Event date cannot be in the past.',
    };
  }

  if (eventDate < regDeadline) {
    return {
      ok: false,
      error: 'Event date cannot be before the registration deadline.',
    };
  }

  const bounds = getSemesterDateBounds(effectiveActiveTerm, schoolYear, semester);
  if (bounds) {
    if (eventDate < bounds.startDate || eventDate > bounds.endDate) {
      return {
        ok: false,
        error: `Event date (${eventDate}) must be within the active semester timeframe (${bounds.startDate} to ${bounds.endDate}).`,
      };
    }
    if (regDeadline > bounds.endDate) {
      return {
        ok: false,
        error: `Registration deadline (${regDeadline}) cannot be after the active semester end date (${bounds.endDate}).`,
      };
    }
  }

  const startMins = parseTimeMinutes(startTime);
  const endMins = parseTimeMinutes(endTime);
  if (startMins === null || endMins === null) {
    return { ok: false, error: 'Invalid start or end time format.' };
  }
  if (endMins <= startMins) {
    return { ok: false, error: 'End time must be later than start time.' };
  }

  if (!Number.isInteger(maxLimit) || maxLimit <= 0) {
    return {
      ok: false,
      error: 'Participant limit must be a positive whole number.',
    };
  }

  if (isPaidEvent) {
    const feeNum = Number(rawFee);
    if (!Number.isFinite(feeNum) || feeNum <= 0) {
      return {
        ok: false,
        error: 'Paid events require a registration fee greater than 0.00.',
      };
    }
    cleanFee = Number(feeNum.toFixed(2));
  } else if (
    rawFee !== undefined &&
    rawFee !== null &&
    String(rawFee).trim() !== ''
  ) {
    const feeNum = Number(rawFee);
    if (!Number.isFinite(feeNum) || feeNum < 0) {
      return {
        ok: false,
        error: 'Registration fee must be a valid non-negative number.',
      };
    }
    cleanFee = Number(feeNum.toFixed(2));
  }

  let resolvedVenueId = null;
  if (modality === 'Campus Facility') {
    const venueId = Number(fr?.venue_id ?? venueRecord?.venue_id);
    if (!Number.isInteger(venueId) || venueId <= 0 || !venueRecord) {
      return {
        ok: false,
        error: 'Please select a valid campus venue for a Campus Facility event.',
      };
    }
    if (venueRecord.is_active === false) {
      return {
        ok: false,
        error: `${venueRecord.venue_name} is currently inactive or unavailable.`,
      };
    }
    if (venueRecord.max_capacity && maxLimit > Number(venueRecord.max_capacity)) {
      return {
        ok: false,
        error: `Participant limit (${maxLimit}) exceeds ${venueRecord.venue_name} capacity (${venueRecord.max_capacity}).`,
      };
    }
    if (!isWithinVenueOperatingWindow(startMins, endMins, venueRecord)) {
      return {
        ok: false,
        error: 'Event schedule is outside allowed facility operating hours.',
      };
    }
    resolvedVenueId = venueId;
  }

  return {
    ok: true,
    cleanEvent: {
      event_id: eventId,
      title,
      description: cleanDescription,
      school_year: schoolYear,
      semester,
      modality,
      audience_scope: audienceScope,
      requirement_type: requirementType,
      required_year_level: cleanRequiredYearLevel,
      max_registration_limit: maxLimit,
      is_paid_event: isPaidEvent,
      registration_fee: isPaidEvent ? cleanFee : 0,
      registration_deadline: regDeadline,
      letter_of_intent_url: letterOfIntentUrl,
      event_status: 'Unpublished',
      registration_status: 'Not Yet Open',
      evaluation_unlocked: Boolean(ev.evaluation_unlocked),
    },
    cleanFacilityRequest: {
      venue_id: resolvedVenueId, // NULL for Online events
      event_date: eventDate,
      start_time: startTime,
      end_time: endTime,
      clearance_status: 'Pending',
    },
  };
}

// [HELPER] Validates passwords: at least 8 chars, at least 1 number, and at least 1 special character.
function validateStrongPassword(password = '') {
  const pwd = String(password || '');
  if (pwd.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (!/[A-Za-z]/.test(pwd)) {
    return 'Password must contain at least one letter.';
  }
  if (!/\d/.test(pwd)) {
    return 'Password must contain at least one number.';
  }
  if (!/[^A-Za-z0-9]/.test(pwd)) {
    return 'Password must contain at least one special character.';
  }
  return null;
}

function resolveResetPasswordRedirect(payload = {}, env = null) {
  if (typeof payload?.redirectTo === 'string' && payload.redirectTo.trim()) {
    return payload.redirectTo.trim();
  }

  if (
    typeof env?.PASSWORD_RESET_REDIRECT_URL === 'string' &&
    env.PASSWORD_RESET_REDIRECT_URL.trim()
  ) {
    return env.PASSWORD_RESET_REDIRECT_URL.trim();
  }

  const rawBase =
    (typeof payload?.origin === 'string' && payload.origin.trim()) ||
    (typeof env?.APP_URL === 'string' && env.APP_URL.trim()) ||
    '';

  if (rawBase) {
    const cleanBase = rawBase.replace(/\/+$/, '');
    return cleanBase.endsWith('/reset-password')
      ? cleanBase
      : `${cleanBase}/reset-password`;
  }

  return undefined;
}

// [HELPER] Creates a non-ISSO campus account via ISSO Admin API and logs the audit trail.
async function createIssoAccount(
  dbClient,
  actorUser,
  payload,
  _ipAddress = null,
  env = null
) {
  const dwccIdNumber = String(
    payload?.dwcc_id_number ?? payload?.dwccId ?? ''
  ).trim();
  const fullname = String(
    payload?.fullname ?? payload?.fullName ?? ''
  ).trim();
  const email = normalizeEmailValue(payload?.email || '');
  const roleId = Number(payload?.role_id);
  const rawDeptId =
    payload?.department_id === null ||
    payload?.department_id === undefined ||
    payload?.department_id === ''
      ? null
      : Number(payload.department_id);
  const departmentId =
    rawDeptId !== null && Number.isFinite(rawDeptId) && rawDeptId > 0
      ? rawDeptId
      : null;

  const rawAccountStatus = String(payload?.account_status || 'Active').trim();
  const accountStatus = ALLOWED_USER_ACCOUNT_STATUSES.has(rawAccountStatus)
    ? rawAccountStatus
    : 'Active';
  const rfidTagUid = payload?.rfid_tag_uid
    ? String(payload.rfid_tag_uid).trim()
    : null;
  const rawPassword =
    typeof payload?.password === 'string' ? payload.password : '';

  if (!dwccIdNumber || !fullname || !email || !roleId) {
    return jsonResponse(
      { error: 'ID, full name, email, and role are required.' },
      400
    );
  }

  if (!email.endsWith('@dwcc.edu.ph')) {
    return jsonResponse(
      {
        error:
          'Account creation requires an official @dwcc.edu.ph email address.',
      },
      400
    );
  }

  const safeDwccId = sanitizeFilterValue(dwccIdNumber);
  const safeEmailFilter = sanitizeFilterValue(email);
  if (!safeDwccId || !safeEmailFilter) {
    return jsonResponse({ error: 'Invalid DWCC ID or email format.' }, 400);
  }

  if (rawPassword.trim()) {
    const pwdError = validateStrongPassword(rawPassword);
    if (pwdError) {
      return jsonResponse({ error: pwdError }, 400);
    }
  }

  const { data: roleRow, error: roleErr } = await dbClient
    .from('roles')
    .select('role_id, role_name')
    .eq('role_id', roleId)
    .maybeSingle();

  if (roleErr) throw roleErr;
  if (!roleRow) {
    return jsonResponse({ error: 'Selected role does not exist.' }, 400);
  }

  const normalizedRole = String(roleRow.role_name || '')
    .trim()
    .toLowerCase();
  if (
    normalizedRole === 'isso' ||
    normalizedRole === 'admin' ||
    normalizedRole === 'system admin' ||
    normalizedRole === 'super admin' ||
    normalizedRole.includes('isso')
  ) {
    return jsonResponse(
      { error: 'Cannot create another ISSO System Admin account.' },
      400
    );
  }

  // For Student accounts, verify active masterlist enrollment in the selected department
  // and confirm ID number, full name, and email match the masterlist entry.
  let matchedStudentEntry = null;
  const isStudentRole = normalizedRole.includes('student');

  if (isStudentRole) {
    if (!departmentId) {
      return jsonResponse(
        {
          error:
            'Department is required to verify a student account against the active department masterlist.',
        },
        400
      );
    }

    const { data: entries, error: entryErr } = await dbClient
      .from('masterlist_entries')
      .select(
        'entry_id, masterlist_id, dwcc_id_number, full_name, email, verification_status'
      )
      .ilike('dwcc_id_number', safeDwccId);

    if (entryErr) {
      return jsonResponse(
        { error: `Failed to verify masterlist record: ${entryErr.message}` },
        500
      );
    }

    if (!entries || entries.length === 0) {
      return jsonResponse(
        {
          error:
            'DWCC ID was not found in any student masterlist. Add or import the student into the active department masterlist first.',
        },
        400
      );
    }

    const masterlistIds = Array.from(
      new Set(entries.map((e) => e.masterlist_id).filter(Boolean))
    );

    const { data: activeDeptLists, error: listErr } = await dbClient
      .from('masterlists')
      .select('masterlist_id, department_id, is_active, uploaded_at')
      .in('masterlist_id', masterlistIds)
      .eq('department_id', departmentId)
      .eq('is_active', true)
      .order('uploaded_at', { ascending: false });

    if (listErr) {
      return jsonResponse(
        {
          error: `Failed to verify active department masterlist: ${listErr.message}`,
        },
        500
      );
    }

    const activeDeptListIds = new Set(
      (activeDeptLists || []).map((m) => Number(m.masterlist_id))
    );

    const deptActiveEntries = entries.filter((e) =>
      activeDeptListIds.has(Number(e.masterlist_id))
    );

    if (deptActiveEntries.length === 0) {
      return jsonResponse(
        {
          error:
            'DWCC ID is not on an active masterlist for the selected department.',
        },
        400
      );
    }

    const idMatchedEntries = deptActiveEntries.filter(
      (e) =>
        String(e.dwcc_id_number || '')
          .trim()
          .toLowerCase() === dwccIdNumber.toLowerCase()
    );

    if (idMatchedEntries.length === 0) {
      return jsonResponse(
        {
          error:
            'DWCC ID number does not match the active department masterlist entry.',
        },
        400
      );
    }

    const inputNameNorm = normalizePersonName(fullname);
    const nameMatchedEntries = idMatchedEntries.filter(
      (e) => normalizePersonName(e.full_name) === inputNameNorm
    );

    if (nameMatchedEntries.length === 0) {
      return jsonResponse(
        {
          error:
            'Full name does not match the active department masterlist record for this DWCC ID.',
        },
        400
      );
    }

    const emailMatchedEntries = nameMatchedEntries.filter((e) => {
      const entryEmail = normalizeEmailValue(e.email || '');
      return !entryEmail || entryEmail === email;
    });

    if (emailMatchedEntries.length === 0) {
      return jsonResponse(
        {
          error:
            'Email address does not match the email recorded on the active department masterlist.',
        },
        400
      );
    }

    matchedStudentEntry = emailMatchedEntries[0];
  }

  // Check for existing user records by DWCC ID or email
  const { data: existingUsers, error: existingUsersErr } = await dbClient
    .from('users')
    .select(
      'user_id, dwcc_id_number, email, fullname, account_status, department_id'
    )
    .or(`dwcc_id_number.ilike.${safeDwccId},email.ilike.${safeEmailFilter}`);

  if (existingUsersErr) {
    return jsonResponse(
      {
        error: `Failed to check existing user accounts: ${existingUsersErr.message}`,
      },
      500
    );
  }

  if (existingUsers && existingUsers.length > 0) {
    return jsonResponse(
      {
        error:
          'An account with this DWCC ID or @dwcc.edu.ph email already exists.',
        code: 'ACCOUNT_ALREADY_EXISTS',
      },
      409
    );
  }

  // Always create a Supabase Auth user so auth_user_id is populated and recovery links work
  const authPasswordToUse = rawPassword.trim()
    ? rawPassword
    : `${crypto.randomUUID()}!Aa1`;

  const { data: authCreated, error: authCreateErr } =
    await dbClient.auth.admin.createUser({
      email,
      password: authPasswordToUse,
      email_confirm: true,
      user_metadata: {
        dwcc_id_number: dwccIdNumber,
        fullname,
        department_id: departmentId,
        role_id: roleId,
      },
    });

  if (authCreateErr) {
    return jsonResponse({ error: authCreateErr.message }, 400);
  }

  const authUserId = authCreated?.user?.id || null;

  const { data: insertedUser, error: insertErr } = await dbClient
    .from('users')
    .upsert(
      {
        auth_user_id: authUserId,
        dwcc_id_number: dwccIdNumber,
        fullname,
        email,
        department_id: departmentId,
        role_id: roleId,
        account_status: accountStatus,
        rfid_tag_uid: rfidTagUid,
      },
      { onConflict: 'auth_user_id' }
    )
    .select(
      'user_id, auth_user_id, dwcc_id_number, fullname, email, role_id, department_id, account_status, rfid_tag_uid'
    )
    .single();

  if (insertErr) {
    if (authUserId) {
      await dbClient.auth.admin.deleteUser(authUserId).catch(() => null);
    }
    throw insertErr;
  }

  if (matchedStudentEntry?.entry_id) {
    const updateFields = { verification_status: 'Matched' };
    if (!normalizeEmailValue(matchedStudentEntry.email || '')) {
      updateFields.email = email;
    }
    const { error: mlUpdateErr } = await dbClient
      .from('masterlist_entries')
      .update(updateFields)
      .eq('entry_id', matchedStudentEntry.entry_id);

    if (mlUpdateErr) {
      await dbClient
        .from('users')
        .delete()
        .eq('user_id', insertedUser.user_id)
        .catch(() => null);
      if (authUserId) {
        await dbClient.auth.admin.deleteUser(authUserId).catch(() => null);
      }
      throw mlUpdateErr;
    }
  }

  const isTargetRoleForPasswordPrompt =
    !isIssoSuperAdmin(roleRow.role_name) &&
    (normalizedRole.includes('adviser') ||
      normalizedRole.includes('advisor') ||
      normalizedRole.includes('officer') ||
      normalizedRole.includes('student'));

  let passwordPromptEmailSent = false;
  let passwordPromptEmailError = null;

  if (authUserId && isTargetRoleForPasswordPrompt) {
    const mailResult = await sendPasswordRecoveryViaGmail(dbClient, {
      email,
      fullname,
      redirectTo: resolveResetPasswordRedirect(payload, env),
      isNewAccount: true,
    });
    passwordPromptEmailSent = mailResult.sent;
    passwordPromptEmailError = mailResult.error;
  }

  await dbClient.from('audit_logs').insert({
    user_id: actorUser?.user_id ?? null,
    action_performed:
      `ISSO_ACCOUNT_CREATED|${insertedUser.user_id}|${dwccIdNumber}|${email}|PWD_${
        rawPassword.trim() ? 'SET' : 'TEMP_GENERATED'
      }|MAIL_${passwordPromptEmailSent ? 'SENT' : 'SKIPPED_OR_FAILED'}`.slice(
        0,
        255
      ),
    logged_at: new Date().toISOString(),
  });

  return jsonResponse({
    data: {
      ...insertedUser,
      password_prompt_email_sent: passwordPromptEmailSent,
      password_prompt_email_error: passwordPromptEmailError,
    },
  });
}

// [HELPER] Updates a campus account (self-edit or other account) and syncs password/email/status in Auth.
async function updateIssoAccount(dbClient, actorUser, payload) {
  const targetUserId = Number(payload?.user_id ?? payload?.userId ?? 0);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return jsonResponse({ error: 'user_id is required.' }, 400);
  }

  const { data: existingUser, error: fetchErr } = await dbClient
    .from('users')
    .select(
      `
      user_id,
      auth_user_id,
      dwcc_id_number,
      fullname,
      email,
      role_id,
      department_id,
      account_status,
      rfid_tag_uid,
      inactivated_at,
      closed_at,
      roles:role_id (
        role_name
      )
      `
    )
    .eq('user_id', targetUserId)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!existingUser) {
    return jsonResponse({ error: 'Target account not found.' }, 404);
  }

  const isSelfEdit = Number(actorUser?.user_id) === Number(existingUser.user_id);
  const fullname = String(payload?.fullname ?? '').trim();
  const email = String(payload?.email ?? '')
    .trim()
    .toLowerCase();
  const rawPassword =
    typeof payload?.password === 'string' ? payload.password : '';

  if (!fullname || !email) {
    return jsonResponse(
      { error: 'Full name and email are required.' },
      400
    );
  }

  if (rawPassword) {
    const pwdError = validateStrongPassword(rawPassword);
    if (pwdError) {
      return jsonResponse({ error: pwdError }, 400);
    }
    if (!existingUser.auth_user_id) {
      return jsonResponse(
        {
          error:
            'This account does not have a linked Supabase Auth user yet, so its password cannot be updated automatically.',
        },
        400
      );
    }
  }

  const dwccIdNumber = isSelfEdit
    ? existingUser.dwcc_id_number
    : String(
        payload?.dwcc_id_number ?? existingUser.dwcc_id_number ?? ''
      ).trim();
  const roleId = isSelfEdit
    ? Number(existingUser.role_id)
    : Number(payload?.role_id ?? existingUser.role_id);
  const departmentId = isSelfEdit
    ? existingUser.department_id
    : payload?.department_id === null ||
        payload?.department_id === undefined ||
        payload?.department_id === ''
      ? null
      : Number(payload.department_id);

  const validStatuses =
    ALLOWED_USER_ACCOUNT_STATUSES instanceof Set
      ? new Set([...ALLOWED_USER_ACCOUNT_STATUSES, 'Closed'])
      : new Set(['Active', 'Inactive', 'Pending', 'Closed']);

  const requestedStatus = String(payload?.account_status || '').trim();
  const accountStatus = isSelfEdit
    ? existingUser.account_status
    : validStatuses.has(requestedStatus)
      ? requestedStatus
      : existingUser.account_status || 'Active';

  if (!isSelfEdit && (!dwccIdNumber || !roleId)) {
    return jsonResponse({ error: 'ID and role are required.' }, 400);
  }

  // Block closing or deactivating Officer, Adviser, or Admin accounts with active/ongoing events
  const statusChanged = accountStatus !== existingUser.account_status;
  if (
    !isSelfEdit &&
    statusChanged &&
    (accountStatus === 'Inactive' || accountStatus === 'Closed')
  ) {
    const currentRoleName = Array.isArray(existingUser.roles)
      ? existingUser.roles[0]?.role_name
      : existingUser.roles?.role_name;
    const normalizedRole = String(currentRoleName || '')
      .trim()
      .toLowerCase();

    const isOfficer = normalizedRole.includes('officer');
    const isAdviser =
      normalizedRole.includes('adviser') || normalizedRole.includes('advisor');
    const isAdmin = normalizedRole.includes('admin');

    if (isOfficer || isAdviser || isAdmin) {
      const ACTIVE_EVENT_STATUSES = [
        'Pending',
        'Approved',
        'Published',
        'Ongoing',
        'Active',
      ];
      const filters = [];

      if (isOfficer) {
        filters.push(`created_by_officer_id.eq.${Number(existingUser.user_id)}`);
      }
      if (isAdviser && existingUser.department_id) {
        filters.push(
          `organizing_department_id.eq.${Number(existingUser.department_id)}`
        );
      }
      if (isAdmin) {
        filters.push(`approved_by_admin_id.eq.${Number(existingUser.user_id)}`);
      }

      if (filters.length > 0) {
        let eventsQuery = dbClient
          .from('events')
          .select('event_id, title, event_status')
          .in('event_status', ACTIVE_EVENT_STATUSES);

        if (filters.length === 1) {
          const [col, val] = filters[0].split('.eq.');
          eventsQuery = eventsQuery.eq(col, Number(val));
        } else {
          eventsQuery = eventsQuery.or(filters.join(','));
        }

        const { data: activeEvents, error: eventsErr } = await eventsQuery;
        if (eventsErr) throw eventsErr;

        if (activeEvents && activeEvents.length > 0) {
          const sampleList = activeEvents
            .slice(0, 3)
            .map((ev) => `${ev.title || ev.event_id} (${ev.event_status})`)
            .join(', ');

          const actionLabel = accountStatus === 'Closed' ? 'close' : 'deactivate';
          return jsonResponse(
            {
              error: `Cannot ${actionLabel} this account while there ${
                activeEvents.length === 1
                  ? 'is an active event'
                  : `are ${activeEvents.length} active events`
              }: ${sampleList}. Complete, reject, or cancel them first.`,
            },
            400
          );
        }
      }
    }
  }

  const nowIso = new Date().toISOString();
  const inactivatedAt =
    accountStatus === 'Inactive'
      ? existingUser.inactivated_at || nowIso
      : accountStatus === 'Closed'
        ? existingUser.inactivated_at || null
        : null;
  const closedAt =
    accountStatus === 'Closed' ? existingUser.closed_at || nowIso : null;

  const rfidTagUid = isSelfEdit
    ? existingUser.rfid_tag_uid
    : payload?.rfid_tag_uid
      ? String(payload.rfid_tag_uid).trim()
      : null;

  if (existingUser.auth_user_id) {
    const authUpdatePayload = {
      email,
      email_confirm: true,
      user_metadata: {
        dwcc_id_number: dwccIdNumber,
        fullname,
        department_id: departmentId,
        role_id: roleId,
      },
    };

    if (rawPassword) {
      authUpdatePayload.password = rawPassword;
    }

    if (!isSelfEdit && statusChanged) {
      if (accountStatus === 'Closed') {
        authUpdatePayload.ban_duration = 'none';
      } else if (existingUser.account_status === 'Closed') {
        authUpdatePayload.ban_duration = 'none';
      }
    }

    const { error: authUpdateErr } =
      await dbClient.auth.admin.updateUserById(
        existingUser.auth_user_id,
        authUpdatePayload
      );

    if (authUpdateErr) {
      return jsonResponse({ error: authUpdateErr.message }, 400);
    }
  }

  const { data: updatedUser, error: updateErr } = await dbClient
    .from('users')
    .update({
      dwcc_id_number: dwccIdNumber,
      fullname,
      email,
      role_id: roleId,
      department_id: departmentId,
      account_status: accountStatus,
      inactivated_at: inactivatedAt,
      closed_at: closedAt,
      rfid_tag_uid: rfidTagUid,
    })
    .eq('user_id', targetUserId)
    .select(
      'user_id, auth_user_id, dwcc_id_number, fullname, email, role_id, department_id, account_status, rfid_tag_uid, inactivated_at, closed_at'
    )
    .single();

  if (updateErr) throw updateErr;

  const actionCode = rawPassword
    ? 'ISSO_ACCOUNT_PASSWORD_RESET'
    : statusChanged && accountStatus === 'Closed'
      ? 'ISSO_ACCOUNT_CLOSED'
      : 'ISSO_ACCOUNT_UPDATED';

  await dbClient.from('audit_logs').insert({
    user_id: actorUser?.user_id ?? null,
    action_performed:
      `${actionCode}|${targetUserId}|${dwccIdNumber}|${
        isSelfEdit ? 'SELF' : 'ADMIN_ASSISTED'
      }|PWD_${rawPassword ? 'UPDATED' : 'UNCHANGED'}`.slice(0, 255),
    logged_at: nowIso,
  });

  return jsonResponse({ data: updatedUser });
}

async function deleteIssoAccount(dbClient, actorUser, payload = {}, env = null) {
  const targetUserId = Number(payload?.user_id ?? payload?.userId);

  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return jsonResponse({ error: 'Valid user_id is required.' }, 400);
  }

  if (Number(actorUser?.user_id) === targetUserId) {
    return jsonResponse(
      { error: 'You cannot delete your own active ISSO account.' },
      400
    );
  }

  const adminClient = resolveSupabaseAdminClient(dbClient, env);

  const { data: targetUser, error: lookupErr } = await adminClient
    .from('users')
    .select(
      'user_id, auth_user_id, dwcc_id_number, fullname, email, role_id, department_id, account_status, rfid_tag_uid, school_year, inactivated_at, closed_at, roles(role_name)'
    )
    .eq('user_id', targetUserId)
    .maybeSingle();

  if (lookupErr) throw lookupErr;
  if (!targetUser) {
    return jsonResponse({ error: 'Account not found.' }, 404);
  }

  const roleObj = Array.isArray(targetUser.roles)
    ? targetUser.roles[0]
    : targetUser.roles;

  if (isIssoSuperAdmin(roleObj?.role_name)) {
    return jsonResponse(
      { error: 'Cannot delete an ISSO Super Admin account.' },
      403
    );
  }

  const resolvedAuthUserId =
    targetUser.auth_user_id ||
    (await findAuthUserIdByEmail(adminClient, targetUser.email));

  // Delete the public.users profile row first so foreign-key blocks fail safely before removing Auth
  const { error: deleteUserErr } = await adminClient
    .from('users')
    .delete()
    .eq('user_id', targetUserId);

  if (deleteUserErr) {
    if (deleteUserErr.code === '23503') {
      return jsonResponse(
        {
          error:
            'Cannot delete this account because it is referenced by existing campus records. Close (set Inactive) the account instead.',
        },
        409
      );
    }
    throw deleteUserErr;
  }

  // Delete the user from Supabase Auth so they can no longer sign in or exist in Auth
  let authDeleted = false;
  if (resolvedAuthUserId) {
    if (!adminClient?.auth?.admin?.deleteUser) {
      return jsonResponse(
        {
          error:
            'Profile deleted, but Supabase Auth admin client is unavailable. Verify SUPABASE_SERVICE_ROLE_KEY in Worker secrets.',
        },
        500
      );
    }

    const { error: authErr } = await adminClient.auth.admin.deleteUser(
      resolvedAuthUserId
    );

    const isAlreadyMissing =
      authErr && /user not found/i.test(String(authErr.message || ''));

    if (authErr && !isAlreadyMissing) {
      // Restore the public.users row if Auth deletion fails so database & Auth stay consistent
      await adminClient.from('users').insert({
        user_id: targetUser.user_id,
        auth_user_id: resolvedAuthUserId,
        dwcc_id_number: targetUser.dwcc_id_number,
        fullname: targetUser.fullname,
        email: targetUser.email,
        role_id: targetUser.role_id,
        department_id: targetUser.department_id ?? null,
        account_status: targetUser.account_status || 'Active',
        rfid_tag_uid: targetUser.rfid_tag_uid ?? null,
        school_year: targetUser.school_year ?? null,
        inactivated_at: targetUser.inactivated_at ?? null,
        closed_at: targetUser.closed_at ?? null,
      });

      return jsonResponse(
        {
          error: `Failed to delete user from Supabase Auth: ${authErr.message}`,
        },
        500
      );
    }

    authDeleted = true;
  }

  const nowIso = new Date().toISOString();
  await adminClient.from('audit_logs').insert({
    user_id: actorUser?.user_id ?? null,
    action_performed:
      `ISSO_ACCOUNT_DELETED|${targetUserId}|${targetUser.dwcc_id_number || ''}|${
        targetUser.email || ''
      }|AUTH_${authDeleted ? 'DELETED' : 'NONE'}`.slice(0, 255),
    logged_at: nowIso,
  });

  return jsonResponse({
    data: {
      deleted_user_id: targetUserId,
      auth_user_id: resolvedAuthUserId,
      auth_deleted: authDeleted,
    },
  });
}

function resolveSupabaseAdminClient(dbClient, env = null) {
  const supabaseUrl = env?.SUPABASE_URL || env?.VITE_SUPABASE_URL;
  const serviceRoleKey = env?.SUPABASE_SERVICE_ROLE_KEY;

  if (supabaseUrl && serviceRoleKey && typeof createClient === 'function') {
    return createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  return dbClient;
}

async function findAuthUserIdByEmail(adminClient, email = '') {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !adminClient?.auth?.admin?.listUsers) {
    return null;
  }

  let page = 1;
  const perPage = 200;

  while (page <= 10) {
    const { data, error } = await adminClient.auth.admin.listUsers({
      page,
      perPage,
    });
    if (error || !data?.users?.length) break;

    const matched = data.users.find(
      (u) => String(u?.email || '').trim().toLowerCase() === normalizedEmail
    );
    if (matched?.id) {
      return matched.id;
    }

    if (data.users.length < perPage) break;
    page += 1;
  }

  return null;
}

// [HELPER] Creates a new campus department via ISSO Admin API and logs the audit trail.
async function createIssoDepartment(dbClient, actorUser, payload) {
  const departmentCode = String(
    payload?.department_code ?? payload?.departmentCode ?? ''
  )
    .trim()
    .toUpperCase();
  const departmentName = String(
    payload?.department_name ?? payload?.departmentName ?? ''
  ).trim();
  const rawMaxYear =
    payload?.max_year_level ?? payload?.maxYearLevel ?? 4;
  const maxYearLevel = Number(rawMaxYear);

  if (!departmentCode || !departmentName) {
    return jsonResponse(
      { error: 'Department code and department name are required.' },
      400
    );
  }

  if (!Number.isInteger(maxYearLevel) || maxYearLevel < 1 || maxYearLevel > 6) {
    return jsonResponse(
      { error: 'Max year level must be an integer between 1 and 6.' },
      400
    );
  }

  const { data: existingDept, error: lookupErr } = await dbClient
    .from('departments')
    .select('department_id, department_code, department_name, max_year_level')
    .ilike('department_code', departmentCode)
    .maybeSingle();

  if (lookupErr) throw lookupErr;
  if (existingDept) {
    return jsonResponse(
      { error: `Department code "${departmentCode}" already exists.` },
      409
    );
  }

  const { data: insertedDept, error: insertErr } = await dbClient
    .from('departments')
    .insert({
      department_code: departmentCode,
      department_name: departmentName,
      max_year_level: maxYearLevel,
    })
    .select(
      'department_id, department_code, department_name, max_year_level, created_at'
    )
    .single();

  if (insertErr) throw insertErr;

  await dbClient.from('audit_logs').insert({
    user_id: actorUser?.user_id ?? null,
    action_performed:
      `ISSO_DEPARTMENT_CREATED|${insertedDept.department_id}|${departmentCode}|${departmentName}|MAX_YR:${maxYearLevel}`.slice(
        0,
        255
      ),
    logged_at: new Date().toISOString(),
  });

  return jsonResponse({ data: insertedDept });
}

async function updateIssoDepartment(dbClient, actorUser, payload) {
  const departmentId = Number(
    payload?.department_id ?? payload?.departmentId ?? 0
  );
  const departmentCode = String(
    payload?.department_code ?? payload?.departmentCode ?? ''
  )
    .trim()
    .toUpperCase();
  const departmentName = String(
    payload?.department_name ?? payload?.departmentName ?? ''
  ).trim();
  const rawMaxYear =
    payload?.max_year_level ?? payload?.maxYearLevel ?? 4;
  const maxYearLevel = Number(rawMaxYear);

  if (!Number.isInteger(departmentId) || departmentId <= 0) {
    return jsonResponse({ error: 'Valid department_id is required.' }, 400);
  }

  if (!departmentCode || !departmentName) {
    return jsonResponse(
      { error: 'Department code and department name are required.' },
      400
    );
  }

  if (!Number.isInteger(maxYearLevel) || maxYearLevel < 1 || maxYearLevel > 6) {
    return jsonResponse(
      { error: 'Max year level must be an integer between 1 and 6.' },
      400
    );
  }

  const { data: duplicateDept, error: lookupErr } = await dbClient
    .from('departments')
    .select('department_id')
    .ilike('department_code', departmentCode)
    .neq('department_id', departmentId)
    .maybeSingle();

  if (lookupErr) throw lookupErr;
  if (duplicateDept) {
    return jsonResponse(
      { error: `Department code "${departmentCode}" already exists.` },
      409
    );
  }

  const { data: updatedDept, error: updateErr } = await dbClient
    .from('departments')
    .update({
      department_code: departmentCode,
      department_name: departmentName,
      max_year_level: maxYearLevel,
    })
    .eq('department_id', departmentId)
    .select(
      'department_id, department_code, department_name, max_year_level, created_at'
    )
    .single();

  if (updateErr) throw updateErr;

  await dbClient.from('audit_logs').insert({
    user_id: actorUser?.user_id ?? null,
    action_performed:
      `ISSO_DEPARTMENT_UPDATED|${departmentId}|${departmentCode}|${departmentName}|MAX_YR:${maxYearLevel}`.slice(
        0,
        255
      ),
    logged_at: new Date().toISOString(),
  });

  return jsonResponse({ data: updatedDept });
}

async function deleteIssoDepartment(dbClient, actorUser, payload) {
  const departmentId = Number(
    payload?.department_id ?? payload?.departmentId ?? 0
  );

  if (!Number.isInteger(departmentId) || departmentId <= 0) {
    return jsonResponse({ error: 'Valid department_id is required.' }, 400);
  }

  const { data: targetDept, error: fetchErr } = await dbClient
    .from('departments')
    .select('department_id, department_code, department_name')
    .eq('department_id', departmentId)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!targetDept) {
    return jsonResponse({ error: 'Department not found.' }, 404);
  }

  const { count: assignedUsersCount, error: countErr } = await dbClient
    .from('users')
    .select('user_id', { count: 'exact', head: true })
    .eq('department_id', departmentId);

  if (countErr) throw countErr;

  if ((assignedUsersCount ?? 0) > 0) {
    return jsonResponse(
      {
        error: `Cannot delete department because ${assignedUsersCount} user account(s) are still assigned to it.`,
      },
      409
    );
  }

  const { error: deleteErr } = await dbClient
    .from('departments')
    .delete()
    .eq('department_id', departmentId);

  if (deleteErr) {
    const isForeignKeyErr =
      deleteErr.code === '23503' ||
      String(deleteErr.message || '')
        .toLowerCase()
        .includes('foreign key');

    return jsonResponse(
      {
        error: isForeignKeyErr
          ? 'Cannot delete department because existing events, masterlists, or records still reference it.'
          : `Failed to delete department: ${deleteErr.message}`,
      },
      isForeignKeyErr ? 409 : 500
    );
  }

  await dbClient.from('audit_logs').insert({
    user_id: actorUser?.user_id ?? null,
    action_performed:
      `ISSO_DEPARTMENT_DELETED|${departmentId}|${targetDept.department_code}|${targetDept.department_name}`.slice(
        0,
        255
      ),
    logged_at: new Date().toISOString(),
  });

  return jsonResponse({
    data: { deleted: true, department_id: departmentId },
  });
}

async function sendPasswordRecoveryViaGmail(
  dbClient,
  { email, fullname, redirectTo, isNewAccount = false }
) {
  const { data: linkData, error: linkErr } =
    await dbClient.auth.admin.generateLink({
      type: 'recovery',
      email,
      options: redirectTo ? { redirectTo } : undefined,
    });

  if (linkErr) {
    return { sent: false, error: linkErr.message };
  }

  const actionLink = linkData?.properties?.action_link;
  if (!actionLink) {
    return { sent: false, error: 'Failed to generate recovery link.' };
  }

  const { error: fnErr } = await dbClient.functions.invoke(
    'send-reset-password',
    {
      body: {
        recipientEmail: email,
        fullname,
        resetLink: actionLink,
        isNewAccount,
      },
    }
  );

  if (fnErr) {
    return { sent: false, error: fnErr.message };
  }

  return { sent: true, error: null };
}

const ALLOWED_ACADEMIC_SEMESTERS = new Set([
  '1st Semester',
  '2nd Semester',
]);

// [HELPER] Normalizes and validates a YYYY-YYYY school year with consecutive years.
function normalizeAcademicYearRange(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, '');

  const match = cleaned.match(/^(\d{4})-(\d{4})$/);
  if (!match) return null;

  const startYear = Number(match[1]);
  const endYear = Number(match[2]);
  if (startYear < 2000 || startYear > 2100 || endYear !== startYear + 1) {
    return null;
  }

  return `${startYear}-${endYear}`;
}

// [HELPER] Validates optional YYYY-MM-DD date values.
function isValidAcademicDate(val) {
  if (val === null || val === undefined || String(val).trim() === '') {
    return true;
  }
  const str = String(val).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const parsed = new Date(`${str}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime());
}


/**
- Ensures the caller is an authenticated adviser and resolves the department_id
- they are allowed to access. Any adviser belonging to `targetDeptId` can access
- all department data for that department.
 */
function resolveAdviserDepartmentScope(profile, payload, options = {}) {
  const { requireDeptId = true } = options;

  if (!hasAllowedRole(profile, ['department adviser'])) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Forbidden: Department Adviser access required.' },
        403
      ),
    };
  }

  const adviserDeptId = Number(profile?.department_id || 0);
  const requestedDeptId = Number(
    payload?.department_id ?? payload?.departmentId ?? 0
  );

  // If the adviser has an assigned department, they can only access that department's data
  if (adviserDeptId && requestedDeptId && requestedDeptId !== adviserDeptId) {
    return {
      ok: false,
      response: jsonResponse(
        {
          error:
            'Forbidden: Advisers can only access data for their own department.',
        },
        403
      ),
    };
  }

  const resolvedDeptId = adviserDeptId || requestedDeptId || 0;

  if (requireDeptId && !resolvedDeptId) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Adviser department is not assigned.' },
        400
      ),
    };
  }

  return {
    ok: true,
    deptId: resolvedDeptId,
    adviserDeptId,
  };
}

function generateSixDigitOtp() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

async function hashOtpValue(otp = '') {
  const bytes = new TextEncoder().encode(String(otp).trim());
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function issueAndSendSignUpOtp(
  dbClient,
  { email, dwccIdNumber = '', fullname = '' }
) {
  const cleanEmail = normalizeEmailValue(email);
  const otp = generateSixDigitOtp();
  const otpHash = await hashOtpValue(otp);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  await dbClient
    .from('signup_otps')
    .update({ used_at: new Date().toISOString() })
    .eq('email', cleanEmail)
    .is('used_at', null);

  const { error: insertErr } = await dbClient.from('signup_otps').insert({
    email: cleanEmail,
    dwcc_id_number: dwccIdNumber || null,
    otp_hash: otpHash,
    expires_at: expiresAt,
  });

  if (insertErr) {
    return { sent: false, error: `Failed to store OTP: ${insertErr.message}` };
  }

  const { error: fnErr } = await dbClient.functions.invoke('send-signup-otp', {
    body: {
      recipientEmail: cleanEmail,
      fullname: fullname || 'DWCC Student',
      otp,
      expiresInMinutes: 15,
    },
  });

  if (fnErr) {
    return { sent: false, error: `Failed to send OTP email: ${fnErr.message}` };
  }

  return { sent: true, error: null };
}

async function safeSelectTable(dbClient, table, selectCols, orderCol = null, ascending = false) {
  let query = dbClient.from(table).select(selectCols);
  if (orderCol) {
    query = query.order(orderCol, { ascending });
  }
  const { data, error } = await query;
  if (error) {
    console.warn(
      `[getIssoRetentionData] Skipped/failed table "${table}":`,
      error.message
    );
    return [];
  }
  return Array.isArray(data) ? data : [];
}

const VALID_REQUIREMENT_TYPES = new Set([
  'Optional',
  'Department Required',
  'Year Level Required',
]);

function normalizeRequirementFields(payloadEvent = {}, maxYearLevel = 4) {
  const rawType = String(payloadEvent?.requirement_type ?? 'Optional').trim();
  const requirementType = VALID_REQUIREMENT_TYPES.has(rawType)
    ? rawType
    : 'Optional';

  if (requirementType !== 'Year Level Required') {
    return {
      ok: true,
      requirement_type: requirementType,
      required_year_level: null,
    };
  }

  const ceiling =
    Number.isInteger(Number(maxYearLevel)) && Number(maxYearLevel) >= 1
      ? Number(maxYearLevel)
      : 4;

  const rawYear = payloadEvent?.required_year_level;
  const parsedYear =
    rawYear === '' || rawYear === null || rawYear === undefined
      ? NaN
      : Number(rawYear);

  if (!Number.isInteger(parsedYear) || parsedYear < 1 || parsedYear > ceiling) {
    return {
      ok: false,
      error: `Required year level must be an integer between 1 and ${ceiling} when Requirement Type is "Year Level Required".`,
    };
  }

  return {
    ok: true,
    requirement_type: requirementType,
    required_year_level: parsedYear,
  };
}

function extractYearLevelNumber(rawValue = '') {
  if (typeof rawValue === 'number' && Number.isInteger(rawValue) && rawValue >= 1) {
    return rawValue;
  }
  const match = String(rawValue || '').match(
    /\b([1-6])\b|[-–—\s]([1-6])[A-Za-z0-9]*$/
  );
  const raw = match?.[1] || match?.[2] || '';
  return raw ? Number(raw) : null;
}

function isRegistrationDeadlinePassed(deadlineValue, nowMs = Date.now()) {
  if (!deadlineValue) return false;
  const raw = String(deadlineValue).trim();
  const dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);

  if (dateOnlyMatch) {
    const [, y, m, d] = dateOnlyMatch.map(Number);
    const endOfLocalDayMs = new Date(
      y,
      m - 1,
      d,
      23,
      59,
      59,
      999
    ).getTime();
    return nowMs > endOfLocalDayMs;
  }

  const parsedMs = new Date(raw).getTime();
  return !Number.isNaN(parsedMs) && parsedMs < nowMs;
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

function calculatePesosFromPercentage(pct, bracket) {
  const cleanPct = Math.min(100, Math.max(0, Math.round(Number(pct) || 0)));
  if (cleanPct <= 0 || !bracket) return 0;

  const minPct = Number(bracket.min_percentage ?? bracket.minPct ?? 0);
  const maxPct = Number(bracket.max_percentage ?? bracket.maxPct ?? 0);
  const minAmt = Number(bracket.min_amount ?? bracket.minAmount ?? 0);
  const maxAmt = Number(bracket.max_amount ?? bracket.maxAmount ?? 0);

  if (maxPct <= minPct) return Math.round(minAmt);
  const ratio = (cleanPct - minPct) / (maxPct - minPct);
  return Math.round(minAmt + ratio * (maxAmt - minAmt));
}

async function reconcileEventAbsencesAndFines(
  dbClient,
  eventId,
  actorUserId = null
) {
  // 1. Load target event
  const { data: ev, error: evErr } = await dbClient
    .from('events')
    .select(
      'event_id, organizing_department_id, school_year, semester, audience_scope, event_status, requirement_type, required_year_level, fine_points'
    )
    .eq('event_id', eventId)
    .maybeSingle();

  if (evErr || !ev) {
    throw new Error(
      evErr?.message || 'Event not found for absence reconciliation.'
    );
  }

  const reqType = String(ev.requirement_type || 'Optional').trim();
  const departmentId = Number(ev.organizing_department_id);
  const cleanSY =
    typeof normalizeSchoolYear === 'function'
      ? normalizeSchoolYear(ev.school_year || '')
      : String(ev.school_year || '')
          .replace(/\s*[–—-]\s*/g, '-')
          .trim();
  const cleanSem = String(ev.semester || '').trim();

  if (
    reqType === 'Optional' ||
    !Number.isInteger(departmentId) ||
    departmentId <= 0 ||
    !cleanSY ||
    !cleanSem ||
    cleanSem.toLowerCase() === 'summer'
  ) {
    return {
      assessedCount: 0,
      clearedCount: 0,
      ledgersUpdated: 0,
    };
  }

  // 2. Load term settings, brackets, completed events, active masterlist entries, optional user links, attendance, and existing fines
  const [
    { data: activeSetting, error: settingErr },
    { data: resolvedBrackets, error: bracketErr },
    { data: termEventsRows, error: termEvErr },
    { data: activeMasterlists, error: mlErr },
    { data: deptUsers, error: usersErr },
    { data: attLogs, error: attErr },
    { data: existingEventFines, error: evFinesErr },
    { data: existingSemFines, error: semFinesErr },
  ] = await Promise.all([
    dbClient
      .from('semester_fine_settings')
      .select('departmental_event_points, institutional_event_points')
      .eq('department_id', departmentId)
      .eq('school_year', cleanSY)
      .eq('semester', cleanSem)
      .order('setting_id', { ascending: false })
      .limit(1)
      .maybeSingle(),
    dbClient
      .from('semester_fine_brackets')
      .select(
        'bracket_id, school_year, semester, min_percentage, max_percentage, sanction_type, min_amount, max_amount, in_kind_description, service_hours, written_pages, requires_pledge'
      )
      .eq('department_id', departmentId)
      .eq('school_year', cleanSY)
      .eq('semester', cleanSem)
      .order('sort_order', { ascending: true }),
    dbClient
      .from('events')
      .select(
        'event_id, school_year, semester, audience_scope, event_status, requirement_type, required_year_level, fine_points'
      )
      .eq('organizing_department_id', departmentId)
      .eq('event_status', 'Completed'),
    dbClient
      .from('masterlists')
      .select(
        'masterlist_id, school_year, semester, is_active, uploaded_at, masterlist_entries ( entry_id, dwcc_id_number, full_name, course_and_year, email )'
      )
      .eq('department_id', departmentId)
      .eq('is_active', true)
      .order('uploaded_at', { ascending: false }),
    dbClient
      .from('users')
      .select(
        'user_id, dwcc_id_number, email, account_status, roles:role_id ( role_name )'
      )
      .eq('department_id', departmentId)
      .neq('account_status', 'Inactive'),
    dbClient
      .from('attendance_logs')
      .select('event_id, student_id, dwcc_id_number'),
    dbClient
      .from('student_event_fines')
      .select(
        'event_fine_id, event_id, dwcc_id_number, student_id, points_assessed, assessment_status'
      )
      .eq('department_id', departmentId)
      .eq('school_year', cleanSY)
      .eq('semester', cleanSem),
    dbClient
      .from('student_semester_fines')
      .select(
        'ledger_id, dwcc_id_number, student_id, sanction_type, settlement_status, pledge_submitted'
      )
      .eq('department_id', departmentId)
      .eq('school_year', cleanSY)
      .eq('semester', cleanSem),
  ]);

  const queryErr =
    settingErr ||
    bracketErr ||
    termEvErr ||
    mlErr ||
    usersErr ||
    attErr ||
    evFinesErr ||
    semFinesErr;
  if (queryErr) {
    throw new Error(queryErr.message || 'Failed to load reconciliation data.');
  }

  const matchesTerm = (row = {}) => {
    const rowSem = String(row?.semester || '').trim();
    if (!rowSem || rowSem.toLowerCase() === 'summer') return false;
    const rowSY =
      typeof normalizeSchoolYear === 'function'
        ? normalizeSchoolYear(row?.school_year || '')
        : String(row?.school_year || '')
            .replace(/\s*[–—-]\s*/g, '-')
            .trim();
    return (
      rowSY === cleanSY && rowSem.toLowerCase() === cleanSem.toLowerCase()
    );
  };

  const getEventPoints = (eventItem) => {
    if (
      eventItem?.fine_points !== null &&
      eventItem?.fine_points !== undefined &&
      eventItem?.fine_points !== '' &&
      Number.isFinite(Number(eventItem.fine_points))
    ) {
      return Number(eventItem.fine_points);
    }
    const isInst = /campus|institutional|open to all/i.test(
      String(eventItem?.audience_scope || '')
    );
    return isInst
      ? Number(activeSetting?.institutional_event_points ?? 0)
      : Number(activeSetting?.departmental_event_points ?? 0);
  };

  const parseYear = (courseAndYear = '') => {
    const raw = String(courseAndYear || '').trim().toLowerCase();
    if (!raw) return 1;
    if (/\b(4|4th|fourth|iv)\b/.test(raw) || /[^0-9]4$/.test(raw)) return 4;
    if (/\b(3|3rd|third|iii)\b/.test(raw) || /[^0-9]3$/.test(raw)) return 3;
    if (/\b(2|2nd|second|ii)\b/.test(raw) || /[^0-9]2$/.test(raw)) return 2;
    return 1;
  };

  const normalizeLedgerSanctionType = (val = '') =>
    formatSanctionCombination(val);

  // Optional user lookup by dwcc_id_number or email (nullable if account not created yet)
  const userByDwccKey = new Map();
  const userByEmailKey = new Map();
  (deptUsers || []).forEach((u) => {
    const roleObj = Array.isArray(u?.roles) ? u.roles[0] : u?.roles;
    const roleName = String(roleObj?.role_name || '').trim().toLowerCase();
    const isNonStudent =
      roleName.includes('officer') ||
      roleName.includes('admin') ||
      roleName.includes('adviser') ||
      roleName.includes('faculty');
    if (isNonStudent) return;

    const dwccKey = String(u?.dwcc_id_number || '').trim().toLowerCase();
    const emailKey = String(u?.email || '').trim().toLowerCase();
    if (dwccKey && !userByDwccKey.has(dwccKey)) userByDwccKey.set(dwccKey, u);
    if (emailKey && !userByEmailKey.has(emailKey)) userByEmailKey.set(emailKey, u);
  });

  // Build unique student roster strictly from active masterlists (is_active = true) -> masterlist_entries
  const scopedActiveMasterlists = (activeMasterlists || []).filter((ml) =>
    matchesTerm(ml)
  );
  const rosterByDwccKey = new Map();

  scopedActiveMasterlists.forEach((ml) => {
    (ml?.masterlist_entries || []).forEach((entry) => {
      const dwccId = String(entry?.dwcc_id_number || '').trim();
      const dwccKey = dwccId.toLowerCase();
      if (!dwccKey || rosterByDwccKey.has(dwccKey)) return;

      const emailKey = String(entry?.email || '').trim().toLowerCase();
      const matchedUser =
        userByDwccKey.get(dwccKey) ||
        (emailKey ? userByEmailKey.get(emailKey) : null) ||
        null;

      rosterByDwccKey.set(dwccKey, {
        entry_id: entry?.entry_id ?? null,
        dwcc_id_number: dwccId,
        dwccKey,
        studentYear: parseYear(entry?.course_and_year),
        student_id: matchedUser?.user_id ? Number(matchedUser.user_id) : null,
      });
    });
  });

  const masterlistStudents = Array.from(rosterByDwccKey.values());

  // Include completed events for the term AND ensure the target event being closed is included
  const completedEventsMap = new Map();
  (termEventsRows || []).forEach((item) => {
    if (
      String(item?.approval_status || '').trim().toLowerCase() ===
        'completed' &&
      matchesTerm(item)
    ) {
      completedEventsMap.set(item.event_id, item);
    }
  });
  if (matchesTerm(ev)) {
    completedEventsMap.set(ev.event_id, {
      ...ev,
      approval_status: 'Completed',
    });
  }
  const scopedTermEvents = Array.from(completedEventsMap.values());

  // Index attendance by event_id and normalized dwcc_id_number (with student_id fallback)
  const attendedDwccIdsByEvent = new Map();
  const attendedStudentIdsByEvent = new Map();
  (attLogs || []).forEach((a) => {
    if (!attendedDwccIdsByEvent.has(a.event_id)) {
      attendedDwccIdsByEvent.set(a.event_id, new Set());
    }
    if (!attendedStudentIdsByEvent.has(a.event_id)) {
      attendedStudentIdsByEvent.set(a.event_id, new Set());
    }
    const dwccKey = String(a?.dwcc_id_number || '').trim().toLowerCase();
    if (dwccKey) {
      attendedDwccIdsByEvent.get(a.event_id).add(dwccKey);
    }
    if (a?.student_id != null) {
      attendedStudentIdsByEvent.get(a.event_id).add(Number(a.student_id));
    }
  });

  // Index existing event fines by `${event_id}:${dwcc_key}`
  const fineByEventAndDwcc = new Map();
  (existingEventFines || []).forEach((f) => {
    const dwccKey = String(f?.dwcc_id_number || '').trim().toLowerCase();
    if (!dwccKey) return;
    fineByEventAndDwcc.set(`${f.event_id}:${dwccKey}`, f);
  });

  // 3. Record absences for the target event into student_event_fines keyed by dwcc_id_number
  const targetEventPoints = getEventPoints(ev);
  const toInsertEventFines = [];
  const toDeleteEventFineIds = [];

  const evAttDwcc = attendedDwccIdsByEvent.get(eventId) || new Set();
  const evAttSid = attendedStudentIdsByEvent.get(eventId) || new Set();

  masterlistStudents.forEach((st) => {
    const { dwcc_id_number: dwccId, dwccKey, studentYear, student_id } = st;

    if (
      reqType === 'Year Level Required' &&
      Number(ev.required_year_level) !== studentYear
    ) {
      return;
    }

    const attended =
      evAttDwcc.has(dwccKey) ||
      (student_id != null && evAttSid.has(Number(student_id)));
    const existingFine = fineByEventAndDwcc.get(`${eventId}:${dwccKey}`);

    if (attended) {
      if (existingFine && existingFine.assessment_status === 'Assessed') {
        toDeleteEventFineIds.push(existingFine.event_fine_id);
        fineByEventAndDwcc.delete(`${eventId}:${dwccKey}`);
      }
      return;
    }

    if (!existingFine) {
      const newRecord = {
        event_id: eventId,
        dwcc_id_number: dwccId,
        student_id,
        department_id: departmentId,
        school_year: cleanSY,
        semester: cleanSem,
        points_assessed: targetEventPoints,
        assessment_status: 'Assessed',
        remarks: 'Automatically marked absent (no attendance log recorded).',
        assessed_by_officer_id: actorUserId,
      };
      toInsertEventFines.push(newRecord);
      fineByEventAndDwcc.set(`${eventId}:${dwccKey}`, newRecord);
    }
  });

  if (toDeleteEventFineIds.length > 0) {
    const { error: delErr } = await dbClient
      .from('student_event_fines')
      .delete()
      .in('event_fine_id', toDeleteEventFineIds);
    if (delErr) throw new Error(delErr.message);
  }
  if (toInsertEventFines.length > 0) {
    const { error: insErr } = await dbClient
      .from('student_event_fines')
      .insert(toInsertEventFines);
    if (insErr) throw new Error(insErr.message);
  }

  // 4. Upsert semester totals in student_semester_fines keyed by dwcc_id_number (independent of users table)
  const existingLedgerByDwcc = new Map();
  const existingLedgerByStudentId = new Map();
  (existingSemFines || []).forEach((row) => {
    const dwccKey = String(row?.dwcc_id_number || '').trim().toLowerCase();
    if (dwccKey && !existingLedgerByDwcc.has(dwccKey)) {
      existingLedgerByDwcc.set(dwccKey, row);
    }
    if (
      row?.student_id != null &&
      !existingLedgerByStudentId.has(Number(row.student_id))
    ) {
      existingLedgerByStudentId.set(Number(row.student_id), row);
    }
  });

  const nowIso = new Date().toISOString();
  const ledgerUpdates = [];
  const ledgerInserts = [];

  masterlistStudents.forEach((st) => {
    const { dwcc_id_number: dwccId, dwccKey, studentYear, student_id } = st;

    let totalRequiredPoints = 0;
    let missedPoints = 0;

    scopedTermEvents.forEach((item) => {
      const itemReq = String(item.requirement_type || 'Optional').trim();
      if (itemReq === 'Optional') return;
      if (
        itemReq === 'Year Level Required' &&
        Number(item.required_year_level) !== studentYear
      ) {
        return;
      }

      const pts = getEventPoints(item);
      totalRequiredPoints += pts;

      const override = fineByEventAndDwcc.get(`${item.event_id}:${dwccKey}`);
      const statusLower = String(
        override?.assessment_status || ''
      ).toLowerCase();

      if (statusLower === 'excused' || statusLower === 'waived') {
        return;
      }
      if (statusLower === 'assessed') {
        missedPoints += Number(override?.points_assessed ?? pts);
        return;
      }

      const itemAttDwcc = attendedDwccIdsByEvent.get(item.event_id) || new Set();
      const itemAttSid = attendedStudentIdsByEvent.get(item.event_id) || new Set();
      const attendedItem =
        itemAttDwcc.has(dwccKey) ||
        (student_id != null && itemAttSid.has(Number(student_id)));

      if (!attendedItem) {
        missedPoints += pts;
      }
    });

    const computed = computeStudentFineSummary({
      missedPoints,
      totalRequiredPoints,
      brackets: resolvedBrackets || [],
    });

    const cleanSanctionType = normalizeLedgerSanctionType(computed.sanction_type);
    const existingLedger =
      existingLedgerByDwcc.get(dwccKey) ||
      (student_id != null
        ? existingLedgerByStudentId.get(Number(student_id))
        : null) ||
      null;

    const nextSettlementStatus =
      computed.missed_points === 0
        ? 'Not Applicable'
        : existingLedger?.settlement_status === 'Settled'
        ? 'Settled'
        : 'Pending';

    const resolvedStudentId = existingLedger?.student_id ?? student_id ?? null;

    if (existingLedger?.ledger_id) {
      ledgerUpdates.push(
        dbClient
          .from('student_semester_fines')
          .update({
            dwcc_id_number: existingLedger.dwcc_id_number || dwccId,
            student_id: resolvedStudentId,
            total_required_points: computed.total_required_points,
            missed_points: computed.missed_points,
            percentage_score: computed.percentage_score,
            sanction_type: cleanSanctionType,
            fine_equivalent_amount: computed.fine_equivalent_amount,
            settlement_status: nextSettlementStatus,
            updated_at: nowIso,
          })
          .eq('ledger_id', existingLedger.ledger_id)
      );
    } else {
      ledgerInserts.push({
        dwcc_id_number: dwccId,
        student_id: resolvedStudentId,
        department_id: departmentId,
        school_year: cleanSY,
        semester: cleanSem,
        total_required_points: computed.total_required_points,
        missed_points: computed.missed_points,
        percentage_score: computed.percentage_score,
        sanction_type: cleanSanctionType,
        fine_equivalent_amount: computed.fine_equivalent_amount,
        pledge_submitted: false,
        settlement_status: nextSettlementStatus,
        updated_at: nowIso,
      });
    }
  });

  if (ledgerInserts.length > 0) {
    const { error: semInsErr } = await dbClient
      .from('student_semester_fines')
      .insert(ledgerInserts);
    if (semInsErr) throw new Error(semInsErr.message);
  }
  if (ledgerUpdates.length > 0) {
    const updateResults = await Promise.all(ledgerUpdates);
    const failedUpd = updateResults.find((r) => r?.error)?.error;
    if (failedUpd) throw new Error(failedUpd.message);
  }

  return {
    assessedCount: toInsertEventFines.length,
    clearedCount: toDeleteEventFineIds.length,
    ledgersUpdated: ledgerInserts.length + ledgerUpdates.length,
  };
}

// Helper: SHA-256 hash for OTP storage in signup_otps (works in Node & Cloudflare Workers)
async function hashOtpCode(code = '') {
  const clean = String(code).trim();
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(clean);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  const nodeCrypto = await import('node:crypto');
  return nodeCrypto.createHash('sha256').update(clean).digest('hex');
}

async function resolveOfficerScope(dbClient, profile) {
  const roleId = Number(profile?.role_id || 0);
  const roleName = String(
    profile?.roles?.role_name || profile?.role_name || ''
  ).toLowerCase();

  if (roleId !== 2 && !roleName.includes('officer')) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Forbidden: Department Officer access required.' },
        403
      ),
    };
  }

  const statusVal = String(
    profile?.account_status ?? profile?.status ?? ''
  )
    .trim()
    .toLowerCase();
  const isClosed =
    profile?.is_active === false ||
    ['closed', 'inactive', 'archived', 'disabled', 'ended'].includes(statusVal);

  if (isClosed) {
    return {
      ok: false,
      response: jsonResponse(
        {
          error:
            'Forbidden: This officer account is closed for the completed academic year. Historical records are available in the Adviser module.',
        },
        403
      ),
    };
  }

  const deptId = Number(profile?.department_id || 0);
  if (!deptId) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Forbidden: No department assigned to this officer account.' },
        403
      ),
    };
  }

  const { data: academicYears, error: ayErr } = await dbClient
    .from('academic_years')
    .select(
      'academic_year_id, school_year, active_semester, is_active, created_at, closed_at'
    )
    .order('created_at', { ascending: false });

  if (ayErr) {
    return {
      ok: false,
      response: jsonResponse({ error: ayErr.message }, 500),
    };
  }

  const ayList = academicYears ?? [];
  const normalizedProfileSY = String(profile?.school_year || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();

  let assignedAY = normalizedProfileSY
    ? ayList.find(
        (ay) => String(ay.school_year).trim() === normalizedProfileSY
      ) || {
        school_year: normalizedProfileSY,
        active_semester: '1st Semester',
      }
    : null;

  if (!assignedAY) {
    assignedAY = ayList.find((ay) => ay.is_active) || ayList[0] || null;
  }

  if (!assignedAY?.school_year) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Unable to determine assigned academic year for this officer.' },
        403
      ),
    };
  }

  return {
    ok: true,
    deptId,
    schoolYear: String(assignedAY.school_year).trim(),
    activeSemester:
      assignedAY.active_semester &&
      !String(assignedAY.active_semester).toLowerCase().includes('summer')
        ? assignedAY.active_semester
        : '1st Semester',
  };
}

function parseOfficerRating(r) {
  const raw = String(r?.answer_text ?? '').trim();
  const match = raw.match(/^([1-5])(?:\b|\s|-|$)/);
  if (match) return Number(match[1]);

  const lower = raw.toLowerCase();
  if (lower === 'strongly agree' || lower === 'excellent') return 5;
  if (lower === 'agree' || lower === 'very satisfactory') return 4;
  if (lower === 'neutral' || lower === 'satisfactory') return 3;
  if (lower === 'disagree' || lower === 'fair') return 2;
  if (lower === 'strongly disagree' || lower === 'poor') return 1;
  return NaN;
}

async function resolveRequiredStudentsCount(dbClient, ev, activeMasterlist) {
  const reqType = String(ev?.requirement_type || 'Optional').trim();
  if (reqType !== 'Department Required' && reqType !== 'Year Level Required') {
    return null;
  }

  const deptId = Number(ev?.organizing_department_id || 0);
  const reqYearLevel =
    ev?.required_year_level != null && ev?.required_year_level !== ''
      ? Number(ev.required_year_level)
      : null;

  // Adjust column names below if your masterlist uses `department_id` / `year_level`
  const matching = activeMasterlist.filter((row) => {
    const rowDeptId = Number(
      row?.department_id ?? row?.departments?.department_id ?? 0
    );
    if (deptId && rowDeptId !== deptId) return false;

    if (reqType === 'Year Level Required' && reqYearLevel) {
      const rowYear = Number(
        row?.year_level ?? row?.student_year_level ?? 0
      );
      return rowYear === reqYearLevel;
    }

    return true;
  });

  // Deduplicate by student_id / dwcc_id_number when present
  const uniqueKeys = new Set(
    matching.map(
      (row) =>
        String(row?.student_id ?? row?.user_id ?? row?.dwcc_id_number ?? '')
    ).filter(Boolean)
  );

  return uniqueKeys.size > 0 ? uniqueKeys.size : matching.length;
}

//--------------------------------
function extractYearLevelFromCourse(courseAndYear = '') {
  const raw = String(courseAndYear || '').trim();
  if (!raw) return null;
  const ordinalMatch = raw.match(/\b([1-6])(?:st|nd|rd|th)?\s*(?:year|yr)\b/i);
  if (ordinalMatch) return Number(ordinalMatch[1]);
  const codeMatch = raw.match(/(?:^|[\s\-_/])([1-6])(?=[A-Za-z\s\-_/]*$)/);
  if (codeMatch) return Number(codeMatch[1]);
  const anyDigit = raw.match(/\b([1-6])\b/);
  return anyDigit ? Number(anyDigit[1]) : null;
}

async function loadActiveMasterlistCohortEntries(dbClient, departmentId, schoolYear = '') {
  if (!dbClient || !departmentId) return [];

  let mlQuery = dbClient
    .from('masterlists')
    .select('masterlist_id, school_year, semester, is_active, uploaded_at')
    .eq('department_id', Number(departmentId))
    .eq('is_active', true)
    .order('uploaded_at', { ascending: false });

  const cleanSY = normalizeSchoolYear(schoolYear);
  if (cleanSY) {
    mlQuery = mlQuery.eq('school_year', cleanSY);
  }

  const { data: activeLists, error: mlErr } = await mlQuery;
  if (mlErr || !Array.isArray(activeLists) || activeLists.length === 0) {
    return [];
  }

  const mlIds = activeLists.map((m) => m.masterlist_id).filter(Boolean);
  const semByMasterlistId = new Map(
    activeLists.map((m) => [Number(m.masterlist_id), String(m.semester || '').trim()])
  );

  const { data: entries, error: entErr } = await dbClient
    .from('masterlist_entries')
    .select('entry_id, masterlist_id, dwcc_id_number, course_and_year, verification_status')
    .in('masterlist_id', mlIds)
    .neq('verification_status', 'Inactive');

  if (entErr || !Array.isArray(entries)) return [];

  // Deduplicate by semester + dwcc_id_number
  const seen = new Set();
  const normalized = [];
  for (const entry of entries) {
    const sem = semByMasterlistId.get(Number(entry.masterlist_id)) || '';
    const idNum = String(entry.dwcc_id_number || '').trim();
    const key = `${sem.toLowerCase()}::${idNum || entry.entry_id}`;
    if (seen.has(key)) continue;
    seen.add(key);

    normalized.push({
      dwcc_id_number: idNum,
      course_and_year: String(entry.course_and_year || '').trim(),
      verification_status: entry.verification_status || 'Pending',
      _semester: sem,
    });
  }

  return normalized;
}

function computeRequiredStudentsCountForEvent(ev, activeMasterlistEntries = []) {
  const reqType = String(ev?.requirement_type || 'Optional').trim();
  if (reqType !== 'Department Required' && reqType !== 'Year Level Required') {
    return 0;
  }

  if (!Array.isArray(activeMasterlistEntries) || activeMasterlistEntries.length === 0) {
    return 0;
  }

  const evSem = String(ev?.semester || '').trim().toLowerCase();
  const semScoped = evSem
    ? activeMasterlistEntries.filter(
        (e) => String(e._semester || '').trim().toLowerCase() === evSem
      )
    : activeMasterlistEntries;

  // Fallback to active department masterlist entries if only one semester masterlist is active
  const cohortPool = semScoped.length > 0 ? semScoped : activeMasterlistEntries;

  if (reqType === 'Department Required') {
    return cohortPool.length;
  }

  const targetYear = Number(ev?.required_year_level || 0);
  if (!targetYear) return 0;

  return cohortPool.filter(
    (entry) => extractYearLevelFromCourse(entry.course_and_year) === targetYear
  ).length;
}

/**
 * Ensures the caller is an authenticated Department Officer and resolves
 * the department_id they are allowed to access.
 */
function resolveOfficerDepartmentScope(profile, payload, options = {}) {
  const { requireDeptId = true } = options;

  if (!hasAllowedRole(profile, ['department officer'])) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Forbidden: Department Officer access required.' },
        403
      ),
    };
  }

  const officerDeptId = Number(profile?.department_id || 0);
  const requestedDeptId = Number(
    payload?.department_id ?? payload?.departmentId ?? 0
  );

  // Block officers from querying another department's records
  if (officerDeptId && requestedDeptId && requestedDeptId !== officerDeptId) {
    return {
      ok: false,
      response: jsonResponse(
        {
          error:
            'Forbidden: Officers can only access data for their own department.',
        },
        403
      ),
    };
  }

  const resolvedDeptId = officerDeptId || requestedDeptId || 0;

  if (requireDeptId && !resolvedDeptId) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Officer department is not assigned.' },
        400
      ),
    };
  }

  return {
    ok: true,
    deptId: resolvedDeptId,
    officerDeptId,
  };
}

// Helper function:
async function handleGetOfficerTermCertificates(dbClient, profile, payload) {
  const scope = resolveOfficerDepartmentScope(profile, payload);
  if (!scope.ok) return scope.response;
  const deptId = scope.deptId;

  const requestedSem = String(payload?.semester || '').trim();
  if (requestedSem.toLowerCase().includes('summer')) {
    return jsonResponse(
      { error: 'Summer semester is excluded from officer reports.' },
      400
    );
  }

  const [deptRes, ayRes, officerRowRes, eventsRes] = await Promise.all([
    dbClient
      .from('departments')
      .select('department_id, department_code, department_name, max_year_level')
      .eq('department_id', deptId)
      .maybeSingle(),
    dbClient
      .from('academic_years')
      .select('school_year, active_semester, is_active')
      .eq('is_active', true)
      .maybeSingle(),
    dbClient
      .from('users')
      .select('school_year')
      .eq('user_id', profile.user_id)
      .maybeSingle(),
    dbClient
      .from('events')
      .select('event_id, title, school_year, semester')
      .eq('organizing_department_id', deptId),
  ]);

  const assignedSchoolYear = normalizeSchoolYear(
    officerRowRes.data?.school_year ||
      profile?.school_year ||
      ayRes.data?.school_year ||
      ''
  );

  const deptEvents = (eventsRes.data || []).filter(
    (ev) => !String(ev?.semester || '').toLowerCase().includes('summer')
  );
  const eventIds = deptEvents.map((e) => e.event_id).filter(Boolean);

  if (eventIds.length === 0) {
    return jsonResponse({
      data: {
        department: deptRes.data || null,
        assignedSchoolYear,
        certificates: [],
      },
    });
  }

  const { data: certs, error: certErr } = await dbClient
    .from('issued_certificates')
    .select(
      `
      certificate_id,
      certificate_code,
      event_id,
      student_id,
      issued_student_fullname,
      email_dispatch_status,
      issued_at,
      events:event_id ( event_id, title, school_year, semester )
      `
    )
    .in('event_id', eventIds)
    .order('issued_at', { ascending: false });

  if (certErr) {
    return jsonResponse({ error: certErr.message }, 500);
  }

  return jsonResponse({
    data: {
      department: deptRes.data || null,
      assignedSchoolYear,
      certificates: certs || [],
    },
  });
}

async function handleGetOfficerTermEvaluations(dbClient, profile, payload) {
  const scope = resolveOfficerDepartmentScope(profile, payload);
  if (!scope.ok) return scope.response;
  const deptId = scope.deptId;

  const requestedSem = String(payload?.semester || '').trim();
  if (requestedSem.toLowerCase().includes('summer')) {
    return jsonResponse(
      { error: 'Summer semester is excluded from officer reports.' },
      400
    );
  }

  const filterEventId = String(payload?.event_id || 'all').trim();

  const [deptRes, ayRes, officerRowRes] = await Promise.all([
    dbClient
      .from('departments')
      .select('department_id, department_code, department_name, max_year_level')
      .eq('department_id', deptId)
      .maybeSingle(),
    dbClient
      .from('academic_years')
      .select('school_year, active_semester, is_active')
      .eq('is_active', true)
      .maybeSingle(),
    dbClient
      .from('users')
      .select('school_year')
      .eq('user_id', profile.user_id)
      .maybeSingle(),
  ]);

  const assignedSchoolYear = normalizeSchoolYear(
    officerRowRes.data?.school_year ||
      profile?.school_year ||
      ayRes.data?.school_year ||
      ''
  );

  const activeSemester =
    ayRes.data?.active_semester &&
    !String(ayRes.data.active_semester).toLowerCase().includes('summer')
      ? String(ayRes.data.active_semester).trim()
      : '1st Semester';

  let eventsQuery = dbClient
    .from('events')
    .select(
      `
      event_id,
      title,
      school_year,
      semester,
      event_status,
      evaluation_unlocked,
      template_id,
      created_at,
      evaluation_templates:template_id ( template_id, template_name ),
      facility_clearances ( event_date, clearance_status )
      `
    )
    .eq('organizing_department_id', deptId)
    .order('created_at', { ascending: false });

  if (filterEventId && filterEventId !== 'all') {
    eventsQuery = eventsQuery.eq('event_id', filterEventId);
  }

  const { data: eventsData, error: eventsErr } = await eventsQuery;
  if (eventsErr) {
    return jsonResponse({ error: eventsErr.message }, 500);
  }

  const termEvents = (eventsData || [])
    .filter((ev) => !String(ev?.semester || '').toLowerCase().includes('summer'))
    .filter((ev) => matchesTerm(ev, assignedSchoolYear, requestedSem));

  const eventIds = termEvents.map((e) => e.event_id).filter(Boolean);
  const templateIds = Array.from(
    new Set(termEvents.map((e) => e.template_id).filter(Boolean))
  );

  if (eventIds.length === 0) {
    return jsonResponse({
      data: {
        department: deptRes.data || null,
        assignedSchoolYear,
        activeSemester,
        events: [],
        form_responses: [],
      },
    });
  }

  const [questionsRes, responsesRes, attRes] = await Promise.all([
    templateIds.length > 0
      ? dbClient
          .from('evaluation_questions')
          .select(
            'question_id, template_id, question_text, question_type, is_required'
          )
          .in('template_id', templateIds)
          .order('question_id', { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    dbClient
      .from('evaluation_responses')
      .select(
        `
        response_id,
        event_id,
        student_id,
        question_id,
        answer_text,
        submitted_at,
        users:student_id ( user_id, dwcc_id_number, fullname )
        `
      )
      .in('event_id', eventIds)
      .order('submitted_at', { ascending: false }),
    dbClient
      .from('attendance_logs')
      .select('attendance_id, event_id, student_id')
      .in('event_id', eventIds),
  ]);

  if (questionsRes.error || responsesRes.error || attRes.error) {
    return jsonResponse(
      {
        error:
          questionsRes.error?.message ||
          responsesRes.error?.message ||
          attRes.error?.message ||
          'Failed to load evaluation data.',
      },
      500
    );
  }

  const questionsByTemplateId = new Map();
  for (const q of questionsRes.data || []) {
    const tid = Number(q.template_id);
    if (!questionsByTemplateId.has(tid)) questionsByTemplateId.set(tid, []);
    questionsByTemplateId.get(tid).push(q);
  }

  const responsesByEventId = new Map();
  for (const r of responsesRes.data || []) {
    const eid = String(r.event_id || '');
    if (!responsesByEventId.has(eid)) responsesByEventId.set(eid, []);
    responsesByEventId.get(eid).push(r);
  }

  const attCountByEventId = new Map();
  for (const a of attRes.data || []) {
    const eid = String(a.event_id || '');
    attCountByEventId.set(eid, (attCountByEventId.get(eid) || 0) + 1);
  }

  const parseLikert = (ans = '') => {
    const m = String(ans).trim().match(/^([1-5])(?:\b|\s|-|$)/);
    if (m) return Number(m[1]);
    const lower = String(ans).trim().toLowerCase();
    if (lower === 'strongly agree' || lower === 'excellent') return 5;
    if (lower === 'agree' || lower === 'very satisfactory') return 4;
    if (lower === 'neutral' || lower === 'satisfactory') return 3;
    if (lower === 'disagree' || lower === 'fair') return 2;
    if (lower === 'strongly disagree' || lower === 'poor') return 1;
    return null;
  };

  const formResponses = [];
  const enrichedEvalEvents = termEvents.map((ev) => {
    const eid = String(ev.event_id);
    const evResponses = responsesByEventId.get(eid) || [];
    const tplQuestions = ev.template_id
      ? questionsByTemplateId.get(Number(ev.template_id)) || []
      : [];

    const uniqueRespondents = new Set(
      evResponses.map((r) => r.student_id).filter(Boolean)
    ).size;
    const totalAttended = attCountByEventId.get(eid) || 0;
    const responseRatePct =
      totalAttended > 0
        ? Math.min(
            100,
            Number(((uniqueRespondents / totalAttended) * 100).toFixed(1))
          )
        : 0;

    // Group individual student answer sheets for Tab 3B
    const studentSheetMap = new Map();
    for (const r of evResponses) {
      const stuId = Number(r.student_id || 0);
      const key = `${eid}::${stuId || r.response_id}`;
      const userObj = Array.isArray(r.users) ? r.users[0] : r.users;
      if (!studentSheetMap.has(key)) {
        studentSheetMap.set(key, {
          event_id: ev.event_id,
          event_title: ev.title,
          student_id: stuId,
          student_name: userObj?.fullname || `Student #${stuId}`,
          dwcc_id_number: userObj?.dwcc_id_number || '—',
          submitted_at: r.submitted_at || null,
          answers: {},
        });
      }
      const sheet = studentSheetMap.get(key);
      if (r.question_id != null) {
        sheet.answers[String(r.question_id)] = r.answer_text ?? '';
      }
    }
    studentSheetMap.forEach((sheet) => formResponses.push(sheet));

    // Compute per-question means & summaries for Tab 3A
    const likertQuestionMeans = [];
    const questionsWithStats = tplQuestions.map((q) => {
      const qResps = evResponses.filter(
        (r) => Number(r.question_id) === Number(q.question_id)
      );
      const qType = q.question_type || 'Likert Scale';

      if (qType === 'Likert Scale') {
        const scores = qResps
          .map((r) => parseLikert(r.answer_text))
          .filter((n) => n != null);
        const meanScore =
          scores.length > 0
            ? Number(
                (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2)
              )
            : 0;
        if (meanScore > 0) likertQuestionMeans.push(meanScore);
        return {
          ...q,
          responses_count: qResps.length,
          average_score: meanScore,
          mean_score: meanScore,
        };
      }

      const sampleAnswer =
        qResps.find((r) => String(r.answer_text || '').trim())?.answer_text ||
        '';
      return {
        ...q,
        responses_count: qResps.length,
        sample_response: sampleAnswer,
        summary_result:
          qResps.length > 0
            ? `${qResps.length} response${qResps.length === 1 ? '' : 's'}`
            : 'No responses yet',
      };
    });

    const averageRating =
      likertQuestionMeans.length > 0
        ? Number(
            (
              likertQuestionMeans.reduce((a, b) => a + b, 0) /
              likertQuestionMeans.length
            ).toFixed(2)
          )
        : 0;

    const tplObj = Array.isArray(ev.evaluation_templates)
      ? ev.evaluation_templates[0]
      : ev.evaluation_templates;

    return {
      event_id: ev.event_id,
      title: ev.title,
      school_year: ev.school_year,
      semester: ev.semester,
      event_status: ev.event_status,
      evaluation_unlocked: ev.evaluation_unlocked,
      template_name: tplObj?.template_name || 'No Template Linked',
      respondents_count: uniqueRespondents,
      response_rate_pct: responseRatePct,
      average_rating: averageRating,
      questions: questionsWithStats,
    };
  });

  return jsonResponse({
    data: {
      department: deptRes.data || null,
      assignedSchoolYear,
      activeSemester,
      events: enrichedEvalEvents,
      form_responses: formResponses,
    },
  });
}

// Shared Fine Calculation Helper matching public.semester_fine_brackets
function computeStudentFineSummary({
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
      total_required_points: safeTotal,
      missed_points: 0,
      percentage_score: 0,
      sanction_type: 'None',
      sanction_details: 'No Fine',
      fine_equivalent_amount: 0,
      in_kind_description: null,
      service_hours_required: 0,
      requires_pledge: false,
    };
  }

  const sortedBrackets = [...(Array.isArray(brackets) ? brackets : [])].sort(
    (a, b) => Number(a?.min_percentage ?? 0) - Number(b?.min_percentage ?? 0)
  );

  const matchedBracket =
    sortedBrackets.find(
      (b) =>
        pct >= Number(b?.min_percentage ?? 0) &&
        pct <= Number(b?.max_percentage ?? 100)
    ) ||
    sortedBrackets[sortedBrackets.length - 1] ||
    null;

  if (!matchedBracket) {
    return {
      total_required_points: safeTotal,
      missed_points: safeMissed,
      percentage_score: pct,
      sanction_type: 'Unconfigured',
      sanction_details: 'Configure semester brackets in Fines Settings',
      fine_equivalent_amount: 0,
      in_kind_description: null,
      service_hours_required: 0,
      requires_pledge: false,
    };
  }

  const sanctionType = String(matchedBracket.sanction_type || 'Monetary').trim();
  const partsLower = sanctionType
    .split(/\s*(?:\+|,|&|\band\b)\s*/i)
    .map((p) => p.trim().toLowerCase());

  const includesMonetary = partsLower.includes('monetary');
  const includesInKind =
    partsLower.includes('in-kind') || partsLower.includes('in kind');
  const includesService = partsLower.includes('community service');
  const includesPledge =
    partsLower.includes('pledge') || Boolean(matchedBracket.requires_pledge);

  const ratePerPoint = Number(matchedBracket.rate_per_point ?? 0);
  const fineAmount = includesMonetary
    ? Math.round(safeMissed * ratePerPoint * 100) / 100
    : 0;
  const serviceHours = Number(matchedBracket.service_hours ?? 0);
  const inKindDesc = matchedBracket.in_kind_description
    ? String(matchedBracket.in_kind_description).trim()
    : null;

  const detailParts = [];
  if (includesMonetary) {
    detailParts.push(
      `₱${fineAmount.toLocaleString()} Monetary (₱${ratePerPoint.toLocaleString()}/pt)`
    );
  }
  if (includesInKind) {
    detailParts.push(inKindDesc ? `In-kind (${inKindDesc})` : 'In-kind');
  }
  if (includesService) {
    detailParts.push(
      serviceHours > 0
        ? `${serviceHours} hrs Community Service`
        : 'Community Service'
    );
  }
  if (includesPledge) {
    detailParts.push('Pledge');
  }

  return {
    total_required_points: safeTotal,
    missed_points: safeMissed,
    percentage_score: pct,
    sanction_type: sanctionType,
    sanction_details: detailParts.join(' + ') || sanctionType,
    fine_equivalent_amount: fineAmount,
    in_kind_description: inKindDesc,
    service_hours_required: serviceHours,
    requires_pledge: includesPledge,
  };
}

const VALID_QUESTION_TYPES = new Set(['Multiple Choice', 'Open Text']);
const VALID_CHOICE_MODES = new Set(['radio', 'checkbox']);

function normalizeQuestionPayload(payload = {}) {
  const questionText = String(
    payload?.questionText ?? payload?.question_text ?? ''
  ).trim();

  const rawType = String(
    payload?.questionType ?? payload?.question_type ?? 'Open Text'
  ).trim();
  const lowerType = rawType.toLowerCase();

  let questionType = 'Open Text';
  if (
    lowerType.includes('multiple choice') ||
    lowerType.includes('radio') ||
    lowerType.includes('checkbox')
  ) {
    questionType = 'Multiple Choice';
  } else if (VALID_QUESTION_TYPES.has(rawType)) {
    questionType = rawType;
  }

  let choiceMode = null;
  let options = null;

  if (questionType === 'Multiple Choice') {
    const rawMode = String(
      payload?.choiceMode ?? payload?.choice_mode ?? ''
    )
      .trim()
      .toLowerCase();

    if (VALID_CHOICE_MODES.has(rawMode)) {
      choiceMode = rawMode;
    } else if (lowerType.includes('checkbox')) {
      choiceMode = 'checkbox';
    } else {
      choiceMode = 'radio';
    }

    const rawOptions = payload?.options ?? payload?.question_options;
    if (Array.isArray(rawOptions)) {
      options = rawOptions
        .map((opt) => String(opt ?? '').trim())
        .filter(Boolean);
    } else if (typeof rawOptions === 'string' && rawOptions.trim()) {
      try {
        const parsed = JSON.parse(rawOptions);
        if (Array.isArray(parsed)) {
          options = parsed
            .map((opt) => String(opt ?? '').trim())
            .filter(Boolean);
        }
      } catch {
        options = rawOptions
          .split(/\r?\n|,/)
          .map((opt) => opt.trim())
          .filter(Boolean);
      }
    } else {
      options = [];
    }
  }

  const isRequired =
    typeof payload?.isRequired === 'boolean'
      ? payload.isRequired
      : typeof payload?.is_required === 'boolean'
        ? payload.is_required
        : true;

  return {
    questionText,
    questionType,
    choiceMode,
    options,
    isRequired,
  };
}

async function handleUpdateEventEvaluation(dbClient, profile, payload) {
  if (!hasAllowedRole(profile, ['department officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
  if (!eventId) {
    return jsonResponse({ error: 'Event ID is required.' }, 400);
  }

  const officerDeptId = Number(profile?.department_id ?? 0);
  const officerUserId = Number(profile?.user_id ?? 0);

  // 1. Fetch the target event and verify department & editable status
  const { data: existingEvent, error: evErr } = await dbClient
    .from('events')
    .select(
      'event_id, title, organizing_department_id, event_status, template_id, evaluation_unlocked'
    )
    .eq('event_id', eventId)
    .maybeSingle();

  if (evErr) {
    return jsonResponse(
      { error: `Failed to fetch event: ${evErr.message}` },
      500
    );
  }

  if (!existingEvent) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }

  if (
    officerDeptId &&
    Number(existingEvent.organizing_department_id) !== officerDeptId
  ) {
    return jsonResponse(
      { error: 'Forbidden: Event belongs to another department.' },
      403
    );
  }

  const editableStatuses = new Set(['Completed', 'Unpublished', 'Published']);
  const currentStatus = String(existingEvent.event_status || '').trim();
  if (!editableStatuses.has(currentStatus)) {
    return jsonResponse(
      {
        error: `Evaluations can only be edited when the event is Completed, Unpublished, or Published (current status: ${existingEvent.event_status}).`,
      },
      400
    );
  }

  // 2. Validate templateId if provided (allow null / empty string to unassign)
  const rawTemplateId =
    payload?.templateId !== undefined ? payload.templateId : payload?.template_id;

  let resolvedTemplateId = null;
  if (
    rawTemplateId !== null &&
    rawTemplateId !== undefined &&
    String(rawTemplateId).trim() !== ''
  ) {
    const parsedId = Number(rawTemplateId);
    resolvedTemplateId = Number.isNaN(parsedId)
      ? String(rawTemplateId).trim()
      : parsedId;

    const { data: templateRow, error: tplErr } = await dbClient
      .from('evaluation_templates')
      .select('template_id, template_name')
      .eq('template_id', resolvedTemplateId)
      .maybeSingle();

    if (tplErr) {
      return jsonResponse(
        { error: `Failed to validate evaluation template: ${tplErr.message}` },
        500
      );
    }
    if (!templateRow) {
      return jsonResponse(
        { error: 'Selected evaluation template does not exist.' },
        400
      );
    }
  }

  // 3. Build update payload (enforce locked gate when event is Unpublished)
  const updateFields = {
    template_id: resolvedTemplateId,
    updated_at: new Date().toISOString(),
  };

  const canUnlockStatuses = new Set(['Published', 'Completed']);
  const hasUnlockedFlag =
    typeof payload?.evaluationUnlocked === 'boolean' ||
    typeof payload?.evaluation_unlocked === 'boolean';

  if (hasUnlockedFlag) {
    const requestedUnlock = Boolean(
      payload?.evaluationUnlocked ?? payload?.evaluation_unlocked
    );
    updateFields.evaluation_unlocked = canUnlockStatuses.has(currentStatus)
      ? requestedUnlock
      : false;
  }

  const { data: updatedEvent, error: updErr } = await dbClient
    .from('events')
    .update(updateFields)
    .eq('event_id', eventId)
    .select(
      'event_id, title, organizing_department_id, event_status, template_id, evaluation_unlocked, updated_at'
    )
    .single();

  if (updErr) {
    return jsonResponse(
      { error: `Failed to update event evaluation: ${updErr.message}` },
      500
    );
  }

  // 4. Audit log entry matching public.audit_logs
  if (officerUserId) {
    await dbClient.from('audit_logs').insert({
      user_id: officerUserId,
      action_performed: `Updated evaluation configuration for event ${eventId} (template_id=${resolvedTemplateId ?? 'null'}, unlocked=${updatedEvent.evaluation_unlocked})`,
    });
  }

  return jsonResponse({
    data: {
      event: {
        ...updatedEvent,
        approval_status: updatedEvent.event_status,
      },
      templateId: updatedEvent.template_id,
      evaluationUnlocked: updatedEvent.evaluation_unlocked,
    },
  });
}

async function handleAddEvaluationQuestion(dbClient, profile, payload) {
  if (!hasAllowedRole(profile, ['department officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const templateId = Number(payload?.templateId ?? payload?.template_id ?? 0);
  if (!templateId) {
    return jsonResponse({ error: 'Template ID is required.' }, 400);
  }

  const questionText = String(
    payload?.questionText ?? payload?.question_text ?? ''
  ).trim();
  if (!questionText) {
    return jsonResponse({ error: 'Question text is required.' }, 400);
  }

  // Verify the evaluation template exists
  const { data: templateRow, error: tplErr } = await dbClient
    .from('evaluation_templates')
    .select('template_id, template_name')
    .eq('template_id', templateId)
    .maybeSingle();

  if (tplErr) {
    return jsonResponse(
      { error: `Failed to verify evaluation template: ${tplErr.message}` },
      500
    );
  }
  if (!templateRow) {
    return jsonResponse(
      { error: 'Evaluation template not found.' },
      404
    );
  }

  // Normalize question_type ('Multiple Choice' | 'Open Text')
  const rawType = String(
    payload?.questionType ?? payload?.question_type ?? 'Open Text'
  ).trim();
  const lowerType = rawType.toLowerCase();

  const questionType =
    lowerType.includes('multiple choice') ||
    lowerType.includes('radio') ||
    lowerType.includes('checkbox')
      ? 'Multiple Choice'
      : 'Open Text';

  let choiceMode = null;
  let options = null;

  if (questionType === 'Multiple Choice') {
    const rawMode = String(
      payload?.choiceMode ?? payload?.choice_mode ?? ''
    )
      .trim()
      .toLowerCase();

    if (rawMode === 'checkbox' || lowerType.includes('checkbox')) {
      choiceMode = 'checkbox';
    } else {
      choiceMode = 'radio';
    }

    const rawOptions = payload?.options ?? payload?.question_options;
    if (Array.isArray(rawOptions)) {
      options = rawOptions
        .map((opt) => String(opt ?? '').trim())
        .filter(Boolean);
    } else if (typeof rawOptions === 'string' && rawOptions.trim()) {
      try {
        const parsed = JSON.parse(rawOptions);
        options = Array.isArray(parsed)
          ? parsed.map((opt) => String(opt ?? '').trim()).filter(Boolean)
          : rawOptions.split(/\r?\n|,/).map((opt) => opt.trim()).filter(Boolean);
      } catch {
        options = rawOptions
          .split(/\r?\n|,/)
          .map((opt) => opt.trim())
          .filter(Boolean);
      }
    } else {
      options = [];
    }

    if (options.length < 2) {
      return jsonResponse(
        { error: 'Multiple Choice questions require at least 2 options.' },
        400
      );
    }
  }

  const isRequired =
    typeof payload?.isRequired === 'boolean'
      ? payload.isRequired
      : typeof payload?.is_required === 'boolean'
        ? payload.is_required
        : true;

  const { data: created, error: insErr } = await dbClient
    .from('evaluation_questions')
    .insert({
      template_id: templateId,
      question_text: questionText,
      question_type: questionType,
      choice_mode: choiceMode,
      options,
      is_required: isRequired,
    })
    .select(
      'question_id, template_id, question_text, question_type, choice_mode, options, is_required'
    )
    .single();

  if (insErr) {
    return jsonResponse(
      { error: `Failed to add evaluation question: ${insErr.message}` },
      500
    );
  }

  const officerUserId = Number(profile?.user_id ?? 0);
  if (officerUserId) {
    await dbClient.from('audit_logs').insert({
      user_id: officerUserId,
      action_performed: `Added ${questionType}${
        choiceMode ? ` (${choiceMode})` : ''
      } question #${created.question_id} to template "${templateRow.template_name}" (#${templateId})`,
    });
  }

  return jsonResponse({ data: { question: created } });
}

async function handleUpdateEvaluationQuestion(dbClient, profile, payload) {
  if (!hasAllowedRole(profile, ['department officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const questionId = Number(payload?.questionId ?? payload?.question_id ?? 0);
  if (!questionId) {
    return jsonResponse({ error: 'Question ID is required.' }, 400);
  }

  const { questionText, questionType, choiceMode, options, isRequired } =
    normalizeQuestionPayload(payload);

  if (!questionText) {
    return jsonResponse({ error: 'Question text is required.' }, 400);
  }

  if (questionType === 'Multiple Choice' && (!options || options.length < 2)) {
    return jsonResponse(
      { error: 'Multiple Choice questions require at least 2 options.' },
      400
    );
  }

  const { data: updated, error: updErr } = await dbClient
    .from('evaluation_questions')
    .update({
      question_text: questionText,
      question_type: questionType,
      choice_mode: choiceMode,
      options,
      is_required: isRequired,
    })
    .eq('question_id', questionId)
    .select(
      'question_id, template_id, question_text, question_type, choice_mode, options, is_required'
    )
    .single();

  if (updErr) {
    return jsonResponse(
      { error: `Failed to update evaluation question: ${updErr.message}` },
      500
    );
  }

  const officerUserId = Number(profile?.user_id ?? 0);
  if (officerUserId) {
    await dbClient.from('audit_logs').insert({
      user_id: officerUserId,
      action_performed: `Updated evaluation question #${questionId} (${questionType}${choiceMode ? ` - ${choiceMode}` : ''})`,
    });
  }

  return jsonResponse({ data: { question: updated } });
}

async function handleDeleteEvaluationQuestion(dbClient, profile, payload) {
  if (!hasAllowedRole(profile, ['department officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const questionId = Number(payload?.questionId ?? payload?.question_id ?? 0);
  if (!questionId) {
    return jsonResponse({ error: 'Question ID is required.' }, 400);
  }

  // Remove any responses linked to this question first to satisfy FK constraint
  const { error: respDelErr } = await dbClient
    .from('evaluation_responses')
    .delete()
    .eq('question_id', questionId);

  if (respDelErr) {
    return jsonResponse(
      { error: `Failed to clear question responses: ${respDelErr.message}` },
      500
    );
  }

  const { error: delErr } = await dbClient
    .from('evaluation_questions')
    .delete()
    .eq('question_id', questionId);

  if (delErr) {
    return jsonResponse(
      { error: `Failed to delete evaluation question: ${delErr.message}` },
      500
    );
  }

  const officerUserId = Number(profile?.user_id ?? 0);
  if (officerUserId) {
    await dbClient.from('audit_logs').insert({
      user_id: officerUserId,
      action_performed: `Deleted evaluation question #${questionId}`,
    });
  }

  return jsonResponse({ data: { deletedQuestionId: questionId } });
}

async function handleGetOfficerTermEvents({ dbClient, profile, payload = {} }) {
  const effectiveProfile = {
    ...(profile || {}),
    role: profile?.role ?? payload?.role ?? null,
    department_id:
      profile?.department_id ??
      payload?.department_id ??
      payload?.departmentId ??
      null,
  };

  const normalizeRoleToken = (val = '') =>
    String(val || '')
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, ' ');

  const allowedOfficerRoles = [
    'officer',
    'department officer',
    'org officer',
    'organization officer',
  ];

  const isAllowedByHelper =
    typeof hasAllowedRole === 'function' &&
    hasAllowedRole(effectiveProfile, [
      'department officer',
      'department_officer',
      'Department Officer',
      'Officer',
    ]);

  const normalizedRole = normalizeRoleToken(effectiveProfile?.role);
  const isAllowedByNormalizedRole = allowedOfficerRoles.includes(normalizedRole);

  if (!isAllowedByHelper && !isAllowedByNormalizedRole) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ??
      payload?.department_id ??
      effectiveProfile?.department_id ??
      0
  );
  if (!Number.isInteger(departmentId) || departmentId <= 0) {
    return jsonResponse(
      { error: 'Department ID is required to load term events.' },
      400
    );
  }

  const normSY = (val = '') => {
    const cleaned =
      typeof normalizeSchoolYear === 'function'
        ? normalizeSchoolYear(val)
        : String(val || '').replace(/\s*[–—-]\s*/g, '-');
    return String(cleaned || '').trim();
  };

  const getSYVariants = (sy = '') => {
    const clean = normSY(sy);
    if (!clean || clean.toUpperCase() === 'ALL') return [];
    const display = clean.includes('-') ? clean.replace('-', ' – ') : clean;
    return Array.from(new Set([clean, display]));
  };

  const rawSY = String(
    payload?.schoolYear ??
      payload?.school_year ??
      effectiveProfile?.school_year ??
      effectiveProfile?.assigned_school_year ??
      ''
  ).trim();
  const schoolYear = normSY(rawSY);

  const rawSem = String(payload?.semester ?? '').trim();
  const semester = rawSem.toLowerCase() === 'summer' ? '' : rawSem;

  const statusFilter = String(
    payload?.eventStatus ?? payload?.event_status ?? ''
  )
    .trim()
    .toLowerCase();

  const includeCampusWide = Boolean(
    payload?.includeCampusWide ?? payload?.include_campus_wide ?? false
  );

  let eventsQuery = dbClient
    .from('events')
    .select(
      `
      event_id,
      title,
      description,
      organizing_department_id,
      created_by_officer_id,
      template_id,
      audience_scope,
      max_registration_limit,
      registration_deadline,
      event_status,
      evaluation_unlocked,
      created_at,
      is_paid_event,
      registration_fee,
      banner_url,
      school_year,
      semester,
      updated_at,
      modality,
      registration_status,
      requirement_type,
      required_year_level,
      fine_points,
      letter_of_intent_url,
      departments:organizing_department_id (
        department_id,
        department_code,
        department_name,
        max_year_level
      ),
      facility_clearances (
        clearance_id,
        venue_id,
        event_date,
        start_time,
        end_time,
        clearance_status,
        venues:venue_id (
          venue_id,
          venue_name
        )
      )
      `
    )
    .order('created_at', { ascending: false });

  if (includeCampusWide) {
    eventsQuery = eventsQuery.or(
      `organizing_department_id.eq.${departmentId},audience_scope.eq.Campus-Wide`
    );
  } else {
    eventsQuery = eventsQuery.eq('organizing_department_id', departmentId);
  }

  const syVariants = getSYVariants(schoolYear);
  if (syVariants.length > 0) {
    eventsQuery = eventsQuery.in('school_year', syVariants);
  }

  let settingsQuery = dbClient
    .from('semester_fine_settings')
    .select(
      `
      setting_id,
      department_id,
      school_year,
      semester,
      departmental_event_points,
      institutional_event_points,
      is_visible_to_students
      `
    )
    .eq('department_id', departmentId)
    .order('setting_id', { ascending: false });

  if (syVariants.length > 0) {
    settingsQuery = settingsQuery.in('school_year', syVariants);
  }

  const [
    { data: eventRows, error: eventsErr },
    { data: settingsRows, error: settingsErr },
    { data: termRows, error: termsErr },
    { data: deptRow, error: deptErr },
  ] = await Promise.all([
    eventsQuery,
    settingsQuery,
    dbClient
      .from('academic_years')
      .select('academic_year_id, school_year, active_semester, is_active')
      .order('academic_year_id', { ascending: false }),
    dbClient
      .from('departments')
      .select('department_id, department_code, department_name, max_year_level')
      .eq('department_id', departmentId)
      .maybeSingle(),
  ]);

  if (eventsErr || settingsErr || termsErr || deptErr) {
    return jsonResponse(
      {
        error:
          eventsErr?.message ||
          settingsErr?.message ||
          termsErr?.message ||
          deptErr?.message ||
          'Failed to load officer term events.',
      },
      500
    );
  }

  const matchingSettings = (settingsRows ?? []).filter((row) => {
    if (!semester || semester.toUpperCase() === 'ALL') return true;
    return (
      String(row?.semester || '')
        .trim()
        .toLowerCase() === semester.toLowerCase()
    );
  });

  const activeSettings =
    matchingSettings[0] ??
    (Array.isArray(settingsRows) && settingsRows.length > 0
      ? settingsRows[0]
      : null);

  const deptDefaultPoints = Number(
    activeSettings?.departmental_event_points ?? 10
  );
  const instDefaultPoints = Number(
    activeSettings?.institutional_event_points ?? 15
  );

  const formattedEvents = (eventRows ?? [])
    .filter((ev) => {
      const evSem = String(ev?.semester || '').trim().toLowerCase();
      if (evSem === 'summer') return false;

      if (
        schoolYear &&
        schoolYear.toUpperCase() !== 'ALL' &&
        normSY(ev?.school_year) !== schoolYear
      ) {
        return false;
      }

      if (
        semester &&
        semester.toUpperCase() !== 'ALL' &&
        evSem !== semester.toLowerCase()
      ) {
        return false;
      }

      if (statusFilter && statusFilter !== 'all') {
        const currentStatus = String(ev?.event_status || '')
          .trim()
          .toLowerCase();
        if (currentStatus !== statusFilter) return false;
      }

      return true;
    })
    .map((ev) => {
      const clearances = [
        ...(Array.isArray(ev?.facility_clearances)
          ? ev.facility_clearances
          : []),
      ].sort(
        (a, b) => Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0)
      );

      const activeClearance =
        clearances.find((c) => c?.clearance_status === 'Approved') ||
        clearances.find((c) => c?.clearance_status !== 'Superseded') ||
        clearances[0] ||
        null;

      const venueObj = Array.isArray(activeClearance?.venues)
        ? activeClearance.venues[0]
        : activeClearance?.venues;

      const deptObj = Array.isArray(ev?.departments)
        ? ev.departments[0]
        : ev?.departments || deptRow;

      const isInstitutional =
        String(ev?.audience_scope || '').trim().toLowerCase() === 'campus-wide';
      const reqType = ev?.requirement_type || 'Optional';

      const effectivePoints =
        reqType === 'Optional'
          ? 0
          : ev?.fine_points !== null &&
              ev?.fine_points !== undefined &&
              Number.isFinite(Number(ev.fine_points))
            ? Number(ev.fine_points)
            : isInstitutional
              ? instDefaultPoints
              : deptDefaultPoints;

      return {
        event_id: ev.event_id,
        title: ev.title,
        description: ev.description ?? null,
        organizing_department_id: Number(ev.organizing_department_id),
        department_code: deptObj?.department_code ?? null,
        department_name: deptObj?.department_name ?? null,
        created_by_officer_id: Number(ev.created_by_officer_id),
        template_id: ev.template_id ?? null,
        audience_scope: ev.audience_scope,
        category: isInstitutional ? 'Institutional' : 'Departmental',
        max_registration_limit: ev.max_registration_limit ?? null,
        registration_deadline: ev.registration_deadline,
        event_status: ev.event_status,
        evaluation_unlocked: Boolean(ev.evaluation_unlocked),
        is_paid_event: Boolean(ev.is_paid_event),
        registration_fee: Number(ev.registration_fee ?? 0),
        banner_url: ev.banner_url ?? null,
        school_year: normSY(ev.school_year) || null,
        semester: ev.semester ?? null,
        modality: ev.modality,
        registration_status: ev.registration_status,
        requirement_type: reqType,
        required_year_level:
          ev.required_year_level !== null && ev.required_year_level !== undefined
            ? Number(ev.required_year_level)
            : null,
        fine_points:
          ev.fine_points !== null && ev.fine_points !== undefined
            ? Number(ev.fine_points)
            : null,
        effective_points: effectivePoints,
        letter_of_intent_url: ev.letter_of_intent_url ?? null,
        event_date: activeClearance?.event_date ?? null,
        start_time: activeClearance?.start_time ?? null,
        end_time: activeClearance?.end_time ?? null,
        clearance_status: activeClearance?.clearance_status ?? null,
        venue_id: activeClearance?.venue_id ?? null,
        venue_name: venueObj?.venue_name ?? null,
        created_at: ev.created_at,
        updated_at: ev.updated_at ?? null,
      };
    });

  // Load active masterlist entries when required events exist so required-event
  // attendance rates have accurate cohort counts even if a fallback is needed.
  let masterlistEntries = [];
  const hasRequiredEvents = formattedEvents.some((ev) =>
    ['Department Required', 'Year Level Required'].includes(ev.requirement_type)
  );
  if (hasRequiredEvents) {
    try {
      const { data: mlRows } = await dbClient
        .from('masterlist_entries')
        .select(
          `
          dwcc_id_number,
          course_and_year,
          verification_status,
          masterlists!inner (
            department_id,
            school_year,
            semester
          )
        `
        )
        .eq('masterlists.department_id', departmentId);

      masterlistEntries = (mlRows ?? [])
        .filter((row) => {
          const mlMeta = Array.isArray(row?.masterlists)
            ? row.masterlists[0]
            : row?.masterlists;
          const mlSem = String(mlMeta?.semester || '')
            .trim()
            .toLowerCase();
          if (mlSem.includes('summer')) return false;
          if (schoolYear && schoolYear.toUpperCase() !== 'ALL') {
            const rowSY = normSY(mlMeta?.school_year);
            if (rowSY && rowSY !== schoolYear) return false;
          }
          if (semester && semester.toUpperCase() !== 'ALL') {
            if (mlSem && mlSem !== semester.toLowerCase()) return false;
          }
          return true;
        })
        .map((row) => {
          const mlMeta = Array.isArray(row?.masterlists)
            ? row.masterlists[0]
            : row?.masterlists;
          return {
            dwcc_id_number: row.dwcc_id_number,
            course_and_year: row.course_and_year,
            verification_status: row.verification_status,
            _semester: mlMeta?.semester ?? null,
          };
        });
    } catch {
      masterlistEntries = [];
    }
  }

  const activeTermRow =
    (termRows ?? []).find((t) => Boolean(t?.is_active)) ||
    (termRows ?? [])[0] ||
    null;

  const resolvedSY =
    schoolYear ||
    normSY(effectiveProfile?.school_year) ||
    normSY(activeTermRow?.school_year) ||
    null;

  return jsonResponse({
    data: {
      department: deptRow ?? null,
      events: formattedEvents,
      masterlist_entries: masterlistEntries,
      assignedSchoolYear: resolvedSY,
      activeSchoolYear: normSY(activeTermRow?.school_year) || resolvedSY,
      activeSemester: activeTermRow?.active_semester ?? null,
      settings: {
        departmental_event_points: deptDefaultPoints,
        institutional_event_points: instDefaultPoints,
        is_visible_to_students: Boolean(
          activeSettings?.is_visible_to_students
        ),
      },
      academicTerms: termRows ?? [],
    },
  });
}

async function handleCreateEvaluationTemplate(dbClient, profile, payload) {
  if (!hasAllowedRole(profile, ['department officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const officerDeptId = Number(profile?.department_id ?? 0);
  const officerUserId = Number(profile?.user_id ?? 0);

  if (!officerDeptId || !officerUserId) {
    return jsonResponse(
      { error: 'Officer profile or department is not configured.' },
      400
    );
  }

  const templateName = String(
    payload?.templateName ?? payload?.template_name ?? ''
  ).trim();
  const instructions = String(payload?.instructions ?? '').trim() || null;

  if (!templateName) {
    return jsonResponse({ error: 'Template name is required.' }, 400);
  }

  // Prevent duplicate template names within the same department
  const { data: existingTpl, error: checkErr } = await dbClient
    .from('evaluation_templates')
    .select('template_id')
    .eq('department_id', officerDeptId)
    .ilike('template_name', templateName)
    .maybeSingle();

  if (checkErr) {
    return jsonResponse(
      { error: `Failed to check existing templates: ${checkErr.message}` },
      500
    );
  }

  if (existingTpl) {
    return jsonResponse(
      { error: `A template named "${templateName}" already exists in your department.` },
      409
    );
  }

  const { data: created, error: insErr } = await dbClient
    .from('evaluation_templates')
    .insert({
      template_name: templateName,
      department_id: officerDeptId,
      created_by_officer_id: officerUserId,
      instructions,
    })
    .select(
      'template_id, template_name, department_id, created_by_officer_id, instructions, created_at'
    )
    .single();

  if (insErr) {
    return jsonResponse(
      { error: `Failed to create evaluation template: ${insErr.message}` },
      500
    );
  }

  await dbClient.from('audit_logs').insert({
    user_id: officerUserId,
    action_performed: `Created evaluation template "${templateName}" (#${created.template_id}) for department #${officerDeptId}`,
  });

  return jsonResponse({
    data: {
      template: created,
    },
  });
}

async function verifyDepartmentTemplate(dbClient, templateId, officerDeptId) {
  const numericTemplateId = Number(templateId ?? 0);
  if (!numericTemplateId) {
    return { error: 'Template ID is required.', status: 400 };
  }

  const { data: templateRow, error } = await dbClient
    .from('evaluation_templates')
    .select('template_id, template_name, department_id, created_by_officer_id')
    .eq('template_id', numericTemplateId)
    .maybeSingle();

  if (error) {
    return {
      error: `Failed to verify evaluation template: ${error.message}`,
      status: 500,
    };
  }

  if (!templateRow) {
    return { error: 'Evaluation template not found.', status: 404 };
  }

  const targetDeptId = Number(officerDeptId ?? 0);
  if (targetDeptId) {
    // Check explicit department_id on the template
    if (templateRow.department_id != null) {
      if (Number(templateRow.department_id) !== targetDeptId) {
        return {
          error: 'Forbidden: Evaluation template belongs to another department.',
          status: 403,
        };
      }
    } else if (templateRow.created_by_officer_id) {
      // Fallback for legacy rows where department_id was not yet backfilled
      const { data: creatorRow, error: creatorErr } = await dbClient
        .from('users')
        .select('department_id')
        .eq('user_id', templateRow.created_by_officer_id)
        .maybeSingle();

      if (creatorErr) {
        return {
          error: `Failed to verify template owner department: ${creatorErr.message}`,
          status: 500,
        };
      }

      if (Number(creatorRow?.department_id ?? 0) !== targetDeptId) {
        return {
          error: 'Forbidden: Evaluation template belongs to another department.',
          status: 403,
        };
      }
    }
  }

  return { templateRow };
}

async function assertNoOngoingEventsForUser(dbClient, user, actionLabel = 'close') {
  const roleName = Array.isArray(user?.roles)
    ? user.roles[0]?.role_name
    : user?.roles?.role_name || user?.role_name || '';

  const normalizedRole = String(roleName).trim().toLowerCase();
  const isOfficer = normalizedRole.includes('officer');
  const isAdviser =
    normalizedRole.includes('adviser') || normalizedRole.includes('advisor');
  const isAdmin = normalizedRole.includes('admin');

  if (!isOfficer && !isAdviser && !isAdmin) return null;

  const ONGOING_EVENT_STATUSES = [
    'Pending',
    'Approved',
    'Published',
  ];

  const filters = [];
  if (isOfficer) {
    filters.push(`created_by_officer_id.eq.${Number(user.user_id)}`);
  }
  if (isAdviser && user.department_id) {
    filters.push(`organizing_department_id.eq.${Number(user.department_id)}`);
  }
  if (isAdmin) {
    filters.push(`approved_by_admin_id.eq.${Number(user.user_id)}`);
  }

  if (filters.length === 0) return null;

  let eventsQuery = dbClient
    .from('events')
    .select('event_id, title, event_status')
    .in('event_status', ONGOING_EVENT_STATUSES);

  if (filters.length === 1) {
    const [col, val] = filters[0].split('.eq.');
    eventsQuery = eventsQuery.eq(col, Number(val));
  } else {
    eventsQuery = eventsQuery.or(filters.join(','));
  }

  const { data: ongoingEvents, error: eventsErr } = await eventsQuery;
  if (eventsErr) throw eventsErr;

  if (ongoingEvents && ongoingEvents.length > 0) {
    const sampleList = ongoingEvents
      .slice(0, 3)
      .map((ev) => `${ev.title || ev.event_id} (${ev.event_status})`)
      .join(', ');

    return `Cannot ${actionLabel} this account while there ${
      ongoingEvents.length === 1 ? 'is an active event' : `are ${ongoingEvents.length} active events`
    }: ${sampleList}. Complete, reject, or cancel them first.`;
  }

  return null;
}

// ==========================================================
// Shared Notification Helpers & Scheduled Rule Evaluator
// ==========================================================

async function notifyUsers(dbClient, { userIds = [], title, message, link = null, dedupeKey = null }) {
  const uniqueIds = [...new Set(userIds.map(Number).filter((id) => Number.isFinite(id) && id > 0))];
  if (!uniqueIds.length) return;

  if (dedupeKey) {
    const { data: existing } = await dbClient
      .from('notifications')
      .select('notification_id, user_id')
      .ilike('message_body', `%[${dedupeKey}]%`);

    const alreadyNotified = new Set((existing || []).map((r) => Number(r.user_id)));
    const remainingIds = uniqueIds.filter((id) => !alreadyNotified.has(id));
    if (!remainingIds.length) return;
    uniqueIds.splice(0, uniqueIds.length, ...remainingIds);
  }

  const taggedMessage = dedupeKey ? `${message} [${dedupeKey}]` : message;
  const rows = uniqueIds.map((uid) => ({
    user_id: uid,
    title,
    message_body: taggedMessage,
    link_url: link || null,
    channel: 'In-App',
    is_read: false,
    sent_status: 'Sent',
    sent_at: new Date().toISOString(),
  }));

  const { error } = await dbClient.from('notifications').insert(rows);
  if (error) {
    console.error('Failed to insert notifications:', error.message);
  }
}

async function getUserIdsByRole(dbClient, roleKeyword, deptId = null) {
  let query = dbClient
    .from('users')
    .select('user_id, department_id, roles!inner(role_name)')
    .eq('account_status', 'Active');

  if (deptId) {
    query = query.eq('department_id', Number(deptId));
  }

  const { data } = await query;
  const target = String(roleKeyword).toLowerCase();
  return (data || [])
    .filter((u) => {
      const rName = Array.isArray(u.roles) ? u.roles[0]?.role_name : u.roles?.role_name;
      return String(rName || '').toLowerCase().includes(target);
    })
    .map((u) => Number(u.user_id));
}

// Evaluates time-based & threshold rules whenever notifications are fetched (deduplicated)
async function evaluateScheduledNotifications(dbClient, profile) {
  const userId = Number(profile?.user_id || 0);
  const deptId = Number(profile?.department_id || 0);
  const roleId = Number(profile?.role_id || 0);
  const roleName = String(
    (Array.isArray(profile?.roles)
      ? profile.roles[0]?.role_name
      : profile?.roles?.role_name) || ''
  ).toLowerCase();

  if (!userId) return;

  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const tomorrowStr = tomorrow.toISOString().slice(0, 10);

  // 1. ISSO (role_id = 5): Data needs deletion / purge (> 5 years old)
  const isIsso =
    roleId === 5 ||
    (roleName.includes('isso') && !roleName.includes('admin office'));
  if (isIsso) {
    const fiveYearsAgo = new Date(now);
    fiveYearsAgo.setFullYear(now.getFullYear() - 5);

    const { count } = await dbClient
      .from('events')
      .select('event_id', { count: 'exact', head: true })
      .lt('created_at', fiveYearsAgo.toISOString());

    if ((count || 0) > 0) {
      const issoIds = await getUserIdsByRole(dbClient, 'isso');
      await notifyUsers(dbClient, {
        userIds: issoIds.length > 0 ? issoIds : [userId],
        title: '5-Year Data Retention Purge Due',
        message: `${count} archived event record(s) have exceeded the 5-year Data Privacy retention period and require purging.`,
        link: '/isso/retention',
        dedupeKey: `isso-purge-due-${todayStr}`,
      });
    }
  }

  // 2. ADMIN OFFICE PERSONNEL (role_id = 4): Event proposal un-updated for >= 7 days
  const isAdminOffice =
    roleId === 4 || roleName.includes('admin office');
  if (isAdminOffice) {
    const sevenDaysAgo = new Date(
      now.getTime() - 7 * 24 * 60 * 60 * 1000
    ).toISOString();

    const { data: pendingEvents } = await dbClient
      .from('events')
      .select(
        'event_id, title, event_status, updated_at, created_at, departments:organizing_department_id(department_code)'
      )
      .eq('event_status', 'Pending');

    for (const ev of pendingEvents || []) {
      const lastChange = ev.updated_at || ev.created_at;
      if (lastChange && lastChange <= sevenDaysAgo) {
        const deptObj = Array.isArray(ev.departments)
          ? ev.departments[0]
          : ev.departments;
        const deptTag = deptObj?.department_code
          ? ` [${deptObj.department_code}]`
          : '';

        await notifyUsers(dbClient, {
          userIds: [userId],
          title: 'Event Proposal Pending for 7+ Days',
          message: `Event proposal "${ev.title}" (${ev.event_id})${deptTag} has remained in "Pending" status for 7 or more days and requires Admin Office action.`,
          link: '/admin-office/event-proposals',
          dedupeKey: `admin-office-stale-7d-${ev.event_id}-${userId}`,
        });
      }
    }
  }

  // 3. ADVISER: Department data nearing purge (kept intact for later review)
  if ((roleName.includes('adviser') || roleName.includes('advisor')) && deptId) {
    const fiveYearsAgo = new Date(now);
    fiveYearsAgo.setFullYear(now.getFullYear() - 5);
    const nearingCutoff = new Date(
      fiveYearsAgo.getTime() + 30 * 24 * 60 * 60 * 1000
    );

    const { count: nearingCount } = await dbClient
      .from('events')
      .select('event_id', { count: 'exact', head: true })
      .eq('organizing_department_id', deptId)
      .gte('created_at', fiveYearsAgo.toISOString())
      .lte('created_at', nearingCutoff.toISOString());

    if ((nearingCount || 0) > 0) {
      await notifyUsers(dbClient, {
        userIds: [userId],
        title: 'Department Data Nearing 5-Year Purge',
        message: `${nearingCount} department record(s) are nearing the 5-year retention limit. You may request an archive copy before official purging.`,
        link: '/adviser/events',
        dedupeKey: `adv-nearing-purge-${deptId}-${todayStr.slice(0, 7)}-${userId}`,
      });
    }
  }

  // 4. OFFICER: Event nearing (1 day before) & Approved event unpublished for >= 2 days
  if (roleName.includes('officer') && deptId) {
    const { data: deptEvents } = await dbClient
      .from('events')
      .select(
        'event_id, title, event_status, updated_at, created_at, facility_clearances(event_date)'
      )
      .eq('organizing_department_id', deptId)
      .in('event_status', ['Approved', 'Published']);

    const twoDaysAgo = new Date(
      now.getTime() - 2 * 24 * 60 * 60 * 1000
    ).toISOString();

    for (const ev of deptEvents || []) {
      const evDate = Array.isArray(ev.facility_clearances)
        ? ev.facility_clearances[0]?.event_date
        : ev.facility_clearances?.event_date;

      if (evDate === tomorrowStr) {
        await notifyUsers(dbClient, {
          userIds: [userId],
          title: 'Upcoming Event Tomorrow',
          message: `Reminder: Your department event "${ev.title}" (${ev.event_id}) is scheduled for tomorrow (${tomorrowStr}).`,
          link: '/officers/events',
          dedupeKey: `off-nearing-${ev.event_id}-${tomorrowStr}-${userId}`,
        });
      }

      if (ev.approval_status === 'Approved') {
        const approvedAt = ev.updated_at || ev.created_at;
        if (approvedAt && approvedAt <= twoDaysAgo) {
          await notifyUsers(dbClient, {
            userIds: [userId],
            title: 'Approved Event Ready to Publish',
            message: `Event "${ev.title}" (${ev.event_id}) was approved over 2 days ago and has not been published yet.`,
            link: '/officers/publish-event',
            dedupeKey: `off-unpub-2d-${ev.event_id}-${userId}`,
          });
        }
      }
    }
  }

  // 5. STUDENT: Registered event starting tomorrow (1-day-before reminder)
  if (roleName.includes('student')) {
    const { data: studentRegs } = await dbClient
      .from('event_registrations')
      .select(
        'registration_id, registration_status, events!inner(event_id, title, facility_clearances(event_date))'
      )
      .eq('student_id', userId)
      .neq('registration_status', 'Cancelled');

    for (const reg of studentRegs || []) {
      const ev = Array.isArray(reg.events) ? reg.events[0] : reg.events;
      if (!ev) continue;

      const evDate = Array.isArray(ev.facility_clearances)
        ? ev.facility_clearances[0]?.event_date
        : ev.facility_clearances?.event_date;

      if (evDate === tomorrowStr) {
        await notifyUsers(dbClient, {
          userIds: [userId],
          title: 'Registered Event Tomorrow',
          message: `Reminder: "${ev.title}" (${ev.event_id}) that you registered for is scheduled for tomorrow (${tomorrowStr}).`,
          link: '/students/events',
          dedupeKey: `stu-nearing-${ev.event_id}-${tomorrowStr}-${userId}`,
        });
      }
    }
  }
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

async function evaluateIssoPetitionExpirationReminders(dbClient) {
  if (!dbClient) return;

  const nowMs = Date.now();
  const oneDayAheadIso = new Date(nowMs + ONE_DAY_MS).toISOString();
  const nowIso = new Date(nowMs).toISOString();

  // Find approved petitions whose 7-day temporary access expires within the next 24 hours (and hasn't already passed)
  const { data: expiringPetitions, error: petErr } = await dbClient
    .from('account_petitions')
    .select('petition_id, user_id, access_expires_at, active_email')
    .eq('status', 'Approved')
    .not('access_expires_at', 'is', null)
    .gt('access_expires_at', nowIso)
    .lte('access_expires_at', oneDayAheadIso);

  if (petErr || !Array.isArray(expiringPetitions) || expiringPetitions.length === 0) {
    return;
  }

  const issoIds = await getUserIdsByRole(dbClient, 'isso');
  if (!Array.isArray(issoIds) || issoIds.length === 0) {
    return;
  }

  const userIds = [
    ...new Set(expiringPetitions.map((p) => p.user_id).filter(Boolean)),
  ];

  let usersById = new Map();
  if (userIds.length > 0) {
    const { data: userRows } = await dbClient
      .from('users')
      .select('user_id, fullname, dwcc_id_number, email')
      .in('user_id', userIds);

    if (Array.isArray(userRows)) {
      usersById = new Map(userRows.map((u) => [u.user_id, u]));
    }
  }

  for (const pet of expiringPetitions) {
    const expiresAtDate = new Date(pet.access_expires_at);
    if (Number.isNaN(expiresAtDate.getTime())) continue;

    const userInfo = usersById.get(pet.user_id) || {};
    const displayName =
      userInfo.fullname || pet.active_email || userInfo.email || 'User';
    const displayId = userInfo.dwcc_id_number ? ` (${userInfo.dwcc_id_number})` : '';
    const formattedExpiry = expiresAtDate.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });

    await notifyUsers(dbClient, {
      userIds: issoIds,
      title: 'Temporary Access Expiring Within 24 Hours',
      message: `${displayName}${displayId}'s 7-day temporary account access will expire on ${formattedExpiry}.`,
      link: '/isso/petitions',
      dedupeKey: `isso-petition-1d-expiry-${pet.petition_id}-${expiresAtDate.toISOString()}`,
    });
  }
}

// [HELPER] Sends an approval or rejection email for an ISSO account petition via Edge Function and logs an audit entry.
async function sendPetitionDecisionEmail(dbClient, actorUser, payload = {}) {
  const recipientEmail = normalizeEmailValue(
    payload?.active_email ??
    payload?.recipientEmail ??
    payload?.email ??
    ''
  );
  const recipientName = String(
    payload?.recipientName ?? payload?.fullname ?? 'DWCC Alumnus/Alumna'
  ).trim();
  const dwccIdNumber = String(
    payload?.dwcc_id_number ?? payload?.dwccId ?? ''
  ).trim();
  const rawDecision = String(payload?.decision || '').trim();
  const decision =
    rawDecision === 'Approved'
      ? 'Approved'
      : rawDecision === 'Rejected'
        ? 'Rejected'
        : '';
  const accessWindow = String(
    payload?.access_window ?? payload?.accessWindow ?? ''
  ).trim();
  const rejectionReason = String(
    payload?.rejection_reason ?? payload?.rejectionReason ?? ''
  ).trim();
  const petitionId = payload?.petition_id ?? null;

  if (!recipientEmail || !decision) {
    return jsonResponse(
      { error: 'recipientEmail and a valid decision ("Approved" or "Rejected") are required.' },
      400
    );
  }

  if (decision === 'Rejected' && !rejectionReason) {
    return jsonResponse(
      { error: 'rejection_reason is required when decision is "Rejected".' },
      400
    );
  }

  const subject =
    String(payload?.subject || '').trim() ||
    (decision === 'Approved'
      ? 'DWCC Account Petition Approved — 7-Day Certificate Access'
      : 'DWCC Account Petition Update — Request Rejected');

  const messageBody =
    String(payload?.messageBody ?? payload?.message_body ?? '').trim() ||
    (decision === 'Approved'
      ? [
        `Hello ${recipientName}${dwccIdNumber ? ` (${dwccIdNumber})` : ''},`,
        '',
        'Your petition for temporary account access has been APPROVED by the Information Systems & Security Office (ISSO).',
        accessWindow ? `Access Window: ${accessWindow}` : '',
        'Scope: Read-only access to your existing certificates only. Event registration, profile edits, and new submissions remain disabled.',
        'Your temporary access will expire automatically at the end of the 7-day window.',
        '',
        '— DWCC Information Systems & Security Office (ISSO)',
      ]
        .filter(Boolean)
        .join('\n')
      : [
        `Hello ${recipientName}${dwccIdNumber ? ` (${dwccIdNumber})` : ''},`,
        '',
        'Your petition for temporary account access has been REJECTED by the Information Systems & Security Office (ISSO).',
        `Reason: ${rejectionReason}`,
        'No temporary read-only certificate access was granted for this request.',
        '',
        '— DWCC Information Systems & Security Office (ISSO)',
      ].join('\n'));

  const { data: fnData, error: fnErr } = await dbClient.functions.invoke(
    'send-petition-decision',
    {
      body: {
        petition_id: petitionId,
        recipientEmail,
        recipientName,
        dwcc_id_number: dwccIdNumber || null,
        decision,
        accessWindow: decision === 'Approved' ? accessWindow || null : null,
        rejectionReason: decision === 'Rejected' ? rejectionReason : null,
        subject,
        messageBody,
      },
    }
  );

  if (fnErr) {
    return jsonResponse(
      { error: fnErr.message || 'Failed to invoke send-petition-decision function.' },
      400
    );
  }

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: actorUser?.user_id ?? null,
    action_performed:
      `ISSO_PETITION_EMAIL_${decision.toUpperCase()}|${petitionId ?? 'NONE'}|${recipientEmail}`.slice(
        0,
        255
      ),
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  return jsonResponse({
    data: {
      sent: true,
      recipientEmail,
      decision,
      providerResponse: fnData ?? null,
    },
  });
}

async function handleGetEventAttendanceAndRegs(payload, profile, dbClient) {
  if (!profile?.user_id) {
    return { error: 'Unauthorized: Valid session required.', status: 401 };
  }

  const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
  if (!eventId) {
    return { error: 'Event ID is required.', status: 400 };
  }

  // 1. Fetch event details
  const { data: eventRow, error: evErr } = await dbClient
    .from('events')
    .select(
      `
      event_id,
      title,
      school_year,
      semester,
      organizing_department_id,
      audience_scope,
      is_paid_event,
      registration_fee,
      max_registration_limit,
      registration_deadline,
      event_status,
      evaluation_unlocked
      `
    )
    .eq('event_id', eventId)
    .maybeSingle();

  if (evErr) {
    return { error: `Failed to load event: ${evErr.message}`, status: 500 };
  }
  if (!eventRow) {
    return { error: 'Event not found.', status: 404 };
  }

  // 2. Fetch registrations with student profile info
  const { data: regRows, error: regErr } = await dbClient
    .from('event_registrations')
    .select(
      `
      registration_id,
      event_id,
      student_id,
      registration_timestamp,
      registration_status,
      receipt_file_path,
      payment_reference_no,
      verified_by_officer_id,
      users:student_id (
        user_id,
        fullname,
        dwcc_id_number,
        email,
        department_id
      )
      `
    )
    .eq('event_id', eventId)
    .order('registration_timestamp', { ascending: false });

  if (regErr) {
    return {
      error: `Failed to load registrations: ${regErr.message}`,
      status: 500,
    };
  }

  // 3. Fetch attendance logs with student profile info (columns match attendance_logs schema)
  const { data: attRows, error: attErr } = await dbClient
    .from('attendance_logs')
    .select(
      `
      attendance_id,
      event_id,
      student_id,
      check_in_timestamp,
      participant_type,
      verified_by_officer_id,
      users:student_id (
        user_id,
        fullname,
        dwcc_id_number,
        email,
        department_id
      )
      `
    )
    .eq('event_id', eventId)
    .order('check_in_timestamp', { ascending: false });

  if (attErr) {
    return {
      error: `Failed to load attendance logs: ${attErr.message}`,
      status: 500,
    };
  }

  // 4. Resolve active masterlist for event department/term
  const targetDeptId = Number(
    eventRow.organizing_department_id ?? profile?.department_id ?? 0
  );
  const targetSY = String(
    payload?.schoolYear ?? payload?.school_year ?? eventRow.school_year ?? ''
  ).trim();
  const targetSem = String(
    payload?.semester ?? eventRow.semester ?? ''
  ).trim();

  let activeMlId = null;
  if (targetDeptId > 0) {
    let mlQuery = dbClient
      .from('masterlists')
      .select('masterlist_id, is_active, school_year, semester')
      .eq('department_id', targetDeptId)
      .order('is_active', { ascending: false })
      .order('uploaded_at', { ascending: false })
      .limit(1);

    if (targetSY) mlQuery = mlQuery.eq('school_year', targetSY);
    if (targetSem) mlQuery = mlQuery.eq('semester', targetSem);

    const { data: mlRows } = await mlQuery;
    activeMlId = mlRows?.[0]?.masterlist_id ?? null;

    if (!activeMlId && (targetSY || targetSem)) {
      const { data: fallbackMlRows } = await dbClient
        .from('masterlists')
        .select('masterlist_id')
        .eq('department_id', targetDeptId)
        .order('is_active', { ascending: false })
        .order('uploaded_at', { ascending: false })
        .limit(1);
      activeMlId = fallbackMlRows?.[0]?.masterlist_id ?? null;
    }
  }

  // 5. Enrich attendance logs with masterlist_entries using joined users.dwcc_id_number
  const lookupIds = Array.from(
    new Set(
      (attRows || [])
        .map((a) => {
          const u = Array.isArray(a.users) ? a.users[0] : a.users;
          return String(u?.dwcc_id_number || '').trim();
        })
        .filter(Boolean)
    )
  );

  const masterlistById = new Map();
  if (lookupIds.length > 0) {
    let entryQuery = dbClient
      .from('masterlist_entries')
      .select('masterlist_id, dwcc_id_number, full_name, course_and_year')
      .in('dwcc_id_number', lookupIds);

    if (activeMlId) {
      entryQuery = entryQuery.eq('masterlist_id', activeMlId);
    }

    const { data: mlRows } = await entryQuery;
    (mlRows || []).forEach((m) => {
      const key = String(m.dwcc_id_number || '').trim().toLowerCase();
      if (key && !masterlistById.has(key)) {
        masterlistById.set(key, m);
      }
    });
  }

  const enrichedAttendanceLogs = (attRows || []).map((a) => {
    const u = Array.isArray(a.users) ? a.users[0] : a.users;
    const idNum = String(u?.dwcc_id_number || '').trim();
    const ml = masterlistById.get(idNum.toLowerCase()) || null;
    const resolvedName =
      String(u?.fullname || '').trim() ||
      String(ml?.full_name || '').trim() ||
      idNum ||
      'Student';

    return {
      ...a,
      dwcc_id_number: idNum || '—',
      fullname: resolvedName,
      course_and_year: ml?.course_and_year || 'Enrolled Student',
      masterlist_entry: ml,
    };
  });

  return {
    data: {
      event: eventRow,
      registrations: regRows || [],
      attendanceLogs: enrichedAttendanceLogs,
    },
  };
}


async function handleValidateEventRegistration(payload, profile, dbClient) {
  const officerId = Number(profile?.user_id || 0);
  if (!officerId) {
    return { error: 'Unauthorized: Valid officer session required.', status: 401 };
  }

  const registrationId = Number(
    payload?.registrationId ?? payload?.registration_id ?? 0
  );
  const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
  const rawNextStatus = String(
    payload?.status ?? payload?.registration_status ?? ''
  ).trim();

  if (!registrationId || !eventId) {
    return {
      error: 'registrationId and eventId are required.',
      status: 400,
    };
  }

  // Normalize rejection status to match your CHECK constraint
  const nextStatus =
    rawNextStatus === 'Rejected' ? 'Payment Rejected' : rawNextStatus;

  if (!ALLOWED_VALIDATION_STATUSES.has(nextStatus)) {
    return {
      error: `Invalid target registration status: "${rawNextStatus}".`,
      status: 400,
    };
  }

  // 1. Verify existing registration & event
  const { data: regRow, error: regErr } = await dbClient
    .from('event_registrations')
    .select(
      `
      registration_id,
      event_id,
      student_id,
      registration_status,
      payment_reference_no,
      receipt_file_path
      `
    )
    .eq('registration_id', registrationId)
    .eq('event_id', eventId)
    .maybeSingle();

  if (regErr) {
    return { error: `Failed to lookup registration: ${regErr.message}`, status: 500 };
  }
  if (!regRow) {
    return { error: 'Registration record not found.', status: 404 };
  }

  const { data: evRow, error: evErr } = await dbClient
    .from('events')
    .select('event_id, title, organizing_department_id, max_registration_limit')
    .eq('event_id', eventId)
    .maybeSingle();

  if (evErr || !evRow) {
    return { error: 'Event not found.', status: 404 };
  }

  // Department guard when profile has a department_id
  const officerDeptId = Number(profile?.department_id || 0);
  const eventDeptId = Number(evRow.organizing_department_id || 0);
  if (officerDeptId > 0 && eventDeptId > 0 && officerDeptId !== eventDeptId) {
    return {
      error: 'Forbidden: You can only validate registrations for your own department.',
      status: 403,
    };
  }

  // 2. If approving to 'Registered', enforce max_registration_limit across already 'Registered' slots
  if (
    nextStatus === 'Registered' &&
    String(regRow.registration_status || '').trim() !== 'Registered'
  ) {
    const cap = Number(evRow.max_registration_limit || 0);
    if (cap > 0) {
      const { count, error: cntErr } = await dbClient
        .from('event_registrations')
        .select('registration_id', { count: 'exact', head: true })
        .eq('event_id', eventId)
        .eq('registration_status', 'Registered');

      if (cntErr) {
        return { error: `Failed to check event capacity: ${cntErr.message}`, status: 500 };
      }

      if ((count ?? 0) >= cap) {
        return {
          error: 'Cannot approve registration: event has reached its maximum registration limit.',
          status: 409,
        };
      }
    }
  }

  // 3. Update registration status and verifying officer
  const { data: updatedReg, error: updErr } = await dbClient
    .from('event_registrations')
    .update({
      registration_status: nextStatus,
      verified_by_officer_id: officerId,
    })
    .eq('registration_id', registrationId)
    .select(
      `
      registration_id,
      event_id,
      student_id,
      registration_timestamp,
      registration_status,
      receipt_file_path,
      payment_reference_no,
      verified_by_officer_id
      `
    )
    .single();

  if (updErr) {
    return {
      error: `Failed to update registration status: ${updErr.message}`,
      status: 500,
    };
  }

  // 4. Write audit log entry
  try {
    await dbClient.from('audit_logs').insert({
      user_id: officerId,
      action_performed:
        `EVENT_REGISTRATION_VALIDATED|${eventId}|REG_${registrationId}|STUDENT_${regRow.student_id}|${nextStatus}`.slice(
          0,
          255
        ),
    });
  } catch {
    // Non-blocking audit log fallback
  }

  return {
    data: {
      registration: updatedReg,
      registration_status: nextStatus,
    },
  };
}


function buildCertificateCode(eventId = 'EVT', studentId = 0) {
  const cleanEv =
    String(eventId || 'EVT')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 14) || 'EVT';
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  return `CERT-${cleanEv}-${studentId || 'STU'}-${rand}`;
}

function renderCertificateTemplateMessage(
  templateStr = '',
  { studentName = '', eventTitle = '', eventDate = '', certificateCode = '', departmentName = '' } = {}
) {
  const base =
    String(templateStr || '').trim() ||
    'Congratulations {{student_name}}! Thank you for participating in {{event_title}} on {{event_date}}. Your certificate is ready with verification code {{certificate_code}}.';

  return base
    .replace(/\{\{\s*student_name\s*\}\}/gi, studentName)
    .replace(/\{\{\s*fullname\s*\}\}/gi, studentName)
    .replace(/\{\{\s*event_title\s*\}\}/gi, eventTitle)
    .replace(/\{\{\s*event_date\s*\}\}/gi, eventDate || 'Event Date')
    .replace(/\{\{\s*certificate_code\s*\}\}/gi, certificateCode)
    .replace(/\{\{\s*department_name\s*\}\}/gi, departmentName || 'DWCC');
}

async function resolveStudentFullNameAndEmail(dbClient, studentId, profile) {
  let fullname = String(profile?.fullname || '').trim();
  let email = String(profile?.email || '').trim().toLowerCase();
  let dwccIdNumber = String(profile?.dwcc_id_number || '').trim();

  if (!fullname || !email || !dwccIdNumber) {
    const { data: userRow } = await dbClient
      .from('users')
      .select('fullname, email, dwcc_id_number')
      .eq('user_id', studentId)
      .maybeSingle();

    if (userRow) {
      if (!fullname) fullname = String(userRow.fullname || '').trim();
      if (!email) email = String(userRow.email || '').trim().toLowerCase();
      if (!dwccIdNumber) dwccIdNumber = String(userRow.dwcc_id_number || '').trim();
    }
  }

  if (!fullname && dwccIdNumber) {
    const safeId =
      typeof sanitizeFilterValue === 'function'
        ? sanitizeFilterValue(dwccIdNumber)
        : dwccIdNumber.replace(/[%_*,().]/g, '');

    const { data: mlRow } = await dbClient
      .from('masterlist_entries')
      .select('full_name')
      .ilike('dwcc_id_number', safeId)
      .order('entry_id', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (mlRow?.full_name) {
      fullname = String(mlRow.full_name).trim();
    }
  }

  return {
    fullname: fullname || 'DWCC Student',
    email,
    dwccIdNumber,
  };
}

async function resolveCertificateSignedUrl(dbClient, storagePath = '') {
  const cleanPath = String(storagePath || '').trim();
  if (!cleanPath) return '';
  if (/^https?:\/\//i.test(cleanPath)) return cleanPath;

  for (const bucket of ['issued-certificates', 'event-banners']) {
    const { data, error } = await dbClient.storage
      .from(bucket)
      .createSignedUrl(cleanPath, 60 * 60 * 24 * 7);
    if (!error && data?.signedUrl) {
      return data.signedUrl;
    }
  }
  return '';
}

async function issueCertificateAndEmailStudent(
  dbClient,
  {
    studentId,
    eventId,
    profile,
    existingCertificateId = null,
    pdfBase64 = '',
    pdfFilePath = '',
    certificateUrl = '',
    ctx = null,
  }
) {
  const { data: evRow, error: evErr } = await dbClient
    .from('events')
    .select(`
      event_id,
      title,
      school_year,
      semester,
      organizing_department_id,
      departments:organizing_department_id (
        department_id,
        department_code,
        department_name
      ),
      facility_clearances (
        event_date,
        clearance_status,
        venues ( venue_name )
      )
    `)
    .eq('event_id', eventId)
    .maybeSingle();

  if (evErr || !evRow) {
    return {
      error: evErr?.message || 'Event not found for certificate issuance.',
      status: 404,
    };
  }

  const existingCertQuery = existingCertificateId
    ? dbClient
      .from('issued_certificates')
      .select('*')
      .eq('certificate_id', existingCertificateId)
      .maybeSingle()
    : dbClient
      .from('issued_certificates')
      .select('*')
      .eq('event_id', eventId)
      .eq('student_id', studentId)
      .order('certificate_id', { ascending: false })
      .limit(1)
      .maybeSingle();

  const [studentInfo, tplRes, existingCertRes] = await Promise.all([
    resolveStudentFullNameAndEmail(dbClient, studentId, profile),
    dbClient
      .from('certificate_templates')
      .select('*')
      .eq('event_id', eventId)
      .order('cert_template_id', { ascending: false })
      .limit(1)
      .maybeSingle(),
    existingCertQuery,
  ]);

  const tplRow = tplRes?.data || null;
  const existingCert = existingCertRes?.data || null;

  const clearances = Array.isArray(evRow.facility_clearances)
    ? evRow.facility_clearances
    : evRow.facility_clearances
      ? [evRow.facility_clearances]
      : [];
  const primaryFc =
    clearances.find((c) => c.clearance_status === 'Approved') ||
    clearances.find((c) => c.clearance_status === 'No Approval Required') ||
    clearances[0] ||
    null;
  const venueObj = Array.isArray(primaryFc?.venues)
    ? primaryFc.venues[0]
    : primaryFc?.venues || null;
  const deptObj = Array.isArray(evRow.departments)
    ? evRow.departments[0]
    : evRow.departments || null;

  const eventDate = primaryFc?.event_date || '';
  const venueName = venueObj?.venue_name || 'Campus Facility';
  const departmentName =
    deptObj?.department_name || 'Divine Word College of Calapan';

  const isReissue = Boolean(existingCert?.certificate_id);
  const certificateCode =
    existingCert?.certificate_code || buildCertificateCode(eventId, studentId);
  const nowIso = new Date().toISOString();
  const issuedAtIso = isReissue ? nowIso : existingCert?.issued_at || nowIso;

  const hasExplicitFilePath = Boolean(
    String(pdfFilePath || '').trim() || String(existingCert?.pdf_file_path || '').trim()
  );
  const storagePath =
    String(pdfFilePath || existingCert?.pdf_file_path || '').trim() ||
    `issued/${eventId}/${studentId}-${certificateCode}.pdf`;

  const providedUrl = String(certificateUrl || '').trim();
  const cleanPdfBase64 = String(pdfBase64 || '').trim() || null;

  const resolvedDownloadUrl =
    providedUrl ||
    (hasExplicitFilePath ? await resolveCertificateSignedUrl(dbClient, storagePath) : '');

  const renderedMessage = renderCertificateTemplateMessage(
    tplRow?.delivery_message,
    {
      studentName: studentInfo.fullname,
      eventTitle: evRow.title,
      eventDate,
      certificateCode,
      departmentName,
    }
  );

  let savedCert = existingCert || null;
  if (isReissue) {
    const { data: updatedCert, error: updCertErr } = await dbClient
      .from('issued_certificates')
      .update({
        certificate_code: certificateCode,
        issued_student_fullname: studentInfo.fullname,
        pdf_file_path: storagePath,
        email_dispatch_status: 'Pending',
        issued_at: issuedAtIso,
      })
      .eq('certificate_id', existingCert.certificate_id)
      .select()
      .single();

    if (updCertErr) {
      return {
        error: `Failed to update issued certificate: ${updCertErr.message}`,
        status: 500,
      };
    }
    savedCert = updatedCert;
  } else {
    const { data: insertedCert, error: insCertErr } = await dbClient
      .from('issued_certificates')
      .insert({
        event_id: eventId,
        student_id: studentId,
        certificate_code: certificateCode,
        issued_student_fullname: studentInfo.fullname,
        pdf_file_path: storagePath,
        email_dispatch_status: 'Pending',
        issued_at: issuedAtIso,
      })
      .select()
      .single();

    if (insCertErr) {
      return {
        error: `Failed to issue certificate: ${insCertErr.message}`,
        status: 500,
      };
    }
    savedCert = insertedCert;
  }

  let emailSent = false;
  let emailError = null;
  const normalizedEmail = String(studentInfo.email || '').trim().toLowerCase();

  if (!normalizedEmail) {
    emailError = 'Student email address is missing.';
  } else if (!/@dwcc\.edu\.ph$/i.test(normalizedEmail)) {
    emailError = `Certificate email must be sent to an official @dwcc.edu.ph address (found: ${normalizedEmail}).`;
  } else {
    const { data: fnData, error: fnErr } = await dbClient.functions.invoke(
      'generate-certificate',
      {
        body: {
          certificate_id: savedCert.certificate_id,
          certificateId: savedCert.certificate_id,
          event_id: evRow.event_id,
          eventId: evRow.event_id,
          student_id: studentId,
          studentId,
          recipient_email: normalizedEmail,
          recipientEmail: normalizedEmail,
          email: normalizedEmail,
          student_name: studentInfo.fullname,
          studentName: studentInfo.fullname,
          fullname: studentInfo.fullname,
          dwcc_id_number: studentInfo.dwccIdNumber || null,
          event_title: evRow.title,
          eventTitle: evRow.title,
          event_date: eventDate || null,
          eventDate: eventDate || null,
          venue_name: venueName || null,
          venueName: venueName || null,
          department_name: departmentName || null,
          departmentName: departmentName || null,
          certificate_code: certificateCode,
          certificateCode,
          pdf_base64: cleanPdfBase64,
          pdfBase64: cleanPdfBase64,
          pdf_file_path: storagePath,
          certificate_url: resolvedDownloadUrl || null,
          certificateUrl: resolvedDownloadUrl || null,
          certificate_message: renderedMessage,
          message: renderedMessage,
        },
      }
    );

    if (fnErr || fnData?.success === false) {
      emailError =
        fnData?.error ||
        fnErr?.message ||
        'generate-certificate Edge Function failed.';
    } else {
      emailSent = true;
    }
  }

  const dispatchStatus = emailSent ? 'Sent' : 'Failed';
  const { data: finalizedCert } = await dbClient
    .from('issued_certificates')
    .update({ email_dispatch_status: dispatchStatus })
    .eq('certificate_id', savedCert.certificate_id)
    .select()
    .single();

  savedCert = finalizedCert || {
    ...savedCert,
    email_dispatch_status: dispatchStatus,
  };

  const sideEffectsPromise = (async () => {
    try {
      await dbClient.from('audit_logs').insert({
        user_id: studentId,
        action_performed:
          `CERTIFICATE_ISSUED|${eventId}|${certificateCode}|${studentInfo.fullname}|EMAIL_${emailSent ? 'SENT' : 'FAILED'}`.slice(
            0,
            255
          ),
      });
    } catch (err) {
      console.warn('Failed to write certificate audit log:', err);
    }

    if (typeof notifyUsers === 'function') {
      try {
        await notifyUsers(dbClient, {
          userIds: [studentId],
          title: `Certificate Issued: ${evRow.title}`,
          message: emailSent
            ? `Your certificate (${certificateCode}) for "${evRow.title}" has been generated and sent to ${normalizedEmail}.`
            : `Your certificate (${certificateCode}) for "${evRow.title}" has been generated. Email dispatch status: ${dispatchStatus} (${emailError || 'check email settings'}).`,
          link: '/students/certificates',
          dedupeKey: `stu-cert-issued-${eventId}-${studentId}-${certificateCode}`,
        });
      } catch (err) {
        console.warn('Failed to send certificate notification:', err);
      }
    }
  })();

  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(sideEffectsPromise);
  } else {
    await sideEffectsPromise;
  }

  return {
    data: {
      certificate: {
        ...savedCert,
        issued_student_fullname: studentInfo.fullname,
        recipient_email: normalizedEmail,
        certificate_url: resolvedDownloadUrl || null,
        email_sent: emailSent,
        email_error: emailError,
      },
      emailSent,
      emailError,
      recipientEmail: normalizedEmail,
    },
  };
}

// ==========================================================
// Public Proxy Action Handler (No Session Required)
// ==========================================================
async function handlePublicAction(
  action,
  payload,
  { dbClient, authClient, env = null }
) {
  if (!dbClient) {
    return jsonResponse({ error: 'Database client is not configured.' }, 500);
  }

  if (action === 'getDepartments') {
    const { data, error } = await dbClient
      .from('departments')
      .select('department_id, department_code, department_name')
      .order('department_code', { ascending: true });

    if (error) {
      return jsonResponse(
        { error: `Failed to load departments: ${error.message}` },
        500
      );
    }
    return jsonResponse({ data: data ?? [] });
  }

  if (action === 'getPublicLandingData') {
    const { data: departments, error: deptErr } = await dbClient
      .from('departments')
      .select('department_id, department_code, department_name')
      .order('department_name', { ascending: true });

    if (deptErr) {
      return jsonResponse(
        { error: `Failed to load landing data: ${deptErr.message}` },
        500
      );
    }
    return jsonResponse({ data: { departments: departments ?? [] } });
  }

  if (action === 'verifyPublicCredential') {
    const rawCode = String(payload?.code || payload?.query || '').trim();
    const cleanCode = rawCode.replace(/[^A-Za-z0-9_-]/g, '');
    if (!cleanCode) {
      return jsonResponse(
        { error: 'A certificate code or event ID is required.' },
        400
      );
    }

    const queryClient = dbClient;

    const upperCode = cleanCode.toUpperCase();
    const { data: certRow, error: certErr } = await queryClient
      .from('issued_certificates')
      .select('*')
      .or(`certificate_code.eq.${upperCode},certificate_code.eq.${cleanCode}`)
      .limit(1)
      .maybeSingle();

    if (certErr) {
      return jsonResponse(
        { error: `Certificate lookup error: ${certErr.message}` },
        500
      );
    }

    if (certRow) {
      const [{ data: userRow }, { data: eventRow }] = await Promise.all([
        certRow.student_id
          ? queryClient
            .from('users')
            .select('*')
            .eq('user_id', certRow.student_id)
            .maybeSingle()
          : certRow.dwcc_id_number
            ? queryClient
              .from('users')
              .select('*')
              .eq('dwcc_id_number', certRow.dwcc_id_number)
              .maybeSingle()
            : Promise.resolve({ data: null }),
        certRow.event_id
          ? queryClient
            .from('events')
            .select(
              `
                event_id,
                title,
                organizing_department_id,
                departments:organizing_department_id ( department_name, department_code )
              `
            )
            .eq('event_id', certRow.event_id)
            .maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      // Resolve name from certificate row first, then users row (first+last or fullname)
      let resolvedName = String(
        certRow.issued_student_fullname ??
        certRow.student_name ??
        certRow.recipient_name ??
        userRow?.fullname ??
        userRow?.full_name ??
        [userRow?.first_name, userRow?.last_name].filter(Boolean).join(' ') ??
        ''
      ).trim();

      // Fallback to masterlist_entries if student has no users row yet
      let resolvedIdNumber =
        userRow?.dwcc_id_number || certRow.dwcc_id_number || '';

      if (!resolvedName && resolvedIdNumber) {
        const { data: mlRow } = await queryClient
          .from('masterlist_entries')
          .select('*')
          .eq('dwcc_id_number', resolvedIdNumber)
          .limit(1)
          .maybeSingle();

        if (mlRow) {
          resolvedName = String(
            mlRow.fullname ??
            mlRow.full_name ??
            [mlRow.first_name, mlRow.last_name].filter(Boolean).join(' ') ??
            ''
          ).trim();
        }
      }

      const finalName = resolvedName || 'DWCC Student';
      const normalizedUser = {
        ...(userRow || {}),
        fullname: finalName,
        full_name: finalName,
        dwcc_id_number: resolvedIdNumber,
      };

      return jsonResponse({
        data: {
          kind: 'certificate',
          type: 'certificate',
          valid: true,
          record: {
            ...certRow,
            student_name: finalName,
            recipient_name: finalName,
            fullname: finalName,
            issued_student_fullname: finalName,
            dwcc_id_number: resolvedIdNumber,
            users: normalizedUser,
            events: eventRow || null,
          },
        },
      });
    }

    const isNumericId = /^\d+$/.test(cleanCode);
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        cleanCode
      );

    if (isNumericId || isUuid) {
      const { data: evRow, error: evErr } = await queryClient
        .from('events')
        .select(
          `
          event_id,
          title,
          event_status,
          audience_scope,
          departments:organizing_department_id ( department_name, department_code )
        `
        )
        .eq('event_id', isNumericId ? Number(cleanCode) : cleanCode)
        .maybeSingle();

      if (evErr) {
        return jsonResponse(
          { error: `Event lookup error: ${evErr.message}` },
          500
        );
      }

      if (evRow) {
        return jsonResponse({
          data: { kind: 'event', type: 'event', valid: true, record: evRow },
        });
      }
    }

    return jsonResponse(
      { error: 'No matching certificate or event record found.' },
      404
    );
  }

if (action === 'requestSignupOtp') {
  const adminClient =
    typeof supabaseAdmin !== 'undefined' && supabaseAdmin
      ? supabaseAdmin
      : dbClient;

  if (!adminClient) {
    return jsonResponse(
      { error: 'Database client is not configured.' },
      500
    );
  }

  const dwccIdNumber = String(
    payload?.dwcc_id_number ?? payload?.dwccId ?? payload?.dwccIdNumber ?? ''
  ).trim();
  const email =
    typeof normalizeEmailValue === 'function'
      ? normalizeEmailValue(payload?.email || '')
      : String(payload?.email ?? '').trim().toLowerCase();
  const fullname = String(payload?.fullname ?? '').trim();

  if (!dwccIdNumber || !email) {
    return jsonResponse(
      { error: 'DWCC ID number and email are required to request OTP.' },
      400
    );
  }

  const escapeLike = (val) =>
    (typeof sanitizeFilterValue === 'function'
      ? sanitizeFilterValue(val)
      : String(val || '').trim()
    ).replace(/[%_]/g, '\\$&');

  const safeDwcc = escapeLike(dwccIdNumber);
  const safeEmail = escapeLike(email);

  // Reject if an account already exists
  const { data: existingUser, error: userErr } = await adminClient
    .from('users')
    .select('user_id, dwcc_id_number, email, account_status')
    .or(`dwcc_id_number.ilike.${safeDwcc},email.ilike.${safeEmail}`)
    .limit(1)
    .maybeSingle();

  if (userErr) {
    return jsonResponse(
      { error: `Failed to verify existing account: ${userErr.message}` },
      500
    );
  }

  if (existingUser) {
    if (
      String(existingUser.account_status || '').trim().toLowerCase() === 'closed'
    ) {
      return jsonResponse(
        {
          error: 'This account is closed and cannot register again.',
          code: 'ACCOUNT_CLOSED',
        },
        403
      );
    }
    return jsonResponse(
      {
        error:
          'An account with this DWCC ID or email already exists. Please sign in instead.',
        code: 'ACCOUNT_EXISTS',
      },
      409
    );
  }

  // Gate 1: ISSO must have an active academic year & semester set
  const { data: activeTerm, error: termErr } = await adminClient
    .from('academic_years')
    .select('academic_year_id, school_year, active_semester, created_at')
    .eq('is_active', true)
    .order('academic_year_id', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (termErr) {
    return jsonResponse(
      { error: `Failed to verify active academic term: ${termErr.message}` },
      500
    );
  }

  if (!activeTerm) {
    return jsonResponse(
      {
        error:
          'Sign-up is unavailable until ISSO activates a new academic year and semester.',
        code: 'NO_ACTIVE_TERM',
      },
      403
    );
  }

  const normSY = (v = '') =>
    String(v || '')
      .replace(/\s*[–—-]\s*/g, '-')
      .replace(/\s+/g, '')
      .trim();

  const activeSY = normSY(activeTerm.school_year);
  const activeSem = String(activeTerm.active_semester || '')
    .trim()
    .toLowerCase();

  // Gate 2: Department officer must have an active masterlist for the current term
  const { data: activeMasterlists, error: mlErr } = await adminClient
    .from('masterlists')
    .select(
      'masterlist_id, department_id, school_year, semester, is_active, uploaded_at, masterlist_entries ( entry_id, dwcc_id_number, full_name, email, verification_status )'
    )
    .eq('is_active', true)
    .order('uploaded_at', { ascending: false });

  if (mlErr) {
    return jsonResponse(
      { error: `Failed to verify active masterlist: ${mlErr.message}` },
      500
    );
  }

  const currentTermMasterlists = (activeMasterlists || []).filter((ml) => {
    const mlSY = normSY(ml?.school_year);
    const mlSem = String(ml?.semester || '').trim().toLowerCase();
    const matchesSY = !activeSY || !mlSY || mlSY === activeSY;
    const matchesSem = !activeSem || !mlSem || mlSem === activeSem;
    return matchesSY && matchesSem;
  });

  if (currentTermMasterlists.length === 0) {
    return jsonResponse(
      {
        error:
          'No active department masterlist has been uploaded for the current academic term yet.',
        code: 'MASTERLIST_NOT_UPDATED',
      },
      403
    );
  }

  const dwccLower = dwccIdNumber.toLowerCase();
  let matchedEntry = null;
  for (const ml of currentTermMasterlists) {
    const found = (ml.masterlist_entries || []).find(
      (e) => String(e.dwcc_id_number || '').trim().toLowerCase() === dwccLower
    );
    if (found) {
      matchedEntry = found;
      break;
    }
  }

  if (!matchedEntry) {
    return jsonResponse(
      {
        error:
          'Your DWCC ID was not found in the active masterlist for the current term. Contact your department officer.',
        code: 'NOT_IN_TERM_MASTERLIST',
      },
      403
    );
  }

  const canonicalDwcc = matchedEntry.dwcc_id_number || dwccIdNumber;
  const resolvedFullname = fullname || matchedEntry.full_name || '';

  if (typeof issueAndSendSignUpOtp !== 'function') {
    return jsonResponse(
      { error: 'OTP delivery helper is not configured on the server.' },
      500
    );
  }

  const otpResult = await issueAndSendSignUpOtp(adminClient, {
    email,
    dwccIdNumber: canonicalDwcc,
    fullname: resolvedFullname,
  });

  if (!otpResult?.sent) {
    return jsonResponse(
      { error: otpResult?.error || 'Unable to send sign-up OTP.' },
      500
    );
  }

  return jsonResponse({
    data: {
      sent: true,
      otpSent: true,
      email,
      dwcc_id_number: canonicalDwcc,
      school_year: activeTerm.school_year,
      active_semester: activeTerm.active_semester,
      expires_at: otpResult.expires_at ?? null,
    },
  });
}

if (action === 'verifySignUpOtp') {
  if (!dbClient) {
    return jsonResponse(
      { error: 'Database client is not configured.' },
      500
    );
  }

  const email =
    typeof normalizeEmailValue === 'function'
      ? normalizeEmailValue(payload?.email || '')
      : String(payload?.email ?? '').trim().toLowerCase();
  const otp = String(
    payload?.otp ?? payload?.otpCode ?? payload?.otp_code ?? ''
  ).trim();

  if (!email || !otp) {
    return jsonResponse({ error: 'Email and OTP are required.' }, 400);
  }

  const { data: otpRow, error: otpErr } = await dbClient
    .from('signup_otps')
    .select('otp_id, email, dwcc_id_number, otp_hash, expires_at, used_at')
    .eq('email', email)
    .is('used_at', null)
    .order('otp_id', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (otpErr) {
    return jsonResponse(
      { error: `Failed to verify OTP: ${otpErr.message}` },
      500
    );
  }

  if (!otpRow) {
    return jsonResponse(
      {
        error: 'No active OTP found for this email. Please request a new OTP.',
      },
      400
    );
  }

  if (new Date(otpRow.expires_at).getTime() <= Date.now()) {
    return jsonResponse(
      {
        error: 'This OTP has expired. Please click Resend OTP for a new code.',
      },
      400
    );
  }

  const hashFn =
    typeof hashOtpValue === 'function' ? hashOtpValue : hashOtpCode;
  const incomingHash = await hashFn(otp);
  if (incomingHash !== otpRow.otp_hash) {
    return jsonResponse({ error: 'Invalid OTP code. Please try again.' }, 400);
  }

  const nowIso = new Date().toISOString();

  const { error: markUsedErr } = await dbClient
    .from('signup_otps')
    .update({ used_at: nowIso })
    .eq('otp_id', otpRow.otp_id)
    .is('used_at', null);

  if (markUsedErr) {
    return jsonResponse(
      { error: `Failed to finalize OTP verification: ${markUsedErr.message}` },
      500
    );
  }

  const safeEmail =
    typeof sanitizeFilterValue === 'function'
      ? sanitizeFilterValue(email)
      : email;

  const { data: userRow, error: userLookupErr } = await dbClient
    .from('users')
    .select(
      'user_id, auth_user_id, dwcc_id_number, department_id, email, account_status'
    )
    .ilike('email', safeEmail)
    .maybeSingle();

  if (userLookupErr) {
    return jsonResponse(
      { error: `Failed to load user account: ${userLookupErr.message}` },
      500
    );
  }

  if (
    String(userRow?.account_status || '').trim().toLowerCase() === 'closed'
  ) {
    return jsonResponse(
      {
        error: 'This account is closed and cannot be activated.',
        code: 'ACCOUNT_CLOSED',
      },
      403
    );
  }

  if (userRow?.user_id) {
    const { error: activateErr } = await dbClient
      .from('users')
      .update({
        account_status: 'Active',
        inactivated_at: null,
      })
      .eq('user_id', userRow.user_id);

    if (activateErr) {
      return jsonResponse(
        { error: `Failed to activate user account: ${activateErr.message}` },
        500
      );
    }
  }

  const targetDwcc = String(
    userRow?.dwcc_id_number || otpRow?.dwcc_id_number || ''
  )
    .trim()
    .toLowerCase();

  if (targetDwcc) {
    let mlQuery = dbClient
      .from('masterlists')
      .select('masterlist_id, masterlist_entries ( entry_id, dwcc_id_number )')
      .eq('is_active', true);

    if (userRow?.department_id) {
      mlQuery = mlQuery.eq('department_id', userRow.department_id);
    }

    const { data: activeMasterlists, error: mlErr } = await mlQuery;
    if (mlErr) {
      return jsonResponse(
        { error: `Failed to update masterlist entries: ${mlErr.message}` },
        500
      );
    }

    const matchedEntryIds = [];
    for (const ml of activeMasterlists || []) {
      for (const entry of ml.masterlist_entries || []) {
        if (
          String(entry.dwcc_id_number || '').trim().toLowerCase() ===
            targetDwcc &&
          entry.entry_id
        ) {
          matchedEntryIds.push(entry.entry_id);
        }
      }
    }

    if (matchedEntryIds.length > 0) {
      const { error: entryUpdErr } = await dbClient
        .from('masterlist_entries')
        .update({ verification_status: 'Matched' })
        .in('entry_id', matchedEntryIds);

      if (entryUpdErr) {
        return jsonResponse(
          {
            error: `Failed to update masterlist entry status: ${entryUpdErr.message}`,
          },
          500
        );
      }
    }
  }

  const authUserId =
    userRow?.auth_user_id ||
    (typeof findAuthUserIdByEmail === 'function'
      ? await findAuthUserIdByEmail(dbClient, email)
      : null);

  if (authUserId && dbClient.auth?.admin?.updateUserById) {
    const { error: confirmErr } = await dbClient.auth.admin.updateUserById(
      authUserId,
      { email_confirm: true }
    );
    if (confirmErr) {
      return jsonResponse(
        { error: `Failed to confirm auth email: ${confirmErr.message}` },
        400
      );
    }
  }

  try {
    await dbClient.from('audit_logs').insert({
      user_id: userRow?.user_id ?? null,
      action_performed: `SIGNUP_OTP_VERIFIED|${email}`.slice(0, 255),
    });
  } catch {
    // Non-blocking audit log failure
  }

  return jsonResponse({
    data: {
      activated: true,
      accountStatus: 'Active',
      email,
    },
  });
}

if (action === 'resendSignUpOtp') {
  if (!dbClient) {
    return jsonResponse(
      { error: 'Database client is not configured.' },
      500
    );
  }

  const email =
    typeof normalizeEmailValue === 'function'
      ? normalizeEmailValue(payload?.email || '')
      : String(payload?.email ?? '').trim().toLowerCase();
  const dwccIdNumber = String(
    payload?.dwcc_id_number ?? payload?.dwccId ?? payload?.dwccIdNumber ?? ''
  ).trim();

  if (!email) {
    return jsonResponse({ error: 'Email is required to resend OTP.' }, 400);
  }

  const safeEmail =
    typeof sanitizeFilterValue === 'function'
      ? sanitizeFilterValue(email)
      : email;

  const { data: userRow, error: userErr } = await dbClient
    .from('users')
    .select('dwcc_id_number, fullname, account_status')
    .ilike('email', safeEmail)
    .maybeSingle();

  if (userErr) {
    return jsonResponse(
      { error: `Failed to look up user account: ${userErr.message}` },
      500
    );
  }

  const normalizedStatus = String(userRow?.account_status || '')
    .trim()
    .toLowerCase();

  if (normalizedStatus === 'closed') {
    return jsonResponse(
      {
        error: 'This account is closed and cannot receive a sign-up OTP.',
        code: 'ACCOUNT_CLOSED',
      },
      403
    );
  }

  if (normalizedStatus === 'active') {
    return jsonResponse(
      {
        error: 'This account is already active. Please sign in instead.',
        code: 'ACCOUNT_ALREADY_ACTIVE',
      },
      409
    );
  }

  const otpResult = await issueAndSendSignUpOtp(dbClient, {
    email,
    dwccIdNumber: dwccIdNumber || userRow?.dwcc_id_number || '',
    fullname: userRow?.fullname || '',
  });

  if (!otpResult?.sent) {
    return jsonResponse(
      { error: otpResult?.error || 'Unable to resend OTP.' },
      500
    );
  }

  return jsonResponse({
    data: {
      sent: true,
      email,
    },
  });
}

  if (action === 'resetPassword') {
    const newPassword =
      typeof payload?.password === 'string' ? payload.password : '';
    const accessToken = String(payload?.accessToken || '').trim();
    const authCode = String(payload?.code || '').trim();

    // 1. Complete password reset using recovery token or PKCE code
    if (newPassword || accessToken || authCode) {
      if (!newPassword) {
        return jsonResponse({ error: 'New password is required.' }, 400);
      }

      const pwdError = validateStrongPassword(newPassword);
      if (pwdError) {
        return jsonResponse({ error: pwdError }, 400);
      }

      let authUser = null;

      if (accessToken) {
        const { data: userData, error: userErr } =
          await authClient.auth.getUser(accessToken);
        if (userErr || !userData?.user) {
          return jsonResponse(
            { error: 'Invalid or expired recovery link. Please request a new one.' },
            400
          );
        }
        authUser = userData.user;
      } else if (authCode && authClient?.auth?.exchangeCodeForSession) {
        const { data: sessionData, error: codeErr } =
          await authClient.auth.exchangeCodeForSession(authCode);
        if (codeErr || !sessionData?.user) {
          return jsonResponse(
            { error: 'Invalid or expired recovery code. Please request a new one.' },
            400
          );
        }
        authUser = sessionData.user;
      } else {
        return jsonResponse(
          { error: 'Missing recovery token. Please open the link from your email again.' },
          400
        );
      }

      const { error: updateErr } = await dbClient.auth.admin.updateUserById(
        authUser.id,
        {
          password: newPassword,
          email_confirm: true,
        }
      );

      if (updateErr) {
        return jsonResponse({ error: updateErr.message }, 400);
      }

      return jsonResponse({ data: { updated: true } });
    }

    // 2. Otherwise, send the password recovery email via Gmail SMTP
    const email = String(payload?.email || '').trim().toLowerCase();
    const safeEmail = sanitizeFilterValue(email);
    if (!email || !safeEmail) {
      return jsonResponse({ error: 'Email is required.' }, 400);
    }

    const { data: userRow, error: userErr } = await dbClient
      .from('users')
      .select('fullname, account_status')
      .ilike('email', safeEmail)
      .maybeSingle();

    if (userErr) {
      return jsonResponse({ error: userErr.message }, 500);
    }

    if (!userRow) {
      return jsonResponse(
        { error: 'No account found with that email address.' },
        404
      );
    }

    if (userRow.account_status === 'Inactive') {
      return jsonResponse(
        { error: 'This account is inactive. Submit an account reactivation petition first.' },
        403
      );
    }

    const redirectTo = resolveResetPasswordRedirect(payload, env);

    const mailResult = await sendPasswordRecoveryViaGmail(dbClient, {
      email,
      fullname: userRow.fullname || 'DWCC User',
      redirectTo,
      isNewAccount: false,
    });

    if (!mailResult.sent) {
      return jsonResponse(
        { error: mailResult.error || 'Failed to send reset email.' },
        400
      );
    }

    return jsonResponse({ data: { sent: true } });
  }

if (action === 'getAcademicTerms') {
  const activeProfile =
    typeof profile !== 'undefined' && profile ? profile : null;

  const normalizeSem = (v = '') => {
    const clean = String(v || '').trim();
    if (!clean) return '';
    const lower = clean.toLowerCase();
    if (lower.includes('summer')) return '';
    if (lower === '1st semester' || lower === '1st' || lower === '1st sem') {
      return '1st Semester';
    }
    if (lower === '2nd semester' || lower === '2nd' || lower === '2nd sem') {
      return '2nd Semester';
    }
    return clean;
  };

  const resolvedRole = String(
    activeProfile?.role_name ||
      (Array.isArray(activeProfile?.roles)
        ? activeProfile.roles[0]?.role_name
        : activeProfile?.roles?.role_name) ||
      activeProfile?.role ||
      ''
  )
    .trim()
    .toLowerCase();

  const isOfficerUser =
    Boolean(activeProfile) && resolvedRole.includes('officer');

  const { data: ayRows, error: ayErr } = await dbClient
    .from('academic_years')
    .select(
      'academic_year_id, school_year, active_semester, is_active, closed_at, created_at'
    )
    .order('is_active', { ascending: false })
    .order('academic_year_id', { ascending: false });

  if (ayErr) {
    return jsonResponse(
      { error: `Failed to load academic years: ${ayErr.message}` },
      500
    );
  }

  const allAyRows = ayRows ?? [];
  const activeRow =
    allAyRows.find((r) => Boolean(r?.is_active) && !r?.closed_at) || null;
  const latestRow = activeRow || allAyRows[0] || null;

  if (isOfficerUser) {
    const officerAssignedSY = normalizeSchoolYear(
      payload?.officerSchoolYear ||
        payload?.officer_school_year ||
        activeProfile?.school_year ||
        activeProfile?.academic_year ||
        activeRow?.school_year ||
        ''
    );

    const officerAyRows = officerAssignedSY
      ? allAyRows.filter(
          (r) => normalizeSchoolYear(r?.school_year) === officerAssignedSY
        )
      : [];

    const officerActiveRow =
      officerAyRows.find((r) => Boolean(r?.is_active) && !r?.closed_at) ||
      null;

    const officerSchoolYears = Array.from(
      new Set(
        officerAyRows
          .map((r) => normalizeSchoolYear(r?.school_year))
          .filter(Boolean)
      )
    );

    const officerSemesters = Array.from(
      new Set(
        [
          '1st Semester',
          '2nd Semester',
          ...officerAyRows.map((r) => normalizeSem(r?.active_semester)),
        ].filter(Boolean)
      )
    );

    const officerActiveSY = officerActiveRow
      ? normalizeSchoolYear(officerActiveRow.school_year) || null
      : null;
    const officerActiveSem = officerActiveRow
      ? normalizeSem(officerActiveRow.active_semester) || null
      : null;

    return jsonResponse({
      data: {
        academicYears: officerAyRows,
        hasActiveTerm: Boolean(officerActiveRow),
        schoolYears: officerSchoolYears,
        semesters: officerSemesters,
        activeAcademicYear: officerActiveSY,
        activeSchoolYear: officerActiveSY,
        activeSemester: officerActiveSem,
        officerTermOnly: true,
      },
    });
  }

  const schoolYears = Array.from(
    new Set(
      allAyRows
        .map((r) => normalizeSchoolYear(r?.school_year))
        .filter(Boolean)
    )
  );

  const semesters = Array.from(
    new Set(
      [
        '1st Semester',
        '2nd Semester',
        activeRow?.active_semester,
        latestRow?.active_semester,
        ...allAyRows.map((r) => r?.active_semester),
      ]
        .map(normalizeSem)
        .filter(Boolean)
    )
  );

  const activeSchoolYear = activeRow
    ? normalizeSchoolYear(activeRow.school_year) || null
    : null;

  const activeSemester = activeRow
    ? normalizeSem(activeRow.active_semester) || null
    : null;

  return jsonResponse({
    data: {
      academicYears: allAyRows,
      hasActiveTerm: Boolean(activeRow),
      schoolYears,
      semesters,
      activeAcademicYear: activeSchoolYear,
      activeSchoolYear,
      activeSemester,
    },
  });
}

  if (action === 'submitAccountPetition') {
    const dwccIdNumber = String(
      payload?.dwcc_id_number ?? payload?.dwccId ?? ''
    ).trim();
    const safeDwccId = sanitizeFilterValue(dwccIdNumber);
    const email = normalizeEmailValue(
      payload?.former_dwcc_email ?? payload?.email ?? ''
    );
    const safeEmail = sanitizeFilterValue(email);
    const activeEmail = normalizeEmailValue(
      payload?.personal_email ?? payload?.active_email ?? payload?.activeEmail ?? ''
    );
    const reason = String(payload?.reason || '').trim();

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!dwccIdNumber || !safeDwccId || !email || !safeEmail || !activeEmail || !reason) {
      return jsonResponse(
        {
          error:
            'DWCC ID, former DWCC email, active email, and reason are required.',
        },
        400
      );
    }

    if (!emailRegex.test(activeEmail)) {
      return jsonResponse(
        { error: 'Please provide a valid active email address.' },
        400
      );
    }

    const { data: userRow, error: userErr } = await dbClient
      .from('users')
      .select('user_id, dwcc_id_number, fullname, account_status')
      .ilike('dwcc_id_number', safeDwccId)
      .ilike('email', safeEmail)
      .maybeSingle();

    if (userErr) {
      return jsonResponse({ error: userErr.message }, 500);
    }

    if (!userRow) {
      return jsonResponse(
        { error: 'No matching account found for that DWCC ID and former DWCC email.' },
        404
      );
    }

    const normalizedAccountStatus = String(userRow.account_status || '')
      .trim()
      .toLowerCase();
    if (normalizedAccountStatus === 'active') {
      return jsonResponse(
        {
          error:
            'Your account is already active. You do not need to submit an account access petition.',
        },
        400
      );
    }

    const { data: existingPending, error: dupErr } = await dbClient
      .from('account_petitions')
      .select('petition_id, submitted_at')
      .eq('user_id', userRow.user_id)
      .eq('status', 'Pending')
      .order('petition_id', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (dupErr) {
      return jsonResponse({ error: dupErr.message }, 500);
    }

    if (existingPending) {
      return jsonResponse(
        {
          error:
            'You already have a pending account access petition awaiting ISSO review.',
          data: existingPending,
        },
        409
      );
    }

    const { data: petition, error: petErr } = await dbClient
      .from('account_petitions')
      .insert({
        user_id: userRow.user_id,
        active_email: activeEmail,
        reason,
        status: 'Pending',
      })
      .select()
      .single();

    if (petErr) {
      return jsonResponse({ error: petErr.message }, 500);
    }

    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: userRow.user_id,
      action_performed:
        `ACCOUNT_PETITION_SUBMITTED|${petition.petition_id}|${userRow.dwcc_id_number || dwccIdNumber
          }|${activeEmail}`.slice(0, 255),
    });

    if (auditErr) {
      console.warn('Audit log insert skipped/failed:', auditErr.message);
    }

    const issoIds = await getUserIdsByRole(dbClient, 'isso');
    if (issoIds.length > 0) {
      const displayName = userRow.fullname || email;
      const displayId = userRow.dwcc_id_number || dwccIdNumber;
      await notifyUsers(dbClient, {
        userIds: issoIds,
        title: 'New Account Access Petition',
        message: `${displayName} (${displayId}) sent a petition to temporarily access their account (active email: ${activeEmail}).`,
        link: '/isso/petitions',
        dedupeKey: `isso-petition-${petition.petition_id}`,
      });
    }

    return jsonResponse({ data: petition });
  }

if (action === 'signUp') {
  if (!authClient || !dbClient) {
    return jsonResponse(
      { error: 'Auth or database client is not configured.' },
      500
    );
  }

  const dwccIdNumber = String(
    payload?.dwcc_id_number ?? payload?.dwccId ?? ''
  ).trim();
  const firstName = String(
    payload?.first_name ?? payload?.firstName ?? ''
  ).trim();
  const middleName = String(
    payload?.middle_name ?? payload?.middleName ?? ''
  ).trim();
  const lastName = String(
    payload?.last_name ?? payload?.lastName ?? ''
  ).trim();
  const rawFullname = String(
    payload?.fullname ?? payload?.fullName ?? ''
  ).trim();
  const fullname =
    rawFullname ||
    formatLastFirstMiddle({ firstName, middleName, lastName });

  const email = normalizeEmailValue(payload?.email || '');
  const password = String(payload?.password || '');
  const rawDeptId = payload?.department_id ?? payload?.departmentId ?? null;
  const departmentId =
    rawDeptId !== null && rawDeptId !== '' ? Number(rawDeptId) : null;

  if (!email || !password || !dwccIdNumber || !fullname) {
    return jsonResponse(
      { error: 'Full name, DWCC ID, email, and password are required.' },
      400
    );
  }

  if (!email.endsWith('@dwcc.edu.ph')) {
    return jsonResponse(
      { error: 'Registration requires an official @dwcc.edu.ph email address.' },
      400
    );
  }

  const pwdError = validateStrongPassword(password);
  if (pwdError) {
    return jsonResponse({ error: pwdError }, 400);
  }

  const safeDwccId = sanitizeFilterValue(dwccIdNumber);
  const safeEmailFilter = sanitizeFilterValue(email);
  if (!safeDwccId || !safeEmailFilter) {
    return jsonResponse({ error: 'Invalid DWCC ID or email format.' }, 400);
  }

  // 1. Check if an account already exists in `users` (quote filter values for PostgREST safety)
  const { data: existingUsers, error: existingUsersErr } = await dbClient
    .from('users')
    .select('user_id, auth_user_id, dwcc_id_number, email, fullname, account_status, department_id')
    .or(`dwcc_id_number.ilike."${safeDwccId}",email.ilike."${safeEmailFilter}"`);

  if (existingUsersErr) {
    return jsonResponse(
      { error: `Failed to check existing user accounts: ${existingUsersErr.message}` },
      500
    );
  }

  if (existingUsers && existingUsers.length > 0) {
    const matchedExisting =
      existingUsers.find(
        (u) =>
          String(u.dwcc_id_number || '').trim().toLowerCase() ===
            dwccIdNumber.toLowerCase() &&
          normalizeEmailValue(u.email || '') === email
      ) || existingUsers[0];

    const statusNorm = String(matchedExisting.account_status || '')
      .trim()
      .toLowerCase();

    if (statusNorm === 'active') {
      return jsonResponse(
        {
          error:
            'An active account with this DWCC ID or @dwcc.edu.ph email already exists. Please sign in instead.',
          code: 'ACCOUNT_ALREADY_ACTIVE',
        },
        409
      );
    }

    if (
      statusNorm === 'suspended' ||
      statusNorm === 'deactivated' ||
      statusNorm === 'alumni' ||
      statusNorm === 'dropped out' ||
      statusNorm === 'graduated'
    ) {
      return jsonResponse(
        {
          error: `This account is marked as ${matchedExisting.account_status}. Please contact your department officer or administrator.`,
          code: 'ACCOUNT_RESTRICTED',
        },
        403
      );
    }

    // Account exists in `users` with 'Pending' status — re-issue OTP
    const targetEmail = normalizeEmailValue(matchedExisting.email || '') || email;
    const otpResult = await issueAndSendSignUpOtp(dbClient, {
      email: targetEmail,
      dwccIdNumber: matchedExisting.dwcc_id_number || dwccIdNumber,
      fullname: matchedExisting.fullname || fullname,
    });

    if (!otpResult.sent) {
      return jsonResponse(
        {
          error:
            otpResult.error ||
            'Your account is pending verification, but we could not send the OTP email. Please try again.',
        },
        500
      );
    }

    return jsonResponse({
      data: {
        registered: false,
        alreadyExistsPendingVerification: true,
        requiresOtp: true,
        redirectTo: 'verify',
        accountStatus: matchedExisting.account_status || 'Pending',
        email: targetEmail,
        fullname: matchedExisting.fullname || fullname,
        message:
          'Your account already exists and is awaiting OTP verification. We sent a verification code to your @dwcc.edu.ph email.',
      },
    });
  }

  // 2. Verify student is in an ACTIVE masterlist (`is_active = true`)
  const { data: entries, error: entryErr } = await dbClient
    .from('masterlist_entries')
    .select(
      'entry_id, masterlist_id, dwcc_id_number, full_name, email, verification_status'
    )
    .ilike('dwcc_id_number', safeDwccId);

  if (entryErr) {
    return jsonResponse(
      { error: `Failed to verify masterlist record: ${entryErr.message}` },
      500
    );
  }

  if (!entries || entries.length === 0) {
    return jsonResponse(
      {
        error:
          'Your DWCC ID was not found in any student masterlist. Please contact your department officer.',
      },
      403
    );
  }

  const masterlistIds = Array.from(
    new Set(entries.map((e) => e.masterlist_id).filter(Boolean))
  );

  const { data: lists, error: listErr } = await dbClient
    .from('masterlists')
    .select('masterlist_id, department_id, is_active, uploaded_at')
    .in('masterlist_id', masterlistIds)
    .eq('is_active', true)
    .order('uploaded_at', { ascending: false });

  if (listErr) {
    return jsonResponse(
      { error: `Failed to verify active masterlist: ${listErr.message}` },
      500
    );
  }

  const activeListById = new Map((lists || []).map((m) => [m.masterlist_id, m]));
  const activeEntries = entries.filter((e) => activeListById.has(e.masterlist_id));

  if (activeEntries.length === 0) {
    return jsonResponse(
      {
        error:
          'Your DWCC ID is not in an active semester masterlist. Please contact your department officer.',
      },
      403
    );
  }

  const deptFilteredEntries = departmentId
    ? activeEntries.filter(
        (e) => Number(activeListById.get(e.masterlist_id)?.department_id) === departmentId
      )
    : activeEntries;

  if (deptFilteredEntries.length === 0) {
    return jsonResponse(
      {
        error:
          'Your DWCC ID and selected department do not match any active masterlist entry.',
      },
      403
    );
  }

  const inputNameNorm = normalizePersonName(fullname);
  const nameMatchedEntries = deptFilteredEntries.filter(
    (e) => normalizePersonName(e.full_name) === inputNameNorm
  );

  if (nameMatchedEntries.length === 0) {
    return jsonResponse(
      {
        error:
          'Your full name does not match the active masterlist record for this DWCC ID.',
      },
      403
    );
  }

  const finalMatchedEntries = nameMatchedEntries.filter((e) => {
    const entryEmail = normalizeEmailValue(e.email || '');
    return !entryEmail || entryEmail === email;
  });

  if (finalMatchedEntries.length === 0) {
    return jsonResponse(
      {
        error:
          'Your email address does not match the email recorded on the active masterlist. Please make sure to use your official DWCC email.',
      },
      403
    );
  }

  const matchedEntry = finalMatchedEntries[0];
  const resolvedDepartmentId =
    departmentId ?? activeListById.get(matchedEntry.masterlist_id)?.department_id ?? null;

  const userMetadata = {
    dwcc_id_number: dwccIdNumber,
    fullname,
    first_name: firstName || null,
    middle_name: middleName || null,
    last_name: lastName || null,
    department_id: resolvedDepartmentId,
    account_status: 'Pending',
  };

  // 3. Create auth user (prefer admin API if dbClient is service-role so Supabase doesn't send a duplicate confirmation email)
  let createdAuthUser = null;
  if (dbClient?.auth?.admin?.createUser) {
    const { data: adminCreated, error: adminCreateErr } =
      await dbClient.auth.admin.createUser({
        email,
        password,
        email_confirm: false,
        user_metadata: userMetadata,
      });

    if (adminCreateErr) {
      // If an orphaned auth.users row exists without a public.users row, recover it
      if (String(adminCreateErr.message || '').toLowerCase().includes('already')) {
        const { data: listData } = await dbClient.auth.admin.listUsers({
          page: 1,
          perPage: 1000,
        });
        const orphan = (listData?.users || []).find(
          (u) => normalizeEmailValue(u.email || '') === email
        );
        if (orphan?.id) {
          const { data: updatedAuth, error: updAuthErr } =
            await dbClient.auth.admin.updateUserById(orphan.id, {
              password,
              user_metadata: userMetadata,
            });
          if (updAuthErr) {
            return jsonResponse({ error: updAuthErr.message }, 400);
          }
          createdAuthUser = updatedAuth?.user || orphan;
        } else {
          return jsonResponse({ error: adminCreateErr.message }, 400);
        }
      } else {
        return jsonResponse({ error: adminCreateErr.message }, 400);
      }
    } else {
      createdAuthUser = adminCreated?.user || null;
    }
  } else {
    const { data: signUpData, error: signUpErr } = await authClient.auth.signUp({
      email,
      password,
      options: { data: userMetadata },
    });

    if (signUpErr) {
      return jsonResponse({ error: signUpErr.message }, 400);
    }
    createdAuthUser = signUpData?.user || null;
  }

  // 4. Ensure public.users row exists with 'Pending' status and check for DB errors
  if (createdAuthUser?.id) {
    const safeAuthId = sanitizeFilterValue(createdAuthUser.id);
    const { data: existingProfile, error: profLookupErr } = await dbClient
      .from('users')
      .select('user_id')
      .or(`auth_user_id.eq."${safeAuthId}",email.ilike."${safeEmailFilter}"`)
      .maybeSingle();

    if (profLookupErr) {
      return jsonResponse(
        { error: `Failed to verify user profile: ${profLookupErr.message}` },
        500
      );
    }

    if (!existingProfile) {
      const { data: studentRole } = await dbClient
        .from('roles')
        .select('role_id')
        .ilike('role_name', 'student')
        .maybeSingle();

      const { error: insertUserErr } = await dbClient.from('users').insert({
        auth_user_id: createdAuthUser.id,
        dwcc_id_number: dwccIdNumber,
        fullname,
        email,
        department_id: resolvedDepartmentId,
        role_id: studentRole?.role_id ?? null,
        account_status: 'Pending',
      });

      if (insertUserErr) {
        return jsonResponse(
          { error: `Failed to create user profile: ${insertUserErr.message}` },
          500
        );
      }
    } else {
      const { error: updateUserErr } = await dbClient
        .from('users')
        .update({
          auth_user_id: createdAuthUser.id,
          account_status: 'Pending',
        })
        .eq('user_id', existingProfile.user_id);

      if (updateUserErr) {
        return jsonResponse(
          { error: `Failed to update user profile: ${updateUserErr.message}` },
          500
        );
      }
    }
  }

  if (matchedEntry?.entry_id) {
    const updateFields = { verification_status: 'Matched' };
    if (!normalizeEmailValue(matchedEntry.email || '')) {
      updateFields.email = email;
    }
    const { error: entryUpdErr } = await dbClient
      .from('masterlist_entries')
      .update(updateFields)
      .eq('entry_id', matchedEntry.entry_id);

    if (entryUpdErr) {
      return jsonResponse(
        { error: `Failed to update masterlist status: ${entryUpdErr.message}` },
        500
      );
    }
  }

  const otpResult = await issueAndSendSignUpOtp(dbClient, {
    email,
    dwccIdNumber,
    fullname,
  });

  if (!otpResult.sent) {
    return jsonResponse(
      {
        error:
          otpResult.error ||
          'Account registered, but failed to send OTP email. Please try resending.',
      },
      500
    );
  }

  return jsonResponse({
    data: {
      registered: true,
      requiresOtp: true,
      redirectTo: 'verify',
      accountStatus: 'Pending',
      email,
      fullname,
      user: createdAuthUser,
    },
  });
}


// 5. Student: Request OTP to Activate Inactive Account (Sign-In Reactivation)
if (action === 'requestActivationOtp') {
  if (!dbClient) {
    return jsonResponse(
      { error: 'Database client is not configured.' },
      500
    );
  }

  const dwccId = String(
    payload?.dwcc_id_number ?? payload?.dwccIdNumber ?? payload?.dwccId ?? ''
  ).trim();
  const emailInput =
    typeof normalizeEmailValue === 'function'
      ? normalizeEmailValue(payload?.email || '')
      : String(payload?.email ?? '')
          .trim()
          .toLowerCase();

  if (!dwccId && !emailInput) {
    return jsonResponse(
      { error: 'DWCC ID number or email is required.' },
      400
    );
  }

  const normalizeSem = (val = '') => {
    const clean = String(val || '')
      .trim()
      .toLowerCase();
    if (!clean || clean === 'summer') return '';
    if (clean.includes('1st') || clean === 'first' || clean === 'first semester') {
      return '1st semester';
    }
    if (
      clean.includes('2nd') ||
      clean === 'second' ||
      clean === 'second semester'
    ) {
      return '2nd semester';
    }
    return '';
  };

  let userQuery = dbClient
    .from('users')
    .select(
      'user_id, dwcc_id_number, fullname, email, department_id, account_status'
    );

  if (dwccId) {
    const safeDwcc =
      typeof sanitizeFilterValue === 'function'
        ? sanitizeFilterValue(dwccId)
        : dwccId;
    userQuery = userQuery.ilike('dwcc_id_number', safeDwcc);
  } else {
    userQuery = userQuery.eq('email', emailInput);
  }

  const { data: userRow, error: userErr } = await userQuery.maybeSingle();
  if (userErr) {
    return jsonResponse(
      { error: `Failed to look up user account: ${userErr.message}` },
      500
    );
  }

  if (!userRow) {
    return jsonResponse(
      {
        error:
          'No existing account found. Please use Sign Up if you are in the active masterlist.',
      },
      404
    );
  }

  const normalizedStatus = String(userRow.account_status || '')
    .trim()
    .toLowerCase();

  if (normalizedStatus === 'closed') {
    return jsonResponse(
      {
        error: 'This account is closed and cannot be reactivated.',
        code: 'ACCOUNT_CLOSED',
      },
      403
    );
  }

  if (normalizedStatus === 'active') {
    return jsonResponse(
      {
        error: 'This account is already active. Please sign in normally.',
        code: 'ACCOUNT_ALREADY_ACTIVE',
      },
      409
    );
  }

  // Gate 1: Check for an active academic year & semester (Summer excluded)
  const { data: activeTerm, error: termErr } = await dbClient
    .from('academic_years')
    .select('academic_year_id, school_year, active_semester, created_at')
    .eq('is_active', true)
    .order('academic_year_id', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (termErr) {
    return jsonResponse(
      { error: `Failed to verify active academic term: ${termErr.message}` },
      500
    );
  }

  const activeSem = normalizeSem(activeTerm?.active_semester);

  // Between terms (no active academic year/semester): do not send OTP
  if (!activeTerm || !activeSem) {
    return jsonResponse({
      data: {
        requiresActivationOtp: false,
        otpSent: false,
        restrictedModeOnly: true,
        dwcc_id_number: userRow.dwcc_id_number,
        account_status: userRow.account_status || 'Inactive',
      },
    });
  }

  const normSY = (v = '') =>
    String(v || '')
      .replace(/\s*[–—-]\s*/g, '-')
      .replace(/\s+/g, '')
      .trim();

  const activeSY = normSY(activeTerm.school_year);

  // Gate 2: Officer must have uploaded/activated a masterlist for this new term
  let mlQuery = dbClient
    .from('masterlists')
    .select(
      'masterlist_id, school_year, semester, is_active, uploaded_at, masterlist_entries ( entry_id, dwcc_id_number, email, verification_status )'
    )
    .eq('is_active', true)
    .order('uploaded_at', { ascending: false });

  if (userRow.department_id) {
    mlQuery = mlQuery.eq('department_id', userRow.department_id);
  }

  const { data: deptMasterlists, error: mlErr } = await mlQuery;

  if (mlErr) {
    return jsonResponse(
      { error: `Failed to verify masterlist: ${mlErr.message}` },
      500
    );
  }

  const termCreatedMs = activeTerm.created_at
    ? new Date(activeTerm.created_at).getTime()
    : 0;

  const currentTermMasterlists = (deptMasterlists || []).filter((ml) => {
    const mlSem = normalizeSem(ml?.semester);
    if (!mlSem || mlSem !== activeSem) return false;

    const mlSY = normSY(ml?.school_year);
    const matchesSY = !activeSY || !mlSY || mlSY === activeSY;
    const uploadedAfterTermStart =
      !termCreatedMs ||
      !ml?.uploaded_at ||
      new Date(ml.uploaded_at).getTime() >= termCreatedMs;

    return matchesSY && uploadedAfterTermStart;
  });

  if (currentTermMasterlists.length === 0) {
    return jsonResponse({
      data: {
        requiresActivationOtp: false,
        otpSent: false,
        restrictedModeOnly: true,
        dwcc_id_number: userRow.dwcc_id_number,
        school_year: activeTerm.school_year,
        active_semester: activeTerm.active_semester,
        reason: 'MASTERLIST_NOT_UPDATED',
      },
    });
  }

  const targetDwccLower = String(userRow.dwcc_id_number || '')
    .trim()
    .toLowerCase();
  let matchedEntry = null;

  for (const ml of currentTermMasterlists) {
    const found = (ml.masterlist_entries || []).find(
      (e) =>
        String(e.dwcc_id_number || '')
          .trim()
          .toLowerCase() === targetDwccLower
    );
    if (found) {
      matchedEntry = found;
      break;
    }
  }

  if (!matchedEntry) {
    return jsonResponse({
      data: {
        requiresActivationOtp: false,
        otpSent: false,
        restrictedModeOnly: true,
        dwcc_id_number: userRow.dwcc_id_number,
        school_year: activeTerm.school_year,
        active_semester: activeTerm.active_semester,
        reason: 'NOT_IN_TERM_MASTERLIST',
      },
    });
  }

  // Always send reactivation OTP to the student's DWCC email address
  const dwccEmail = String(userRow.email || matchedEntry.email || '')
    .trim()
    .toLowerCase();

  if (!dwccEmail) {
    return jsonResponse(
      {
        error:
          'No @dwcc.edu.ph email address is associated with this student account.',
      },
      400
    );
  }

  if (!dwccEmail.endsWith('@dwcc.edu.ph')) {
    return jsonResponse(
      {
        error:
          'Reactivation OTP must be sent to an official @dwcc.edu.ph email address.',
      },
      400
    );
  }

  const hashFn =
    typeof hashOtpCode === 'function'
      ? hashOtpCode
      : typeof hashOtpValue === 'function'
        ? hashOtpValue
        : null;

  if (!hashFn) {
    return jsonResponse(
      { error: 'OTP hashing helper is not configured.' },
      500
    );
  }

  const rawOtp = String(Math.floor(100000 + Math.random() * 900000));
  const otpHash = await hashFn(rawOtp);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  const { error: otpErr } = await dbClient.from('signup_otps').insert({
    email: dwccEmail,
    dwcc_id_number: userRow.dwcc_id_number,
    otp_hash: otpHash,
    expires_at: expiresAt,
    used_at: null,
  });

  if (otpErr) {
    return jsonResponse(
      { error: `Failed to generate activation OTP: ${otpErr.message}` },
      500
    );
  }

  if (typeof sendOtpEmail === 'function') {
    await sendOtpEmail({
      to: dwccEmail,
      fullname: userRow.fullname,
      otp: rawOtp,
      purpose: 'Account Reactivation',
    });
  } else if (dbClient?.functions?.invoke) {
    const { error: fnErr } = await dbClient.functions.invoke(
      'send-signup-otp',
      {
        body: {
          recipientEmail: dwccEmail,
          fullname: userRow.fullname || 'DWCC Student',
          otp: rawOtp,
          purpose: 'Account Reactivation',
          expiresInMinutes: 10,
        },
      }
    );
    if (fnErr) {
      return jsonResponse(
        { error: `Failed to send activation OTP email: ${fnErr.message}` },
        500
      );
    }
  }

  return jsonResponse({
    data: {
      requiresActivationOtp: true,
      otpSent: true,
      email: dwccEmail,
      dwcc_id_number: userRow.dwcc_id_number,
      school_year: activeTerm.school_year,
      active_semester: activeTerm.active_semester,
      expires_at: expiresAt,
    },
  });
}

if (action === 'verifyStudentActivation') {
  if (!dbClient) {
    return jsonResponse(
      { error: 'Database client is not configured.' },
      500
    );
  }

  const dwccId = String(
    payload?.dwcc_id_number ?? payload?.dwccIdNumber ?? payload?.dwccId ?? ''
  ).trim();
  const emailInput =
    typeof normalizeEmailValue === 'function'
      ? normalizeEmailValue(payload?.email || payload?.account_email || '')
      : String(payload?.email ?? payload?.account_email ?? '')
          .trim()
          .toLowerCase();
  const otpCode = String(
    payload?.otp ?? payload?.otpCode ?? payload?.otp_code ?? ''
  )
    .replace(/\s+/g, '')
    .trim();

  if ((!dwccId && !emailInput) || !otpCode) {
    return jsonResponse(
      { error: 'DWCC ID number (or email) and OTP code are required.' },
      400
    );
  }

  let userQuery = dbClient
    .from('users')
    .select(
      'user_id, auth_user_id, dwcc_id_number, fullname, email, department_id, role_id, account_status'
    );

  if (dwccId) {
    const safeDwcc =
      typeof sanitizeFilterValue === 'function'
        ? sanitizeFilterValue(dwccId)
        : dwccId;
    userQuery = userQuery.ilike('dwcc_id_number', safeDwcc);
  } else {
    const safeEmail =
      typeof sanitizeFilterValue === 'function'
        ? sanitizeFilterValue(emailInput)
        : emailInput;
    userQuery = userQuery.ilike('email', safeEmail);
  }

  const { data: userRow, error: userErr } = await userQuery.maybeSingle();
  if (userErr) {
    return jsonResponse(
      { error: `Failed to look up student account: ${userErr.message}` },
      500
    );
  }

  if (!userRow) {
    return jsonResponse({ error: 'Student account not found.' }, 404);
  }

  const currentStatusNorm = String(userRow.account_status || '')
    .trim()
    .toLowerCase();

  if (currentStatusNorm === 'closed') {
    return jsonResponse(
      {
        error: 'Closed accounts cannot be activated.',
        code: 'ACCOUNT_CLOSED',
      },
      403
    );
  }

  if (currentStatusNorm === 'active') {
    return jsonResponse(
      {
        error: 'This account is already active. Please sign in normally.',
        code: 'ACCOUNT_ALREADY_ACTIVE',
      },
      409
    );
  }

  // Ensure an active non-Summer academic term exists before activating an Inactive student
  const normalizeSem = (val = '') => {
    const clean = String(val || '')
      .trim()
      .toLowerCase();
    if (!clean || clean === 'summer') return '';
    if (clean.includes('1st') || clean === 'first' || clean === 'first semester') {
      return '1st semester';
    }
    if (
      clean.includes('2nd') ||
      clean === 'second' ||
      clean === 'second semester'
    ) {
      return '2nd semester';
    }
    return '';
  };

  const { data: activeTerm, error: termErr } = await dbClient
    .from('academic_years')
    .select('academic_year_id, school_year, active_semester, created_at')
    .eq('is_active', true)
    .order('academic_year_id', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (termErr) {
    return jsonResponse(
      { error: `Failed to verify active academic term: ${termErr.message}` },
      500
    );
  }

  const activeSem = normalizeSem(activeTerm?.active_semester);
  if (!activeTerm || !activeSem) {
    return jsonResponse(
      {
        error:
          'Account reactivation is not available because there is no active academic term.',
        code: 'NO_ACTIVE_TERM',
      },
      403
    );
  }

  const normSY = (v = '') =>
    String(v || '')
      .replace(/\s*[–—-]\s*/g, '-')
      .replace(/\s+/g, '')
      .trim();

  const activeSY = normSY(activeTerm.school_year);
  const termCreatedMs = activeTerm.created_at
    ? new Date(activeTerm.created_at).getTime()
    : 0;

  let mlQuery = dbClient
    .from('masterlists')
    .select(
      'masterlist_id, school_year, semester, is_active, uploaded_at, masterlist_entries ( entry_id, dwcc_id_number )'
    )
    .eq('is_active', true)
    .order('uploaded_at', { ascending: false });

  if (userRow.department_id) {
    mlQuery = mlQuery.eq('department_id', userRow.department_id);
  }

  const { data: activeMasterlists, error: mlErr } = await mlQuery;
  if (mlErr) {
    return jsonResponse(
      { error: `Failed to verify active masterlist: ${mlErr.message}` },
      500
    );
  }

  const canonicalDwccId = String(
    userRow.dwcc_id_number || dwccId || ''
  ).trim();
  const dwccLower = canonicalDwccId.toLowerCase();
  const matchedEntryIds = [];

  for (const ml of activeMasterlists || []) {
    const mlSem = normalizeSem(ml?.semester);
    if (!mlSem || mlSem !== activeSem) continue;

    const mlSY = normSY(ml?.school_year);
    const matchesSY = !activeSY || !mlSY || mlSY === activeSY;
    const uploadedAfterTermStart =
      !termCreatedMs ||
      !ml?.uploaded_at ||
      new Date(ml.uploaded_at).getTime() >= termCreatedMs;

    if (!matchesSY || !uploadedAfterTermStart) continue;

    for (const entry of ml.masterlist_entries || []) {
      if (
        String(entry.dwcc_id_number || '').trim().toLowerCase() === dwccLower &&
        entry.entry_id != null
      ) {
        matchedEntryIds.push(entry.entry_id);
      }
    }
  }

  if (matchedEntryIds.length === 0) {
    return jsonResponse(
      {
        error:
          'Your DWCC ID was not found in the active masterlist for the current academic term. Please contact your department officer.',
        code: 'NOT_IN_TERM_MASTERLIST',
      },
      403
    );
  }

  const hashFn =
    typeof hashOtpCode === 'function'
      ? hashOtpCode
      : typeof hashOtpValue === 'function'
        ? hashOtpValue
        : null;

  if (!hashFn) {
    return jsonResponse(
      { error: 'OTP hashing helper is not configured.' },
      500
    );
  }

  const otpHash = await hashFn(otpCode);
  const nowIso = new Date().toISOString();

  // Match OTP by dwcc_id_number or email (supports both DWCC email and personal delivery email)
  const recipientFilterEmail = String(
    payload?.personal_email ||
      payload?.delivery_email ||
      userRow.email ||
      emailInput ||
      ''
  )
    .trim()
    .toLowerCase();

  let otpQuery = dbClient
    .from('signup_otps')
    .select('otp_id, expires_at, used_at')
    .eq('otp_hash', otpHash)
    .is('used_at', null)
    .gt('expires_at', nowIso);

  if (canonicalDwccId) {
    const safeCanonicalDwcc =
      typeof sanitizeFilterValue === 'function'
        ? sanitizeFilterValue(canonicalDwccId)
        : canonicalDwccId;
    otpQuery = otpQuery.ilike('dwcc_id_number', safeCanonicalDwcc);
  } else if (recipientFilterEmail) {
    otpQuery = otpQuery.eq('email', recipientFilterEmail);
  }

  const { data: otpRecord, error: otpErr } = await otpQuery
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (otpErr) {
    return jsonResponse(
      { error: `Failed to verify OTP code: ${otpErr.message}` },
      500
    );
  }

  if (!otpRecord) {
    return jsonResponse({ error: 'Invalid or expired OTP code.' }, 400);
  }

  const { error: markOtpErr } = await dbClient
    .from('signup_otps')
    .update({ used_at: nowIso })
    .eq('otp_id', otpRecord.otp_id)
    .is('used_at', null);

  if (markOtpErr) {
    return jsonResponse(
      { error: `Failed to finalize OTP verification: ${markOtpErr.message}` },
      500
    );
  }

  const { data: activatedUser, error: actErr } = await dbClient
    .from('users')
    .update({
      account_status: 'Active',
      inactivated_at: null,
    })
    .eq('user_id', userRow.user_id)
    .select(
      'user_id, auth_user_id, dwcc_id_number, fullname, email, department_id, role_id, account_status, inactivated_at, closed_at'
    )
    .maybeSingle();

  if (actErr) {
    return jsonResponse(
      { error: `Failed to activate account: ${actErr.message}` },
      500
    );
  }

  if (!activatedUser) {
    return jsonResponse(
      { error: 'Student account could not be activated.' },
      404
    );
  }

  const { error: entryUpdErr } = await dbClient
    .from('masterlist_entries')
    .update({ verification_status: 'Matched' })
    .in('entry_id', matchedEntryIds);

  if (entryUpdErr) {
    return jsonResponse(
      {
        error: `Failed to update masterlist entry status: ${entryUpdErr.message}`,
      },
      500
    );
  }

  try {
    await dbClient.from('audit_logs').insert({
      user_id: userRow.user_id,
      action_performed:
        `STUDENT_ACCOUNT_ACTIVATED|dwcc:${canonicalDwccId}`.slice(0, 255),
      logged_at: nowIso,
    });
  } catch {
    // Non-blocking audit log failure
  }

  return jsonResponse({ data: activatedUser });
}



  return jsonResponse({ error: `Unsupported public action: ${action}` }, 400);
}

// ==========================================================
// Protected Proxy Action Handler (Session Required)
// Order per role: ISSO -> Adviser -> Officers -> Students
// ==========================================================
async function handleProtectedAction(
  action,
  payload,
  { dbClient, profile, user = null, request = null, env = null, ctx = null }
) {
  // Returns the currently authenticated user's profile
  if (action === 'getMyProfile') {
    return jsonResponse({ data: profile });
  }

  // Returns available school years and semesters from masterlists with the top item as active


// Loads current user's notifications & unread count (all roles)
if (action === 'getMyNotifications' || action === 'getStudentNotifications') {
  const userId = Number(profile?.user_id || 0);
  if (!userId) {
    return jsonResponse({ error: 'User profile ID not found.' }, 400);
  }

  await evaluateScheduledNotifications(dbClient, profile);

  const limit = Math.min(Math.max(Number(payload?.limit || 50), 1), 100);
  const { data: rows, error } = await dbClient
    .from('notifications')
    .select(
      'notification_id, user_id, channel, title, message_body, is_read, sent_at, link_url'
    )
    .eq('user_id', userId)
    .order('sent_at', { ascending: false })
    .limit(limit);

  if (error) {
    return jsonResponse(
      { error: `Failed to load notifications: ${error.message}` },
      500
    );
  }

  const notifications = (rows ?? []).map((n) => ({
    ...n,
    message_body: String(n.message_body || '').replace(/\s*\[[^\]]+\]$/, ''),
  }));
  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return jsonResponse({
    data: {
      notifications,
      unreadCount,
    },
  });
}

// Marks one, selected, or all notifications as read for the current user (all roles)
if (
  action === 'markNotificationRead' ||
  action === 'markNotificationsRead' ||
  action === 'markAllNotificationsRead' ||
  action === 'markStudentNotificationsRead'
) {
  const userId = Number(profile?.user_id || 0);
  if (!userId) {
    return jsonResponse({ error: 'User profile ID not found.' }, 400);
  }

  const rawSingleId =
    payload?.notificationId ?? payload?.notification_id ?? '';
  const singleId =
    action !== 'markAllNotificationsRead' && String(rawSingleId).trim()
      ? String(rawSingleId).trim()
      : null;

  const rawIdList = Array.isArray(payload?.notification_ids)
    ? payload.notification_ids
    : Array.isArray(payload?.notificationIds)
      ? payload.notificationIds
      : [];

  const idList =
    action !== 'markAllNotificationsRead'
      ? rawIdList.map((id) => String(id || '').trim()).filter(Boolean)
      : [];

  let query = dbClient
    .from('notifications')
    .update({ is_read: true })
    .eq('user_id', userId)
    .eq('is_read', false);

  if (singleId) {
    query = query.eq('notification_id', singleId);
  } else if (idList.length > 0) {
    query = query.in('notification_id', idList);
  }

  const { error } = await query;
  if (error) {
    return jsonResponse(
      { error: `Failed to mark notifications read: ${error.message}` },
      500
    );
  }

  return jsonResponse({ data: { success: true } });
}

  //====================================================================================
  // 1. ISSO Functions
  //====================================================================================

// Loads KPI counts, pending alumni petitions, 5-year DPA retention summary, and recent audit logs
if (action === 'getIssoOverviewData') {
  if (!isIssoSuperAdmin(profile)) {
    return jsonResponse(
      { error: 'Forbidden: ISSO Super Admin access required.' },
      403
    );
  }

  const fiveYearsAgo = new Date();
  fiveYearsAgo.setFullYear(fiveYearsAgo.getFullYear() - 5);
  const cutoffIso = fiveYearsAgo.toISOString();

  const [
    { data: userRows, error: usersErr },
    {
      data: pendingPetitionRows,
      count: pendingPetitionsCount,
      error: petitionsErr,
    },
    { count: auditEventsCount, error: auditCountErr },
    { data: recentAuditLogs, error: auditLogsErr },
    eventsRet,
    regsRet,
    attRet,
    evalsRet,
    certsRet,
  ] = await Promise.all([
    dbClient
      .from('users')
      .select(
        `
        user_id,
        account_status,
        role_id,
        roles:role_id (
          role_name
        )
        `
      ),
    dbClient
      .from('account_petitions')
      .select(
        'petition_id, user_id, reason, status, reviewed_by_admin_id, submitted_at, active_email, access_expires_at',
        { count: 'exact' }
      )
      .eq('status', 'Pending')
      .order('submitted_at', { ascending: false })
      .limit(10),
    dbClient.from('audit_logs').select('*', { count: 'exact', head: true }),
    dbClient
      .from('audit_logs')
      .select(
        `
        log_id,
        user_id,
        action_performed,
        logged_at,
        users (
          user_id,
          fullname,
          dwcc_id_number
        )
        `
      )
      .order('logged_at', { ascending: false })
      .limit(14),
    countRetentionTableRows(dbClient, 'events', 'created_at', cutoffIso),
    countRetentionTableRows(
      dbClient,
      'event_registrations',
      'registration_timestamp',
      cutoffIso
    ),
    countRetentionTableRows(
      dbClient,
      'attendance_logs',
      'check_in_timestamp',
      cutoffIso
    ),
    countRetentionTableRows(
      dbClient,
      'evaluation_responses',
      'submitted_at',
      cutoffIso
    ),
    countRetentionTableRows(
      dbClient,
      'issued_certificates',
      'issued_at',
      cutoffIso
    ),
  ]);

  if (usersErr || petitionsErr || auditCountErr || auditLogsErr) {
    return jsonResponse(
      {
        error:
          usersErr?.message ||
          petitionsErr?.message ||
          auditCountErr?.message ||
          auditLogsErr?.message ||
          'Failed to load ISSO overview data.',
      },
      500
    );
  }

  const roleMap = new Map();
  let activeAccountsCount = 0;

  (userRows || []).forEach((u) => {
    const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
    const roleName =
      String(roleObj?.role_name || '').trim() || 'Unassigned';
    const isActive =
      String(u.account_status || '').trim().toLowerCase() === 'active';

    if (isActive) {
      activeAccountsCount += 1;
    }

    if (!roleMap.has(roleName)) {
      roleMap.set(roleName, {
        role_name: roleName,
        active: 0,
        inactive: 0,
        total: 0,
      });
    }

    const entry = roleMap.get(roleName);
    if (isActive) {
      entry.active += 1;
    } else {
      entry.inactive += 1;
    }
    entry.total += 1;
  });

  const totalAccountsCount = (userRows || []).length;
  const byRole = Array.from(roleMap.values());

  const accountSummary = {
    totalAccounts: totalAccountsCount,
    activeAccounts: activeAccountsCount,
    inactiveAccounts: Math.max(totalAccountsCount - activeAccountsCount, 0),
    byRole,
  };

  const petitionUserIds = Array.from(
    new Set(
      (pendingPetitionRows || [])
        .map((row) => row.user_id)
        .filter((id) => id !== null && id !== undefined)
    )
  );

  let petitionUsersById = new Map();
  if (petitionUserIds.length > 0) {
    const { data: petUsers, error: petUsersErr } = await dbClient
      .from('users')
      .select('user_id, fullname, dwcc_id_number, email, account_status')
      .in('user_id', petitionUserIds);

    if (petUsersErr) {
      return jsonResponse({ error: petUsersErr.message }, 500);
    }

    petitionUsersById = new Map(
      (petUsers || []).map((u) => [Number(u.user_id), u])
    );
  }

  const pendingPetitions = (pendingPetitionRows || []).map((row) => ({
    ...row,
    users: petitionUsersById.get(Number(row.user_id)) || null,
  }));

  const retentionSummary = [
    {
      key: 'events',
      label: 'Events & Proposals',
      totalCount: eventsRet.totalCount,
      expiredCount: eventsRet.expiredCount,
    },
    {
      key: 'registrations',
      label: 'Event Registrations',
      totalCount: regsRet.totalCount,
      expiredCount: regsRet.expiredCount,
    },
    {
      key: 'attendance',
      label: 'Attendance Logs',
      totalCount: attRet.totalCount,
      expiredCount: attRet.expiredCount,
    },
    {
      key: 'evaluations',
      label: 'Evaluation Responses',
      totalCount: evalsRet.totalCount,
      expiredCount: evalsRet.expiredCount,
    },
    {
      key: 'certificates',
      label: 'Issued Certificates',
      totalCount: certsRet.totalCount,
      expiredCount: certsRet.expiredCount,
    },
  ];

  const expiredRecordsCount = retentionSummary.reduce(
    (sum, row) => sum + Number(row.expiredCount || 0),
    0
  );

  return jsonResponse({
    data: {
      activeAccountsCount,
      totalAccountsCount,
      accountSummary,
      pendingPetitionsCount: Number(
        pendingPetitionsCount ?? pendingPetitions.length
      ),
      expiredRecordsCount,
      auditEventsCount: Number(auditEventsCount ?? 0),
      pendingPetitions,
      retentionSummary,
      recentAuditLogs: recentAuditLogs ?? [],
    },
  });
}

if (action === 'getSystemHealth') {
  if (!isIssoSuperAdmin(profile)) {
    return jsonResponse(
      {
        error:
          'Forbidden: System health checks are restricted to ISSO System Admin.',
      },
      403
    );
  }

  if (!dbClient) {
    return jsonResponse(
      { error: 'Server Supabase database client is not configured.' },
      500
    );
  }

  const startedAt = Date.now();
  const checks = [];

  // 1. Probe core database tables & measure round-trip latency
  const [usersCountRes, eventsCountRes, logsCountRes] = await Promise.all([
    dbClient.from('users').select('*', { count: 'exact', head: true }),
    dbClient.from('events').select('*', { count: 'exact', head: true }),
    dbClient.from('audit_logs').select('*', { count: 'exact', head: true }),
  ]);

  const dbError =
    usersCountRes.error || eventsCountRes.error || logsCountRes.error;
  const dbLatencyMs = Date.now() - startedAt;

  if (dbError) {
    checks.push({
      name: 'Proxy & Database',
      status: 'Error',
      detail: dbError.message || 'Database health probe failed.',
    });
  } else {
    checks.push({
      name: 'Proxy & Database',
      status: 'Healthy',
      detail: `${dbLatencyMs} ms · ${Number(
        usersCountRes.count ?? 0
      ).toLocaleString()} users · ${Number(
        eventsCountRes.count ?? 0
      ).toLocaleString()} events`,
    });
  }

  // 2. Verify audit trail table readability
  if (logsCountRes.error) {
    checks.push({
      name: 'Audit Trail',
      status: 'Error',
      detail: logsCountRes.error.message || 'Unable to query audit_logs.',
    });
  } else {
    checks.push({
      name: 'Audit Trail',
      status: 'Healthy',
      detail: `${Number(
        logsCountRes.count ?? 0
      ).toLocaleString()} recorded audit entries`,
    });
  }

  // 3. Probe Supabase Storage buckets (non-fatal warning if restricted)
  try {
    const { data: buckets, error: bucketErr } =
      await dbClient.storage.listBuckets();
    if (bucketErr) {
      checks.push({
        name: 'Storage Buckets',
        status: 'Warning',
        detail: bucketErr.message || 'Could not list storage buckets.',
      });
    } else {
      const count = Array.isArray(buckets) ? buckets.length : 0;
      checks.push({
        name: 'Storage Buckets',
        status: 'Healthy',
        detail: `${count} bucket${count === 1 ? '' : 's'} reachable`,
      });
    }
  } catch (storageErr) {
    checks.push({
      name: 'Storage Buckets',
      status: 'Warning',
      detail:
        storageErr instanceof Error
          ? storageErr.message
          : 'Storage check skipped',
    });
  }

  // 4. Record audit log entry (matched to public.audit_logs columns)
  try {
    const actorId = Number.isInteger(Number(profile?.user_id))
      ? Number(profile.user_id)
      : null;
    const actorIdentifier =
      String(profile?.dwcc_id_number || '').trim() ||
      (actorId !== null ? String(actorId) : 'UNKNOWN');

    await dbClient.from('audit_logs').insert({
      user_id: actorId,
      action_performed: `SYSTEM_HEALTH_CHECK|${actorIdentifier}|${
        Date.now() - startedAt
      }ms`.slice(0, 255),
      logged_at: new Date().toISOString(),
    });
  } catch (auditInsertErr) {
    console.warn(
      '[worker] Failed to write SYSTEM_HEALTH_CHECK audit log:',
      auditInsertErr
    );
  }

  const totalLatencyMs = Date.now() - startedAt;
  const hasError = checks.some((c) => c.status === 'Error');
  const hasWarning = checks.some((c) => c.status === 'Warning');
  const overallStatus = hasError
    ? 'Degraded'
    : hasWarning
      ? 'Attention Needed'
      : 'Healthy';

  const resolvedRoleName =
    profile?.role_name ||
    (Array.isArray(profile?.roles)
      ? profile.roles[0]?.role_name
      : profile?.roles?.role_name) ||
    null;

  return jsonResponse({
    data: {
      overallStatus,
      latencyMs: totalLatencyMs,
      checkedAt: new Date().toISOString(),
      checkedBy: {
        user_id: profile?.user_id ?? null,
        dwcc_id_number: profile?.dwcc_id_number ?? null,
        role_name: resolvedRoleName,
      },
      checks,
    },
  });
}

// Loads all accounts, roles, departments, and active academic year for ISSO Account Management
if (action === 'getIssoAccountsDirectory') {
  if (!isIssoSuperAdmin(profile)) {
    return jsonResponse(
      { error: 'Forbidden: ISSO Super Admin access required.' },
      403
    );
  }

  const [
    { data: usersRows, error: usersErr },
    { data: rolesRows, error: rolesErr },
    { data: departmentsRows, error: deptsErr },
    { data: academicYearsRows, error: ayErr },
  ] = await Promise.all([
    dbClient
      .from('users')
      .select(
        `
        user_id,
        auth_user_id,
        dwcc_id_number,
        fullname,
        email,
        department_id,
        role_id,
        account_status,
        rfid_tag_uid,
        school_year,
        created_at,
        inactivated_at,
        closed_at,
        roles:role_id (
          role_id,
          role_name
        ),
        departments:department_id (
          department_id,
          department_code,
          department_name,
          max_year_level
        )
        `
      )
      .order('created_at', { ascending: false }),
    dbClient
      .from('roles')
      .select('role_id, role_name')
      .order('role_id', { ascending: true }),
    dbClient
      .from('departments')
      .select(
        'department_id, department_code, department_name, max_year_level, created_at'
      )
      .order('department_code', { ascending: true }),
    dbClient
      .from('academic_years')
      .select(
        'academic_year_id, school_year, active_semester, is_active, created_by, created_at, closed_at'
      )
      .order('is_active', { ascending: false })
      .order('academic_year_id', { ascending: false }),
  ]);

  if (usersErr || rolesErr || deptsErr || ayErr) {
    return jsonResponse(
      {
        error:
          usersErr?.message ||
          rolesErr?.message ||
          deptsErr?.message ||
          ayErr?.message ||
          'Failed to load accounts directory.',
      },
      500
    );
  }

  const normalizedUsers = (usersRows || []).map((row) => {
    const roleObj = Array.isArray(row.roles) ? row.roles[0] : row.roles;
    const deptObj = Array.isArray(row.departments)
      ? row.departments[0]
      : row.departments;

    return {
      user_id: row.user_id,
      auth_user_id: row.auth_user_id ?? null,
      dwcc_id_number: row.dwcc_id_number || '',
      fullname: row.fullname || '',
      email: row.email || '',
      department_id: row.department_id ?? null,
      role_id: row.role_id ?? null,
      account_status: row.account_status || 'Active',
      rfid_tag_uid: row.rfid_tag_uid ?? null,
      school_year: row.school_year ?? null,
      created_at: row.created_at || null,
      inactivated_at: row.inactivated_at ?? null,
      closed_at: row.closed_at ?? null,
      role_name: roleObj?.role_name || 'Unassigned',
      department_code: deptObj?.department_code || '—',
      department_name: deptObj?.department_name || 'Campus-Wide',
      max_year_level: deptObj?.max_year_level ?? 4,
    };
  });

  const normalizedDepartments = (departmentsRows || []).map((dept) => ({
    ...dept,
    max_year_level: Number(dept.max_year_level) || 4,
  }));

  const ayList = Array.isArray(academicYearsRows) ? academicYearsRows : [];
  const activeAyRow = ayList.find((r) => Boolean(r?.is_active)) || null;
  const activeAcademicYear = activeAyRow
    ? String(activeAyRow.school_year || '')
        .replace(/\s*[–—-]\s*/g, '-')
        .trim()
    : null;
  const activeSemester = activeAyRow
    ? String(activeAyRow.active_semester || '').trim()
    : null;

  return jsonResponse({
    data: {
      users: normalizedUsers,
      roles: rolesRows || [],
      departments: normalizedDepartments,
      academicYears: ayList,
      activeAcademicYear,
      activeSemester,
      hasActiveTerm: Boolean(activeAyRow),
    },
  });
}

if (action === 'createIssoAccount') {
  if (!isIssoSuperAdmin(profile)) {
    return jsonResponse(
      { error: 'Forbidden: ISSO Super Admin access required.' },
      403
    );
  }
  return createIssoAccount(
    dbClient,
    profile,
    payload,
    request?.headers?.get('cf-connecting-ip') || null,
    env
  );
}

if (action === 'updateIssoAccount') {
  if (!isIssoSuperAdmin(profile)) {
    return jsonResponse(
      { error: 'Forbidden: ISSO Super Admin access required.' },
      403
    );
  }
  return updateIssoAccount(dbClient, profile, payload, env);
}

if (action === 'deleteIssoAccount') {
  if (!isIssoSuperAdmin(profile)) {
    return jsonResponse(
      { error: 'Forbidden: ISSO Super Admin access required.' },
      403
    );
  }
  return deleteIssoAccount(dbClient, profile, payload, env);
}

// Closes ('Inactive') or reopens ('Active') an account while preventing self-closure or closing Advisers/Officers with ongoing events.
if (action === 'toggleIssoAccountStatus') {
  if (!isIssoSuperAdmin(profile)) {
    return jsonResponse(
      { error: 'Forbidden: ISSO Super Admin access required.' },
      403
    );
  }

  const targetUserId = Number(payload?.user_id ?? payload?.userId ?? 0);
  const rawNextStatus = String(payload?.next_status || '').trim();
  const ALLOWED_STATUSES = ['Active', 'Inactive', 'Closed'];

  if (!ALLOWED_STATUSES.includes(rawNextStatus)) {
    return jsonResponse(
      { error: 'next_status must be Active, Inactive, or Closed.' },
      400
    );
  }
  const nextStatus = rawNextStatus;

  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return jsonResponse({ error: 'user_id is required.' }, 400);
  }

  if (Number(profile?.user_id) === targetUserId) {
    return jsonResponse(
      { error: 'You cannot close or deactivate your own ISSO account.' },
      400
    );
  }

  const { data: targetUser, error: fetchErr } = await dbClient
    .from('users')
    .select(
      `
      user_id,
      auth_user_id,
      fullname,
      email,
      department_id,
      role_id,
      account_status,
      roles:role_id (
        role_name
      )
      `
    )
    .eq('user_id', targetUserId)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!targetUser) {
    return jsonResponse({ error: 'Target account not found.' }, 404);
  }

  const targetRoleName = Array.isArray(targetUser.roles)
    ? targetUser.roles[0]?.role_name
    : targetUser.roles?.role_name;

  const normalizedRole = String(targetRoleName || '')
    .trim()
    .toLowerCase();
  const isOfficer = normalizedRole.includes('officer');
  const isAdviser =
    normalizedRole.includes('adviser') || normalizedRole.includes('advisor');
  const isAdmin = normalizedRole.includes('admin');
  const isDeactivatingOrClosing =
    nextStatus === 'Inactive' || nextStatus === 'Closed';

  // Block closing or deactivating Officer, Adviser, or Admin accounts with active/ongoing events
  if (isDeactivatingOrClosing && (isOfficer || isAdviser || isAdmin)) {
    const ACTIVE_EVENT_STATUSES = [
      'Pending',
      'Approved',
      'Published',
      'Ongoing',
      'Active',
    ];

    const filters = [];
    if (isOfficer) {
      filters.push(`created_by_officer_id.eq.${Number(targetUser.user_id)}`);
    }
    if (isAdviser && targetUser.department_id) {
      filters.push(
        `organizing_department_id.eq.${Number(targetUser.department_id)}`
      );
    }
    if (isAdmin) {
      filters.push(`approved_by_admin_id.eq.${Number(targetUser.user_id)}`);
    }

    if (filters.length > 0) {
      let eventsQuery = dbClient
        .from('events')
        .select('event_id, title, event_status')
        .in('event_status', ACTIVE_EVENT_STATUSES);

      if (filters.length === 1) {
        const [col, val] = filters[0].split('.eq.');
        eventsQuery = eventsQuery.eq(col, Number(val));
      } else {
        eventsQuery = eventsQuery.or(filters.join(','));
      }

      const { data: activeEvents, error: eventsErr } = await eventsQuery;
      if (eventsErr) throw eventsErr;

      if (activeEvents && activeEvents.length > 0) {
        const sampleList = activeEvents
          .slice(0, 3)
          .map((ev) => `${ev.title || ev.event_id} (${ev.event_status})`)
          .join(', ');

        const actionLabel = nextStatus === 'Closed' ? 'close' : 'deactivate';
        return jsonResponse(
          {
            error: `Cannot ${actionLabel} this account while there ${
              activeEvents.length === 1
                ? 'is an active event'
                : `are ${activeEvents.length} active events`
            }: ${sampleList}. Complete, reject, or cancel them first.`,
          },
          400
        );
      }
    }
  }

  const nowIso = new Date().toISOString();
  const updateFields = {
    account_status: nextStatus,
  };

  if (nextStatus === 'Inactive') {
    updateFields.inactivated_at = nowIso;
  } else if (nextStatus === 'Closed') {
    updateFields.closed_at = nowIso;
  } else if (nextStatus === 'Active') {
    updateFields.inactivated_at = null;
    updateFields.closed_at = null;
  }

  const { data: updatedUser, error: updateErr } = await dbClient
    .from('users')
    .update(updateFields)
    .eq('user_id', targetUserId)
    .select('user_id, fullname, email, account_status, inactivated_at, closed_at')
    .single();

  if (updateErr) throw updateErr;

  // Revoke or restore Supabase Auth sign-in when closing or reopening
  if (targetUser.auth_user_id && dbClient?.auth?.admin?.updateUserById) {
    try {
      if (nextStatus === 'Closed') {
        await dbClient.auth.admin.updateUserById(targetUser.auth_user_id, {
          ban_duration: 'none', // ~100 years: blocks login while preserving auth_user_id history
        });
      } else if (nextStatus === 'Active') {
        await dbClient.auth.admin.updateUserById(targetUser.auth_user_id, {
          ban_duration: 'none',
        });
      }
    } catch {
      // Non-blocking if auth admin update is unavailable
    }
  }

  const auditAction =
    nextStatus === 'Closed'
      ? 'ISSO_ACCOUNT_CLOSED'
      : nextStatus === 'Inactive'
        ? 'ISSO_ACCOUNT_DEACTIVATED'
        : 'ISSO_ACCOUNT_REOPENED';

  await dbClient.from('audit_logs').insert({
    user_id: profile?.user_id ?? null,
    action_performed: `${auditAction}|${targetUserId}|${targetUser.email}`.slice(
      0,
      255
    ),
    logged_at: nowIso,
  });

  // Notify department Adviser(s) when an Officer account is closed, deactivated, or reopened by ISSO
  if (isOfficer && targetUser.department_id) {
    const adviserIds = await getUserIdsByRole(
      dbClient,
      'adviser',
      targetUser.department_id
    );

    if (adviserIds.length > 0) {
      const title =
        nextStatus === 'Closed'
          ? 'Officer Account Closed by ISSO'
          : nextStatus === 'Inactive'
            ? 'Officer Account Set Inactive by ISSO'
            : 'Officer Account Reopened by ISSO';

      const message =
        nextStatus === 'Closed'
          ? `Department officer account for ${targetUser.fullname} (${targetUser.email}) has been closed by ISSO.`
          : nextStatus === 'Inactive'
            ? `Department officer account for ${targetUser.fullname} (${targetUser.email}) has been set to Inactive by ISSO.`
            : `Department officer account for ${targetUser.fullname} (${targetUser.email}) has been reopened by ISSO.`;

      await notifyUsers(dbClient, {
        userIds: adviserIds,
        title,
        message,
        link: '/adviser/accounts',
      });
    }
  }

  return jsonResponse({ data: updatedUser });
}

  // Loads all alumni reactivation petitions with user & department details
  if (action === 'getIssoPetitionsData') {
    if (!isIssoSuperAdmin(profile)) {
      return jsonResponse(
        { error: 'Forbidden: ISSO Super Admin access required.' },
        403
      );
    }

    // Automatically evaluate and send 1-day-before-expiration reminders to ISSO
    await evaluateIssoPetitionExpirationReminders(dbClient);

    const { data: petitionRows, error: petErr } = await dbClient
      .from('account_petitions')
      .select(
        'petition_id, user_id, active_email, reason, status, reviewed_by_admin_id, submitted_at, access_expires_at'
      )
      .order('submitted_at', { ascending: false });

    if (petErr) {
      return jsonResponse({ error: petErr.message }, 500);
    }

    const userIds = Array.from(
      new Set(
        (petitionRows || [])
          .map((row) => row.user_id)
          .filter((id) => id !== null && id !== undefined)
      )
    );

    let usersById = new Map();
    let deptsById = new Map();

    if (userIds.length > 0) {
      const { data: userRows, error: usersErr } = await dbClient
        .from('users')
        .select(
          'user_id, dwcc_id_number, fullname, email, account_status, department_id, created_at'
        )
        .in('user_id', userIds);

      if (usersErr) {
        return jsonResponse({ error: usersErr.message }, 500);
      }

      usersById = new Map(
        (userRows || []).map((u) => [Number(u.user_id), u])
      );

      const deptIds = Array.from(
        new Set(
          (userRows || [])
            .map((u) => u.department_id)
            .filter((id) => id !== null && id !== undefined)
        )
      );

      if (deptIds.length > 0) {
        const { data: deptRows, error: deptErr } = await dbClient
          .from('departments')
          .select('department_id, department_code, department_name')
          .in('department_id', deptIds);

        if (deptErr) {
          return jsonResponse({ error: deptErr.message }, 500);
        }

        deptsById = new Map(
          (deptRows || []).map((d) => [Number(d.department_id), d])
        );
      }
    }

    const normalizedPetitions = (petitionRows || []).map((row) => {
      const userObj = usersById.get(Number(row.user_id)) || null;
      const deptObj =
        userObj?.department_id !== null && userObj?.department_id !== undefined
          ? deptsById.get(Number(userObj.department_id)) || null
          : null;

      const petitionStatus = row.status || 'Pending';
      const submittedAt = row.submitted_at || null;
      const submittedAtMs = submittedAt ? new Date(submittedAt).getTime() : 0;

      // Prefer persisted access_expires_at; fall back to submitted_at + 7 days for legacy approved rows
      const accessExpiresAt =
        petitionStatus === 'Approved'
          ? row.access_expires_at ||
          (submittedAtMs
            ? new Date(submittedAtMs + 7 * 24 * 60 * 60 * 1000).toISOString()
            : null)
          : null;

      return {
        petition_id: row.petition_id,
        user_id: row.user_id,
        active_email: row.active_email || null,
        reason: row.reason || 'Alumni certificate access request',
        petition_status: petitionStatus,
        reviewed_by_admin_id: row.reviewed_by_admin_id ?? null,
        submitted_at: submittedAt,
        created_at: submittedAt,
        user_created_at: userObj?.created_at || null,
        access_expires_at: accessExpiresAt,
        fullname: userObj?.fullname || 'Unknown Alumnus',
        dwcc_id_number: userObj?.dwcc_id_number || '—',
        email: userObj?.email || '—',
        account_status: userObj?.account_status || 'Inactive',
        department_code: deptObj?.department_code || 'DWCC',
        department_name: deptObj?.department_name || 'Campus',
        identity_verified: Boolean(userObj?.dwcc_id_number && userObj?.email),
      };
    });

    return jsonResponse({
      data: {
        petitions: normalizedPetitions,
      },
    });
  }

// Approves or rejects an alumni reactivation petition and records an audit log
if (action === 'reviewIssoAccountPetition') {
  if (!isIssoSuperAdmin(profile)) {
    return jsonResponse(
      { error: 'Forbidden: ISSO Super Admin access required.' },
      403
    );
  }

  const petitionId = Number(payload?.petition_id ?? payload?.petitionId ?? 0);
  const decision = String(payload?.decision || '').trim(); // 'Approved' | 'Rejected'

  if (
    !Number.isInteger(petitionId) ||
    petitionId <= 0 ||
    !['Approved', 'Rejected'].includes(decision)
  ) {
    return jsonResponse(
      {
        error:
          'Valid petition_id and decision (Approved or Rejected) are required.',
      },
      400
    );
  }

  const { data: existingPetition, error: fetchErr } = await dbClient
    .from('account_petitions')
    .select(
      'petition_id, user_id, active_email, reason, status, reviewed_by_admin_id, submitted_at, access_expires_at'
    )
    .eq('petition_id', petitionId)
    .maybeSingle();

  if (fetchErr) {
    return jsonResponse({ error: fetchErr.message }, 500);
  }
  if (!existingPetition) {
    return jsonResponse({ error: 'Petition not found.' }, 404);
  }

  const baseMs = Date.now();
  const accessExpiresAt =
    decision === 'Approved'
      ? new Date(baseMs + 7 * 24 * 60 * 60 * 1000).toISOString()
      : null;

  const reviewerUserId = Number.isInteger(Number(profile?.user_id))
    ? Number(profile.user_id)
    : null;

  const { data: updatedPetition, error: updateErr } = await dbClient
    .from('account_petitions')
    .update({
      status: decision,
      reviewed_by_admin_id: reviewerUserId,
      access_expires_at: accessExpiresAt,
    })
    .eq('petition_id', petitionId)
    .select(
      'petition_id, user_id, active_email, reason, status, reviewed_by_admin_id, submitted_at, access_expires_at'
    )
    .single();

  if (updateErr) {
    return jsonResponse({ error: updateErr.message }, 400);
  }

  let alumnusLabel = `User #${existingPetition.user_id}`;
  let idLabel = String(existingPetition.user_id);

  if (existingPetition.user_id) {
    const { data: targetUser } = await dbClient
      .from('users')
      .select('user_id, dwcc_id_number, fullname, email, account_status')
      .eq('user_id', existingPetition.user_id)
      .maybeSingle();

    if (targetUser) {
      alumnusLabel = targetUser.fullname || alumnusLabel;
      idLabel = targetUser.dwcc_id_number || idLabel;
    }

    if (decision === 'Approved') {
      await dbClient
        .from('users')
        .update({
          account_status: 'Active',
          inactivated_at: null,
          closed_at: null,
        })
        .eq('user_id', existingPetition.user_id);
    }
  }

  const logPrefix =
    decision === 'Approved'
      ? 'ISSO_PETITION_APPROVED'
      : 'ISSO_PETITION_REJECTED';

  await dbClient.from('audit_logs').insert({
    user_id: reviewerUserId,
    action_performed:
      `${logPrefix}|${idLabel}|${alumnusLabel}|7_DAYS_READ_ONLY`.slice(
        0,
        255
      ),
    logged_at: new Date().toISOString(),
  });

  return jsonResponse({
    data: {
      ...updatedPetition,
      petition_status: updatedPetition.status,
      access_expires_at:
        updatedPetition.access_expires_at ?? accessExpiresAt,
    },
  });
}

  // Loads 5-year retention datasets across Events, Registrations, Attendance, Evaluations, and Certificates
  if (action === 'getIssoRetentionData') {
    if (!isIssoSuperAdmin(profile)) {
      return jsonResponse(
        { error: 'Forbidden: ISSO Super Admin access required.' },
        403
      );
    }

    const nowMs = Date.now();
    const cutoffIso = new Date(
      nowMs - 5 * 365.25 * 24 * 60 * 60 * 1000
    ).toISOString();

    const [
      eventRows,
      clearanceRows,
      regRows,
      attRows,
      evalRespRows,
      evalQuestionRows,
      evalTemplateRows,
      certRows,
      deptRows,
      userRows,
      masterlistRows,
      masterlistEntryRows,
      petitionRows,
    ] = await Promise.all([
      safeSelectTable(
        dbClient,
        'events',
        'event_id, title, audience_scope, event_status, organizing_department_id, created_at',
        'created_at',
        false
      ),
      safeSelectTable(
        dbClient,
        'facility_clearances',
        'clearance_id, event_id, venue_id, clearance_status, created_at',
        'created_at',
        false
      ),
      safeSelectTable(
        dbClient,
        'event_registrations',
        'registration_id, event_id, student_id, registration_status, registration_timestamp',
        'registration_timestamp',
        false
      ),
      safeSelectTable(
        dbClient,
        'attendance_logs',
        'attendance_id, event_id, student_id, participant_type, check_in_timestamp',
        'check_in_timestamp',
        false
      ),
      safeSelectTable(
        dbClient,
        'evaluation_responses',
        'response_id, event_id, student_id, answer_text, submitted_at',
        'submitted_at',
        false
      ),
      safeSelectTable(
        dbClient,
        'evaluation_questions',
        'question_id, template_id, question_text, question_type, is_required',
        'question_id',
        false
      ),
      safeSelectTable(
        dbClient,
        'evaluation_templates',
        'template_id, template_name, instructions, created_at',
        'created_at',
        false
      ),
      safeSelectTable(
        dbClient,
        'issued_certificates',
        'certificate_id, certificate_code, event_id, student_id, issued_student_fullname, issued_at',
        'issued_at',
        false
      ),
      safeSelectTable(
        dbClient,
        'departments',
        'department_id, department_code, department_name'
      ),
      safeSelectTable(
        dbClient,
        'users',
        'user_id, dwcc_id_number, fullname, email, department_id, account_status, created_at',
        'created_at',
        false
      ),
      safeSelectTable(
        dbClient,
        'masterlists',
        'masterlist_id, department_id, school_year, semester, file_name, is_active, uploaded_at',
        'uploaded_at',
        false
      ),
      safeSelectTable(
        dbClient,
        'masterlist_entries',
        'entry_id, masterlist_id, dwcc_id_number, full_name, course_and_year, email, verification_status, gender',
        'entry_id',
        false
      ),
      safeSelectTable(
        dbClient,
        'account_petitions',
        'petition_id, user_id, active_email, reason, status, submitted_at, access_expires_at',
        'submitted_at',
        false
      ),
    ]);

    const deptMap = new Map(
      (deptRows || []).map((d) => [
        Number(d.department_id),
        d.department_code || d.department_name,
      ])
    );
    const userMap = new Map(
      (userRows || []).map((u) => [Number(u.user_id), u])
    );
    const userByDwccIdMap = new Map(
      (userRows || [])
        .filter((u) => u?.dwcc_id_number)
        .map((u) => [String(u.dwcc_id_number).trim().toLowerCase(), u])
    );
    const eventMap = new Map(
      (eventRows || []).map((e) => [String(e.event_id), e])
    );
    const masterlistMap = new Map(
      (masterlistRows || []).map((m) => [Number(m.masterlist_id), m])
    );
    const templateMap = new Map(
      (evalTemplateRows || []).map((t) => [Number(t.template_id), t])
    );

    const activeEventStatuses = new Set(['pending', 'approved', 'published']);
    const activeClearanceStatuses = new Set(['pending', 'approved', 'active']);

    const getEventRestriction = (evt, isExpired) => {
      if (!isExpired) return { restricted: false, reason: '' };
      const statusRaw = String(evt?.approval_status || '').trim();
      if (activeEventStatuses.has(statusRaw.toLowerCase())) {
        return { restricted: true, reason: `Event is ${statusRaw}` };
      }
      return { restricted: false, reason: '' };
    };

    const getClearanceRestriction = (clr, isExpired) => {
      if (!isExpired) return { restricted: false, reason: '' };
      const statusRaw = String(clr?.clearance_status || '').trim();
      if (activeClearanceStatuses.has(statusRaw.toLowerCase())) {
        return { restricted: true, reason: `Clearance is ${statusRaw}` };
      }
      const parentEvt = eventMap.get(String(clr?.event_id || ''));
      return getEventRestriction(parentEvt, true);
    };

    const getUserRestriction = (student, isExpired) => {
      if (!isExpired) return { restricted: false, reason: '' };
      const acctStatus = String(student?.account_status || '')
        .trim()
        .toLowerCase();
      if (acctStatus === 'active') {
        return { restricted: true, reason: 'User account is Active' };
      }
      return { restricted: false, reason: '' };
    };

    // 1. Combined Events + Event Registrations + Facility Clearances
    const eventsOnlyDataset = (eventRows || []).map((e) => {
      const deptCode =
        deptMap.get(Number(e.organizing_department_id)) ||
        e.audience_scope ||
        'Campus';
      const meta = buildRetentionMeta(e.created_at, nowMs);
      const restriction = getEventRestriction(e, Boolean(meta?.is_expired));

      return {
        record_key: `events:${e.event_id}`,
        source_table: 'events',
        id: e.event_id,
        raw_id: e.event_id,
        title: e.title || e.event_id,
        code: e.event_id,
        category: deptCode,
        record_date: e.created_at,
        event_status: e.approval_status || null,
        purge_restricted: restriction.restricted,
        restriction_reason: restriction.reason,
        ...meta,
      };
    });

    const registrationsDataset = (regRows || []).map((r) => {
      const student = userMap.get(Number(r.student_id));
      const evt = eventMap.get(String(r.event_id));
      const deptCode = deptMap.get(Number(student?.department_id)) || 'Student';
      const meta = buildRetentionMeta(r.registration_timestamp, nowMs);
      const restriction = getUserRestriction(student, Boolean(meta?.is_expired));

      return {
        record_key: `event_registrations:${r.registration_id}`,
        source_table: 'event_registrations',
        id: `REG-${r.registration_id}`,
        raw_id: r.registration_id,
        event_id: r.event_id,
        title: `${student?.fullname || `Student #${r.student_id}`} · ${evt?.title || r.event_id || 'Registration'
          }`,
        code: r.event_id || `REG-${r.registration_id}`,
        category: deptCode,
        record_date: r.registration_timestamp,
        subtitle: evt?.title || r.registration_status || 'Registered',
        account_status: student?.account_status || null,
        purge_restricted: restriction.restricted,
        restriction_reason: restriction.reason,
        ...meta,
      };
    });

    const clearancesDataset = (clearanceRows || []).map((clr) => {
      const parentEvt = eventMap.get(String(clr.event_id || ''));
      const deptCode =
        deptMap.get(Number(parentEvt?.organizing_department_id)) ||
        'Facility Clearance';
      const meta = buildRetentionMeta(clr.created_at, nowMs);
      const restriction = getClearanceRestriction(clr, Boolean(meta?.is_expired));

      return {
        record_key: `facility_clearances:${clr.clearance_id}`,
        source_table: 'facility_clearances',
        id: `CLR-${clr.clearance_id}`,
        raw_id: clr.clearance_id,
        event_id: clr.event_id,
        title: parentEvt?.title
          ? `${parentEvt.title} (Facility Clearance)`
          : `Facility Clearance #${clr.clearance_id}`,
        code: clr.event_id || `CLR-${clr.clearance_id}`,
        category: deptCode,
        record_date: clr.created_at,
        clearance_status: clr.clearance_status || null,
        purge_restricted: restriction.restricted,
        restriction_reason: restriction.reason,
        ...meta,
      };
    });

    const eventsDataset = [
      ...eventsOnlyDataset,
      ...registrationsDataset,
      ...clearancesDataset,
    ].sort((a, b) => new Date(b.record_date || 0) - new Date(a.record_date || 0));

    // 2. Attendance
    const attendanceDataset = (attRows || []).map((a) => {
      const student = userMap.get(Number(a.student_id));
      const deptCode =
        deptMap.get(Number(student?.department_id)) ||
        a.participant_type ||
        'Attendee';
      const meta = buildRetentionMeta(a.check_in_timestamp, nowMs);
      const restriction = getUserRestriction(student, Boolean(meta?.is_expired));

      return {
        record_key: `attendance:${a.attendance_id}`,
        source_table: 'attendance_logs',
        id: `ATT-${a.attendance_id}`,
        raw_id: a.attendance_id,
        title: student?.fullname || `Attendee #${a.student_id}`,
        code: a.event_id || `ATT-${a.attendance_id}`,
        category: deptCode,
        record_date: a.check_in_timestamp,
        subtitle: a.participant_type || 'Check-in',
        account_status: student?.account_status || null,
        purge_restricted: restriction.restricted,
        restriction_reason: restriction.reason,
        ...meta,
      };
    });

    // 3. Evaluations (responses + questions + templates)
    const evalResponsesDataset = (evalRespRows || []).map((ev) => {
      const student = userMap.get(Number(ev.student_id));
      const deptCode =
        deptMap.get(Number(student?.department_id)) || 'Evaluation Response';
      const meta = buildRetentionMeta(ev.submitted_at, nowMs);
      const restriction = getUserRestriction(student, Boolean(meta?.is_expired));

      return {
        record_key: `evaluation_responses:${ev.response_id}`,
        source_table: 'evaluation_responses',
        id: `EVAL-${ev.response_id}`,
        raw_id: ev.response_id,
        title: student?.fullname || `Respondent #${ev.student_id}`,
        code: ev.event_id || `EVAL-${ev.response_id}`,
        category: deptCode,
        record_date: ev.submitted_at,
        account_status: student?.account_status || null,
        purge_restricted: restriction.restricted,
        restriction_reason: restriction.reason,
        ...meta,
      };
    });

    const evalQuestionsDataset = (evalQuestionRows || []).map((q) => {
      const tpl = templateMap.get(Number(q.template_id));
      const fallbackDate = tpl?.created_at || null;
      const meta = buildRetentionMeta(fallbackDate, nowMs);

      return {
        record_key: `evaluation_questions:${q.question_id}`,
        source_table: 'evaluation_questions',
        id: `Q-${q.question_id}`,
        raw_id: q.question_id,
        title: q.question_text || `Question #${q.question_id}`,
        code: tpl?.template_name || `Template #${q.template_id || 'N/A'}`,
        category: 'Evaluation Question',
        record_date: fallbackDate,
        purge_restricted: false,
        restriction_reason: '',
        ...meta,
      };
    });

    const evalTemplatesDataset = (evalTemplateRows || []).map((t) => {
      const meta = buildRetentionMeta(t.created_at, nowMs);

      return {
        record_key: `evaluation_templates:${t.template_id}`,
        source_table: 'evaluation_templates',
        id: `TPL-${t.template_id}`,
        raw_id: t.template_id,
        title: t.template_name || `Template #${t.template_id}`,
        code: `TPL-${t.template_id}`,
        category: 'Evaluation Template',
        record_date: t.created_at,
        purge_restricted: false,
        restriction_reason: '',
        ...meta,
      };
    });

    const evaluationsDataset = [
      ...evalResponsesDataset,
      ...evalQuestionsDataset,
      ...evalTemplatesDataset,
    ].sort((a, b) => new Date(b.record_date || 0) - new Date(a.record_date || 0));

    // 4. Certificates
    const certificatesDataset = (certRows || []).map((c) => {
      const student = userMap.get(Number(c.student_id));
      const deptCode =
        deptMap.get(Number(student?.department_id)) || 'Certificate';
      const meta = buildRetentionMeta(c.issued_at, nowMs);
      const restriction = getUserRestriction(student, Boolean(meta?.is_expired));

      return {
        record_key: `certificates:${c.certificate_id}`,
        source_table: 'issued_certificates',
        id: c.certificate_code || `CERT-${c.certificate_id}`,
        raw_id: c.certificate_id,
        title:
          c.issued_student_fullname ||
          student?.fullname ||
          `Recipient #${c.student_id}`,
        code: c.event_id || c.certificate_code,
        category: deptCode,
        record_date: c.issued_at,
        account_status: student?.account_status || null,
        purge_restricted: restriction.restricted,
        restriction_reason: restriction.reason,
        ...meta,
      };
    });

    // 5. Accounts (users)
    const accountsDataset = (userRows || []).map((u) => {
      const deptCode = deptMap.get(Number(u.department_id)) || 'Account';
      const meta = buildRetentionMeta(u.created_at, nowMs);
      const isExpired = Boolean(meta?.is_expired);
      const isActive =
        String(u.account_status || '').trim().toLowerCase() === 'active';

      return {
        record_key: `accounts:${u.user_id}`,
        source_table: 'users',
        id: u.dwcc_id_number || `USR-${u.user_id}`,
        raw_id: u.user_id,
        title: u.fullname || u.email || `User #${u.user_id}`,
        code: u.email || `USR-${u.user_id}`,
        category: deptCode,
        record_date: u.created_at,
        account_status: u.account_status || null,
        purge_restricted: isExpired && isActive,
        restriction_reason: isExpired && isActive ? 'Account status is Active' : '',
        ...meta,
      };
    });

    // 6. Masterlist (masterlists)
    const masterlistDataset = (masterlistRows || []).map((m) => {
      const deptCode = deptMap.get(Number(m.department_id)) || 'Masterlist';
      const meta = buildRetentionMeta(m.uploaded_at, nowMs);
      const isExpired = Boolean(meta?.is_expired);
      const isActiveRoster = m.is_active === true;

      return {
        record_key: `masterlist:${m.masterlist_id}`,
        source_table: 'masterlists',
        id: `ML-${m.masterlist_id}`,
        raw_id: m.masterlist_id,
        title: m.file_name || `Masterlist #${m.masterlist_id}`,
        code:
          [m.school_year, m.semester].filter(Boolean).join(' · ') ||
          `ML-${m.masterlist_id}`,
        category: deptCode,
        record_date: m.uploaded_at,
        is_active: isActiveRoster,
        purge_restricted: isExpired && isActiveRoster,
        restriction_reason:
          isExpired && isActiveRoster ? 'Masterlist batch is Active' : '',
        ...meta,
      };
    });

    // 7. Masterlist Entries (masterlist_entries)
    const masterlistEntriesDataset = (masterlistEntryRows || []).map((entry) => {
      const parentMl = masterlistMap.get(Number(entry.masterlist_id));
      const deptCode =
        deptMap.get(Number(parentMl?.department_id)) || 'Masterlist Entry';
      const linkedUser = entry.dwcc_id_number
        ? userByDwccIdMap.get(String(entry.dwcc_id_number).trim().toLowerCase())
        : null;
      const entryDate = parentMl?.uploaded_at || null;
      const meta = buildRetentionMeta(entryDate, nowMs);
      const isExpired = Boolean(meta?.is_expired);
      const isActiveUser =
        String(linkedUser?.account_status || '').trim().toLowerCase() === 'active';
      const isActiveParent = parentMl?.is_active === true;
      const restricted = isExpired && (isActiveUser || isActiveParent);

      return {
        record_key: `masterlist_entries:${entry.entry_id}`,
        source_table: 'masterlist_entries',
        id: entry.dwcc_id_number || `ENTRY-${entry.entry_id}`,
        raw_id: entry.entry_id,
        title:
          entry.full_name || entry.dwcc_id_number || `Entry #${entry.entry_id}`,
        code: `ML-${entry.masterlist_id}`,
        category: deptCode,
        record_date: entryDate,
        account_status: linkedUser?.account_status || null,
        masterlist_is_active: isActiveParent,
        purge_restricted: restricted,
        restriction_reason: restricted
          ? isActiveUser
            ? 'Linked user account is Active'
            : 'Parent masterlist is Active'
          : '',
        ...meta,
      };
    });

    // 8. Petitions (account_petitions)
    const petitionsDataset = (petitionRows || []).map((pet) => {
      const petitioner = userMap.get(Number(pet.user_id));
      const deptCode =
        deptMap.get(Number(petitioner?.department_id)) || 'Petition';
      const meta = buildRetentionMeta(pet.submitted_at, nowMs);
      const isExpired = Boolean(meta?.is_expired);
      const statusLower = String(pet.status || '').trim().toLowerCase();
      const isActiveUser =
        String(petitioner?.account_status || '').trim().toLowerCase() === 'active';
      const restricted =
        isExpired && (statusLower === 'pending' || isActiveUser);

      return {
        record_key: `petitions:${pet.petition_id}`,
        source_table: 'account_petitions',
        id: `PET-${pet.petition_id}`,
        raw_id: pet.petition_id,
        title: petitioner?.fullname || `User #${pet.user_id}`,
        code: petitioner?.dwcc_id_number || `PET-${pet.petition_id}`,
        category: deptCode,
        record_date: pet.submitted_at,
        status: pet.status || 'Pending',
        account_status: petitioner?.account_status || null,
        purge_restricted: restricted,
        restriction_reason: restricted
          ? statusLower === 'pending'
            ? 'Petition is still Pending review'
            : 'Petitioner account is Active'
          : '',
        ...meta,
      };
    });

    const datasets = {
      events: eventsDataset,
      attendance: attendanceDataset,
      evaluations: evaluationsDataset,
      certificates: certificatesDataset,
      accounts: accountsDataset,
      masterlist: masterlistDataset,
      masterlist_entries: masterlistEntriesDataset,
      petitions: petitionsDataset,
    };

    const allRecords = Object.values(datasets).flat();
    const expiredTotal = allRecords.filter((r) => r.is_expired).length;
    const expiringSoonTotal = allRecords.filter((r) => r.is_expiring_soon).length;
    const restrictedExpiredTotal = allRecords.filter(
      (r) => r.is_expired && r.purge_restricted
    ).length;

    return jsonResponse({
      data: {
        cutoff_date: cutoffIso,
        calculated_at: new Date(nowMs).toISOString(),
        expired_total: expiredTotal,
        expiring_soon_total: expiringSoonTotal,
        restricted_expired_total: restrictedExpiredTotal,
        counts: {
          events: eventsDataset.length,
          attendance: attendanceDataset.length,
          evaluations: evaluationsDataset.length,
          certificates: certificatesDataset.length,
          accounts: accountsDataset.length,
          masterlist: masterlistDataset.length,
          masterlist_entries: masterlistEntriesDataset.length,
          petitions: petitionsDataset.length,
        },
        datasets,
      },
    });
  }

  // Logs an archive export action in audit_logs before purging
  if (action === 'exportIssoRetentionArchive') {
    if (!isIssoSuperAdmin(profile)) {
      return jsonResponse(
        { error: 'Forbidden: ISSO Super Admin access required.' },
        403
      );
    }

    const ALLOWED_TABS = new Set([
      'events',
      'attendance',
      'evaluations',
      'certificates',
      'accounts',
      'masterlist',
      'masterlist_entries',
      'petitions',
    ]);
    const ALLOWED_FORMATS = new Set(['CSV', 'PDF']);

    const rawTab = String(payload?.tab || 'events').trim().toLowerCase();
    const tab = ALLOWED_TABS.has(rawTab) ? rawTab : 'events';

    const rawFormat = String(payload?.format || 'CSV').trim().toUpperCase();
    const format = ALLOWED_FORMATS.has(rawFormat) ? rawFormat : 'CSV';

    const safeRecordCount = Number.isFinite(Number(payload?.record_count))
      ? Math.max(0, Math.floor(Number(payload.record_count)))
      : 0;

    const actorUserId = Number.isInteger(Number(profile?.user_id))
      ? Number(profile.user_id)
      : null;

    const nowIso = new Date().toISOString();

    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: actorUserId,
      action_performed:
        `ISSO_RETENTION_EXPORT|${tab.toUpperCase()}|${format}|${safeRecordCount}_RECORDS`.slice(
          0,
          255
        ),
      logged_at: nowIso,
    });

    if (auditErr) {
      return jsonResponse({ error: auditErr.message }, 400);
    }

    // Record In-App notification using your public.notifications schema
    if (actorUserId) {
      const { error: notifErr } = await dbClient.from('notifications').insert({
        user_id: actorUserId,
        channel: 'In-App',
        title: `Retention Archive Exported (${format})`.slice(0, 150),
        message_body: `Exported ${safeRecordCount.toLocaleString()} ${tab.replace(
          /_/g,
          ' '
        )} record(s) to ${format} for 5-year retention compliance.`,
        is_read: false,
        sent_at: nowIso,
      });

      if (notifErr) {
        console.warn('Retention export notification skipped:', notifErr.message);
      }
    }

    return jsonResponse({
      data: {
        ok: true,
        tab,
        format,
        record_count: safeRecordCount,
        logged_at: nowIso,
      },
    });
  }

// Permanently purges records older than 5 years while enforcing user account, roster & lifecycle restrictions
if (action === 'purgeIssoExpiredData') {
  if (!isIssoSuperAdmin(profile)) {
    return jsonResponse(
      { error: 'Forbidden: ISSO Super Admin access required.' },
      403
    );
  }

  const tab = String(payload?.tab || '').trim().toLowerCase();
  const fiveYearsAgoIso = new Date(
    Date.now() - 5 * 365.25 * 24 * 60 * 60 * 1000
  ).toISOString();

  const blockedEventStatuses = new Set(['unpublished', 'published']);
  const blockedClearanceStatuses = new Set(['pending', 'approved']);

  let purgedCount = 0;
  let skippedRestrictedCount = 0;
  const deptCounts = new Map();
  const purgedTables = [];

  const bumpDeptCount = (deptId, amount = 1) => {
    const dId = Number(deptId || 0);
    if (dId) deptCounts.set(dId, (deptCounts.get(dId) || 0) + amount);
  };

  if (tab === 'events') {
    purgedTables.push('events', 'event_registrations', 'facility_clearances');

    // 1. Find expired events and separate eligible vs. active/restricted
    const { data: expEvents, error: evErr } = await dbClient
      .from('events')
      .select(
        'event_id, organizing_department_id, template_id, event_status, created_at'
      )
      .lt('created_at', fiveYearsAgoIso);
    if (evErr) return jsonResponse({ error: evErr.message }, 400);

    const eligibleEventIds = [];
    const restrictedEventIds = new Set();

    for (const row of expEvents || []) {
      const st = String(row?.event_status || '').trim().toLowerCase();
      if (blockedEventStatuses.has(st)) {
        skippedRestrictedCount += 1;
        if (row?.event_id) restrictedEventIds.add(String(row.event_id));
        continue;
      }
      eligibleEventIds.push(row.event_id);
      bumpDeptCount(row.organizing_department_id, 1);
    }

    // 2. Delete all dependent rows referencing events(event_id) before deleting events
    if (eligibleEventIds.length > 0) {
      await dbClient
        .from('attendance_logs')
        .delete()
        .in('event_id', eligibleEventIds);

      await dbClient
        .from('evaluation_responses')
        .delete()
        .in('event_id', eligibleEventIds);

      await dbClient
        .from('issued_certificates')
        .delete()
        .in('event_id', eligibleEventIds);

      await dbClient
        .from('certificate_templates')
        .delete()
        .in('event_id', eligibleEventIds);

      await dbClient
        .from('student_event_fines')
        .delete()
        .in('event_id', eligibleEventIds);

      // Remove any reschedule rows pointing to clearances of eligible events
      const { data: evClearanceRows } = await dbClient
        .from('facility_clearances')
        .select('clearance_id')
        .in('event_id', eligibleEventIds);
      const evClearanceIds = (evClearanceRows || [])
        .map((c) => c.clearance_id)
        .filter((id) => id !== null && id !== undefined);
      if (evClearanceIds.length > 0) {
        await dbClient
          .from('reschedule')
          .delete()
          .in('previous_clearance_id', evClearanceIds);
        await dbClient
          .from('reschedule')
          .delete()
          .in('new_clearance_id', evClearanceIds);
      }

      const { data: delCascadeRegs, error: delCascadeRegErr } = await dbClient
        .from('event_registrations')
        .delete()
        .in('event_id', eligibleEventIds)
        .select('registration_id');
      if (delCascadeRegErr) {
        return jsonResponse({ error: delCascadeRegErr.message }, 400);
      }
      purgedCount += Array.isArray(delCascadeRegs) ? delCascadeRegs.length : 0;

      const { data: delCascadeClrs, error: delCascadeClrErr } = await dbClient
        .from('facility_clearances')
        .delete()
        .in('event_id', eligibleEventIds)
        .select('clearance_id');
      if (delCascadeClrErr) {
        return jsonResponse({ error: delCascadeClrErr.message }, 400);
      }
      purgedCount += Array.isArray(delCascadeClrs) ? delCascadeClrs.length : 0;

      const { data: delEv, error: delEvErr } = await dbClient
        .from('events')
        .delete()
        .in('event_id', eligibleEventIds)
        .select('event_id');
      if (delEvErr) return jsonResponse({ error: delEvErr.message }, 400);
      purgedCount += Array.isArray(delEv) ? delEv.length : 0;
    }

    // 3. Purge any remaining expired event_registrations older than 5 years
    //    whose linked user account is not Active and whose parent event isn't restricted
    const { data: expRegs, error: regErr } = await dbClient
      .from('event_registrations')
      .select(
        'registration_id, event_id, student_id, registration_timestamp, events(organizing_department_id, event_status)'
      )
      .lt('registration_timestamp', fiveYearsAgoIso);

    if (!regErr && Array.isArray(expRegs) && expRegs.length > 0) {
      const regStudentIds = Array.from(
        new Set(
          expRegs
            .map((r) => r.student_id)
            .filter((id) => id !== null && id !== undefined)
        )
      );

      let activeRegUserIds = new Set();
      if (regStudentIds.length > 0) {
        const { data: uRows } = await dbClient
          .from('users')
          .select('user_id, account_status')
          .in('user_id', regStudentIds);
        activeRegUserIds = new Set(
          (uRows || [])
            .filter(
              (u) =>
                String(u?.account_status || '').trim().toLowerCase() ===
                'active'
            )
            .map((u) => String(u.user_id))
        );
      }

      const eligibleExtraRegIds = [];
      for (const reg of expRegs) {
        const uKey =
          reg?.student_id !== null && reg?.student_id !== undefined
            ? String(reg.student_id)
            : '';
        const parentEv = Array.isArray(reg.events)
          ? reg.events[0]
          : reg.events;
        const parentEvId = reg?.event_id ? String(reg.event_id) : '';
        const parentEvStatus = String(parentEv?.event_status || '')
          .trim()
          .toLowerCase();

        if (
          (uKey && activeRegUserIds.has(uKey)) ||
          (parentEvId && restrictedEventIds.has(parentEvId)) ||
          blockedEventStatuses.has(parentEvStatus)
        ) {
          skippedRestrictedCount += 1;
          continue;
        }
        eligibleExtraRegIds.push(reg.registration_id);
        bumpDeptCount(parentEv?.organizing_department_id, 1);
      }

      if (eligibleExtraRegIds.length > 0) {
        const { data: delExtraRegs, error: delExtraRegErr } = await dbClient
          .from('event_registrations')
          .delete()
          .in('registration_id', eligibleExtraRegIds)
          .select('registration_id');
        if (delExtraRegErr) {
          return jsonResponse({ error: delExtraRegErr.message }, 400);
        }
        purgedCount += Array.isArray(delExtraRegs) ? delExtraRegs.length : 0;
      }
    }

    // 4. Purge any remaining expired facility_clearances older than 5 years
    const { data: expClearances, error: clrErr } = await dbClient
      .from('facility_clearances')
      .select(
        'clearance_id, event_id, clearance_status, created_at, events(organizing_department_id, event_status)'
      )
      .lt('created_at', fiveYearsAgoIso);

    if (!clrErr && Array.isArray(expClearances) && expClearances.length > 0) {
      const eligibleClrIds = [];
      for (const clr of expClearances) {
        const parentEv = Array.isArray(clr.events)
          ? clr.events[0]
          : clr.events;
        const cSt = String(clr?.clearance_status || '').trim().toLowerCase();
        const eSt = String(parentEv?.event_status || '').trim().toLowerCase();
        if (
          blockedClearanceStatuses.has(cSt) ||
          blockedEventStatuses.has(eSt)
        ) {
          skippedRestrictedCount += 1;
          continue;
        }
        eligibleClrIds.push(clr.clearance_id);
        bumpDeptCount(parentEv?.organizing_department_id, 1);
      }

      if (eligibleClrIds.length > 0) {
        await dbClient
          .from('reschedule')
          .delete()
          .in('previous_clearance_id', eligibleClrIds);
        await dbClient
          .from('reschedule')
          .delete()
          .in('new_clearance_id', eligibleClrIds);

        const { data: delClr, error: delClrErr } = await dbClient
          .from('facility_clearances')
          .delete()
          .in('clearance_id', eligibleClrIds)
          .select('clearance_id');
        if (delClrErr) return jsonResponse({ error: delClrErr.message }, 400);
        purgedCount += Array.isArray(delClr) ? delClr.length : 0;
      }
    }
  } else if (tab === 'evaluations') {
    purgedTables.push(
      'evaluation_responses',
      'evaluation_questions',
      'evaluation_templates'
    );

    // 1. Purge expired evaluation_responses
    const { data: expResp, error: respErr } = await dbClient
      .from('evaluation_responses')
      .select(
        'response_id, event_id, student_id, submitted_at, events(organizing_department_id, event_status)'
      )
      .lt('submitted_at', fiveYearsAgoIso);
    if (respErr) return jsonResponse({ error: respErr.message }, 400);

    const respUserIds = Array.from(
      new Set(
        (expResp || [])
          .map((r) => r.student_id)
          .filter((id) => id !== null && id !== undefined)
      )
    );
    let activeUserIds = new Set();
    if (respUserIds.length > 0) {
      const { data: uRows } = await dbClient
        .from('users')
        .select('user_id, account_status')
        .in('user_id', respUserIds);
      activeUserIds = new Set(
        (uRows || [])
          .filter(
            (u) =>
              String(u?.account_status || '').trim().toLowerCase() === 'active'
          )
          .map((u) => String(u.user_id))
      );
    }

    const eligibleRespIds = [];
    for (const row of expResp || []) {
      const uKey =
        row?.student_id !== null && row?.student_id !== undefined
          ? String(row.student_id)
          : '';
      const ev = Array.isArray(row.events) ? row.events[0] : row.events;
      const evSt = String(ev?.event_status || '').trim().toLowerCase();

      if ((uKey && activeUserIds.has(uKey)) || blockedEventStatuses.has(evSt)) {
        skippedRestrictedCount += 1;
        continue;
      }
      eligibleRespIds.push(row.response_id);
      bumpDeptCount(ev?.organizing_department_id, 1);
    }

    if (eligibleRespIds.length > 0) {
      const { data: delResp, error: delRespErr } = await dbClient
        .from('evaluation_responses')
        .delete()
        .in('response_id', eligibleRespIds)
        .select('response_id');
      if (delRespErr) return jsonResponse({ error: delRespErr.message }, 400);
      purgedCount += Array.isArray(delResp) ? delResp.length : 0;
    }

    // 2. Purge expired evaluation_templates (events.template_id points to evaluation_templates)
    const { data: expTemplates, error: tErr } = await dbClient
      .from('evaluation_templates')
      .select('template_id, department_id, created_at')
      .lt('created_at', fiveYearsAgoIso);
    if (tErr) return jsonResponse({ error: tErr.message }, 400);

    const candidateTemplateIds = (expTemplates || [])
      .map((t) => t.template_id)
      .filter((id) => id !== null && id !== undefined);

    if (candidateTemplateIds.length > 0) {
      // Check which events still reference these template_ids
      const { data: linkedEvents } = await dbClient
        .from('events')
        .select('event_id, template_id, event_status')
        .in('template_id', candidateTemplateIds);

      const restrictedTemplateIds = new Set();
      for (const ev of linkedEvents || []) {
        const evSt = String(ev?.event_status || '').trim().toLowerCase();
        if (blockedEventStatuses.has(evSt) && ev?.template_id) {
          restrictedTemplateIds.add(ev.template_id);
        }
      }

      const eligibleTemplateIds = [];
      for (const t of expTemplates || []) {
        if (restrictedTemplateIds.has(t.template_id)) {
          skippedRestrictedCount += 1;
          continue;
        }
        eligibleTemplateIds.push(t.template_id);
        bumpDeptCount(t.department_id, 1);
      }

      if (eligibleTemplateIds.length > 0) {
        // Nullify template_id on any remaining Completed/Cancelled events referencing these templates
        await dbClient
          .from('events')
          .update({ template_id: null })
          .in('template_id', eligibleTemplateIds);

        // Delete any remaining evaluation_responses tied to questions of these templates
        const { data: qRows } = await dbClient
          .from('evaluation_questions')
          .select('question_id')
          .in('template_id', eligibleTemplateIds);
        const questionIds = (qRows || [])
          .map((q) => q.question_id)
          .filter((id) => id !== null && id !== undefined);

        if (questionIds.length > 0) {
          await dbClient
            .from('evaluation_responses')
            .delete()
            .in('question_id', questionIds);
        }

        const { data: delQ, error: delQErr } = await dbClient
          .from('evaluation_questions')
          .delete()
          .in('template_id', eligibleTemplateIds)
          .select('question_id');
        if (delQErr) return jsonResponse({ error: delQErr.message }, 400);
        purgedCount += Array.isArray(delQ) ? delQ.length : 0;

        const { data: delT, error: delTErr } = await dbClient
          .from('evaluation_templates')
          .delete()
          .in('template_id', eligibleTemplateIds)
          .select('template_id');
        if (delTErr) return jsonResponse({ error: delTErr.message }, 400);
        purgedCount += Array.isArray(delT) ? delT.length : 0;
      }
    }
  } else if (tab === 'accounts') {
    purgedTables.push('users');

    const { data: expUsers, error: uErr } = await dbClient
      .from('users')
      .select('user_id, department_id, account_status, created_at')
      .lt('created_at', fiveYearsAgoIso);
    if (uErr) return jsonResponse({ error: uErr.message }, 400);

    const eligibleUserIds = [];
    for (const u of expUsers || []) {
      const acctStatus = String(u?.account_status || '').trim().toLowerCase();
      if (acctStatus === 'active') {
        skippedRestrictedCount += 1;
        continue;
      }
      eligibleUserIds.push(u.user_id);
      bumpDeptCount(u.department_id, 1);
    }

    if (eligibleUserIds.length > 0) {
      const { data: delUsers, error: delUErr } = await dbClient
        .from('users')
        .delete()
        .in('user_id', eligibleUserIds)
        .select('user_id');
      if (delUErr) return jsonResponse({ error: delUErr.message }, 400);
      purgedCount += Array.isArray(delUsers) ? delUsers.length : 0;
    }
  } else if (tab === 'masterlist') {
    purgedTables.push('masterlists');

    const { data: expLists, error: mlErr } = await dbClient
      .from('masterlists')
      .select('masterlist_id, department_id, is_active, uploaded_at')
      .lt('uploaded_at', fiveYearsAgoIso);
    if (mlErr) return jsonResponse({ error: mlErr.message }, 400);

    const eligibleListIds = [];
    for (const ml of expLists || []) {
      if (ml?.is_active === true) {
        skippedRestrictedCount += 1;
        continue;
      }
      eligibleListIds.push(ml.masterlist_id);
      bumpDeptCount(ml.department_id, 1);
    }

    if (eligibleListIds.length > 0) {
      await dbClient
        .from('masterlist_entries')
        .delete()
        .in('masterlist_id', eligibleListIds);

      const { data: delLists, error: delMlErr } = await dbClient
        .from('masterlists')
        .delete()
        .in('masterlist_id', eligibleListIds)
        .select('masterlist_id');
      if (delMlErr) return jsonResponse({ error: delMlErr.message }, 400);
      purgedCount += Array.isArray(delLists) ? delLists.length : 0;
    }
  } else if (tab === 'masterlist_entries') {
    purgedTables.push('masterlist_entries');

    const { data: expEntries, error: entErr } = await dbClient
      .from('masterlist_entries')
      .select(
        'entry_id, masterlist_id, dwcc_id_number, masterlists(department_id, is_active, uploaded_at)'
      );
    if (entErr) return jsonResponse({ error: entErr.message }, 400);

    const candidates = (expEntries || []).filter((entry) => {
      const parentMl = Array.isArray(entry.masterlists)
        ? entry.masterlists[0]
        : entry.masterlists;
      const dt = parentMl?.uploaded_at;
      return dt && new Date(dt).toISOString() < fiveYearsAgoIso;
    });

    const entryDwccIds = Array.from(
      new Set(
        candidates
          .map((e) => String(e?.dwcc_id_number || '').trim())
          .filter(Boolean)
      )
    );

    let activeDwccIds = new Set();
    if (entryDwccIds.length > 0) {
      const { data: uRows } = await dbClient
        .from('users')
        .select('dwcc_id_number, account_status')
        .in('dwcc_id_number', entryDwccIds);
      activeDwccIds = new Set(
        (uRows || [])
          .filter(
            (u) =>
              String(u?.account_status || '').trim().toLowerCase() === 'active'
          )
          .map((u) => String(u?.dwcc_id_number || '').trim().toLowerCase())
          .filter(Boolean)
      );
    }

    const eligibleEntryIds = [];
    for (const entry of candidates) {
      const parentMl = Array.isArray(entry.masterlists)
        ? entry.masterlists[0]
        : entry.masterlists;
      const dwccKey = String(entry?.dwcc_id_number || '').trim().toLowerCase();
      if (
        parentMl?.is_active === true ||
        (dwccKey && activeDwccIds.has(dwccKey))
      ) {
        skippedRestrictedCount += 1;
        continue;
      }
      eligibleEntryIds.push(entry.entry_id);
      bumpDeptCount(parentMl?.department_id, 1);
    }

    if (eligibleEntryIds.length > 0) {
      const { data: delEntries, error: delEntErr } = await dbClient
        .from('masterlist_entries')
        .delete()
        .in('entry_id', eligibleEntryIds)
        .select('entry_id');
      if (delEntErr) return jsonResponse({ error: delEntErr.message }, 400);
      purgedCount += Array.isArray(delEntries) ? delEntries.length : 0;
    }
  } else if (tab === 'petitions') {
    purgedTables.push('account_petitions');

    const { data: expPetitions, error: petErr } = await dbClient
      .from('account_petitions')
      .select('petition_id, user_id, status, submitted_at')
      .lt('submitted_at', fiveYearsAgoIso);
    if (petErr) return jsonResponse({ error: petErr.message }, 400);

    const petUserIds = Array.from(
      new Set(
        (expPetitions || [])
          .map((p) => p.user_id)
          .filter((id) => id !== null && id !== undefined)
      )
    );
    let activeUserIds = new Set();
    const userDeptMap = new Map();
    if (petUserIds.length > 0) {
      const { data: uRows } = await dbClient
        .from('users')
        .select('user_id, department_id, account_status')
        .in('user_id', petUserIds);
      for (const u of uRows || []) {
        if (u?.department_id) userDeptMap.set(String(u.user_id), u.department_id);
        if (String(u?.account_status || '').trim().toLowerCase() === 'active') {
          activeUserIds.add(String(u.user_id));
        }
      }
    }

    const eligiblePetIds = [];
    for (const pet of expPetitions || []) {
      const stLower = String(pet?.status || '').trim().toLowerCase();
      const uKey =
        pet?.user_id !== null && pet?.user_id !== undefined
          ? String(pet.user_id)
          : '';
      if (stLower === 'pending' || (uKey && activeUserIds.has(uKey))) {
        skippedRestrictedCount += 1;
        continue;
      }
      eligiblePetIds.push(pet.petition_id);
      bumpDeptCount(userDeptMap.get(uKey), 1);
    }

    if (eligiblePetIds.length > 0) {
      const { data: delPets, error: delPetErr } = await dbClient
        .from('account_petitions')
        .delete()
        .in('petition_id', eligiblePetIds)
        .select('petition_id');
      if (delPetErr) return jsonResponse({ error: delPetErr.message }, 400);
      purgedCount += Array.isArray(delPets) ? delPets.length : 0;
    }
  } else {
    const singleTabMap = {
      attendance: {
        table: 'attendance_logs',
        pkCol: 'attendance_id',
        dateCol: 'check_in_timestamp',
        userCol: 'student_id',
      },
      certificates: {
        table: 'issued_certificates',
        pkCol: 'certificate_id',
        dateCol: 'issued_at',
        userCol: 'student_id',
      },
    };

    const cfg = singleTabMap[tab];
    if (!cfg) {
      return jsonResponse({ error: 'Invalid retention dataset tab.' }, 400);
    }
    purgedTables.push(cfg.table);

    const { data: expiredRows, error: fetchErr } = await dbClient
      .from(cfg.table)
      .select(
        `${cfg.pkCol}, event_id, ${cfg.userCol}, ${cfg.dateCol}, events(organizing_department_id, event_status)`
      )
      .lt(cfg.dateCol, fiveYearsAgoIso);
    if (fetchErr) return jsonResponse({ error: fetchErr.message }, 400);

    const candidates = expiredRows || [];
    const userIds = Array.from(
      new Set(
        candidates
          .map((r) => r[cfg.userCol])
          .filter((id) => id !== null && id !== undefined)
      )
    );

    let activeUserIdsSet = new Set();
    if (userIds.length > 0) {
      const { data: usersData, error: usersErr } = await dbClient
        .from('users')
        .select('user_id, account_status')
        .in('user_id', userIds);
      if (usersErr) return jsonResponse({ error: usersErr.message }, 400);

      activeUserIdsSet = new Set(
        (usersData || [])
          .filter(
            (u) =>
              String(u?.account_status || '').trim().toLowerCase() === 'active'
          )
          .map((u) => String(u.user_id))
      );
    }

    const eligibleIds = [];
    for (const row of candidates) {
      const uKey =
        row?.[cfg.userCol] !== null && row?.[cfg.userCol] !== undefined
          ? String(row[cfg.userCol])
          : '';
      const ev = Array.isArray(row.events) ? row.events[0] : row.events;
      const evSt = String(ev?.event_status || '').trim().toLowerCase();

      if (
        (uKey && activeUserIdsSet.has(uKey)) ||
        blockedEventStatuses.has(evSt)
      ) {
        skippedRestrictedCount += 1;
        continue;
      }
      eligibleIds.push(row[cfg.pkCol]);
      bumpDeptCount(ev?.organizing_department_id, 1);
    }

    if (eligibleIds.length > 0) {
      const { data: deletedRows, error: delErr } = await dbClient
        .from(cfg.table)
        .delete()
        .in(cfg.pkCol, eligibleIds)
        .select(cfg.pkCol);
      if (delErr) return jsonResponse({ error: delErr.message }, 400);
      purgedCount = Array.isArray(deletedRows) ? deletedRows.length : 0;
    }
  }

  const nowIso = new Date().toISOString();
  const actorUserId = Number.isInteger(Number(profile?.user_id))
    ? Number(profile.user_id)
    : null;

  await dbClient.from('audit_logs').insert({
    user_id: actorUserId,
    action_performed:
      `ISSO_RETENTION_PURGE|${tab.toUpperCase()}|${purgedCount}_DELETED|${skippedRestrictedCount}_RESTRICTED`.slice(
        0,
        255
      ),
    logged_at: nowIso,
  });

  if (actorUserId) {
    await dbClient.from('notifications').insert({
      user_id: actorUserId,
      channel: 'In-App',
      title: `Expired ${tab.replace(/_/g, ' ')} Purged`.slice(0, 150),
      message_body: `Permanently removed ${purgedCount.toLocaleString()} expired ${tab.replace(
        /_/g,
        ' '
      )} record(s) past the 5-year retention window (${skippedRestrictedCount.toLocaleString()} restricted held).`,
      is_read: false,
      sent_at: nowIso,
    });
  }

  if (purgedCount > 0 && deptCounts.size > 0) {
    for (const [deptId, countForDept] of deptCounts.entries()) {
      const adviserIds = await getUserIdsByRole(dbClient, 'adviser', deptId);
      if (adviserIds.length > 0) {
        const adviserNotifs = adviserIds.map((uid) => ({
          user_id: uid,
          channel: 'In-App',
          title: 'Department Old Data Purged'.slice(0, 150),
          message_body: `${countForDept.toLocaleString()} expired ${tab.replace(
            /_/g,
            ' '
          )} record(s) from your department (over 5 years old) have been purged by ISSO under data retention policy.`,
          is_read: false,
          sent_at: nowIso,
        }));
        await dbClient.from('notifications').insert(adviserNotifs);
      }
    }
  }

  return jsonResponse({
    data: {
      purged_count: purgedCount,
      skipped_restricted_count: skippedRestrictedCount,
      tables: purgedTables,
    },
  });
}

// Loads immutable system audit logs with user and role attribution for ISSO System Audit Logs
  if (action === 'getIssoAuditLogs') {
    if (!isIssoSuperAdmin(profile)) {
      return jsonResponse(
        { error: 'Forbidden: ISSO Super Admin access required.' },
        403
      );
    }

    const limit = Math.min(Math.max(Number(payload?.limit) || 500, 1), 1000);

    const [
      { data: logsRows, count: totalCount, error: logsErr },
      { data: usersRows, error: usersErr },
      { data: rolesRows, error: rolesErr },
    ] = await Promise.all([
      dbClient
        .from('audit_logs')
        .select('log_id, user_id, action_performed, logged_at', {
          count: 'exact',
        })
        .order('logged_at', { ascending: false })
        .limit(limit),
      dbClient
        .from('users')
        .select('user_id, fullname, dwcc_id_number, role_id'),
      dbClient.from('roles').select('role_id, role_name'),
    ]);

    if (logsErr || usersErr || rolesErr) {
      return jsonResponse(
        {
          error:
            logsErr?.message ||
            usersErr?.message ||
            rolesErr?.message ||
            'Failed to load system audit logs.',
        },
        500
      );
    }

    const rolesById = new Map(
      (rolesRows || []).map((r) => [Number(r.role_id), r.role_name])
    );

    const usersById = new Map(
      (usersRows || []).map((u) => [Number(u.user_id), u])
    );

    const enrichedLogs = (logsRows || []).map((row) => {
      const hasUser = row.user_id !== null && row.user_id !== undefined;
      const actor = hasUser ? usersById.get(Number(row.user_id)) || null : null;
      const roleId =
        actor?.role_id !== null && actor?.role_id !== undefined
          ? Number(actor.role_id)
          : null;
      const roleName =
        (roleId !== null ? rolesById.get(roleId) : null) ||
        (hasUser ? 'Student' : 'System');

      return {
        log_id: row.log_id,
        user_id: row.user_id ?? null,
        action_performed: row.action_performed || '',
        logged_at: row.logged_at,
        actor_name: actor?.fullname || 'System',
        actor_dwcc_id: actor?.dwcc_id_number || null,
        actor_role_id: roleId,
        actor_role: roleName,
      };
    });

    return jsonResponse({
      data: {
        logs: enrichedLogs,
        total_count: Number(totalCount ?? enrichedLogs.length),
      },
    });
  }

  if (action === 'createIssoDepartment') {
    if (!isIssoSuperAdmin(profile)) {
      return jsonResponse(
        { error: 'Forbidden: ISSO Super Admin access required.' },
        403
      );
    }
    return await createIssoDepartment(dbClient, profile, payload);
  }

  if (action === 'updateIssoDepartment') {
    if (!isIssoSuperAdmin(profile)) {
      return jsonResponse(
        { error: 'Forbidden: ISSO Super Admin access required.' },
        403
      );
    }
    return await updateIssoDepartment(dbClient, profile, payload);
  }

  if (action === 'deleteIssoDepartment') {
    if (!isIssoSuperAdmin(profile)) {
      return jsonResponse(
        { error: 'Forbidden: ISSO Super Admin access required.' },
        403
      );
    }
    return await deleteIssoDepartment(dbClient, profile, payload);
  }

  

// Helper: SHA-256 hash for OTP storage in signup_otps (works in Node & Cloudflare Workers)
async function hashOtpCode(code = '') {
  const clean = String(code).trim();
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(clean);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  const nodeCrypto = await import('node:crypto');
  return nodeCrypto.createHash('sha256').update(clean).digest('hex');
}

// 1. ISSO: Deactivate Current Academic Year & Semester
if (action === 'deactivateAcademicTerm') {
  if (!hasAllowedRole(profile, ['isso', 'admin', 'isso system admin'])) {
    return jsonResponse(
      { error: 'Forbidden: ISSO Admin access required.' },
      403
    );
  }

  const nowIso = new Date().toISOString();

  const { data: activeTerms, error: fetchTermErr } = await dbClient
    .from('academic_years')
    .select('academic_year_id, school_year, active_semester')
    .eq('is_active', true);

  if (fetchTermErr) {
    return jsonResponse(
      { error: `Failed to fetch active academic term: ${fetchTermErr.message}` },
      500
    );
  }

  if (!activeTerms || activeTerms.length === 0) {
    return jsonResponse(
      { error: 'No active term to deactivate.' },
      400
    );
  }

  const { error: termErr } = await dbClient
    .from('academic_years')
    .update({ is_active: false, closed_at: nowIso })
    .eq('is_active', true);

  if (termErr) {
    return jsonResponse(
      { error: `Failed to deactivate academic term: ${termErr.message}` },
      500
    );
  }

  const { error: mlErr } = await dbClient
    .from('masterlists')
    .update({ is_active: false })
    .eq('is_active', true);

  if (mlErr) {
    return jsonResponse(
      { error: `Failed to deactivate active masterlists: ${mlErr.message}` },
      500
    );
  }

  const { data: roleRows, error: roleErr } = await dbClient
    .from('roles')
    .select('role_id, role_name');

  if (roleErr) {
    return jsonResponse(
      { error: `Failed to load roles: ${roleErr.message}` },
      500
    );
  }

  const targetRoleIds = (roleRows || [])
    .filter((r) => {
      const rn = String(r.role_name || '').toLowerCase();
      return rn.includes('student');
    })
    .map((r) => r.role_id);

  if (targetRoleIds.length > 0) {
    const { error: usersErr } = await dbClient
      .from('users')
      .update({
        account_status: 'Inactive',
        inactivated_at: nowIso,
      })
      .in('role_id', targetRoleIds)
      .eq('account_status', 'Active');

    if (usersErr) {
      return jsonResponse(
        { error: `Failed to inactivate accounts: ${usersErr.message}` },
        500
      );
    }
  }

  const termSummary = activeTerms
    .map((t) => `${t.school_year}:${t.active_semester}`)
    .join(',');

  try {
    await dbClient.from('audit_logs').insert({
      user_id: profile?.user_id ?? null,
      action_performed:
        `ACADEMIC_TERM_DEACTIVATED|${termSummary}|students_inactivated`.slice(
          0,
          255
        ),
      logged_at: nowIso,
    });
  } catch {
    // Non-blocking audit log failure
  }

  return jsonResponse({
    data: {
      deactivated: true,
      closed_at: nowIso,
    },
  });
}

// 2. ISSO: Create New Academic Year (reactivates Officer accounts; Students remain Inactive)
if (action === 'createAcademicYear') {
  if (!hasAllowedRole(profile, ['isso', 'admin', 'isso system admin'])) {
    return jsonResponse(
      { error: 'Forbidden: ISSO Admin access required.' },
      403
    );
  }

  const rawSy = String(
    payload?.school_year ?? payload?.schoolYear ?? ''
  )
    .trim()
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, '');

  const syMatch = rawSy.match(/^(\d{4})-(\d{4})$/);
  if (!syMatch || Number(syMatch[2]) !== Number(syMatch[1]) + 1) {
    return jsonResponse(
      {
        error:
          'Academic Year must be in YYYY-YYYY format with consecutive years (e.g., 2026-2027).',
      },
      400
    );
  }

  const schoolYear = `${syMatch[1]}-${syMatch[2]}`;
  const rawSemester = String(
    payload?.active_semester ?? payload?.activeSemester ?? '1st Semester'
  ).trim();
  const validSemesters = ['1st Semester', '2nd Semester', 'Summer'];
  const activeSemester = validSemesters.includes(rawSemester)
    ? rawSemester
    : '1st Semester';
  const isActive = payload?.is_active !== false;

  const { data: existingYear, error: existingErr } = await dbClient
    .from('academic_years')
    .select('academic_year_id, school_year, active_semester')
    .eq('school_year', schoolYear)
    .eq('active_semester', activeSemester)
    .maybeSingle();

  if (existingErr) {
    return jsonResponse(
      { error: `Failed to check existing academic year: ${existingErr.message}` },
      500
    );
  }

  if (existingYear) {
    return jsonResponse(
      {
        error: `Academic year ${schoolYear} with semester ${activeSemester} already exists.`,
      },
      409
    );
  }

  const nowIso = new Date().toISOString();

  if (isActive) {
    const { error: deactErr } = await dbClient
      .from('academic_years')
      .update({ is_active: false, closed_at: nowIso })
      .eq('is_active', true);

    if (deactErr) {
      return jsonResponse(
        { error: `Failed to deactivate prior academic term: ${deactErr.message}` },
        500
      );
    }
  }

  const { data: createdTerm, error: insErr } = await dbClient
    .from('academic_years')
    .insert({
      school_year: schoolYear,
      active_semester: activeSemester,
      is_active: isActive,
      closed_at: null,
      created_by: profile?.user_id ?? null,
    })
    .select()
    .single();

  if (insErr) {
    return jsonResponse(
      { error: `Failed to create academic year: ${insErr.message}` },
      500
    );
  }

  if (isActive) {
    const { data: roleRows, error: roleErr } = await dbClient
      .from('roles')
      .select('role_id, role_name');

    if (roleErr) {
      return jsonResponse(
        {
          error: `Failed to load roles for officer activation: ${roleErr.message}`,
        },
        500
      );
    }

    const officerRoleIds = (roleRows || [])
      .filter((r) =>
        String(r.role_name || '').toLowerCase().includes('officer')
      )
      .map((r) => r.role_id);

    if (officerRoleIds.length > 0) {
      const { error: officerUpdErr } = await dbClient
        .from('users')
        .update({
          account_status: 'Active',
          inactivated_at: null,
        })
        .in('role_id', officerRoleIds)
        .eq('account_status', 'Inactive');

      if (officerUpdErr) {
        return jsonResponse(
          {
            error: `Failed to reactivate officer accounts: ${officerUpdErr.message}`,
          },
          500
        );
      }
    }
  }

  try {
    await dbClient.from('audit_logs').insert({
      user_id: profile?.user_id ?? null,
      action_performed:
        `ACADEMIC_YEAR_CREATED|sy:${schoolYear}|sem:${activeSemester}|active:${isActive}`.slice(
          0,
          255
        ),
      logged_at: nowIso,
    });
  } catch {
    // Non-blocking audit log failure
  }

  return jsonResponse({ data: createdTerm });
}

// 4. ISSO: Close Single Student Account (e.g., Inactive for 1 Academic Year or Dropped)
if (action === 'closeStudentAccount') {
  if (!hasAllowedRole(profile, ['isso', 'admin', 'system admin'])) {
    return jsonResponse(
      { error: 'Forbidden: ISSO Admin access required.' },
      403
    );
  }

  const targetUserId = Number(payload?.user_id ?? payload?.userId ?? 0);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return jsonResponse({ error: 'Valid user_id is required.' }, 400);
  }

  if (Number(profile?.user_id) === targetUserId) {
    return jsonResponse(
      { error: 'You cannot close your own active ISSO account.' },
      400
    );
  }

  const { data: existingUser, error: fetchErr } = await dbClient
    .from('users')
    .select(
      `
      user_id,
      auth_user_id,
      dwcc_id_number,
      fullname,
      email,
      department_id,
      role_id,
      account_status,
      closed_at,
      roles:role_id (
        role_name
      )
      `
    )
    .eq('user_id', targetUserId)
    .maybeSingle();

  if (fetchErr) {
    return jsonResponse(
      { error: `Failed to look up account: ${fetchErr.message}` },
      500
    );
  }

  if (!existingUser) {
    return jsonResponse({ error: 'Account not found.' }, 404);
  }

  if (existingUser.account_status === 'Closed') {
    return jsonResponse({ data: existingUser });
  }

  // Block closing Officer, Adviser, or Admin accounts with active/ongoing events
  const targetRoleName = Array.isArray(existingUser.roles)
    ? existingUser.roles[0]?.role_name
    : existingUser.roles?.role_name;

  const normalizedRole = String(targetRoleName || '')
    .trim()
    .toLowerCase();
  const isOfficer = normalizedRole.includes('officer');
  const isAdviser =
    normalizedRole.includes('adviser') || normalizedRole.includes('advisor');
  const isAdmin = normalizedRole.includes('admin');

  if (isOfficer || isAdviser || isAdmin) {
    const ACTIVE_EVENT_STATUSES = [
      'Pending',
      'Approved',
      'Published',
      'Ongoing',
      'Active',
    ];

    const filters = [];
    if (isOfficer) {
      filters.push(`created_by_officer_id.eq.${Number(existingUser.user_id)}`);
    }
    if (isAdviser && existingUser.department_id) {
      filters.push(
        `organizing_department_id.eq.${Number(existingUser.department_id)}`
      );
    }
    if (isAdmin) {
      filters.push(`approved_by_admin_id.eq.${Number(existingUser.user_id)}`);
    }

    if (filters.length > 0) {
      let eventsQuery = dbClient
        .from('events')
        .select('event_id, title, event_status')
        .in('event_status', ACTIVE_EVENT_STATUSES);

      if (filters.length === 1) {
        const [col, val] = filters[0].split('.eq.');
        eventsQuery = eventsQuery.eq(col, Number(val));
      } else {
        eventsQuery = eventsQuery.or(filters.join(','));
      }

      const { data: activeEvents, error: eventsErr } = await eventsQuery;
      if (eventsErr) {
        return jsonResponse(
          { error: `Failed to check active events: ${eventsErr.message}` },
          500
        );
      }

      if (activeEvents && activeEvents.length > 0) {
        const sampleList = activeEvents
          .slice(0, 3)
          .map((ev) => `${ev.title || ev.event_id} (${ev.event_status})`)
          .join(', ');

        return jsonResponse(
          {
            error: `Cannot close this account while there ${
              activeEvents.length === 1
                ? 'is an active event'
                : `are ${activeEvents.length} active events`
            }: ${sampleList}. Complete, reject, or cancel them first.`,
          },
          400
        );
      }
    }
  }

  const nowIso = new Date().toISOString();
  const { data: updatedUser, error: updErr } = await dbClient
    .from('users')
    .update({
      account_status: 'Closed',
      closed_at: nowIso,
    })
    .eq('user_id', targetUserId)
    .select(
      'user_id, dwcc_id_number, fullname, email, account_status, closed_at'
    )
    .maybeSingle();

  if (updErr) {
    return jsonResponse(
      { error: `Failed to close account: ${updErr.message}` },
      500
    );
  }

  if (existingUser.auth_user_id && dbClient?.auth?.admin?.updateUserById) {
    try {
      await dbClient.auth.admin.updateUserById(existingUser.auth_user_id, {
        ban_duration: 'none', // ~100 years: blocks login while preserving auth_user_id history
      });
    } catch {
      // Non-blocking if auth admin update is unavailable
    }
  }

  try {
    await dbClient.from('audit_logs').insert({
      user_id: profile?.user_id ?? null,
      action_performed: `ACCOUNT_CLOSED|user:${targetUserId}`.slice(0, 255),
      logged_at: nowIso,
    });
  } catch {
    // Non-blocking audit log failure
  }

  return jsonResponse({ data: updatedUser });
}

if (action === 'sendPetitionDecisionEmail') {
  if (!isIssoSuperAdmin(profile)) {
    return jsonResponse(
      { error: 'Forbidden: ISSO Super Admin access required.' },
      403
    );
  }
  return sendPetitionDecisionEmail(dbClient, profile, payload);
}


  // ==========================================================
  // 2. Admin Office Functions
  // ==========================================================

  // Loads campus-wide events, facility clearances, audit markers, and academic term context for Admin Office Overview
if (action === 'getAdminOverview') {
  if (!isAdminOfficePersonnel(profile)) {
    return jsonResponse(
      { error: 'Forbidden: Admin Office Personnel access required.' },
      403
    );
  }

  const [
    { data: events, error: eventsErr },
    { data: clearances, error: clearErr },
    { data: auditLogs, error: logsErr },
    { data: academicYears, error: ayErr },
  ] = await Promise.all([
    dbClient
      .from('events')
      .select(`
        event_id,
        title,
        description,
        organizing_department_id,
        created_by_officer_id,
        template_id,
        audience_scope,
        max_registration_limit,
        registration_deadline,
        event_status,
        evaluation_unlocked,
        created_at,
        is_paid_event,
        banner_url,
        school_year,
        semester,
        updated_at,
        modality,
        registration_status,
        requirement_type,
        required_year_level,
        fine_points,
        letter_of_intent_url,
        departments:organizing_department_id (
          department_id,
          department_code,
          department_name,
          max_year_level
        ),
        facility_clearances (
          clearance_id,
          event_id,
          venue_id,
          event_date,
          start_time,
          end_time,
          clearance_status,
          remarks,
          created_at,
          reviewed_at,
          venues (
            venue_id,
            venue_name,
            max_capacity,
            is_active
          )
        )
      `)
      .order('created_at', { ascending: false }),
    dbClient
      .from('facility_clearances')
      .select(`
        clearance_id,
        event_id,
        venue_id,
        event_date,
        start_time,
        end_time,
        reviewed_by_admin_id,
        clearance_status,
        remarks,
        created_at,
        reviewed_at,
        venues (
          venue_id,
          venue_name,
          max_capacity,
          operating_hours_start,
          operating_hours_end,
          is_active
        ),
        events (
          event_id,
          title,
          modality,
          audience_scope,
          registration_deadline,
          school_year,
          semester,
          is_paid_event,
          event_status,
          organizing_department_id,
          departments:organizing_department_id (
            department_id,
            department_code,
            department_name
          )
        )
      `)
      .order('event_date', { ascending: true }),
    dbClient
      .from('audit_logs')
      .select('log_id, user_id, action_performed, logged_at')
      .or(
        'action_performed.ilike.EVENT_PUBLISHED|%,action_performed.ilike.ADMIN_OFFICE_EVENT_%,action_performed.ilike.EVENT_STATUS_UPDATED|%'
      )
      .order('logged_at', { ascending: false }),
    dbClient
      .from('academic_years')
      .select('academic_year_id, school_year, active_semester, is_active, created_at, closed_at')
      .order('created_at', { ascending: false }),
  ]);

  if (eventsErr || clearErr || logsErr || ayErr) {
    return jsonResponse(
      {
        error:
          eventsErr?.message ||
          clearErr?.message ||
          logsErr?.message ||
          ayErr?.message ||
          'Failed to load Admin Office overview.',
      },
      500
    );
  }

  const safeEvents = events ?? [];
  const safeClearances = clearances ?? [];
  const safeAuditLogs = auditLogs ?? [];
  const safeAcademicYears = academicYears ?? [];

  const activeAyRow =
    safeAcademicYears.find((row) => Boolean(row?.is_active)) ||
    safeAcademicYears[0] ||
    null;

  const availableSchoolYears = Array.from(
    new Set(
      safeAcademicYears
        .map((row) => String(row?.school_year || '').trim())
        .filter(Boolean)
    )
  );

  const availableSemesters = ['1st Semester', '2nd Semester'];

  return jsonResponse({
    data: {
      events: safeEvents,
      clearances: safeClearances,
      auditLogs: safeAuditLogs,
      eventsData: safeEvents,
      clearancesData: safeClearances,
      auditLogsData: safeAuditLogs,
      academicYears: safeAcademicYears,
      activeSchoolYear: activeAyRow?.school_year || '',
      activeSemester: activeAyRow?.active_semester || '',
      availableSchoolYears,
      availableSemesters,
    },
  });
}

  // Loads event proposals, departments, facility clearances, and audit logs for Admin Office EventProposals.jsx
if (action === 'getAdminEventProposals') {
  if (!isAdminOfficePersonnel(profile)) {
    return jsonResponse(
      { error: 'Forbidden: Admin Office Personnel access required.' },
      403
    );
  }

  const normalizeSY = (v = '') =>
    String(v || '').replace(/\s*[–—-]\s*/g, '-').trim();

  const normalizeSem = (v = '') => {
    const clean = String(v || '').trim();
    if (!clean) return '';
    const lower = clean.toLowerCase();
    if (lower === '1st semester' || lower === '1st') return '1st Semester';
    if (lower === '2nd semester' || lower === '2nd') return '2nd Semester';
    return clean;
  };

  const [
    { data: eventsData, error: evErr },
    { data: deptsData, error: deptErr },
    { data: clearancesData, error: fcErr },
    { data: registrationsData, error: regErr },
    { data: auditLogsData, error: logErr },
    termCtx,
  ] = await Promise.all([
    dbClient
      .from('events')
      .select(
        `
        event_id,
        title,
        description,
        organizing_department_id,
        created_by_officer_id,
        template_id,
        audience_scope,
        max_registration_limit,
        registration_deadline,
        event_status,
        evaluation_unlocked,
        created_at,
        is_paid_event,
        registration_fee,
        banner_url,
        school_year,
        semester,
        updated_at,
        modality,
        registration_status,
        requirement_type,
        required_year_level,
        fine_points,
        letter_of_intent_url,
        departments:organizing_department_id (
          department_id,
          department_code,
          department_name,
          max_year_level
        ),
        creator:created_by_officer_id (
          user_id,
          dwcc_id_number,
          fullname,
          email,
          department_id
        ),
        facility_clearances (
          clearance_id,
          event_id,
          venue_id,
          event_date,
          start_time,
          end_time,
          reviewed_by_admin_id,
          clearance_status,
          remarks,
          created_at,
          reviewed_at,
          reviewer:reviewed_by_admin_id (
            user_id,
            dwcc_id_number,
            fullname,
            email
          ),
          venues (
            venue_id,
            venue_name,
            max_capacity,
            operating_hours_start,
            operating_hours_end,
            is_active
          )
        ),
        event_registrations (
          registration_id,
          event_id,
          student_id,
          registration_timestamp,
          registration_status,
          receipt_file_path,
          payment_reference_no,
          verified_by_officer_id,
          student:student_id (
            user_id,
            dwcc_id_number,
            fullname,
            email,
            department_id
          ),
          verifier:verified_by_officer_id (
            user_id,
            dwcc_id_number,
            fullname,
            email
          )
        )
        `
      )
      .order('created_at', { ascending: false }),
    dbClient
      .from('departments')
      .select('department_id, department_code, department_name, max_year_level')
      .order('department_name', { ascending: true }),
    dbClient
      .from('facility_clearances')
      .select(
        `
        clearance_id,
        event_id,
        venue_id,
        event_date,
        start_time,
        end_time,
        reviewed_by_admin_id,
        clearance_status,
        remarks,
        created_at,
        reviewed_at,
        events (
          event_id,
          school_year,
          semester,
          event_status,
          modality
        )
        `
      )
      .order('event_date', { ascending: true }),
    dbClient
      .from('event_registrations')
      .select(
        `
        registration_id,
        event_id,
        student_id,
        registration_timestamp,
        registration_status,
        receipt_file_path,
        payment_reference_no,
        verified_by_officer_id,
        student:student_id (
          user_id,
          dwcc_id_number,
          fullname,
          email,
          department_id
        ),
        verifier:verified_by_officer_id (
          user_id,
          dwcc_id_number,
          fullname,
          email
        )
        `
      )
      .order('registration_timestamp', { ascending: false }),
    dbClient
      .from('audit_logs')
      .select('log_id, user_id, action_performed, logged_at')
      .or(
        [
          'action_performed.ilike.EVENT_PUBLISHED|%',
          'action_performed.ilike.EVENT_REJECTED|%',
          'action_performed.ilike.EVENT_PROPOSAL_REJECTED|%',
          'action_performed.ilike.EVENT_CANCELLED_BY_DEPT|%',
          'action_performed.ilike.FACILITY_CLEARANCE_%',
          'action_performed.ilike.ADMIN_OFFICE_FACILITY_%',
          'action_performed.ilike.FACILITY_RESCHEDULE_%',
        ].join(',')
      )
      .order('logged_at', { ascending: false }),
    resolveMasterlistTermContext(
      dbClient,
      payload?.departmentId ?? profile?.department_id ?? 0
    ),
  ]);

  if (evErr || deptErr || fcErr || regErr || logErr || termCtx?.error) {
    return jsonResponse(
      {
        error:
          evErr?.message ||
          deptErr?.message ||
          fcErr?.message ||
          regErr?.message ||
          logErr?.message ||
          termCtx?.error ||
          'Failed to load Admin Office events & facility clearances.',
      },
      500
    );
  }

  const activeRegStatuses = new Set([
    'Registered',
    'Walk-In Pre-Added',
    'Pending Payment Verification',
  ]);

  const regsByEventId = new Map();
  for (const reg of registrationsData ?? []) {
    const key = String(reg.event_id ?? '');
    if (!key) continue;
    if (!regsByEventId.has(key)) {
      regsByEventId.set(key, []);
    }
    regsByEventId.get(key).push(reg);
  }

  const rawEvents = eventsData ?? [];
  const enrichedEvents = await Promise.all(
    rawEvents.map(async (ev) => {
      let resolvedLoiUrl = String(ev.letter_of_intent_url || '').trim();
      if (resolvedLoiUrl && !/^https?:\/\//i.test(resolvedLoiUrl)) {
        const cleanPath = resolvedLoiUrl.replace(/^letters-of-intent\//i, '');
        const { data: signedData } = await dbClient.storage
          .from('letters-of-intent')
          .createSignedUrl(cleanPath, 3600);
        if (signedData?.signedUrl) {
          resolvedLoiUrl = signedData.signedUrl;
        }
      }

      const clearances = Array.isArray(ev.facility_clearances)
        ? ev.facility_clearances
        : ev.facility_clearances
          ? [ev.facility_clearances]
          : [];

      const activeClearances = clearances.filter(
        (c) =>
          String(c?.clearance_status || '').trim().toLowerCase() !== 'superseded'
      );

      const primaryFc =
        activeClearances.find(
          (c) =>
            String(c?.clearance_status || '').trim().toLowerCase() === 'approved'
        ) ||
        activeClearances[0] ||
        clearances[0] ||
        null;

      const reviewerObj = Array.isArray(primaryFc?.reviewer)
        ? primaryFc.reviewer[0]
        : primaryFc?.reviewer;

      const embeddedRegs = Array.isArray(ev.event_registrations)
        ? ev.event_registrations
        : [];
      const eventRegs =
        regsByEventId.get(String(ev.event_id ?? '')) ?? embeddedRegs;

      const activeRegistrationsCount = eventRegs.filter((r) =>
        activeRegStatuses.has(String(r?.registration_status || '').trim())
      ).length;

      const pendingPaymentCount = eventRegs.filter(
        (r) =>
          String(r?.registration_status || '').trim() ===
          'Pending Payment Verification'
      ).length;

      return {
        ...ev,
        school_year: normalizeSY(ev.school_year),
        semester: normalizeSem(ev.semester),
        is_paid_event: Boolean(ev.is_paid_event),
        registration_fee: Number(ev.registration_fee ?? 0) || 0,
        letter_of_intent_url: resolvedLoiUrl || null,
        approver: reviewerObj || null,
        remarks: primaryFc?.remarks || null,
        event_registrations: eventRegs,
        registrations_count: eventRegs.length,
        active_registrations_count: activeRegistrationsCount,
        pending_payment_count: pendingPaymentCount,
      };
    })
  );

  const availableSemesters = Array.from(
    new Set([
      '1st Semester',
      '2nd Semester',
      ...(termCtx.availableSemesters ?? []).map(normalizeSem).filter(Boolean),
    ])
  );

  return jsonResponse({
    data: {
      events: enrichedEvents,
      departments: deptsData ?? [],
      clearances: clearancesData ?? [],
      registrations: registrationsData ?? [],
      auditLogs: auditLogsData ?? [],
      activeMasterlist: termCtx.activeMasterlist,
      masterlists: termCtx.masterlists,
      availableSchoolYears: termCtx.availableSchoolYears,
      availableSemesters,
    },
  });
}

  // Updates Admin Office-controlled event proposal approval status (Pending, Approved, Rejected)
  if (action === 'updateAdminOfficeEventStatus') {
    if (!isAdminOfficePersonnel(profile)) {
      return jsonResponse(
        { error: 'Forbidden: Admin Office Personnel access required.' },
        403
      );
    }

    const eventId = String(payload?.event_id ?? payload?.eventId ?? '').trim();
    const requestedStatus = String(
      payload?.approval_status ?? payload?.status ?? ''
    ).trim();
    const remarks = String(payload?.remarks ?? payload?.reason ?? '').trim();

    const allowedStatuses = new Set(['Pending', 'Approved', 'Rejected']);

    if (!eventId || !allowedStatuses.has(requestedStatus)) {
      return jsonResponse(
        {
          error:
            'Valid event_id and event_status (Pending, Approved, or Rejected) are required.',
        },
        400
      );
    }

    if (requestedStatus === 'Rejected' && !remarks) {
      return jsonResponse(
        { error: 'A reason is required when rejecting an event proposal.' },
        400
      );
    }

    const { data: eventRow, error: fetchErr } = await dbClient
      .from('events')
      .select(
        'event_id, title, modality, organizing_department_id, created_by_officer_id, approved_by_admin_id, event_status, remarks'
      )
      .eq('event_id', eventId)
      .maybeSingle();

    if (fetchErr) {
      return jsonResponse({ error: fetchErr.message }, 500);
    }
    if (!eventRow) {
      return jsonResponse({ error: 'Event not found.' }, 404);
    }

    const eventDeptId = Number(eventRow.organizing_department_id || 0);
    const actorUserId = Number.isInteger(Number(profile?.user_id))
      ? Number(profile.user_id)
      : null;

    const updateFields = {
      approval_status: requestedStatus,
      remarks: remarks || null,
      approved_by_admin_id: requestedStatus === 'Approved' ? actorUserId : null,
    };

    const { data: updatedEvent, error: updErr } = await dbClient
      .from('events')
      .update(updateFields)
      .eq('event_id', eventId)
      .select(
        'event_id, title, modality, event_status, remarks, approved_by_admin_id'
      )
      .single();

    if (updErr) {
      return jsonResponse({ error: updErr.message }, 400);
    }

    // Read the dedicated modality column directly
    let updatedOnlineClearances = [];
    const isOnlineEvent =
      String(eventRow.modality || '').trim().toLowerCase() === 'online';

    // Ensure any Pending online clearance row is normalized to 'No Approval Required'
    if (requestedStatus === 'Approved' && isOnlineEvent) {
      const { data: eventClearances } = await dbClient
        .from('facility_clearances')
        .select('clearance_id, clearance_status')
        .eq('event_id', eventId)
        .eq('clearance_status', 'Pending');

      const onlineClearanceIds = (eventClearances || []).map(
        (fc) => fc.clearance_id
      );

      if (onlineClearanceIds.length > 0) {
        const { data: onlineFcUpdated, error: fcUpdErr } = await dbClient
          .from('facility_clearances')
          .update({
            clearance_status: 'No Approval Required',
            reviewed_by_admin_id: actorUserId,
            reviewed_at: new Date().toISOString(),
            remarks:
              remarks ||
              'Online event proposal approved by Admin Office — no physical facility clearance required.',
          })
          .in('clearance_id', onlineClearanceIds)
          .select('clearance_id, event_id, venue_id, clearance_status');

        if (fcUpdErr) {
          return jsonResponse({ error: fcUpdErr.message }, 400);
        }
        updatedOnlineClearances = Array.isArray(onlineFcUpdated)
          ? onlineFcUpdated
          : [];
      }
    }

    const onlineAuditSuffix =
      updatedOnlineClearances.length > 0
        ? `|ONLINE_CLEARANCE_NO_APPROVAL_REQUIRED(${updatedOnlineClearances.length})`
        : '';

    const auditTag = requestedStatus.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    await dbClient.from('audit_logs').insert({
      user_id: actorUserId,
      action_performed:
        `ADMIN_OFFICE_EVENT_${auditTag}|${eventId}${onlineAuditSuffix}|${remarks ? remarks.replace(/\|/g, '/') : eventRow.title
          }`.slice(0, 255),
      logged_at: new Date().toISOString(),
    });

    // Notify Officer(s) that Admin Office updated the event proposal status
    const deptOfficerIds = await getUserIdsByRole(
      dbClient,
      'officer',
      eventDeptId
    );
    const officerRecipients = Array.from(
      new Set(
        [
          ...(eventRow.created_by_officer_id
            ? [Number(eventRow.created_by_officer_id)]
            : []),
          ...deptOfficerIds,
        ].filter((id) => Number.isFinite(id) && id > 0)
      )
    );

    if (officerRecipients.length > 0) {
      const nextStepNote =
        requestedStatus === 'Approved'
          ? isOnlineEvent
            ? ' You can now configure and publish it on the student portal.'
            : ' You can now submit your campus facility clearance request.'
          : '';
      await notifyUsers(dbClient, {
        userIds: officerRecipients,
        title: `Event Proposal ${requestedStatus}: ${eventRow.title}`,
        message: `Admin Office (${profile?.fullname || 'Personnel'}) updated "${eventRow.title
          }" (${eventId}) to "${requestedStatus}".${remarks ? ` Remarks: ${remarks}` : ''
          }${nextStepNote}`,
        link:
          requestedStatus === 'Approved'
            ? isOnlineEvent
              ? '/officers/publish-event'
              : '/officers/facilities'
            : '/officers/events',
      });
    }

    return jsonResponse({
      data: {
        ...updatedEvent,
        updated_online_clearances: updatedOnlineClearances,
      },
    });
  }

  // Loads facility clearance requests, reschedule history, and events for Admin Office FacilityRequests.jsx
  if (action === 'getAdminFacilityRequests') {
    if (!isAdminOfficePersonnel(profile)) {
      return jsonResponse(
        { error: 'Forbidden: Admin Office Personnel access required.' },
        403
      );
    }

    const [
      { data: clearancesData, error: fcErr },
      { data: reschedulesData, error: resErr },
      { data: eventsData, error: evErr },
      termCtx,
    ] = await Promise.all([
      dbClient
        .from('facility_clearances')
        .select(
          `
        clearance_id,
        event_id,
        venue_id,
        event_date,
        start_time,
        end_time,
        reviewed_by_admin_id,
        clearance_status,
        remarks,
        created_at,
        reviewed_at,
        venues (
          venue_id,
          venue_name,
          max_capacity,
          operating_hours_start,
          operating_hours_end,
          is_active
        ),
        events (
          event_id,
          title,
          description,
          school_year,
          semester,
          organizing_department_id,
          event_status,
          audience_scope,
          departments:organizing_department_id (
            department_id,
            department_code,
            department_name
          )
        )
        `
        )
        .in('clearance_status', [
          'Pending',
          'Approved',
          'Rejected',
          'Superseded',
          'No Approval Required',
        ])
        .order('created_at', { ascending: false }),
      dbClient
        .from('reschedule')
        .select(
          `
        reschedule_id,
        previous_clearance_id,
        new_clearance_id,
        requested_by_officer_id,
        reason,
        reschedule_status,
        created_at
        `
        )
        .order('created_at', { ascending: false }),
      dbClient
        .from('events')
        .select(
          'event_id, title, school_year, semester, organizing_department_id, event_status, created_at'
        )
        .in('event_status', [
          'Unplublished',
          'Published',
          'Completed',
          'Cancelled',
        ])
        .order('created_at', { ascending: false }),
      resolveMasterlistTermContext(
        dbClient,
        payload?.departmentId ?? profile?.department_id ?? 0
      ),
    ]);

    if (fcErr || resErr || evErr || termCtx?.error) {
      return jsonResponse(
        {
          error:
            fcErr?.message ||
            resErr?.message ||
            evErr?.message ||
            termCtx?.error ||
            'Failed to load Admin Office facility requests.',
        },
        500
      );
    }

    const safeClearances = clearancesData ?? [];
    const safeReschedules = reschedulesData ?? [];
    const safeEvents = eventsData ?? [];

    return jsonResponse({
      data: {
        clearancesData: safeClearances,
        reschedulesData: safeReschedules,
        eventsData: safeEvents,
        clearances: safeClearances,
        reschedules: safeReschedules,
        events: safeEvents,
        activeMasterlist: termCtx.activeMasterlist,
        masterlists: termCtx.masterlists,
        availableSchoolYears: termCtx.availableSchoolYears,
        availableSemesters: termCtx.availableSemesters,
      },
    });
  }

  // Reviews a facility clearance request (Pending -> Approved / Rejected), checks schedule conflicts,
  // syncs linked reschedule & pending parent event status, and records an audit log entry.
if (action === 'reviewAdminFacilityClearance') {
  if (!isAdminOfficePersonnel(profile)) {
    return jsonResponse(
      { error: 'Forbidden: Admin Office Personnel access required.' },
      403
    );
  }

  const clearanceId = Number(
    payload?.clearance_id ?? payload?.clearanceId ?? payload?.id ?? 0
  );
  const rawStatus = String(
    payload?.clearance_status ??
      payload?.clearanceStatus ??
      payload?.status ??
      ''
  ).trim();
  const remarks = String(
    payload?.remarks ?? payload?.admin_remarks ?? ''
  ).trim();

  if (!clearanceId || !rawStatus) {
    return jsonResponse(
      { error: 'clearance_id and clearance_status are required.' },
      400
    );
  }

  const statusMap = {
    pending: 'Pending',
    approved: 'Approved',
    rejected: 'Rejected',
    declined: 'Rejected',
  };

  const normalizedStatus = statusMap[rawStatus.toLowerCase()] || rawStatus;
  if (!['Pending', 'Approved', 'Rejected'].includes(normalizedStatus)) {
    return jsonResponse(
      {
        error: `Invalid clearance_status "${rawStatus}". Allowed values: Pending, Approved, Rejected.`,
      },
      400
    );
  }

  if (normalizedStatus === 'Rejected' && !remarks) {
    return jsonResponse(
      {
        error:
          'Remarks are required when rejecting a facility clearance request.',
      },
      400
    );
  }

  const { data: existingClearance, error: fetchErr } = await dbClient
    .from('facility_clearances')
    .select(
      'clearance_id, event_id, venue_id, event_date, start_time, end_time, clearance_status'
    )
    .eq('clearance_id', clearanceId)
    .maybeSingle();

  if (fetchErr) {
    return jsonResponse(
      { error: `Failed to fetch facility clearance: ${fetchErr.message}` },
      500
    );
  }

  if (!existingClearance) {
    return jsonResponse(
      { error: 'Facility clearance record not found.' },
      404
    );
  }

  const currentStatus = String(existingClearance.clearance_status || '').trim();

  if (['Approved', 'Rejected', 'Superseded'].includes(currentStatus)) {
    return jsonResponse(
      {
        error: `Facility clearance #${clearanceId} is already ${currentStatus} and can no longer be modified.`,
      },
      409
    );
  }

  // Prevent double-booking when approving a physical venue slot
  if (
    normalizedStatus === 'Approved' &&
    existingClearance.venue_id &&
    existingClearance.event_date &&
    existingClearance.start_time &&
    existingClearance.end_time
  ) {
    const { data: sameDayBookings, error: conflictErr } = await dbClient
      .from('facility_clearances')
      .select('clearance_id, event_id, start_time, end_time')
      .eq('venue_id', existingClearance.venue_id)
      .eq('event_date', existingClearance.event_date)
      .eq('clearance_status', 'Approved')
      .neq('clearance_id', clearanceId);

    if (conflictErr) {
      return jsonResponse(
        { error: `Failed to verify venue availability: ${conflictErr.message}` },
        500
      );
    }

    const toMinutes = (t) => {
      const [h, m] = String(t || '0:0').split(':').map(Number);
      return (h || 0) * 60 + (m || 0);
    };

    const reqStart = toMinutes(existingClearance.start_time);
    const reqEnd = toMinutes(existingClearance.end_time);

    const overlapping = (sameDayBookings ?? []).find((b) => {
      const bStart = toMinutes(b.start_time);
      const bEnd = toMinutes(b.end_time);
      return reqStart < bEnd && reqEnd > bStart;
    });

    if (overlapping) {
      return jsonResponse(
        {
          error: `Schedule conflict: Venue is already approved for event "${overlapping.event_id}" (${overlapping.start_time} – ${overlapping.end_time}) on ${existingClearance.event_date}.`,
        },
        409
      );
    }
  }

  const reviewedAt = new Date().toISOString();
  const reviewerId = Number.isInteger(Number(profile?.user_id))
    ? Number(profile.user_id)
    : null;

  const { data: updatedClearance, error: updateErr } = await dbClient
    .from('facility_clearances')
    .update({
      clearance_status: normalizedStatus,
      reviewed_by_admin_id: reviewerId,
      remarks:
        remarks ||
        (normalizedStatus === 'Approved'
          ? 'Cleared by Admin Office'
          : null),
      reviewed_at: reviewedAt,
    })
    .eq('clearance_id', clearanceId)
    .select(
      'clearance_id, event_id, venue_id, event_date, start_time, end_time, reviewed_by_admin_id, clearance_status, remarks, created_at, reviewed_at'
    )
    .single();

  if (updateErr) {
    return jsonResponse(
      { error: `Failed to update facility clearance: ${updateErr.message}` },
      500
    );
  }

  // Sync any linked pending reschedule record when approved or rejected
  if (normalizedStatus === 'Approved' || normalizedStatus === 'Rejected') {
    const targetRescheduleStatus =
      normalizedStatus === 'Approved' ? 'Approved' : 'Rejected';

    const { error: resUpdErr } = await dbClient
      .from('reschedule')
      .update({ reschedule_status: targetRescheduleStatus })
      .or(
        `previous_clearance_id.eq.${clearanceId},new_clearance_id.eq.${clearanceId}`
      )
      .eq('reschedule_status', 'Pending');

    if (resUpdErr) {
      console.warn('Linked reschedule sync warning:', resUpdErr.message);
    }
  }

  // Touch parent event timestamp on approval so officers see updated clearance state
  let updatedEvent = null;
  if (normalizedStatus === 'Approved' && existingClearance.event_id) {
    const { data: evData, error: evUpdErr } = await dbClient
      .from('events')
      .update({
        updated_at: reviewedAt,
      })
      .eq('event_id', existingClearance.event_id)
      .select(
        'event_id, title, event_status, organizing_department_id, letter_of_intent_url, updated_at'
      )
      .maybeSingle();

    if (evUpdErr) {
      console.warn('Parent event sync warning:', evUpdErr.message);
    } else {
      updatedEvent = evData;
    }
  }

  const auditAction = [
    `ADMIN_OFFICE_FACILITY_${normalizedStatus.toUpperCase()}`,
    `CLEARANCE_${clearanceId}`,
    existingClearance.event_id,
    ...(remarks ? [remarks.replace(/\|/g, '/')] : []),
  ].join('|');

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: reviewerId,
    action_performed: auditAction.slice(0, 255),
    logged_at: reviewedAt,
  });

  if (auditErr) {
    console.warn('Audit log insert warning:', auditErr.message);
  }

  return jsonResponse({
    data: {
      clearance: updatedClearance,
      event: updatedEvent,
      clearance_status: updatedClearance.clearance_status,
    },
  });
}

// Loads campus venues, facility clearances (with venue & event/department joins),
// events, and academic term context for Admin Office FacilitySchedule.jsx
if (action === 'getAdminFacilitySchedule') {
  if (!isAdminOfficePersonnel(profile)) {
    return jsonResponse(
      { error: 'Forbidden: Admin Office Personnel access required.' },
      403
    );
  }

  const [
    { data: venuesData, error: venErr },
    { data: clearancesData, error: fcErr },
    { data: eventsData, error: evErr },
    termCtx,
  ] = await Promise.all([
    dbClient
      .from('venues')
      .select(
        'venue_id, venue_name, max_capacity, operating_hours_start, operating_hours_end, is_active'
      )
      .order('venue_name', { ascending: true }),
    dbClient
      .from('facility_clearances')
      .select(
        `
      clearance_id,
      event_id,
      venue_id,
      event_date,
      start_time,
      end_time,
      reviewed_by_admin_id,
      clearance_status,
      remarks,
      created_at,
      reviewed_at,
      venues (
        venue_id,
        venue_name,
        max_capacity,
        operating_hours_start,
        operating_hours_end,
        is_active
      ),
      events (
        event_id,
        title,
        description,
        modality,
        school_year,
        semester,
        organizing_department_id,
        event_status,
        audience_scope,
        departments:organizing_department_id (
          department_id,
          department_code,
          department_name
        )
      )
      `
      )
      .in('clearance_status', [
        'Pending',
        'Approved',
        'Rejected',
        'Superseded',
      ])
      .order('event_date', { ascending: true })
      .order('start_time', { ascending: true }),
    dbClient
      .from('events')
      .select(
        `
      event_id,
      title,
      modality,
      school_year,
      semester,
      organizing_department_id,
      event_status,
      created_at,
      facility_clearances (
        clearance_id,
        event_date,
        clearance_status
      )
      `
      )
      .in('event_status', [
        'Unpublished',
        'Published',
        'Completed',
        'Cancelled',
      ])
      .order('created_at', { ascending: false }),
    resolveMasterlistTermContext(
      dbClient,
      payload?.departmentId ?? profile?.department_id ?? 0
    ),
  ]);

  if (venErr || fcErr || evErr || termCtx?.error) {
    return jsonResponse(
      {
        error:
          venErr?.message ||
          fcErr?.message ||
          evErr?.message ||
          termCtx?.error ||
          'Failed to load Admin Office facility schedule.',
      },
      500
    );
  }

  const safeVenues = venuesData ?? [];
  const safeClearances = clearancesData ?? [];
  const safeEvents = eventsData ?? [];
  const filteredSemesters = (termCtx.availableSemesters ?? []).filter(
    (sem) => String(sem || '').trim().toLowerCase() !== 'summer'
  );

  return jsonResponse({
    data: {
      venues: safeVenues,
      venuesData: safeVenues,
      clearances: safeClearances,
      clearancesData: safeClearances,
      events: safeEvents,
      eventsData: safeEvents,
      activeMasterlist: termCtx.activeMasterlist,
      masterlists: termCtx.masterlists,
      availableSchoolYears: termCtx.availableSchoolYears,
      availableSemesters: filteredSemesters,
    },
  });
}

  // Creates, updates, or deletes a campus venue record in public.venues and logs the change to audit_logs
if (action === 'manageAdminVenue') {
  if (!isAdminOfficePersonnel(profile)) {
    return jsonResponse(
      { error: 'Forbidden: Admin Office Personnel access required.' },
      403
    );
  }

  const operation = String(
    payload?.operation ?? payload?.mode ?? payload?.type ?? ''
  )
    .trim()
    .toLowerCase();

  if (!['create', 'update', 'delete'].includes(operation)) {
    return jsonResponse(
      {
        error:
          'Invalid venue operation. Allowed operations: create, update, delete.',
      },
      400
    );
  }

  const reviewerId = Number.isInteger(Number(profile?.user_id))
    ? Number(profile.user_id)
    : null;
  const todayIso = new Date().toISOString().slice(0, 10);

  const normalizeTimeStr = (val, fallback) => {
    const raw = String(val ?? fallback ?? '').trim();
    if (!raw) return fallback;
    if (/^\d{2}:\d{2}$/.test(raw)) return `${raw}:00`;
    if (/^\d{2}:\d{2}:\d{2}$/.test(raw)) return raw;
    return null;
  };

  const toMinutes = (t) => {
    const [h, m] = String(t || '0:0').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };

  // ---------------- CREATE VENUE ----------------
  if (operation === 'create') {
    const venueName = String(
      payload?.venue_name ?? payload?.venueName ?? ''
    ).trim();
    const maxCapacity = Number(
      payload?.max_capacity ?? payload?.maxCapacity ?? 0
    );
    const opStart = normalizeTimeStr(
      payload?.operating_hours_start ?? payload?.operatingHoursStart,
      '07:00:00'
    );
    const opEnd = normalizeTimeStr(
      payload?.operating_hours_end ?? payload?.operatingHoursEnd,
      '22:00:00'
    );
    const rawActive = payload?.is_active ?? payload?.isActive;
    const isActive = typeof rawActive === 'boolean' ? rawActive : true;

    if (!venueName || venueName.length > 100) {
      return jsonResponse(
        {
          error:
            'Venue name is required and must be 100 characters or fewer.',
        },
        400
      );
    }

    if (!Number.isInteger(maxCapacity) || maxCapacity < 1) {
      return jsonResponse(
        { error: 'Maximum capacity must be a whole number of at least 1.' },
        400
      );
    }

    if (!opStart || !opEnd || toMinutes(opEnd) <= toMinutes(opStart)) {
      return jsonResponse(
        {
          error:
            'Valid operating hours are required, and closing time must be later than opening time.',
        },
        400
      );
    }

    const { data: dupVenue, error: dupErr } = await dbClient
      .from('venues')
      .select('venue_id, venue_name')
      .ilike('venue_name', venueName)
      .limit(1)
      .maybeSingle();

    if (dupErr) {
      return jsonResponse(
        { error: `Failed to check existing venues: ${dupErr.message}` },
        500
      );
    }

    if (dupVenue) {
      return jsonResponse(
        {
          error: `A campus venue named "${dupVenue.venue_name}" already exists.`,
        },
        409
      );
    }

    const { data: createdVenue, error: createErr } = await dbClient
      .from('venues')
      .insert({
        venue_name: venueName,
        max_capacity: maxCapacity,
        operating_hours_start: opStart,
        operating_hours_end: opEnd,
        is_active: isActive,
      })
      .select(
        'venue_id, venue_name, max_capacity, operating_hours_start, operating_hours_end, is_active'
      )
      .single();

    if (createErr) {
      return jsonResponse(
        { error: `Failed to create venue: ${createErr.message}` },
        500
      );
    }

    await dbClient.from('audit_logs').insert({
      user_id: reviewerId,
      action_performed:
        `ADMIN_OFFICE_VENUE_CREATED|Venue #${createdVenue.venue_id}|${venueName}|Cap ${maxCapacity}`.slice(
          0,
          255
        ),
      logged_at: new Date().toISOString(),
    });

    return jsonResponse({
      data: {
        venue: createdVenue,
      },
    });
  }

  // ---------------- UPDATE / DELETE REQUIRE VENUE_ID ----------------
  const venueId = Number(payload?.venue_id ?? payload?.venueId ?? 0);
  if (!Number.isInteger(venueId) || venueId <= 0) {
    return jsonResponse(
      { error: 'A valid venue_id is required.' },
      400
    );
  }

  const { data: existingVenue, error: fetchVenErr } = await dbClient
    .from('venues')
    .select(
      'venue_id, venue_name, max_capacity, operating_hours_start, operating_hours_end, is_active'
    )
    .eq('venue_id', venueId)
    .maybeSingle();

  if (fetchVenErr) {
    return jsonResponse(
      { error: `Failed to fetch venue: ${fetchVenErr.message}` },
      500
    );
  }

  if (!existingVenue) {
    return jsonResponse({ error: 'Campus venue not found.' }, 404);
  }

  // ---------------- UPDATE VENUE ----------------
  if (operation === 'update') {
    const venueName = String(
      payload?.venue_name ?? payload?.venueName ?? existingVenue.venue_name
    ).trim();
    const maxCapacity = Number(
      payload?.max_capacity ??
        payload?.maxCapacity ??
        existingVenue.max_capacity
    );
    const opStart = normalizeTimeStr(
      payload?.operating_hours_start ?? payload?.operatingHoursStart,
      existingVenue.operating_hours_start || '07:00:00'
    );
    const opEnd = normalizeTimeStr(
      payload?.operating_hours_end ?? payload?.operatingHoursEnd,
      existingVenue.operating_hours_end || '22:00:00'
    );
    const rawNextActive = payload?.is_active ?? payload?.isActive;
    const nextIsActive =
      typeof rawNextActive === 'boolean'
        ? rawNextActive
        : Boolean(existingVenue.is_active);

    if (!venueName || venueName.length > 100) {
      return jsonResponse(
        {
          error:
            'Venue name is required and must be 100 characters or fewer.',
        },
        400
      );
    }

    if (!Number.isInteger(maxCapacity) || maxCapacity < 1) {
      return jsonResponse(
        { error: 'Maximum capacity must be a whole number of at least 1.' },
        400
      );
    }

    if (!opStart || !opEnd || toMinutes(opEnd) <= toMinutes(opStart)) {
      return jsonResponse(
        {
          error:
            'Valid operating hours are required, and closing time must be later than opening time.',
        },
        400
      );
    }

    const { data: dupVenue, error: dupErr } = await dbClient
      .from('venues')
      .select('venue_id, venue_name')
      .ilike('venue_name', venueName)
      .neq('venue_id', venueId)
      .limit(1)
      .maybeSingle();

    if (dupErr) {
      return jsonResponse(
        { error: `Failed to check duplicate venue names: ${dupErr.message}` },
        500
      );
    }

    if (dupVenue) {
      return jsonResponse(
        {
          error: `Another campus venue named "${dupVenue.venue_name}" already exists.`,
        },
        409
      );
    }

    if (existingVenue.is_active && !nextIsActive) {
      const { data: upcomingClearances, error: upErr } = await dbClient
        .from('facility_clearances')
        .select('clearance_id, event_id, event_date, clearance_status')
        .eq('venue_id', venueId)
        .in('clearance_status', ['Pending', 'Approved'])
        .gte('event_date', todayIso);

      if (upErr) {
        return jsonResponse(
          {
            error: `Failed to verify upcoming bookings before deactivating venue: ${upErr.message}`,
          },
          500
        );
      }

      if ((upcomingClearances ?? []).length > 0) {
        return jsonResponse(
          {
            error: `Cannot deactivate "${existingVenue.venue_name}" because it has ${upcomingClearances.length} upcoming Pending or Approved booking(s). Resolve or reschedule them first.`,
          },
          409
        );
      }
    }

    const { data: updatedVenue, error: updateErr } = await dbClient
      .from('venues')
      .update({
        venue_name: venueName,
        max_capacity: maxCapacity,
        operating_hours_start: opStart,
        operating_hours_end: opEnd,
        is_active: nextIsActive,
      })
      .eq('venue_id', venueId)
      .select(
        'venue_id, venue_name, max_capacity, operating_hours_start, operating_hours_end, is_active'
      )
      .single();

    if (updateErr) {
      return jsonResponse(
        { error: `Failed to update venue: ${updateErr.message}` },
        500
      );
    }

    await dbClient.from('audit_logs').insert({
      user_id: reviewerId,
      action_performed:
        `ADMIN_OFFICE_VENUE_UPDATED|Venue #${venueId}|${venueName}|Cap ${maxCapacity}|Active=${nextIsActive}`.slice(
          0,
          255
        ),
      logged_at: new Date().toISOString(),
    });

    return jsonResponse({
      data: {
        venue: updatedVenue,
      },
    });
  }

  // ---------------- DELETE VENUE ----------------
  const { count: linkedCount, error: refErr } = await dbClient
    .from('facility_clearances')
    .select('clearance_id', { count: 'exact', head: true })
    .eq('venue_id', venueId);

  if (refErr) {
    return jsonResponse(
      {
        error: `Failed to verify facility clearance references: ${refErr.message}`,
      },
      500
    );
  }

  if ((linkedCount ?? 0) > 0) {
    return jsonResponse(
      {
        error: `Cannot delete "${existingVenue.venue_name}" because ${linkedCount} facility clearance record(s) reference it. Set the venue to Inactive instead.`,
      },
      409
    );
  }

  const { error: deleteErr } = await dbClient
    .from('venues')
    .delete()
    .eq('venue_id', venueId);

  if (deleteErr) {
    return jsonResponse(
      { error: `Failed to delete venue: ${deleteErr.message}` },
      500
    );
  }

  await dbClient.from('audit_logs').insert({
    user_id: reviewerId,
    action_performed:
      `ADMIN_OFFICE_VENUE_DELETED|Venue #${venueId}|${existingVenue.venue_name}`.slice(
        0,
        255
      ),
    logged_at: new Date().toISOString(),
  });

  return jsonResponse({
    data: {
      deleted_venue_id: venueId,
    },
  });
}

// Loads datasets for the Top 5 Admin Office Reports (Proposals, Venue Utilization, Room Dispatch, Conflicts/Capacity, Reschedule Log)
if (action === 'getAdminReportsData') {
  if (
    Number(profile?.role_id) !== 4 &&
    !hasAllowedRole(profile, ['admin office', 'admin office personnel'])
  ) {
    return jsonResponse(
      { error: 'Forbidden: Admin Office access required.' },
      403
    );
  }

  const rawSem = String(payload?.semester ?? '').trim();
  const cleanSem = rawSem.toLowerCase().includes('summer') ? '' : rawSem;

  let eventsQuery = dbClient
    .from('events')
    .select(
      `
      event_id,
      title,
      organizing_department_id,
      audience_scope,
      required_year_level,
      event_status,
      modality,
      school_year,
      semester,
      created_at,
      departments:organizing_department_id (
        department_id,
        department_name,
        department_code
      ),
      facility_clearances (
        clearance_id,
        venue_id,
        event_date,
        start_time,
        end_time,
        clearance_status,
        remarks,
        created_at,
        reviewed_at,
        venues (
          venue_id,
          venue_name,
          max_capacity
        )
      )
      `
    )
    .not('semester', 'ilike', '%summer%')
    .order('created_at', { ascending: false });

  if (payload?.department_id) {
    eventsQuery = eventsQuery.eq(
      'organizing_department_id',
      Number(payload.department_id)
    );
  }
  if (payload?.school_year) {
    eventsQuery = eventsQuery.eq('school_year', String(payload.school_year));
  }
  if (cleanSem) {
    eventsQuery = eventsQuery.eq('semester', cleanSem);
  }

  const [
    { data: events, error: eventsErr },
    { data: clearances, error: clearErr },
    { data: reschedules, error: reschedErr },
    { data: venues, error: venuesErr },
    { data: departments, error: deptsErr },
  ] = await Promise.all([
    eventsQuery,
    dbClient
      .from('facility_clearances')
      .select(
        `
        clearance_id,
        event_id,
        venue_id,
        event_date,
        start_time,
        end_time,
        clearance_status,
        remarks,
        created_at,
        reviewed_at,
        venues (
          venue_id,
          venue_name,
          max_capacity,
          operating_hours_start,
          operating_hours_end,
          is_active
        ),
        events (
          event_id,
          title,
          organizing_department_id,
          audience_scope,
          required_year_level,
          event_status,
          modality,
          school_year,
          semester,
          departments:organizing_department_id (
            department_id,
            department_name,
            department_code
          )
        )
        `
      )
      .order('event_date', { ascending: false }),
    dbClient
      .from('reschedule')
      .select(
        `
        reschedule_id,
        previous_clearance_id,
        new_clearance_id,
        requested_by_officer_id,
        reason,
        reschedule_status,
        created_at,
        previous_clearance:previous_clearance_id (
          clearance_id,
          event_id,
          venue_id,
          event_date,
          start_time,
          end_time,
          clearance_status,
          venues (
            venue_id,
            venue_name
          ),
          events (
            event_id,
            title,
            organizing_department_id,
            school_year,
            semester,
            departments:organizing_department_id (
              department_id,
              department_name,
              department_code
            )
          )
        ),
        new_clearance:new_clearance_id (
          clearance_id,
          event_id,
          venue_id,
          event_date,
          start_time,
          end_time,
          clearance_status,
          venues (
            venue_id,
            venue_name
          )
        )
        `
      )
      .order('created_at', { ascending: false }),
    dbClient
      .from('venues')
      .select(
        'venue_id, venue_name, max_capacity, operating_hours_start, operating_hours_end, is_active'
      )
      .order('venue_name', { ascending: true }),
    dbClient
      .from('departments')
      .select('department_id, department_name, department_code')
      .order('department_name', { ascending: true }),
  ]);

  const firstError =
    eventsErr || clearErr || reschedErr || venuesErr || deptsErr;
  if (firstError) {
    return jsonResponse(
      { error: `Failed to load admin reports data: ${firstError.message}` },
      500
    );
  }

  return jsonResponse({
    data: {
      events: events ?? [],
      clearances: clearances ?? [],
      reschedules: reschedules ?? [],
      venues: venues ?? [],
      departments: departments ?? [],
    },
  });
}


if (
  action === 'resubmitOfficerEvent' ||
  action === 'updateOfficerEvent' ||
  action === 'editAndResubmitEvent'
) {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const eventId = String(payload?.event_id ?? payload?.eventId ?? '').trim();
  const title = String(payload?.title ?? '').trim();

  if (!eventId) {
    return jsonResponse({ error: 'event_id is required.' }, 400);
  }
  if (!title) {
    return jsonResponse({ error: 'Event title is required.' }, 400);
  }

  const { data: existingEvent, error: fetchErr } = await dbClient
    .from('events')
    .select(
      `
      event_id,
      title,
      description,
      organizing_department_id,
      created_by_officer_id,
      event_status,
      modality,
      registration_deadline,
      audience_scope,
      max_registration_limit,
      is_paid_event,
      registration_fee,
      letter_of_intent_url,
      facility_clearances (
        clearance_id,
        venue_id,
        event_date,
        start_time,
        end_time,
        clearance_status,
        remarks,
        created_at
      )
      `
    )
    .eq('event_id', eventId)
    .maybeSingle();

  if (fetchErr) {
    return jsonResponse(
      { error: `Failed to load event: ${fetchErr.message}` },
      500
    );
  }

  if (!existingEvent) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }

  const deptId = Number(existingEvent.organizing_department_id || 0);
  if (profile.department_id && deptId !== Number(profile.department_id)) {
    return jsonResponse(
      { error: 'Forbidden: Cannot modify an event outside your department.' },
      403
    );
  }

  const currentEventStatus = String(existingEvent.event_status || '').trim();
  if (
    currentEventStatus === 'Completed' ||
    currentEventStatus === 'Cancelled'
  ) {
    return jsonResponse(
      { error: `Cannot modify an event that is already ${currentEventStatus}.` },
      400
    );
  }

  const nextDescription =
    payload?.description !== undefined
      ? String(payload.description).trim()
      : existingEvent.description;

  const nextAudienceScope =
    payload?.audience_scope ||
    existingEvent.audience_scope ||
    'Open to All DWCC';

  const rawModality = String(
    payload?.modality ??
      payload?.event_modality ??
      existingEvent.modality ??
      'Campus Facility'
  )
    .trim()
    .toLowerCase();
  const nextModality =
    rawModality === 'online' || rawModality === 'virtual'
      ? 'Online'
      : 'Campus Facility';

  const nextDeadline =
    payload?.registration_deadline !== undefined
      ? payload.registration_deadline || null
      : existingEvent.registration_deadline || null;

  const rawCap = Number(payload?.max_registration_limit);
  const nextCap =
    payload?.max_registration_limit !== undefined
      ? Number.isFinite(rawCap) && rawCap > 0
        ? Math.trunc(rawCap)
        : null
      : existingEvent.max_registration_limit;

  const nextIsPaid =
    payload?.is_paid_event !== undefined
      ? Boolean(payload.is_paid_event)
      : Boolean(existingEvent.is_paid_event);

  const rawFee = Number(payload?.registration_fee ?? 0);
  const nextFee =
    nextIsPaid && Number.isFinite(rawFee) && rawFee > 0
      ? Number(rawFee.toFixed(2))
      : 0;

  const nextLetterOfIntentUrl =
    payload?.letter_of_intent_url !== undefined
      ? String(payload.letter_of_intent_url || '').trim() || null
      : existingEvent.letter_of_intent_url || null;

  const updatePayload = {
    updated_at: new Date().toISOString(),
  };

  if (title !== String(existingEvent.title ?? '').trim()) {
    updatePayload.title = title;
  }
  if ((nextDescription ?? '') !== String(existingEvent.description ?? '')) {
    updatePayload.description = nextDescription;
  }
  if (nextAudienceScope !== (existingEvent.audience_scope ?? '')) {
    updatePayload.audience_scope = nextAudienceScope;
  }
  if (nextModality !== String(existingEvent.modality ?? '').trim()) {
    updatePayload.modality = nextModality;
  }
  if ((nextDeadline ?? null) !== (existingEvent.registration_deadline ?? null)) {
    updatePayload.registration_deadline = nextDeadline;
  }
  if ((nextCap ?? null) !== (existingEvent.max_registration_limit ?? null)) {
    updatePayload.max_registration_limit = nextCap;
  }
  if (nextIsPaid !== Boolean(existingEvent.is_paid_event)) {
    updatePayload.is_paid_event = nextIsPaid;
  }
  if (nextFee !== Number(existingEvent.registration_fee ?? 0)) {
    updatePayload.registration_fee = nextFee;
  }
  if ((nextLetterOfIntentUrl ?? null) !== (existingEvent.letter_of_intent_url ?? null)) {
    updatePayload.letter_of_intent_url = nextLetterOfIntentUrl;
  }

  const { data: updatedEvent, error: updErr } = await dbClient
    .from('events')
    .update(updatePayload)
    .eq('event_id', eventId)
    .select()
    .single();

  if (updErr) {
    return jsonResponse(
      { error: `Failed to update event: ${updErr.message}` },
      400
    );
  }

  // Handle facility_clearances resubmission when a rejected request is edited & resubmitted
  const allClearances = Array.isArray(existingEvent.facility_clearances)
    ? existingEvent.facility_clearances
    : existingEvent.facility_clearances
      ? [existingEvent.facility_clearances]
      : [];

  const sortedClearances = [...allClearances].sort((a, b) => {
    const tA = a?.created_at ? new Date(a.created_at).getTime() : 0;
    const tB = b?.created_at ? new Date(b.created_at).getTime() : 0;
    return tB - tA || Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0);
  });

  const latestClearance = sortedClearances[0] || null;
  const isRejectedClearance =
    String(latestClearance?.clearance_status || '').trim().toLowerCase() ===
    'rejected';
  const isResubmitRequest = payload?.resubmit === true || isRejectedClearance;

  const nextProposedDate =
    payload?.proposed_event_date !== undefined || payload?.event_date !== undefined
      ? String(payload?.proposed_event_date || payload?.event_date || '').trim() ||
        latestClearance?.event_date ||
        null
      : latestClearance?.event_date || null;

  const nextVenueId =
    payload?.venue_id !== undefined && payload?.venue_id !== null && payload?.venue_id !== ''
      ? Number(payload.venue_id)
      : latestClearance?.venue_id ?? null;

  const nextStartTime =
    payload?.start_time !== undefined
      ? String(payload.start_time || '').trim() || latestClearance?.start_time || null
      : latestClearance?.start_time || null;

  const nextEndTime =
    payload?.end_time !== undefined
      ? String(payload.end_time || '').trim() || latestClearance?.end_time || null
      : latestClearance?.end_time || null;

  let activeClearance = latestClearance;

  if (isResubmitRequest && nextModality === 'Campus Facility') {
    if (latestClearance && isRejectedClearance) {
      await dbClient
        .from('facility_clearances')
        .update({ clearance_status: 'Superseded' })
        .eq('clearance_id', latestClearance.clearance_id);
    }

    if (nextVenueId && nextProposedDate && nextStartTime && nextEndTime) {
      const { data: newClearance, error: fcErr } = await dbClient
        .from('facility_clearances')
        .insert({
          event_id: eventId,
          venue_id: nextVenueId,
          event_date: nextProposedDate,
          start_time: nextStartTime,
          end_time: nextEndTime,
          clearance_status: 'Pending',
        })
        .select()
        .single();

      if (fcErr) {
        return jsonResponse(
          { error: `Event updated, but failed to resubmit facility request: ${fcErr.message}` },
          400
        );
      }
      activeClearance = newClearance;
    }
  }

  const auditEntry = `EVENT_RESUBMITTED|${eventId}|${title}`.slice(0, 255);

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: profile?.user_id ?? null,
    action_performed: auditEntry,
    logged_at: new Date().toISOString(),
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  if (isResubmitRequest) {
    const { data: adminOfficeUsers } = await dbClient
      .from('users')
      .select('user_id')
      .eq('role_id', 4)
      .eq('account_status', 'Active');

    const adminOfficeIds = (adminOfficeUsers || [])
      .map((u) => Number(u.user_id))
      .filter(Boolean);

    if (adminOfficeIds.length > 0) {
      await notifyUsers(dbClient, {
        userIds: adminOfficeIds,
        title: `Facility Request Resubmitted: ${eventId}`,
        message: `${profile?.fullname || 'An officer'} updated and resubmitted "${title}" (${eventId}, ${nextModality})${
          nextProposedDate ? ` for ${nextProposedDate}` : ''
        } for facility review.`,
        link: '/admin-office/facility-requests',
        dedupeKey: `admin-event-resubmitted-${eventId}-${Date.now()}`,
      });
    }
  }

  return jsonResponse({
    data: {
      event_id: updatedEvent.event_id,
      event: updatedEvent,
      clearance: activeClearance,
    },
  });
}

  // ==========================================================
  // 3. Adviser Functions
  // ==========================================================
  // Loads department-scoped KPIs, upcoming events, evaluation summary, and audit logs for the selected term
if (action === 'getAdviserOverviewData') {
  const scope = resolveAdviserDepartmentScope(profile, payload);
  if (!scope.ok) return scope.response;
  const deptId = scope.deptId;

  const targetSY = normalizeSchoolYear(
    payload?.school_year ?? payload?.schoolYear ?? ''
  );
  const rawSemester = String(payload?.semester ?? '').trim();
  const targetSemester = rawSemester.toLowerCase().includes('summer')
    ? ''
    : rawSemester;

  const [
    { data: deptRow, error: deptErr },
    { data: deptUsers, error: usersErr },
    { data: deptEventsData, error: eventsErr },
    { data: auditLogsData, error: auditErr },
    { data: academicYearsData },
  ] = await Promise.all([
    dbClient
      .from('departments')
      .select('department_id, department_name, department_code')
      .eq('department_id', deptId)
      .maybeSingle(),
    dbClient
      .from('users')
      .select(
        `
        user_id,
        dwcc_id_number,
        fullname,
        account_status,
        role_id,
        department_id,
        roles:role_id ( role_name )
        `
      )
      .eq('department_id', deptId),
    dbClient
      .from('events')
      .select(
        `
        event_id,
        title,
        school_year,
        semester,
        registration_deadline,
        modality,
        organizing_department_id,
        created_by_officer_id,
        event_status,
        registration_status,
        evaluation_unlocked,
        created_at,
        departments:organizing_department_id ( department_id, department_name, department_code ),
        facility_clearances (
          clearance_id,
          venue_id,
          event_date,
          start_time,
          end_time,
          reviewed_by_admin_id,
          clearance_status,
          venues ( venue_id, venue_name )
        )
        `
      )
      .eq('organizing_department_id', deptId)
      .order('created_at', { ascending: false }),
    dbClient
      .from('audit_logs')
      .select('log_id, user_id, action_performed, logged_at')
      .order('logged_at', { ascending: false })
      .limit(30),
    dbClient
      .from('academic_years')
      .select('school_year, active_semester, is_active')
      .order('school_year', { ascending: false }),
  ]);

  if (deptErr || usersErr || eventsErr || auditErr) {
    return jsonResponse(
      {
        error:
          deptErr?.message ||
          usersErr?.message ||
          eventsErr?.message ||
          auditErr?.message ||
          'Failed to load department overview data.',
      },
      500
    );
  }

  const activeOfficers = (deptUsers || []).filter((u) => {
    const isActive =
      String(u.account_status || 'Active').trim().toLowerCase() === 'active';
    const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
    const roleName = String(roleObj?.role_name || '').trim().toLowerCase();
    return (
      isActive &&
      (roleName.includes('officer') || roleName.includes('school officer'))
    );
  }).length;

  const todayStr = getTodayDateStr();

  const termEvents = (deptEventsData || [])
    .filter((ev) => eventMatchesTerm(ev, targetSY, targetSemester))
    .map((ev) => {
      const clearances = (
        Array.isArray(ev.facility_clearances)
          ? ev.facility_clearances
          : ev.facility_clearances
            ? [ev.facility_clearances]
            : []
      ).sort((a, b) => Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0));

      const activeClearances = clearances.filter(
        (c) =>
          String(c?.clearance_status || '').trim().toLowerCase() !==
          'superseded'
      );

      const primaryFc =
        activeClearances.find(
          (c) =>
            String(c?.clearance_status || '').trim().toLowerCase() ===
            'approved'
        ) ||
        activeClearances[0] ||
        null;

      const venueObj = Array.isArray(primaryFc?.venues)
        ? primaryFc.venues[0]
        : primaryFc?.venues;
      const deptObj = Array.isArray(ev.departments)
        ? ev.departments[0]
        : ev.departments;

      const modality = String(ev.modality || 'Campus Facility').trim();
      const isOnline = modality.toLowerCase() === 'online';

      const resolvedEventDate =
        primaryFc?.event_date || ev.registration_deadline || null;

      const resolvedVenueName = isOnline
        ? venueObj?.venue_name || 'Online'
        : venueObj?.venue_name || 'Campus Facility';

      const eventDateStr = String(resolvedEventDate || '').slice(0, 10);
      const isPast = Boolean(eventDateStr && eventDateStr < todayStr);

      const rawEventStatus = String(ev.event_status || 'Unpublished')
        .trim()
        .toLowerCase();
      const rawClearanceStatus = String(primaryFc?.clearance_status || '')
        .trim()
        .toLowerCase();

      let displayStatus = 'Pending';
      if (rawEventStatus === 'cancelled') {
        displayStatus = 'Cancelled';
      } else if (
        rawEventStatus === 'completed' ||
        Boolean(ev.evaluation_unlocked) ||
        (isPast && rawEventStatus === 'published')
      ) {
        displayStatus = 'Completed';
      } else if (rawEventStatus === 'published') {
        displayStatus = 'Published';
      } else if (rawClearanceStatus === 'rejected') {
        displayStatus = 'Rejected';
      } else if (rawClearanceStatus === 'approved') {
        displayStatus = 'Approved';
      } else {
        displayStatus = 'Pending';
      }

      return {
        event_id: ev.event_id,
        event_title: ev.title,
        title: ev.title,
        modality: modality || (isOnline ? 'Online' : 'Campus Facility'),
        event_date: resolvedEventDate,
        start_time: primaryFc?.start_time || null,
        venue_name: resolvedVenueName,
        organizer_name:
          deptObj?.department_name || deptRow?.department_name || 'Department',
        organizing_department_id: ev.organizing_department_id ?? deptId,
        created_by_officer_id: ev.created_by_officer_id ?? null,
        reviewed_by_admin_id: primaryFc?.reviewed_by_admin_id ?? null,
        event_status: ev.event_status,
        clearance_status: primaryFc?.clearance_status ?? null,
        display_status: displayStatus,
      };
    });

  const completedEventIds = termEvents
    .filter((e) => e.display_status === 'Completed')
    .map((e) => e.event_id)
    .filter(Boolean);

  const allTermEventIds = termEvents.map((e) => e.event_id).filter(Boolean);

  let responsesCount = 0;
  let participantsCount = 0;
  let certificatesDistributed = 0;
  let averageRating = 0;

  if (completedEventIds.length > 0) {
    const [attRes, regsRes, evalsRes] = await Promise.all([
      dbClient
        .from('attendance_logs')
        .select('attendance_id, event_id, student_id, dwcc_id_number')
        .in('event_id', completedEventIds),
      dbClient
        .from('event_registrations')
        .select('event_id, student_id, registration_status')
        .in('event_id', completedEventIds),
      dbClient
        .from('evaluation_responses')
        .select('response_id, event_id, student_id, question_id, answer_text')
        .in('event_id', completedEventIds),
    ]);

    const uniqueAttendeePairs = new Set(
      (!attRes.error && Array.isArray(attRes.data) ? attRes.data : [])
        .filter(
          (a) =>
            a.event_id &&
            (a.student_id != null || Boolean(String(a.dwcc_id_number || '').trim()))
        )
        .map((a) =>
          a.student_id != null
            ? `${a.event_id}:stu-${a.student_id}`
            : `${a.event_id}:id-${String(a.dwcc_id_number).trim()}`
        )
    );

    const uniqueRegisteredPairs = new Set(
      (!regsRes.error && Array.isArray(regsRes.data) ? regsRes.data : [])
        .filter((r) => {
          const st = String(r.registration_status || '').trim().toLowerCase();
          return (
            r.event_id &&
            r.student_id != null &&
            st !== 'cancelled' &&
            st !== 'payment rejected'
          );
        })
        .map((r) => `${r.event_id}:stu-${r.student_id}`)
    );

    participantsCount =
      uniqueAttendeePairs.size > 0
        ? uniqueAttendeePairs.size
        : uniqueRegisteredPairs.size;

    if (!evalsRes.error && Array.isArray(evalsRes.data)) {
      const uniqueRespondents = new Set(
        evalsRes.data.map((r) =>
          r.student_id != null
            ? `${r.event_id}:stu-${r.student_id}`
            : `${r.event_id}:row-${r.response_id}`
        )
      );
      responsesCount = uniqueRespondents.size;

      if (responsesCount > participantsCount) {
        participantsCount = responsesCount;
      }

      const ratings = evalsRes.data
        .map((row) => {
          const ans = String(row.answer_text ?? '').trim();
          return /^[1-5](\.\d+)?$/.test(ans) ? Number(ans) : NaN;
        })
        .filter((n) => Number.isFinite(n) && n >= 1 && n <= 5);

      if (ratings.length > 0) {
        averageRating =
          ratings.reduce((sum, val) => sum + val, 0) / ratings.length;
      }
    }
  }

  if (allTermEventIds.length > 0) {
    const certsRes = await dbClient
      .from('issued_certificates')
      .select('certificate_id')
      .in('event_id', allTermEventIds);

    if (!certsRes.error && Array.isArray(certsRes.data)) {
      certificatesDistributed = certsRes.data.length;
    }
  }

  const completedEvents = completedEventIds.length;

  const upcomingEventsCount = termEvents.filter((e) =>
    ['Upcoming', 'Pending', 'Approved', 'Published'].includes(e.display_status)
  ).length;

  const evaluationResponsePct =
    participantsCount > 0
      ? Math.min(100, Math.round((responsesCount / participantsCount) * 100))
      : 0;

  const EXCLUDED_OVERVIEW_STATUSES = new Set(['rejected', 'cancelled']);

  const upcomingEvents = termEvents
    .filter(
      (e) =>
        !EXCLUDED_OVERVIEW_STATUSES.has(
          String(e.display_status || '').trim().toLowerCase()
        )
    )
    .sort((a, b) =>
      String(a.event_date || '').localeCompare(String(b.event_date || ''))
    )
    .slice(0, 3);

  const deptUserIds = new Set(
    (deptUsers || []).map((u) => Number(u.user_id)).filter(Boolean)
  );
  const deptUsersById = new Map(
    (deptUsers || []).map((u) => [Number(u.user_id), u])
  );

  const filteredAuditRows = (auditLogsData || [])
    .filter((row) => {
      if (!row.user_id) return false;
      if (deptUserIds.has(Number(row.user_id))) return true;
      const actionStr = String(row.action_performed || '');
      return allTermEventIds.some((id) => actionStr.includes(String(id)));
    })
    .slice(0, 4)
    .map((row) => {
      const actor = deptUsersById.get(Number(row.user_id)) || null;
      return {
        ...row,
        actor_name: actor?.fullname || 'Department Officer',
      };
    });

  const availableSchoolYears = Array.from(
    new Set(
      (academicYearsData || [])
        .map((y) => normalizeSchoolYear(y.school_year))
        .filter(Boolean)
    )
  );

  const availableSemesters = Array.from(
    new Set(
      (academicYearsData || [])
        .map((y) => String(y.active_semester || '').trim())
        .filter((sem) => sem && !sem.toLowerCase().includes('summer'))
    )
  );

  return jsonResponse({
    data: {
      department: deptRow || {
        department_id: deptId,
        department_name:
          profile?.departments?.department_name ||
          'School of Information Technology',
        department_code: profile?.departments?.department_code || 'SIT',
      },
      availableSchoolYears,
      availableSemesters,
      kpis: {
        active_officers: activeOfficers,
        student_orgs_count: 1,
        department_events: termEvents.length,
        completed_events: completedEvents,
        upcoming_events: upcomingEventsCount,
        evaluation_response_pct: evaluationResponsePct,
        responses_count: responsesCount,
        participants_count: participantsCount,
        certificates_distributed: certificatesDistributed,
        certificates_completed_events: completedEvents,
      },
      upcoming_events: upcomingEvents,
      evaluation_snapshot: {
        average_rating: averageRating,
        response_rate_pct: evaluationResponsePct,
        responses_count: responsesCount,
        participants_count: participantsCount,
      },
      recent_audit_logs: filteredAuditRows,
      scoped_records_count:
        termEvents.length + certificatesDistributed + filteredAuditRows.length,
    },
  });
}

  // Loads department user/officer accounts for Adviser Officer Access Management
if (action === 'getAdviserOfficerDirectory') {
  const scope = resolveAdviserDepartmentScope(profile, payload);
  if (!scope.ok) return scope.response;
  const targetDeptId = scope.deptId;

  const deriveSchoolYearFromDate = (dateVal) => {
    if (!dateVal) return '';
    const isoMatch = String(dateVal).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      const year = Number(isoMatch[1]);
      const month = Number(isoMatch[2]);
      return month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
    }
    const dt = new Date(dateVal);
    if (Number.isNaN(dt.getTime())) return '';
    const year = dt.getFullYear();
    const month = dt.getMonth() + 1;
    return month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
  };

  const [
    { data: rows, error: usersErr },
    { data: activeYearRow },
    { data: rawAuditRows, error: auditErr },
  ] = await Promise.all([
    dbClient
      .from('users')
      .select(
        `
        user_id,
        dwcc_id_number,
        fullname,
        email,
        department_id,
        role_id,
        account_status,
        created_at,
        roles:role_id (
          role_id,
          role_name
        )
        `
      )
      .eq('department_id', targetDeptId)
      .order('created_at', { ascending: false }),
    dbClient
      .from('academic_years')
      .select('school_year')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle(),
    dbClient
      .from('audit_logs')
      .select('log_id, user_id, action_performed, logged_at')
      .ilike('action_performed', 'ADVISER_OFFICER_ACCESS_UPDATED|%')
      .order('logged_at', { ascending: false }),
  ]);

  if (usersErr) {
    return jsonResponse(
      { error: `Failed to load officer directory: ${usersErr.message}` },
      500
    );
  }

  const deptUserIds = new Set((rows || []).map((u) => Number(u.user_id)));
  const offboardDatesByUserId = new Map();
  const auditLogs = [];

  if (!auditErr && Array.isArray(rawAuditRows)) {
    rawAuditRows.forEach((log) => {
      const rawAction = String(log?.action_performed || '').trim();
      const parts = rawAction.split('|');
      const targetUserId = Number(parts[1] || 0);
      if (!targetUserId || !deptUserIds.has(targetUserId)) return;

      const updatedStatus = String(parts[3] || '').trim();
      const existingDates = offboardDatesByUserId.get(targetUserId) || {};

      if (updatedStatus === 'Closed' && !existingDates.closed_at) {
        existingDates.closed_at = log.logged_at;
      } else if (updatedStatus === 'Inactive' && !existingDates.inactivated_at) {
        existingDates.inactivated_at = log.logged_at;
      }
      offboardDatesByUserId.set(targetUserId, existingDates);

      let readableAction = rawAction;
      if (updatedStatus === 'Active') {
        readableAction = 'Authorized Department Officer account (role_id: 2)';
      } else if (updatedStatus === 'Inactive') {
        readableAction = 'Inactivated outgoing Department Officer account (handover)';
      } else if (updatedStatus === 'Closed') {
        readableAction = 'Closed Department Officer account and released institutional email';
      } else if (updatedStatus === 'Pending') {
        readableAction = 'Set Department Officer account status to Pending';
      }

      auditLogs.push({
        log_id: log.log_id,
        user_id: targetUserId,
        actor_user_id: log.user_id,
        action_performed: readableAction,
        raw_action: rawAction,
        logged_at: log.logged_at,
      });
    });
  }

  const members = (rows || []).map((u) => {
    const roleObj = Array.isArray(u?.roles) ? u.roles[0] : u?.roles;
    const resolvedRoleId = Number(u?.role_id || roleObj?.role_id || 0);
    const resolvedRoleName = roleObj?.role_name || 'Student';
    const computedFullname =
      String(u?.fullname || '').trim() || 'Unnamed User';
    const normalizedStatus =
      String(u?.account_status || 'Pending').trim() || 'Pending';
    const offboardInfo = offboardDatesByUserId.get(Number(u.user_id)) || {};

    return {
      user_id: u.user_id,
      dwcc_id_number: u.dwcc_id_number || '',
      fullname: computedFullname,
      email: u.email || '',
      department_id: u.department_id,
      role_id: resolvedRoleId,
      role_name: resolvedRoleName,
      school_year:
        deriveSchoolYearFromDate(u.created_at) ||
        activeYearRow?.school_year ||
        '',
      account_status: normalizedStatus,
      is_active: normalizedStatus === 'Active',
      is_inactive: normalizedStatus === 'Inactive',
      is_closed: normalizedStatus === 'Closed',
      created_at: u.created_at,
      inactivated_at: offboardInfo.inactivated_at || null,
      closed_at: offboardInfo.closed_at || null,
    };
  });

  return jsonResponse({
    data: {
      members,
      auditLogs,
      activeSchoolYear: activeYearRow?.school_year || '',
    },
  });
}

// Activates, inactivates, or closes an officer account within the Adviser's department
if (action === 'updateAdviserOfficerAccess') {
  if (!hasAllowedRole(profile, ['adviser'])) {
    return jsonResponse(
      { error: 'Forbidden: Department Adviser access required.' },
      403
    );
  }

  const scope = resolveAdviserDepartmentScope(profile, payload);
  if (!scope.ok) return scope.response;
  const targetDeptId = scope.deptId;

  const targetUserId = Number(payload?.user_id ?? payload?.userId ?? 0);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return jsonResponse({ error: 'Target user_id is required.' }, 400);
  }

  const normalizedStatus = String(
    payload?.account_status ??
      payload?.accountStatus ??
      (payload?.grantAccess === false ? 'Inactive' : 'Active')
  ).trim();

  const allowedStatuses = new Set(['Active', 'Inactive', 'Closed', 'Pending']);
  if (!allowedStatuses.has(normalizedStatus)) {
    return jsonResponse(
      {
        error:
          'Invalid account_status. Must be Active, Inactive, Closed, or Pending.',
      },
      400
    );
  }

  // Verify target user belongs to the Adviser's department and is not an Adviser/Admin/ISSO
  const { data: targetUser, error: fetchErr } = await dbClient
    .from('users')
    .select(
      `
      user_id,
      dwcc_id_number,
      fullname,
      email,
      auth_user_id,
      department_id,
      role_id,
      account_status,
      roles:role_id ( role_id, role_name )
      `
    )
    .eq('user_id', targetUserId)
    .eq('department_id', targetDeptId)
    .maybeSingle();

  if (fetchErr || !targetUser) {
    return jsonResponse(
      { error: 'Officer account not found in your department.' },
      404
    );
  }

  const roleObj = Array.isArray(targetUser.roles)
    ? targetUser.roles[0]
    : targetUser.roles;
  const roleLower = String(roleObj?.role_name || '').toLowerCase();
  if (
    roleLower.includes('adviser') ||
    roleLower.includes('admin') ||
    roleLower.includes('isso')
  ) {
    return jsonResponse(
      { error: 'Forbidden: Cannot modify staff or adviser accounts.' },
      403
    );
  }

  const isClosingAccount = normalizedStatus === 'Closed';
  const originalEmail = targetUser.email;

  const updateFields = {
    account_status: normalizedStatus,
  };

  // Unlink auth_user_id and archive/release the email on the closed row so it can be reused
  if (isClosingAccount) {
    updateFields.auth_user_id = null;
    if (originalEmail && !originalEmail.startsWith('closed_')) {
      updateFields.email = `closed_${targetUserId}_${Date.now()}_${originalEmail}`;
    }
  }

  const { data: updatedUser, error: updateErr } = await dbClient
    .from('users')
    .update(updateFields)
    .eq('user_id', targetUserId)
    .eq('department_id', targetDeptId)
    .select(
      'user_id, dwcc_id_number, fullname, email, auth_user_id, department_id, role_id, account_status'
    )
    .single();

  if (updateErr) {
    return jsonResponse(
      { error: `Failed to update officer access: ${updateErr.message}` },
      500
    );
  }

  const actorUserId = Number.isInteger(Number(profile?.user_id))
    ? Number(profile.user_id)
    : null;

  await dbClient.from('audit_logs').insert({
    user_id: actorUserId,
    action_performed:
      `ADVISER_OFFICER_ACCESS_UPDATED|${targetUserId}|${targetUser.dwcc_id_number}|${normalizedStatus}|${originalEmail || 'no-email'}`.slice(
        0,
        255
      ),
    logged_at: new Date().toISOString(),
  });

  return jsonResponse({ data: updatedUser });
}

  // Creates a new Department Officer account scoped to the Adviser's department
if (action === 'createAdviserOfficerAccount') {
  if (!hasAllowedRole(profile, ['adviser'])) {
    return jsonResponse(
      { error: 'Forbidden: Department Adviser access required.' },
      403
    );
  }

  const adviserDeptId = Number(profile?.department_id || 0);
  if (!adviserDeptId) {
    return jsonResponse(
      { error: 'Adviser department is not assigned.' },
      400
    );
  }

  const dwccIdNumber = String(
    payload?.dwcc_id_number ?? payload?.dwccId ?? ''
  ).trim();
  const fullname = String(
    payload?.fullname ?? payload?.position ?? ''
  ).trim();
  const email = String(payload?.email || '').trim().toLowerCase();
  const password = String(payload?.password || '').trim();
  const rawStatus = String(payload?.account_status || 'Active').trim();
  const allowedStatuses = new Set(['Active', 'Inactive', 'Pending', 'Closed']);
  const accountStatus = allowedStatuses.has(rawStatus)
    ? rawStatus
    : 'Active';
  const rfidTagUid = String(payload?.rfid_tag_uid || '').trim() || null;

  // Resolve school_year from payload or active academic year
  let schoolYear = String(payload?.school_year ?? payload?.schoolYear ?? '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();

  if (!schoolYear) {
    const { data: activeAy, error: ayErr } = await dbClient
      .from('academic_years')
      .select('school_year')
      .eq('is_active', true)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (ayErr) {
      return jsonResponse({ error: ayErr.message }, 500);
    }
    schoolYear = String(activeAy?.school_year || '')
      .replace(/\s*[–—-]\s*/g, '-')
      .trim();
  }

  if (!schoolYear) {
    return jsonResponse(
      {
        error:
          'Academic year is required or an active academic year must be configured before creating an officer account.',
      },
      400
    );
  }

  let roleId = payload?.role_id ? Number(payload.role_id) : null;
  if (!roleId) {
    const { data: officerRole } = await dbClient
      .from('roles')
      .select('role_id')
      .ilike('role_name', '%officer%')
      .order('role_id', { ascending: true })
      .limit(1)
      .maybeSingle();
    roleId = officerRole?.role_id ? Number(officerRole.role_id) : null;
  }

  if (!dwccIdNumber || !fullname || !email || !roleId) {
    return jsonResponse(
      { error: 'DWCC ID, full name, email, and officer role are required.' },
      400
    );
  }

  if (!password || password.length < 6) {
    return jsonResponse(
      { error: 'An initial password of at least 6 characters is required.' },
      400
    );
  }

  // 0. Enforce single Active officer account per department and academic year
  if (accountStatus === 'Active') {
    const { data: existingTermOfficer, error: termOfficerErr } = await dbClient
      .from('users')
      .select('user_id, fullname, account_status')
      .eq('department_id', adviserDeptId)
      .eq('role_id', roleId)
      .eq('school_year', schoolYear)
      .eq('account_status', 'Active')
      .limit(1)
      .maybeSingle();

    if (termOfficerErr) {
      return jsonResponse({ error: termOfficerErr.message }, 500);
    }

    if (existingTermOfficer) {
      return jsonResponse(
        {
          error: `An Active officer account (${existingTermOfficer.fullname}) already exists for your department in AY ${schoolYear}. Close or inactivate it before creating a new one.`,
        },
        400
      );
    }
  }

  // 1. Prevent hijacking an Active public.users account using the same email
  const { data: existingUsersWithEmail } = await dbClient
    .from('users')
    .select('user_id, auth_user_id, account_status')
    .ilike('email', email);

  const activeEmailOwner = (existingUsersWithEmail || []).find(
    (u) => String(u.account_status || '').trim().toLowerCase() === 'active'
  );
  if (activeEmailOwner) {
    return jsonResponse(
      {
        error:
          'An Active account is already using this email. Inactivate or close the outgoing officer account first before reusing the email.',
      },
      400
    );
  }

  // 2. Create Auth user or reuse existing Auth user if email belongs to a non-Active account
  let authUserId = null;
  let createdNewAuthUser = false;

  const { data: authCreated, error: authErr } =
    await dbClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        fullname,
        dwcc_id_number: dwccIdNumber,
        school_year: schoolYear,
      },
    });

  if (!authErr && authCreated?.user?.id) {
    authUserId = authCreated.user.id;
    createdNewAuthUser = true;
  } else {
    const errMsg = String(authErr?.message || '').toLowerCase();
    const isAlreadyRegistered =
      errMsg.includes('already') ||
      errMsg.includes('registered') ||
      errMsg.includes('exists');

    if (!isAlreadyRegistered) {
      return jsonResponse(
        { error: authErr?.message || 'Failed to create auth account.' },
        400
      );
    }

    const existingAuthId =
      (existingUsersWithEmail || []).find((u) => u.auth_user_id)
        ?.auth_user_id ||
      (typeof findAuthUserIdByEmail === 'function'
        ? await findAuthUserIdByEmail(dbClient, email)
        : null);

    if (!existingAuthId) {
      return jsonResponse(
        {
          error:
            'Email already exists in Auth but could not be resolved for handover.',
        },
        400
      );
    }

    const { error: updateAuthErr } =
      await dbClient.auth.admin.updateUserById(existingAuthId, {
        password,
        email_confirm: true,
        user_metadata: {
          fullname,
          dwcc_id_number: dwccIdNumber,
          school_year: schoolYear,
        },
      });

    if (updateAuthErr) {
      return jsonResponse(
        {
          error: `Failed to update existing auth login: ${updateAuthErr.message}`,
        },
        400
      );
    }

    authUserId = existingAuthId;
  }

  const nowIso = new Date().toISOString();
  const inactivatedAt = accountStatus === 'Inactive' ? nowIso : null;
  const closedAt = accountStatus === 'Closed' ? nowIso : null;

  // 3. Insert new officer profile row in public.users with assigned school_year
  const { data: createdUser, error: insertErr } = await dbClient
    .from('users')
    .insert({
      auth_user_id: authUserId,
      dwcc_id_number: dwccIdNumber,
      fullname,
      email,
      role_id: roleId,
      department_id: adviserDeptId,
      school_year: schoolYear,
      account_status: accountStatus,
      rfid_tag_uid: rfidTagUid,
      inactivated_at: inactivatedAt,
      closed_at: closedAt,
    })
    .select(
      'user_id, auth_user_id, dwcc_id_number, fullname, email, department_id, school_year, role_id, account_status, rfid_tag_uid, created_at, inactivated_at, closed_at'
    )
    .single();

  if (insertErr) {
    if (createdNewAuthUser && authUserId) {
      await dbClient.auth.admin.deleteUser(authUserId).catch(() => {});
    }
    return jsonResponse({ error: insertErr.message }, 400);
  }

  const actorUserId = Number.isInteger(Number(profile?.user_id))
    ? Number(profile.user_id)
    : null;

  await dbClient.from('audit_logs').insert({
    user_id: actorUserId,
    action_performed:
      `ADVISER_OFFICER_CREATED|${createdUser.user_id}|${dwccIdNumber}|${schoolYear}|${accountStatus}`.slice(
        0,
        255
      ),
    logged_at: nowIso,
  });

  return jsonResponse({
    data: {
      ...createdUser,
      temporary_password: password,
    },
  });
}

  // Loads full department event details, clearances, registrations, attendance, evaluations, and certificates for Department Adviser monitoring
if (action === 'getAdviserDepartmentEvents') {
  const scope = resolveAdviserDepartmentScope(profile, payload);
  if (!scope.ok) return scope.response;
  const deptId = scope.deptId;

  const [
    { data: departmentRow, error: deptErr },
    { data: eventsData, error: eventsErr },
    { data: workflowLogs, error: logsErr },
    { data: academicYearsData, error: ayErr },
  ] = await Promise.all([
    dbClient
      .from('departments')
      .select(
        'department_id, department_code, department_name, max_year_level, created_at'
      )
      .eq('department_id', deptId)
      .maybeSingle(),
    dbClient
      .from('events')
      .select(
        `
        event_id,
        title,
        description,
        organizing_department_id,
        created_by_officer_id,
        template_id,
        audience_scope,
        requirement_type,
        required_year_level,
        max_registration_limit,
        registration_deadline,
        event_status,
        evaluation_unlocked,
        created_at,
        school_year,
        semester,
        modality,
        registration_status,
        departments:organizing_department_id (
          department_id,
          department_code,
          department_name,
          max_year_level
        ),
        creator:created_by_officer_id (
          user_id,
          dwcc_id_number,
          fullname,
          email
        ),
        evaluation_templates:template_id (
          template_id,
          template_name,
          instructions,
          evaluation_questions (
            question_id,
            template_id,
            question_text,
            question_type,
            is_required
          )
        ),
        facility_clearances (
          clearance_id,
          venue_id,
          event_date,
          start_time,
          end_time,
          clearance_status,
          created_at,
          venues (
            venue_id,
            venue_name,
            max_capacity
          ),
          reviewer:reviewed_by_admin_id (
            user_id,
            fullname,
            email
          )
        ),
        event_registrations (
          registration_id,
          student_id,
          registration_status,
          registration_timestamp
        ),
        attendance_logs (
          attendance_id,
          student_id,
          participant_type,
          check_in_timestamp
        ),
        evaluation_responses (
          response_id,
          student_id,
          question_id,
          answer_text,
          submitted_at
        ),
        issued_certificates (
          certificate_id,
          certificate_code,
          student_id,
          issued_student_fullname,
          pdf_file_path,
          email_dispatch_status,
          issued_at
        )
        `
      )
      .eq('organizing_department_id', deptId)
      .order('created_at', { ascending: false }),
    dbClient
      .from('audit_logs')
      .select('log_id, user_id, action_performed, logged_at')
      .or(
        'action_performed.ilike.EVENT_PUBLISHED|%,action_performed.ilike.EVENT_APPROVED|%,action_performed.ilike.EVENT_REJECTED|%,action_performed.ilike.EVENT_PROPOSAL_REJECTED|%,action_performed.ilike.EVENT_CANCELLED_BY_DEPT|%,action_performed.ilike.EVENT_COMPLETED|%'
      )
      .order('logged_at', { ascending: false }),
    dbClient
      .from('academic_years')
      .select(
        'academic_year_id, school_year, active_semester, is_active, created_at'
      )
      .order('school_year', { ascending: false }),
  ]);

  if (deptErr || eventsErr || logsErr || ayErr) {
    return jsonResponse(
      {
        error:
          deptErr?.message ||
          eventsErr?.message ||
          logsErr?.message ||
          ayErr?.message ||
          'Failed to load department events.',
      },
      500
    );
  }

  const parseRating = (r) => {
    const raw = String(r?.answer_text ?? '').trim();
    const match = raw.match(/^([1-5])(?:\b|\s|-|$)/);
    if (match) return Number(match[1]);

    const lower = raw.toLowerCase();
    if (lower === 'strongly agree' || lower === 'excellent') return 5;
    if (lower === 'agree' || lower === 'very satisfactory') return 4;
    if (lower === 'neutral' || lower === 'satisfactory') return 3;
    if (lower === 'disagree' || lower === 'fair') return 2;
    if (lower === 'strongly disagree' || lower === 'poor') return 1;
    return NaN;
  };

  // Enrich each event with derived operational metrics & workflow audit trail
  const logsList = workflowLogs ?? [];
  const enrichedEvents = (eventsData ?? []).map((ev) => {
    const clearances = Array.isArray(ev.facility_clearances)
      ? [...ev.facility_clearances].sort(
          (a, b) => Number(b.clearance_id || 0) - Number(a.clearance_id || 0)
        )
      : [];

    const activeClearances = clearances.filter(
      (c) =>
        String(c?.clearance_status || '').trim().toLowerCase() !== 'superseded'
    );

    const activeClearance =
      activeClearances.find((c) => c.clearance_status === 'Approved') ||
      activeClearances.find((c) => c.clearance_status === 'Pending') ||
      activeClearances[0] ||
      clearances[0] ||
      null;

    const modality = String(ev.modality || '').trim();
    const isOnline =
      modality.toLowerCase() === 'online' ||
      modality.toLowerCase().includes('online') ||
      modality.toLowerCase().includes('virtual');

    const venueObj = Array.isArray(activeClearance?.venues)
      ? activeClearance.venues[0]
      : activeClearance?.venues;

    const resolvedEventDate =
      activeClearance?.event_date ||
      ev.registration_deadline ||
      ev.created_at ||
      null;

    const resolvedVenueName = isOnline
      ? 'Online'
      : venueObj?.venue_name || 'TBA';

    const requirementType = String(ev.requirement_type || 'Optional').trim();
    const requiredYearLevel =
      ev.required_year_level != null && ev.required_year_level !== ''
        ? Number(ev.required_year_level)
        : null;

    const registrations = Array.isArray(ev.event_registrations)
      ? ev.event_registrations
      : [];
    const activeRegistrations = registrations.filter(
      (r) =>
        !['cancelled', 'payment rejected'].includes(
          String(r.registration_status || '').trim().toLowerCase()
        )
    );
    const regStudentIds = new Set(
      activeRegistrations
        .map((r) => (r.student_id != null ? String(r.student_id) : ''))
        .filter(Boolean)
    );

    const attendance = Array.isArray(ev.attendance_logs)
      ? ev.attendance_logs
      : [];
    let preRegisteredCheckedIn = 0;
    let walkInCheckedIn = 0;
    attendance.forEach((a) => {
      const pType = String(a.participant_type || '')
        .trim()
        .toLowerCase();
      const stuKey = a.student_id != null ? String(a.student_id) : '';
      if (
        pType === 'walk-in attendee' ||
        (pType.includes('walk') && !regStudentIds.has(stuKey))
      ) {
        walkInCheckedIn += 1;
      } else {
        preRegisteredCheckedIn += 1;
      }
    });

    const templateObj = Array.isArray(ev.evaluation_templates)
      ? ev.evaluation_templates[0]
      : ev.evaluation_templates;
    const rawQuestions = Array.isArray(templateObj?.evaluation_questions)
      ? [...templateObj.evaluation_questions].sort(
          (a, b) => Number(a.question_id || 0) - Number(b.question_id || 0)
        )
      : [];

    const evalResponses = Array.isArray(ev.evaluation_responses)
      ? ev.evaluation_responses
      : [];

    const questionsWithStats = rawQuestions.map((q) => {
      const qResps = evalResponses.filter(
        (r) => Number(r.question_id) === Number(q.question_id)
      );
      const qType = q.question_type || 'Likert Scale';

      let meanScore = 0;
      let summaryResult = 'No responses yet';

      if (qType === 'Likert Scale') {
        const qRatings = qResps
          .map(parseRating)
          .filter((n) => !Number.isNaN(n));
        if (qRatings.length > 0) {
          meanScore = Number(
            (qRatings.reduce((acc, n) => acc + n, 0) / qRatings.length).toFixed(2)
          );
          summaryResult = `${meanScore.toFixed(2)} / 5.00`;
        }
      } else if (qType === 'Multiple Choice' && qResps.length > 0) {
        const counts = new Map();
        qResps.forEach((r) => {
          const ans = String(r.answer_text || '').trim();
          if (ans) counts.set(ans, (counts.get(ans) || 0) + 1);
        });
        const ranked = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
        if (ranked.length > 0) {
          summaryResult = ranked
            .slice(0, 3)
            .map(
              ([ans, cnt]) =>
                `${ans} (${Math.round((cnt / qResps.length) * 100)}%)`
            )
            .join(', ');
        }
      } else if (qType === 'Open Text' && qResps.length > 0) {
        const latestText = [...qResps]
          .sort(
            (a, b) =>
              new Date(b.submitted_at || 0).getTime() -
              new Date(a.submitted_at || 0).getTime()
          )
          .map((r) => String(r.answer_text || '').trim())
          .find(Boolean);
        if (latestText) {
          summaryResult =
            latestText.length > 110
              ? `"${latestText.slice(0, 107)}..."`
              : `"${latestText}"`;
        }
      }

      return {
        ...q,
        responses_count: qResps.length,
        average_score: meanScore,
        summary_result: summaryResult,
      };
    });

    const likertQuestionMeans = questionsWithStats
      .filter((q) => q.question_type === 'Likert Scale' && q.average_score > 0)
      .map((q) => q.average_score);

    const averageRating =
      likertQuestionMeans.length > 0
        ? Number(
            (
              likertQuestionMeans.reduce((acc, n) => acc + n, 0) /
              likertQuestionMeans.length
            ).toFixed(2)
          )
        : 0;

    const uniqueEvaluators = new Set(
      evalResponses.map((r) => r.student_id).filter(Boolean)
    ).size;

    const certificates = Array.isArray(ev.issued_certificates)
      ? ev.issued_certificates
      : [];
    const sentCertificates = certificates.filter((c) => {
      const st = String(c.email_dispatch_status || '')
        .trim()
        .toLowerCase();
      return st === 'sent' || st === 'delivered';
    }).length;

    const eventAuditTrail = logsList.filter(
      (log) =>
        String(log.action_performed || '').includes(`|${ev.event_id}|`) ||
        String(log.action_performed || '').endsWith(`|${ev.event_id}`)
    );

    const isPublished =
      String(ev.event_status || '').toLowerCase() === 'published' ||
      eventAuditTrail.some((l) =>
        String(l.action_performed || '').startsWith('EVENT_PUBLISHED|')
      );

    return {
      ...ev,
      requirement_type: requirementType,
      required_year_level: requiredYearLevel,
      template_name: templateObj?.template_name || 'No Template Linked',
      modality: modality || (isOnline ? 'Online' : 'Campus Facility'),
      event_date: resolvedEventDate,
      start_time: activeClearance?.start_time || null,
      end_time: activeClearance?.end_time || null,
      venue_name: resolvedVenueName,
      clearance_status: activeClearance?.clearance_status || null,
      active_clearance: activeClearance,
      questions: questionsWithStats,
      attendees_count: attendance.length,
      respondents_count: uniqueEvaluators,
      average_rating: averageRating,
      metrics: {
        registered_count: activeRegistrations.length,
        attendance_count: attendance.length,
        pre_registered_checked_in: preRegisteredCheckedIn,
        walk_in_checked_in: walkInCheckedIn,
        unique_evaluators_count: uniqueEvaluators,
        certificates_issued_count: certificates.length,
        certificates_sent_count: sentCertificates,
        is_published: isPublished,
      },
      audit_trail: eventAuditTrail,
    };
  });

  const activeAY =
    (academicYearsData ?? []).find((row) => row.is_active) ||
    (academicYearsData ?? [])[0] ||
    null;

  const schoolYears = Array.from(
    new Set(
      (academicYearsData ?? [])
        .map((r) => String(r.school_year || '').trim())
        .filter(Boolean)
    )
  );

  // Exclude Summer — only 1st Semester and 2nd Semester are valid event terms
  const semesters = ['1st Semester', '2nd Semester'];

  return jsonResponse({
    data: {
      department: departmentRow || null,
      events: enrichedEvents,
      activeSchoolYear: activeAY?.school_year || '',
      activeSemester:
        activeAY?.active_semester &&
        !String(activeAY.active_semester).toLowerCase().includes('summer')
          ? activeAY.active_semester
          : '1st Semester',
      availableSchoolYears: schoolYears,
      availableSemesters: semesters,
    },
  });
}

  // Loads department post-event evaluation analytics & anonymous comments for Department Adviser
if (action === 'getAdviserDepartmentEvaluations') {
  if (!dbClient) {
    return jsonResponse(
      { error: 'Database client is not configured.' },
      500
    );
  }

  const scope = resolveAdviserDepartmentScope(profile, payload);
  if (!scope.ok) return scope.response;
  const deptId = Number(scope.deptId);

  const requestedSchoolYear = normalizeSchoolYear(
    payload?.school_year ?? payload?.schoolYear ?? ''
  );
  const rawSem = String(payload?.semester ?? '').trim();
  const requestedSemester = rawSem.toLowerCase().includes('summer')
    ? ''
    : rawSem;
  const requestedEventId = String(
    payload?.event_id ?? payload?.eventId ?? ''
  ).trim();
  const ratingFilter = String(
    payload?.rating_filter ?? payload?.ratingFilter ?? 'all'
  ).trim();

  const deriveSchoolYearFromDate = (dateVal) => {
    if (!dateVal) return '';
    const isoMatch = String(dateVal).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      const year = Number(isoMatch[1]);
      const month = Number(isoMatch[2]);
      return month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
    }
    const dt = new Date(dateVal);
    if (Number.isNaN(dt.getTime())) return '';
    const year = dt.getFullYear();
    const month = dt.getMonth() + 1;
    return month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
  };

  const deriveSemesterFromDate = (dateVal) => {
    if (!dateVal) return '';
    const isoMatch = String(dateVal).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      const month = Number(isoMatch[2]);
      if (month >= 8 && month <= 12) return '1st Semester';
      if (month >= 1 && month <= 5) return '2nd Semester';
      return '';
    }
    const dt = new Date(dateVal);
    if (Number.isNaN(dt.getTime())) return '';
    const month = dt.getMonth() + 1;
    if (month >= 8 && month <= 12) return '1st Semester';
    if (month >= 1 && month <= 5) return '2nd Semester';
    return '';
  };

  const resolveEventSchedule = (ev) => {
    const clearances = (
      Array.isArray(ev?.facility_clearances) ? ev.facility_clearances : []
    ).sort((a, b) => Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0));

    const activeClearances = clearances.filter(
      (c) =>
        String(c?.clearance_status || '').trim().toLowerCase() !== 'superseded'
    );

    const activeClearance =
      activeClearances.find(
        (c) =>
          String(c?.clearance_status || '').trim().toLowerCase() === 'approved'
      ) ||
      activeClearances[0] ||
      clearances[0] ||
      null;

    const modality = String(ev?.modality || '').trim();
    const isOnline =
      modality.toLowerCase() === 'online' ||
      modality.toLowerCase().includes('online') ||
      modality.toLowerCase().includes('virtual');

    const venueObj = Array.isArray(activeClearance?.venues)
      ? activeClearance.venues[0]
      : activeClearance?.venues;

    const eventDate =
      activeClearance?.event_date ||
      ev?.registration_deadline ||
      ev?.created_at ||
      null;

    const venueName = isOnline
      ? 'Online'
      : venueObj?.venue_name || 'TBA';

    return {
      modality: modality || (isOnline ? 'Online' : 'Campus Facility'),
      isOnline,
      activeClearance,
      eventDate,
      venueName,
    };
  };

  const [
    { data: departmentRow, error: deptErr },
    { data: eventsData, error: eventsErr },
    { data: academicYearsData, error: ayErr },
  ] = await Promise.all([
    dbClient
      .from('departments')
      .select('department_id, department_code, department_name')
      .eq('department_id', deptId)
      .maybeSingle(),
    dbClient
      .from('events')
      .select(
        `
        event_id,
        title,
        description,
        organizing_department_id,
        template_id,
        audience_scope,
        registration_deadline,
        event_status,
        evaluation_unlocked,
        created_at,
        school_year,
        semester,
        modality,
        registration_status,
        facility_clearances (
          clearance_id,
          event_date,
          start_time,
          end_time,
          clearance_status,
          venues ( venue_name )
        ),
        event_registrations (
          registration_id,
          registration_status
        ),
        attendance_logs (
          attendance_id,
          student_id
        )
        `
      )
      .eq('organizing_department_id', deptId)
      .neq('event_status', 'Cancelled')
      .order('created_at', { ascending: false }),
    dbClient
      .from('academic_years')
      .select('school_year, active_semester, is_active')
      .order('school_year', { ascending: false }),
  ]);

  if (deptErr || eventsErr || ayErr) {
    return jsonResponse(
      {
        error:
          deptErr?.message ||
          eventsErr?.message ||
          ayErr?.message ||
          'Failed to load department evaluations.',
      },
      500
    );
  }

  const allEvents = (Array.isArray(eventsData) ? eventsData : []).filter(
    (ev) => !String(ev?.semester || '').toLowerCase().includes('summer')
  );

  const filteredTermEvents = allEvents.filter((ev) => {
    const { eventDate } = resolveEventSchedule(ev);
    const refDate = eventDate || ev?.created_at || '';

    if (requestedSchoolYear) {
      const evSY =
        normalizeSchoolYear(ev?.school_year || '') ||
        deriveSchoolYearFromDate(refDate);
      if (evSY && evSY !== requestedSchoolYear) {
        return false;
      }
    }

    if (requestedSemester) {
      const evSem =
        String(ev?.semester || '').trim() || deriveSemesterFromDate(refDate);
      if (
        evSem &&
        evSem.toLowerCase() !== requestedSemester.toLowerCase()
      ) {
        return false;
      }
    }

    return true;
  });

  const termEvents =
    filteredTermEvents.length > 0 || (!requestedSchoolYear && !requestedSemester)
      ? filteredTermEvents
      : allEvents;

  const termEventIds = termEvents.map((e) => e.event_id).filter(Boolean);
  const templateIds = Array.from(
    new Set(termEvents.map((e) => e.template_id).filter(Boolean))
  );

  let templates = [];
  let questions = [];
  let responses = [];

  if (termEventIds.length > 0) {
    const [
      { data: tplRows, error: tplErr },
      { data: qRows, error: qErr },
      { data: respRows, error: respErr },
    ] = await Promise.all([
      templateIds.length > 0
        ? dbClient
            .from('evaluation_templates')
            .select('template_id, template_name, instructions')
            .in('template_id', templateIds)
        : Promise.resolve({ data: [], error: null }),
      templateIds.length > 0
        ? dbClient
            .from('evaluation_questions')
            .select(
              'question_id, template_id, question_text, question_type, is_required'
            )
            .in('template_id', templateIds)
            .order('question_id', { ascending: true })
        : Promise.resolve({ data: [], error: null }),
      dbClient
        .from('evaluation_responses')
        .select(
          `
          response_id,
          event_id,
          student_id,
          question_id,
          answer_text,
          submitted_at,
          users:student_id (
            user_id,
            fullname,
            dwcc_id_number
          )
          `
        )
        .in('event_id', termEventIds)
        .order('submitted_at', { ascending: false }),
    ]);

    if (tplErr || qErr || respErr) {
      return jsonResponse(
        {
          error:
            tplErr?.message ||
            qErr?.message ||
            respErr?.message ||
            'Failed to load evaluation responses.',
        },
        500
      );
    }

    templates = tplRows ?? [];
    questions = qRows ?? [];
    responses = respRows ?? [];
  }

  const templateMap = new Map(
    templates.map((t) => [Number(t.template_id), t])
  );
  const questionMap = new Map(
    questions.map((q) => [Number(q.question_id), q])
  );

  const parseLikertScore = (rawAns) => {
    const raw = String(rawAns ?? '').trim();
    const match = raw.match(/^([1-5])(?:\b|\s|-|$)/);
    if (match) return Number(match[1]);

    const lower = raw.toLowerCase();
    if (lower === 'strongly agree' || lower === 'excellent') return 5;
    if (lower === 'agree' || lower === 'very satisfactory') return 4;
    if (lower === 'neutral' || lower === 'satisfactory') return 3;
    if (lower === 'disagree' || lower === 'fair') return 2;
    if (lower === 'strongly disagree' || lower === 'poor') return 1;
    return NaN;
  };

  const eventSummaries = termEvents.map((ev) => {
    const evResponses = responses.filter(
      (r) => String(r.event_id) === String(ev.event_id)
    );
    const uniqueRespondents = new Set(
      evResponses.map((r) => r.student_id).filter(Boolean)
    ).size;

    const attendanceCount = Array.isArray(ev.attendance_logs)
      ? ev.attendance_logs.length
      : 0;
    const responseRatePct =
      attendanceCount > 0
        ? Math.min(100, Number(((uniqueRespondents / attendanceCount) * 100).toFixed(1)))
        : 0;

    const evQuestions = questions.filter(
      (q) => Number(q.template_id) === Number(ev.template_id)
    );

    const questionsWithStats = evQuestions.map((q) => {
      const qResps = evResponses.filter(
        (r) => Number(r.question_id) === Number(q.question_id)
      );
      const qType = q.question_type || 'Likert Scale';

      let meanScore = 0;
      let summaryResult = 'No responses yet';

      if (qType === 'Likert Scale') {
        const qRatings = qResps
          .map((r) => parseLikertScore(r.answer_text))
          .filter((n) => !Number.isNaN(n));
        if (qRatings.length > 0) {
          meanScore = Number(
            (qRatings.reduce((acc, n) => acc + n, 0) / qRatings.length).toFixed(2)
          );
          summaryResult = `${meanScore.toFixed(2)} / 5.00`;
        }
      } else if (qType === 'Multiple Choice' && qResps.length > 0) {
        const counts = new Map();
        qResps.forEach((r) => {
          const ans = String(r.answer_text || '').trim();
          if (ans) counts.set(ans, (counts.get(ans) || 0) + 1);
        });
        const ranked = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
        if (ranked.length > 0) {
          summaryResult = ranked
            .slice(0, 3)
            .map(
              ([ans, cnt]) =>
                `${ans} (${Math.round((cnt / qResps.length) * 100)}%)`
            )
            .join(', ');
        }
      } else if (qType === 'Open Text' && qResps.length > 0) {
        const latestText = [...qResps]
          .sort(
            (a, b) =>
              new Date(b.submitted_at || 0).getTime() -
              new Date(a.submitted_at || 0).getTime()
          )
          .map((r) => String(r.answer_text || '').trim())
          .find(Boolean);
        if (latestText) {
          summaryResult =
            latestText.length > 110
              ? `"${latestText.slice(0, 107)}..."`
              : `"${latestText}"`;
        }
      }

      return {
        ...q,
        responses_count: qResps.length,
        average_score: meanScore,
        summary_result: summaryResult,
      };
    });

    const likertQuestionMeans = questionsWithStats
      .filter((q) => q.question_type === 'Likert Scale' && q.average_score > 0)
      .map((q) => q.average_score);

    const numericRatingsCount = evResponses.filter((r) => {
      const q = questionMap.get(Number(r.question_id));
      const isLikert =
        !q || String(q.question_type || '').toLowerCase() === 'likert scale';
      return isLikert && !Number.isNaN(parseLikertScore(r.answer_text));
    }).length;

    const avgRating =
      likertQuestionMeans.length > 0
        ? Number(
            (
              likertQuestionMeans.reduce((acc, v) => acc + v, 0) /
              likertQuestionMeans.length
            ).toFixed(2)
          )
        : 0;

    const { modality, eventDate, venueName } = resolveEventSchedule(ev);
    const effectiveDate = eventDate || ev.created_at;

    const tpl = ev.template_id ? templateMap.get(Number(ev.template_id)) : null;

    const statusLower = String(ev.event_status || '')
      .trim()
      .toLowerCase();
    const isCompleted =
      Boolean(ev.evaluation_unlocked) ||
      statusLower === 'completed' ||
      statusLower.startsWith('completed');

    return {
      event_id: ev.event_id,
      title: ev.title,
      modality,
      audience_scope: ev.audience_scope || 'Department-Only',
      school_year:
        normalizeSchoolYear(ev.school_year || '') ||
        deriveSchoolYearFromDate(effectiveDate),
      semester:
        String(ev.semester || '').trim() ||
        deriveSemesterFromDate(effectiveDate),
      event_status: ev.event_status || 'Unpublished',
      status_label: isCompleted ? 'Completed' : ev.event_status || 'Unpublished',
      is_completed: isCompleted,
      template_id: ev.template_id,
      template_name: tpl?.template_name || 'No Template Linked',
      template_instructions: tpl?.instructions || '',
      evaluation_unlocked: Boolean(ev.evaluation_unlocked),
      event_date: effectiveDate,
      venue_name: venueName,
      attendance_count: attendanceCount,
      respondents_count: uniqueRespondents,
      response_rate_pct: responseRatePct,
      average_rating: avgRating,
      total_ratings_count: numericRatingsCount,
      questions: questionsWithStats,
    };
  });

  const completedList = eventSummaries.filter((e) => e.is_completed);
  const scopedEvents = requestedEventId
    ? eventSummaries.filter((e) => String(e.event_id) === requestedEventId)
    : completedList.length > 0
      ? [completedList[0]]
      : eventSummaries;

  const primarySelectedEvent =
    (requestedEventId &&
      eventSummaries.find((e) => String(e.event_id) === requestedEventId)) ||
    completedList[0] ||
    null;

  const scopedEventIds = new Set(scopedEvents.map((e) => String(e.event_id)));
  const scopedResponses = responses.filter((r) =>
    scopedEventIds.has(String(r.event_id))
  );

  const ratingCounts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let ratingSum = 0;
  let ratingTotal = 0;

  const questionStatsMap = new Map();
  const anonymousComments = [];
  const eventTitleMap = new Map(
    termEvents.map((e) => [String(e.event_id), e.title])
  );
  const studentEventRatings = new Map();
  const studentSubmissionsMap = new Map();
  const orderedQuestions = [];
  const seenQuestionIds = new Set();

  const scopedTemplateIds = new Set(
    scopedEvents.map((e) => Number(e.template_id)).filter(Boolean)
  );
  questions
    .filter(
      (q) =>
        scopedTemplateIds.size === 0 ||
        scopedTemplateIds.has(Number(q.template_id))
    )
    .forEach((q) => {
      const qId = Number(q.question_id);
      if (!seenQuestionIds.has(qId)) {
        seenQuestionIds.add(qId);
        orderedQuestions.push({
          question_id: qId,
          code: `Q${orderedQuestions.length + 1}`,
          question_text: q.question_text || `Question ${qId}`,
          statement: q.question_text || `Question ${qId}`,
          question_type: q.question_type || 'Likert Scale',
        });
      }
    });

  scopedResponses.forEach((r) => {
    const q = questionMap.get(Number(r.question_id));
    const qId = Number(r.question_id);
    if (q && !seenQuestionIds.has(qId)) {
      seenQuestionIds.add(qId);
      orderedQuestions.push({
        question_id: qId,
        code: `Q${orderedQuestions.length + 1}`,
        question_text: q.question_text || `Question ${qId}`,
        statement: q.question_text || `Question ${qId}`,
        question_type: q.question_type || 'Likert Scale',
      });
    }

    const qType = String(q?.question_type || '').trim();
    const rawAns = String(r.answer_text ?? '').trim();
    const parsedNum = parseLikertScore(rawAns);
    const isNumericLikert =
      (qType === 'Likert Scale' || (!qType && rawAns !== '')) &&
      !Number.isNaN(parsedNum);

    const userObj = Array.isArray(r.users) ? r.users[0] : r.users;
    const studentName = userObj?.fullname || 'Unknown Student';
    const dwccIdNumber = userObj?.dwcc_id_number || '';
    const submissionKey =
      r.student_id != null
        ? `${r.event_id}::stu-${r.student_id}`
        : `${r.event_id}::resp-${r.response_id}`;

    if (!studentSubmissionsMap.has(submissionKey)) {
      studentSubmissionsMap.set(submissionKey, {
        event_id: r.event_id,
        event_title: eventTitleMap.get(String(r.event_id)) || r.event_id,
        student_id: r.student_id ?? null,
        student_name: studentName,
        dwcc_id_number: dwccIdNumber,
        submitted_at: r.submitted_at || null,
        answers: {},
      });
    }

    const submission = studentSubmissionsMap.get(submissionKey);
    if (
      r.submitted_at &&
      (!submission.submitted_at ||
        new Date(r.submitted_at) > new Date(submission.submitted_at))
    ) {
      submission.submitted_at = r.submitted_at;
    }
    if (qId) {
      submission.answers[String(qId)] = rawAns;
    }

    if (isNumericLikert) {
      const rounded = Math.round(parsedNum);
      if (ratingCounts[rounded] !== undefined) {
        ratingCounts[rounded] += 1;
      }
      ratingSum += parsedNum;
      ratingTotal += 1;

      const key = `${r.event_id}::${r.student_id}`;
      const existing = studentEventRatings.get(key) || { sum: 0, count: 0 };
      existing.sum += parsedNum;
      existing.count += 1;
      studentEventRatings.set(key, existing);

      if (q) {
        const qStat = questionStatsMap.get(q.question_id) || {
          question_id: q.question_id,
          question_text: q.question_text,
          question_type: q.question_type,
          sum: 0,
          count: 0,
          distribution: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
        };
        qStat.sum += parsedNum;
        qStat.count += 1;
        if (qStat.distribution[rounded] !== undefined) {
          qStat.distribution[rounded] += 1;
        }
        questionStatsMap.set(q.question_id, qStat);
      }
    } else if (rawAns) {
      anonymousComments.push({
        response_id: r.response_id,
        event_id: r.event_id,
        event_title: eventTitleMap.get(String(r.event_id)) || r.event_id,
        question_id: r.question_id,
        question_text: q?.question_text || 'Participant Feedback',
        comment_text: rawAns,
        submitted_at: r.submitted_at,
        respondent_label: 'Anonymous Student',
        _studentKey: `${r.event_id}::${r.student_id}`,
      });
    }
  });

  const filteredComments = anonymousComments
    .map((c) => {
      const stRating = studentEventRatings.get(c._studentKey);
      const avg =
        stRating && stRating.count > 0
          ? Number((stRating.sum / stRating.count).toFixed(1))
          : null;
      const { _studentKey, ...cleanComment } = c;
      return {
        ...cleanComment,
        overall_rating: avg,
      };
    })
    .filter((c) => {
      if (ratingFilter === 'all' || !ratingFilter) return true;
      if (c.overall_rating === null) return false;
      const target = Number(ratingFilter);
      if (!Number.isFinite(target)) return true;
      return Math.round(c.overall_rating) === target;
    });

  const questionBreakdown = Array.from(questionStatsMap.values()).map(
    (qs, idx) => ({
      question_id: qs.question_id,
      code: `Q${idx + 1}`,
      question_text: qs.question_text,
      statement: qs.question_text,
      question_type: qs.question_type,
      responses_count: qs.count,
      responsesCount: qs.count,
      average_rating:
        qs.count > 0 ? Number((qs.sum / qs.count).toFixed(2)) : 0,
      average: qs.count > 0 ? Number((qs.sum / qs.count).toFixed(2)) : 0,
      distribution: qs.distribution,
    })
  );

  const formResponses = Array.from(studentSubmissionsMap.values()).sort(
    (a, b) =>
      new Date(a.submitted_at || 0).getTime() -
      new Date(b.submitted_at || 0).getTime()
  );

  const totalAttendance = scopedEvents.reduce(
    (sum, e) => sum + e.attendance_count,
    0
  );
  const totalRespondents = scopedEvents.reduce(
    (sum, e) => sum + e.respondents_count,
    0
  );
  const overallResponseRatePct =
    totalAttendance > 0
      ? Math.min(100, Math.round((totalRespondents / totalAttendance) * 100))
      : 0;
  const overallAverageRating =
    questionBreakdown.length > 0
      ? Number(
          (
            questionBreakdown.reduce((sum, q) => sum + q.average_rating, 0) /
            questionBreakdown.length
          ).toFixed(2)
        )
      : ratingTotal > 0
        ? Number((ratingSum / ratingTotal).toFixed(2))
        : 0;

  const activeAY =
    (academicYearsData ?? []).find((row) => Boolean(row.is_active)) ||
    (academicYearsData ?? [])[0] ||
    null;

  const schoolYears = Array.from(
    new Set(
      (academicYearsData ?? [])
        .map((r) => normalizeSchoolYear(r.school_year))
        .filter(Boolean)
    )
  );

  const semesters = ['1st Semester', '2nd Semester'];

  return jsonResponse({
    data: {
      department: departmentRow || null,
      completedEvents: completedList,
      selectedEvent: primarySelectedEvent,
      summary: {
        overallAverage: ratingTotal > 0 ? overallAverageRating : null,
        average_rating: overallAverageRating,
        totalResponses: totalRespondents,
        respondents_count: totalRespondents,
        allRatingsCount: ratingTotal,
        total_ratings_count: ratingTotal,
        eligibleParticipants: totalAttendance,
        attendance_count: totalAttendance,
        responseRate: overallResponseRatePct,
        response_rate_pct: overallResponseRatePct,
        evaluated_events_count: scopedEvents.filter(
          (e) => e.respondents_count > 0
        ).length,
        ratingDistribution: ratingCounts,
        rating_distribution: ratingCounts,
        latestSubmittedAt: scopedResponses[0]?.submitted_at || null,
      },
      events: eventSummaries,
      questionAverages: questionBreakdown,
      question_breakdown: questionBreakdown,
      comments: filteredComments,
      form_questions: orderedQuestions,
      form_responses: formResponses,
      activeSchoolYear: normalizeSchoolYear(activeAY?.school_year || ''),
      activeSemester:
        activeAY?.active_semester &&
        !String(activeAY.active_semester).toLowerCase().includes('summer')
          ? activeAY.active_semester
          : '1st Semester',
      availableSchoolYears: schoolYears,
      availableSemesters: semesters,
    },
  });
}

if (action === 'getAdviserDepartmentCertificates') {
  const scope = resolveAdviserDepartmentScope(profile, payload);
  if (!scope.ok) return scope.response;
  const deptId = scope.deptId;

  const requestedSchoolYear = normalizeSchoolYear(
    payload?.school_year ?? payload?.schoolYear ?? ''
  );
  const rawSem = String(payload?.semester ?? '').trim();
  const requestedSemester = rawSem.toLowerCase().includes('summer')
    ? ''
    : rawSem;
  const requestedEventId = String(
    payload?.event_id ?? payload?.eventId ?? ''
  ).trim();
  const statusFilter = String(
    payload?.status ??
      payload?.delivery_status ??
      payload?.email_dispatch_status ??
      'all'
  )
    .trim()
    .toLowerCase();
  const searchQuery = String(payload?.search ?? payload?.q ?? '')
    .trim()
    .toLowerCase();

  const deriveSchoolYearFromDate = (dateVal) => {
    if (!dateVal) return '';
    const isoMatch = String(dateVal).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      const year = Number(isoMatch[1]);
      const month = Number(isoMatch[2]);
      return month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
    }
    const dt = new Date(dateVal);
    if (Number.isNaN(dt.getTime())) return '';
    const year = dt.getFullYear();
    const month = dt.getMonth() + 1;
    return month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
  };

  const deriveSemesterFromDate = (dateVal) => {
    if (!dateVal) return '';
    const isoMatch = String(dateVal).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      const month = Number(isoMatch[2]);
      if (month >= 8 && month <= 12) return '1st Semester';
      if (month >= 1 && month <= 5) return '2nd Semester';
      return '';
    }
    const dt = new Date(dateVal);
    if (Number.isNaN(dt.getTime())) return '';
    const month = dt.getMonth() + 1;
    if (month >= 8 && month <= 12) return '1st Semester';
    if (month >= 1 && month <= 5) return '2nd Semester';
    return '';
  };

  const [
    { data: deptRow, error: deptErr },
    { data: deptEventsData, error: eventsErr },
    { data: academicYearsData, error: ayErr },
  ] = await Promise.all([
    dbClient
      .from('departments')
      .select('department_id, department_code, department_name')
      .eq('department_id', deptId)
      .maybeSingle(),
    dbClient
      .from('events')
      .select(
        `
        event_id,
        title,
        school_year,
        semester,
        registration_deadline,
        modality,
        organizing_department_id,
        event_status,
        evaluation_unlocked,
        created_at,
        facility_clearances (
          clearance_id,
          event_date,
          clearance_status,
          venues ( venue_name )
        )
        `
      )
      .eq('organizing_department_id', deptId)
      .order('created_at', { ascending: false }),
    dbClient
      .from('academic_years')
      .select('school_year, active_semester, is_active')
      .order('school_year', { ascending: false }),
  ]);

  if (deptErr || eventsErr || ayErr) {
    return jsonResponse(
      {
        error:
          deptErr?.message ||
          eventsErr?.message ||
          ayErr?.message ||
          'Failed to load department certificates.',
      },
      500
    );
  }

  const allDeptEvents = deptEventsData ?? [];

  // Filter department events by requested School Year and Semester (excluding Summer)
  const termEvents = allDeptEvents.filter((ev) => {
    const rawEventSem = String(ev.semester || '').trim();
    if (rawEventSem.toLowerCase().includes('summer')) return false;

    const clearances = Array.isArray(ev.facility_clearances)
      ? ev.facility_clearances
      : ev.facility_clearances
        ? [ev.facility_clearances]
        : [];
    const primaryFc =
      clearances.find(
        (c) =>
          String(c?.clearance_status || '').trim().toLowerCase() === 'approved'
      ) ||
      clearances[clearances.length - 1] ||
      null;
    const refDate =
      primaryFc?.event_date || ev.registration_deadline || ev.created_at || '';

    const resolvedSY =
      normalizeSchoolYear(ev.school_year) || deriveSchoolYearFromDate(refDate);
    const resolvedSem = rawEventSem || deriveSemesterFromDate(refDate);

    if (requestedSchoolYear && resolvedSY && resolvedSY !== requestedSchoolYear) {
      return false;
    }
    if (
      requestedSemester &&
      resolvedSem &&
      resolvedSem.toLowerCase() !== requestedSemester.toLowerCase()
    ) {
      return false;
    }
    return true;
  });

  const eventMetaById = new Map();
  const eventOptions = termEvents.map((ev) => {
    const clearances = (
      Array.isArray(ev.facility_clearances)
        ? ev.facility_clearances
        : ev.facility_clearances
          ? [ev.facility_clearances]
          : []
    ).sort((a, b) => Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0));

    const activeClearances = clearances.filter(
      (c) =>
        String(c?.clearance_status || '').trim().toLowerCase() !== 'superseded'
    );

    const primaryFc =
      activeClearances.find(
        (c) =>
          String(c?.clearance_status || '').trim().toLowerCase() === 'approved'
      ) ||
      activeClearances[0] ||
      clearances[0] ||
      null;

    const venueObj = Array.isArray(primaryFc?.venues)
      ? primaryFc.venues[0]
      : primaryFc?.venues || null;

    const modality = String(ev.modality || '').trim();
    const isOnline =
      modality.toLowerCase() === 'online' ||
      modality.toLowerCase().includes('online') ||
      modality.toLowerCase().includes('virtual');

    const resolvedDate =
      primaryFc?.event_date ||
      ev.registration_deadline ||
      ev.created_at ||
      null;

    const resolvedVenue = isOnline
      ? 'Online'
      : venueObj?.venue_name || 'TBA';

    const meta = {
      event_id: ev.event_id,
      title: ev.title || ev.event_id,
      modality: modality || (isOnline ? 'Online' : 'Campus Facility'),
      school_year:
        normalizeSchoolYear(ev.school_year) ||
        deriveSchoolYearFromDate(resolvedDate),
      semester:
        String(ev.semester || '').trim() ||
        deriveSemesterFromDate(resolvedDate),
      event_date: resolvedDate,
      venue_name: resolvedVenue,
    };
    eventMetaById.set(String(ev.event_id), meta);
    return meta;
  });

  const scopedEventIds = requestedEventId
    ? termEvents
        .filter((ev) => String(ev.event_id) === requestedEventId)
        .map((ev) => ev.event_id)
    : termEvents.map((ev) => ev.event_id);

  if (scopedEventIds.length === 0) {
    const activeAY =
      (academicYearsData ?? []).find((row) => row.is_active) ||
      (academicYearsData ?? [])[0] ||
      null;

    return jsonResponse({
      data: {
        department: deptRow || {
          department_id: deptId,
          department_code: profile?.departments?.department_code || 'DWCC',
          department_name:
            profile?.departments?.department_name ||
            'Divine Word College of Calapan',
        },
        certificates: [],
        eventOptions,
        summary: {
          total_issued: 0,
          sent_count: 0,
          pending_count: 0,
          failed_count: 0,
        },
        activeSchoolYear: normalizeSchoolYear(activeAY?.school_year || ''),
        activeSemester:
          activeAY?.active_semester &&
          !String(activeAY.active_semester).toLowerCase().includes('summer')
            ? activeAY.active_semester
            : '1st Semester',
        availableSchoolYears: Array.from(
          new Set(
            (academicYearsData ?? [])
              .map((r) => normalizeSchoolYear(r.school_year))
              .filter(Boolean)
          )
        ),
        availableSemesters: ['1st Semester', '2nd Semester'],
      },
    });
  }

  const { data: certRows, error: certErr } = await dbClient
    .from('issued_certificates')
    .select(
      `
      certificate_id,
      certificate_code,
      event_id,
      student_id,
      issued_student_fullname,
      pdf_file_path,
      email_dispatch_status,
      issued_at
      `
    )
    .in('event_id', scopedEventIds)
    .order('issued_at', { ascending: false });

  if (certErr) {
    return jsonResponse(
      {
        error: `Failed to load issued certificates: ${certErr.message}`,
      },
      500
    );
  }

  const studentIds = Array.from(
    new Set((certRows || []).map((c) => Number(c.student_id)).filter(Boolean))
  );

  let usersById = new Map();
  if (studentIds.length > 0) {
    const { data: studentRows, error: studErr } = await dbClient
      .from('users')
      .select('user_id, dwcc_id_number, fullname, email')
      .in('user_id', studentIds);

    if (studErr) {
      return jsonResponse(
        {
          error: `Failed to load student details for certificates: ${studErr.message}`,
        },
        500
      );
    }

    usersById = new Map(
      (studentRows || []).map((u) => [Number(u.user_id), u])
    );
  }

  const enrichedCertificates = (certRows || []).map((cert) => {
    const student = usersById.get(Number(cert.student_id)) || null;
    const evMeta = eventMetaById.get(String(cert.event_id)) || {};
    const dispatchStatus = String(
      cert.email_dispatch_status || 'Pending'
    ).trim();

    return {
      certificate_id: cert.certificate_id,
      certificate_code: cert.certificate_code,
      event_id: cert.event_id,
      event_title: evMeta.title || cert.event_id,
      modality: evMeta.modality || 'Campus Facility',
      event_date: evMeta.event_date || null,
      venue_name: evMeta.venue_name || 'TBA',
      school_year: evMeta.school_year || '',
      semester: evMeta.semester || '',
      student_id: cert.student_id,
      dwcc_id_number: student?.dwcc_id_number || '—',
      student_name:
        cert.issued_student_fullname || student?.fullname || 'DWCC Student',
      issued_student_fullname:
        cert.issued_student_fullname || student?.fullname || 'DWCC Student',
      student_email: student?.email || '',
      pdf_file_path: cert.pdf_file_path || '',
      email_dispatch_status: dispatchStatus,
      issued_at: cert.issued_at || null,
    };
  });

  const summary = {
    total_issued: enrichedCertificates.length,
    sent_count: enrichedCertificates.filter((c) => {
      const st = String(c.email_dispatch_status).toLowerCase();
      return st === 'sent' || st === 'delivered';
    }).length,
    pending_count: enrichedCertificates.filter(
      (c) => String(c.email_dispatch_status).toLowerCase() === 'pending'
    ).length,
    failed_count: enrichedCertificates.filter(
      (c) => String(c.email_dispatch_status).toLowerCase() === 'failed'
    ).length,
  };

  const filteredCertificates = enrichedCertificates.filter((cert) => {
    if (statusFilter && statusFilter !== 'all') {
      const st = String(cert.email_dispatch_status).toLowerCase();
      const matchesSent =
        (statusFilter === 'sent' || statusFilter === 'delivered') &&
        (st === 'sent' || st === 'delivered');
      if (!matchesSent && st !== statusFilter) {
        return false;
      }
    }

    if (searchQuery) {
      const hay = [
        cert.certificate_code,
        cert.student_name,
        cert.dwcc_id_number,
        cert.student_email,
        cert.event_title,
        cert.event_id,
      ]
        .map((v) => String(v || '').toLowerCase())
        .join(' ');
      if (!hay.includes(searchQuery)) return false;
    }

    return true;
  });

  const activeAY =
    (academicYearsData ?? []).find((row) => row.is_active) ||
    (academicYearsData ?? [])[0] ||
    null;

  const schoolYears = Array.from(
    new Set(
      (academicYearsData ?? [])
        .map((r) => normalizeSchoolYear(r.school_year))
        .filter(Boolean)
    )
  );

  return jsonResponse({
    data: {
      department: deptRow || {
        department_id: deptId,
        department_code: profile?.departments?.department_code || 'DWCC',
        department_name:
          profile?.departments?.department_name ||
          'Divine Word College of Calapan',
      },
      certificates: filteredCertificates,
      eventOptions,
      summary,
      activeSchoolYear: normalizeSchoolYear(activeAY?.school_year || ''),
      activeSemester:
        activeAY?.active_semester &&
        !String(activeAY.active_semester).toLowerCase().includes('summer')
          ? activeAY.active_semester
          : '1st Semester',
      availableSchoolYears: schoolYears,
      availableSemesters: ['1st Semester', '2nd Semester'],
    },
  });
}

// Read-only aggregated departmental reports for Department Adviser (role_id = 3)
// Loads department-scoped report data (events, evaluations, certificates, officers) for Department Adviser
if (action === 'getAdviserDepartmentReports') {
  const scope = resolveAdviserDepartmentScope(profile, payload);
  if (!scope.ok) return scope.response;
  const deptId = scope.deptId;

  const targetSY = normalizeSchoolYear(
    payload?.school_year ?? payload?.schoolYear ?? ''
  );
  const rawSem = String(payload?.semester ?? '').trim();
  const targetSem = rawSem.toLowerCase().includes('summer') ? '' : rawSem;

  const isSummerTerm = (val) =>
    String(val || '')
      .trim()
      .toLowerCase()
      .includes('summer');

  const deriveSYFromDate = (dateStr) => {
    if (!dateStr) return '';
    const m = String(dateStr)
      .trim()
      .match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) {
      const y = Number(m[1]);
      const mo = Number(m[2]);
      return mo >= 8 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
    }
    const dt = new Date(dateStr);
    if (Number.isNaN(dt.getTime())) return '';
    const y = dt.getFullYear();
    const mo = dt.getMonth() + 1;
    return mo >= 8 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
  };

  const deriveSemesterFromDate = (dateStr) => {
    if (!dateStr) return '';
    const m = String(dateStr)
      .trim()
      .match(/^(\d{4})-(\d{2})-(\d{2})/);
    const mo = m
      ? Number(m[2])
      : (() => {
          const dt = new Date(dateStr);
          return Number.isNaN(dt.getTime()) ? 0 : dt.getMonth() + 1;
        })();
    if (mo >= 8 && mo <= 12) return '1st Semester';
    if (mo >= 1 && mo <= 5) return '2nd Semester';
    return '';
  };

  const resolveEventSchedule = (ev) => {
    const clearances = (
      Array.isArray(ev?.facility_clearances)
        ? ev.facility_clearances
        : ev?.facility_clearances
          ? [ev.facility_clearances]
          : []
    ).sort((a, b) => Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0));

    const activeClearances = clearances.filter(
      (c) =>
        String(c?.clearance_status || '').trim().toLowerCase() !== 'superseded'
    );

    const primaryFc =
      activeClearances.find(
        (c) =>
          String(c?.clearance_status || '').trim().toLowerCase() === 'approved'
      ) ||
      activeClearances[0] ||
      clearances[0] ||
      null;

    const modality = String(ev?.modality || '').trim();
    const isOnline =
      modality.toLowerCase() === 'online' ||
      modality.toLowerCase().includes('online') ||
      modality.toLowerCase().includes('virtual');

    const venueObj = Array.isArray(primaryFc?.venues)
      ? primaryFc.venues[0]
      : primaryFc?.venues || null;

    // Schema uses facility_clearances.event_date and events.registration_deadline
    const eventDate =
      primaryFc?.event_date || ev?.registration_deadline || ev?.created_at || null;

    const venueName = isOnline
      ? 'Online'
      : venueObj?.venue_name || 'TBA';

    return {
      modality: modality || (isOnline ? 'Online' : 'Campus Facility'),
      isOnline,
      primaryFc,
      eventDate,
      venueName,
    };
  };

  const [
    { data: deptRow, error: deptErr },
    { data: rawEvents, error: eventsErr },
    { data: deptUsers, error: usersErr },
  ] = await Promise.all([
    dbClient
      .from('departments')
      .select('department_id, department_name, department_code')
      .eq('department_id', deptId)
      .maybeSingle(),
    dbClient
      .from('events')
      .select(
        `
        event_id,
        title,
        description,
        organizing_department_id,
        created_by_officer_id,
        template_id,
        audience_scope,
        max_registration_limit,
        registration_deadline,
        event_status,
        evaluation_unlocked,
        created_at,
        school_year,
        semester,
        modality,
        registration_status,
        evaluation_templates:template_id (
          template_id,
          template_name
        ),
        facility_clearances (
          clearance_id,
          event_date,
          start_time,
          end_time,
          clearance_status,
          venues (
            venue_id,
            venue_name,
            max_capacity
          )
        )
        `
      )
      .eq('organizing_department_id', deptId)
      .order('created_at', { ascending: false }),
    dbClient
      .from('users')
      .select(
        `
        user_id,
        dwcc_id_number,
        fullname,
        email,
        department_id,
        role_id,
        account_status,
        created_at,
        inactivated_at,
        closed_at,
        roles:role_id (
          role_id,
          role_name
        )
        `
      )
      .eq('department_id', deptId)
      .order('created_at', { ascending: false }),
  ]);

  if (deptErr || eventsErr || usersErr) {
    return jsonResponse(
      {
        error:
          deptErr?.message ||
          eventsErr?.message ||
          usersErr?.message ||
          'Failed to load adviser report source data.',
      },
      500
    );
  }

  // Fetch audit_logs for department officers (role_id = 2) for Tab 4 Handover Audit Ledger
  const deptOfficerIds = (deptUsers || [])
    .filter((u) => {
      const roleObj = Array.isArray(u?.roles) ? u.roles[0] : u?.roles;
      return (
        Number(u.role_id) === 2 ||
        String(roleObj?.role_name || '').toLowerCase().includes('officer')
      );
    })
    .map((u) => u.user_id)
    .filter(Boolean);

  let auditLogs = [];
  if (deptOfficerIds.length > 0) {
    const { data: logRows, error: logErr } = await dbClient
      .from('audit_logs')
      .select('log_id, user_id, action_performed, logged_at')
      .in('user_id', deptOfficerIds)
      .order('logged_at', { ascending: false });

    if (logErr) {
      return jsonResponse(
        { error: logErr.message || 'Failed to load officer audit logs.' },
        500
      );
    }
    auditLogs = logRows || [];
  }

  const allNonSummerEvents = (rawEvents || []).filter(
    (ev) => !isSummerTerm(ev.semester)
  );

  const filteredEvents = allNonSummerEvents.filter((ev) => {
    const { eventDate } = resolveEventSchedule(ev);
    const dateRef = eventDate || ev.created_at;

    const resolvedSY =
      normalizeSchoolYear(ev.school_year) || deriveSYFromDate(dateRef);
    const resolvedSem =
      String(ev.semester || '').trim() || deriveSemesterFromDate(dateRef);

    if (isSummerTerm(resolvedSem)) return false;
    if (targetSY && resolvedSY && resolvedSY !== targetSY) return false;
    if (
      targetSem &&
      resolvedSem &&
      resolvedSem.toLowerCase() !== targetSem.toLowerCase()
    ) {
      return false;
    }
    return true;
  });

  const eventIds = filteredEvents.map((e) => e.event_id).filter(Boolean);
  const templateIds = Array.from(
    new Set(filteredEvents.map((e) => e.template_id).filter(Boolean))
  );

  const clearanceToEventId = new Map();
  filteredEvents.forEach((ev) => {
    const clearances = Array.isArray(ev.facility_clearances)
      ? ev.facility_clearances
      : ev.facility_clearances
        ? [ev.facility_clearances]
        : [];
    clearances.forEach((fc) => {
      if (fc?.clearance_id != null && ev?.event_id != null) {
        clearanceToEventId.set(Number(fc.clearance_id), ev.event_id);
      }
    });
  });
  const clearanceIds = Array.from(clearanceToEventId.keys());

  let registrations = [];
  let attendanceLogs = [];
  let evaluationQuestions = [];
  let evaluationResponses = [];
  let issuedCertificates = [];
  let reschedules = [];

  if (eventIds.length > 0) {
    const [
      { data: regRows, error: regErr },
      { data: attRows, error: attErr },
      { data: qRows, error: qErr },
      { data: respRows, error: respErr },
      { data: certRows, error: certErr },
      reschRes,
    ] = await Promise.all([
      dbClient
        .from('event_registrations')
        .select('registration_id, event_id, student_id, registration_status')
        .in('event_id', eventIds),
      dbClient
        .from('attendance_logs')
        .select('attendance_id, event_id, student_id, participant_type')
        .in('event_id', eventIds),
      templateIds.length > 0
        ? dbClient
            .from('evaluation_questions')
            .select(
              'question_id, template_id, question_text, question_type, is_required'
            )
            .in('template_id', templateIds)
            .order('question_id', { ascending: true })
        : Promise.resolve({ data: [], error: null }),
      dbClient
        .from('evaluation_responses')
        .select(
          'response_id, event_id, student_id, question_id, answer_text, submitted_at'
        )
        .in('event_id', eventIds),
      dbClient
        .from('issued_certificates')
        .select(
          'certificate_id, certificate_code, event_id, student_id, email_dispatch_status, issued_at'
        )
        .in('event_id', eventIds),
      clearanceIds.length > 0
        ? dbClient
            .from('reschedule')
            .select(
              'reschedule_id, previous_clearance_id, new_clearance_id, requested_by_officer_id, reason, reschedule_status, created_at'
            )
            .or(
              `previous_clearance_id.in.(${clearanceIds.join(',')}),new_clearance_id.in.(${clearanceIds.join(',')})`
            )
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (regErr || attErr || qErr || respErr || certErr || reschRes?.error) {
      return jsonResponse(
        {
          error:
            regErr?.message ||
            attErr?.message ||
            qErr?.message ||
            respErr?.message ||
            certErr?.message ||
            reschRes?.error?.message ||
            'Failed to load adviser report metrics.',
        },
        500
      );
    }

    registrations = regRows || [];
    attendanceLogs = attRows || [];
    evaluationQuestions = qRows || [];
    evaluationResponses = respRows || [];
    issuedCertificates = certRows || [];
    reschedules = (reschRes?.data || []).map((rs) => ({
      ...rs,
      event_id:
        clearanceToEventId.get(Number(rs.previous_clearance_id)) ??
        clearanceToEventId.get(Number(rs.new_clearance_id)) ??
        null,
    }));
  }

  const parseRating = (r) => {
    const raw = String(r?.answer_text ?? '').trim();
    const match = raw.match(/^([1-5])(?:\b|\s|-|$)/);
    if (match) return Number(match[1]);

    const lower = raw.toLowerCase();
    if (lower === 'strongly agree' || lower === 'excellent') return 5;
    if (lower === 'agree' || lower === 'very satisfactory') return 4;
    if (lower === 'neutral' || lower === 'satisfactory') return 3;
    if (lower === 'disagree' || lower === 'fair') return 2;
    if (lower === 'strongly disagree' || lower === 'poor') return 1;
    return NaN;
  };

  const enrichedEvents = filteredEvents.map((ev) => {
    const evId = ev.event_id;
    const { modality, eventDate, venueName } = resolveEventSchedule(ev);
    const templateObj = Array.isArray(ev.evaluation_templates)
      ? ev.evaluation_templates[0]
      : ev.evaluation_templates;

    const activeRegs = registrations.filter(
      (r) =>
        r.event_id === evId &&
        !['cancelled', 'payment rejected'].includes(
          String(r.registration_status || '').trim().toLowerCase()
        )
    );
    const regStudentIds = new Set(
      activeRegs
        .map((r) => (r.student_id != null ? String(r.student_id) : ''))
        .filter(Boolean)
    );

    const evAtt = attendanceLogs.filter((a) => a.event_id === evId);
    let walkInCount = 0;
    let preRegAttended = 0;
    evAtt.forEach((a) => {
      const pType = String(a.participant_type || '')
        .trim()
        .toLowerCase();
      const stuKey = a.student_id != null ? String(a.student_id) : '';
      if (pType === 'walk-in attendee' || (pType.includes('walk') && !regStudentIds.has(stuKey))) {
        walkInCount += 1;
      } else {
        preRegAttended += 1;
      }
    });

    const evQuestions = evaluationQuestions.filter(
      (q) => Number(q.template_id) === Number(ev.template_id)
    );
    const evResponses = evaluationResponses.filter((r) => r.event_id === evId);

    const questionsWithStats = evQuestions.map((q) => {
      const qResps = evResponses.filter(
        (r) => Number(r.question_id) === Number(q.question_id)
      );
      const qType = q.question_type || 'Likert Scale';

      let meanScore = 0;
      let summaryResult = 'No responses yet';

      if (qType === 'Likert Scale') {
        const qRatings = qResps
          .map(parseRating)
          .filter((n) => !Number.isNaN(n));
        if (qRatings.length > 0) {
          meanScore = Number(
            (qRatings.reduce((acc, n) => acc + n, 0) / qRatings.length).toFixed(2)
          );
          summaryResult = `${meanScore.toFixed(2)} / 5.00`;
        }
      } else if (qType === 'Multiple Choice' && qResps.length > 0) {
        const counts = new Map();
        qResps.forEach((r) => {
          const ans = String(r.answer_text || '').trim();
          if (ans) counts.set(ans, (counts.get(ans) || 0) + 1);
        });
        const ranked = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
        if (ranked.length > 0) {
          summaryResult = ranked
            .slice(0, 3)
            .map(([ans, cnt]) => `${ans} (${Math.round((cnt / qResps.length) * 100)}%)`)
            .join(', ');
        }
      } else if (qType === 'Open Text' && qResps.length > 0) {
        const latestText = [...qResps]
          .sort(
            (a, b) =>
              new Date(b.submitted_at || 0).getTime() -
              new Date(a.submitted_at || 0).getTime()
          )
          .map((r) => String(r.answer_text || '').trim())
          .find(Boolean);
        if (latestText) {
          summaryResult =
            latestText.length > 110
              ? `"${latestText.slice(0, 107)}..."`
              : `"${latestText}"`;
        }
      }

      return {
        ...q,
        responses_count: qResps.length,
        average_score: meanScore,
        summary_result: summaryResult,
      };
    });

    // Overall Feedback = average of all Likert question means
    const likertQuestionMeans = questionsWithStats
      .filter((q) => q.question_type === 'Likert Scale' && q.average_score > 0)
      .map((q) => q.average_score);

    const averageRating =
      likertQuestionMeans.length > 0
        ? Number(
            (
              likertQuestionMeans.reduce((acc, n) => acc + n, 0) /
              likertQuestionMeans.length
            ).toFixed(2)
          )
        : 0;

    const uniqueEvaluators = new Set(
      evResponses
        .map((r) => (r.student_id != null ? String(r.student_id) : ''))
        .filter(Boolean)
    );

    const evCerts = issuedCertificates.filter((c) => c.event_id === evId);
    const sentCerts = evCerts.filter((c) => {
      const st = String(c.email_dispatch_status || '')
        .trim()
        .toLowerCase();
      return st === 'sent' || st === 'delivered';
    });

    const evReschedules = reschedules.filter((rs) => rs.event_id === evId);

    return {
      ...ev,
      template_name: templateObj?.template_name || 'No Template Linked',
      modality,
      event_date: eventDate,
      venue_name: venueName,
      questions: questionsWithStats,
      reschedules: evReschedules,
      reschedule_count: evReschedules.length,
      attendees_count: evAtt.length,
      respondents_count: uniqueEvaluators.size,
      average_rating: averageRating,
      metrics: {
        registered_count: activeRegs.length,
        attendance_count: evAtt.length,
        pre_registered_checked_in: preRegAttended,
        walk_in_checked_in: walkInCount,
        unique_evaluators_count: uniqueEvaluators.size,
        certificates_issued_count: evCerts.length,
        certificates_sent_count: sentCerts.length,
      },
    };
  });

  const officers = (deptUsers || []).map((u) => {
    const roleObj = Array.isArray(u?.roles) ? u.roles[0] : u?.roles;
    return {
      user_id: u.user_id,
      dwcc_id_number: u.dwcc_id_number || '',
      fullname: String(u?.fullname || '').trim() || 'Unnamed User',
      email: u.email || '',
      role_id: u.role_id,
      role_name: roleObj?.role_name || 'Student',
      account_status: u.account_status || 'Active',
      created_at: u.created_at,
      inactivated_at: u.inactivated_at,
      closed_at: u.closed_at,
    };
  });

  return jsonResponse({
    data: {
      department: deptRow || null,
      events: enrichedEvents,
      certificates: issuedCertificates,
      officers,
      auditLogs,
    },
  });
}

  // ==========================================================
  // 4. Officer Functions
  // ==========================================================

if (action === 'getActiveVenues') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const { data, error } = await dbClient
    .from('venues')
    .select(
      'venue_id, venue_name, max_capacity, operating_hours_start, operating_hours_end, is_active'
    )
    .eq('is_active', true)
    .order('venue_name', { ascending: true });

  if (error) {
    return jsonResponse(
      { error: `Failed to load active venues: ${error.message}` },
      500
    );
  }

  return jsonResponse({ data: { venues: data ?? [] } });
}

if (action === 'getNextEventId') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const rawPrefix = String(
    payload?.prefix || `EVT-${new Date().getFullYear()}-`
  ).trim();
  const safePrefix = sanitizeFilterValue(rawPrefix);
  const escapedLikePrefix = safePrefix.replace(/[\\%_]/g, '\\$&');

  const { data, error } = await dbClient
    .from('events')
    .select('event_id')
    .ilike('event_id', `${escapedLikePrefix}%`);

  if (error) {
    return jsonResponse(
      { error: `Failed to generate next Event ID: ${error.message}` },
      500
    );
  }

  const eventIds = (data || []).map((row) => row.event_id).filter(Boolean);
  let maxNum = 0;
  eventIds.forEach((id) => {
    const match = String(id).match(/(\d+)$/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!Number.isNaN(num) && num > maxNum) {
        maxNum = num;
      }
    }
  });

  const nextEventId = `${safePrefix}${String(maxNum + 1).padStart(3, '0')}`;
  return jsonResponse({ data: { nextEventId, eventIds } });
}

  // INAAYOS MO YUNG VALIDATION SA DATE NG EVENT CREATION, DI DAPAT MAKAGAWA NG EVENT IF OUTSIDE THE SEMESTER YUNG DATE
if (action === 'createEventRequest') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.event?.organizing_department_id ?? profile.department_id
  );
  const officerId = Number(
    payload?.event?.created_by_officer_id ?? profile.user_id
  );

  if (!departmentId || !officerId) {
    return jsonResponse(
      { error: 'Officer profile and department are required to create an event.' },
      400
    );
  }

  if (
    profile.department_id &&
    departmentId !== Number(profile.department_id)
  ) {
    return jsonResponse(
      { error: 'Forbidden: Cannot create an event for another department.' },
      403
    );
  }

  const { data: deptRow, error: deptErr } = await dbClient
    .from('departments')
    .select('department_id, department_code, department_name, max_year_level')
    .eq('department_id', departmentId)
    .maybeSingle();

  if (deptErr) {
    return jsonResponse(
      {
        error: `Failed to verify department year level configuration: ${deptErr.message}`,
      },
      500
    );
  }

  const deptMaxYearLevel =
    Number.isInteger(Number(deptRow?.max_year_level)) &&
    Number(deptRow.max_year_level) >= 1
      ? Number(deptRow.max_year_level)
      : 4;

  const reqValidation = normalizeRequirementFields(
    payload?.event || {},
    deptMaxYearLevel
  );
  if (!reqValidation.ok) {
    return jsonResponse({ error: reqValidation.error }, 400);
  }

  const modality = normalizeModality(
    payload?.event?.modality,
    payload?.event?.description
  );
  const requestedVenueId = Number(payload?.facilityRequest?.venue_id);

  let venueRecord = null;
  if (modality === 'Campus Facility' && requestedVenueId > 0) {
    const { data: venueData, error: venueErr } = await dbClient
      .from('venues')
      .select(
        'venue_id, venue_name, max_capacity, operating_hours_start, operating_hours_end, is_active'
      )
      .eq('venue_id', requestedVenueId)
      .maybeSingle();

    if (venueErr) {
      return jsonResponse(
        { error: `Failed to verify selected venue: ${venueErr.message}` },
        500
      );
    }
    venueRecord = venueData || null;
  }

  const termInfo = await getActiveAcademicTermFromDb(dbClient);

  const normalizedPayload = {
    ...payload,
    maxYearLevel: deptMaxYearLevel,
    event: {
      ...(payload?.event || {}),
      modality,
      requirement_type: reqValidation.requirement_type,
      required_year_level: reqValidation.required_year_level,
    },
  };

  const validation = validateEventCreationPayload(
    normalizedPayload,
    venueRecord,
    termInfo?.activeRow || null,
    deptMaxYearLevel
  );
  if (!validation.ok) {
    return jsonResponse({ error: validation.error }, 400);
  }

  const nowIso = new Date().toISOString();
  const { cleanEvent, cleanFacilityRequest } = validation;

  const { data: createdEvent, error: eventErr } = await dbClient
    .from('events')
    .insert({
      ...cleanEvent,
      requirement_type:
        cleanEvent.requirement_type ?? reqValidation.requirement_type,
      required_year_level:
        cleanEvent.required_year_level !== undefined
          ? cleanEvent.required_year_level
          : reqValidation.required_year_level,
      event_status: cleanEvent.event_status || 'Unpublished',
      evaluation_unlocked: Boolean(cleanEvent.evaluation_unlocked ?? false),
      organizing_department_id: departmentId,
      created_by_officer_id: officerId,
      updated_at: nowIso,
    })
    .select()
    .single();

  if (eventErr || !createdEvent) {
    return jsonResponse(
      {
        error: `Failed to create event request: ${
          eventErr?.message || 'Unknown error'
        }`,
      },
      500
    );
  }

  const { data: createdClearance, error: fcErr } = await dbClient
    .from('facility_clearances')
    .insert({
      ...cleanFacilityRequest,
      event_id: createdEvent.event_id,
      clearance_status: cleanFacilityRequest.clearance_status || 'Pending',
    })
    .select()
    .single();

  if (fcErr) {
    await dbClient
      .from('events')
      .delete()
      .eq('event_id', createdEvent.event_id);

    return jsonResponse(
      { error: `Failed to save facility clearance record: ${fcErr.message}` },
      500
    );
  }

  const auditAction = String(
    payload?.auditAction ||
      `EVENT_SUBMITTED|${createdEvent.event_id}|${createdEvent.title}|${createdEvent.school_year}|${createdEvent.semester}|${createdEvent.modality}|${createdClearance.event_date}`
  )
    .trim()
    .slice(0, 255);

  const actorUserId = Number.isInteger(Number(profile?.user_id))
    ? Number(profile.user_id)
    : null;

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: actorUserId,
    action_performed: auditAction,
    logged_at: nowIso,
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  // Notify active Admin Office personnel
  let adminOfficeIds = [];
  if (typeof getUserIdsByRole === 'function') {
    const roleIds = await getUserIdsByRole(dbClient, 'admin_office');
    adminOfficeIds = (roleIds || []).map((id) => Number(id)).filter(Boolean);
  } else {
    const { data: adminRoleRow } = await dbClient
      .from('roles')
      .select('role_id')
      .ilike('role_name', 'admin_office')
      .maybeSingle();

    if (adminRoleRow?.role_id) {
      const { data: adminOfficeUsers } = await dbClient
        .from('users')
        .select('user_id')
        .eq('role_id', adminRoleRow.role_id)
        .eq('account_status', 'Active');

      adminOfficeIds = (adminOfficeUsers || [])
        .map((u) => Number(u.user_id))
        .filter(Boolean);
    }
  }

  if (adminOfficeIds.length > 0 && typeof notifyUsers === 'function') {
    await notifyUsers(dbClient, {
      userIds: adminOfficeIds,
      title: `New Event & Facility Request: ${createdEvent.event_id}`,
      message: `${profile.fullname || 'An officer'} submitted "${createdEvent.title}" (${createdEvent.event_id}, ${createdEvent.modality}) for ${createdClearance.event_date} with an attached Letter of Intent.`,
      link: '/admin-office/facility-requests',
      dedupeKey: `admin-fc-created-${createdEvent.event_id}`,
    });
  }

  return jsonResponse({
    data: {
      event_id: createdEvent.event_id,
      event: createdEvent,
      facilityClearance: createdClearance,
    },
  });
}

if (action === 'uploadEventAsset') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse({ error: 'Forbidden: Officer access required.' }, 403);
  }

  const assetType = String(payload?.assetType || payload?.folderPrefix || 'banners')
    .trim()
    .toLowerCase();
  const isLetterOfIntent =
    assetType === 'letter_of_intent' || assetType === 'letters-of-intent';

  const allowedPrefixes = new Set([
    'banners',
    'certificates',
    'pubmats',
    'letters-of-intent',
  ]);
  const rawPrefix = isLetterOfIntent
    ? 'letters-of-intent'
    : assetType.replace(/[^a-z0-9_-]/g, '') || 'banners';
  const folderPrefix = allowedPrefixes.has(rawPrefix) ? rawPrefix : 'banners';
  const targetBucket = isLetterOfIntent ? 'letters-of-intent' : 'event-banners';

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile.department_id
  );
  const rawEventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
  const safeEventSlug = rawEventId.replace(/[^a-zA-Z0-9_-]/g, '') || 'EVENT';

  const fileName = String(payload?.fileName || 'asset.png').trim();
  const contentType = String(
    payload?.contentType || 'application/octet-stream'
  ).trim();
  const allowedMimeTypes = new Set([
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
    'image/svg+xml',
    'application/pdf',
  ]);

  if (!allowedMimeTypes.has(contentType.toLowerCase())) {
    return jsonResponse(
      {
        error:
          'Unsupported file type. Allowed formats: PNG, JPG, WEBP, SVG, or PDF.',
      },
      400
    );
  }

  const base64Data = String(payload?.base64Data || '').replace(/\s+/g, '');
  if (!base64Data) {
    return jsonResponse({ error: 'File payload is missing.' }, 400);
  }

  const rawExt = fileName.includes('.')
    ? fileName.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '')
    : 'png';
  const ext = rawExt || 'png';
  const filePath = isLetterOfIntent
    ? `${departmentId || 'dept'}/${safeEventSlug}-${Date.now()}.${ext}`
    : `${folderPrefix}/${departmentId || 'dept'}/${safeEventSlug}-${Date.now()}.${ext}`;

  let bytes;
  try {
    const binaryStr = atob(base64Data);
    bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i += 1) {
      bytes[i] = binaryStr.charCodeAt(i);
    }
  } catch {
    return jsonResponse({ error: 'Invalid base64 file payload.' }, 400);
  }

  const MAX_ASSET_BYTES = 10 * 1024 * 1024;
  if (bytes.byteLength > MAX_ASSET_BYTES) {
    return jsonResponse(
      { error: 'File size exceeds the 10 MB upload limit.' },
      400
    );
  }

  const { error: uploadErr } = await dbClient.storage
    .from(targetBucket)
    .upload(filePath, bytes, {
      contentType,
      cacheControl: '3600',
      upsert: true,
    });

  if (uploadErr) {
    return jsonResponse(
      { error: `Storage upload failed: ${uploadErr.message}` },
      500
    );
  }

  let resolvedUrl = '';
  if (isLetterOfIntent) {
    resolvedUrl = `letters-of-intent/${filePath}`;
  } else {
    const { data: urlData } = dbClient.storage
      .from(targetBucket)
      .getPublicUrl(filePath);
    resolvedUrl = urlData?.publicUrl || '';
  }

  const actorUserId = Number.isInteger(Number(profile?.user_id))
    ? Number(profile.user_id)
    : null;

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: actorUserId,
    action_performed:
      `EVENT_ASSET_UPLOADED|${safeEventSlug}|${targetBucket}/${filePath}`.slice(
        0,
        255
      ),
    logged_at: new Date().toISOString(),
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  return jsonResponse({
    data: {
      bucket: targetBucket,
      filePath,
      publicUrl: resolvedUrl,
    },
  });
}

if (action === 'getOfficerEventsDirectory') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile?.department_id
  );
  if (!departmentId) {
    return jsonResponse(
      { error: 'Department ID is required to load department events.' },
      400
    );
  }

  const normalizeSY = (v = '') =>
    String(v || '').replace(/\s*[–—-]\s*/g, '-').trim();

  const normalizeSem = (v = '') => {
    const clean = String(v || '').trim();
    if (!clean) return '';
    const lower = clean.toLowerCase();
    if (lower === '1st semester' || lower === '1st') return '1st Semester';
    if (lower === '2nd semester' || lower === '2nd') return '2nd Semester';
    if (lower === 'summer') return 'Summer';
    return clean;
  };

  const targetSY = normalizeSY(payload?.schoolYear ?? payload?.school_year ?? '');
  const targetSem = normalizeSem(payload?.semester ?? '');

  const [
    { data: eventsData, error: eventsErr },
    { data: workflowLogs, error: logsErr },
    { data: academicYearsData },
    termCtx,
  ] = await Promise.all([
    dbClient
      .from('events')
      .select(
        `
        event_id,
        title,
        description,
        organizing_department_id,
        created_by_officer_id,
        template_id,
        audience_scope,
        max_registration_limit,
        registration_deadline,
        event_status,
        evaluation_unlocked,
        created_at,
        updated_at,
        is_paid_event,
        registration_fee,
        banner_url,
        school_year,
        semester,
        modality,
        registration_status,
        requirement_type,
        required_year_level,
        fine_points,
        letter_of_intent_url,
        facility_clearances (
          clearance_id,
          venue_id,
          event_date,
          start_time,
          end_time,
          reviewed_by_admin_id,
          clearance_status,
          remarks,
          created_at,
          reviewed_at,
          venues (
            venue_id,
            venue_name,
            max_capacity,
            operating_hours_start,
            operating_hours_end,
            is_active
          )
        ),
        event_registrations (
          registration_id,
          event_id,
          student_id,
          registration_status
        ),
        attendance_logs (
          attendance_id,
          event_id,
          student_id,
          dwcc_id_number
        )
        `
      )
      .eq('organizing_department_id', departmentId)
      .order('created_at', { ascending: false }),
    dbClient
      .from('audit_logs')
      .select('log_id, user_id, action_performed, logged_at')
      .or(
        [
          'action_performed.ilike.EVENT_PUBLISHED|%',
          'action_performed.ilike.EVENT_REJECTED|%',
          'action_performed.ilike.EVENT_PROPOSAL_REJECTED|%',
          'action_performed.ilike.EVENT_CANCELLED_BY_DEPT|%',
          'action_performed.ilike.ADMIN_OFFICE_EVENT_REJECTED|%',
          'action_performed.ilike.FACILITY_CLEARANCE_REJECTED|%',
          'action_performed.ilike.FACILITY_RESCHEDULE_REQUESTED|%',
        ].join(',')
      )
      .order('logged_at', { ascending: false }),
    dbClient
      .from('academic_years')
      .select('academic_year_id, school_year, active_semester, is_active, created_at, closed_at')
      .order('academic_year_id', { ascending: true }),
    resolveMasterlistTermContext(dbClient, departmentId),
  ]);

  if (eventsErr || logsErr || termCtx.error) {
    return jsonResponse(
      {
        error:
          eventsErr?.message ||
          logsErr?.message ||
          termCtx.error ||
          'Failed to load department events directory.',
      },
      500
    );
  }

  const clearanceIds = [];
  (eventsData ?? []).forEach((ev) => {
    const list = Array.isArray(ev.facility_clearances)
      ? ev.facility_clearances
      : ev.facility_clearances
        ? [ev.facility_clearances]
        : [];
    list.forEach((fc) => {
      if (fc?.clearance_id != null) {
        clearanceIds.push(fc.clearance_id);
      }
    });
  });

  let rescheduleRows = [];
  if (clearanceIds.length > 0) {
    const { data: resData } = await dbClient
      .from('reschedule')
      .select(
        'reschedule_id, previous_clearance_id, new_clearance_id, requested_by_officer_id, reason, reschedule_status, created_at'
      )
      .or(
        `previous_clearance_id.in.(${clearanceIds.join(',')}),new_clearance_id.in.(${clearanceIds.join(',')})`
      )
      .order('created_at', { ascending: false });
    rescheduleRows = resData ?? [];
  }

  const normalizedEvents = (eventsData ?? [])
    .map((ev) => {
      const rawModality = String(ev.modality || '').trim().toLowerCase();
      const modality =
        rawModality === 'online' || rawModality === 'virtual'
          ? 'Online'
          : 'Campus Facility';

      const allClearances = Array.isArray(ev.facility_clearances)
        ? ev.facility_clearances
        : ev.facility_clearances
          ? [ev.facility_clearances]
          : [];

      const sortedClearances = [...allClearances].sort((a, b) => {
        const tA = a?.created_at ? new Date(a.created_at).getTime() : 0;
        const tB = b?.created_at ? new Date(b.created_at).getTime() : 0;
        return (
          tB - tA ||
          Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0)
        );
      });

      const activeClearances = sortedClearances.filter(
        (c) =>
          String(c?.clearance_status || '').trim().toLowerCase() !==
          'superseded'
      );

      const primaryClearance =
        activeClearances.find(
          (c) =>
            String(c?.clearance_status || '').trim().toLowerCase() ===
            'approved'
        ) ||
        activeClearances[0] ||
        sortedClearances[0] ||
        null;

      const primaryVenue = primaryClearance
        ? Array.isArray(primaryClearance.venues)
          ? primaryClearance.venues[0] || null
          : primaryClearance.venues || null
        : null;

      // Exact deduplicated registrations from public.event_registrations
      const rawRegs = Array.isArray(ev.event_registrations)
        ? ev.event_registrations.filter(
            (r) =>
              (!r?.event_id || String(r.event_id) === String(ev.event_id)) &&
              ['Registered', 'Walk-In Pre-Added'].includes(
                String(r?.registration_status || '').trim()
              )
          )
        : [];
      const seenRegKeys = new Set();
      const dedupRegs = [];
      rawRegs.forEach((r) => {
        const key =
          r?.student_id != null
            ? `stu-${r.student_id}`
            : `reg-${r.registration_id}`;
        if (!seenRegKeys.has(key)) {
          seenRegKeys.add(key);
          dedupRegs.push(r);
        }
      });

      // Exact deduplicated attendance logs from public.attendance_logs
      const rawAtt = Array.isArray(ev.attendance_logs)
        ? ev.attendance_logs.filter(
            (a) => !a?.event_id || String(a.event_id) === String(ev.event_id)
          )
        : [];
      const seenAttKeys = new Set();
      const dedupAtt = [];
      rawAtt.forEach((a) => {
        const key =
          a?.student_id != null
            ? `stu-${a.student_id}`
            : a?.dwcc_id_number
              ? `id-${String(a.dwcc_id_number).trim().toLowerCase()}`
              : `att-${a.attendance_id}`;
        if (!seenAttKeys.has(key)) {
          seenAttKeys.add(key);
          dedupAtt.push(a);
        }
      });

      const registrationsCount = dedupRegs.length;
      const attendanceCount = dedupAtt.length;

      const eventClearanceIdSet = new Set(
        allClearances.map((c) => Number(c?.clearance_id)).filter(Boolean)
      );
      const eventReschedules = rescheduleRows.filter(
        (r) =>
          eventClearanceIdSet.has(Number(r.previous_clearance_id)) ||
          eventClearanceIdSet.has(Number(r.new_clearance_id))
      );

      const clearanceStatusLower = String(
        primaryClearance?.clearance_status || ''
      )
        .trim()
        .toLowerCase();
      const eventStatusLower = String(ev.event_status || '')
        .trim()
        .toLowerCase();

      let derivedApprovalStatus = 'Pending';
      if (eventStatusLower === 'published') {
        derivedApprovalStatus = 'Published';
      } else if (eventStatusLower === 'completed') {
        derivedApprovalStatus = 'Completed';
      } else if (eventStatusLower === 'cancelled') {
        derivedApprovalStatus = 'Cancelled';
      } else if (modality === 'Online') {
        derivedApprovalStatus =
          clearanceStatusLower === 'rejected' ? 'Rejected' : 'Approved';
      } else if (clearanceStatusLower === 'approved') {
        derivedApprovalStatus = 'Approved';
      } else if (clearanceStatusLower === 'rejected') {
        derivedApprovalStatus = 'Rejected';
      } else {
        derivedApprovalStatus = 'Pending';
      }

      return {
        ...ev,
        school_year: normalizeSY(ev.school_year),
        semester: normalizeSem(ev.semester),
        modality,
        approval_status: derivedApprovalStatus,
        facility_clearances: activeClearances,
        active_clearance: primaryClearance,
        venue: primaryVenue,
        proposed_event_date: primaryClearance?.event_date || null,
        remarks: primaryClearance?.remarks || null,
        event_registrations: dedupRegs,
        attendance_logs: dedupAtt,
        registrations_count: registrationsCount,
        attendance_count: attendanceCount,
        metrics: {
          registered_count: registrationsCount,
          attendance_count: attendanceCount,
        },
        reschedules: eventReschedules,
        has_pending_reschedule: eventReschedules.some(
          (r) => String(r.reschedule_status || '').toLowerCase() === 'pending'
        ),
      };
    })
    .filter((ev) => {
      if (targetSY && ev.school_year && ev.school_year !== targetSY) {
        return false;
      }
      if (
        targetSem &&
        ev.semester &&
        ev.semester.toLowerCase() !== targetSem.toLowerCase()
      ) {
        return false;
      }
      return true;
    });

  const publishedLogs = (workflowLogs ?? []).filter((row) =>
    String(row.action_performed || '').startsWith('EVENT_PUBLISHED|')
  );

  const availableSemesters = Array.from(
    new Set([
      '1st Semester',
      '2nd Semester',
      ...(termCtx.availableSemesters ?? []).map(normalizeSem).filter(Boolean),
    ])
  );

  return jsonResponse({
    data: {
      events: normalizedEvents,
      publishedLogs,
      auditLogs: workflowLogs ?? [],
      academicYears: academicYearsData ?? [],
      activeMasterlist: termCtx.activeMasterlist,
      masterlists: termCtx.masterlists,
      availableSchoolYears: termCtx.availableSchoolYears,
      availableSemesters,
    },
  });
}

if (action === 'cancelOfficerEvent') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
  const reason = String(payload?.reason ?? '').trim();
  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile.department_id
  );

  if (!eventId) {
    return jsonResponse({ error: 'Event ID is required.' }, 400);
  }

  const { data: existingEvent, error: fetchErr } = await dbClient
    .from('events')
    .select('event_id, title, organizing_department_id, event_status')
    .eq('event_id', eventId)
    .maybeSingle();

  if (fetchErr) {
    return jsonResponse(
      { error: `Failed to verify event: ${fetchErr.message}` },
      500
    );
  }

  if (!existingEvent) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }

  if (
    departmentId &&
    Number(existingEvent.organizing_department_id) !== departmentId
  ) {
    return jsonResponse(
      {
        error: 'Forbidden: You can only cancel events for your department.',
      },
      403
    );
  }

  const currentStatusLower = String(existingEvent.event_status || '')
    .trim()
    .toLowerCase();
  if (currentStatusLower === 'cancelled' || currentStatusLower === 'completed') {
    return jsonResponse(
      { error: `${existingEvent.event_status} events cannot be cancelled.` },
      400
    );
  }

  const { data: updatedEvent, error: updateErr } = await dbClient
    .from('events')
    .update({
      event_status: 'Cancelled',
      updated_at: new Date().toISOString(),
    })
    .eq('event_id', eventId)
    .select()
    .single();

  if (updateErr) {
    return jsonResponse(
      { error: `Failed to cancel event: ${updateErr.message}` },
      500
    );
  }

  const auditEntry = `EVENT_CANCELLED_BY_DEPT|${existingEvent.event_id}|${
    existingEvent.title
  }${reason ? `|${reason}` : ''}`.slice(0, 255);

  const actorUserId = Number.isInteger(Number(profile?.user_id))
    ? Number(profile.user_id)
    : null;

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: actorUserId,
    action_performed: auditEntry,
    logged_at: new Date().toISOString(),
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  const targetDeptId = Number(
    existingEvent.organizing_department_id || departmentId || 0
  );
  if (targetDeptId && typeof getUserIdsByRole === 'function') {
    const adviserIds = await getUserIdsByRole(dbClient, 'adviser', targetDeptId);
    if (adviserIds.length > 0 && typeof notifyUsers === 'function') {
      await notifyUsers(dbClient, {
        userIds: adviserIds,
        title: `Event Cancelled: ${existingEvent.title}`,
        message: `${profile.fullname || 'A department officer'} cancelled the event "${existingEvent.title}" (${eventId}).${reason ? ` Reason: ${reason}` : ''}`,
        link: '/adviser/events',
        dedupeKey: `adv-event-cancelled-${eventId}`,
      });
    }
  }

  const { data: activeRegs } = await dbClient
    .from('event_registrations')
    .select('student_id')
    .eq('event_id', eventId)
    .neq('registration_status', 'Cancelled');

  const registeredStudentIds = (activeRegs || [])
    .map((r) => Number(r.student_id))
    .filter((id) => Number.isFinite(id) && id > 0);

  if (registeredStudentIds.length > 0 && typeof notifyUsers === 'function') {
    await notifyUsers(dbClient, {
      userIds: registeredStudentIds,
      title: `Event Cancelled: ${existingEvent.title}`,
      message: `The event "${existingEvent.title}" (${eventId}) you registered for has been cancelled by the organizing department.${reason ? ` Note: ${reason}` : ''}`,
      link: '/students/events',
      dedupeKey: `stu-event-cancelled-${eventId}`,
    });
  }

  return jsonResponse({
    data: {
      event: updatedEvent,
      cancelledByDepartment: true,
      cancellationReason: reason || null,
    },
  });
}

if (action === 'getEventAttendanceAndRegs') {
  const result = await handleGetEventAttendanceAndRegs(
    payload,
    profile,
    dbClient
  );
  if (result.error) {
    return jsonResponse({ error: result.error }, result.status || 400);
  }
  return jsonResponse(result);
}

if (action === 'validateEventRegistration') {
  const result = await handleValidateEventRegistration(
    payload,
    profile,
    dbClient
  );
  if (result.error) {
    return jsonResponse({ error: result.error }, result.status || 400);
  }
  return jsonResponse(result);
}

if (action === 'getPaymentReceiptUrl') {
  const callerId = Number(profile?.user_id ?? 0);
  if (!Number.isInteger(callerId) || callerId <= 0) {
    return jsonResponse(
      { error: 'Unauthorized: Valid session required.' },
      401
    );
  }

  const isStaff = hasAllowedRole(profile, [
    'officer',
    'adviser',
    'isso',
    'admin',
  ]);
  const isOfficer =
    String(profile?.roles?.role_name || profile?.role || '')
      .trim()
      .toLowerCase() === 'officer';
  const officerDeptId = Number(profile?.department_id ?? 0);

  const registrationId = Number(
    payload?.registrationId ?? payload?.registration_id ?? 0
  );
  const rawPath = String(
    payload?.receiptFilePath ??
      payload?.receipt_file_path ??
      payload?.filePath ??
      ''
  ).trim();

  if (
    (!Number.isInteger(registrationId) || registrationId <= 0) &&
    (!isStaff || !rawPath)
  ) {
    return jsonResponse(
      { error: 'registrationId is required.' },
      400
    );
  }

  let regRow = null;
  if (Number.isInteger(registrationId) && registrationId > 0) {
    const { data, error } = await dbClient
      .from('event_registrations')
      .select(
        `
        registration_id,
        event_id,
        student_id,
        receipt_file_path,
        payment_reference_no,
        registration_status,
        events:event_id (
          event_id,
          organizing_department_id
        )
      `
      )
      .eq('registration_id', registrationId)
      .maybeSingle();

    if (error) {
      return jsonResponse(
        { error: `Failed to verify registration: ${error.message}` },
        500
      );
    }
    if (!data) {
      return jsonResponse({ error: 'Registration not found.' }, 404);
    }

    const evObj = Array.isArray(data.events) ? data.events[0] : data.events;
    if (
      isOfficer &&
      officerDeptId &&
      evObj?.organizing_department_id != null &&
      Number(evObj.organizing_department_id) !== officerDeptId
    ) {
      return jsonResponse(
        {
          error:
            'Forbidden: Registration belongs to an event in another department.',
        },
        403
      );
    }

    if (!isStaff && Number(data.student_id) !== callerId) {
      return jsonResponse(
        { error: 'Forbidden: You can only view your own payment receipt.' },
        403
      );
    }
    regRow = data;
  }

  let targetPath = String(regRow?.receipt_file_path || rawPath || '').trim();

  if (!targetPath && regRow?.registration_id) {
    const { data: payLog } = await dbClient
      .from('payment_logs')
      .select('receipt_url')
      .eq('registration_id', regRow.registration_id)
      .not('receipt_url', 'is', null)
      .order('payment_id', { ascending: false })
      .limit(1)
      .maybeSingle();

    targetPath = String(payLog?.receipt_url || '').trim();
  }

  if (!targetPath) {
    return jsonResponse(
      { error: 'No receipt file path found for this registration.' },
      404
    );
  }

  if (/^https?:\/\//i.test(targetPath)) {
    return jsonResponse({
      data: { url: targetPath, signedUrl: targetPath },
    });
  }

  const normalizedObjectPath = targetPath.replace(/^payment-receipts\//i, '');

  const { data: signedData, error: signErr } = await dbClient.storage
    .from('payment-receipts')
    .createSignedUrl(normalizedObjectPath, 60 * 60);

  if (!signErr && signedData?.signedUrl) {
    return jsonResponse({
      data: {
        url: signedData.signedUrl,
        signedUrl: signedData.signedUrl,
        bucket: 'payment-receipts',
        filePath: normalizedObjectPath,
      },
    });
  }

  return jsonResponse(
    { error: 'Unable to generate signed URL for payment receipt.' },
    404
  );
}

if (action === 'getOfficerOverviewDashboard') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile?.department_id
  );
  const { schoolYear, semester: rawSemester } = parseTermFilter(payload);
  const semester =
    String(rawSemester || '').trim().toLowerCase() === 'summer'
      ? ''
      : String(rawSemester || '').trim();

  if (!departmentId) {
    return jsonResponse(
      { error: 'Department ID is required for officer overview.' },
      400
    );
  }

  const termCtx = await resolveMasterlistTermContext(dbClient, departmentId);
  if (termCtx.error) {
    return jsonResponse(
      { error: `Failed to load masterlist terms: ${termCtx.error}` },
      500
    );
  }

  const { error: mlErr, masterlists: scopedMasterlists } =
    await fetchDepartmentMasterlists(dbClient, {
      departmentId,
      schoolYear,
      semester,
    });

  if (mlErr) {
    return jsonResponse(
      { error: `Failed to load department masterlists: ${mlErr.message}` },
      500
    );
  }

  const masterlistMap = new Map(
    (scopedMasterlists ?? []).map((m) => [String(m.masterlist_id), m])
  );
  const masterlistIds = Array.from(masterlistMap.keys());

  let masterlistEntries = [];
  if (masterlistIds.length > 0) {
    const { data: entriesData, error: entriesErr } = await dbClient
      .from('masterlist_entries')
      .select(
        'entry_id, masterlist_id, dwcc_id_number, full_name, course_and_year, email, verification_status, gender'
      )
      .in('masterlist_id', masterlistIds);

    if (entriesErr) {
      return jsonResponse(
        { error: `Failed to load masterlist entries: ${entriesErr.message}` },
        500
      );
    }

    masterlistEntries = (entriesData ?? []).map((entry) => {
      const parentMl = masterlistMap.get(String(entry.masterlist_id));
      return {
        ...entry,
        school_year: parentMl?.school_year ?? '',
        semester: parentMl?.semester ?? '',
      };
    });
  }

  const [
    { data: eventsData, error: eventsErr },
    { data: venuesData, error: venuesErr },
    { data: auditLogsData, error: logsErr },
  ] = await Promise.all([
    dbClient
      .from('events')
      .select(
        `
        event_id,
        title,
        description,
        modality,
        school_year,
        semester,
        is_paid_event,
        registration_fee,
        audience_scope,
        requirement_type,
        required_year_level,
        fine_points,
        max_registration_limit,
        registration_deadline,
        registration_status,
        event_status,
        evaluation_unlocked,
        created_at,
        updated_at,
        organizing_department_id,
        created_by_officer_id,
        template_id,
        facility_clearances (
          clearance_id,
          venue_id,
          event_date,
          start_time,
          end_time,
          clearance_status,
          reviewed_by_admin_id,
          reviewed_at,
          remarks,
          created_at,
          venues ( venue_id, venue_name, max_capacity, is_active )
        ),
        event_registrations ( registration_id, student_id, registration_status ),
        attendance_logs ( attendance_id, student_id, participant_type )
        `
      )
      .eq('organizing_department_id', departmentId)
      .order('created_at', { ascending: false }),
    dbClient
      .from('venues')
      .select('venue_id, venue_name, max_capacity, is_active')
      .order('venue_name', { ascending: true }),
    dbClient
      .from('audit_logs')
      .select('log_id, user_id, action_performed, logged_at')
      .or(
        [
          'action_performed.ilike.EVENT_PUBLISHED|%',
          'action_performed.ilike.EVENT_DRAFT_CREATED|%',
          'action_performed.ilike.EVENT_DRAFT_SAVED|%',
          'action_performed.ilike.EVENT_SETUP_DRAFT_SAVED|%',
          'action_performed.ilike.EVENT_REJECTED|%',
          'action_performed.ilike.EVENT_PROPOSAL_REJECTED|%',
          'action_performed.ilike.EVENT_DECLINED|%',
          'action_performed.ilike.EVENT_CANCELLED_BY_DEPT|%',
          'action_performed.ilike.EVENT_CANCELLED|%',
          'action_performed.ilike.EVENT_UNPUBLISHED|%',
          'action_performed.ilike.MASTERLIST_ENTRY_EXCLUDED|%',
        ].join(',')
      )
      .order('logged_at', { ascending: false }),
  ]);

  if (eventsErr || venuesErr || logsErr) {
    return jsonResponse(
      {
        error:
          eventsErr?.message ||
          venuesErr?.message ||
          logsErr?.message ||
          'Failed to load officer overview data.',
      },
      500
    );
  }

  const excludedIds = [];
  (auditLogsData || []).forEach((log) => {
    const [code, id] = String(log.action_performed || '').split('|');
    if (code === 'MASTERLIST_ENTRY_EXCLUDED' && id) {
      excludedIds.push(id);
    }
  });

  const PENDING_CLEARANCE_SET = new Set([
    'pending',
    'pending queue',
    'pending review',
  ]);
  const REJECTED_CLEARANCE_SET = new Set(['rejected', 'declined']);
  const CANCELLED_SET = new Set(['cancelled', 'canceled']);

  const scopedEvents = (eventsData ?? []).filter((ev) => {
    const evSem = String(ev?.semester || '').trim().toLowerCase();
    if (evSem === 'summer') return false;
    return eventMatchesTerm(ev, schoolYear, semester);
  });

  const eventRequestBuckets = {
    pending: [],
    approved: [],
    rejected: [],
    cancelled: [],
  };
  const facilityRequestBuckets = {
    pending: [],
    approved: [],
    rejected: [],
    cancelled: [],
  };

  scopedEvents.forEach((ev) => {
    const clearances = (
      Array.isArray(ev.facility_clearances)
        ? ev.facility_clearances
        : ev.facility_clearances
          ? [ev.facility_clearances]
          : []
    ).filter(
      (fc) =>
        String(fc?.clearance_status || '').trim().toLowerCase() !== 'superseded'
    );

    const hasPendingClearance = clearances.some((fc) =>
      PENDING_CLEARANCE_SET.has(
        String(fc?.clearance_status || '').trim().toLowerCase()
      )
    );
    const hasRejectedClearance = clearances.some((fc) =>
      REJECTED_CLEARANCE_SET.has(
        String(fc?.clearance_status || '').trim().toLowerCase()
      )
    );

    const evStatus = String(ev?.event_status || '').trim().toLowerCase();

    if (CANCELLED_SET.has(evStatus)) {
      eventRequestBuckets.cancelled.push(ev);
    } else if (hasRejectedClearance) {
      eventRequestBuckets.rejected.push(ev);
    } else if (evStatus === 'unpublished' || hasPendingClearance) {
      eventRequestBuckets.pending.push(ev);
    } else if (evStatus === 'published' || evStatus === 'completed') {
      eventRequestBuckets.approved.push(ev);
    }

    clearances.forEach((fc) => {
      const fcStatus = String(fc?.clearance_status || '').trim().toLowerCase();
      const enrichedFc = {
        ...fc,
        event_id: ev.event_id,
        event_title: ev.title,
        school_year: ev.school_year,
        semester: ev.semester,
      };

      if (CANCELLED_SET.has(fcStatus)) {
        facilityRequestBuckets.cancelled.push(enrichedFc);
      } else if (REJECTED_CLEARANCE_SET.has(fcStatus)) {
        facilityRequestBuckets.rejected.push(enrichedFc);
      } else if (!fcStatus || PENDING_CLEARANCE_SET.has(fcStatus)) {
        facilityRequestBuckets.pending.push(enrichedFc);
      } else if (fcStatus === 'approved') {
        facilityRequestBuckets.approved.push(enrichedFc);
      }
    });
  });

  const filteredSemesters = Array.from(
    new Set([
      '1st Semester',
      '2nd Semester',
      ...(termCtx.availableSemesters ?? []).filter(
        (s) => String(s || '').trim().toLowerCase() !== 'summer'
      ),
    ])
  );

  return jsonResponse({
    data: {
      scopedSchoolYear: schoolYear,
      scopedSemester: semester,
      activeMasterlist: termCtx.activeMasterlist,
      availableSchoolYears: termCtx.availableSchoolYears,
      availableSemesters: filteredSemesters,
      masterlists: scopedMasterlists,
      masterlistEntries,
      excludedIds,
      events: scopedEvents,
      eventRequests: [
        ...eventRequestBuckets.pending,
        ...eventRequestBuckets.approved,
        ...eventRequestBuckets.rejected,
      ],
      eventRequestBuckets,
      facilityRequests: [
        ...facilityRequestBuckets.pending,
        ...facilityRequestBuckets.approved,
        ...facilityRequestBuckets.rejected,
      ],
      facilityRequestBuckets,
      venues: venuesData ?? [],
      auditLogs: auditLogsData ?? [],
    },
  });
}

if (action === 'getOfficerMasterlistRoster') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile.department_id
  );
  const { schoolYear, semester } = parseTermFilter(payload);
  const requestedMasterlistId = Number(
    payload?.masterlistId ?? payload?.masterlist_id ?? 0
  );
  const requestedScope =
    payload?.rosterScope === 'previous'
      ? 'previous'
      : payload?.rosterScope === 'all'
        ? 'all'
        : 'active';

  if (!departmentId) {
    return jsonResponse(
      { error: 'Department ID is required to load the masterlist roster.' },
      400
    );
  }

  const { data: usersData, error: usersErr } = await dbClient
    .from('users')
    .select(
      `
      user_id,
      dwcc_id_number,
      fullname,
      email,
      account_status,
      rfid_tag_uid,
      department_id,
      school_year,
      created_at,
      departments:department_id ( department_id, department_code, department_name, max_year_level ),
      roles:role_id ( role_id, role_name )
      `
    )
    .eq('department_id', departmentId);

  if (usersErr) {
    return jsonResponse(
      { error: `Failed to load department users: ${usersErr.message}` },
      500
    );
  }

  const { students, excludedIds } = partitionDepartmentUsers(usersData || []);

  let matchingLists = [];
  let targetTerm = { schoolYear: schoolYear || '', semester: semester || '' };
  let scope = requestedScope;

  if (requestedMasterlistId > 0) {
    const { data: specificList, error: specificErr } = await dbClient
      .from('masterlists')
      .select(
        'masterlist_id, department_id, uploaded_by_officer_id, school_year, semester, file_name, is_active, uploaded_at'
      )
      .eq('masterlist_id', requestedMasterlistId)
      .eq('department_id', departmentId)
      .maybeSingle();

    if (specificErr) {
      return jsonResponse(
        {
          error: `Failed to load selected masterlist: ${specificErr.message}`,
        },
        500
      );
    }

    if (!specificList) {
      return jsonResponse(
        {
          error: 'Selected masterlist batch was not found for this department.',
        },
        404
      );
    }

    matchingLists = [specificList];
    targetTerm = {
      schoolYear: specificList.school_year || '',
      semester: specificList.semester || '',
    };
    scope = specificList.is_active ? 'active' : 'previous';
  } else if (requestedScope === 'all') {
    let allQuery = dbClient
      .from('masterlists')
      .select(
        'masterlist_id, department_id, uploaded_by_officer_id, school_year, semester, file_name, is_active, uploaded_at'
      )
      .eq('department_id', departmentId)
      .order('uploaded_at', { ascending: false });

    if (schoolYear) {
      allQuery = allQuery.eq('school_year', schoolYear);
    }
    if (semester) {
      allQuery = allQuery.eq('semester', semester);
    }

    const { data: allLists, error: allErr } = await allQuery;
    if (allErr) {
      return jsonResponse(
        { error: `Failed to load masterlists: ${allErr.message}` },
        500
      );
    }

    matchingLists = allLists || [];
    targetTerm = {
      schoolYear: schoolYear || matchingLists[0]?.school_year || '',
      semester: semester || matchingLists[0]?.semester || '',
    };
    scope = 'all';
  } else {
    const resolved = await resolveMasterlistsForScope(dbClient, {
      departmentId,
      schoolYear,
      semester,
      rosterScope: requestedScope,
    });

    if (resolved.error) {
      return jsonResponse(
        { error: `Failed to load masterlists: ${resolved.error.message}` },
        500
      );
    }

    matchingLists = resolved.masterlists || [];
    targetTerm = resolved.targetTerm || { schoolYear: '', semester: '' };
    scope = resolved.scope || requestedScope;
  }

  const activeMasterlist = matchingLists[0] || null;
  const masterlistIds = matchingLists
    .map((m) => m.masterlist_id)
    .filter((id) => id !== null && id !== undefined);

  let entries = [];
  if (masterlistIds.length > 0) {
    const { data: entriesData, error: entriesErr } = await dbClient
      .from('masterlist_entries')
      .select(
        'entry_id, masterlist_id, dwcc_id_number, full_name, course_and_year, email, verification_status, gender'
      )
      .in('masterlist_id', masterlistIds)
      .order('entry_id', { ascending: true });

    if (entriesErr) {
      return jsonResponse(
        { error: `Failed to load masterlist entries: ${entriesErr.message}` },
        500
      );
    }

    const excludedSet = new Set(
      (excludedIds || []).map((id) => String(id).trim().toLowerCase())
    );
    const userById = new Map();
    const userByEmail = new Map();

    students.forEach((st) => {
      if (st.dwcc_id_number) {
        userById.set(String(st.dwcc_id_number).trim().toLowerCase(), st);
      }
      if (st.email) {
        userByEmail.set(String(st.email).trim().toLowerCase(), st);
      }
    });

    entries = (entriesData || [])
      .filter((entry) => {
        const idNorm = String(entry.dwcc_id_number || '').trim().toLowerCase();
        return Boolean(idNorm) && !excludedSet.has(idNorm);
      })
      .map((entry) => {
        const idNorm = String(entry.dwcc_id_number || '').trim().toLowerCase();
        const emailNorm = String(entry.email || '').trim().toLowerCase();
        const matchedUser =
          (idNorm && userById.get(idNorm)) ||
          (emailNorm && userByEmail.get(emailNorm)) ||
          null;

        return {
          ...entry,
          has_account: Boolean(matchedUser),
          account_status: matchedUser?.account_status || null,
          account_email: matchedUser?.email || entry.email || null,
          user_id: matchedUser?.user_id || null,
        };
      });
  }

  return jsonResponse({
    data: {
      rosterScope: scope,
      selectedMasterlistId: activeMasterlist?.masterlist_id ?? null,
      targetTerm: {
        schoolYear: schoolYear || targetTerm?.schoolYear || '',
        semester: semester || targetTerm?.semester || '',
      },
      masterlist: activeMasterlist,
      masterlists: matchingLists,
      entries,
      students,
      excludedIds,
    },
  });
}

if (action === 'getDepartmentMasterlist') {
  if (!hasAllowedRole(profile, ['officer', 'admin', 'superadmin'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer or Admin access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.department_id ?? payload?.departmentId ?? profile?.department_id ?? 0
  );
  if (!Number.isInteger(departmentId) || departmentId <= 0) {
    return jsonResponse(
      { error: 'Department ID is required to load the department masterlist.' },
      400
    );
  }

  const rawSY = String(
    payload?.school_year ?? payload?.schoolYear ?? ''
  ).trim();
  const schoolYear =
    typeof normalizeSchoolYear === 'function'
      ? normalizeSchoolYear(rawSY)
      : rawSY.replace(/\s*[–—-]\s*/g, '-');

  const rawSem = String(payload?.semester ?? '').trim();
  const semester = rawSem.toLowerCase().includes('summer') ? '' : rawSem;

  // 1. Fetch active masterlist headers for the department & term + non-student IDs
  let mlQuery = dbClient
    .from('masterlists')
    .select(
      'masterlist_id, department_id, uploaded_by_officer_id, school_year, semester, file_name, is_active, uploaded_at'
    )
    .eq('department_id', departmentId)
    .eq('is_active', true)
    .order('uploaded_at', { ascending: false });

  if (schoolYear && schoolYear !== 'ALL') {
    mlQuery = mlQuery.eq('school_year', schoolYear);
  }
  if (semester && semester !== 'ALL') {
    mlQuery = mlQuery.eq('semester', semester);
  }

  const [
    { data: mlRows, error: mlErr },
    { data: nonStudents, error: nonStudErr },
  ] = await Promise.all([
    mlQuery,
    dbClient
      .from('users')
      .select('dwcc_id_number, roles:role_id ( role_name )')
      .not('dwcc_id_number', 'is', null),
  ]);

  if (mlErr || nonStudErr) {
    return jsonResponse(
      {
        error:
          mlErr?.message ||
          nonStudErr?.message ||
          'Failed to load department masterlist.',
      },
      500
    );
  }

  const excludedIdSet = new Set(
    (nonStudents || [])
      .filter((u) => {
        const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
        const rName = String(roleObj?.role_name || '').trim().toLowerCase();
        return rName && rName !== 'student';
      })
      .map((u) => String(u.dwcc_id_number || '').trim().toLowerCase())
      .filter(Boolean)
  );

  const activeLists = (mlRows || []).filter(
    (m) => !String(m?.semester || '').trim().toLowerCase().includes('summer')
  );
  const mlIds = activeLists
    .map((m) => m.masterlist_id)
    .filter((id) => id !== null && id !== undefined);

  const semesterByMasterlistId = new Map(
    activeLists.map((m) => [
      Number(m.masterlist_id),
      String(m.semester || '').trim(),
    ])
  );

  let entries = [];
  if (mlIds.length > 0) {
    const { data: entryRows, error: entryErr } = await dbClient
      .from('masterlist_entries')
      .select(
        'entry_id, masterlist_id, dwcc_id_number, full_name, course_and_year, gender, email, verification_status'
      )
      .in('masterlist_id', mlIds)
      .neq('verification_status', 'Inactive')
      .order('entry_id', { ascending: true });

    if (entryErr) {
      return jsonResponse(
        { error: `Failed to load masterlist entries: ${entryErr.message}` },
        500
      );
    }

    entries = (entryRows || [])
      .filter((row) => {
        const idNorm = String(row?.dwcc_id_number || '').trim().toLowerCase();
        return Boolean(idNorm) && !excludedIdSet.has(idNorm);
      })
      .map((row) => ({
        ...row,
        fullname: row.full_name || '',
        _semester: semesterByMasterlistId.get(Number(row.masterlist_id)) || '',
      }));
  }

  return jsonResponse({
    data: {
      masterlist: activeLists[0] || null,
      masterlists: activeLists,
      entries,
      masterlist_entries: entries,
      roster: entries,
      total_active_students: entries.length,
    },
  });
}

if (action === 'getOfficerEventAttendees') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.department_id ?? payload?.departmentId ?? profile?.department_id ?? 0
  );
  if (!Number.isInteger(departmentId) || departmentId <= 0) {
    return jsonResponse(
      { error: 'Department ID is required to load event attendees.' },
      400
    );
  }

  const eventId = String(payload?.event_id ?? payload?.eventId ?? '').trim();
  if (!eventId) {
    return jsonResponse({ error: 'Event ID is required.' }, 400);
  }

  // 1. Verify the event exists and belongs to the officer's department
  const { data: eventRow, error: evErr } = await dbClient
    .from('events')
    .select('event_id, title, organizing_department_id, school_year, semester')
    .eq('event_id', eventId)
    .maybeSingle();

  if (evErr) {
    return jsonResponse(
      { error: `Failed to load event: ${evErr.message}` },
      500
    );
  }
  if (!eventRow) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }
  if (Number(eventRow.organizing_department_id) !== departmentId) {
    return jsonResponse(
      { error: 'Forbidden: Event does not belong to your department.' },
      403
    );
  }

  // 2. Fetch attendance_logs (joined with users via attendance_logs_student_id_fkey)
  //    and event_registrations in parallel
  const [
    { data: attRows, error: attErr },
    { data: regRows, error: regErr },
  ] = await Promise.all([
    dbClient
      .from('attendance_logs')
      .select(
        `
        attendance_id,
        event_id,
        student_id,
        dwcc_id_number,
        participant_type,
        check_in_timestamp,
        users!attendance_logs_student_id_fkey (
          user_id,
          dwcc_id_number,
          fullname,
          email,
          department_id
        )
        `
      )
      .eq('event_id', eventId)
      .order('check_in_timestamp', { ascending: false }),
    dbClient
      .from('event_registrations')
      .select('registration_id, student_id, registration_status')
      .eq('event_id', eventId),
  ]);

  if (attErr || regErr) {
    return jsonResponse(
      {
        error:
          attErr?.message ||
          regErr?.message ||
          'Failed to load event attendees.',
      },
      500
    );
  }

  const activeRegStudentIds = new Set(
    (regRows || [])
      .filter(
        (r) =>
          !['cancelled', 'payment rejected'].includes(
            String(r?.registration_status || '').trim().toLowerCase()
          )
      )
      .map((r) => (r?.student_id != null ? String(r.student_id) : ''))
      .filter(Boolean)
  );

  // 3. Collect all DWCC ID numbers to fetch course_and_year (and fallback full_name)
  //    from masterlist_entries
  const dwccIds = Array.from(
    new Set(
      (attRows || [])
        .map((row) => {
          const u = Array.isArray(row.users) ? row.users[0] : row.users;
          return String(row.dwcc_id_number || u?.dwcc_id_number || '').trim();
        })
        .filter(Boolean)
    )
  );

  const masterlistByDwcc = new Map();
  if (dwccIds.length > 0) {
    const { data: mlRows } = await dbClient
      .from('masterlist_entries')
      .select('entry_id, dwcc_id_number, full_name, course_and_year')
      .in('dwcc_id_number', dwccIds)
      .order('entry_id', { ascending: false });

    for (const ml of mlRows || []) {
      const id = String(ml?.dwcc_id_number || '').trim();
      if (id && !masterlistByDwcc.has(id)) {
        masterlistByDwcc.set(id, ml);
      }
    }
  }

  // 4. Normalize each attendance record for OfficerReports.jsx
  const attendees = (attRows || []).map((row) => {
    const u = Array.isArray(row.users) ? row.users[0] : row.users;
    const dwccId = String(
      row.dwcc_id_number || u?.dwcc_id_number || ''
    ).trim();
    const ml = dwccId ? masterlistByDwcc.get(dwccId) : null;

    const fullname =
      String(u?.fullname || ml?.full_name || '').trim() ||
      (row.student_id != null
        ? `Student #${row.student_id}`
        : dwccId || 'Unnamed Attendee');

    const stuKey = row.student_id != null ? String(row.student_id) : '';
    const rawType = String(row.participant_type || '').trim().toLowerCase();
    const isPreReg =
      rawType.includes('pre-registered') ||
      rawType.includes('registered') ||
      (stuKey && activeRegStudentIds.has(stuKey));

    return {
      attendance_id: row.attendance_id,
      event_id: row.event_id,
      student_id: row.student_id ?? null,
      dwcc_id_number: dwccId || '—',
      fullname,
      course_and_year: String(ml?.course_and_year || '').trim() || '—',
      participant_type: isPreReg ? 'Pre-Registered' : 'Walk-In',
      checked_in_at: row.check_in_timestamp || null,
    };
  });

  return jsonResponse({
    data: {
      event_id: eventRow.event_id,
      title: eventRow.title,
      attendees,
      attendance_logs: attendees,
    },
  });
}

if (action === 'getEventAttendanceLogs') {
  if (!hasAllowedRole(profile, ['officer', 'adviser', 'isso', 'admin'])) {
    return jsonResponse(
      { error: 'Forbidden: Staff access required.' },
      403
    );
  }

  const eventId = String(payload?.event_id ?? payload?.eventId ?? '').trim();
  if (!eventId) {
    return jsonResponse({ error: 'Event ID is required.' }, 400);
  }

  // 1. Fetch event details and enforce department scope for officers
  const { data: eventRow, error: evErr } = await dbClient
    .from('events')
    .select(
      'event_id, title, organizing_department_id, school_year, semester, audience_scope, event_status, evaluation_unlocked'
    )
    .eq('event_id', eventId)
    .maybeSingle();

  if (evErr) {
    return jsonResponse(
      { error: `Failed to load event: ${evErr.message}` },
      500
    );
  }
  if (!eventRow) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }

  const roleLower = String(profile?.role_name || profile?.role || '')
    .trim()
    .toLowerCase();
  if (
    roleLower === 'officer' &&
    profile?.department_id &&
    Number(eventRow.organizing_department_id) !== Number(profile.department_id)
  ) {
    return jsonResponse(
      { error: 'Forbidden: Event does not belong to your department.' },
      403
    );
  }

  // 2. Fetch attendance_logs (with explicit FK joins for student & verifying officer)
  //    and event_registrations in parallel
  const [
    { data: attRows, error: attErr },
    { data: regRows, error: regErr },
  ] = await Promise.all([
    dbClient
      .from('attendance_logs')
      .select(
        `
        attendance_id,
        event_id,
        student_id,
        dwcc_id_number,
        check_in_timestamp,
        participant_type,
        verified_by_officer_id,
        users!attendance_logs_student_id_fkey (
          user_id,
          dwcc_id_number,
          fullname,
          email,
          department_id,
          departments:department_id (
            department_id,
            department_code,
            department_name
          )
        ),
        verified_by:users!attendance_logs_verified_by_officer_id_fkey (
          user_id,
          fullname
        )
        `
      )
      .eq('event_id', eventId)
      .order('check_in_timestamp', { ascending: false }),
    dbClient
      .from('event_registrations')
      .select('registration_id, student_id, registration_status')
      .eq('event_id', eventId),
  ]);

  if (attErr || regErr) {
    return jsonResponse(
      {
        error:
          attErr?.message ||
          regErr?.message ||
          'Failed to load event attendance logs.',
      },
      500
    );
  }

  const activeRegStudentIds = new Set(
    (regRows || [])
      .filter(
        (r) =>
          !['cancelled', 'payment rejected'].includes(
            String(r?.registration_status || '').trim().toLowerCase()
          )
      )
      .map((r) => (r?.student_id != null ? String(r.student_id) : ''))
      .filter(Boolean)
  );

  // 3. Look up course_and_year and fallback full_name from masterlist_entries
  const dwccIds = Array.from(
    new Set(
      (attRows || [])
        .map((row) => {
          const u = Array.isArray(row.users) ? row.users[0] : row.users;
          return String(row.dwcc_id_number || u?.dwcc_id_number || '').trim();
        })
        .filter(Boolean)
    )
  );

  const masterlistByDwcc = new Map();
  if (dwccIds.length > 0) {
    const { data: mlRows } = await dbClient
      .from('masterlist_entries')
      .select('entry_id, dwcc_id_number, full_name, course_and_year')
      .in('dwcc_id_number', dwccIds)
      .order('entry_id', { ascending: false });

    for (const ml of mlRows || []) {
      const id = String(ml?.dwcc_id_number || '').trim();
      if (id && !masterlistByDwcc.has(id)) {
        masterlistByDwcc.set(id, ml);
      }
    }
  }

  // 4. Format rows so both raw nested objects and flattened fields are available
  const formattedLogs = (attRows || []).map((row) => {
    const u = Array.isArray(row.users) ? row.users[0] : row.users;
    const deptObj = Array.isArray(u?.departments)
      ? u.departments[0]
      : u?.departments;
    const verifier = Array.isArray(row.verified_by)
      ? row.verified_by[0]
      : row.verified_by;

    const dwccId = String(
      row.dwcc_id_number || u?.dwcc_id_number || ''
    ).trim();
    const ml = dwccId ? masterlistByDwcc.get(dwccId) : null;

    const fullname =
      String(u?.fullname || ml?.full_name || '').trim() ||
      (row.student_id != null
        ? `Student #${row.student_id}`
        : dwccId || 'Unnamed Attendee');

    const stuKey = row.student_id != null ? String(row.student_id) : '';
    const rawType = String(row.participant_type || '').trim().toLowerCase();
    const isPreReg =
      rawType.includes('pre-registered') ||
      rawType.includes('registered') ||
      (stuKey && activeRegStudentIds.has(stuKey));

    return {
      attendance_id: row.attendance_id,
      event_id: row.event_id,
      student_id: row.student_id ?? null,
      dwcc_id_number: dwccId || '—',
      fullname,
      email: u?.email || null,
      course_and_year: String(ml?.course_and_year || '').trim() || '—',
      department_code: deptObj?.department_code || null,
      department_name: deptObj?.department_name || null,
      participant_type: isPreReg ? 'Pre-Registered Attendee' : 'Walk-in Attendee',
      participant_category: isPreReg ? 'Pre-Registered' : 'Walk-In',
      check_in_timestamp: row.check_in_timestamp,
      checked_in_at: row.check_in_timestamp,
      verified_by_officer_id: row.verified_by_officer_id,
      verified_by_name: verifier?.fullname || null,
      users: u || null,
    };
  });

  return jsonResponse({
    data: {
      event: eventRow,
      attendanceLogs: formattedLogs,
      attendance_logs: formattedLogs,
      attendees: formattedLogs,
      total_attended: formattedLogs.length,
    },
  });
}

if (action === 'getOfficerMasterlistHistory') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile.department_id
  );
  const { schoolYear, semester } = parseTermFilter(payload);

  if (!departmentId) {
    return jsonResponse(
      {
        error: 'Department ID is required to load masterlist upload history.',
      },
      400
    );
  }

  const [
    { data: usersData, error: usersErr },
    { error: mlErr, masterlists: masterlistsData },
  ] = await Promise.all([
    dbClient
      .from('users')
      .select(
        'user_id, dwcc_id_number, email, account_status, roles:role_id ( role_name )'
      )
      .eq('department_id', departmentId),
    fetchDepartmentMasterlists(dbClient, {
      departmentId,
      schoolYear,
      semester,
      includeEntries: true,
    }),
  ]);

  if (usersErr || mlErr) {
    return jsonResponse(
      {
        error:
          usersErr?.message ||
          mlErr?.message ||
          'Failed to load masterlist upload history.',
      },
      500
    );
  }

  const registeredStudentIds = new Set();
  const registeredStudentEmails = new Set();
  const excludedNonStudentIds = new Set();

  (usersData || []).forEach((u) => {
    const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
    const roleName = String(roleObj?.role_name || '').toLowerCase();
    const idNorm = String(u.dwcc_id_number || '').trim().toLowerCase();
    const emailNorm = String(u.email || '').trim().toLowerCase();

    if (
      roleName.includes('adviser') ||
      roleName.includes('admin') ||
      roleName.includes('officer')
    ) {
      if (idNorm) excludedNonStudentIds.add(idNorm);
    } else {
      if (idNorm) registeredStudentIds.add(idNorm);
      if (emailNorm) registeredStudentEmails.add(emailNorm);
    }
  });

  const history = (masterlistsData || []).map((row, index) => {
    const studentEntries = (row.masterlist_entries || []).filter((entry) => {
      const idNorm = String(entry.dwcc_id_number || '').trim().toLowerCase();
      return Boolean(idNorm) && !excludedNonStudentIds.has(idNorm);
    });

    const withoutAccountCount = studentEntries.filter((entry) => {
      const idNorm = String(entry.dwcc_id_number || '').trim().toLowerCase();
      const emailNorm = String(entry.email || '').trim().toLowerCase();
      const hasAccount =
        (idNorm && registeredStudentIds.has(idNorm)) ||
        (emailNorm && registeredStudentEmails.has(emailNorm));
      return !hasAccount;
    }).length;

    const cleanSY = normalizeSchoolYear(row.school_year);
    const cleanSemester = String(row.semester || '').trim();
    const isActive = Boolean(row.is_active);

    return {
      id: row.masterlist_id,
      masterlist_id: row.masterlist_id,
      department_id: row.department_id ?? departmentId,
      uploaded_by_officer_id: row.uploaded_by_officer_id ?? null,
      file_name: row.file_name,
      fileName: row.file_name,
      school_year: cleanSY,
      schoolYear: cleanSY,
      semester: cleanSemester,
      is_active: isActive,
      isActive,
      uploaded_at: row.uploaded_at,
      rowsParsed: studentEntries.length,
      totalEntries: studentEntries.length,
      matchedCount: studentEntries.length - withoutAccountCount,
      withoutAccountCount,
      isWarningSubtitle: withoutAccountCount > 0,
      subtitle:
        withoutAccountCount > 0
          ? `${withoutAccountCount} ${
              withoutAccountCount === 1 ? 'student has' : 'students have'
            } not created an account yet`
          : isActive
            ? 'Active roster · All accounts registered'
            : 'Inactive / Previous version',
      status: withoutAccountCount > 0 ? 'Unmatched' : 'Matched',
      isLatest: index === 0,
    };
  });

  return jsonResponse({
    data: { history, masterlists: masterlistsData ?? [] },
  });
}

if (action === 'updateMasterlistEntry') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile.department_id
  );
  const entryId = Number(payload?.entryId ?? payload?.entry_id ?? 0);

  if (!departmentId || !entryId) {
    return jsonResponse(
      {
        error: 'Department ID and Entry ID are required to update a masterlist entry.',
      },
      400
    );
  }

  // 1. Load existing masterlist entry
  const { data: existingEntry, error: entryLookupErr } = await dbClient
    .from('masterlist_entries')
    .select(
      'entry_id, masterlist_id, dwcc_id_number, full_name, course_and_year, gender, email, verification_status'
    )
    .eq('entry_id', entryId)
    .maybeSingle();

  if (entryLookupErr) {
    return jsonResponse(
      { error: `Failed to load masterlist entry: ${entryLookupErr.message}` },
      500
    );
  }

  if (!existingEntry) {
    return jsonResponse(
      { error: 'Masterlist entry was not found.' },
      404
    );
  }

  // 2. Verify parent masterlist belongs to the officer's department
  const { data: parentMasterlist, error: mlLookupErr } = await dbClient
    .from('masterlists')
    .select('masterlist_id, department_id, school_year, semester, file_name, is_active')
    .eq('masterlist_id', existingEntry.masterlist_id)
    .eq('department_id', departmentId)
    .maybeSingle();

  if (mlLookupErr) {
    return jsonResponse(
      { error: `Failed to verify parent masterlist: ${mlLookupErr.message}` },
      500
    );
  }

  if (!parentMasterlist) {
    return jsonResponse(
      { error: 'Forbidden: Masterlist entry does not belong to your department.' },
      403
    );
  }

  // 3. Extract and normalize incoming fields (fallback to existing values if omitted)
  const rawStudentId =
    payload?.dwcc_id_number ??
    payload?.dwccIdNumber ??
    payload?.student_number ??
    existingEntry.dwcc_id_number;
  const rawFullName =
    payload?.full_name ??
    payload?.fullName ??
    existingEntry.full_name;
  const rawEmail =
    payload?.email ??
    payload?.dwcc_gmail ??
    payload?.gmail ??
    existingEntry.email;

  const explicitCourseAndYear = String(
    payload?.course_and_year ?? payload?.courseAndYear ?? ''
  ).trim();
  const explicitCourse = String(payload?.course ?? '').trim();
  const explicitYearLevel = String(
    payload?.year_level ?? payload?.yearLevel ?? ''
  ).trim();

  const resolvedCourseAndYear =
    explicitCourseAndYear ||
    (explicitCourse && explicitYearLevel
      ? `${explicitCourse} - ${explicitYearLevel}`
      : explicitCourse || explicitYearLevel || existingEntry.course_and_year || '');

  const rawGender = payload?.gender ?? existingEntry.gender;

  const cleanStudentId = String(rawStudentId || '').trim();
  const cleanFullName = String(rawFullName || '').trim().replace(/\s+/g, ' ');
  const cleanEmail = String(rawEmail || '').trim().toLowerCase();
  const cleanCourseAndYear = String(resolvedCourseAndYear || '').trim();
  const cleanGenderLower = String(rawGender || '').trim().toLowerCase();
  const normalizedGender =
    cleanGenderLower === 'm' || cleanGenderLower === 'male'
      ? 'Male'
      : cleanGenderLower === 'f' || cleanGenderLower === 'female'
        ? 'Female'
        : '';

  // 4. Validate required fields & formats
  const validationErrors = [];

  if (!cleanStudentId || !/^[a-zA-Z0-9-]{3,30}$/.test(cleanStudentId)) {
    validationErrors.push(
      'Invalid Student I.D. No. Use 3-30 letters, numbers, or hyphens.'
    );
  }

  const nameParts = cleanFullName.split(',');
  if (
    nameParts.length !== 2 ||
    !nameParts[0].trim() ||
    !nameParts[1].trim()
  ) {
    validationErrors.push(
      'Invalid Full Name. Use format: Lastname, firstname secondname [middle name].'
    );
  }

  const dwccEmailRegex = /^[a-z0-9._%+-]+@(?:[a-z0-9-]+\.)*dwcc\.edu\.ph$/i;
  if (!cleanEmail || !dwccEmailRegex.test(cleanEmail)) {
    validationErrors.push(
      'Invalid DWCC Gmail. Must be a valid @dwcc.edu.ph email address.'
    );
  }

  if (!cleanCourseAndYear) {
    validationErrors.push('Course and Year Level cannot be blank.');
  }

  if (!normalizedGender) {
    validationErrors.push('Gender must be Male or Female.');
  }

  if (validationErrors.length > 0) {
    return jsonResponse(
      { error: validationErrors.join(' ') },
      400
    );
  }

  // 5. Check for duplicates within the same masterlist_id
  const { data: siblingEntries, error: siblingErr } = await dbClient
    .from('masterlist_entries')
    .select('entry_id, dwcc_id_number, email')
    .eq('masterlist_id', existingEntry.masterlist_id)
    .neq('entry_id', entryId);

  if (siblingErr) {
    return jsonResponse(
      { error: `Failed to check duplicate entries: ${siblingErr.message}` },
      500
    );
  }

  const idLower = cleanStudentId.toLowerCase();
  const duplicateId = (siblingEntries || []).some(
    (s) => String(s.dwcc_id_number || '').trim().toLowerCase() === idLower
  );
  if (duplicateId) {
    return jsonResponse(
      { error: `Student I.D. No. "${cleanStudentId}" already exists in this masterlist.` },
      409
    );
  }

  const duplicateEmail = (siblingEntries || []).some(
    (s) => String(s.email || '').trim().toLowerCase() === cleanEmail
  );
  if (duplicateEmail) {
    return jsonResponse(
      { error: `DWCC Gmail "${cleanEmail}" is already assigned to another entry in this masterlist.` },
      409
    );
  }

  // 6. Re-evaluate account match in users table
  const { data: deptUsers } = await dbClient
    .from('users')
    .select('user_id, dwcc_id_number, email, account_status')
    .eq('department_id', departmentId);

  const matchedUser = (deptUsers || []).find((u) => {
    const uId = String(u.dwcc_id_number || '').trim().toLowerCase();
    const uEmail = String(u.email || '').trim().toLowerCase();
    return (uId && uId === idLower) || (uEmail && uEmail === cleanEmail);
  });

  const nextVerificationStatus = matchedUser ? 'Matched' : 'Pending';

  // 7. Update masterlist_entries
  const { data: updatedEntry, error: updateErr } = await dbClient
    .from('masterlist_entries')
    .update({
      dwcc_id_number: cleanStudentId,
      full_name: cleanFullName,
      email: cleanEmail,
      course_and_year: cleanCourseAndYear,
      gender: normalizedGender,
      verification_status: nextVerificationStatus,
    })
    .eq('entry_id', entryId)
    .select(
      'entry_id, masterlist_id, dwcc_id_number, full_name, course_and_year, gender, email, verification_status'
    )
    .single();

  if (updateErr) {
    return jsonResponse(
      { error: `Failed to update masterlist entry: ${updateErr.message}` },
      500
    );
  }

  // 8. Optional audit log entry (non-blocking if audit_logs insert fails)
  if (profile?.user_id) {
    await dbClient.from('audit_logs').insert({
      user_id: profile.user_id,
      action_performed: `MASTERLIST_ENTRY_UPDATED|${entryId}|${cleanStudentId}`,
    });
  }

  return jsonResponse({
    data: {
      entry: {
        ...updatedEntry,
        has_account: Boolean(matchedUser),
        account_status: matchedUser?.account_status || null,
        user_id: matchedUser?.user_id || null,
      },
    },
  });
}

if (action === 'saveOfficerMasterlist') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile.department_id
  );
  const { schoolYear, semester } = parseTermFilter(payload);
  const fileName = String(
    payload?.fileName ?? payload?.file_name ?? 'masterlist.csv'
  ).trim();
  const rawEntries = Array.isArray(payload?.entries)
    ? payload.entries
    : Array.isArray(payload?.rows)
      ? payload.rows
      : Array.isArray(payload?.parsedRows)
        ? payload.parsedRows
        : Array.isArray(payload?.students)
          ? payload.students
          : [];

  if (!departmentId) {
    return jsonResponse(
      { error: 'Department ID is required to save a masterlist.' },
      400
    );
  }
  if (!schoolYear || !semester) {
    return jsonResponse(
      { error: 'School year and semester are required.' },
      400
    );
  }
  if (!['1st Semester', '2nd Semester'].includes(semester)) {
    return jsonResponse(
      {
        error:
          'Invalid semester. Allowed values: 1st Semester, 2nd Semester.',
      },
      400
    );
  }
  if (!fileName) {
    return jsonResponse(
      { error: 'Masterlist file name is required.' },
      400
    );
  }
  if (rawEntries.length === 0) {
    return jsonResponse(
      { error: 'At least one student entry is required to save a masterlist.' },
      400
    );
  }

  const dwccEmailRegex = /^[a-z0-9._%+-]+@(?:[a-z0-9-]+\.)*dwcc\.edu\.ph$/i;
  const dedupedById = new Map();

  for (const item of rawEntries) {
    const dwccId = String(
      item?.dwcc_id_number ??
      item?.dwccIdNumber ??
      item?.dwccId ??
      item?.student_number ??
      item?.studentId ??
      item?.['I.D. No.'] ??
      item?.i_d_no ??
      ''
    ).trim();

    const fullName = String(
      item?.full_name ??
      item?.fullName ??
      item?.fullname ??
      item?.Name ??
      item?.name ??
      ''
    )
      .trim()
      .replace(/\s+/g, ' ');

    if (!dwccId || !fullName) continue;

    const key = dwccId.toLowerCase();
    if (!dedupedById.has(key)) {
      const emailRaw = String(
        item?.email ?? item?.dwcc_gmail ?? item?.gmail ?? ''
      )
        .trim()
        .toLowerCase();
      const validDwccEmail =
        emailRaw && dwccEmailRegex.test(emailRaw) ? emailRaw : null;

      const course = String(
        item?.course ?? item?.Course ?? item?.program ?? ''
      ).trim();
      const yearLevel = String(
        item?.year_level ??
        item?.['Year Level'] ??
        item?.yearLevel ??
        item?.year ??
        ''
      ).trim();
      const combinedCourseYear =
        course && yearLevel
          ? `${course} - ${yearLevel}`
          : [course, yearLevel].filter(Boolean).join(' ');
      const courseAndYear = String(
        item?.course_and_year ??
        item?.courseAndYear ??
        combinedCourseYear
      ).trim();

      const rawGender = String(item?.gender ?? item?.Gender ?? '')
        .trim()
        .toLowerCase();
      const normalizedGender =
        rawGender === 'm' || rawGender === 'male'
          ? 'Male'
          : rawGender === 'f' || rawGender === 'female'
            ? 'Female'
            : null;

      dedupedById.set(key, {
        dwcc_id_number: dwccId,
        full_name: fullName,
        course_and_year: courseAndYear || 'Not Specified',
        gender: normalizedGender,
        email: validDwccEmail,
      });
    }
  }

  const cleanEntries = Array.from(dedupedById.values());
  if (cleanEntries.length === 0) {
    return jsonResponse(
      {
        error:
          'No valid entries with both DWCC ID and full name were found.',
      },
      400
    );
  }

  const { data: deptUsers, error: usersErr } = await dbClient
    .from('users')
    .select('user_id, dwcc_id_number, email, account_status')
    .eq('department_id', departmentId);

  if (usersErr) {
    return jsonResponse(
      {
        error: `Failed to verify existing user accounts: ${usersErr.message}`,
      },
      500
    );
  }

  // Find ONLY currently active masterlists for THIS department (other departments are untouched)
  const { data: existingLists, error: existingErr } = await dbClient
    .from('masterlists')
    .select('masterlist_id')
    .eq('department_id', departmentId)
    .eq('is_active', true);

  if (existingErr) {
    return jsonResponse(
      {
        error: `Failed to check existing active masterlists: ${existingErr.message}`,
      },
      500
    );
  }

  const previousActiveIds = (existingLists || [])
    .map((m) => m.masterlist_id)
    .filter((id) => id !== null && id !== undefined);

  if (previousActiveIds.length > 0) {
    const { error: deactivateErr } = await dbClient
      .from('masterlists')
      .update({ is_active: false })
      .eq('department_id', departmentId)
      .in('masterlist_id', previousActiveIds);

    if (deactivateErr) {
      return jsonResponse(
        {
          error: `Failed to deactivate previous masterlist: ${deactivateErr.message}`,
        },
        500
      );
    }
  }

  const actorUserId = Number.isInteger(Number(profile?.user_id))
    ? Number(profile.user_id)
    : null;

  const { data: createdMasterlist, error: insertMlErr } = await dbClient
    .from('masterlists')
    .insert({
      department_id: departmentId,
      uploaded_by_officer_id: actorUserId,
      school_year: schoolYear,
      semester,
      file_name: fileName,
      is_active: true,
    })
    .select(
      'masterlist_id, department_id, uploaded_by_officer_id, school_year, semester, file_name, is_active, uploaded_at'
    )
    .single();

  if (insertMlErr || !createdMasterlist) {
    if (previousActiveIds.length > 0) {
      await dbClient
        .from('masterlists')
        .update({ is_active: true })
        .eq('department_id', departmentId)
        .in('masterlist_id', previousActiveIds);
    }

    return jsonResponse(
      {
        error: `Failed to create masterlist record: ${
          insertMlErr?.message || 'Unknown error'
        }`,
      },
      500
    );
  }

  const userById = new Map();
  const userByEmail = new Map();

  (deptUsers || []).forEach((u) => {
    const uId = String(u.dwcc_id_number || '').trim().toLowerCase();
    const uEmail = String(u.email || '').trim().toLowerCase();
    const status = String(u.account_status || '').trim().toLowerCase();

    const isActiveAccount = !u.account_status || status === 'active';

    if (uId && isActiveAccount) userById.set(uId, u);
    if (uEmail && isActiveAccount) userByEmail.set(uEmail, u);
  });

  const entryRows = cleanEntries.map((entry) => {
    const cleanId = String(entry.dwcc_id_number || '').trim().toLowerCase();
    const cleanEmail = String(entry.email || '').trim().toLowerCase();

    const matchedById = cleanId ? userById.get(cleanId) : null;
    const matchedByEmail = cleanEmail ? userByEmail.get(cleanEmail) : null;

    const isSameAccountMatch = Boolean(
      matchedById &&
      (!cleanEmail ||
        String(matchedById.email || '').trim().toLowerCase() === cleanEmail)
    );

    const isMatch =
      isSameAccountMatch || Boolean(!matchedById && matchedByEmail);

    return {
      masterlist_id: createdMasterlist.masterlist_id,
      dwcc_id_number: String(entry.dwcc_id_number || '').trim(),
      full_name: String(entry.full_name || '').trim(),
      course_and_year: entry.course_and_year,
      gender: entry.gender,
      email: cleanEmail || null,
      verification_status: isMatch ? 'Matched' : 'Pending',
    };
  });

  const { data: insertedEntries, error: insertEntriesErr } = await dbClient
    .from('masterlist_entries')
    .insert(entryRows)
    .select(
      'entry_id, masterlist_id, dwcc_id_number, full_name, course_and_year, gender, email, verification_status'
    );

  if (insertEntriesErr) {
    await dbClient
      .from('masterlists')
      .delete()
      .eq('masterlist_id', createdMasterlist.masterlist_id);

    if (previousActiveIds.length > 0) {
      await dbClient
        .from('masterlists')
        .update({ is_active: true })
        .eq('department_id', departmentId)
        .in('masterlist_id', previousActiveIds);
    }

    return jsonResponse(
      {
        error: `Failed to save masterlist entries: ${insertEntriesErr.message}`,
      },
      500
    );
  }

  const auditAction =
    `MASTERLIST_UPLOADED|${createdMasterlist.masterlist_id}|${fileName}|${schoolYear}|${semester}|${
      insertedEntries?.length || 0
    }`.slice(0, 255);

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: actorUserId,
    action_performed: auditAction,
    logged_at: new Date().toISOString(),
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  return jsonResponse({
    data: {
      masterlist: createdMasterlist,
      entries: insertedEntries ?? [],
      savedCount: insertedEntries?.length ?? 0,
    },
  });
}

if (action === 'getFacilityScheduleAndRequests') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile.department_id
  );
  if (!departmentId) {
    return jsonResponse(
      { error: 'Department ID is required to load facility schedules.' },
      400
    );
  }

  const isOnlineModality = (ev) => {
    const mod = String(ev?.modality ?? '')
      .trim()
      .toLowerCase();
    return (
      mod === 'online' || mod.includes('online') || mod.includes('virtual')
    );
  };

  const resolveEventSchedule = (ev, clearancesList = []) => {
    const sortedClearances = (
      Array.isArray(clearancesList) ? clearancesList : []
    ).sort(
      (a, b) => Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0)
    );

    const activeClearances = sortedClearances.filter(
      (c) =>
        String(c?.clearance_status || '')
          .trim()
          .toLowerCase() !== 'superseded'
    );

    const primaryFc =
      activeClearances.find(
        (c) =>
          String(c?.clearance_status || '')
            .trim()
            .toLowerCase() === 'approved'
      ) ||
      activeClearances[0] ||
      sortedClearances[0] ||
      null;

    const venueObj = Array.isArray(primaryFc?.venues)
      ? primaryFc.venues[0]
      : primaryFc?.venues || null;

    const online = isOnlineModality(ev);
    const modality =
      String(ev?.modality || '').trim() ||
      (online ? 'Online' : 'Campus Facility');

    const eventDate = primaryFc?.event_date || null;
    const venueName =
      venueObj?.venue_name || (online ? 'Online' : 'Campus Facility');

    return {
      modality,
      isOnline: online,
      primaryFc,
      eventDate,
      venueName,
    };
  };

  const [
    { data: venuesData, error: venuesErr },
    { data: deptEventsData, error: eventsErr },
    { data: clearancesData, error: clearErr },
  ] = await Promise.all([
    dbClient
      .from('venues')
      .select(
        'venue_id, venue_name, max_capacity, operating_hours_start, operating_hours_end, is_active'
      )
      .order('venue_name', { ascending: true }),
    dbClient
      .from('events')
      .select(
        `
        event_id,
        title,
        school_year,
        semester,
        modality,
        event_status,
        registration_status,
        organizing_department_id,
        created_at
        `
      )
      .eq('organizing_department_id', departmentId)
      .neq('event_status', 'Cancelled')
      .order('created_at', { ascending: false }),
    dbClient
      .from('facility_clearances')
      .select(
        `
        clearance_id,
        event_id,
        venue_id,
        event_date,
        start_time,
        end_time,
        reviewed_by_admin_id,
        clearance_status,
        remarks,
        created_at,
        reviewed_at,
        venues (
          venue_id,
          venue_name,
          max_capacity,
          operating_hours_start,
          operating_hours_end,
          is_active
        ),
        events (
          event_id,
          title,
          school_year,
          semester,
          modality,
          event_status,
          organizing_department_id,
          departments:organizing_department_id (
            department_id,
            department_code,
            department_name,
            max_year_level
          )
        )
        `
      )
      .order('event_date', { ascending: true }),
  ]);

  if (venuesErr || eventsErr || clearErr) {
    return jsonResponse(
      {
        error:
          venuesErr?.message ||
          eventsErr?.message ||
          clearErr?.message ||
          'Failed to load facility schedule data.',
      },
      500
    );
  }

  const safeClearances = clearancesData ?? [];
  const clearancesByEventId = new Map();
  safeClearances.forEach((fc) => {
    if (fc?.event_id == null) return;
    const key = String(fc.event_id);
    const list = clearancesByEventId.get(key) || [];
    list.push(fc);
    clearancesByEventId.set(key, list);
  });

  const enrichedEvents = (deptEventsData ?? []).map((ev) => {
    const evClearances = clearancesByEventId.get(String(ev.event_id)) || [];
    const { modality, eventDate, venueName } = resolveEventSchedule(
      ev,
      evClearances
    );
    return {
      ...ev,
      modality,
      event_date: eventDate,
      venue_name: venueName,
    };
  });

  const enrichedClearances = safeClearances.map((fc) => {
    const nestedEv = Array.isArray(fc?.events) ? fc.events[0] : fc?.events;
    const online = isOnlineModality(nestedEv);
    const venueObj = Array.isArray(fc?.venues) ? fc.venues[0] : fc?.venues;

    return {
      ...fc,
      modality:
        String(nestedEv?.modality || '').trim() ||
        (online ? 'Online' : 'Campus Facility'),
      event_date: fc?.event_date || null,
      venue_name:
        venueObj?.venue_name || (online ? 'Online' : 'Campus Facility'),
    };
  });

  return jsonResponse({
    data: {
      venues: venuesData ?? [],
      events: enrichedEvents,
      clearances: enrichedClearances,
    },
  });
}

  if (action === 'submitFacilityRequest') {
    if (!hasAllowedRole(profile, ['officer'])) {
      return jsonResponse(
        { error: 'Forbidden: Officer access required.' },
        403
      );
    }

    const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
    const previousClearanceId =
      payload?.previousClearanceId ?? payload?.previous_clearance_id ?? null;
    const venueId = Number(payload?.venueId ?? payload?.venue_id);
    const eventDate = String(payload?.eventDate ?? payload?.event_date ?? '').trim();
    const startTime = String(payload?.startTime ?? payload?.start_time ?? '').trim();
    const endTime = String(payload?.endTime ?? payload?.end_time ?? '').trim();
    const reason = String(payload?.reason ?? '').trim();

    if (!eventId || !Number.isInteger(venueId) || venueId <= 0 || !eventDate || !startTime || !endTime) {
      return jsonResponse(
        { error: 'Event, venue, date, start time, and end time are required.' },
        400
      );
    }

    const startMins = parseTimeMinutes(startTime);
    const endMins = parseTimeMinutes(endTime);
    if (startMins === null || endMins === null || endMins <= startMins) {
      return jsonResponse(
        { error: 'End time must be later than start time.' },
        400
      );
    }

    if (startMins < MIN_FACILITY_MINUTES || endMins > MAX_FACILITY_MINUTES) {
      return jsonResponse(
        { error: 'Campus facility schedules are only allowed between 7:00 AM and 10:00 PM.' },
        400
      );
    }

    const { data: eventRow, error: eventErr } = await dbClient
      .from('events')
      .select('event_id, organizing_department_id, event_status')
      .eq('event_id', eventId)
      .maybeSingle();

    if (eventErr) {
      return jsonResponse(
        { error: `Failed to verify event: ${eventErr.message}` },
        500
      );
    }
    if (!eventRow) {
      return jsonResponse({ error: 'Event not found.' }, 404);
    }

    const allowedEventStatuses = ['Approved', 'Project Proposal Approved'];
    if (!allowedEventStatuses.includes(String(eventRow.approval_status || '').trim())) {
      return jsonResponse(
        {
          error: `Facility requests can only be submitted for approved events (current status: ${eventRow.approval_status}).`,
        },
        409
      );
    }

    const { data: venueRow, error: venueErr } = await dbClient
      .from('venues')
      .select('venue_id, venue_name, is_active')
      .eq('venue_id', venueId)
      .maybeSingle();

    if (venueErr) {
      return jsonResponse(
        { error: `Failed to verify venue: ${venueErr.message}` },
        500
      );
    }
    if (!venueRow || venueRow.is_active === false) {
      return jsonResponse(
        { error: 'Selected venue is unavailable or under maintenance.' },
        409
      );
    }

    const { data: existingApproved, error: overlapErr } = await dbClient
      .from('facility_clearances')
      .select('clearance_id, start_time, end_time')
      .eq('venue_id', venueId)
      .eq('event_date', eventDate)
      .eq('clearance_status', 'Approved');

    if (overlapErr) {
      return jsonResponse(
        { error: `Failed to check venue availability: ${overlapErr.message}` },
        500
      );
    }

    const hasConflict = (existingApproved || []).some((row) => {
      const exStart = parseTimeMinutes(row.start_time);
      const exEnd = parseTimeMinutes(row.end_time);
      if (exStart === null || exEnd === null) return false;
      return startMins < exEnd && endMins > exStart;
    });

    if (hasConflict) {
      return jsonResponse(
        { error: `${venueRow.venue_name} already has an approved booking during that time slot.` },
        409
      );
    }

    if (previousClearanceId) {
      const { error: supersedeErr } = await dbClient
        .from('facility_clearances')
        .update({ clearance_status: 'Superseded' })
        .eq('clearance_id', previousClearanceId)
        .eq('event_id', eventId);

      if (supersedeErr) {
        return jsonResponse(
          { error: `Failed to supersede previous clearance: ${supersedeErr.message}` },
          500
        );
      }
    }

    const { data: createdClearance, error: insertErr } = await dbClient
      .from('facility_clearances')
      .insert({
        event_id: eventId,
        venue_id: venueId,
        event_date: eventDate,
        start_time: startTime,
        end_time: endTime,
        clearance_status: 'Pending',
        remarks: reason || null,
      })
      .select()
      .single();

    if (insertErr || !createdClearance) {
      return jsonResponse(
        { error: `Failed to submit facility request: ${insertErr?.message || 'Unknown error'}` },
        500
      );
    }

    const actorUserId = Number.isInteger(Number(profile?.user_id))
      ? Number(profile.user_id)
      : null;

    const auditAction = [
      'FACILITY_REQUEST_SUBMITTED',
      eventId,
      venueId,
      eventDate,
      `${startTime}-${endTime}`,
      ...(reason ? [reason.replace(/\|/g, '/')] : []),
    ]
      .join('|')
      .slice(0, 255);

    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: actorUserId,
      action_performed: auditAction,
      logged_at: new Date().toISOString(),
    });

    if (auditErr) {
      console.warn('Audit log insert skipped/failed:', auditErr.message);
    }

    return jsonResponse({
      data: { clearance: createdClearance },
    });
  }

if (action === 'requestFacilityReschedule') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const rawPrevClearanceId =
    payload?.previousClearanceId ?? payload?.clearance_id ?? null;
  let previousClearanceId =
    rawPrevClearanceId !== null &&
    rawPrevClearanceId !== undefined &&
    String(rawPrevClearanceId).trim() !== ''
      ? Number(rawPrevClearanceId)
      : null;

  const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
  const venueId = Number(payload?.venueId ?? payload?.venue_id);
  const eventDate = String(
    payload?.eventDate ?? payload?.event_date ?? ''
  ).trim();
  const rawStartTime = String(
    payload?.startTime ?? payload?.start_time ?? ''
  ).trim();
  const rawEndTime = String(
    payload?.endTime ?? payload?.end_time ?? ''
  ).trim();
  const reason = String(payload?.reason ?? '').trim();

  if (
    !eventId ||
    !Number.isInteger(venueId) ||
    venueId <= 0 ||
    !eventDate ||
    !rawStartTime ||
    !rawEndTime ||
    !reason
  ) {
    return jsonResponse(
      {
        error:
          'Venue, new date, start time, end time, and reason are required.',
      },
      400
    );
  }

  if (
    typeof getTodayDateStr === 'function' &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || eventDate < getTodayDateStr())
  ) {
    return jsonResponse(
      {
        error:
          'New event date must be a valid today or future date (YYYY-MM-DD).',
      },
      400
    );
  }

  const startTime =
    typeof normalizeTimeString === 'function'
      ? normalizeTimeString(rawStartTime)
      : rawStartTime;
  const endTime =
    typeof normalizeTimeString === 'function'
      ? normalizeTimeString(rawEndTime)
      : rawEndTime;

  const startMins = parseTimeMinutes(startTime);
  const endMins = parseTimeMinutes(endTime);
  if (
    !startTime ||
    !endTime ||
    startMins === null ||
    endMins === null ||
    endMins <= startMins
  ) {
    return jsonResponse(
      { error: 'End time must be later than start time.' },
      400
    );
  }

  if (startMins < MIN_FACILITY_MINUTES || endMins > MAX_FACILITY_MINUTES) {
    return jsonResponse(
      {
        error:
          'Campus facility schedules are only allowed between 7:00 AM and 10:00 PM.',
      },
      400
    );
  }

  const { data: eventRow, error: evLookupErr } = await dbClient
    .from('events')
    .select('event_id, organizing_department_id, event_status')
    .eq('event_id', eventId)
    .maybeSingle();

  if (evLookupErr) {
    return jsonResponse(
      { error: `Failed to verify event: ${evLookupErr.message}` },
      500
    );
  }
  if (!eventRow) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }

  if (
    profile.department_id &&
    Number(eventRow.organizing_department_id) !== Number(profile.department_id)
  ) {
    return jsonResponse(
      { error: 'Forbidden: Event does not belong to your department.' },
      403
    );
  }

  const { data: venueRow, error: venueErr } = await dbClient
    .from('venues')
    .select('venue_id, venue_name, is_active')
    .eq('venue_id', venueId)
    .maybeSingle();

  if (venueErr) {
    return jsonResponse(
      { error: `Failed to verify venue: ${venueErr.message}` },
      500
    );
  }
  if (!venueRow || venueRow.is_active === false) {
    return jsonResponse(
      { error: 'Selected venue is unavailable or under maintenance.' },
      409
    );
  }

  if (!previousClearanceId) {
    const { data: latestClearanceRow, error: latestClearErr } = await dbClient
      .from('facility_clearances')
      .select('clearance_id')
      .eq('event_id', eventId)
      .neq('clearance_status', 'Superseded')
      .order('clearance_id', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (latestClearErr) {
      return jsonResponse(
        {
          error: `Failed to lookup existing clearance: ${latestClearErr.message}`,
        },
        500
      );
    }
    if (latestClearanceRow?.clearance_id) {
      previousClearanceId = Number(latestClearanceRow.clearance_id);
    }
  }

  const { data: existingApproved, error: overlapErr } = await dbClient
    .from('facility_clearances')
    .select('clearance_id, start_time, end_time')
    .eq('venue_id', venueId)
    .eq('event_date', eventDate)
    .eq('clearance_status', 'Approved');

  if (overlapErr) {
    return jsonResponse(
      { error: `Failed to check venue availability: ${overlapErr.message}` },
      500
    );
  }

  const hasConflict = (existingApproved || []).some((row) => {
    if (
      previousClearanceId &&
      Number(row.clearance_id) === Number(previousClearanceId)
    ) {
      return false;
    }
    const exStart = parseTimeMinutes(row.start_time);
    const exEnd = parseTimeMinutes(row.end_time);
    if (exStart === null || exEnd === null) return false;
    return startMins < exEnd && endMins > exStart;
  });

  if (hasConflict) {
    return jsonResponse(
      {
        error: `${venueRow.venue_name} already has an approved booking during that time slot.`,
      },
      409
    );
  }

  const nowIso = new Date().toISOString();

  // Only update columns that exist on facility_clearances (no updated_at)
  const { error: supersedeErr } = await dbClient
    .from('facility_clearances')
    .update({
      clearance_status: 'Superseded',
    })
    .eq('event_id', eventId)
    .neq('clearance_status', 'Superseded');

  if (supersedeErr) {
    return jsonResponse(
      {
        error: `Failed to supersede previous facility clearance: ${supersedeErr.message}`,
      },
      500
    );
  }

  const { data: newClearance, error: insertErr } = await dbClient
    .from('facility_clearances')
    .insert({
      event_id: eventId,
      venue_id: venueId,
      event_date: eventDate,
      start_time: startTime,
      end_time: endTime,
      clearance_status: 'Pending',
      remarks: `Reschedule requested: ${reason}`,
    })
    .select()
    .single();

  if (insertErr || !newClearance) {
    return jsonResponse(
      {
        error: `Failed to submit reschedule request: ${
          insertErr?.message || 'Unknown error'
        }`,
      },
      500
    );
  }

  const actorUserId = Number.isInteger(Number(profile?.user_id))
    ? Number(profile.user_id)
    : null;

  let createdReschedule = null;
  if (previousClearanceId) {
    const { data: resData, error: resErr } = await dbClient
      .from('reschedule')
      .insert({
        previous_clearance_id: previousClearanceId,
        new_clearance_id: newClearance.clearance_id,
        requested_by_officer_id: actorUserId,
        reason,
        reschedule_status: 'Pending',
      })
      .select()
      .single();

    if (resErr) {
      await dbClient
        .from('facility_clearances')
        .delete()
        .eq('clearance_id', newClearance.clearance_id);

      return jsonResponse(
        {
          error: `Failed to link reschedule audit record: ${resErr.message}`,
        },
        500
      );
    }

    createdReschedule = resData;
  }

  const { data: updatedEvent, error: evUpdErr } = await dbClient
    .from('events')
    .update({
      event_status: 'Unpublished',
      updated_at: nowIso,
    })
    .eq('event_id', eventId)
    .select()
    .single();

  if (evUpdErr) {
    return jsonResponse(
      {
        error: `Failed to update event status to Unpublished: ${evUpdErr.message}`,
      },
      500
    );
  }

  const auditAction =
    `FACILITY_RESCHEDULE_REQUESTED|${eventId}|${venueId}|${eventDate}|${startTime}-${endTime}|${reason}`.slice(
      0,
      255
    );

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: actorUserId,
    action_performed: auditAction,
    logged_at: nowIso,
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  return jsonResponse({
    data: {
      clearance: newClearance,
      reschedule: createdReschedule,
      event: updatedEvent,
    },
  });
}

if (action === 'getPublishableDepartmentEvents') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile.department_id
  );
  if (!departmentId) {
    return jsonResponse(
      { error: 'Department ID is required to load events.' },
      400
    );
  }

  const targetEventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();

  let eventsQuery = dbClient
    .from('events')
    .select(
      `
      event_id,
      title,
      description,
      school_year,
      semester,
      modality,
      organizing_department_id,
      created_by_officer_id,
      template_id,
      audience_scope,
      requirement_type,
      required_year_level,
      fine_points,
      letter_of_intent_url,
      is_paid_event,
      registration_fee,
      max_registration_limit,
      registration_deadline,
      registration_status,
      banner_url,
      event_status,
      evaluation_unlocked,
      created_at,
      updated_at,
      facility_clearances (
        clearance_id,
        event_id,
        venue_id,
        event_date,
        start_time,
        end_time,
        clearance_status,
        reviewed_by_admin_id,
        reviewed_at,
        remarks,
        created_at
      )
      `
    )
    .eq('organizing_department_id', departmentId)
    .not('event_status', 'in', '("Cancelled","Completed")')
    .order('created_at', { ascending: false });

  if (targetEventId) {
    eventsQuery = eventsQuery.eq('event_id', targetEventId);
  }

  const { data: eventsRows, error: eventsErr } = await eventsQuery;

  if (eventsErr) {
    return jsonResponse(
      { error: `Failed to load department events: ${eventsErr.message}` },
      500
    );
  }

  return jsonResponse({
    data: { events: eventsRows ?? [] },
  });
}

if (action === 'getEventPublishSetup') {
  if (!hasAllowedRole(profile, ['officer', 'student'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer or Student access required.' },
      403
    );
  }

  const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
  const requestedTemplateId =
    payload?.templateId ?? payload?.template_id ?? null;

  if (!eventId) {
    return jsonResponse(
      { error: 'Event ID is required to load publish setup.' },
      400
    );
  }

  const DEFAULT_CERTIFICATE_MESSAGE =
    'Congratulations {{student_name}}! Thank you for participating in {{event_title}} on {{event_date}}. Your certificate is ready with verification code {{certificate_code}}.';

  const normalizeQuestion = (q) => {
    let parsedOptions = q?.options ?? null;
    if (typeof parsedOptions === 'string') {
      try {
        parsedOptions = JSON.parse(parsedOptions);
      } catch {
        parsedOptions = [];
      }
    }
    return {
      ...q,
      options: parsedOptions,
    };
  };

  const formatTemplate = (tpl) => ({
    ...tpl,
    questions: Array.isArray(tpl?.evaluation_questions)
      ? [...tpl.evaluation_questions]
          .sort((a, b) => Number(a.question_id) - Number(b.question_id))
          .map(normalizeQuestion)
      : [],
  });

  const pickActiveClearance = (rawClearances) => {
    const list = Array.isArray(rawClearances)
      ? rawClearances
      : rawClearances
        ? [rawClearances]
        : [];
    const active = list
      .filter(
        (c) =>
          String(c?.clearance_status || '').trim().toLowerCase() !==
          'superseded'
      )
      .sort((a, b) => {
        const tA = a?.created_at ? new Date(a.created_at).getTime() : 0;
        const tB = b?.created_at ? new Date(b.created_at).getTime() : 0;
        return (
          tB - tA || Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0)
        );
      });

    return (
      active.find(
        (c) =>
          String(c?.clearance_status || '').trim().toLowerCase() === 'approved'
      ) ||
      active.find(
        (c) =>
          String(c?.clearance_status || '').trim().toLowerCase() ===
          'no approval required'
      ) ||
      active[0] ||
      null
    );
  };

  const [
    { data: pubLogs, error: pubErr },
    { data: evMeta, error: evMetaErr },
    { data: certTemplateRow, error: certErr },
  ] = await Promise.all([
    dbClient
      .from('audit_logs')
      .select('action_performed')
      .like(
        'action_performed',
        `EVENT_PUBLISHED|${sanitizeFilterValue(eventId)}%`
      ),
    dbClient
      .from('events')
      .select(
        `
        event_id,
        title,
        description,
        school_year,
        semester,
        modality,
        organizing_department_id,
        audience_scope,
        requirement_type,
        required_year_level,
        fine_points,
        letter_of_intent_url,
        is_paid_event,
        registration_fee,
        max_registration_limit,
        registration_deadline,
        registration_status,
        banner_url,
        template_id,
        event_status,
        evaluation_unlocked,
        facility_clearances (
          clearance_id,
          venue_id,
          event_date,
          start_time,
          end_time,
          clearance_status,
          remarks,
          created_at
        )
        `
      )
      .eq('event_id', eventId)
      .maybeSingle(),
    dbClient
      .from('certificate_templates')
      .select(
        'cert_template_id, event_id, template_file_path, placeholder_positions_json, delivery_message'
      )
      .eq('event_id', eventId)
      .order('cert_template_id', { ascending: false })
      .maybeSingle(),
  ]);

  if (pubErr || evMetaErr || certErr) {
    return jsonResponse(
      {
        error:
          pubErr?.message ||
          evMetaErr?.message ||
          certErr?.message ||
          'Failed to load event publish setup.',
      },
      500
    );
  }

  if (!evMeta) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }

  // Enforce department ownership for officers
  const isOfficer = hasAllowedRole(profile, ['officer']);
  if (
    isOfficer &&
    profile?.department_id &&
    evMeta?.organizing_department_id &&
    Number(evMeta.organizing_department_id) !== Number(profile.department_id)
  ) {
    return jsonResponse(
      { error: 'Forbidden: You can only access events for your department.' },
      403
    );
  }

  const deptFilterId = Number(
    payload?.departmentId ??
      payload?.department_id ??
      evMeta?.organizing_department_id ??
      profile?.department_id ??
      0
  );

  let templatesQuery = dbClient
    .from('evaluation_templates')
    .select(
      `
      template_id,
      template_name,
      instructions,
      department_id,
      created_by_officer_id,
      created_at,
      evaluation_questions (
        question_id,
        template_id,
        question_text,
        question_type,
        is_required,
        choice_mode,
        options
      )
      `
    )
    .order('template_id', { ascending: false });

  if (deptFilterId > 0) {
    templatesQuery = templatesQuery.eq('department_id', deptFilterId);
  }

  const { data: availableTemplatesRaw, error: availTplErr } =
    await templatesQuery;

  if (availTplErr) {
    return jsonResponse(
      {
        error: `Failed to load evaluation templates list: ${availTplErr.message}`,
      },
      500
    );
  }

  const availableTemplates = (availableTemplatesRaw ?? []).map(formatTemplate);

  const targetTemplateId = requestedTemplateId ?? evMeta?.template_id ?? null;

  let activeEvalTemplate =
    (targetTemplateId
      ? availableTemplates.find(
          (t) => Number(t.template_id) === Number(targetTemplateId)
        )
      : null) || null;

  if (!activeEvalTemplate && targetTemplateId) {
    const { data: tplById, error: tplByIdErr } = await dbClient
      .from('evaluation_templates')
      .select(
        `
        template_id,
        template_name,
        instructions,
        department_id,
        created_by_officer_id,
        created_at,
        evaluation_questions (
          question_id,
          template_id,
          question_text,
          question_type,
          is_required,
          choice_mode,
          options
        )
        `
      )
      .eq('template_id', targetTemplateId)
      .maybeSingle();

    if (tplByIdErr) {
      return jsonResponse(
        { error: `Failed to load evaluation template: ${tplByIdErr.message}` },
        500
      );
    }

    if (tplById) {
      activeEvalTemplate = formatTemplate(tplById);
    }
  }

  const questionsRows = Array.isArray(activeEvalTemplate?.questions)
    ? activeEvalTemplate.questions.map((q, idx) => ({
        ...q,
        display_order: idx + 1,
      }))
    : [];

  const resolvedCertificateMessage =
    String(certTemplateRow?.delivery_message ?? '').trim() ||
    DEFAULT_CERTIFICATE_MESSAGE;

  const effectiveEventStatus = String(evMeta?.event_status ?? '')
    .trim()
    .toLowerCase();

  const isPublished =
    effectiveEventStatus === 'published' || (pubLogs || []).length > 0;

  const resolvedTemplateId =
    activeEvalTemplate?.template_id ??
    evMeta?.template_id ??
    requestedTemplateId ??
    null;

  const facilityClearance = pickActiveClearance(evMeta?.facility_clearances);

  return jsonResponse({
    data: {
      event: evMeta,
      facilityClearance,
      templateId: resolvedTemplateId,
      evaluationTemplate: activeEvalTemplate,
      templates: availableTemplates,
      questions: questionsRows,
      certificateTemplate: certTemplateRow || null,
      certificateMessage: resolvedCertificateMessage,
      certificate_message: resolvedCertificateMessage,
      isPublished,
    },
  });
}

if (action === 'uploadEventAsset') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const allowedPrefixes = new Set(['banners', 'certificates', 'pubmats']);
  const rawPrefix =
    String(payload?.folderPrefix || 'banners')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '') || 'banners';
  const folderPrefix = allowedPrefixes.has(rawPrefix) ? rawPrefix : 'banners';

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile.department_id
  );
  const rawEventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
  const safeEventSlug =
    rawEventId.replace(/[^a-zA-Z0-9_-]/g, '') || 'EVENT';

  if (rawEventId && safeEventSlug !== 'EVENT') {
    const { data: evRow, error: evErr } = await dbClient
      .from('events')
      .select('event_id, organizing_department_id')
      .eq('event_id', rawEventId)
      .maybeSingle();

    if (evErr) {
      return jsonResponse(
        { error: `Failed to verify target event: ${evErr.message}` },
        500
      );
    }

    if (
      evRow &&
      profile.department_id &&
      Number(evRow.organizing_department_id) !== Number(profile.department_id)
    ) {
      return jsonResponse(
        { error: 'Forbidden: Event does not belong to your department.' },
        403
      );
    }
  }

  const fileName = String(payload?.fileName || 'asset.png').trim();
  const contentType = String(
    payload?.contentType || 'application/octet-stream'
  ).trim();
  const allowedMimeTypes = new Set([
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
    'image/svg+xml',
    'application/pdf',
  ]);

  if (!allowedMimeTypes.has(contentType.toLowerCase())) {
    return jsonResponse(
      {
        error:
          'Unsupported file type. Allowed formats: PNG, JPG, WEBP, SVG, or PDF.',
      },
      400
    );
  }

  const base64Data = String(payload?.base64Data || '').replace(/\s+/g, '');
  if (!base64Data) {
    return jsonResponse({ error: 'File payload is missing.' }, 400);
  }

  const rawExt = fileName.includes('.')
    ? fileName
        .split('.')
        .pop()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
    : 'png';
  const ext = rawExt || 'png';
  const filePath = `${folderPrefix}/${departmentId || 'dept'}/${safeEventSlug}-${Date.now()}.${ext}`;

  let bytes;
  try {
    const binaryStr = atob(base64Data);
    bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i += 1) {
      bytes[i] = binaryStr.charCodeAt(i);
    }
  } catch {
    return jsonResponse({ error: 'Invalid base64 file payload.' }, 400);
  }

  const MAX_ASSET_BYTES = 10 * 1024 * 1024; // 10 MB
  if (bytes.byteLength > MAX_ASSET_BYTES) {
    return jsonResponse(
      { error: 'File size exceeds the 10 MB upload limit.' },
      400
    );
  }

  const { error: uploadErr } = await dbClient.storage
    .from('event-banners')
    .upload(filePath, bytes, {
      contentType,
      cacheControl: '3600',
      upsert: true,
    });

  if (uploadErr) {
    return jsonResponse(
      { error: `Storage upload failed: ${uploadErr.message}` },
      500
    );
  }

  const { data: urlData } = dbClient.storage
    .from('event-banners')
    .getPublicUrl(filePath);

  const actorUserId = Number.isInteger(Number(profile?.user_id))
    ? Number(profile.user_id)
    : null;

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: actorUserId,
    action_performed: `EVENT_ASSET_UPLOADED|${safeEventSlug}|${filePath}`.slice(
      0,
      255
    ),
    logged_at: new Date().toISOString(),
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  return jsonResponse({
    data: {
      filePath,
      publicUrl: urlData?.publicUrl || '',
    },
  });
}

if (action === 'getEvaluationTemplates') {
  if (!hasAllowedRole(profile, ['officer', 'admin'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer or Admin access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile?.department_id ?? 0
  );
  const requestedTemplateId = Number(
    payload?.templateId ?? payload?.template_id ?? 0
  );

  if (!departmentId && !requestedTemplateId) {
    return jsonResponse(
      { error: 'Department ID or Template ID is required.' },
      400
    );
  }

  let templatesQuery = dbClient
    .from('evaluation_templates')
    .select(
      `
      template_id,
      template_name,
      instructions,
      department_id,
      created_by_officer_id,
      created_at,
      creator:created_by_officer_id (
        user_id,
        fullname
      ),
      evaluation_questions (
        question_id,
        template_id,
        question_text,
        question_type,
        is_required,
        choice_mode,
        options
      ),
      events (
        event_id,
        title,
        event_status
      )
      `
    )
    .order('template_id', { ascending: false });

  if (requestedTemplateId > 0) {
    templatesQuery = templatesQuery.eq('template_id', requestedTemplateId);
  } else if (departmentId > 0) {
    templatesQuery = templatesQuery.eq('department_id', departmentId);
  }

  const { data: templatesRaw, error: tplErr } = await templatesQuery;

  if (tplErr) {
    return jsonResponse(
      { error: `Failed to load evaluation templates: ${tplErr.message}` },
      500
    );
  }

  const templates = (templatesRaw ?? []).map((tpl) => {
    const sortedQuestions = Array.isArray(tpl.evaluation_questions)
      ? [...tpl.evaluation_questions]
          .sort((a, b) => Number(a.question_id) - Number(b.question_id))
          .map((q, idx) => ({
            ...q,
            display_order: idx + 1,
          }))
      : [];

    const linkedEvents = Array.isArray(tpl.events) ? tpl.events : [];

    return {
      template_id: tpl.template_id,
      template_name: tpl.template_name,
      instructions: tpl.instructions,
      department_id: tpl.department_id,
      created_by_officer_id: tpl.created_by_officer_id,
      created_by_name: tpl.creator?.fullname ?? null,
      created_at: tpl.created_at,
      question_count: sortedQuestions.length,
      questions: sortedQuestions,
      linked_events_count: linkedEvents.length,
      linked_events: linkedEvents,
    };
  });

  return jsonResponse({
    data: {
      templates,
      template: requestedTemplateId > 0 ? templates[0] ?? null : null,
    },
  });
}

if (action === 'saveEventPublishSetup') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
  if (!eventId) {
    return jsonResponse({ error: 'Event ID is required.' }, 400);
  }

  const { data: evRow, error: evFetchErr } = await dbClient
    .from('events')
    .select(
      'event_id, title, description, modality, organizing_department_id, event_status, registration_status, registration_deadline, audience_scope, requirement_type, required_year_level, fine_points, is_paid_event, registration_fee, max_registration_limit, banner_url, template_id'
    )
    .eq('event_id', eventId)
    .maybeSingle();

  if (evFetchErr) {
    return jsonResponse(
      { error: `Failed to verify event: ${evFetchErr.message}` },
      500
    );
  }
  if (!evRow) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }
  if (
    profile.department_id &&
    Number(evRow.organizing_department_id) !== Number(profile.department_id)
  ) {
    return jsonResponse(
      { error: 'Forbidden: Event belongs to another department.' },
      403
    );
  }

  const publishNow = Boolean(payload?.publishNow);
  const requestedEventStatus = String(
    payload?.eventStatus ?? payload?.event_status ?? ''
  ).trim();
  const isUnpublishRequest =
    !publishNow && requestedEventStatus.toLowerCase() === 'unpublished';

  const currentEventStatus = String(evRow.event_status || '').trim();
  const wasAlreadyPublished = currentEventStatus === 'Published';

  // Fast path: Unpublish event without touching templates/questions/deadline
  if (isUnpublishRequest) {
    const { error: unpubErr } = await dbClient
      .from('events')
      .update({
        event_status: 'Unpublished',
        registration_status: 'Not Yet Open',
        updated_at: new Date().toISOString(),
      })
      .eq('event_id', eventId);

    if (unpubErr) {
      return jsonResponse(
        { error: `Failed to unpublish event: ${unpubErr.message}` },
        500
      );
    }

    const auditAction = `EVENT_UNPUBLISHED|${eventId}|${evRow.title}`.slice(
      0,
      255
    );
    const actorUserId = Number.isInteger(Number(profile?.user_id))
      ? Number(profile.user_id)
      : null;

    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: actorUserId,
      action_performed: auditAction,
      logged_at: new Date().toISOString(),
    });

    if (auditErr) {
      console.warn('Audit log insert skipped/failed:', auditErr.message);
    }

    return jsonResponse({
      data: {
        ok: true,
        eventId,
        isPublished: false,
        eventStatus: 'Unpublished',
        registrationStatus: 'Not Yet Open',
        certTemplateId: null,
        templateId: evRow.template_id ?? null,
        evalTemplateId: evRow.template_id ?? null,
      },
    });
  }

  const DEFAULT_CERTIFICATE_MESSAGE =
    'Congratulations {{student_name}}! Thank you for participating in {{event_title}} on {{event_date}}. Your certificate is ready with verification code {{certificate_code}}.';

  const certPayload = payload?.certificateTemplate || {};

  const cleanDeliveryMessage =
    String(
      certPayload.deliveryMessage ??
        certPayload.certificateMessage ??
        payload?.certificateMessage ??
        payload?.certificate_message ??
        ''
    ).trim() || DEFAULT_CERTIFICATE_MESSAGE;

  const resolvedTemplatePath =
    String(
      certPayload.templateFilePath ?? certPayload.template_file_path ?? ''
    ).trim() || 'templates/dwcc_default_certificate.png';

  const rawPositions =
    certPayload.placeholderPositionsJson ??
    certPayload.placeholder_positions_json ??
    '[]';
  const serializedPositions =
    typeof rawPositions === 'string'
      ? rawPositions.trim() || '[]'
      : JSON.stringify(rawPositions);

  const { data: existingCert, error: certLookupErr } = await dbClient
    .from('certificate_templates')
    .select('cert_template_id')
    .eq('event_id', eventId)
    .maybeSingle();

  if (certLookupErr) {
    return jsonResponse(
      {
        error: `Failed to check certificate template: ${certLookupErr.message}`,
      },
      500
    );
  }

  let certTemplateId =
    existingCert?.cert_template_id ??
    payload?.existingCertTemplateId ??
    null;

  if (certTemplateId) {
    const { error: certUpdErr } = await dbClient
      .from('certificate_templates')
      .update({
        template_file_path: resolvedTemplatePath,
        placeholder_positions_json: serializedPositions,
        delivery_message: cleanDeliveryMessage,
      })
      .eq('cert_template_id', certTemplateId);

    if (certUpdErr) {
      return jsonResponse(
        {
          error: `Failed to update certificate template: ${certUpdErr.message}`,
        },
        500
      );
    }
  } else {
    const { data: createdCert, error: certInsErr } = await dbClient
      .from('certificate_templates')
      .insert({
        event_id: eventId,
        template_file_path: resolvedTemplatePath,
        placeholder_positions_json: serializedPositions,
        delivery_message: cleanDeliveryMessage,
      })
      .select('cert_template_id')
      .single();

    if (certInsErr) {
      return jsonResponse(
        {
          error: `Failed to create certificate template: ${certInsErr.message}`,
        },
        500
      );
    }
    certTemplateId = createdCert?.cert_template_id ?? null;
  }

  const rawScope = String(
    payload?.audienceScope ?? payload?.audience_scope ?? evRow.audience_scope ?? ''
  ).trim();
  const normalizedScope =
    rawScope === 'Campus-Wide' ||
    rawScope.toLowerCase() === 'open to all dwcc'
      ? 'Campus-Wide'
      : 'Department-Only';

  const allowedRequirementTypes = new Set([
    'Optional',
    'Department Required',
    'Year Level Required',
  ]);
  const rawReqType = String(
    payload?.requirementType ??
      payload?.requirement_type ??
      evRow.requirement_type ??
      'Optional'
  ).trim();
  const normalizedRequirementType = allowedRequirementTypes.has(rawReqType)
    ? rawReqType
    : 'Optional';

  const rawReqYear =
    payload?.requiredYearLevel ??
    payload?.required_year_level ??
    evRow.required_year_level;
  const cleanRequiredYearLevel =
    normalizedRequirementType === 'Year Level Required' &&
    rawReqYear !== undefined &&
    rawReqYear !== null &&
    String(rawReqYear).trim() !== '' &&
    Number.isFinite(Number(rawReqYear))
      ? Number(rawReqYear)
      : null;

  const rawFinePoints =
    payload?.finePoints ?? payload?.fine_points ?? evRow.fine_points;
  const cleanFinePoints =
    rawFinePoints !== undefined &&
    rawFinePoints !== null &&
    String(rawFinePoints).trim() !== '' &&
    Number.isFinite(Number(rawFinePoints)) &&
    Number(rawFinePoints) >= 0
      ? Number(rawFinePoints)
      : null;

  const rawMaxLimit =
    payload?.maxRegistrationLimit ?? payload?.max_registration_limit;
  const cleanMaxLimit =
    rawMaxLimit !== undefined &&
    rawMaxLimit !== null &&
    String(rawMaxLimit).trim() !== ''
      ? Number(rawMaxLimit)
      : null;

  const resolvedDeadline =
    String(
      payload?.registrationDeadline ??
        payload?.registration_deadline ??
        evRow.registration_deadline ??
        ''
    ).trim() || evRow.registration_deadline;

  if (!resolvedDeadline) {
    return jsonResponse(
      { error: 'Registration deadline is required.' },
      400
    );
  }

  // public.events.registration_deadline is a DATE column (YYYY-MM-DD)
  const deadlineDateOnly = String(resolvedDeadline).trim().slice(0, 10);

  const isDeadlineExpired = (() => {
    const dateOnlyMatch = deadlineDateOnly.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const cutoffDate = dateOnlyMatch
      ? new Date(
          Number(dateOnlyMatch[1]),
          Number(dateOnlyMatch[2]) - 1,
          Number(dateOnlyMatch[3]),
          23,
          59,
          59,
          999
        )
      : new Date(resolvedDeadline);
    return !Number.isNaN(cutoffDate.getTime()) && cutoffDate < new Date();
  })();

  const nextRegistrationStatus = publishNow
    ? isDeadlineExpired
      ? 'Closed'
      : 'Open'
    : evRow.registration_status || 'Not Yet Open';

  const eventPatch = {
    description:
      payload?.description !== undefined
        ? String(payload.description ?? '').trim() || null
        : evRow.description,
    banner_url:
      payload?.bannerUrl !== undefined || payload?.banner_url !== undefined
        ? payload?.bannerUrl ?? payload?.banner_url ?? null
        : evRow.banner_url,
    audience_scope: normalizedScope,
    requirement_type: normalizedRequirementType,
    required_year_level: cleanRequiredYearLevel,
    fine_points: cleanFinePoints,
    max_registration_limit:
      cleanMaxLimit !== null && Number.isFinite(cleanMaxLimit)
        ? cleanMaxLimit
        : null,
    registration_deadline: deadlineDateOnly,
    updated_at: new Date().toISOString(),
    ...(publishNow
      ? {
          event_status: 'Published',
          registration_status: nextRegistrationStatus,
        }
      : {}),
  };

  const { error: evUpdErr } = await dbClient
    .from('events')
    .update(eventPatch)
    .eq('event_id', eventId);

  if (evUpdErr) {
    return jsonResponse(
      { error: `Failed to update event setup: ${evUpdErr.message}` },
      500
    );
  }

  const questionsList = Array.isArray(payload?.questions)
    ? payload.questions
    : [];
  // Matches public.evaluation_questions CHECK constraint: 'Multiple Choice' | 'Open Text'
  const allowedTypes = new Set(['Multiple Choice', 'Open Text']);
  const allowedChoiceModes = new Set(['radio', 'checkbox']);

  const cleanQuestions = questionsList
    .map((q) => {
      const rawType = String(
        q?.questionType ?? q?.question_type ?? ''
      ).trim();
      const question_type = allowedTypes.has(rawType)
        ? rawType
        : 'Open Text';

      const rawChoiceMode = String(
        q?.choiceMode ?? q?.choice_mode ?? 'radio'
      )
        .trim()
        .toLowerCase();
      const choice_mode =
        question_type === 'Multiple Choice'
          ? allowedChoiceModes.has(rawChoiceMode)
            ? rawChoiceMode
            : 'radio'
          : null;

      const options =
        question_type === 'Multiple Choice' && Array.isArray(q?.options)
          ? q.options
              .map((opt) => String(opt ?? '').trim())
              .filter(Boolean)
          : question_type === 'Multiple Choice' &&
              q?.options &&
              typeof q.options === 'object'
            ? q.options
            : null;

      return {
        question_text: String(
          q?.questionText ?? q?.question_text ?? ''
        ).trim(),
        question_type,
        is_required:
          q?.isRequired !== undefined
            ? Boolean(q.isRequired)
            : q?.is_required !== undefined
              ? Boolean(q.is_required)
              : true,
        choice_mode,
        options,
      };
    })
    .filter((q) => Boolean(q.question_text));

  const requestedEvalTemplateId = Number(
    payload?.templateId ?? payload?.template_id ?? evRow.template_id ?? 0
  );

  let evalTemplateId = requestedEvalTemplateId > 0 ? requestedEvalTemplateId : null;
  const evalTemplateName = String(
    payload?.templateName ??
      payload?.template_name ??
      payload?.newTemplateName ??
      `${String(payload?.eventTitle || evRow.title || eventId).trim()} Evaluation`
  ).trim();
  const evalInstructions =
    payload?.evaluationInstructions !== undefined ||
    payload?.instructions !== undefined
      ? String(
          payload?.evaluationInstructions ?? payload?.instructions ?? ''
        ).trim() || null
      : undefined;

  if (evalTemplateId) {
    const { data: existingTpl, error: evalFindErr } = await dbClient
      .from('evaluation_templates')
      .select('template_id, department_id')
      .eq('template_id', evalTemplateId)
      .maybeSingle();

    if (evalFindErr) {
      return jsonResponse(
        {
          error: `Failed to load evaluation template: ${evalFindErr.message}`,
        },
        500
      );
    }

    if (!existingTpl) {
      evalTemplateId = null;
    } else if (cleanQuestions.length > 0) {
      const tplUpdatePatch = {
        template_name: evalTemplateName,
        ...(evalInstructions !== undefined
          ? { instructions: evalInstructions }
          : {}),
      };

      const { error: evalUpdErr } = await dbClient
        .from('evaluation_templates')
        .update(tplUpdatePatch)
        .eq('template_id', evalTemplateId);

      if (evalUpdErr) {
        return jsonResponse(
          {
            error: `Failed to update evaluation template: ${evalUpdErr.message}`,
          },
          500
        );
      }

      const { error: qDelErr } = await dbClient
        .from('evaluation_questions')
        .delete()
        .eq('template_id', evalTemplateId);

      if (qDelErr) {
        return jsonResponse(
          {
            error: `Failed to clear existing evaluation questions: ${qDelErr.message}`,
          },
          500
        );
      }
    }
  }

  if (!evalTemplateId && cleanQuestions.length > 0) {
    const { data: newEvalTpl, error: evalInsErr } = await dbClient
      .from('evaluation_templates')
      .insert({
        department_id: evRow.organizing_department_id,
        template_name: evalTemplateName,
        instructions: evalInstructions ?? null,
        created_by_officer_id: profile.user_id,
      })
      .select('template_id')
      .single();

    if (evalInsErr) {
      return jsonResponse(
        {
          error: `Failed to create evaluation template: ${evalInsErr.message}`,
        },
        500
      );
    }
    evalTemplateId = newEvalTpl?.template_id || null;
  }

  if (evalTemplateId && Number(evRow.template_id || 0) !== Number(evalTemplateId)) {
    const { error: linkEvTplErr } = await dbClient
      .from('events')
      .update({
        template_id: evalTemplateId,
        updated_at: new Date().toISOString(),
      })
      .eq('event_id', eventId);

    if (linkEvTplErr) {
      return jsonResponse(
        {
          error: `Failed to link evaluation template to event: ${linkEvTplErr.message}`,
        },
        500
      );
    }
  }

  if (evalTemplateId && cleanQuestions.length > 0) {
    const rowsToInsert = cleanQuestions.map((q) => ({
      template_id: evalTemplateId,
      question_text: q.question_text,
      question_type: q.question_type,
      is_required: q.is_required,
      choice_mode: q.choice_mode,
      options: q.options,
    }));

    const { error: qInsErr } = await dbClient
      .from('evaluation_questions')
      .insert(rowsToInsert);

    if (qInsErr) {
      return jsonResponse(
        {
          error: `Failed to save evaluation questions: ${qInsErr.message}`,
        },
        500
      );
    }
  }

  const auditAction = (
    publishNow
      ? `EVENT_PUBLISHED|${eventId}|${evRow.title}`
      : `EVENT_SETUP_DRAFT_SAVED|${eventId}|${evRow.title}`
  ).slice(0, 255);

  const actorUserId = Number.isInteger(Number(profile?.user_id))
    ? Number(profile.user_id)
    : null;

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: actorUserId,
    action_performed: auditAction,
    logged_at: new Date().toISOString(),
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  // Dispatch notifications when the event is published
  if (publishNow && !wasAlreadyPublished) {
    const deptId = Number(evRow.organizing_department_id || 0);
    const isCampusWide = normalizedScope === 'Campus-Wide';

    // 1. Notify department Adviser(s) that their officer published the event
    if (deptId) {
      const adviserIds = await getUserIdsByRole(dbClient, 'adviser', deptId);
      if (adviserIds.length > 0) {
        await notifyUsers(dbClient, {
          userIds: adviserIds,
          title: `Event Published: ${evRow.title}`,
          message: `${profile.fullname || 'A department officer'} published "${evRow.title}" (${eventId}) on the student portal.`,
          link: '/adviser/events',
          dedupeKey: `adv-event-published-${eventId}`,
        });
      }
    }

    // 2. Notify eligible Students (Department-only or Campus-wide)
    const studentIds = await getUserIdsByRole(
      dbClient,
      'student',
      isCampusWide ? null : deptId
    );

    if (studentIds.length > 0) {
      await notifyUsers(dbClient, {
        userIds: studentIds,
        title: `New Event Published: ${evRow.title}`,
        message: isCampusWide
          ? `A new campus-wide event "${evRow.title}" (${eventId}) is now open for student registration.`
          : `A new department event "${evRow.title}" (${eventId}) is now open for registration.`,
        link: '/students/events',
        dedupeKey: `stu-event-published-${eventId}`,
      });
    }
  }

  return jsonResponse({
    data: {
      ok: true,
      eventId,
      isPublished: publishNow || wasAlreadyPublished,
      eventStatus: publishNow ? 'Published' : currentEventStatus,
      registrationStatus: nextRegistrationStatus,
      certTemplateId,
      templateId: evalTemplateId,
      evalTemplateId,
    },
  });
}

if (action === 'toggleEventRegistrationStatus') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
  if (!eventId) {
    return jsonResponse({ error: 'Event ID is required.' }, 400);
  }

  const rawTargetStatus = String(
    payload?.registrationStatus ?? payload?.registration_status ?? ''
  ).trim();

  const normalizedTarget = rawTargetStatus.toLowerCase();
  const targetStatus =
    normalizedTarget === 'open'
      ? 'Open'
      : normalizedTarget === 'closed'
        ? 'Closed'
        : '';

  if (!targetStatus) {
    return jsonResponse(
      {
        error:
          'Invalid target registration status. Officers can only set registration_status to "Open" or "Closed".',
      },
      400
    );
  }

  const { data: evRow, error: evFetchErr } = await dbClient
    .from('events')
    .select(
      'event_id, title, organizing_department_id, event_status, registration_status, max_registration_limit, registration_deadline'
    )
    .eq('event_id', eventId)
    .maybeSingle();

  if (evFetchErr) {
    return jsonResponse(
      { error: `Failed to verify event: ${evFetchErr.message}` },
      500
    );
  }

  if (!evRow) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }

  const officerDeptId = Number(profile?.department_id ?? 0);
  const requestedDeptId = Number(
    payload?.departmentId ?? payload?.department_id ?? 0
  );
  const eventDeptId = Number(evRow.organizing_department_id ?? 0);

  if (officerDeptId && requestedDeptId && officerDeptId !== requestedDeptId) {
    return jsonResponse(
      { error: 'Forbidden: Department ID does not match your department.' },
      403
    );
  }

  if (officerDeptId && eventDeptId && officerDeptId !== eventDeptId) {
    return jsonResponse(
      { error: 'Forbidden: Event belongs to another department.' },
      403
    );
  }

  const currentEventStatus = String(evRow.event_status || '').trim();
  const currentRegStatus = String(evRow.registration_status || '').trim();

  if (currentEventStatus !== 'Published') {
    return jsonResponse(
      {
        error: `Cannot change registration status while event status is "${currentEventStatus}". Event must be "Published".`,
      },
      400
    );
  }

  // Prevent reopening registration when expired or full unless updated first
  if (targetStatus === 'Open') {
    if (evRow.registration_deadline) {
      const rawDeadline = String(evRow.registration_deadline).trim();
      const dateOnlyMatch = rawDeadline.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const cutoffDate = dateOnlyMatch
        ? new Date(
            Number(dateOnlyMatch[1]),
            Number(dateOnlyMatch[2]) - 1,
            Number(dateOnlyMatch[3]),
            23,
            59,
            59,
            999
          )
        : new Date(rawDeadline);

      if (!Number.isNaN(cutoffDate.getTime()) && cutoffDate < new Date()) {
        return jsonResponse(
          {
            error:
              'Cannot open registration because the registration deadline has already passed. Update the deadline first if needed.',
          },
          409
        );
      }
    }

    const cap = Number(evRow.max_registration_limit ?? 0);
    if (cap > 0) {
      const { count, error: countErr } = await dbClient
        .from('event_registrations')
        .select('registration_id', { count: 'exact', head: true })
        .eq('event_id', eventId)
        .in('registration_status', [
          'Registered',
          'Walk-In Pre-Added',
          'Pending Verification',
          'Pending Payment Verification',
        ]);

      if (countErr) {
        return jsonResponse(
          { error: `Failed to check event capacity: ${countErr.message}` },
          500
        );
      }

      if ((count ?? 0) >= cap) {
        return jsonResponse(
          {
            error:
              'Cannot open registration because the event is already at maximum capacity. Increase max_registration_limit first.',
          },
          409
        );
      }
    }
  }

  if (currentRegStatus === targetStatus) {
    return jsonResponse({
      data: {
        ok: true,
        eventId,
        registrationStatus: currentRegStatus,
        registration_status: currentRegStatus,
        unchanged: true,
      },
    });
  }

  const timestampIso = new Date().toISOString();
  const { data: updatedEvent, error: updErr } = await dbClient
    .from('events')
    .update({
      registration_status: targetStatus,
      updated_at: timestampIso,
    })
    .eq('event_id', eventId)
    .select(
      'event_id, title, organizing_department_id, event_status, registration_status, updated_at'
    )
    .single();

  if (updErr || !updatedEvent) {
    return jsonResponse(
      {
        error: `Failed to update registration status: ${
          updErr?.message || 'Unknown error'
        }`,
      },
      500
    );
  }

  const actorUserId = Number.isInteger(Number(profile?.user_id))
    ? Number(profile.user_id)
    : null;

  const auditAction =
    `EVENT_REGISTRATION_STATUS_CHANGED|${eventId}|${
      currentRegStatus || 'UNKNOWN'
    }->${targetStatus}|OFFICER_${actorUserId ?? 'UNKNOWN'}`.slice(0, 255);

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: actorUserId,
    action_performed: auditAction,
    logged_at: timestampIso,
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  const normalizedEvent = {
    ...updatedEvent,
    approval_status: updatedEvent.event_status,
  };

  return jsonResponse({
    data: {
      ok: true,
      eventId,
      event: normalizedEvent,
      registrationStatus: updatedEvent.registration_status,
      registration_status: updatedEvent.registration_status,
    },
  });
}

if (action === 'getOfficerDepartmentEvents') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const officerDeptId = Number(profile?.department_id ?? 0);
  const requestedDeptId = Number(
    payload?.departmentId ?? payload?.department_id ?? 0
  );

  if (officerDeptId && requestedDeptId && officerDeptId !== requestedDeptId) {
    return jsonResponse(
      { error: 'Forbidden: Department ID does not match your department.' },
      403
    );
  }

  const departmentId = officerDeptId || requestedDeptId;
  if (!departmentId) {
    return jsonResponse(
      { error: 'Department ID is required to load events.' },
      400
    );
  }

  const normalizeSY = (v = '') =>
    String(v || '').replace(/\s*[–—-]\s*/g, '-').trim();

  const normalizeSem = (v = '') => {
    const clean = String(v || '').trim();
    if (!clean) return '';
    const lower = clean.toLowerCase();
    if (lower === '1st semester' || lower === '1st') return '1st Semester';
    if (lower === '2nd semester' || lower === '2nd') return '2nd Semester';
    if (lower === 'summer') return 'Summer';
    return clean;
  };

  const schoolYear = normalizeSY(
    payload?.schoolYear ?? payload?.school_year ?? ''
  );
  const semester = normalizeSem(payload?.semester ?? '');

  let query = dbClient
    .from('events')
    .select(
      `
      event_id,
      title,
      description,
      school_year,
      semester,
      organizing_department_id,
      created_by_officer_id,
      template_id,
      audience_scope,
      modality,
      requirement_type,
      required_year_level,
      fine_points,
      is_paid_event,
      registration_fee,
      max_registration_limit,
      registration_deadline,
      registration_status,
      event_status,
      evaluation_unlocked,
      banner_url,
      letter_of_intent_url,
      created_at,
      updated_at,
      facility_clearances (
        clearance_id,
        event_id,
        venue_id,
        event_date,
        start_time,
        end_time,
        clearance_status,
        remarks,
        venues (
          venue_id,
          venue_name
        )
      )
      `
    )
    .eq('organizing_department_id', departmentId)
    .neq('event_status', 'Cancelled')
    .order('created_at', { ascending: false });

  if (schoolYear) {
    const displaySY = schoolYear.includes('-')
      ? schoolYear.replace('-', ' – ')
      : schoolYear;
    const syVariants = Array.from(new Set([schoolYear, displaySY]));
    query = query.in('school_year', syVariants);
  }
  if (semester) {
    query = query.eq('semester', semester);
  }

  const { data: eventsRows, error: eventsErr } = await query;

  if (eventsErr) {
    return jsonResponse(
      { error: `Failed to load department events: ${eventsErr.message}` },
      500
    );
  }

  const normalizedEvents = (eventsRows ?? []).map((ev) => ({
    ...ev,
    school_year: normalizeSY(ev.school_year),
    semester: normalizeSem(ev.semester),
    approval_status: ev.event_status,
  }));

  return jsonResponse({
    data: { events: normalizedEvents },
  });
}

if (action === 'getOfficerMasterlistSnapshot') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const officerDeptId = Number(profile?.department_id ?? 0);
  const requestedDeptId = Number(
    payload?.departmentId ?? payload?.department_id ?? 0
  );

  if (officerDeptId && requestedDeptId && officerDeptId !== requestedDeptId) {
    return jsonResponse(
      { error: 'Forbidden: Department ID does not match your department.' },
      403
    );
  }

  const departmentId = officerDeptId || requestedDeptId;
  if (!departmentId) {
    return jsonResponse(
      { error: 'Department ID is required to load masterlist.' },
      400
    );
  }

  const { schoolYear: rawSY, semester: rawSem } =
    typeof parseTermFilter === 'function' ? parseTermFilter(payload) : {};
  const schoolYear = String(
    payload?.schoolYear ?? payload?.school_year ?? rawSY ?? ''
  )
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();
  const semester = String(payload?.semester ?? rawSem ?? '').trim();

  let mlQuery = dbClient
    .from('masterlists')
    .select(
      'masterlist_id, department_id, uploaded_by_officer_id, school_year, semester, file_name, is_active, uploaded_at'
    )
    .eq('department_id', departmentId)
    .order('is_active', { ascending: false })
    .order('uploaded_at', { ascending: false })
    .limit(10);

  if (schoolYear) {
    const displaySY = schoolYear.includes('-')
      ? schoolYear.replace('-', ' – ')
      : schoolYear;
    const syVariants = Array.from(new Set([schoolYear, displaySY]));
    mlQuery = mlQuery.in('school_year', syVariants);
  }
  if (semester) {
    mlQuery = mlQuery.eq('semester', semester);
  }

  const { data: mlRows, error: mlErr } = await mlQuery;

  if (mlErr) {
    return jsonResponse(
      { error: `Failed to load masterlist snapshot: ${mlErr.message}` },
      500
    );
  }

  const activeMasterlist =
    (mlRows || []).find((m) => Boolean(m.is_active)) || mlRows?.[0] || null;

  let entries = [];
  if (activeMasterlist?.masterlist_id) {
    const { data: entryRows, error: entryErr } = await dbClient
      .from('masterlist_entries')
      .select(
        'entry_id, masterlist_id, dwcc_id_number, full_name, course_and_year, gender, email, verification_status'
      )
      .eq('masterlist_id', activeMasterlist.masterlist_id)
      .order('entry_id', { ascending: true });

    if (entryErr) {
      return jsonResponse(
        { error: `Failed to load masterlist entries: ${entryErr.message}` },
        500
      );
    }
    entries = entryRows ?? [];
  }

  const candidateIds = Array.from(
    new Set(
      entries
        .map((e) => String(e.dwcc_id_number || '').trim())
        .filter(Boolean)
    )
  );

  let excludedIds = [];
  if (candidateIds.length > 0) {
    const { data: matchedUsers, error: nonStudErr } = await dbClient
      .from('users')
      .select('dwcc_id_number, roles:role_id ( role_name )')
      .in('dwcc_id_number', candidateIds);

    if (nonStudErr) {
      return jsonResponse(
        {
          error: `Failed to verify student account roles: ${nonStudErr.message}`,
        },
        500
      );
    }

    excludedIds = (matchedUsers || [])
      .filter((u) => {
        const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
        const rName = String(roleObj?.role_name || '').toLowerCase();
        return rName && rName !== 'student';
      })
      .map((u) => String(u.dwcc_id_number).trim())
      .filter(Boolean);
  }

  return jsonResponse({
    data: {
      masterlist: activeMasterlist,
      entries,
      excludedIds,
    },
  });
}

if (action === 'checkInAttendee') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const eventId = String(
    payload?.eventId ?? payload?.event_id ?? ''
  ).trim();
  const identifier = String(payload?.identifier ?? '').trim();
  const safeIdentifier = sanitizeFilterValue(identifier);
  const officerId = Number(
    payload?.officerId ?? payload?.officer_id ?? profile?.user_id ?? 0
  );
  const officerDeptId = Number(profile?.department_id ?? 0);
  const requestedDeptId = Number(
    payload?.departmentId ?? payload?.department_id ?? 0
  );

  if (officerDeptId && requestedDeptId && officerDeptId !== requestedDeptId) {
    return jsonResponse(
      { error: 'Forbidden: Department ID does not match your department.' },
      403
    );
  }

  if (!eventId || !identifier || !safeIdentifier) {
    return jsonResponse(
      { error: 'Event ID and student DWCC ID or RFID are required.' },
      400
    );
  }

  if (!Number.isInteger(officerId) || officerId <= 0) {
    return jsonResponse(
      { error: 'Officer ID is required to record attendance.' },
      400
    );
  }

  const { data: evCheck, error: evCheckErr } = await dbClient
    .from('events')
    .select(
      'event_id, school_year, semester, audience_scope, is_paid_event, registration_fee, event_status, evaluation_unlocked, organizing_department_id'
    )
    .eq('event_id', eventId)
    .maybeSingle();

  if (evCheckErr) {
    return jsonResponse(
      { error: `Failed to verify event status: ${evCheckErr.message}` },
      500
    );
  }
  if (!evCheck) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }
  if (
    officerDeptId &&
    Number(evCheck.organizing_department_id) !== officerDeptId
  ) {
    return jsonResponse(
      { error: 'Forbidden: Event belongs to another department.' },
      403
    );
  }

  const currentEventStatus = String(evCheck.event_status || '').trim();
  const evStatusLower = currentEventStatus.toLowerCase();

  if (evStatusLower === 'completed') {
    return jsonResponse(
      { error: 'This event is already completed. Check-in is closed.' },
      400
    );
  }
  if (!ACTIVE_ATTENDANCE_STATUSES.has(evStatusLower)) {
    return jsonResponse(
      {
        error: `Cannot check in attendees while event status is "${currentEventStatus}".`,
      },
      400
    );
  }

  const targetDeptId = Number(
    evCheck.organizing_department_id || officerDeptId || requestedDeptId || 0
  );
  const resolvedAudienceScope = String(
    payload?.audienceScope ?? evCheck.audience_scope ?? 'Department-Only'
  ).trim();
  const scopeLower = resolvedAudienceScope.toLowerCase();
  const isDeptExclusive =
    scopeLower === 'department exclusive' ||
    scopeLower === 'department-only' ||
    scopeLower === 'department only';
  const isPaidEvent =
    Boolean(evCheck.is_paid_event) ||
    Number(evCheck.registration_fee ?? 0) > 0;
  const requiresRegistration = !isDeptExclusive || isPaidEvent;

  // 1. Check public.users first
  const { data: matchedUsers, error: userErr } = await dbClient
    .from('users')
    .select(
      `
      user_id,
      fullname,
      dwcc_id_number,
      rfid_tag_uid,
      account_status,
      department_id,
      departments:department_id (
        department_id,
        department_code,
        department_name
      )
      `
    )
    .or(
      `dwcc_id_number.ilike.${safeIdentifier},rfid_tag_uid.ilike.${safeIdentifier}`
    )
    .limit(1);

  if (userErr) {
    return jsonResponse(
      { error: `Failed to look up student: ${userErr.message}` },
      500
    );
  }

  const student = matchedUsers?.[0] || null;
  let masterlistMatch = null;

  // Resolve active department masterlist for event department/term
  let activeMlId = null;
  if (targetDeptId) {
    const targetSY = normalizeSchoolYear(
      payload?.schoolYear ?? evCheck.school_year ?? ''
    );
    const targetSem = String(
      payload?.semester ?? evCheck.semester ?? ''
    ).trim();

    let mlQuery = dbClient
      .from('masterlists')
      .select('masterlist_id, is_active, school_year, semester')
      .eq('department_id', targetDeptId)
      .order('is_active', { ascending: false })
      .order('uploaded_at', { ascending: false })
      .limit(10);

    if (targetSY) {
      const displaySY = targetSY.includes('-')
        ? targetSY.replace('-', ' – ')
        : targetSY;
      mlQuery = mlQuery.in(
        'school_year',
        Array.from(new Set([targetSY, displaySY]))
      );
    }
    if (targetSem) {
      mlQuery = mlQuery.eq('semester', targetSem);
    }

    const { data: mlRows } = await mlQuery;
    const chosenMl =
      (mlRows || []).find((m) => Boolean(m.is_active)) || mlRows?.[0] || null;
    activeMlId = chosenMl?.masterlist_id ?? null;

    if (!activeMlId && (targetSY || targetSem)) {
      const { data: fallbackMlRows } = await dbClient
        .from('masterlists')
        .select('masterlist_id, is_active, school_year, semester')
        .eq('department_id', targetDeptId)
        .order('is_active', { ascending: false })
        .order('uploaded_at', { ascending: false })
        .limit(10);
      const chosenFallback =
        (fallbackMlRows || []).find((m) => Boolean(m.is_active)) ||
        fallbackMlRows?.[0] ||
        null;
      activeMlId = chosenFallback?.masterlist_id ?? null;
    }
  }

  // 2. Check masterlist_entries by DWCC ID or full_name
  const lookupKey = String(student?.dwcc_id_number || identifier).trim();
  const safeLookupKey = sanitizeFilterValue(lookupKey);

  if (safeLookupKey) {
    let entryQuery = dbClient
      .from('masterlist_entries')
      .select(
        'entry_id, masterlist_id, dwcc_id_number, full_name, course_and_year, gender, email, verification_status'
      )
      .or(
        `dwcc_id_number.ilike.${safeLookupKey},full_name.ilike.%${safeLookupKey}%`
      );

    if (activeMlId) {
      entryQuery = entryQuery.eq('masterlist_id', activeMlId);
    }

    const { data: mlMatch, error: mlErr } = await entryQuery
      .limit(1)
      .maybeSingle();

    if (mlErr) {
      return jsonResponse(
        { error: `Failed to verify active masterlist: ${mlErr.message}` },
        500
      );
    }

    masterlistMatch = mlMatch || null;
  }

  if (!student && !masterlistMatch) {
    return jsonResponse({
      data: {
        error: `No student found matching "${identifier}" in accounts or active masterlist.`,
        clearInput: true,
      },
    });
  }

  if (!student?.user_id) {
    return jsonResponse({
      data: {
        error: `Student "${
          masterlistMatch?.full_name || identifier
        }" is on the masterlist but does not have an active user account yet for attendance logging.`,
        clearInput: true,
      },
    });
  }

  const resolvedDwccId = String(
    student.dwcc_id_number || masterlistMatch?.dwcc_id_number || identifier
  ).trim();
  const resolvedFullName =
    String(student.fullname || '').trim() ||
    String(masterlistMatch?.full_name || '').trim() ||
    resolvedDwccId ||
    'Student';
  const resolvedCourseYear =
    String(masterlistMatch?.course_and_year || '').trim() ||
    'Enrolled Student';

  const studentStatusLower = String(student.account_status || '')
    .trim()
    .toLowerCase();
  if (
    studentStatusLower === 'suspended' ||
    studentStatusLower === 'inactive'
  ) {
    return jsonResponse({
      data: {
        error: `${resolvedFullName} (${resolvedDwccId}) account is ${student.account_status}.`,
        clearInput: true,
      },
    });
  }

  if (
    isDeptExclusive &&
    targetDeptId &&
    Number(student.department_id) !== targetDeptId &&
    !masterlistMatch
  ) {
    return jsonResponse({
      data: {
        error: `${resolvedFullName} (${resolvedDwccId}) is not in your exclusive department.`,
        clearInput: true,
      },
    });
  }

  // Duplicate check-in guard
  const { data: existingLog, error: dupErr } = await dbClient
    .from('attendance_logs')
    .select('attendance_id, check_in_timestamp')
    .eq('event_id', eventId)
    .eq('student_id', student.user_id)
    .maybeSingle();

  if (dupErr) {
    return jsonResponse(
      { error: `Failed to verify existing check-in: ${dupErr.message}` },
      500
    );
  }

  if (existingLog) {
    return jsonResponse({
      data: {
        error: `${resolvedFullName} (${resolvedDwccId}) is already checked in for this event.`,
        clearInput: true,
      },
    });
  }

  const { data: regRow, error: regLookupErr } = await dbClient
    .from('event_registrations')
    .select('registration_id, registration_status')
    .eq('event_id', eventId)
    .eq('student_id', student.user_id)
    .neq('registration_status', 'Cancelled')
    .maybeSingle();

  if (regLookupErr) {
    return jsonResponse(
      {
        error: `Failed to check registration status: ${regLookupErr.message}`,
      },
      500
    );
  }

  const existingReg = regRow || null;
  const regStatusLower = String(existingReg?.registration_status || '')
    .trim()
    .toLowerCase();
  const hasValidRegistration =
    Boolean(existingReg) &&
    !regStatusLower.includes('reject') &&
    (!isPaidEvent || !regStatusLower.includes('pending'));

  if (requiresRegistration && !hasValidRegistration) {
    const reasonText = isPaidEvent
      ? 'This is a paid event and requires an approved registration — walk-ins are not allowed.'
      : 'This event is open to all students and requires prior registration — walk-ins are not allowed.';

    return jsonResponse({
      data: {
        error: `${resolvedFullName} (${resolvedDwccId}) is not registered for this event. ${reasonText}`,
        clearInput: true,
      },
    });
  }

  const isWalkIn = !hasValidRegistration;
  const participantType = isWalkIn
    ? 'Walk-in Attendee'
    : 'Pre-Registered Attendee';

  const timestampIso = new Date().toISOString();
  const { data: insertedLog, error: logInsErr } = await dbClient
    .from('attendance_logs')
    .insert({
      event_id: eventId,
      student_id: student.user_id,
      participant_type: participantType,
      verified_by_officer_id: officerId,
      check_in_timestamp: timestampIso,
    })
    .select()
    .single();

  if (logInsErr) {
    return jsonResponse(
      { error: `Failed to record attendance log: ${logInsErr.message}` },
      500
    );
  }

  const auditAction =
    `ATTENDANCE_CHECK_IN|${eventId}|${student.user_id}|${resolvedDwccId}|${participantType}`.slice(
      0,
      255
    );

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: officerId,
    action_performed: auditAction,
    logged_at: timestampIso,
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  return jsonResponse({
    data: {
      attendanceLog: {
        ...insertedLog,
        dwcc_id_number: resolvedDwccId,
        fullname: resolvedFullName,
        course_and_year: resolvedCourseYear,
        masterlist_entry: masterlistMatch,
      },
      student: {
        ...student,
        fullname: resolvedFullName,
        dwcc_id_number: resolvedDwccId,
      },
      masterlistMatch,
      isWalkIn,
    },
  });
}

if (action === 'closeEvent') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
  if (!eventId) {
    return jsonResponse({ error: 'Event ID is required.' }, 400);
  }

  const { data: evRow, error: evErr } = await dbClient
    .from('events')
    .select(
      'event_id, title, organizing_department_id, school_year, semester, audience_scope, event_status, registration_status, evaluation_unlocked, requirement_type, required_year_level, fine_points'
    )
    .eq('event_id', eventId)
    .maybeSingle();

  if (evErr) {
    return jsonResponse(
      { error: `Failed to verify event: ${evErr.message}` },
      500
    );
  }
  if (!evRow) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }
  if (
    profile?.department_id &&
    Number(evRow.organizing_department_id) !== Number(profile.department_id)
  ) {
    return jsonResponse(
      { error: 'Forbidden: Event belongs to another department.' },
      403
    );
  }

  const currentStatus = String(evRow.event_status || '').trim();
  const currentStatusLower = currentStatus.toLowerCase();

  if (currentStatusLower !== 'published' && currentStatusLower !== 'completed') {
    return jsonResponse(
      {
        error: `Cannot close event while status is "${currentStatus || 'Unknown'}".`,
      },
      400
    );
  }

  const nowIso = new Date().toISOString();
  const rawRequestedReg = String(
    payload?.registrationStatus ?? payload?.registration_status ?? 'Closed'
  ).trim();
  const allowedRegStatuses = new Set([
    'Not Yet Open',
    'Open',
    'Closed',
    'Full',
  ]);
  const nextRegStatus =
    rawRequestedReg.toLowerCase() === 'completed' ||
    !allowedRegStatuses.has(rawRequestedReg)
      ? 'Closed'
      : rawRequestedReg;

  if (typeof setActorRole === 'function') {
    try {
      await setActorRole(dbClient, 'officer');
    } catch {
      // Ignore if session variable setter is not configured on client
    }
  }

  if (
    currentStatusLower !== 'completed' ||
    String(evRow.registration_status || '').trim() !== nextRegStatus
  ) {
    const { error: updErr } = await dbClient
      .from('events')
      .update({
        event_status: 'Completed',
        registration_status: nextRegStatus,
        updated_at: nowIso,
      })
      .eq('event_id', eventId);

    if (updErr) {
      return jsonResponse(
        { error: `Failed to close event: ${updErr.message}` },
        500
      );
    }
  }

  let finesReconciliation = null;
  let reconciliationError = null;
  const reqType = String(evRow.requirement_type || 'Optional').trim();

  if (
    reqType !== 'Optional' &&
    typeof reconcileEventAbsencesAndFines === 'function'
  ) {
    try {
      finesReconciliation = await reconcileEventAbsencesAndFines(
        dbClient,
        eventId,
        profile?.user_id ?? null
      );
    } catch (recErr) {
      reconciliationError = recErr?.message || String(recErr);
      console.error(
        'Automatic absence/fines reconciliation on closeEvent failed:',
        reconciliationError
      );
    }
  }

  const resolvedTitle = String(
    payload?.eventTitle ?? payload?.event_title ?? evRow.title ?? eventId
  ).trim();

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: profile?.user_id ?? null,
    action_performed: `EVENT_CLOSED|${eventId}|${resolvedTitle}`.slice(0, 255),
    logged_at: nowIso,
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  return jsonResponse({
    data: {
      ok: true,
      eventId,
      approvalStatus: 'Completed',
      registrationStatus: nextRegStatus,
      evaluationUnlocked: Boolean(evRow.evaluation_unlocked),
      finesReconciliation,
      ...(reconciliationError ? { reconciliationError } : {}),
    },
  });
}

if (
  action === 'unlockEventEvaluations' ||
  action === 'lockEventEvaluations' ||
  action === 'toggleEventEvaluations'
) {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
  if (!eventId) {
    return jsonResponse({ error: 'Event ID is required.' }, 400);
  }

  const { data: evRow, error: evErr } = await dbClient
    .from('events')
    .select(
      'event_id, title, organizing_department_id, school_year, semester, audience_scope, event_status, registration_status, evaluation_unlocked, requirement_type, required_year_level, fine_points'
    )
    .eq('event_id', eventId)
    .maybeSingle();

  if (evErr) {
    return jsonResponse(
      { error: `Failed to verify event: ${evErr.message}` },
      500
    );
  }
  if (!evRow) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }
  if (
    profile?.department_id &&
    Number(evRow.organizing_department_id) !== Number(profile.department_id)
  ) {
    return jsonResponse(
      { error: 'Forbidden: Event belongs to another department.' },
      403
    );
  }

  let nextUnlocked;
  if (action === 'lockEventEvaluations') {
    nextUnlocked = false;
  } else if (typeof payload?.unlock === 'boolean') {
    nextUnlocked = payload.unlock;
  } else if (typeof payload?.evaluationUnlocked === 'boolean') {
    nextUnlocked = payload.evaluationUnlocked;
  } else if (typeof payload?.evaluation_unlocked === 'boolean') {
    nextUnlocked = payload.evaluation_unlocked;
  } else if (action === 'toggleEventEvaluations') {
    nextUnlocked = !Boolean(evRow.evaluation_unlocked);
  } else {
    nextUnlocked = true;
  }

  const evStatus = String(evRow.event_status || '').trim();
  const statusLower = evStatus.toLowerCase();
  const isPublishedOrCompleted =
    statusLower === 'published' || statusLower === 'completed';

  if (!isPublishedOrCompleted) {
    return jsonResponse(
      {
        error: `Evaluations can only be unlocked or locked for "Published" or "Completed" events (current status: "${evStatus || 'Unknown'}").`,
      },
      400
    );
  }

  const nowIso = new Date().toISOString();
  const { error: updErr } = await dbClient
    .from('events')
    .update({
      evaluation_unlocked: nextUnlocked,
      updated_at: nowIso,
    })
    .eq('event_id', eventId);

  if (updErr) {
    return jsonResponse(
      {
        error: `Failed to ${nextUnlocked ? 'unlock' : 'lock'} evaluations: ${updErr.message}`,
      },
      500
    );
  }

  // Automatically mark absentees & refresh semester fines when unlocking a required event
  let finesReconciliation = null;
  let reconciliationError = null;
  const reqType = String(evRow.requirement_type || 'Optional').trim();

  if (
    nextUnlocked &&
    reqType !== 'Optional' &&
    typeof reconcileEventAbsencesAndFines === 'function'
  ) {
    try {
      finesReconciliation = await reconcileEventAbsencesAndFines(
        dbClient,
        eventId,
        profile?.user_id ?? null
      );
    } catch (recErr) {
      reconciliationError = recErr?.message || String(recErr);
      console.error(
        'Automatic absence/fines reconciliation failed:',
        reconciliationError
      );
    }
  }

  const resolvedTitle = String(
    payload?.eventTitle ?? payload?.event_title ?? evRow.title ?? eventId
  ).trim();

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: profile?.user_id ?? null,
    action_performed: `${
      nextUnlocked ? 'EVALUATIONS_UNLOCKED' : 'EVALUATIONS_LOCKED'
    }|${eventId}|${resolvedTitle}`.slice(0, 255),
    logged_at: nowIso,
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  // 1. Notify department Adviser(s)
  const deptId = Number(evRow.organizing_department_id || 0);
  if (
    deptId &&
    typeof getUserIdsByRole === 'function' &&
    typeof notifyUsers === 'function'
  ) {
    const adviserIds = await getUserIdsByRole(dbClient, 'adviser', deptId);
    if (adviserIds.length > 0) {
      await notifyUsers(dbClient, {
        userIds: adviserIds,
        title: nextUnlocked
          ? `Evaluations Opened: ${resolvedTitle}`
          : `Evaluations Locked: ${resolvedTitle}`,
        message: nextUnlocked
          ? `${profile?.fullname || 'An officer'} opened post-event evaluations for "${resolvedTitle}" (${eventId}).`
          : `${profile?.fullname || 'An officer'} locked post-event evaluations for "${resolvedTitle}" (${eventId}).`,
        link: '/adviser/evaluations',
      });
    }
  }

  // 2. Notify checked-in Students (attendance_logs)
  const { data: checkedInRows, error: attErr } = await dbClient
    .from('attendance_logs')
    .select('student_id')
    .eq('event_id', eventId);

  if (attErr) {
    console.warn(
      'Attendance lookup for evaluation notifications failed:',
      attErr.message
    );
  }

  const attendeeIds = Array.from(
    new Set(
      (checkedInRows || [])
        .map((row) => Number(row.student_id))
        .filter((id) => Number.isFinite(id) && id > 0)
    )
  );

  if (attendeeIds.length > 0 && typeof notifyUsers === 'function') {
    await notifyUsers(dbClient, {
      userIds: attendeeIds,
      title: nextUnlocked
        ? `Evaluation Open: ${resolvedTitle}`
        : `Evaluation Closed: ${resolvedTitle}`,
      message: nextUnlocked
        ? `Post-event evaluation for "${resolvedTitle}" is now open in your Student Dashboard. Submit your feedback to receive your certificate.`
        : `Post-event evaluation for "${resolvedTitle}" has been locked by the organizing department.`,
      link: '/students/evaluations',
    });
  }

  return jsonResponse({
    data: {
      ok: true,
      eventId,
      evaluationUnlocked: nextUnlocked,
      eventStatus: evRow.event_status,
      approvalStatus: evRow.event_status,
      registrationStatus: evRow.registration_status || 'Closed',
      finesReconciliation,
      ...(reconciliationError ? { reconciliationError } : {}),
    },
  });
}

if (action === 'getOfficerEvaluationsReport') {
  if (!hasAllowedRole(profile, ['Department Officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const officerDeptId = Number(profile?.department_id ?? 0);
  const requestedDeptId = Number(
    payload?.departmentId ?? payload?.department_id ?? 0
  );

  if (officerDeptId && requestedDeptId && officerDeptId !== requestedDeptId) {
    return jsonResponse(
      { error: 'Forbidden: Department ID does not match your department.' },
      403
    );
  }

  const deptId = officerDeptId || requestedDeptId;
  if (!deptId) {
    return jsonResponse({ error: 'Department ID is required.' }, 400);
  }

  // Prefer service-role admin client if defined in worker scope so student-only
  // RLS policies on evaluation_responses never silently return [] for officers.
  const adminClient =
    typeof supabaseAdmin !== 'undefined' && supabaseAdmin
      ? supabaseAdmin
      : dbClient;

  const editableStatuses = ['Completed', 'Unpublished', 'Published'];
  const requestedStatuses = Array.isArray(payload?.statuses)
    ? payload.statuses.filter((s) => editableStatuses.includes(String(s)))
    : editableStatuses;
  const targetStatuses =
    requestedStatuses.length > 0 ? requestedStatuses : editableStatuses;

  const { data: events, error: evErr } = await adminClient
    .from('events')
    .select(
      `
      event_id,
      title,
      description,
      organizing_department_id,
      template_id,
      event_status,
      registration_status,
      evaluation_unlocked,
      school_year,
      semester,
      modality,
      audience_scope,
      requirement_type,
      required_year_level,
      created_at,
      facility_clearances (
        clearance_id,
        venue_id,
        event_date,
        start_time,
        end_time,
        clearance_status,
        venues:venue_id ( venue_id, venue_name )
      )
    `
    )
    .eq('organizing_department_id', deptId)
    .in('event_status', targetStatuses)
    .order('created_at', { ascending: false });

  if (evErr) {
    return jsonResponse(
      { error: `Failed to load department events: ${evErr.message}` },
      500
    );
  }

  const eventList = (events || []).map((ev) => ({
    ...ev,
    event_id: String(ev.event_id || '').trim(),
    approval_status: ev.event_status,
  }));

  const eventIds = eventList.map((e) => e.event_id).filter(Boolean);
  const eventIdLookup = new Map(
    eventIds.map((id) => [id.toLowerCase(), id])
  );

  // Fetch templates scoped to the officer's department
  const { data: deptUsers, error: usersErr } = await adminClient
    .from('users')
    .select('user_id')
    .eq('department_id', deptId);

  if (usersErr) {
    return jsonResponse(
      { error: `Failed to load department officers: ${usersErr.message}` },
      500
    );
  }

  const deptOfficerIds = (deptUsers || [])
    .map((u) => Number(u.user_id))
    .filter(Boolean);

  let templatesQuery = adminClient
    .from('evaluation_templates')
    .select(
      'template_id, template_name, department_id, instructions, created_by_officer_id'
    )
    .order('template_name', { ascending: true });

  if (deptOfficerIds.length > 0) {
    templatesQuery = templatesQuery.or(
      `department_id.eq.${deptId},created_by_officer_id.in.(${deptOfficerIds.join(',')})`
    );
  } else {
    templatesQuery = templatesQuery.eq('department_id', deptId);
  }

  const { data: rawDeptTemplates, error: allTplErr } = await templatesQuery;

  if (allTplErr) {
    return jsonResponse(
      { error: `Failed to load evaluation templates: ${allTplErr.message}` },
      500
    );
  }

  const allDeptTemplates = (rawDeptTemplates || []).filter(
    (t) =>
      Number(t.department_id) === deptId ||
      (t.department_id == null &&
        deptOfficerIds.includes(Number(t.created_by_officer_id)))
  );

  const templateIds = Array.from(
    new Set([
      ...eventList.map((e) => Number(e.template_id)).filter(Boolean),
      ...allDeptTemplates.map((t) => Number(t.template_id)).filter(Boolean),
    ])
  );

  if (eventIds.length === 0) {
    return jsonResponse({
      data: {
        events: [],
        templates: allDeptTemplates,
        questions: [],
        responses: [],
        attendanceLogs: [],
        individualSubmissionsByEvent: {},
      },
    });
  }

  // Fetch all responses (up to 10k) and match normalized event_ids in JS so
  // casing or trailing spaces in evaluation_responses.event_id never drop rows.
  const [
    { data: questions, error: qErr },
    { data: allRawResponses, error: respErr },
    { data: attendanceLogs, error: attErr },
  ] = await Promise.all([
    templateIds.length > 0
      ? adminClient
          .from('evaluation_questions')
          .select(
            'question_id, template_id, question_text, question_type, choice_mode, options, is_required'
          )
          .in('template_id', templateIds)
          .order('question_id', { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    adminClient
      .from('evaluation_responses')
      .select(
        'response_id, event_id, student_id, question_id, answer_text, submitted_at'
      )
      .order('submitted_at', { ascending: false })
      .range(0, 9999),
    adminClient
      .from('attendance_logs')
      .select(
        'attendance_id, event_id, student_id, dwcc_id_number, participant_type, check_in_timestamp'
      )
      .in('event_id', eventIds)
      .range(0, 9999),
  ]);

  if (qErr || respErr || attErr) {
    return jsonResponse(
      {
        error:
          qErr?.message ||
          respErr?.message ||
          attErr?.message ||
          'Failed to load evaluation report data.',
      },
      500
    );
  }

  const matchedRawResponses = (allRawResponses || []).filter((r) => {
    const norm = String(r.event_id || '').trim().toLowerCase();
    return eventIdLookup.has(norm);
  });

  // Fetch respondent user records separately so join hints never drop rows
  const respondentIds = Array.from(
    new Set(
      matchedRawResponses.map((r) => Number(r.student_id)).filter(Boolean)
    )
  );

  const { data: respondentUsers } =
    respondentIds.length > 0
      ? await adminClient
          .from('users')
          .select('user_id, dwcc_id_number, fullname')
          .in('user_id', respondentIds)
      : { data: [] };

  const usersById = new Map(
    (respondentUsers || []).map((u) => [Number(u.user_id), u])
  );

  const responses = matchedRawResponses.map((r) => {
    const canonicalEventId =
      eventIdLookup.get(String(r.event_id || '').trim().toLowerCase()) ||
      String(r.event_id || '').trim();
    const u = usersById.get(Number(r.student_id)) || null;
    return {
      ...r,
      event_id: canonicalEventId,
      users: u,
    };
  });

  const questionMap = new Map(
    (questions || []).map((q) => [Number(q.question_id), q])
  );

  // Group individual student answers per event
  const groupedByEvent = {};
  for (const r of responses) {
    const evKey = r.event_id;
    if (!evKey) continue;
    if (!groupedByEvent[evKey]) {
      groupedByEvent[evKey] = new Map();
    }

    const stuKey = String(r.student_id ?? `anon-${r.response_id}`);
    const u = r.users;
    const studentName =
      String(u?.fullname || '').trim() ||
      (r.student_id != null ? `Student #${r.student_id}` : 'Anonymous Student');
    const dwccId = u?.dwcc_id_number || '—';

    if (!groupedByEvent[evKey].has(stuKey)) {
      groupedByEvent[evKey].set(stuKey, {
        studentId: r.student_id ?? stuKey,
        studentName,
        dwccId,
        submittedAt: r.submitted_at || '',
        answers: [],
      });
    }

    const studentSub = groupedByEvent[evKey].get(stuKey);
    if (
      r.submitted_at &&
      (!studentSub.submittedAt ||
        new Date(r.submitted_at).getTime() >
          new Date(studentSub.submittedAt).getTime())
    ) {
      studentSub.submittedAt = r.submitted_at;
    }

    const qMeta = questionMap.get(Number(r.question_id));
    const rawQType = String(qMeta?.question_type || '').toLowerCase();
    const isChoice =
      rawQType.includes('multiple choice') ||
      rawQType.includes('radio') ||
      rawQType.includes('checkbox');
    const resolvedType = isChoice ? 'Multiple Choice' : 'Open Text';
    const resolvedChoiceMode = isChoice
      ? qMeta?.choice_mode ||
        (rawQType.includes('checkbox') ? 'checkbox' : 'radio')
      : null;

    studentSub.answers.push({
      responseId: r.response_id,
      questionId: r.question_id,
      questionText: qMeta?.question_text || `Question #${r.question_id}`,
      questionType: resolvedType,
      choiceMode: resolvedChoiceMode,
      answerText: r.answer_text,
      submittedAt: r.submitted_at,
    });
  }

  const individualSubmissionsByEvent = {};
  for (const [evKey, mapObj] of Object.entries(groupedByEvent)) {
    individualSubmissionsByEvent[evKey] = Array.from(mapObj.values()).sort(
      (a, b) => a.studentName.localeCompare(b.studentName)
    );
  }

  return jsonResponse({
    data: {
      events: eventList,
      templates: allDeptTemplates,
      questions: questions || [],
      responses,
      attendanceLogs: attendanceLogs || [],
      individualSubmissionsByEvent,
      _debug: {
        totalResponsesVisibleToWorker: (allRawResponses || []).length,
        matchedResponsesCount: responses.length,
        sampleResponseEventIds: Array.from(
          new Set((allRawResponses || []).map((r) => r.event_id))
        ).slice(0, 10),
      },
    },
  });
}

if (action === 'addEvaluationQuestion') {
  return await handleAddEvaluationQuestion(dbClient, profile, payload);
}

if (action === 'updateEventEvaluation') {
  return await handleUpdateEventEvaluation(dbClient, profile, payload);
}

if (action === 'updateEvaluationQuestion') {
  return await handleUpdateEvaluationQuestion(dbClient, profile, payload);
}

if (action === 'deleteEvaluationQuestion') {
  return await handleDeleteEvaluationQuestion(dbClient, profile, payload);
}

  if (action === 'getDepartmentRfidDirectory') {
    if (!hasAllowedRole(profile, ['officer'])) {
      return jsonResponse(
        { error: 'Forbidden: Officer access required.' },
        403
      );
    }

    const deptId = Number(
      payload?.departmentId ?? payload?.department_id ?? profile?.department_id ?? 0
    );
    if (!deptId) {
      return jsonResponse(
        {
          error: 'Department ID is required to load the student RFID directory.',
        },
        400
      );
    }

    if (profile?.department_id && Number(profile.department_id) !== deptId) {
      return jsonResponse(
        {
          error:
            'Forbidden: You can only view the RFID directory for your assigned department.',
        },
        403
      );
    }

    const { data: usersData, error: usersErr } = await dbClient
      .from('users')
      .select(
        `
      user_id,
      dwcc_id_number,
      fullname,
      email,
      rfid_tag_uid,
      account_status,
      department_id,
      roles:role_id ( role_name )
      `
      )
      .eq('department_id', deptId)
      .order('fullname', { ascending: true });

    if (usersErr) {
      return jsonResponse(
        { error: `Failed to load student RFID directory: ${usersErr.message}` },
        500
      );
    }

    const students = (usersData || [])
      .filter((u) => {
        const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
        const rName = String(roleObj?.role_name || '')
          .trim()
          .toLowerCase();
        return rName === 'student';
      })
      .map((u) => ({
        user_id: u.user_id,
        dwcc_id_number: u.dwcc_id_number || '',
        fullname: u.fullname || '',
        email: u.email || '',
        rfid_tag_uid: u.rfid_tag_uid || null,
        account_status: u.account_status || 'Active',
        department_id: u.department_id,
      }));

    return jsonResponse({ data: { students } });
  }

  // Binds or replaces a physical RFID card UID on a department student's account
  if (action === 'registerStudentRfid') {
    if (!hasAllowedRole(profile, ['officer'])) {
      return jsonResponse(
        { error: 'Forbidden: Officer access required.' },
        403
      );
    }

    const rfidUid = String(
      payload?.rfid_tag_uid ?? payload?.rfidTagUid ?? ''
    ).trim();
    const dwccId = String(
      payload?.dwcc_id_number ?? payload?.dwccIdNumber ?? ''
    ).trim();
    const deptId = Number(
      payload?.departmentId ?? payload?.department_id ?? profile?.department_id ?? 0
    );
    const overwrite = Boolean(payload?.overwrite);

    if (!rfidUid) {
      return jsonResponse(
        { error: 'Please tap or enter a valid RFID tag UID first.' },
        400
      );
    }
    if (!dwccId) {
      return jsonResponse(
        { error: 'Please enter the student’s DWCC ID Number.' },
        400
      );
    }

    const safeRfid = sanitizeFilterValue(rfidUid);
    const safeDwccId = sanitizeFilterValue(dwccId);
    if (!safeRfid || !safeDwccId) {
      return jsonResponse(
        { error: 'Invalid RFID UID or DWCC ID format.' },
        400
      );
    }

    // 1. Prevent duplicate RFID UIDs across different accounts
    const { data: existingTagUser, error: tagCheckErr } = await dbClient
      .from('users')
      .select('user_id, dwcc_id_number, fullname')
      .eq('rfid_tag_uid', rfidUid)
      .maybeSingle();

    if (tagCheckErr) {
      return jsonResponse(
        { error: `Failed to verify RFID uniqueness: ${tagCheckErr.message}` },
        500
      );
    }

    if (
      existingTagUser &&
      String(existingTagUser.dwcc_id_number || '').trim().toLowerCase() !==
      dwccId.toLowerCase()
    ) {
      const ownerName = existingTagUser.fullname || 'Another user';
      return jsonResponse(
        {
          error: `RFID tag (${rfidUid}) is already registered to ${ownerName} (${existingTagUser.dwcc_id_number}).`,
        },
        409
      );
    }

    // 2. Look up target student by DWCC ID Number
    const { data: targetUser, error: userErr } = await dbClient
      .from('users')
      .select(
        `
      user_id,
      dwcc_id_number,
      fullname,
      email,
      department_id,
      rfid_tag_uid,
      account_status,
      roles:role_id ( role_name )
      `
      )
      .ilike('dwcc_id_number', safeDwccId)
      .maybeSingle();

    if (userErr) {
      return jsonResponse(
        { error: `Failed to look up student account: ${userErr.message}` },
        500
      );
    }

    if (!targetUser) {
      return jsonResponse(
        {
          error: `No registered student account found with DWCC ID "${dwccId}". Ask the student to sign up first.`,
        },
        404
      );
    }

    // Ensure target account is a Student
    const targetRoleObj = Array.isArray(targetUser.roles)
      ? targetUser.roles[0]
      : targetUser.roles;
    const targetRoleName = String(targetRoleObj?.role_name || '')
      .trim()
      .toLowerCase();
    if (targetRoleName && targetRoleName !== 'student') {
      return jsonResponse(
        {
          error: `Account "${dwccId}" belongs to a ${targetRoleObj?.role_name || 'non-student'
            } account and cannot be bound here.`,
        },
        400
      );
    }

    // Enforce department match
    if (deptId && Number(targetUser.department_id) !== deptId) {
      return jsonResponse(
        {
          error: `Student ${targetUser.fullname || dwccId} (${targetUser.dwcc_id_number
            }) belongs to another department.`,
        },
        403
      );
    }

    // Require confirmation if overwriting an existing different RFID tag
    if (
      targetUser.rfid_tag_uid &&
      targetUser.rfid_tag_uid !== rfidUid &&
      !overwrite
    ) {
      return jsonResponse({
        data: {
          requiresConfirmation: true,
          existingRfid: targetUser.rfid_tag_uid,
          student: {
            user_id: targetUser.user_id,
            dwcc_id_number: targetUser.dwcc_id_number,
            fullname: targetUser.fullname,
            email: targetUser.email,
            rfid_tag_uid: targetUser.rfid_tag_uid,
          },
        },
      });
    }

    // 3. Bind rfid_tag_uid to the student record in public.users
    const { data: updatedUser, error: updateErr } = await dbClient
      .from('users')
      .update({ rfid_tag_uid: rfidUid })
      .eq('user_id', targetUser.user_id)
      .select('user_id, dwcc_id_number, fullname, email, rfid_tag_uid')
      .single();

    if (updateErr) {
      return jsonResponse(
        { error: `Failed to save RFID tag: ${updateErr.message}` },
        500
      );
    }

    // 4. Record audit log entry
    const actorUserId = Number.isInteger(Number(profile?.user_id))
      ? Number(profile.user_id)
      : null;
    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: actorUserId,
      action_performed:
        `RFID_REGISTERED|${updatedUser.dwcc_id_number}|${rfidUid}`.slice(0, 255),
      logged_at: new Date().toISOString(),
    });

    if (auditErr) {
      console.warn('Audit log insert skipped/failed:', auditErr.message);
    }

    return jsonResponse({
      data: {
        success: true,
        student: updatedUser,
      },
    });
  }

if (action === 'getOfficerCompletedEventsReport') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const officerDeptId = Number(profile?.department_id ?? 0);
  const requestedDeptId = Number(
    payload?.departmentId ?? payload?.department_id ?? 0
  );

  if (officerDeptId && requestedDeptId && officerDeptId !== requestedDeptId) {
    return jsonResponse(
      { error: 'Forbidden: Department ID does not match your department.' },
      403
    );
  }

  const deptId = officerDeptId || requestedDeptId;
  if (!deptId) {
    return jsonResponse({ error: 'Department ID is required.' }, 400);
  }

  const { data: events, error: evErr } = await dbClient
    .from('events')
    .select(
      `
      event_id,
      title,
      organizing_department_id,
      template_id,
      audience_scope,
      max_registration_limit,
      registration_status,
      event_status,
      evaluation_unlocked,
      created_at,
      is_paid_event,
      registration_fee,
      school_year,
      semester,
      proposed_event_date,
      modality,
      facility_clearances (
        clearance_id,
        event_date,
        start_time,
        end_time,
        clearance_status,
        created_at,
        venues ( venue_id, venue_name, max_capacity )
      )
    `
    )
    .eq('organizing_department_id', deptId)
    .eq('event_status', 'Completed')
    .order('created_at', { ascending: false });

  if (evErr) {
    return jsonResponse(
      { error: `Failed to load completed events: ${evErr.message}` },
      500
    );
  }

  const eventList = events || [];
  const eventIds = eventList.map((e) => e.event_id);
  const templateIds = Array.from(
    new Set(eventList.map((e) => e.template_id).filter(Boolean))
  );

  if (eventIds.length === 0) {
    return jsonResponse({ data: { events: [] } });
  }

  const [
    { data: registrations, error: regErr },
    { data: attendanceLogs, error: attErr },
    { data: questions, error: qErr },
    { data: responses, error: respErr },
    { data: certificates, error: certErr },
  ] = await Promise.all([
    dbClient
      .from('event_registrations')
      .select('registration_id, event_id, student_id, registration_status')
      .in('event_id', eventIds),
    dbClient
      .from('attendance_logs')
      .select(
        'attendance_id, event_id, student_id, check_in_timestamp, participant_type, dwcc_id_number'
      )
      .in('event_id', eventIds),
    templateIds.length > 0
      ? dbClient
        .from('evaluation_questions')
        .select('question_id, template_id, question_text, question_type')
        .in('template_id', templateIds)
        .order('question_id', { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    dbClient
      .from('evaluation_responses')
      .select('response_id, event_id, student_id, question_id, answer_text')
      .in('event_id', eventIds),
    dbClient
      .from('issued_certificates')
      .select(
        'certificate_id, certificate_code, event_id, student_id, issued_student_fullname, email_dispatch_status'
      )
      .in('event_id', eventIds),
  ]);

  const queryErr = regErr || attErr || qErr || respErr || certErr;
  if (queryErr) {
    return jsonResponse(
      {
        error: `Failed to load completed event details: ${queryErr.message}`,
      },
      500
    );
  }

  const studentIds = Array.from(
    new Set(
      [
        ...(registrations || []).map((r) => r.student_id),
        ...(attendanceLogs || []).map((a) => a.student_id),
        ...(responses || []).map((r) => r.student_id),
        ...(certificates || []).map((c) => c.student_id),
      ]
        .filter((id) => id != null && String(id).trim() !== '')
        .map((id) => String(id))
    )
  );

  let usersById = new Map();
  if (studentIds.length > 0) {
    const { data: usersData, error: usersErr } = await dbClient
      .from('users')
      .select('user_id, dwcc_id_number, fullname, email')
      .in('user_id', studentIds);

    if (usersErr) {
      return jsonResponse(
        { error: `Failed to load student profiles: ${usersErr.message}` },
        500
      );
    }

    usersById = new Map(
      (usersData || []).map((u) => [String(u.user_id), u])
    );
  }

  const enriched = eventList.map((ev) => {
    const isOnline =
      String(ev.modality || '')
        .trim()
        .toLowerCase() === 'online';

    const clearances = Array.isArray(ev.facility_clearances)
      ? [...ev.facility_clearances]
        .filter(
          (c) =>
            String(c?.clearance_status || '')
              .trim()
              .toLowerCase() !== 'superseded'
        )
        .sort((a, b) => Number(b.clearance_id || 0) - Number(a.clearance_id || 0))
      : [];
    const primaryFc =
      clearances.find(
        (c) =>
          String(c?.clearance_status || '')
            .trim()
            .toLowerCase() === 'approved'
      ) ||
      clearances[0] ||
      null;
    const venueObj = Array.isArray(primaryFc?.venues)
      ? primaryFc.venues[0]
      : primaryFc?.venues || null;
    const rescheduleCount = Math.max(0, clearances.length - 1);

    const resolvedEventDate = isOnline
      ? ev.proposed_event_date || primaryFc?.event_date || null
      : primaryFc?.event_date || ev.proposed_event_date || null;
    const resolvedVenueName = isOnline
      ? venueObj?.venue_name || 'Online / Virtual'
      : venueObj?.venue_name || 'Campus Facility';

    const evRegs = (registrations || []).filter((r) => r.event_id === ev.event_id);
    const registeredCount = evRegs.filter(
      (r) => r.registration_status === 'Registered'
    ).length;
    const walkInPreAddedCount = evRegs.filter(
      (r) => r.registration_status === 'Walk-In Pre-Added'
    ).length;
    const pendingPaymentCount = evRegs.filter(
      (r) => r.registration_status === 'Pending Payment Verification'
    ).length;
    const cancelledCount = evRegs.filter(
      (r) => r.registration_status === 'Cancelled'
    ).length;
    const paymentRejectedCount = evRegs.filter(
      (r) => r.registration_status === 'Payment Rejected'
    ).length;
    const activeCount =
      registeredCount + walkInPreAddedCount + pendingPaymentCount;

    const fee = Number(ev.registration_fee || 0);
    const isPaid = Boolean(ev.is_paid_event) || fee > 0;
    const verifiedPaidCount = isPaid ? registeredCount : 0;
    const verifiedAmount = isPaid ? verifiedPaidCount * fee : 0;

    const evAtt = (attendanceLogs || []).filter((a) => a.event_id === ev.event_id);
    const preRegStudentIds = new Set(
      evRegs
        .filter((r) =>
          ['Registered', 'Walk-In Pre-Added', 'Pending Payment Verification'].includes(
            r.registration_status
          )
        )
        .map((r) => String(r.student_id))
    );

    let preRegAttended = 0;
    let walkInAttended = 0;
    evAtt.forEach((a) => {
      const pType = String(a.participant_type || '').toLowerCase();
      if (
        pType.includes('walk') &&
        (a.student_id == null || !preRegStudentIds.has(String(a.student_id)))
      ) {
        walkInAttended += 1;
      } else if (
        pType.includes('pre-registered') ||
        (a.student_id != null && preRegStudentIds.has(String(a.student_id)))
      ) {
        preRegAttended += 1;
      } else {
        walkInAttended += 1;
      }
    });

    const evQuestions = (questions || []).filter(
      (q) => Number(q.template_id) === Number(ev.template_id)
    );
    const evResponses = (responses || []).filter(
      (r) => r.event_id === ev.event_id
    );
    const uniqueRespondents = new Set(
      evResponses
        .filter((r) => r.student_id != null)
        .map((r) => String(r.student_id))
    );

    let commentsCount = 0;
    const questionStats = evQuestions.map((q) => {
      const isLikert = String(q.question_type || '')
        .toLowerCase()
        .includes('likert');
      const qResps = evResponses.filter(
        (r) => Number(r.question_id) === Number(q.question_id)
      );

      if (!isLikert) {
        commentsCount += qResps.filter((r) =>
          String(r.answer_text || '').trim()
        ).length;
        return {
          question_id: q.question_id,
          question_text: q.question_text,
          question_type: q.question_type,
          is_likert: false,
          response_count: qResps.length,
          average_score: 0,
        };
      }

      const validRatings = qResps
        .map((r) => Number(r.answer_text))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 5);
      const avg =
        validRatings.length > 0
          ? validRatings.reduce((acc, n) => acc + n, 0) / validRatings.length
          : 0;

      return {
        question_id: q.question_id,
        question_text: q.question_text,
        question_type: q.question_type,
        is_likert: true,
        response_count: validRatings.length,
        average_score: Number(avg.toFixed(2)),
      };
    });

    const scoredQuestions = questionStats.filter(
      (q) => q.is_likert && q.average_score > 0
    );
    const overallAverage =
      scoredQuestions.length > 0
        ? Number(
          (
            scoredQuestions.reduce((acc, q) => acc + q.average_score, 0) /
            scoredQuestions.length
          ).toFixed(2)
        )
        : 0;

    const evCerts = (certificates || []).filter(
      (c) => c.event_id === ev.event_id
    );
    const sentCount = evCerts.filter((c) =>
      String(c.email_dispatch_status || '')
        .trim()
        .toLowerCase() === 'sent'
    ).length;

    const regByStudent = new Map();
    evRegs.forEach((r) => {
      if (r?.student_id != null) regByStudent.set(String(r.student_id), r);
    });

    const attByStudent = new Map();
    evAtt.forEach((a) => {
      if (a?.student_id != null) attByStudent.set(String(a.student_id), a);
    });

    const certByStudent = new Map();
    evCerts.forEach((c) => {
      if (c?.student_id != null) certByStudent.set(String(c.student_id), c);
    });

    const allEventStudentIds = Array.from(
      new Set([
        ...regByStudent.keys(),
        ...attByStudent.keys(),
        ...uniqueRespondents,
        ...certByStudent.keys(),
      ])
    );

    const participants = allEventStudentIds
      .map((stuId) => {
        const u = usersById.get(stuId) || null;
        const regRow = regByStudent.get(stuId) || null;
        const attRow = attByStudent.get(stuId) || null;
        const certRow = certByStudent.get(stuId) || null;

        const regStatus = regRow?.registration_status || '';
        const isRegistered = Boolean(
          regRow &&
            !['cancelled', 'payment rejected'].includes(
              String(regStatus).trim().toLowerCase()
            )
        );

        const isAttended = Boolean(attRow);
        const participantType = isAttended
          ? attRow?.participant_type ||
            (preRegStudentIds.has(stuId)
              ? 'Pre-Registered Attendee'
              : 'Walk-in Attendee')
          : '';

        const evaluationCompleted = uniqueRespondents.has(stuId);
        const certIssued = Boolean(certRow);
        const dispatchLower = String(certRow?.email_dispatch_status || '')
          .trim()
          .toLowerCase();

        return {
          student_id: stuId,
          dwcc_id_number: u?.dwcc_id_number || attRow?.dwcc_id_number || '—',
          fullname:
            String(u?.fullname || '').trim() ||
            String(certRow?.issued_student_fullname || '').trim() ||
            'DWCC Student',
          email: u?.email || '',
          registered: isRegistered,
          registration_status:
            regStatus || (isRegistered ? 'Registered' : 'Not Registered'),
          attended: isAttended,
          participant_type: participantType,
          evaluation_completed: evaluationCompleted,
          certificate_issued: certIssued,
          certificate_code: certRow?.certificate_code || '',
          email_dispatch_status: certIssued
            ? dispatchLower === 'sent'
              ? 'Sent'
              : dispatchLower === 'failed'
                ? 'Failed'
                : 'Pending'
            : 'Not Issued',
        };
      })
      .sort((a, b) =>
        String(a.fullname || '').localeCompare(
          String(b.fullname || ''),
          undefined,
          { sensitivity: 'base' }
        )
      );

    return {
      event_id: ev.event_id,
      title: ev.title,
      modality: ev.modality || 'Campus Facility',
      audience_scope: ev.audience_scope,
      approval_status: ev.approval_status,
      registration_status: ev.registration_status,
      evaluation_unlocked: Boolean(ev.evaluation_unlocked),
      school_year: ev.school_year || '',
      semester: ev.semester || '',
      created_at: ev.created_at,
      facility: {
        venue_name: resolvedVenueName,
        venue_capacity: venueObj?.max_capacity ?? null,
        event_date: resolvedEventDate,
        start_time: primaryFc?.start_time || null,
        end_time: primaryFc?.end_time || null,
        clearance_status:
          primaryFc?.clearance_status ||
          (isOnline ? 'No Approval Required' : 'No Approval Required'),
        reschedule_count: rescheduleCount,
      },
      registration: {
        max_limit: ev.max_registration_limit ?? null,
        active_count: activeCount,
        registered_count: registeredCount,
        walk_in_pre_added_count: walkInPreAddedCount,
        pending_payment_count: pendingPaymentCount,
        cancelled_count: cancelledCount,
        payment_rejected_count: paymentRejectedCount,
      },
      payment: {
        is_paid: isPaid,
        fee,
        verified_paid_count: verifiedPaidCount,
        pending_verification_count: pendingPaymentCount,
        rejected_count: paymentRejectedCount,
        verified_amount: verifiedAmount,
      },
      attendance: {
        total_checked_in: evAtt.length,
        pre_registered_attended: preRegAttended,
        walk_in_attended: walkInAttended,
      },
      evaluation: {
        respondents_count: uniqueRespondents.size,
        overall_average: overallAverage,
        comments_count: commentsCount,
        questions: questionStats,
      },
      certificates: {
        issued_count: evCerts.length,
        sent_count: sentCount,
        pending_or_failed_count: Math.max(0, evCerts.length - sentCount),
      },
      participants,
    };
  });

  return jsonResponse({ data: { events: enriched } });
}



// ============================================================================
// 1. getOfficerFinesLedger
// ============================================================================
if (action === 'getOfficerFinesLedger') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile?.department_id ?? 0
  );
  if (!Number.isInteger(departmentId) || departmentId <= 0) {
    return jsonResponse(
      { error: 'Department ID is required to load fines ledger.' },
      400
    );
  }

  const cleanSY = (val = '') =>
    String(val || '')
      .replace(/\s*[–—-]\s*/g, '-')
      .trim();

  const normalizeSem = (val = '') => {
    const clean = String(val || '').trim();
    const lower = clean.toLowerCase();
    if (!clean || lower === 'summer') return '';
    if (lower === 'all') return 'ALL';
    if (lower === '1st' || lower === '1st semester') return '1st Semester';
    if (lower === '2nd' || lower === '2nd semester') return '2nd Semester';
    return clean;
  };

  let rawSY = String(
    payload?.schoolYear ?? payload?.school_year ?? ''
  ).trim();
  let rawSem = String(payload?.semester ?? '').trim();

  if (!rawSY || !rawSem) {
    const { data: activeAyRow } = await dbClient
      .from('academic_years')
      .select('school_year, active_semester')
      .eq('is_active', true)
      .order('academic_year_id', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!rawSY && activeAyRow?.school_year) {
      rawSY = String(activeAyRow.school_year).trim();
    }
    if (!rawSem && activeAyRow?.active_semester) {
      rawSem = String(activeAyRow.active_semester).trim();
    }
  }

  const schoolYear = cleanSY(rawSY);
  const semester = normalizeSem(rawSem);

  const parseYearLevelFromCourse = (courseAndYear = '') => {
    const raw = String(courseAndYear || '').trim().toLowerCase();
    if (!raw) return 1;
    if (/\b(4|4th|fourth|iv)\b/.test(raw) || /[^0-9]4$/.test(raw)) return 4;
    if (/\b(3|3rd|third|iii)\b/.test(raw) || /[^0-9]3$/.test(raw)) return 3;
    if (/\b(2|2nd|second|ii)\b/.test(raw) || /[^0-9]2$/.test(raw)) return 2;
    return 1;
  };

  const isCompletedEvent = (ev = {}) => {
    const status = String(
      ev?.event_status ?? ev?.approval_status ?? ''
    )
      .trim()
      .toLowerCase();
    return status === 'completed';
  };

  const matchesTerm = (row = {}) => {
    const rowSem = normalizeSem(row?.semester);
    if (String(row?.semester || '').trim().toLowerCase() === 'summer') {
      return false;
    }

    const rowSY = cleanSY(row?.school_year);
    const syOk =
      !schoolYear ||
      schoolYear === 'ALL' ||
      !rowSY ||
      rowSY === schoolYear;

    const semOk =
      !semester ||
      semester === 'ALL' ||
      !rowSem ||
      rowSem.toLowerCase() === semester.toLowerCase();

    return syOk && semOk;
  };

  const resolveSettlementState = (
    rawStatus = '',
    effectiveMissedPoints = 0,
    storedFineAmount = 0
  ) => {
    const clean = String(rawStatus || '').trim().toLowerCase();
    if (clean === 'settled') return 'Settled';
    if (effectiveMissedPoints > 0 || storedFineAmount > 0) {
      return 'Pending';
    }
    if (clean === 'pending') return 'Pending';
    return 'No Fines';
  };

  // Resolve peso range (minPesos -> maxPesos) for a bracket without non-existent DB columns
  const resolveBracketRange = (bracket = {}) => {
    const minPct = Number(bracket?.min_percentage ?? bracket?.minPct ?? 0);
    const maxPct = Number(bracket?.max_percentage ?? bracket?.maxPct ?? 0);
    const rate = Number(bracket?.rate_per_point ?? bracket?.ratePerPoint ?? 0);

    if (minPct >= 1 && maxPct <= 50) {
      return {
        minPesos: 50,
        maxPesos: rate > 0 ? Math.max(50, Math.round(rate * 100)) : 280,
      };
    }
    if (minPct >= 51 && maxPct <= 75) {
      return {
        minPesos: 280,
        maxPesos: rate > 0 ? Math.max(280, Math.round(rate * 100)) : 400,
      };
    }
    if (minPct >= 76 && maxPct <= 100) {
      return {
        minPesos: 400,
        maxPesos: rate > 0 ? Math.max(400, Math.round(rate * 100)) : 500,
      };
    }

    const fallbackMax = rate > 0 ? Math.round(rate * 100) : 0;
    const fallbackMin =
      rate > 0 && minPct > 0 ? Math.round((minPct / 100) * fallbackMax) : 0;
    return {
      minPesos: fallbackMin,
      maxPesos: fallbackMax,
    };
  };

  const calculateFineFromSchema = ({
    missedPoints = 0,
    totalRequiredPoints = 0,
    brackets = [],
  }) => {
    const safeTotal = Math.max(0, Number(totalRequiredPoints) || 0);
    const safeMissed = Math.max(0, Number(missedPoints) || 0);
    const pct =
      safeTotal > 0
        ? Math.min(100, Math.round((safeMissed / safeTotal) * 100))
        : safeMissed > 0
        ? 100
        : 0;

    if (safeMissed <= 0 || pct <= 0) {
      return {
        bracket_id: null,
        total_required_points: safeTotal,
        missed_points: 0,
        percentage_score: 0,
        sanction_type: 'None',
        sanction_details: 'No Fine',
        fine_equivalent_amount: 0,
        requires_pledge: false,
        in_kind_description: null,
        service_hours_required: 0,
      };
    }

    const sorted = [...(brackets || [])].sort(
      (a, b) => Number(a?.min_percentage ?? 0) - Number(b?.min_percentage ?? 0)
    );
    const matched =
      sorted.find(
        (b) =>
          pct >= Number(b?.min_percentage ?? 0) &&
          pct <= Number(b?.max_percentage ?? 100)
      ) ||
      sorted[sorted.length - 1] ||
      null;

    if (!matched) {
      return {
        bracket_id: null,
        total_required_points: safeTotal,
        missed_points: safeMissed,
        percentage_score: pct,
        sanction_type: 'Unconfigured',
        sanction_details: 'Configure semester brackets in Fines Settings',
        fine_equivalent_amount: 0,
        requires_pledge: false,
        in_kind_description: null,
        service_hours_required: 0,
      };
    }

    const sanctionType = String(matched.sanction_type || 'Monetary').trim();
    const lowerSanction = sanctionType.toLowerCase();
    const ratePerPoint = Number(matched.rate_per_point ?? 0);
    const { minPesos, maxPesos } = resolveBracketRange(matched);

    let fineAmount = 0;
    if (lowerSanction.includes('monetary')) {
      if (maxPesos > 0 || minPesos > 0) {
        const minPct = Number(matched.min_percentage ?? 1);
        const maxPct = Number(matched.max_percentage ?? 100);
        const ratio =
          maxPct > minPct
            ? Math.max(0, Math.min(1, (pct - minPct) / (maxPct - minPct)))
            : 0;
        fineAmount = Math.round(minPesos + ratio * (maxPesos - minPesos));
      } else {
        fineAmount = Math.round(safeMissed * ratePerPoint);
      }
    }

    const serviceHours = Number(matched.service_hours ?? 0);
    const requiresPledge =
      Boolean(matched.requires_pledge) || lowerSanction.includes('pledge');

    const detailParts = [];
    if (lowerSanction.includes('monetary')) {
      detailParts.push(`₱${fineAmount.toLocaleString()} Monetary`);
    }
    if (lowerSanction.includes('in-kind') || lowerSanction.includes('in kind')) {
      detailParts.push(
        matched.in_kind_description
          ? `In-kind (${matched.in_kind_description})`
          : 'In-kind'
      );
    }
    if (lowerSanction.includes('community service')) {
      detailParts.push(
        serviceHours > 0
          ? `${serviceHours} hrs Community Service`
          : 'Community Service'
      );
    }
    if (requiresPledge) {
      detailParts.push('Pledge');
    }

    return {
      bracket_id: matched.bracket_id ?? null,
      total_required_points: safeTotal,
      missed_points: safeMissed,
      percentage_score: pct,
      sanction_type: sanctionType,
      sanction_details:
        matched.description || detailParts.join(' + ') || sanctionType,
      fine_equivalent_amount: fineAmount,
      requires_pledge: requiresPledge,
      in_kind_description: matched.in_kind_description || null,
      service_hours_required: serviceHours,
    };
  };

  const [
    { data: settingsRows, error: settingsErr },
    { data: bracketsRows, error: bracketsErr },
    { data: inKindRows, error: inKindErr },
    { data: eventsRows, error: eventsErr },
    { data: masterlistsRows, error: mlErr },
    { data: deptUsersRows, error: usersErr },
    { data: deptRow },
    { data: deptEventFinesRows, error: deptEvFinesErr },
    { data: deptSemFinesRows, error: deptSemFinesErr },
  ] = await Promise.all([
    dbClient
      .from('semester_fine_settings')
      .select(
        `
        setting_id,
        department_id,
        school_year,
        semester,
        departmental_event_points,
        institutional_event_points,
        is_visible_to_students,
        updated_by_officer_id,
        updated_at
        `
      )
      .eq('department_id', departmentId)
      .order('setting_id', { ascending: false }),
    dbClient
      .from('semester_fine_brackets')
      .select(
        `
        bracket_id,
        department_id,
        school_year,
        semester,
        min_percentage,
        max_percentage,
        sanction_type,
        rate_per_point,
        in_kind_description,
        service_hours,
        requires_pledge,
        description,
        sort_order,
        created_at
        `
      )
      .eq('department_id', departmentId)
      .order('sort_order', { ascending: true })
      .order('min_percentage', { ascending: true }),
    dbClient
      .from('semester_in_kind_options')
      .select(
        'option_id, department_id, school_year, semester, item_label, created_at'
      )
      .eq('department_id', departmentId)
      .order('option_id', { ascending: true }),
    dbClient
      .from('events')
      .select(
        `
        event_id,
        title,
        description,
        school_year,
        semester,
        audience_scope,
        modality,
        registration_deadline,
        event_status,
        requirement_type,
        required_year_level,
        fine_points,
        organizing_department_id,
        created_at,
        facility_clearances (
          clearance_id,
          event_date,
          start_time,
          end_time,
          clearance_status,
          venues:venue_id ( venue_name )
        )
        `
      )
      .or(
        `organizing_department_id.eq.${departmentId},audience_scope.eq.Campus-Wide`
      )
      .order('created_at', { ascending: false }),
    dbClient
      .from('masterlists')
      .select(
        `
        masterlist_id,
        department_id,
        school_year,
        semester,
        file_name,
        is_active,
        uploaded_at,
        masterlist_entries (
          entry_id,
          masterlist_id,
          dwcc_id_number,
          full_name,
          course_and_year,
          email,
          verification_status,
          gender
        )
        `
      )
      .eq('department_id', departmentId)
      .order('uploaded_at', { ascending: false }),
    dbClient
      .from('users')
      .select(
        `
        user_id,
        dwcc_id_number,
        fullname,
        email,
        account_status,
        department_id,
        roles:role_id ( role_name )
        `
      )
      .eq('department_id', departmentId),
    dbClient
      .from('departments')
      .select('department_id, department_code, department_name, max_year_level')
      .eq('department_id', departmentId)
      .maybeSingle(),
    dbClient
      .from('student_event_fines')
      .select(
        'event_fine_id, event_id, student_id, dwcc_id_number, department_id, school_year, semester, points_assessed, assessment_status, remarks, assessed_at'
      )
      .eq('department_id', departmentId),
    dbClient
      .from('student_semester_fines')
      .select(
        `
        ledger_id,
        student_id,
        dwcc_id_number,
        department_id,
        school_year,
        semester,
        total_required_points,
        missed_points,
        percentage_score,
        sanction_type,
        fine_equivalent_amount,
        in_kind_submitted,
        service_hours_completed,
        pledge_submitted,
        settlement_status,
        settled_by_officer_id,
        settled_at,
        updated_at
        `
      )
      .eq('department_id', departmentId),
  ]);

  if (
    settingsErr ||
    bracketsErr ||
    inKindErr ||
    eventsErr ||
    mlErr ||
    usersErr ||
    deptEvFinesErr ||
    deptSemFinesErr
  ) {
    return jsonResponse(
      {
        error:
          settingsErr?.message ||
          bracketsErr?.message ||
          inKindErr?.message ||
          eventsErr?.message ||
          mlErr?.message ||
          usersErr?.message ||
          deptEvFinesErr?.message ||
          deptSemFinesErr?.message ||
          'Failed to load officer fines ledger.',
      },
      500
    );
  }

  const termSettings = (settingsRows ?? []).filter((r) => matchesTerm(r));
  const activeSettings = termSettings[0] ?? (settingsRows ?? [])[0] ?? null;

  const termBrackets = (bracketsRows ?? []).filter((r) => matchesTerm(r));
  const resolvedBrackets =
    termBrackets.length > 0 ? termBrackets : bracketsRows ?? [];

  const normalizedBrackets = resolvedBrackets.map((br) => {
    const minPct = Number(br?.min_percentage ?? 0);
    const maxPct = Number(br?.max_percentage ?? 0);
    const rate = Number(br?.rate_per_point ?? 0);
    const sanctionType = String(br?.sanction_type || 'Monetary').trim();
    const requiresPledge =
      Boolean(br?.requires_pledge) || /pledge/i.test(sanctionType);
    const { minPesos, maxPesos } = resolveBracketRange(br);

    return {
      ...br,
      minPct,
      maxPct,
      sanctionType,
      ratePerPoint: rate,
      minAmount: minPesos,
      maxAmount: maxPesos,
      serviceHours: Number(br?.service_hours ?? 0),
      requiresPledge,
      requires_pledge: requiresPledge,
      inKindDescription: br?.in_kind_description ?? null,
    };
  });

  const termInKind = (inKindRows ?? []).filter((r) => matchesTerm(r));
  const resolvedInKind =
    termInKind.length > 0 ? termInKind : inKindRows ?? [];

  const getEventPoints = (ev) => {
    if (
      ev?.fine_points !== null &&
      ev?.fine_points !== undefined &&
      Number.isFinite(Number(ev.fine_points))
    ) {
      return Number(ev.fine_points);
    }
    const isInst =
      String(ev?.audience_scope || '').trim().toLowerCase() === 'campus-wide';
    return isInst
      ? Number(activeSettings?.institutional_event_points ?? 15)
      : Number(activeSettings?.departmental_event_points ?? 10);
  };

  // Include Completed events for this department + Campus-Wide required events
  const scopedEvents = (eventsRows ?? [])
    .filter((ev) => {
      if (!isCompletedEvent(ev) || !matchesTerm(ev)) return false;
      const isDeptEvent =
        Number(ev?.organizing_department_id) === departmentId;
      const isRequiredCampusWide =
        String(ev?.audience_scope || '').trim().toLowerCase() ===
          'campus-wide' &&
        String(ev?.requirement_type || 'Optional').trim() !== 'Optional';
      return isDeptEvent || isRequiredCampusWide;
    })
    .map((ev) => {
      const clearances = Array.isArray(ev?.facility_clearances)
        ? ev.facility_clearances
        : [];
      const activeClearance =
        clearances.find(
          (c) => String(c?.clearance_status || '').toLowerCase() === 'approved'
        ) ||
        clearances[0] ||
        null;
      const venueObj = Array.isArray(activeClearance?.venues)
        ? activeClearance.venues[0]
        : activeClearance?.venues;
      const isCampusWide =
        String(ev?.audience_scope || '').trim().toLowerCase() === 'campus-wide';
      const reqType = ev?.requirement_type || 'Optional';
      const effectivePoints = reqType === 'Optional' ? 0 : getEventPoints(ev);

      return {
        ...ev,
        category: isCampusWide ? 'Institutional' : 'Departmental',
        effectivePoints,
        event_date: activeClearance?.event_date ?? null,
        start_time: activeClearance?.start_time ?? null,
        end_time: activeClearance?.end_time ?? null,
        venue_name:
          venueObj?.venue_name ||
          (ev?.modality === 'Online' ? 'Online' : 'TBA'),
      };
    });

  // Match active masterlists to selected term (with normalized school_year)
  const allDeptMasterlists = masterlistsRows ?? [];
  const termMatchedMasterlists = allDeptMasterlists.filter((ml) =>
    matchesTerm(ml)
  );
  const activeTermMasterlists = termMatchedMasterlists.filter(
    (ml) => ml.is_active
  );
  const scopedActiveMasterlists =
    activeTermMasterlists.length > 0
      ? activeTermMasterlists
      : termMatchedMasterlists.length > 0
      ? termMatchedMasterlists
      : allDeptMasterlists.filter((ml) => ml.is_active).length > 0
      ? allDeptMasterlists.filter((ml) => ml.is_active)
      : allDeptMasterlists.slice(0, 1);

  const userByDwccId = new Map();
  const userByEmail = new Map();
  const userById = new Map();
  (deptUsersRows ?? []).forEach((u) => {
    if (u?.user_id != null) {
      userById.set(Number(u.user_id), u);
    }
    const statusLower = String(u?.account_status || 'Active').toLowerCase();
    if (statusLower === 'inactive' || statusLower === 'closed') {
      return;
    }
    const roleObj = Array.isArray(u?.roles) ? u.roles[0] : u?.roles;
    const roleName = String(roleObj?.role_name || '').trim().toLowerCase();
    const isNonStudent =
      roleName.includes('officer') ||
      roleName.includes('admin') ||
      roleName.includes('adviser') ||
      roleName.includes('faculty');
    if (isNonStudent) return;

    const idKey = String(u?.dwcc_id_number || '').trim().toLowerCase();
    const emailKey = String(u?.email || '').trim().toLowerCase();
    if (idKey && !userByDwccId.has(idKey)) userByDwccId.set(idKey, u);
    if (emailKey && !userByEmail.has(emailKey)) userByEmail.set(emailKey, u);
  });

  const rosterById = new Map();
  scopedActiveMasterlists.forEach((ml) => {
    const entries = Array.isArray(ml?.masterlist_entries)
      ? ml.masterlist_entries
      : [];
    entries.forEach((entry) => {
      if (
        String(entry?.verification_status || '').toLowerCase() === 'inactive'
      ) {
        return;
      }
      const idRaw = String(entry?.dwcc_id_number || '').trim();
      const idKey = idRaw.toLowerCase();
      if (!idKey || rosterById.has(idKey)) return;

      const emailRaw = String(entry?.email || '').trim();
      const emailKey = emailRaw.toLowerCase();
      const matchedUser =
        userByDwccId.get(idKey) ||
        (emailKey ? userByEmail.get(emailKey) : null) ||
        null;

      const resolvedName =
        String(entry?.full_name || matchedUser?.fullname || '').trim() ||
        'Unnamed Student';

      rosterById.set(idKey, {
        entry_id: entry?.entry_id ?? null,
        masterlist_id: ml?.masterlist_id ?? null,
        student_id: matchedUser?.user_id ? Number(matchedUser.user_id) : null,
        idNumber: idRaw,
        dwcc_id_number: idRaw,
        name: resolvedName,
        full_name: resolvedName,
        email: emailRaw || matchedUser?.email || '',
        gender: entry?.gender ?? null,
        verification_status: entry?.verification_status || 'Pending',
        courseAndYear: String(entry?.course_and_year || '').trim(),
        course_and_year: String(entry?.course_and_year || '').trim(),
        yearNum: parseYearLevelFromCourse(entry?.course_and_year),
        hasAccount: Boolean(matchedUser),
        accountStatus: matchedUser?.account_status || 'Unregistered',
      });
    });
  });

  const masterlistStudents = Array.from(rosterById.values()).sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  );

  // Filter pre-loaded event fines and semester fines to the active term
  const eventFinesRows = (deptEventFinesRows ?? []).filter((row) =>
    matchesTerm(row)
  );
  const semesterFinesRows = (deptSemFinesRows ?? []).filter((row) =>
    matchesTerm(row)
  );

  // Load attendance logs for scoped events (by event_id so casing of dwcc_id_number never misses)
  const eventIds = Array.from(
    new Set([
      ...scopedEvents.map((e) => e.event_id).filter(Boolean),
      ...eventFinesRows.map((f) => f.event_id).filter(Boolean),
    ])
  );

  let attendanceRows = [];
  if (eventIds.length > 0 && masterlistStudents.length > 0) {
    const { data: attData, error: attErr } = await dbClient
      .from('attendance_logs')
      .select(
        'attendance_id, event_id, student_id, dwcc_id_number, check_in_timestamp, participant_type'
      )
      .in('event_id', eventIds);

    if (attErr) {
      return jsonResponse(
        {
          error:
            attErr.message ||
            'Failed to load student attendance records.',
        },
        500
      );
    }
    attendanceRows = attData ?? [];
  }

  const attendedByStudentId = new Map();
  const attendedByDwccId = new Map();
  attendanceRows.forEach((row) => {
    if (row.student_id !== null && row.student_id !== undefined) {
      const sid = Number(row.student_id);
      if (!attendedByStudentId.has(sid)) attendedByStudentId.set(sid, new Map());
      attendedByStudentId.get(sid).set(row.event_id, row);
    }
    const idKey = String(row.dwcc_id_number || '').trim().toLowerCase();
    if (idKey) {
      if (!attendedByDwccId.has(idKey)) attendedByDwccId.set(idKey, new Map());
      attendedByDwccId.get(idKey).set(row.event_id, row);
    }
  });

  // Index student_event_fines by normalized dwcc_id_number AND student_id (also resolving via users map)
  const eventFineOverrideByKey = new Map();
  eventFinesRows.forEach((row) => {
    const sid =
      row.student_id !== null && row.student_id !== undefined
        ? Number(row.student_id)
        : null;
    const linkedUser = sid ? userById.get(sid) : null;
    const idKey = String(
      row.dwcc_id_number || linkedUser?.dwcc_id_number || ''
    )
      .trim()
      .toLowerCase();

    const keys = [
      ...(idKey ? [`dwcc:${idKey}`] : []),
      ...(sid ? [`sid:${sid}`] : []),
    ];
    keys.forEach((k) => {
      if (!eventFineOverrideByKey.has(k)) {
        eventFineOverrideByKey.set(k, new Map());
      }
      eventFineOverrideByKey.get(k).set(row.event_id, row);
    });
  });

  // Index student_semester_fines by normalized dwcc_id_number AND student_id
  const semFineByKey = new Map();
  semesterFinesRows.forEach((row) => {
    const sid =
      row.student_id !== null && row.student_id !== undefined
        ? Number(row.student_id)
        : null;
    const linkedUser = sid ? userById.get(sid) : null;
    const idKey = String(
      row.dwcc_id_number || linkedUser?.dwcc_id_number || ''
    )
      .trim()
      .toLowerCase();

    const isExactTerm =
      (!schoolYear ||
        schoolYear === 'ALL' ||
        cleanSY(row.school_year) === schoolYear) &&
      (!semester ||
        semester === 'ALL' ||
        normalizeSem(row.semester).toLowerCase() === semester.toLowerCase());

    [
      ...(idKey ? [`dwcc:${idKey}`] : []),
      ...(sid ? [`sid:${sid}`] : []),
    ].forEach((k) => {
      const existing = semFineByKey.get(k);
      if (!existing || isExactTerm) {
        semFineByKey.set(k, row);
      }
    });
  });

  const yearLabelMap = {
    1: 'First Year',
    2: 'Second Year',
    3: 'Third Year',
    4: 'Fourth Year',
  };

  const formattedStudents = masterlistStudents.map((st, idx) => {
    const sid = st.student_id;
    const idKey = st.idNumber.toLowerCase();
    const yearNum = st.yearNum ?? 1;

    const studentOverrides = new Map([
      ...(idKey
        ? Array.from(eventFineOverrideByKey.get(`dwcc:${idKey}`) || [])
        : []),
      ...(sid
        ? Array.from(eventFineOverrideByKey.get(`sid:${sid}`) || [])
        : []),
    ]);

    let totalRequiredPoints = 0;
    let missedPoints = 0;
    const missedEventIds = [];
    const attendedEventIds = [];
    const excusedEventIds = [];
    const eventBreakdown = [];
    const evaluatedEventIds = new Set();

    scopedEvents.forEach((ev) => {
      evaluatedEventIds.add(ev.event_id);
      const reqType = ev?.requirement_type || 'Optional';
      const override = studentOverrides.get(ev.event_id) || null;
      const overrideStatus = String(override?.assessment_status || '')
        .trim()
        .toLowerCase();

      if (
        reqType === 'Optional' &&
        overrideStatus !== 'assessed'
      ) {
        eventBreakdown.push({
          event_id: ev.event_id,
          title: ev.title,
          status: 'Optional',
          points: 0,
          remarks: null,
        });
        return;
      }

      if (
        reqType === 'Year Level Required' &&
        Number(ev?.required_year_level) !== yearNum &&
        overrideStatus !== 'assessed'
      ) {
        eventBreakdown.push({
          event_id: ev.event_id,
          title: ev.title,
          status: 'N/A',
          points: 0,
          remarks: null,
        });
        return;
      }

      const evPoints = getEventPoints(ev);
      totalRequiredPoints += evPoints;

      if (overrideStatus === 'excused' || overrideStatus === 'waived') {
        excusedEventIds.push(ev.event_id);
        eventBreakdown.push({
          event_id: ev.event_id,
          event_fine_id: override?.event_fine_id ?? null,
          title: ev.title,
          status: override.assessment_status,
          points: 0,
          remarks: override?.remarks ?? null,
        });
        return;
      }

      if (
        overrideStatus === 'assessed' &&
        Number(override?.points_assessed ?? 0) > 0
      ) {
        const pts = Number(override.points_assessed);
        missedEventIds.push(ev.event_id);
        missedPoints += pts;
        eventBreakdown.push({
          event_id: ev.event_id,
          event_fine_id: override?.event_fine_id ?? null,
          title: ev.title,
          status: 'Missed',
          points: pts,
          remarks: override?.remarks ?? null,
        });
        return;
      }

      const attLog =
        (sid ? attendedByStudentId.get(sid)?.get(ev.event_id) : null) ||
        attendedByDwccId.get(idKey)?.get(ev.event_id) ||
        null;

      if (attLog) {
        attendedEventIds.push(ev.event_id);
        eventBreakdown.push({
          event_id: ev.event_id,
          title: ev.title,
          status: 'Present',
          points: 0,
          check_in_timestamp: attLog.check_in_timestamp ?? null,
          participant_type: attLog.participant_type ?? null,
          remarks: null,
        });
      } else {
        missedEventIds.push(ev.event_id);
        missedPoints += evPoints;
        eventBreakdown.push({
          event_id: ev.event_id,
          title: ev.title,
          status: 'Missed',
          points: evPoints,
          remarks: null,
        });
      }
    });

    // Honor any assessed student_event_fines rows whose event wasn't in scopedEvents
    studentOverrides.forEach((override, evId) => {
      if (evaluatedEventIds.has(evId)) return;
      const overrideStatus = String(override?.assessment_status || '')
        .trim()
        .toLowerCase();
      const pts = Number(override?.points_assessed ?? 0);
      if (overrideStatus === 'assessed' && pts > 0) {
        totalRequiredPoints += pts;
        missedPoints += pts;
        missedEventIds.push(evId);
        eventBreakdown.push({
          event_id: evId,
          event_fine_id: override?.event_fine_id ?? null,
          title: evId,
          status: 'Missed',
          points: pts,
          remarks: override?.remarks ?? null,
        });
      }
    });

    const semFine =
      (idKey ? semFineByKey.get(`dwcc:${idKey}`) : null) ||
      (sid ? semFineByKey.get(`sid:${sid}`) : null) ||
      null;

    // Preserve stored student_semester_fines points/amounts when present in DB
    const dbSemMissedPoints = Number(semFine?.missed_points ?? 0);
    const dbSemTotalPoints = Number(semFine?.total_required_points ?? 0);
    const dbSemFineAmount = Number(semFine?.fine_equivalent_amount ?? 0);

    const effectiveMissedPoints =
      missedPoints > 0 ? missedPoints : dbSemMissedPoints;
    const effectiveTotalPoints =
      totalRequiredPoints > 0
        ? Math.max(totalRequiredPoints, dbSemTotalPoints)
        : dbSemTotalPoints;

    const fineCalc = calculateFineFromSchema({
      missedPoints: effectiveMissedPoints,
      totalRequiredPoints: effectiveTotalPoints,
      brackets: resolvedBrackets,
    });

    const effectiveFineAmount =
      fineCalc.fine_equivalent_amount > 0
        ? fineCalc.fine_equivalent_amount
        : dbSemFineAmount;

    const effectiveSanctionType =
      fineCalc.sanction_type &&
      fineCalc.sanction_type !== 'None' &&
      fineCalc.sanction_type !== 'Unconfigured'
        ? fineCalc.sanction_type
        : semFine?.sanction_type && semFine.sanction_type !== 'None'
        ? semFine.sanction_type
        : fineCalc.sanction_type;

    const rawInKindSubmitted = semFine?.in_kind_submitted
      ? String(semFine.in_kind_submitted).trim()
      : null;

    const resolvedStatus = resolveSettlementState(
      semFine?.settlement_status,
      effectiveMissedPoints,
      effectiveFineAmount
    );

    return {
      student_id: sid ?? `ml-${st.entry_id ?? idx + 1}`,
      user_id: sid,
      entry_id: st.entry_id,
      masterlist_id: st.masterlist_id,
      ledger_id: semFine?.ledger_id ?? null,
      bracket_id: fineCalc.bracket_id ?? null,
      idNumber: st.idNumber,
      dwcc_id_number: st.dwcc_id_number,
      name: st.name,
      full_name: st.full_name,
      email: st.email,
      gender: st.gender,
      verification_status: st.verification_status,
      courseAndYear: st.courseAndYear,
      course_and_year: st.course_and_year,
      yearLevel: yearLabelMap[yearNum] || 'First Year',
      yearNum,
      hasAccount: st.hasAccount,
      accountStatus: st.accountStatus,
      missedEventIds,
      attendedEventIds,
      excusedEventIds,
      eventBreakdown,
      totalRequiredPoints: fineCalc.total_required_points,
      totalPoints: effectiveMissedPoints,
      missedPoints: effectiveMissedPoints,
      percentage: fineCalc.percentage_score,
      percentageScore: fineCalc.percentage_score,
      sanctionType: effectiveSanctionType,
      sanctionLabel: effectiveSanctionType,
      sanctionDetails: fineCalc.sanction_details,
      finesEquivalent: effectiveFineAmount,
      fineEquivalentAmount: effectiveFineAmount,
      requiresPledge: fineCalc.requires_pledge,
      inKindDescription: fineCalc.in_kind_description,
      serviceHoursRequired: fineCalc.service_hours_required,
      pledgeSubmitted: Boolean(semFine?.pledge_submitted),
      inKindSubmitted: Boolean(rawInKindSubmitted),
      in_kind_submitted: rawInKindSubmitted,
      serviceHoursCompleted: Number(semFine?.service_hours_completed ?? 0),
      settledByOfficerId: semFine?.settled_by_officer_id ?? null,
      settledAt: semFine?.settled_at ?? null,
      updatedAt: semFine?.updated_at ?? null,
      status: resolvedStatus,
      settlement_status: resolvedStatus,
    };
  });

  return jsonResponse({
    data: {
      term: {
        schoolYear,
        semester,
      },
      department: deptRow ?? null,
      settings: activeSettings
        ? {
            setting_id: activeSettings.setting_id,
            school_year: activeSettings.school_year,
            semester: activeSettings.semester,
            departmental_event_points: Number(
              activeSettings.departmental_event_points ?? 10
            ),
            institutional_event_points: Number(
              activeSettings.institutional_event_points ?? 15
            ),
            is_visible_to_students: Boolean(
              activeSettings.is_visible_to_students
            ),
            updated_at: activeSettings.updated_at ?? null,
          }
        : null,
      brackets: normalizedBrackets,
      inKindOptions: resolvedInKind,
      events: scopedEvents,
      students: formattedStudents,
    },
  });
}

// ============================================================================
// 2. updateStudentFineSettlement
// ============================================================================
if (action === 'updateStudentFineSettlement') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile?.department_id ?? 0
  );
  if (!Number.isInteger(departmentId) || departmentId <= 0) {
    return jsonResponse(
      { error: 'Department ID is required to update fine settlement.' },
      400
    );
  }

  const rawStudentId = payload?.studentId ?? payload?.student_id ?? null;
  const numericStudentId =
    Number.isInteger(Number(rawStudentId)) && Number(rawStudentId) > 0
      ? Number(rawStudentId)
      : null;

  const rawDwccId = String(
    payload?.dwccIdNumber ??
      payload?.dwcc_id_number ??
      payload?.idNumber ??
      ''
  ).trim();

  if (!numericStudentId && !rawDwccId) {
    return jsonResponse(
      {
        error:
          'Student ID or DWCC ID Number is required to update fine settlement.',
      },
      400
    );
  }

  const rawStatus = String(
    payload?.settlementStatus ??
      payload?.settlement_status ??
      payload?.status ??
      ''
  )
    .trim()
    .toLowerCase();

  // student_semester_fines.settlement_status CHECK: ('Pending', 'Settled', 'No Fines')
  let normalizedStatus = null;
  if (rawStatus === 'settled') {
    normalizedStatus = 'Settled';
  } else if (rawStatus === 'pending') {
    normalizedStatus = 'Pending';
  } else if (
    rawStatus === 'no fines' ||
    rawStatus === 'no_fines' ||
    rawStatus === 'no fine'
  ) {
    normalizedStatus = 'No Fines';
  } else {
    return jsonResponse(
      {
        error:
          'Invalid settlement status. Expected "Settled", "Pending", or "No Fines".',
      },
      400
    );
  }

  const cleanSY = (val = '') =>
    String(val || '')
      .replace(/\s*[–—-]\s*/g, '-')
      .trim();

  const rawSY = String(
    payload?.schoolYear ?? payload?.school_year ?? profile?.school_year ?? ''
  ).trim();
  const schoolYear = cleanSY(rawSY);

  if (!schoolYear || schoolYear === 'ALL') {
    return jsonResponse(
      {
        error:
          'A valid School Year is required before updating fine settlement.',
      },
      400
    );
  }

  const rawSem = String(payload?.semester ?? '').trim();
  const requestedSemester =
    !rawSem || rawSem === 'ALL' || rawSem.toLowerCase() === 'summer'
      ? ''
      : rawSem;

  const calculateFineFromSchema = ({
    missedPoints = 0,
    totalRequiredPoints = 0,
    brackets = [],
  }) => {
    const safeTotal = Math.max(0, Number(totalRequiredPoints) || 0);
    const safeMissed = Math.max(0, Number(missedPoints) || 0);
    const pct =
      safeTotal > 0 ? Math.min(100, Math.round((safeMissed / safeTotal) * 100)) : 0;

    if (safeMissed <= 0 || pct <= 0) {
      return {
        total_required_points: safeTotal,
        missed_points: 0,
        percentage_score: 0,
        sanction_type: 'None',
        sanction_details: 'No Fine',
        fine_equivalent_amount: 0,
        requires_pledge: false,
        in_kind_description: null,
        service_hours_required: 0,
      };
    }

    const sorted = [...(brackets || [])].sort(
      (a, b) => Number(a?.min_percentage ?? 0) - Number(b?.min_percentage ?? 0)
    );
    const matched =
      sorted.find(
        (b) =>
          pct >= Number(b?.min_percentage ?? 0) &&
          pct <= Number(b?.max_percentage ?? 100)
      ) ||
      sorted[sorted.length - 1] ||
      null;

    if (!matched) {
      return {
        total_required_points: safeTotal,
        missed_points: safeMissed,
        percentage_score: pct,
        sanction_type: 'Unconfigured',
        sanction_details: 'Configure semester brackets in Fines Settings',
        fine_equivalent_amount: 0,
        requires_pledge: false,
        in_kind_description: null,
        service_hours_required: 0,
      };
    }

    const sanctionType = String(matched.sanction_type || 'Monetary').trim();
    const lowerSanction = sanctionType.toLowerCase();
    const ratePerPoint = Number(matched.rate_per_point ?? 0);
    const fineAmount = lowerSanction.includes('monetary')
      ? Math.round(safeMissed * ratePerPoint)
      : 0;
    const serviceHours = Number(matched.service_hours ?? 0);
    const requiresPledge =
      Boolean(matched.requires_pledge) || lowerSanction.includes('pledge');

    const detailParts = [];
    if (lowerSanction.includes('monetary')) {
      detailParts.push(`₱${fineAmount.toLocaleString()} Monetary`);
    }
    if (lowerSanction.includes('in-kind') || lowerSanction.includes('in kind')) {
      detailParts.push(
        matched.in_kind_description
          ? `In-kind (${matched.in_kind_description})`
          : 'In-kind'
      );
    }
    if (lowerSanction.includes('community service')) {
      detailParts.push(
        serviceHours > 0
          ? `${serviceHours} hrs Community Service`
          : 'Community Service'
      );
    }
    if (requiresPledge) {
      detailParts.push('Pledge');
    }

    return {
      total_required_points: safeTotal,
      missed_points: safeMissed,
      percentage_score: pct,
      sanction_type: sanctionType,
      sanction_details:
        matched.description || detailParts.join(' + ') || sanctionType,
      fine_equivalent_amount: fineAmount,
      requires_pledge: requiresPledge,
      in_kind_description: matched.in_kind_description || null,
      service_hours_required: serviceHours,
    };
  };

  let resolvedStudentId = numericStudentId;
  let resolvedDwccId = rawDwccId;
  let masterlistSemester = '';

  if (numericStudentId) {
    const { data: studentRow, error: studentErr } = await dbClient
      .from('users')
      .select('user_id, department_id, dwcc_id_number, fullname')
      .eq('user_id', numericStudentId)
      .maybeSingle();

    if (studentErr) {
      return jsonResponse(
        { error: `Failed to verify student account: ${studentErr.message}` },
        500
      );
    }
    if (!studentRow) {
      return jsonResponse({ error: 'Student account not found.' }, 404);
    }
    if (Number(studentRow.department_id) !== departmentId) {
      return jsonResponse(
        {
          error:
            'Forbidden: Cannot modify fine settlement for a student outside your department.',
        },
        403
      );
    }
    if (!resolvedDwccId && studentRow.dwcc_id_number) {
      resolvedDwccId = String(studentRow.dwcc_id_number).trim();
    }
  } else if (rawDwccId) {
    const { data: deptLists, error: mlErr } = await dbClient
      .from('masterlists')
      .select(
        'masterlist_id, school_year, semester, is_active, uploaded_at, masterlist_entries ( entry_id, dwcc_id_number, full_name, email, verification_status )'
      )
      .eq('department_id', departmentId)
      .order('is_active', { ascending: false })
      .order('uploaded_at', { ascending: false });

    if (mlErr) {
      return jsonResponse(
        { error: `Failed to verify masterlist entry: ${mlErr.message}` },
        500
      );
    }

    const dwccLower = rawDwccId.toLowerCase();
    let matchedEntry = null;
    for (const ml of deptLists || []) {
      const found = (ml?.masterlist_entries || []).find(
        (entry) =>
          String(entry?.verification_status || '').toLowerCase() !==
            'inactive' &&
          String(entry?.dwcc_id_number || '').trim().toLowerCase() ===
            dwccLower
      );
      if (found) {
        matchedEntry = found;
        resolvedDwccId = String(found.dwcc_id_number).trim();
        masterlistSemester = String(ml?.semester || '').trim();
        break;
      }
    }

    if (!matchedEntry) {
      return jsonResponse(
        {
          error:
            'Student not found in department masterlist for this department.',
        },
        404
      );
    }

    const { data: linkedUser } = await dbClient
      .from('users')
      .select('user_id')
      .eq('department_id', departmentId)
      .ilike('dwcc_id_number', resolvedDwccId)
      .limit(1)
      .maybeSingle();

    if (linkedUser?.user_id) {
      resolvedStudentId = Number(linkedUser.user_id);
    }
  }

  // Exact columns in public.student_semester_fines
  const semSelectCols = `
    ledger_id,
    dwcc_id_number,
    student_id,
    department_id,
    school_year,
    semester,
    total_required_points,
    missed_points,
    percentage_score,
    sanction_type,
    fine_equivalent_amount,
    in_kind_submitted,
    service_hours_completed,
    pledge_submitted,
    settlement_status,
    settled_by_officer_id,
    settled_at,
    updated_at
  `;

  const ledgerQuery = dbClient
    .from('student_semester_fines')
    .select(semSelectCols)
    .eq('department_id', departmentId)
    .order('updated_at', { ascending: false });

  if (resolvedDwccId && resolvedStudentId) {
    ledgerQuery.or(
      `dwcc_id_number.ilike.${resolvedDwccId},student_id.eq.${resolvedStudentId}`
    );
  } else if (resolvedDwccId) {
    ledgerQuery.ilike('dwcc_id_number', resolvedDwccId);
  } else {
    ledgerQuery.eq('student_id', resolvedStudentId);
  }

  const [
    { data: candidateFines, error: lookupErr },
    { data: allDeptBrackets },
    { data: allDeptSettings },
  ] = await Promise.all([
    ledgerQuery,
    dbClient
      .from('semester_fine_brackets')
      .select(
        'bracket_id, school_year, semester, min_percentage, max_percentage, sanction_type, rate_per_point, in_kind_description, service_hours, requires_pledge, description, sort_order'
      )
      .eq('department_id', departmentId)
      .order('sort_order', { ascending: true })
      .order('min_percentage', { ascending: true }),
    dbClient
      .from('semester_fine_settings')
      .select('setting_id, school_year, semester')
      .eq('department_id', departmentId)
      .order('setting_id', { ascending: false }),
  ]);

  if (lookupErr) {
    return jsonResponse(
      { error: `Failed to look up student semester fine: ${lookupErr.message}` },
      500
    );
  }

  const syMatchedFines = (candidateFines ?? []).filter(
    (row) => cleanSY(row.school_year) === schoolYear
  );

  const existingFine =
    (requestedSemester
      ? syMatchedFines.find(
          (row) =>
            String(row.semester || '').trim().toLowerCase() ===
            requestedSemester.toLowerCase()
        )
      : syMatchedFines[0]) ?? null;

  const matchingSetting = (allDeptSettings ?? []).find(
    (s) => cleanSY(s.school_year) === schoolYear
  );

  const resolvedSemester =
    requestedSemester ||
    String(existingFine?.semester || '').trim() ||
    masterlistSemester ||
    String(matchingSetting?.semester || '').trim() ||
    '1st Semester';

  const termBrackets = (allDeptBrackets ?? []).filter((br) => {
    const syMatch = cleanSY(br.school_year) === schoolYear;
    const semMatch =
      !br.semester ||
      String(br.semester).trim().toLowerCase() ===
        resolvedSemester.toLowerCase();
    return syMatch && semMatch;
  });

  const nowIso = new Date().toISOString();
  const hasInKindInput =
    payload?.inKindSubmitted !== undefined ||
    payload?.in_kind_submitted !== undefined;
  const hasServiceHoursInput =
    payload?.serviceHoursCompleted !== undefined ||
    payload?.service_hours_completed !== undefined;
  const hasPledgeInput =
    payload?.pledgeSubmitted !== undefined ||
    payload?.pledge_submitted !== undefined;

  const effectiveTotalRequired = Math.max(
    0,
    Number(
      payload?.totalRequiredPoints ??
        payload?.total_required_points ??
        existingFine?.total_required_points ??
        0
    ) || 0
  );
  const effectiveMissedPoints = Math.max(
    0,
    Number(
      payload?.missedPoints ??
        payload?.missed_points ??
        existingFine?.missed_points ??
        0
    ) || 0
  );

  const computedSummary =
    typeof computeStudentFineSummary === 'function'
      ? computeStudentFineSummary({
          missedPoints: effectiveMissedPoints,
          totalRequiredPoints: effectiveTotalRequired,
          brackets: termBrackets,
        })
      : calculateFineFromSchema({
          missedPoints: effectiveMissedPoints,
          totalRequiredPoints: effectiveTotalRequired,
          brackets: termBrackets,
        });

  let savedFine = null;

  if (existingFine?.ledger_id) {
    const updatePatch = {
      dwcc_id_number: existingFine.dwcc_id_number || resolvedDwccId || null,
      student_id: existingFine.student_id ?? resolvedStudentId ?? null,
      total_required_points: computedSummary.total_required_points,
      missed_points: computedSummary.missed_points,
      percentage_score: computedSummary.percentage_score,
      sanction_type: computedSummary.sanction_type,
      fine_equivalent_amount: computedSummary.fine_equivalent_amount,
      settlement_status: normalizedStatus,
      settled_at: normalizedStatus === 'Settled' ? nowIso : null,
      settled_by_officer_id:
        normalizedStatus === 'Settled' ? profile?.user_id ?? null : null,
      updated_at: nowIso,
    };

    if (hasInKindInput) {
      const rawInKind = payload?.inKindSubmitted ?? payload?.in_kind_submitted;
      updatePatch.in_kind_submitted = rawInKind
        ? String(rawInKind).trim()
        : null;
    }
    if (hasServiceHoursInput) {
      const hours = Number(
        payload?.serviceHoursCompleted ?? payload?.service_hours_completed ?? 0
      );
      if (Number.isFinite(hours) && hours >= 0) {
        updatePatch.service_hours_completed = hours;
      }
    }
    if (hasPledgeInput) {
      updatePatch.pledge_submitted = Boolean(
        payload?.pledgeSubmitted ?? payload?.pledge_submitted
      );
    }

    const { data: updatedFine, error: updateErr } = await dbClient
      .from('student_semester_fines')
      .update(updatePatch)
      .eq('ledger_id', existingFine.ledger_id)
      .select(semSelectCols)
      .single();

    if (updateErr) {
      return jsonResponse(
        { error: `Failed to update settlement status: ${updateErr.message}` },
        500
      );
    }
    savedFine = updatedFine;
  } else {
    const insertRow = {
      dwcc_id_number: resolvedDwccId || null,
      student_id: resolvedStudentId ?? null,
      department_id: departmentId,
      school_year: schoolYear,
      semester: resolvedSemester,
      total_required_points: computedSummary.total_required_points,
      missed_points: computedSummary.missed_points,
      percentage_score: computedSummary.percentage_score,
      sanction_type: computedSummary.sanction_type,
      fine_equivalent_amount: computedSummary.fine_equivalent_amount,
      in_kind_submitted: hasInKindInput
        ? String(
            payload?.inKindSubmitted ?? payload?.in_kind_submitted ?? ''
          ).trim() || null
        : null,
      service_hours_completed: hasServiceHoursInput
        ? Math.max(
            0,
            Number(
              payload?.serviceHoursCompleted ??
                payload?.service_hours_completed ??
                0
            ) || 0
          )
        : 0,
      pledge_submitted: hasPledgeInput
        ? Boolean(payload?.pledgeSubmitted ?? payload?.pledge_submitted)
        : false,
      settlement_status: normalizedStatus,
      settled_at: normalizedStatus === 'Settled' ? nowIso : null,
      settled_by_officer_id:
        normalizedStatus === 'Settled' ? profile?.user_id ?? null : null,
      updated_at: nowIso,
    };

    const { data: insertedFine, error: insertErr } = await dbClient
      .from('student_semester_fines')
      .insert(insertRow)
      .select(semSelectCols)
      .single();

    if (insertErr) {
      return jsonResponse(
        { error: `Failed to create semester fine record: ${insertErr.message}` },
        500
      );
    }
    savedFine = insertedFine;
  }

  const targetAuditRef =
    savedFine.dwcc_id_number || resolvedStudentId || 'unknown';
  await dbClient.from('audit_logs').insert({
    user_id: profile?.user_id ?? null,
    action_performed:
      `FINE_SETTLEMENT_UPDATED|dept:${departmentId}|student:${targetAuditRef}|sy:${schoolYear}|sem:${resolvedSemester}|status:${normalizedStatus}`.slice(
        0,
        255
      ),
  });

  return jsonResponse({
    data: {
      ledger_id: savedFine.ledger_id,
      dwcc_id_number: savedFine.dwcc_id_number ?? null,
      student_id:
        savedFine.student_id != null ? Number(savedFine.student_id) : null,
      department_id: Number(savedFine.department_id),
      school_year: savedFine.school_year,
      semester: savedFine.semester,
      total_required_points: Number(savedFine.total_required_points ?? 0),
      missed_points: Number(savedFine.missed_points ?? 0),
      percentage_score: Number(savedFine.percentage_score ?? 0),
      sanction_type: savedFine.sanction_type ?? computedSummary.sanction_type,
      sanction_details: computedSummary.sanction_details,
      fine_equivalent_amount: Number(
        savedFine.fine_equivalent_amount ??
          computedSummary.fine_equivalent_amount
      ),
      service_hours_required: computedSummary.service_hours_required,
      requires_pledge: computedSummary.requires_pledge,
      in_kind_submitted: savedFine.in_kind_submitted ?? null,
      service_hours_completed: Number(savedFine.service_hours_completed ?? 0),
      pledgeSubmitted: Boolean(savedFine.pledge_submitted),
      pledge_submitted: Boolean(savedFine.pledge_submitted),
      status: savedFine.settlement_status,
      settlement_status: savedFine.settlement_status,
      settled_at: savedFine.settled_at ?? null,
      settled_by_officer_id: savedFine.settled_by_officer_id ?? null,
    },
  });
}

// ============================================================================
// 3. updateStudentFinesVisibility
// ============================================================================
if (action === 'updateStudentFinesVisibility') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile?.department_id ?? 0
  );
  if (!Number.isInteger(departmentId) || departmentId <= 0) {
    return jsonResponse(
      { error: 'Department ID is required to update fines visibility.' },
      400
    );
  }

  const rawVisibility =
    payload?.isVisibleToStudents ?? payload?.is_visible_to_students;
  let parsedVisibility = null;
  if (typeof rawVisibility === 'boolean') {
    parsedVisibility = rawVisibility;
  } else if (typeof rawVisibility === 'string') {
    const normalizedFlag = rawVisibility.trim().toLowerCase();
    if (normalizedFlag === 'true' || normalizedFlag === '1') {
      parsedVisibility = true;
    } else if (normalizedFlag === 'false' || normalizedFlag === '0') {
      parsedVisibility = false;
    }
  } else if (typeof rawVisibility === 'number') {
    if (rawVisibility === 1) parsedVisibility = true;
    if (rawVisibility === 0) parsedVisibility = false;
  }

  if (typeof parsedVisibility !== 'boolean') {
    return jsonResponse(
      {
        error:
          'Invalid visibility flag: isVisibleToStudents must be a boolean.',
      },
      400
    );
  }

  const cleanSY = (val = '') =>
    String(val || '')
      .replace(/\s*[–—-]\s*/g, '-')
      .trim();

  const rawSY = String(
    payload?.schoolYear ?? payload?.school_year ?? profile?.school_year ?? ''
  ).trim();
  let schoolYear = cleanSY(rawSY);

  const rawSem = String(payload?.semester ?? '').trim();
  let semester =
    !rawSem || rawSem === 'ALL' || rawSem.toLowerCase() === 'summer'
      ? ''
      : rawSem;

  // Exact columns in public.semester_fine_settings
  const settingsSelectColumns = `
    setting_id,
    department_id,
    school_year,
    semester,
    departmental_event_points,
    institutional_event_points,
    is_visible_to_students,
    updated_by_officer_id,
    updated_at
  `;

  // Fetch all settings rows for this department so we can match normalized school_year
  // and resolve semester if the UI dropdown is set to "All Semesters" (empty string).
  const { data: deptSettingsRows, error: fetchErr } = await dbClient
    .from('semester_fine_settings')
    .select(settingsSelectColumns)
    .eq('department_id', departmentId)
    .order('setting_id', { ascending: false });

  if (fetchErr) {
    return jsonResponse(
      {
        error: `Failed to check fines visibility settings: ${fetchErr.message}`,
      },
      500
    );
  }

  const allDeptSettings = deptSettingsRows ?? [];

  if (!schoolYear || schoolYear === 'ALL') {
    schoolYear = cleanSY(allDeptSettings[0]?.school_year || '');
  }

  if (!schoolYear || schoolYear === 'ALL') {
    return jsonResponse(
      {
        error:
          'A valid School Year is required before updating fines visibility.',
      },
      400
    );
  }

  const syMatchedSettings = allDeptSettings.filter(
    (row) => cleanSY(row.school_year) === schoolYear
  );

  // If semester wasn't specified ("All Semesters"), target all existing settings rows
  // for this school year or initialize '1st Semester' if none exist yet.
  const targetRows = semester
    ? syMatchedSettings.filter(
        (row) =>
          String(row.semester || '').trim().toLowerCase() ===
          semester.toLowerCase()
      )
    : syMatchedSettings;

  const nowIso = new Date().toISOString();
  let savedRow = null;

  if (targetRows.length > 0) {
    const targetIds = targetRows.map((r) => r.setting_id).filter(Boolean);
    const { data: updatedRows, error: updateErr } = await dbClient
      .from('semester_fine_settings')
      .update({
        is_visible_to_students: parsedVisibility,
        updated_by_officer_id: profile?.user_id ?? null,
        updated_at: nowIso,
      })
      .in('setting_id', targetIds)
      .eq('department_id', departmentId)
      .select(settingsSelectColumns)
      .order('setting_id', { ascending: false });

    if (updateErr) {
      return jsonResponse(
        {
          error: `Failed to update student fines visibility: ${updateErr.message}`,
        },
        500
      );
    }
    savedRow = updatedRows?.[0] ?? targetRows[0];
  } else {
    const resolvedSemester = semester || '1st Semester';
    const inheritedSetting = syMatchedSettings[0] ?? null;

    const { data: insertedRow, error: insertErr } = await dbClient
      .from('semester_fine_settings')
      .insert({
        department_id: departmentId,
        school_year: schoolYear,
        semester: resolvedSemester,
        departmental_event_points: Number(
          inheritedSetting?.departmental_event_points ?? 0
        ),
        institutional_event_points: Number(
          inheritedSetting?.institutional_event_points ?? 0
        ),
        is_visible_to_students: parsedVisibility,
        updated_by_officer_id: profile?.user_id ?? null,
        updated_at: nowIso,
      })
      .select(settingsSelectColumns)
      .single();

    if (insertErr) {
      return jsonResponse(
        {
          error: `Failed to initialize student fines visibility: ${insertErr.message}`,
        },
        500
      );
    }
    savedRow = insertedRow;
  }

  try {
    await dbClient.from('audit_logs').insert({
      user_id: profile?.user_id ?? null,
      action_performed:
        `FINES_VISIBILITY_UPDATED|dept:${departmentId}|sy:${schoolYear}|sem:${
          savedRow.semester || semester || 'ALL'
        }|visible:${parsedVisibility ? 'ON' : 'OFF'}`.slice(0, 255),
    });
  } catch {
    // Non-blocking audit log failure
  }

  return jsonResponse({
    data: {
      setting_id: savedRow.setting_id,
      department_id: Number(savedRow.department_id),
      school_year: savedRow.school_year,
      semester: savedRow.semester,
      departmental_event_points: Number(
        savedRow.departmental_event_points ?? 0
      ),
      institutional_event_points: Number(
        savedRow.institutional_event_points ?? 0
      ),
      is_visible_to_students: Boolean(savedRow.is_visible_to_students),
      isVisibleToStudents: Boolean(savedRow.is_visible_to_students),
      updated_by_officer_id: savedRow.updated_by_officer_id ?? null,
      updated_at: savedRow.updated_at ?? null,
    },
  });
}

// ============================================================================
// 4. saveSemesterFineConfig
// ============================================================================
if (action === 'saveSemesterFineConfig') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile?.department_id ?? 0
  );
  if (!Number.isInteger(departmentId) || departmentId <= 0) {
    return jsonResponse(
      { error: 'Department ID is required to save semester fines config.' },
      400
    );
  }

  const cleanSY = (val = '') =>
    String(val || '')
      .replace(/\s*[–—-]\s*/g, '-')
      .trim();

  const rawSY = String(
    payload?.schoolYear ?? payload?.school_year ?? profile?.school_year ?? ''
  ).trim();
  let schoolYear = cleanSY(rawSY);

  const rawSem = String(payload?.semester ?? '').trim();
  let semester =
    !rawSem || rawSem === 'ALL' || rawSem.toLowerCase() === 'summer'
      ? ''
      : rawSem;

  const settingsSelectCols = `
    setting_id,
    department_id,
    school_year,
    semester,
    departmental_event_points,
    institutional_event_points,
    is_visible_to_students,
    updated_by_officer_id,
    updated_at
  `;

  const bracketSelectCols = `
    bracket_id,
    department_id,
    school_year,
    semester,
    min_percentage,
    max_percentage,
    sanction_type,
    rate_per_point,
    in_kind_description,
    service_hours,
    requires_pledge,
    description,
    sort_order,
    created_at
  `;

  const inKindSelectCols = `
    option_id,
    department_id,
    school_year,
    semester,
    item_label,
    created_at
  `;

  // Fetch existing department settings to resolve missing term values and normalize school_year
  const { data: deptSettingsRows, error: settingLookupErr } = await dbClient
    .from('semester_fine_settings')
    .select(settingsSelectCols)
    .eq('department_id', departmentId)
    .order('setting_id', { ascending: false });

  if (settingLookupErr) {
    return jsonResponse(
      {
        error: `Failed to check semester fine settings: ${settingLookupErr.message}`,
      },
      500
    );
  }

  const allDeptSettings = deptSettingsRows ?? [];

  if (!schoolYear || schoolYear === 'ALL') {
    schoolYear = cleanSY(allDeptSettings[0]?.school_year || '');
  }

  if (!schoolYear || schoolYear === 'ALL') {
    return jsonResponse(
      {
        error:
          'A valid School Year is required before saving fines configuration.',
      },
      400
    );
  }

  if (!semester || semester === 'ALL') {
    const sySetting = allDeptSettings.find(
      (s) => cleanSY(s.school_year) === schoolYear && s.semester
    );
    semester = String(sySetting?.semester || '1st Semester').trim();
  }

  const deptPoints = Number(
    payload?.departmentalEventPoints ?? payload?.departmental_event_points ?? 0
  );
  const instPoints = Number(
    payload?.institutionalEventPoints ?? payload?.institutional_event_points ?? 0
  );

  if (
    !Number.isFinite(deptPoints) ||
    deptPoints < 0 ||
    !Number.isFinite(instPoints) ||
    instPoints < 0
  ) {
    return jsonResponse(
      {
        error:
          'Departmental and Institutional event points must be non-negative numbers.',
      },
      400
    );
  }

  const isVisible =
    payload?.isVisibleToStudents !== undefined
      ? Boolean(payload.isVisibleToStudents)
      : Boolean(payload?.is_visible_to_students ?? false);

  const canonicalSanctionMap = {
    monetary: 'Monetary',
    'in-kind': 'In-kind',
    'in kind': 'In-kind',
    'community service': 'Community Service',
    pledge: 'Pledge',
  };

  const normalizeSanctionCombination = (rawValue = '') => {
    const raw = String(rawValue || '').trim();
    if (!raw || raw.toLowerCase() === 'none') return 'None';

    const parts = raw
      .split(/\s*(?:\+|,|&|\band\b)\s*/i)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => canonicalSanctionMap[p.toLowerCase()] || p);

    const unique = Array.from(new Set(parts));
    return unique.length > 0 ? unique.join(' + ') : 'None';
  };

  const hasPledgeInCombination = (sanctionStr = '') =>
    String(sanctionStr || '')
      .split(/\s*(?:\+|,|&|\band\b)\s*/i)
      .map((p) => p.trim().toLowerCase())
      .includes('pledge');

  const rawBrackets = Array.isArray(payload?.brackets) ? payload.brackets : [];

  // Exact columns in public.semester_fine_brackets
  const sanitizedBrackets = rawBrackets
    .filter(Boolean)
    .map((b, idx) => {
      const minPct = Math.max(
        0,
        Math.min(100, Number(b.minPct ?? b.min_percentage ?? 0))
      );
      const maxPct = Math.max(
        minPct,
        Math.min(100, Number(b.maxPct ?? b.max_percentage ?? 0))
      );

      const rawType = String(
        b.sanctionType ?? b.sanction_type ?? 'Monetary'
      ).trim();
      const sanctionType = normalizeSanctionCombination(rawType);

      // Support explicit rate_per_point or derive from frontend min_amount / max_amount
      const explicitRate = Number(b.ratePerPoint ?? b.rate_per_point);
      const minAmt = Number(b.minAmount ?? b.min_amount ?? 0);
      const maxAmt = Number(b.maxAmount ?? b.max_amount ?? 0);
      const derivedRate =
        Number.isFinite(explicitRate) && explicitRate > 0
          ? explicitRate
          : maxAmt > 0
          ? Number((maxAmt / 100).toFixed(2))
          : minAmt > 0
          ? Number((minAmt / 100).toFixed(2))
          : 0;

      const serviceHours = Math.max(
        0,
        Number(b.serviceHours ?? b.service_hours ?? 0)
      );
      const requiresPledge = Boolean(
        b.requiresPledge ??
          b.requires_pledge ??
          hasPledgeInCombination(sanctionType)
      );
      const inKindDescription =
        b.inKindDescription ?? b.in_kind_description ?? null;
      const description = String(b.description ?? '').trim();

      return {
        department_id: departmentId,
        school_year: schoolYear,
        semester,
        min_percentage: Number.isFinite(minPct) ? minPct : 0,
        max_percentage: Number.isFinite(maxPct) ? maxPct : 0,
        sanction_type: sanctionType,
        rate_per_point: Number.isFinite(derivedRate) ? Math.max(0, derivedRate) : 0,
        in_kind_description: inKindDescription
          ? String(inKindDescription).trim()
          : null,
        service_hours: Number.isFinite(serviceHours) ? serviceHours : 0,
        requires_pledge: requiresPledge,
        description,
        sort_order: Number.isFinite(Number(b.sort_order ?? b.sortOrder))
          ? Number(b.sort_order ?? b.sortOrder)
          : idx + 1,
      };
    });

  const rawInKind = Array.isArray(payload?.inKindOptions)
    ? payload.inKindOptions
    : Array.isArray(payload?.in_kind_options)
    ? payload.in_kind_options
    : [];

  const sanitizedInKind = Array.from(
    new Set(
      rawInKind
        .filter(Boolean)
        .map((item) =>
          String(typeof item === 'string' ? item : item.item_label ?? '').trim()
        )
        .filter(Boolean)
    )
  );

  // Match existing setting regardless of hyphen vs en-dash formatting
  const existingSetting =
    allDeptSettings.find(
      (s) =>
        cleanSY(s.school_year) === schoolYear &&
        String(s.semester || '').trim().toLowerCase() === semester.toLowerCase()
    ) ?? null;

  let savedSettings = null;
  const nowIso = new Date().toISOString();

  if (existingSetting?.setting_id) {
    const { data: updatedSetting, error: updateSettingErr } = await dbClient
      .from('semester_fine_settings')
      .update({
        school_year: schoolYear,
        semester,
        departmental_event_points: deptPoints,
        institutional_event_points: instPoints,
        is_visible_to_students: isVisible,
        updated_by_officer_id: profile?.user_id ?? null,
        updated_at: nowIso,
      })
      .eq('setting_id', existingSetting.setting_id)
      .eq('department_id', departmentId)
      .select(settingsSelectCols)
      .single();

    if (updateSettingErr) {
      return jsonResponse(
        {
          error: `Failed to update semester fine settings: ${updateSettingErr.message}`,
        },
        500
      );
    }
    savedSettings = updatedSetting;
  } else {
    const { data: insertedSetting, error: insertSettingErr } = await dbClient
      .from('semester_fine_settings')
      .insert({
        department_id: departmentId,
        school_year: schoolYear,
        semester,
        departmental_event_points: deptPoints,
        institutional_event_points: instPoints,
        is_visible_to_students: isVisible,
        updated_by_officer_id: profile?.user_id ?? null,
        updated_at: nowIso,
      })
      .select(settingsSelectCols)
      .single();

    if (insertSettingErr) {
      return jsonResponse(
        {
          error: `Failed to save semester fine settings: ${insertSettingErr.message}`,
        },
        500
      );
    }
    savedSettings = insertedSetting;
  }

  // Delete existing brackets for this normalized term (including any en-dash variants)
  const { data: existingBracketRows, error: fetchBracketsErr } = await dbClient
    .from('semester_fine_brackets')
    .select('bracket_id, school_year, semester')
    .eq('department_id', departmentId);

  if (fetchBracketsErr) {
    return jsonResponse(
      {
        error: `Failed to check existing sanction brackets: ${fetchBracketsErr.message}`,
      },
      500
    );
  }

  const bracketIdsToDelete = (existingBracketRows ?? [])
    .filter(
      (r) =>
        cleanSY(r.school_year) === schoolYear &&
        String(r.semester || '').trim().toLowerCase() === semester.toLowerCase()
    )
    .map((r) => r.bracket_id)
    .filter(Boolean);

  if (bracketIdsToDelete.length > 0) {
    const { error: delBracketsErr } = await dbClient
      .from('semester_fine_brackets')
      .delete()
      .in('bracket_id', bracketIdsToDelete)
      .eq('department_id', departmentId);

    if (delBracketsErr) {
      return jsonResponse(
        {
          error: `Failed to replace existing sanction brackets: ${delBracketsErr.message}`,
        },
        500
      );
    }
  }

  let savedBrackets = [];
  if (sanitizedBrackets.length > 0) {
    const { data: insertedBrackets, error: insBracketsErr } = await dbClient
      .from('semester_fine_brackets')
      .insert(sanitizedBrackets)
      .select(bracketSelectCols);

    if (insBracketsErr) {
      return jsonResponse(
        {
          error: `Failed to save sanction brackets: ${insBracketsErr.message}`,
        },
        500
      );
    }
    savedBrackets = insertedBrackets ?? [];
  }

  // Delete existing in-kind options for this normalized term (including any en-dash variants)
  const { data: existingInKindRows, error: fetchInKindErr } = await dbClient
    .from('semester_in_kind_options')
    .select('option_id, school_year, semester')
    .eq('department_id', departmentId);

  if (fetchInKindErr) {
    return jsonResponse(
      {
        error: `Failed to check existing in-kind options: ${fetchInKindErr.message}`,
      },
      500
    );
  }

  const optionIdsToDelete = (existingInKindRows ?? [])
    .filter(
      (r) =>
        cleanSY(r.school_year) === schoolYear &&
        String(r.semester || '').trim().toLowerCase() === semester.toLowerCase()
    )
    .map((r) => r.option_id)
    .filter(Boolean);

  if (optionIdsToDelete.length > 0) {
    const { error: delInKindErr } = await dbClient
      .from('semester_in_kind_options')
      .delete()
      .in('option_id', optionIdsToDelete)
      .eq('department_id', departmentId);

    if (delInKindErr) {
      return jsonResponse(
        {
          error: `Failed to replace in-kind options: ${delInKindErr.message}`,
        },
        500
      );
    }
  }

  let savedInKind = [];
  if (sanitizedInKind.length > 0) {
    const inKindRows = sanitizedInKind.map((item_label) => ({
      department_id: departmentId,
      school_year: schoolYear,
      semester,
      item_label,
    }));

    const { data: insertedInKind, error: insInKindErr } = await dbClient
      .from('semester_in_kind_options')
      .insert(inKindRows)
      .select(inKindSelectCols);

    if (insInKindErr) {
      return jsonResponse(
        {
          error: `Failed to save in-kind options: ${insInKindErr.message}`,
        },
        500
      );
    }
    savedInKind = insertedInKind ?? [];
  }

  try {
    await dbClient.from('audit_logs').insert({
      user_id: profile?.user_id ?? null,
      action_performed:
        `SEMESTER_FINE_CONFIG_SAVED|dept:${departmentId}|sy:${schoolYear}|sem:${semester}|deptPts:${deptPoints}|instPts:${instPoints}`.slice(
          0,
          255
        ),
    });
  } catch {
    // Non-blocking audit log failure
  }

  return jsonResponse({
    data: {
      settings: savedSettings,
      brackets: savedBrackets,
      inKindOptions: savedInKind,
    },
  });
}

if (action === 'getOfficerTermEvents') {
  if (!hasAllowedRole(profile, ['Department Officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile?.department_id ?? 0
  );
  if (!Number.isInteger(departmentId) || departmentId <= 0) {
    return jsonResponse(
      { error: 'Department ID is required to load term events.' },
      400
    );
  }

  const normSY = (val = '') => {
    const cleaned =
      typeof normalizeSchoolYear === 'function'
        ? normalizeSchoolYear(val)
        : String(val || '').replace(/\s*[–—-]\s*/g, '-');
    return String(cleaned || '').trim();
  };

  const getSYVariants = (sy = '') => {
    const clean = normSY(sy);
    if (!clean || clean.toUpperCase() === 'ALL') return [];
    const display = clean.includes('-') ? clean.replace('-', ' – ') : clean;
    return Array.from(new Set([clean, display]));
  };

  const rawSY = String(
    payload?.schoolYear ??
      payload?.school_year ??
      profile?.school_year ??
      ''
  ).trim();
  const schoolYear = normSY(rawSY);

  const rawSem = String(payload?.semester ?? '').trim();
  const semester = rawSem.toLowerCase() === 'summer' ? '' : rawSem;

  const statusFilter = String(
    payload?.eventStatus ?? payload?.event_status ?? ''
  )
    .trim()
    .toLowerCase();

  const includeCampusWide = Boolean(
    payload?.includeCampusWide ?? payload?.include_campus_wide ?? false
  );

  let eventsQuery = dbClient
    .from('events')
    .select(
      `
      event_id,
      title,
      description,
      organizing_department_id,
      created_by_officer_id,
      template_id,
      audience_scope,
      max_registration_limit,
      registration_deadline,
      event_status,
      evaluation_unlocked,
      created_at,
      is_paid_event,
      registration_fee,
      banner_url,
      school_year,
      semester,
      updated_at,
      modality,
      registration_status,
      requirement_type,
      required_year_level,
      fine_points,
      letter_of_intent_url,
      departments:organizing_department_id (
        department_id,
        department_code,
        department_name,
        max_year_level
      ),
      facility_clearances (
        clearance_id,
        venue_id,
        event_date,
        start_time,
        end_time,
        clearance_status,
        venues:venue_id (
          venue_id,
          venue_name
        )
      ),
      event_registrations (
        registration_id,
        student_id,
        registration_status
      ),
      attendance_logs (
        attendance_id,
        student_id,
        dwcc_id_number,
        participant_type
      )
      `
    )
    .order('created_at', { ascending: false });

  if (includeCampusWide) {
    eventsQuery = eventsQuery.or(
      `organizing_department_id.eq.${departmentId},audience_scope.eq.Campus-Wide`
    );
  } else {
    eventsQuery = eventsQuery.eq('organizing_department_id', departmentId);
  }

  const syVariants = getSYVariants(schoolYear);
  if (syVariants.length > 0) {
    eventsQuery = eventsQuery.in('school_year', syVariants);
  }

  let settingsQuery = dbClient
    .from('semester_fine_settings')
    .select(
      `
      setting_id,
      department_id,
      school_year,
      semester,
      departmental_event_points,
      institutional_event_points,
      is_visible_to_students
      `
    )
    .eq('department_id', departmentId)
    .order('setting_id', { ascending: false });

  if (syVariants.length > 0) {
    settingsQuery = settingsQuery.in('school_year', syVariants);
  }

  const [
    { data: eventRows, error: eventsErr },
    { data: settingsRows, error: settingsErr },
    { data: termRows, error: termsErr },
    { data: deptRow, error: deptErr },
  ] = await Promise.all([
    eventsQuery,
    settingsQuery,
    dbClient
      .from('academic_years')
      .select('academic_year_id, school_year, active_semester, is_active')
      .order('academic_year_id', { ascending: false }),
    dbClient
      .from('departments')
      .select('department_id, department_code, department_name, max_year_level')
      .eq('department_id', departmentId)
      .maybeSingle(),
  ]);

  if (eventsErr || settingsErr || termsErr || deptErr) {
    return jsonResponse(
      {
        error:
          eventsErr?.message ||
          settingsErr?.message ||
          termsErr?.message ||
          deptErr?.message ||
          'Failed to load officer term events.',
      },
      500
    );
  }

  const matchingSettings = (settingsRows ?? []).filter((row) => {
    if (!semester || semester.toUpperCase() === 'ALL') return true;
    return (
      String(row?.semester || '')
        .trim()
        .toLowerCase() === semester.toLowerCase()
    );
  });

  const activeSettings =
    matchingSettings[0] ??
    (Array.isArray(settingsRows) && settingsRows.length > 0
      ? settingsRows[0]
      : null);

  const deptDefaultPoints = Number(
    activeSettings?.departmental_event_points ?? 10
  );
  const instDefaultPoints = Number(
    activeSettings?.institutional_event_points ?? 15
  );

  const formattedEvents = (eventRows ?? [])
    .filter((ev) => {
      const evSem = String(ev?.semester || '').trim().toLowerCase();
      if (evSem === 'summer') return false;

      if (
        schoolYear &&
        schoolYear.toUpperCase() !== 'ALL' &&
        normSY(ev?.school_year) !== schoolYear
      ) {
        return false;
      }

      if (
        semester &&
        semester.toUpperCase() !== 'ALL' &&
        evSem !== semester.toLowerCase()
      ) {
        return false;
      }

      if (statusFilter && statusFilter !== 'all') {
        const currentStatus = String(ev?.event_status || '')
          .trim()
          .toLowerCase();
        if (currentStatus !== statusFilter) return false;
      }

      return true;
    })
    .map((ev) => {
      const clearances = [
        ...(Array.isArray(ev?.facility_clearances)
          ? ev.facility_clearances
          : []),
      ].sort(
        (a, b) => Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0)
      );

      const activeClearance =
        clearances.find((c) => c?.clearance_status === 'Approved') ||
        clearances.find((c) => c?.clearance_status !== 'Superseded') ||
        clearances[0] ||
        null;

      const venueObj = Array.isArray(activeClearance?.venues)
        ? activeClearance.venues[0]
        : activeClearance?.venues;

      const deptObj = Array.isArray(ev?.departments)
        ? ev.departments[0]
        : ev?.departments || deptRow;

      const isInstitutional =
        String(ev?.audience_scope || '').trim().toLowerCase() === 'campus-wide';
      const reqType = ev?.requirement_type || 'Optional';

      const effectivePoints =
        reqType === 'Optional'
          ? 0
          : ev?.fine_points !== null &&
              ev?.fine_points !== undefined &&
              Number.isFinite(Number(ev.fine_points))
            ? Number(ev.fine_points)
            : isInstitutional
              ? instDefaultPoints
              : deptDefaultPoints;

      const validRegs = (ev?.event_registrations ?? []).filter(
        (r) =>
          !['cancelled', 'payment rejected'].includes(
            String(r?.registration_status || '').trim().toLowerCase()
          )
      );
      const regStudentIds = new Set(
        validRegs.map((r) => String(r?.student_id ?? '')).filter(Boolean)
      );
      const attLogs = Array.isArray(ev?.attendance_logs)
        ? ev.attendance_logs
        : [];
      let preRegCheckedIn = 0;
      let walkInCheckedIn = 0;
      attLogs.forEach((a) => {
        const pType = String(a?.participant_type || '').trim().toLowerCase();
        if (pType.includes('walk')) {
          walkInCheckedIn += 1;
        } else {
          preRegCheckedIn += 1;
        }
      });

      return {
        event_id: ev.event_id,
        title: ev.title,
        description: ev.description ?? null,
        organizing_department_id: Number(ev.organizing_department_id),
        department_code: deptObj?.department_code ?? null,
        department_name: deptObj?.department_name ?? null,
        created_by_officer_id: Number(ev.created_by_officer_id),
        template_id: ev.template_id ?? null,
        audience_scope: ev.audience_scope,
        category: isInstitutional ? 'Institutional' : 'Departmental',
        max_registration_limit: ev.max_registration_limit ?? null,
        registration_deadline: ev.registration_deadline,
        event_status: ev.event_status,
        evaluation_unlocked: Boolean(ev.evaluation_unlocked),
        is_paid_event: Boolean(ev.is_paid_event),
        registration_fee: Number(ev.registration_fee ?? 0),
        banner_url: ev.banner_url ?? null,
        school_year: normSY(ev.school_year) || null,
        semester: ev.semester ?? null,
        modality: ev.modality,
        registration_status: ev.registration_status,
        requirement_type: reqType,
        required_year_level:
          ev.required_year_level !== null && ev.required_year_level !== undefined
            ? Number(ev.required_year_level)
            : null,
        fine_points:
          ev.fine_points !== null && ev.fine_points !== undefined
            ? Number(ev.fine_points)
            : null,
        effective_points: effectivePoints,
        letter_of_intent_url: ev.letter_of_intent_url ?? null,
        event_date: activeClearance?.event_date ?? null,
        start_time: activeClearance?.start_time ?? null,
        end_time: activeClearance?.end_time ?? null,
        clearance_status: activeClearance?.clearance_status ?? null,
        venue_id: activeClearance?.venue_id ?? null,
        venue_name: venueObj?.venue_name ?? null,
        metrics: {
          registered_count: regStudentIds.size || validRegs.length,
          attendance_count: attLogs.length,
          pre_registered_checked_in: preRegCheckedIn,
          walk_in_checked_in: walkInCheckedIn,
        },
        created_at: ev.created_at,
        updated_at: ev.updated_at ?? null,
      };
    });

  let masterlistEntries = [];
  if (
    formattedEvents.some((ev) =>
      ['Department Required', 'Year Level Required'].includes(
        ev.requirement_type
      )
    )
  ) {
    const { data: mlRows } = await dbClient
      .from('masterlist_entries')
      .select(
        `
        entry_id,
        dwcc_id_number,
        full_name,
        course_and_year,
        verification_status,
        masterlists!inner (
          masterlist_id,
          department_id,
          school_year,
          semester,
          is_active
        )
        `
      )
      .eq('masterlists.department_id', departmentId)
      .eq('masterlists.is_active', true);

    masterlistEntries = (mlRows ?? [])
      .filter((row) => {
        const mlMeta = Array.isArray(row?.masterlists)
          ? row.masterlists[0]
          : row?.masterlists;
        const mlSem = String(mlMeta?.semester || '').trim().toLowerCase();
        if (mlSem === 'summer') return false;
        if (schoolYear && schoolYear.toUpperCase() !== 'ALL') {
          const rowSY = normSY(mlMeta?.school_year);
          if (rowSY && rowSY !== schoolYear) return false;
        }
        if (semester && semester.toUpperCase() !== 'ALL') {
          if (mlSem && mlSem !== semester.toLowerCase()) return false;
        }
        return true;
      })
      .map((row) => {
        const mlMeta = Array.isArray(row?.masterlists)
          ? row.masterlists[0]
          : row?.masterlists;
        return {
          dwcc_id_number: row.dwcc_id_number,
          full_name: row.full_name ?? null,
          course_and_year: row.course_and_year,
          verification_status: row.verification_status,
          _semester: mlMeta?.semester ?? null,
        };
      });
  }

  const activeTermRow =
    (termRows ?? []).find((t) => Boolean(t?.is_active)) ||
    (termRows ?? [])[0] ||
    null;

  const resolvedSY =
    schoolYear ||
    normSY(profile?.school_year) ||
    normSY(activeTermRow?.school_year) ||
    null;

  return jsonResponse({
    data: {
      department: deptRow ?? null,
      events: formattedEvents,
      masterlist_entries: masterlistEntries,
      assignedSchoolYear: resolvedSY,
      activeSchoolYear: normSY(activeTermRow?.school_year) || resolvedSY,
      activeSemester: activeTermRow?.active_semester ?? null,
      settings: {
        departmental_event_points: deptDefaultPoints,
        institutional_event_points: instDefaultPoints,
        is_visible_to_students: Boolean(
          activeSettings?.is_visible_to_students
        ),
      },
      academicTerms: termRows ?? [],
    },
  });
}

if (action === 'getOfficerTermEvaluations') {
  if (!hasAllowedRole(profile, ['Department Officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile?.department_id ?? 0
  );
  if (!Number.isInteger(departmentId) || departmentId <= 0) {
    return jsonResponse(
      { error: 'Department ID is required to load term evaluations.' },
      400
    );
  }

  const normSY = (val = '') => {
    const cleaned =
      typeof normalizeSchoolYear === 'function'
        ? normalizeSchoolYear(val)
        : String(val || '').replace(/\s*[–—-]\s*/g, '-');
    return String(cleaned || '').trim();
  };

  const parseOptionsArray = (rawOptions) => {
    if (Array.isArray(rawOptions)) {
      return rawOptions.map((o) => String(o ?? '').trim()).filter(Boolean);
    }
    if (typeof rawOptions === 'string' && rawOptions.trim()) {
      try {
        const parsed = JSON.parse(rawOptions);
        if (Array.isArray(parsed)) {
          return parsed.map((o) => String(o ?? '').trim()).filter(Boolean);
        }
      } catch {
        return rawOptions
          .split(/\r?\n|,/)
          .map((o) => o.trim())
          .filter(Boolean);
      }
    }
    return [];
  };

  const parseAnswerChoices = (answerText = '', isCheckbox = false) => {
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

  const rawSY = String(
    payload?.schoolYear ??
      payload?.school_year ??
      profile?.school_year ??
      ''
  ).trim();
  const schoolYear = normSY(rawSY);
  const rawSem = String(payload?.semester ?? '').trim();
  const semester = rawSem.toLowerCase() === 'summer' ? '' : rawSem;
  const targetEventId = String(
    payload?.eventId ?? payload?.event_id ?? 'all'
  ).trim();

  let eventsQuery = dbClient
    .from('events')
    .select(
      `
      event_id,
      title,
      organizing_department_id,
      template_id,
      evaluation_unlocked,
      school_year,
      semester,
      evaluation_templates:template_id (
        template_id,
        template_name
      ),
      attendance_logs (
        attendance_id,
        student_id
      )
      `
    )
    .eq('organizing_department_id', departmentId)
    .order('created_at', { ascending: false });

  if (targetEventId && targetEventId.toLowerCase() !== 'all') {
    eventsQuery = eventsQuery.eq('event_id', targetEventId);
  }

  const { data: evRows, error: evErr } = await eventsQuery;
  if (evErr) {
    return jsonResponse(
      { error: evErr.message || 'Failed to load term evaluations.' },
      500
    );
  }

  const filteredEvents = (evRows ?? []).filter((ev) => {
    const evSem = String(ev?.semester || '').trim().toLowerCase();
    if (evSem === 'summer') return false;
    if (
      schoolYear &&
      schoolYear.toUpperCase() !== 'ALL' &&
      normSY(ev?.school_year) !== schoolYear
    ) {
      return false;
    }
    if (
      semester &&
      semester.toUpperCase() !== 'ALL' &&
      evSem !== semester.toLowerCase()
    ) {
      return false;
    }
    return true;
  });

  const eventIds = filteredEvents.map((e) => e.event_id);
  const templateIds = Array.from(
    new Set(filteredEvents.map((e) => e.template_id).filter(Boolean))
  );

  const [
    { data: questionRows, error: qErr },
    { data: responseRows, error: rErr },
  ] = await Promise.all([
    templateIds.length > 0
      ? dbClient
          .from('evaluation_questions')
          .select(
            'question_id, template_id, question_text, question_type, is_required, choice_mode, options'
          )
          .in('template_id', templateIds)
          .order('question_id', { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    eventIds.length > 0
      ? dbClient
          .from('evaluation_responses')
          .select(
            'response_id, event_id, student_id, question_id, answer_text, submitted_at'
          )
          .in('event_id', eventIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (qErr || rErr) {
    return jsonResponse(
      {
        error:
          qErr?.message ||
          rErr?.message ||
          'Failed to load evaluation questions or responses.',
      },
      500
    );
  }

  // Fetch respondent user records separately so RLS/join hints never drop evaluation_responses
  const respondentIds = Array.from(
    new Set((responseRows ?? []).map((r) => r.student_id).filter(Boolean))
  );

  const { data: userRows } =
    respondentIds.length > 0
      ? await dbClient
          .from('users')
          .select('user_id, dwcc_id_number, fullname')
          .in('user_id', respondentIds)
      : { data: [] };

  const usersById = new Map(
    (userRows ?? []).map((u) => [Number(u.user_id), u])
  );

  const questionsByTemplate = new Map();
  (questionRows ?? []).forEach((q) => {
    const tplKey = Number(q.template_id);
    const list = questionsByTemplate.get(tplKey) || [];
    list.push(q);
    questionsByTemplate.set(tplKey, list);
  });

  const responsesByEvent = new Map();
  const submissionMap = new Map();

  (responseRows ?? []).forEach((r) => {
    const evKey = String(r.event_id);
    const evList = responsesByEvent.get(evKey) || [];
    evList.push(r);
    responsesByEvent.set(evKey, evList);

    const subKey = `${evKey}::${r.student_id}`;
    const usrObj = usersById.get(Number(r.student_id));

    if (!submissionMap.has(subKey)) {
      submissionMap.set(subKey, {
        event_id: r.event_id,
        student_id: r.student_id,
        dwcc_id_number: usrObj?.dwcc_id_number ?? '—',
        student_name: usrObj?.fullname ?? `Student #${r.student_id}`,
        submitted_at: r.submitted_at ?? null,
        answers: {},
      });
    }
    const sub = submissionMap.get(subKey);
    if (
      r.submitted_at &&
      (!sub.submitted_at || new Date(r.submitted_at) > new Date(sub.submitted_at))
    ) {
      sub.submitted_at = r.submitted_at;
    }
    if (r.question_id != null) {
      sub.answers[String(r.question_id)] = r.answer_text ?? '';
    }
  });

  const formattedEvalEvents = filteredEvents.map((ev) => {
    const tplObj = Array.isArray(ev.evaluation_templates)
      ? ev.evaluation_templates[0]
      : ev.evaluation_templates;
    const evResponses = responsesByEvent.get(String(ev.event_id)) || [];
    const uniqueRespondents = new Set(
      evResponses.map((r) => String(r.student_id))
    ).size;
    const attendedCount = Array.isArray(ev.attendance_logs)
      ? ev.attendance_logs.length
      : 0;

    const rawQs = questionsByTemplate.get(Number(ev.template_id)) || [];

    const questions = rawQs.map((q) => {
      const qResps = evResponses.filter(
        (r) => String(r.question_id) === String(q.question_id)
      );
      const rawType = String(q.question_type || '').trim();
      const rawMode = String(q.choice_mode || '').trim().toLowerCase();
      const isCheckbox =
        rawType.toLowerCase().includes('checkbox') || rawMode === 'checkbox';
      const isChoice =
        rawType.toLowerCase().includes('multiple choice') ||
        rawType.toLowerCase().includes('radio') ||
        isCheckbox ||
        rawMode === 'radio';

      const normalizedType = isCheckbox
        ? 'Multiple Choice (Checkbox)'
        : isChoice
          ? 'Multiple Choice (Radio Button)'
          : rawType || 'Open Text';

      const parsedOptions = parseOptionsArray(q.options);
      let optionBreakdown = [];
      let topOption = null;
      let sampleResponse = null;

      if (isChoice) {
        const optionCounts = new Map(parsedOptions.map((opt) => [opt, 0]));
        qResps.forEach((r) => {
          const picked = parseAnswerChoices(r.answer_text, isCheckbox);
          picked.forEach((choice) => {
            optionCounts.set(choice, (optionCounts.get(choice) || 0) + 1);
          });
        });

        const totalBase = qResps.length;
        optionBreakdown = Array.from(optionCounts.entries())
          .map(([label, count]) => ({
            label,
            count,
            pct:
              totalBase > 0
                ? Math.min(100, Math.round((count / totalBase) * 100))
                : 0,
          }))
          .sort((a, b) => b.count - a.count);

        if (optionBreakdown[0] && optionBreakdown[0].count > 0) {
          topOption = optionBreakdown[0];
          sampleResponse = `${topOption.label} (${topOption.count}/${totalBase})`;
        }
      } else if (qResps.length > 0) {
        sampleResponse =
          qResps
            .map((r) => String(r.answer_text || '').trim())
            .find(Boolean) ?? null;
      }

      return {
        question_id: q.question_id,
        question_text: q.question_text,
        question_type: normalizedType,
        choice_mode: q.choice_mode ?? (isCheckbox ? 'checkbox' : isChoice ? 'radio' : null),
        options: parsedOptions.length > 0 ? parsedOptions : q.options ?? null,
        is_required: q.is_required,
        responses_count: qResps.length,
        option_breakdown: optionBreakdown,
        top_option: topOption,
        sample_response: sampleResponse,
      };
    });

    const leadingChoiceQuestion = questions.find((q) => q.top_option);

    return {
      event_id: ev.event_id,
      title: ev.title,
      school_year: normSY(ev.school_year) || null,
      semester: ev.semester ?? null,
      template_id: ev.template_id ?? null,
      template_name: tplObj?.template_name ?? 'No Template Linked',
      evaluation_unlocked: Boolean(ev.evaluation_unlocked),
      respondents_count: uniqueRespondents,
      responses_count: uniqueRespondents,
      response_rate_pct:
        attendedCount > 0
          ? Number(
              Math.min(100, (uniqueRespondents / attendedCount) * 100).toFixed(1)
            )
          : 0,
      top_choice_summary: leadingChoiceQuestion?.top_option ?? null,
      questions,
    };
  });

  const eventTitleMap = new Map(
    filteredEvents.map((e) => [String(e.event_id), e.title])
  );
  const formResponses = Array.from(submissionMap.values()).map((sub) => ({
    ...sub,
    event_title: eventTitleMap.get(String(sub.event_id)) ?? sub.event_id,
  }));

  return jsonResponse({
    data: {
      events: formattedEvalEvents,
      form_responses: formResponses,
    },
  });
}

if (action === 'getOfficerTermCertificates') {
  if (!hasAllowedRole(profile, ['Department Officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile?.department_id ?? 0
  );
  if (!Number.isInteger(departmentId) || departmentId <= 0) {
    return jsonResponse(
      { error: 'Department ID is required to load term certificates.' },
      400
    );
  }

  const normSY = (val = '') => {
    const cleaned =
      typeof normalizeSchoolYear === 'function'
        ? normalizeSchoolYear(val)
        : String(val || '').replace(/\s*[–—-]\s*/g, '-');
    return String(cleaned || '').trim();
  };

  const rawSY = String(
    payload?.schoolYear ??
      payload?.school_year ??
      profile?.school_year ??
      ''
  ).trim();
  const schoolYear = normSY(rawSY);
  const rawSem = String(payload?.semester ?? '').trim();
  const semester = rawSem.toLowerCase() === 'summer' ? '' : rawSem;

  const { data: evRows, error: evErr } = await dbClient
    .from('events')
    .select('event_id, school_year, semester')
    .eq('organizing_department_id', departmentId);

  if (evErr) {
    return jsonResponse(
      { error: evErr.message || 'Failed to load term certificates.' },
      500
    );
  }

  const matchingEventIds = (evRows ?? [])
    .filter((ev) => {
      const evSem = String(ev?.semester || '').trim().toLowerCase();
      if (evSem === 'summer') return false;
      if (
        schoolYear &&
        schoolYear.toUpperCase() !== 'ALL' &&
        normSY(ev?.school_year) !== schoolYear
      ) {
        return false;
      }
      if (
        semester &&
        semester.toUpperCase() !== 'ALL' &&
        evSem !== semester.toLowerCase()
      ) {
        return false;
      }
      return true;
    })
    .map((ev) => ev.event_id);

  if (matchingEventIds.length === 0) {
    return jsonResponse({ data: { certificates: [] } });
  }

  const { data: certRows, error: certErr } = await dbClient
    .from('issued_certificates')
    .select(
      'certificate_id, certificate_code, event_id, student_id, issued_student_fullname, pdf_file_path, email_dispatch_status, issued_at'
    )
    .in('event_id', matchingEventIds)
    .order('issued_at', { ascending: false });

  if (certErr) {
    return jsonResponse(
      { error: certErr.message || 'Failed to load term certificates.' },
      500
    );
  }

  return jsonResponse({
    data: {
      certificates: certRows ?? [],
    },
  });
}

  // ==========================================================
  // 5. Student Functions
  // ==========================================================

// Loads published + audience-eligible events AND all student registrations (including past events)
if (action === 'getStudentEventsAndRegistrations') {
  const studentId = profile?.user_id ?? user?.user_id;
  const studentDeptId = Number(profile?.department_id ?? 0);

  if (!studentId) {
    return jsonResponse(
      { error: 'Unauthorized: Valid student session required.' },
      401
    );
  }

  // 1. Check active academic year & semester
  const { data: activeAcademicYear, error: ayErr } = await dbClient
    .from('academic_years')
    .select('academic_year_id, school_year, active_semester, is_active')
    .eq('is_active', true)
    .order('academic_year_id', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (ayErr) {
    return jsonResponse({ error: ayErr.message }, 500);
  }

  const isVacation = !activeAcademicYear;

  // 2. Fetch student's course_and_year from masterlist_entries
  const dwccId = String(profile?.dwcc_id_number || '').trim();
  const masterlistPromise = dwccId
    ? dbClient
        .from('masterlist_entries')
        .select('course_and_year')
        .eq('dwcc_id_number', dwccId)
        .order('entry_id', { ascending: false })
        .limit(1)
        .maybeSingle()
    : Promise.resolve({ data: null, error: null });

  // 3. Fetch events only if an academic year & term is active;
  //    always fetch student's own historical registrations, attendance, evals & certificates
  const eventsPromise = isVacation
    ? Promise.resolve({ data: [], error: null })
    : dbClient
        .from('events')
        .select(`
          event_id,
          title,
          description,
          banner_url,
          modality,
          school_year,
          semester,
          organizing_department_id,
          audience_scope,
          requirement_type,
          required_year_level,
          fine_points,
          is_paid_event,
          registration_fee,
          max_registration_limit,
          registration_deadline,
          event_status,
          registration_status,
          evaluation_unlocked,
          created_at,
          departments:organizing_department_id (
            department_id,
            department_code,
            department_name
          ),
          facility_clearances (
            clearance_id,
            event_date,
            start_time,
            end_time,
            clearance_status,
            venues (
              venue_id,
              venue_name,
              is_active
            )
          ),
          event_registrations (
            registration_id,
            student_id,
            registration_status
          )
        `)
        .eq('event_status', 'Published')
        .eq('school_year', activeAcademicYear.school_year)
        .eq('semester', activeAcademicYear.active_semester)
        .order('created_at', { ascending: false });

  const [
    { data: publishedEventsData, error: pubErr },
    { data: departmentsData, error: deptErr },
    { data: allMyRegsData, error: regsErr },
    { data: myAttendanceData, error: attErr },
    { data: myEvalsData, error: evalErr },
    { data: myCertsData, error: certErr },
    { data: mlEntry },
  ] = await Promise.all([
    eventsPromise,
    dbClient
      .from('departments')
      .select('department_id, department_code, department_name')
      .order('department_name', { ascending: true }),
    dbClient
      .from('event_registrations')
      .select(`
        registration_id,
        event_id,
        student_id,
        registration_timestamp,
        registration_status,
        receipt_file_path,
        payment_reference_no,
        verified_by_officer_id,
        events (
          event_id,
          title,
          description,
          banner_url,
          modality,
          school_year,
          semester,
          organizing_department_id,
          audience_scope,
          requirement_type,
          required_year_level,
          fine_points,
          is_paid_event,
          registration_fee,
          max_registration_limit,
          registration_deadline,
          event_status,
          registration_status,
          evaluation_unlocked,
          departments:organizing_department_id (
            department_id,
            department_code,
            department_name
          ),
          facility_clearances (
            clearance_id,
            event_date,
            start_time,
            end_time,
            clearance_status,
            venues (
              venue_id,
              venue_name,
              is_active
            )
          )
        )
      `)
      .eq('student_id', studentId)
      .order('registration_timestamp', { ascending: false }),
    dbClient
      .from('attendance_logs')
      .select('attendance_id, event_id, participant_type, check_in_timestamp')
      .eq('student_id', studentId),
    dbClient
      .from('evaluation_responses')
      .select('event_id')
      .eq('student_id', studentId),
    dbClient
      .from('issued_certificates')
      .select(
        'certificate_id, event_id, certificate_code, pdf_file_path, issued_at'
      )
      .eq('student_id', studentId),
    masterlistPromise,
  ]);

  if (pubErr || deptErr || regsErr || attErr || evalErr || certErr) {
    return jsonResponse(
      {
        error:
          pubErr?.message ||
          deptErr?.message ||
          regsErr?.message ||
          attErr?.message ||
          evalErr?.message ||
          certErr?.message ||
          'Failed to load student events and registrations.',
      },
      500
    );
  }

  const studentCourseAndYear = mlEntry?.course_and_year ?? null;

  // Fallback query for active registration counts across published events
  // in case nested event_registrations is empty or filtered by RLS
  const publishedEventIds = (publishedEventsData || [])
    .map((ev) => String(ev.event_id || '').trim())
    .filter(Boolean);

  const activeCountByEventId = new Map();
  if (!isVacation && publishedEventIds.length > 0) {
    const { data: allEventRegs } = await dbClient
      .from('event_registrations')
      .select('event_id, student_id, registration_status')
      .in('event_id', publishedEventIds);

    (allEventRegs || []).forEach((r) => {
      const statusLower = String(r?.registration_status || '')
        .trim()
        .toLowerCase();
      if (statusLower === 'cancelled' || statusLower === 'payment rejected') {
        return;
      }
      const key = String(r.event_id);
      activeCountByEventId.set(key, (activeCountByEventId.get(key) || 0) + 1);
    });
  }

  const pickPrimaryClearance = (clearancesRaw) => {
    const list = Array.isArray(clearancesRaw)
      ? clearancesRaw
      : clearancesRaw
        ? [clearancesRaw]
        : [];
    return (
      list.find((c) => c.clearance_status === 'Approved') ||
      list.find((c) => c.clearance_status === 'Pending') ||
      list[0] ||
      null
    );
  };

  const attendanceByEventId = new Map(
    (myAttendanceData || []).map((a) => [String(a.event_id), a])
  );
  const evaluatedEventIds = new Set(
    (myEvalsData || []).map((e) => String(e.event_id))
  );
  const certByEventId = new Map(
    (myCertsData || []).map((c) => [String(c.event_id), c])
  );

  const eligiblePublishedEvents = isVacation
    ? []
    : (publishedEventsData || [])
        .filter((ev) => {
          const scope = String(ev.audience_scope || '').trim().toLowerCase();
          if (scope === 'department-only' || scope === 'department exclusive') {
            return (
              studentDeptId > 0 &&
              Number(ev.organizing_department_id) === studentDeptId
            );
          }
          return true;
        })
        .map((ev) => {
          const primaryFc = pickPrimaryClearance(ev.facility_clearances);
          const venueObj = Array.isArray(primaryFc?.venues)
            ? primaryFc.venues[0]
            : primaryFc?.venues || null;
          const deptObj = Array.isArray(ev.departments)
            ? ev.departments[0]
            : ev.departments || null;

          const nestedRegs = Array.isArray(ev.event_registrations)
            ? ev.event_registrations
            : [];
          const activeNestedRegs = nestedRegs.filter((r) => {
            const st = String(r?.registration_status || '').trim().toLowerCase();
            return st !== 'cancelled' && st !== 'payment rejected';
          });

          const myActiveReg =
            activeNestedRegs.find(
              (r) => Number(r.student_id) === Number(studentId)
            ) || null;

          const evKey = String(ev.event_id);
          const fallbackCount = activeCountByEventId.get(evKey);
          const activeRegCount =
            typeof fallbackCount === 'number'
              ? fallbackCount
              : activeNestedRegs.length;

          const maxCap = Number(ev.max_registration_limit ?? 0);
          const remainingSlots =
            maxCap > 0 ? Math.max(0, maxCap - activeRegCount) : null;

          return {
            event_id: ev.event_id,
            title: ev.title,
            description: ev.description || '',
            banner_url: ev.banner_url || null,
            modality: ev.modality || null,
            school_year: ev.school_year || null,
            semester: ev.semester || null,
            organizing_department_id: ev.organizing_department_id,
            departments: deptObj,
            department_code: deptObj?.department_code || 'DWCC',
            department_name: deptObj?.department_name || 'Campus-Wide',
            audience_scope: ev.audience_scope || 'Campus-Wide',
            requirement_type: ev.requirement_type || 'Optional',
            required_year_level: ev.required_year_level ?? null,
            fine_points: ev.fine_points ?? null,
            is_paid_event: Boolean(ev.is_paid_event),
            registration_fee: Number(ev.registration_fee ?? 0),
            max_registration_limit: maxCap > 0 ? maxCap : null,
            registered_count: activeRegCount,
            remaining_slots: remainingSlots,
            registration_deadline: ev.registration_deadline || null,
            event_status: ev.event_status,
            approval_status: ev.event_status,
            registration_status: ev.registration_status || 'Open',
            evaluation_unlocked: Boolean(ev.evaluation_unlocked),
            facility_clearances: ev.facility_clearances || [],
            event_registrations: nestedRegs,
            event_date: primaryFc?.event_date || null,
            start_time: primaryFc?.start_time || null,
            end_time: primaryFc?.end_time || null,
            clearance_status: primaryFc?.clearance_status || null,
            venue_name: venueObj?.venue_name || 'Campus Facility',
            my_registration: myActiveReg
              ? {
                  registration_id: myActiveReg.registration_id,
                  registration_status: myActiveReg.registration_status,
                }
              : null,
          };
        });

  const myRegistrations = (allMyRegsData || []).map((reg) => {
    const ev = Array.isArray(reg.events) ? reg.events[0] : reg.events || {};
    const primaryFc = pickPrimaryClearance(ev.facility_clearances);
    const venueObj = Array.isArray(primaryFc?.venues)
      ? primaryFc.venues[0]
      : primaryFc?.venues || null;
    const deptObj = Array.isArray(ev.departments)
      ? ev.departments[0]
      : ev.departments || null;

    const evKey = String(reg.event_id);
    const attendance = attendanceByEventId.get(evKey) || null;
    const certificate = certByEventId.get(evKey) || null;

    return {
      registration_id: reg.registration_id,
      event_id: reg.event_id,
      registration_timestamp: reg.registration_timestamp,
      registration_status: reg.registration_status,
      receipt_file_path: reg.receipt_file_path || null,
      payment_reference_no: reg.payment_reference_no || null,
      verified_by_officer_id: reg.verified_by_officer_id ?? null,
      event: {
        event_id: ev.event_id || reg.event_id,
        title: ev.title || reg.event_id,
        description: ev.description || '',
        banner_url: ev.banner_url || null,
        modality: ev.modality || null,
        school_year: ev.school_year || null,
        semester: ev.semester || null,
        organizing_department_id: ev.organizing_department_id ?? null,
        departments: deptObj,
        department_code: deptObj?.department_code || 'DWCC',
        department_name: deptObj?.department_name || 'Campus-Wide',
        audience_scope: ev.audience_scope || 'Campus-Wide',
        requirement_type: ev.requirement_type || 'Optional',
        required_year_level: ev.required_year_level ?? null,
        fine_points: ev.fine_points ?? null,
        is_paid_event: Boolean(ev.is_paid_event),
        registration_fee: Number(ev.registration_fee ?? 0),
        max_registration_limit: ev.max_registration_limit ?? null,
        registration_deadline: ev.registration_deadline || null,
        event_status: ev.event_status || 'Published',
        approval_status: ev.event_status || 'Published',
        registration_status: ev.registration_status || 'Open',
        evaluation_unlocked: Boolean(ev.evaluation_unlocked),
        facility_clearances: ev.facility_clearances || [],
        event_date: primaryFc?.event_date || null,
        start_time: primaryFc?.start_time || null,
        end_time: primaryFc?.end_time || null,
        venue_name: venueObj?.venue_name || 'Campus Facility',
      },
      attendance: attendance
        ? {
            attendance_id: attendance.attendance_id,
            participant_type: attendance.participant_type,
            check_in_timestamp: attendance.check_in_timestamp,
          }
        : null,
      has_evaluated: evaluatedEventIds.has(evKey),
      certificate: certificate
        ? {
            certificate_id: certificate.certificate_id,
            certificate_code: certificate.certificate_code,
            pdf_file_path: certificate.pdf_file_path || null,
            issued_at: certificate.issued_at,
          }
        : null,
    };
  });

  return jsonResponse({
    data: {
      is_vacation: isVacation,
      active_academic_year: activeAcademicYear ?? null,
      vacation_message: isVacation
        ? 'Academic Break / Vacation — There is currently no active academic year or term. Event listings and registrations will resume once the next term opens.'
        : null,
      course_and_year: studentCourseAndYear,
      events: eligiblePublishedEvents,
      registrations: myRegistrations,
      departments: departmentsData ?? [],
    },
  });
}

// Registers a student for a Published & audience-eligible event
if (action === 'registerForStudentEvent') {
  const studentId = profile?.user_id ?? user?.user_id;
  const studentDeptId = Number(profile?.department_id ?? 0);

  if (!studentId) {
    return jsonResponse(
      { error: 'Unauthorized: Valid student session required.' },
      401
    );
  }

  const eventId = String(
    payload?.eventId ?? payload?.event_id ?? ''
  ).trim();
  const paymentReferenceNo = String(
    payload?.paymentReferenceNo ?? payload?.payment_reference_no ?? ''
  ).trim();
  const receiptFilePath = String(
    payload?.receiptFilePath ?? payload?.receipt_file_path ?? ''
  ).trim();

  if (!eventId) {
    return jsonResponse({ error: 'Event ID is required.' }, 400);
  }

  const { data: evRow, error: evErr } = await dbClient
    .from('events')
    .select(`
      event_id,
      title,
      school_year,
      semester,
      organizing_department_id,
      audience_scope,
      requirement_type,
      required_year_level,
      is_paid_event,
      registration_fee,
      max_registration_limit,
      registration_deadline,
      event_status,
      registration_status,
      facility_clearances (
        clearance_id,
        event_date,
        start_time,
        end_time,
        clearance_status
      ),
      event_registrations (
        registration_id,
        student_id,
        registration_status
      )
    `)
    .eq('event_id', eventId)
    .maybeSingle();

  if (evErr) {
    return jsonResponse(
      { error: `Failed to verify event: ${evErr.message}` },
      500
    );
  }
  if (!evRow) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }

  if (String(evRow.event_status || '').trim() !== 'Published') {
    return jsonResponse(
      { error: 'Registration is only available for published events.' },
      400
    );
  }

  const currentRegStatus = String(evRow.registration_status || '').trim();
  if (currentRegStatus && currentRegStatus !== 'Open') {
    const statusMessage =
      currentRegStatus === 'Full'
        ? 'This event has reached its maximum participant capacity.'
        : currentRegStatus === 'Not Yet Open'
        ? 'Registration for this event has not opened yet.'
        : 'Registration for this event is currently closed.';

    return jsonResponse({ error: statusMessage }, 409);
  }

  if (
    String(evRow.audience_scope || '').trim() === 'Department-Only' &&
    (!studentDeptId ||
      Number(evRow.organizing_department_id) !== studentDeptId)
  ) {
    return jsonResponse(
      {
        error:
          'This event is exclusive to members of the organizing department.',
      },
      403
    );
  }

  // Enforce Year Level Required when configured on the event
  const requirementType = String(evRow.requirement_type || 'Optional').trim();
  const requiredYearLevel = Number(evRow.required_year_level || 0) || null;
  if (requirementType === 'Year Level Required' && requiredYearLevel) {
    let studentYear = extractYearLevelNumber(
      profile?.course_and_year ??
        profile?.program_year ??
        profile?.year_level ??
        profile?.yearLevel ??
        user?.course_and_year ??
        user?.program_year ??
        user?.year_level ??
        ''
    );

    if (!studentYear) {
      const dwccId = String(
        profile?.dwcc_id_number ?? user?.dwcc_id_number ?? ''
      ).trim();
      const fullname = String(
        profile?.fullname ?? user?.fullname ?? ''
      ).trim();
      const targetDeptId = Number(
        evRow.organizing_department_id || studentDeptId || 0
      );

      if (targetDeptId > 0 && (dwccId || fullname)) {
        const { data: mlHeaders } = await dbClient
          .from('masterlists')
          .select('masterlist_id')
          .eq('department_id', targetDeptId)
          .order('is_active', { ascending: false })
          .order('uploaded_at', { ascending: false })
          .limit(5);

        const mlIds = (mlHeaders || [])
          .map((m) => m.masterlist_id)
          .filter(Boolean);

        if (mlIds.length > 0) {
          let entryQuery = dbClient
            .from('masterlist_entries')
            .select('course_and_year, dwcc_id_number, full_name')
            .in('masterlist_id', mlIds);

          if (dwccId) {
            entryQuery = entryQuery.eq('dwcc_id_number', dwccId);
          } else {
            entryQuery = entryQuery.ilike('full_name', fullname);
          }

          const { data: matchedEntries } = await entryQuery.limit(1);
          const entry = matchedEntries?.[0] || null;
          if (entry?.course_and_year) {
            studentYear = extractYearLevelNumber(entry.course_and_year);
          }
        }
      }
    }

    if (studentYear && Number(studentYear) !== requiredYearLevel) {
      return jsonResponse(
        {
          error: `This event is required for Year ${requiredYearLevel} students only.`,
        },
        403
      );
    }
  }

  if (isRegistrationDeadlinePassed(evRow.registration_deadline)) {
    return jsonResponse(
      { error: 'The registration deadline for this event has passed.' },
      400
    );
  }

  // Query authoritative registrations for this event so seat counts are always fresh
  const { data: freshRegsData, error: freshRegsErr } = await dbClient
    .from('event_registrations')
    .select('registration_id, student_id, registration_status')
    .eq('event_id', eventId);

  if (freshRegsErr) {
    return jsonResponse(
      {
        error: `Failed to verify current registrations: ${freshRegsErr.message}`,
      },
      500
    );
  }

  const allRegs =
    Array.isArray(freshRegsData) && freshRegsData.length > 0
      ? freshRegsData
      : Array.isArray(evRow.event_registrations)
      ? evRow.event_registrations
      : [];

  const activeStatuses = new Set([
    'Registered',
    'Walk-In Pre-Added',
    'Pending Payment Verification',
  ]);

  const activeRegs = allRegs.filter((r) =>
    activeStatuses.has(String(r?.registration_status || '').trim())
  );

  const existingActiveReg = activeRegs.find(
    (r) => Number(r.student_id) === Number(studentId)
  );
  if (existingActiveReg) {
    return jsonResponse(
      { error: 'You are already registered for this event.' },
      409
    );
  }

  // Prevent registering for another event on the same date and overlapping time
  const toMinutes = (timeStr) => {
    if (!timeStr) return null;
    const match = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})/);
    if (!match) return null;
    const hours = Number(match[1]);
    const mins = Number(match[2]);
    if (
      !Number.isInteger(hours) ||
      !Number.isInteger(mins) ||
      hours < 0 ||
      hours > 23 ||
      mins < 0 ||
      mins > 59
    ) {
      return null;
    }
    return hours * 60 + mins;
  };

  const normalizeDateKey = (dateVal) => {
    if (!dateVal) return '';
    const match = String(dateVal).trim().match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : String(dateVal).trim();
  };

  const extractEventScheduleSlots = (eventObj) => {
    const clearances = Array.isArray(eventObj?.facility_clearances)
      ? [...eventObj.facility_clearances]
          .filter(
            (c) =>
              !['superseded', 'rejected'].includes(
                String(c?.clearance_status || '').trim().toLowerCase()
              )
          )
          .sort(
            (a, b) => Number(b?.clearance_id || 0) - Number(a?.clearance_id || 0)
          )
      : [];

    const activeClearances = clearances.filter(
      (c) => String(c?.clearance_status || '').trim().toLowerCase() === 'approved'
    );
    const chosenClearances =
      activeClearances.length > 0 ? activeClearances : clearances.slice(0, 1);

    return chosenClearances
      .map((c) => ({
        dateKey: normalizeDateKey(c?.event_date),
        startMin: toMinutes(c?.start_time),
        endMin: toMinutes(c?.end_time),
      }))
      .filter((s) => Boolean(s.dateKey));
  };

  const targetSlots = extractEventScheduleSlots(evRow);
  if (targetSlots.length > 0) {
    const { data: studentActiveRegs, error: studentRegsErr } = await dbClient
      .from('event_registrations')
      .select(`
        registration_id,
        event_id,
        registration_status,
        events!inner (
          event_id,
          title,
          event_status,
          facility_clearances (
            clearance_id,
            event_date,
            start_time,
            end_time,
            clearance_status
          )
        )
      `)
      .eq('student_id', studentId)
      .neq('event_id', eventId)
      .in('registration_status', [
        'Registered',
        'Walk-In Pre-Added',
        'Pending Payment Verification',
      ]);

    if (studentRegsErr) {
      return jsonResponse(
        {
          error: `Failed to check schedule conflicts: ${studentRegsErr.message}`,
        },
        500
      );
    }

    const conflictingReg = (studentActiveRegs || []).find((regRow) => {
      const otherEvent = Array.isArray(regRow?.events)
        ? regRow.events[0]
        : regRow?.events;
      if (!otherEvent) return false;

      const otherStatus = String(otherEvent?.event_status || '')
        .trim()
        .toLowerCase();
      if (otherStatus === 'cancelled') {
        return false;
      }

      const otherSlots = extractEventScheduleSlots(otherEvent);
      return targetSlots.some((tSlot) =>
        otherSlots.some((oSlot) => {
          if (!tSlot.dateKey || !oSlot.dateKey || tSlot.dateKey !== oSlot.dateKey) {
            return false;
          }

          const hasTargetRange =
            tSlot.startMin !== null &&
            tSlot.endMin !== null &&
            tSlot.endMin > tSlot.startMin;
          const hasOtherRange =
            oSlot.startMin !== null &&
            oSlot.endMin !== null &&
            oSlot.endMin > oSlot.startMin;

          if (hasTargetRange && hasOtherRange) {
            return tSlot.startMin < oSlot.endMin && tSlot.endMin > oSlot.startMin;
          }

          return true;
        })
      );
    });

    if (conflictingReg) {
      const conflictEvent = Array.isArray(conflictingReg.events)
        ? conflictingReg.events[0]
        : conflictingReg.events;
      const conflictSlots = extractEventScheduleSlots(conflictEvent);
      const conflictDate = conflictSlots[0]?.dateKey || targetSlots[0].dateKey;

      return jsonResponse(
        {
          error: `Schedule conflict: You are already registered for "${
            conflictEvent?.title || conflictingReg.event_id
          }" on ${conflictDate} with an overlapping time.`,
        },
        409
      );
    }
  }

  const maxCap = Number(evRow.max_registration_limit ?? 0);
  if (maxCap > 0 && activeRegs.length >= maxCap) {
    await dbClient
      .from('events')
      .update({ registration_status: 'Full' })
      .eq('event_id', eventId)
      .eq('event_status', 'Published');

    return jsonResponse(
      { error: 'This event has reached its maximum participant capacity.' },
      409
    );
  }

  const isPaid =
    Boolean(evRow.is_paid_event) || Number(evRow.registration_fee || 0) > 0;
  if (isPaid && (!paymentReferenceNo || !receiptFilePath)) {
    return jsonResponse(
      {
        error:
          'Payment reference number and proof of payment receipt are required for paid events.',
      },
      400
    );
  }

  const reusablePriorReg = allRegs.find(
    (r) =>
      Number(r.student_id) === Number(studentId) &&
      ['Cancelled', 'Payment Rejected'].includes(
        String(r?.registration_status || '').trim()
      )
  );

  if (isPaid && paymentReferenceNo) {
    let refQuery = dbClient
      .from('event_registrations')
      .select('registration_id')
      .ilike('payment_reference_no', paymentReferenceNo)
      .neq('registration_status', 'Payment Rejected');

    if (reusablePriorReg?.registration_id) {
      refQuery = refQuery.neq(
        'registration_id',
        reusablePriorReg.registration_id
      );
    }

    const { data: dupRefRows, error: refErr } = await refQuery.limit(1);
    if (refErr) {
      return jsonResponse(
        {
          error: `Failed to verify payment reference number: ${refErr.message}`,
        },
        500
      );
    }
    if (Array.isArray(dupRefRows) && dupRefRows.length > 0) {
      return jsonResponse(
        {
          error: `Invalid payment reference number "${paymentReferenceNo}".`,
        },
        409
      );
    }
  }

  const initialStatus = isPaid ? 'Pending Payment Verification' : 'Registered';
  const nowIso = new Date().toISOString();
  const isDuplicateRefErr = (err) =>
    err?.code === '23505' ||
    /duplicate key|unique constraint|payment_reference_no/i.test(
      err?.message || ''
    );

  let savedReg = null;
  if (reusablePriorReg?.registration_id) {
    const { data: updatedReg, error: updErr } = await dbClient
      .from('event_registrations')
      .update({
        registration_status: initialStatus,
        registration_timestamp: nowIso,
        payment_reference_no: isPaid ? paymentReferenceNo : null,
        receipt_file_path: isPaid ? receiptFilePath : null,
        verified_by_officer_id: null,
      })
      .eq('registration_id', reusablePriorReg.registration_id)
      .select()
      .single();

    if (updErr) {
      if (isDuplicateRefErr(updErr)) {
        return jsonResponse(
          {
            error: `Payment reference number "${paymentReferenceNo}" has already been used.`,
          },
          409
        );
      }
      return jsonResponse(
        { error: `Failed to re-register: ${updErr.message}` },
        500
      );
    }
    savedReg = updatedReg;
  } else {
    const { data: insertedReg, error: insErr } = await dbClient
      .from('event_registrations')
      .insert({
        event_id: eventId,
        student_id: studentId,
        registration_timestamp: nowIso,
        registration_status: initialStatus,
        payment_reference_no: isPaid ? paymentReferenceNo : null,
        receipt_file_path: isPaid ? receiptFilePath : null,
      })
      .select()
      .single();

    if (insErr) {
      if (isDuplicateRefErr(insErr)) {
        return jsonResponse(
          {
            error: `Payment reference number "${paymentReferenceNo}" has already been used.`,
          },
          409
        );
      }
      return jsonResponse(
        { error: `Failed to register for event: ${insErr.message}` },
        500
      );
    }
    savedReg = insertedReg;
  }

  // Recalculate active seat count after saving and mark event 'Full' if capacity is reached
  let updatedEventRegStatus = currentRegStatus || 'Open';
  let activeCountAfter = activeRegs.length + 1;
  let remainingSlotsAfter = maxCap > 0 ? Math.max(0, maxCap - activeCountAfter) : null;

  if (maxCap > 0) {
    const { count: exactActiveCount, error: countAfterErr } = await dbClient
      .from('event_registrations')
      .select('registration_id', { count: 'exact', head: true })
      .eq('event_id', eventId)
      .in('registration_status', [
        'Registered',
        'Walk-In Pre-Added',
        'Pending Payment Verification',
      ]);

    if (!countAfterErr && typeof exactActiveCount === 'number') {
      activeCountAfter = exactActiveCount;
      remainingSlotsAfter = Math.max(0, maxCap - activeCountAfter);
    }

    if (activeCountAfter >= maxCap) {
      const { error: fullUpdErr } = await dbClient
        .from('events')
        .update({ registration_status: 'Full' })
        .eq('event_id', eventId)
        .eq('event_status', 'Published');

      if (!fullUpdErr) {
        updatedEventRegStatus = 'Full';
      }
    }
  }

  const auditAction =
    `STUDENT_EVENT_REGISTERED|${eventId}|${initialStatus}|${evRow.title}`.slice(
      0,
      255
    );

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: Number(studentId),
    action_performed: auditAction,
    logged_at: nowIso,
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  return jsonResponse({
    data: {
      registration: savedReg,
      eventRegistrationStatus: updatedEventRegStatus,
      registeredCount: activeCountAfter,
      remainingSlots: remainingSlotsAfter,
    },
  });
}

if (action === 'uploadPaymentReceipt') {
  const actorUserId = Number(profile?.user_id ?? user?.user_id ?? 0);
  if (!actorUserId) {
    return jsonResponse(
      { error: 'Unauthorized: Valid session required.' },
      401
    );
  }

  const eventId = String(
    payload?.eventId ?? payload?.event_id ?? 'EVENT'
  ).replace(/[^a-zA-Z0-9_-]/g, '');
  const studentId = Number(
    payload?.studentId ?? payload?.student_id ?? actorUserId
  );
  const fileName = String(payload?.fileName || 'receipt.png').trim();
  const contentType = String(
    payload?.contentType || 'application/octet-stream'
  ).trim();
  const base64Data = String(payload?.base64Data || '').replace(/\s+/g, '');

  if (!base64Data) {
    return jsonResponse({ error: 'Receipt file payload is missing.' }, 400);
  }

  const allowedTypes = new Set([
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'application/pdf',
  ]);
  if (!allowedTypes.has(contentType.toLowerCase())) {
    return jsonResponse(
      { error: 'Only JPG, PNG, WEBP, or PDF receipts are allowed.' },
      400
    );
  }

  const rawExt = fileName.includes('.')
    ? fileName
        .split('.')
        .pop()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
    : 'png';
  const ext = rawExt || 'png';
  const filePath = `${eventId || 'EVENT'}/${studentId || actorUserId}_${Date.now()}.${ext}`;

  let bytes;
  try {
    const binaryStr = atob(base64Data);
    bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i += 1) {
      bytes[i] = binaryStr.charCodeAt(i);
    }
  } catch {
    return jsonResponse({ error: 'Invalid base64 receipt payload.' }, 400);
  }

  const MAX_RECEIPT_BYTES = 10 * 1024 * 1024; // 10 MB
  if (bytes.byteLength > MAX_RECEIPT_BYTES) {
    return jsonResponse(
      { error: 'Receipt file size exceeds the 10 MB upload limit.' },
      400
    );
  }

  const { error: uploadErr } = await dbClient.storage
    .from('payment-receipts')
    .upload(filePath, bytes, {
      contentType,
      cacheControl: '3600',
      upsert: true,
    });

  if (uploadErr) {
    return jsonResponse(
      { error: `Receipt upload failed: ${uploadErr.message}` },
      500
    );
  }

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: actorUserId,
    action_performed: `PAYMENT_RECEIPT_UPLOADED|${eventId || 'EVENT'}|${filePath}`.slice(
      0,
      255
    ),
    logged_at: new Date().toISOString(),
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  return jsonResponse({
    data: {
      filePath,
    },
  });
}

// Cancels a student's active registration before the event begins
if (action === 'cancelStudentRegistration') {
  const studentId = Number(profile?.user_id ?? user?.user_id ?? 0);
  if (!studentId) {
    return jsonResponse(
      { error: 'Unauthorized: Valid student session required.' },
      401
    );
  }

  const registrationId = Number(
    payload?.registrationId ?? payload?.registration_id ?? 0
  );
  if (!Number.isInteger(registrationId) || registrationId <= 0) {
    return jsonResponse({ error: 'Registration ID is required.' }, 400);
  }

  const { data: regRow, error: fetchErr } = await dbClient
    .from('event_registrations')
    .select(`
      registration_id,
      event_id,
      student_id,
      registration_status,
      events (
        event_id,
        title,
        max_registration_limit,
        registration_deadline,
        event_status,
        registration_status,
        evaluation_unlocked
      )
    `)
    .eq('registration_id', registrationId)
    .eq('student_id', studentId)
    .maybeSingle();

  if (fetchErr) {
    return jsonResponse(
      { error: `Failed to verify registration: ${fetchErr.message}` },
      500
    );
  }
  if (!regRow) {
    return jsonResponse({ error: 'Registration record not found.' }, 404);
  }

  if (
    String(regRow.registration_status || '').trim().toLowerCase() ===
    'cancelled'
  ) {
    return jsonResponse(
      { error: 'This registration is already cancelled.' },
      400
    );
  }

  const { data: attRow, error: attErr } = await dbClient
    .from('attendance_logs')
    .select('attendance_id')
    .eq('event_id', regRow.event_id)
    .eq('student_id', studentId)
    .maybeSingle();

  if (attErr) {
    return jsonResponse(
      { error: `Failed to verify attendance status: ${attErr.message}` },
      500
    );
  }

  if (attRow) {
    return jsonResponse(
      {
        error:
          'You have already checked in to this event and cannot cancel registration.',
      },
      400
    );
  }

  const { data: cancelledReg, error: cancelErr } = await dbClient
    .from('event_registrations')
    .update({ registration_status: 'Cancelled' })
    .eq('registration_id', registrationId)
    .eq('student_id', studentId)
    .select()
    .single();

  if (cancelErr) {
    return jsonResponse(
      { error: `Failed to cancel registration: ${cancelErr.message}` },
      500
    );
  }

  const evObj = Array.isArray(regRow.events)
    ? regRow.events[0]
    : regRow.events || null;

  const maxCap = Number(evObj?.max_registration_limit ?? 0);
  let activeCountAfter = 0;
  let remainingSlotsAfter = maxCap > 0 ? maxCap : null;
  let updatedEventRegStatus = evObj?.registration_status || null;

  const { count: exactActiveCount, error: countErr } = await dbClient
    .from('event_registrations')
    .select('registration_id', { count: 'exact', head: true })
    .eq('event_id', regRow.event_id)
    .in('registration_status', [
      'Registered',
      'Walk-In Pre-Added',
      'Pending Payment Verification',
    ]);

  if (!countErr && typeof exactActiveCount === 'number') {
    activeCountAfter = exactActiveCount;
    if (maxCap > 0) {
      remainingSlotsAfter = Math.max(0, maxCap - activeCountAfter);
    }
  }

  // If the event was marked 'Full' and a slot opened up before the deadline, reopen it
  const eventStatus = String(evObj?.event_status || '').trim();
  const currentRegStatus = String(evObj?.registration_status || '').trim();
  const deadlinePassed = isRegistrationDeadlinePassed(
    evObj?.registration_deadline
  );

  if (
    maxCap > 0 &&
    activeCountAfter < maxCap &&
    eventStatus === 'Published' &&
    currentRegStatus === 'Full' &&
    !deadlinePassed
  ) {
    const { error: reopenErr } = await dbClient
      .from('events')
      .update({ registration_status: 'Open' })
      .eq('event_id', regRow.event_id)
      .eq('event_status', 'Published');

    if (!reopenErr) {
      updatedEventRegStatus = 'Open';
    }
  }

  const auditAction =
    `STUDENT_REGISTRATION_CANCELLED|${regRow.event_id}|${
      evObj?.title || regRow.event_id
    }`.slice(0, 255);

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: studentId,
    action_performed: auditAction,
    logged_at: new Date().toISOString(),
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  return jsonResponse({
    data: {
      registration: cancelledReg,
      eventRegistrationStatus: updatedEventRegStatus,
      registeredCount: activeCountAfter,
      remainingSlots: remainingSlotsAfter,
    },
  });
}

// Loads student's eligible/completed events, evaluation questions, and submitted status
if (action === 'getStudentEvaluations') {
  const studentId = Number(profile?.user_id ?? user?.user_id ?? 0);
  if (!studentId) {
    return jsonResponse(
      { error: 'Unauthorized: Valid student session required.' },
      401
    );
  }

  const [
    { data: attendanceRows, error: attErr },
    { data: responseRows, error: respErr },
    { data: certRows, error: certErr },
  ] = await Promise.all([
    dbClient
      .from('attendance_logs')
      .select(
        'attendance_id, event_id, student_id, check_in_timestamp, participant_type, verified_by_officer_id'
      )
      .eq('student_id', studentId)
      .order('check_in_timestamp', { ascending: false }),
    dbClient
      .from('evaluation_responses')
      .select(
        'response_id, event_id, student_id, question_id, answer_text, submitted_at'
      )
      .eq('student_id', studentId),
    dbClient
      .from('issued_certificates')
      .select(
        'certificate_id, event_id, certificate_code, pdf_file_path, email_dispatch_status, issued_at'
      )
      .eq('student_id', studentId),
  ]);

  if (attErr || respErr || certErr) {
    return jsonResponse(
      {
        error:
          attErr?.message ||
          respErr?.message ||
          certErr?.message ||
          'Failed to load student evaluation records.',
      },
      500
    );
  }

  const attendedEventIds = Array.from(
    new Set((attendanceRows || []).map((a) => a.event_id).filter(Boolean))
  );

  if (attendedEventIds.length === 0) {
    return jsonResponse({ data: { evaluations: [] } });
  }

  const { data: eventsData, error: evErr } = await dbClient
    .from('events')
    .select(
      `
      event_id,
      title,
      description,
      school_year,
      semester,
      template_id,
      event_status,
      evaluation_unlocked,
      organizing_department_id,
      departments:organizing_department_id (
        department_id,
        department_code,
        department_name
      ),
      facility_clearances (
        clearance_id,
        event_date,
        start_time,
        end_time,
        clearance_status,
        venues ( venue_id, venue_name )
      )
      `
    )
    .in('event_id', attendedEventIds);

  if (evErr) {
    return jsonResponse(
      {
        error: `Failed to load attended events: ${evErr.message}`,
      },
      500
    );
  }

  const templateIds = Array.from(
    new Set(
      (eventsData || [])
        .map((ev) => ev?.template_id)
        .filter((id) => id !== null && id !== undefined && id !== '')
    )
  );

  let templatesData = [];
  let questionsData = [];

  if (templateIds.length > 0) {
    const [
      { data: tplRows, error: tplErr },
      { data: qRows, error: qErr },
    ] = await Promise.all([
      dbClient
        .from('evaluation_templates')
        .select('template_id, template_name, instructions')
        .in('template_id', templateIds),
      dbClient
        .from('evaluation_questions')
        .select(
          'question_id, template_id, question_text, question_type, is_required, choice_mode, options'
        )
        .in('template_id', templateIds)
        .order('question_id', { ascending: true }),
    ]);

    if (tplErr || qErr) {
      return jsonResponse(
        {
          error:
            tplErr?.message ||
            qErr?.message ||
            'Failed to load evaluation templates and questions.',
        },
        500
      );
    }

    templatesData = tplRows || [];
    questionsData = qRows || [];
  }

  const templateById = new Map();
  templatesData.forEach((tpl) => {
    templateById.set(String(tpl.template_id), tpl);
  });

  const questionsByTemplate = new Map();
  questionsData.forEach((q) => {
    const tKey = String(q.template_id);
    if (!questionsByTemplate.has(tKey)) {
      questionsByTemplate.set(tKey, []);
    }
    questionsByTemplate.get(tKey).push(q);
  });

  const attendanceByEvent = new Map();
  (attendanceRows || []).forEach((a) => {
    const eKey = String(a.event_id);
    if (!attendanceByEvent.has(eKey)) {
      attendanceByEvent.set(eKey, a);
    }
  });

  const responsesByEvent = new Map();
  (responseRows || []).forEach((r) => {
    const eKey = String(r.event_id);
    if (!responsesByEvent.has(eKey)) {
      responsesByEvent.set(eKey, []);
    }
    responsesByEvent.get(eKey).push(r);
  });

  const certByEvent = new Map();
  (certRows || []).forEach((c) => {
    const eKey = String(c.event_id);
    if (!certByEvent.has(eKey)) {
      certByEvent.set(eKey, c);
    }
  });

  const evaluations = (eventsData || [])
    .map((ev) => {
      const eKey = String(ev.event_id);
      const att = attendanceByEvent.get(eKey) || null;
      const tpl = ev?.template_id
        ? templateById.get(String(ev.template_id)) || null
        : null;
      const questions = tpl
        ? questionsByTemplate.get(String(tpl.template_id)) || []
        : [];
      const existingResponses = responsesByEvent.get(eKey) || [];
      const cert = certByEvent.get(eKey) || null;

      const clearances = Array.isArray(ev.facility_clearances)
        ? ev.facility_clearances
        : ev.facility_clearances
          ? [ev.facility_clearances]
          : [];
      const primaryFc =
        clearances.find((c) => c.clearance_status === 'Approved') ||
        clearances[0] ||
        null;
      const venueObj = Array.isArray(primaryFc?.venues)
        ? primaryFc.venues[0]
        : primaryFc?.venues || null;
      const deptObj = Array.isArray(ev.departments)
        ? ev.departments[0]
        : ev.departments || null;

      const hasSubmitted = existingResponses.length > 0;
      const isUnlocked = Boolean(ev.evaluation_unlocked);

      let submittedAt = null;
      existingResponses.forEach((r) => {
        if (
          r.submitted_at &&
          (!submittedAt || new Date(r.submitted_at) > new Date(submittedAt))
        ) {
          submittedAt = r.submitted_at;
        }
      });

      let evalStatus = 'Awaiting Event Completion';
      if (hasSubmitted) {
        evalStatus = 'Submitted';
      } else if (isUnlocked) {
        evalStatus = 'Pending Evaluation';
      }

      return {
        event_id: ev.event_id,
        title: ev.title,
        description: ev.description || '',
        school_year: ev.school_year || '',
        semester: ev.semester || '',
        event_status: ev.event_status || '',
        approval_status: ev.event_status || '',
        evaluation_unlocked: isUnlocked,
        department_code: deptObj?.department_code || 'DWCC',
        department_name:
          deptObj?.department_name || 'Divine Word College of Calapan',
        event_date: primaryFc?.event_date || null,
        start_time: primaryFc?.start_time || null,
        end_time: primaryFc?.end_time || null,
        venue_name: venueObj?.venue_name || 'Campus Facility',
        check_in_timestamp: att?.check_in_timestamp || null,
        participant_type: att?.participant_type || 'Attendee',
        template_id: tpl?.template_id || ev?.template_id || null,
        template_title: tpl?.template_name || `${ev.title} Evaluation`,
        template_instructions: tpl?.instructions || '',
        questions,
        has_submitted: hasSubmitted,
        submitted_at: submittedAt,
        existing_responses: existingResponses,
        eval_status: evalStatus,
        certificate: cert || null,
      };
    })
    .sort((a, b) => {
      const rank = (item) =>
        item.eval_status === 'Pending Evaluation'
          ? 0
          : item.eval_status === 'Submitted'
            ? 1
            : 2;
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      return (
        new Date(b.check_in_timestamp || 0).getTime() -
        new Date(a.check_in_timestamp || 0).getTime()
      );
    });

  return jsonResponse({ data: { evaluations } });
}

if (action === 'getEvaluationQuestions') {
  const actorUserId = Number(profile?.user_id ?? user?.user_id ?? 0);
  if (!actorUserId) {
    return jsonResponse(
      { error: 'Unauthorized: Valid session required.' },
      401
    );
  }

  const eventId = String(
    payload?.eventId ?? payload?.event_id ?? ''
  ).trim();
  const rawTemplateId = payload?.templateId ?? payload?.template_id ?? null;
  let templateId =
    rawTemplateId !== null &&
    rawTemplateId !== undefined &&
    String(rawTemplateId).trim() !== ''
      ? Number(rawTemplateId)
      : null;

  if (!eventId && (!templateId || Number.isNaN(templateId))) {
    return jsonResponse(
      { error: 'Event ID or Template ID is required.' },
      400
    );
  }

  let eventMeta = null;

  if (eventId) {
    const { data: evRow, error: evErr } = await dbClient
      .from('events')
      .select(
        'event_id, title, template_id, evaluation_unlocked, event_status, organizing_department_id'
      )
      .eq('event_id', eventId)
      .maybeSingle();

    if (evErr) {
      return jsonResponse(
        { error: `Failed to verify event: ${evErr.message}` },
        500
      );
    }

    if (!evRow) {
      return jsonResponse({ error: 'Event not found.' }, 404);
    }

    eventMeta = evRow;

    if (!templateId && evRow.template_id) {
      templateId = Number(evRow.template_id);
    }
  }

  if (!templateId || Number.isNaN(templateId)) {
    return jsonResponse({
      data: {
        template: null,
        questions: [],
        existing_responses: [],
        evaluation_unlocked: Boolean(eventMeta?.evaluation_unlocked),
      },
    });
  }

  const [{ data: tplRow, error: tplErr }, { data: qRows, error: qErr }] =
    await Promise.all([
      dbClient
        .from('evaluation_templates')
        .select(
          'template_id, template_name, instructions, department_id, created_by_officer_id'
        )
        .eq('template_id', templateId)
        .maybeSingle(),
      dbClient
        .from('evaluation_questions')
        .select(
          'question_id, template_id, question_text, question_type, is_required, choice_mode, options'
        )
        .eq('template_id', templateId)
        .order('question_id', { ascending: true }),
    ]);

  if (tplErr || qErr) {
    return jsonResponse(
      {
        error:
          tplErr?.message ||
          qErr?.message ||
          'Failed to load evaluation questions.',
      },
      500
    );
  }

  if (!tplRow) {
    return jsonResponse(
      { error: 'Evaluation template not found.' },
      404
    );
  }

  let existingResponses = [];
  if (eventId) {
    const { data: respRows, error: respErr } = await dbClient
      .from('evaluation_responses')
      .select('response_id, question_id, answer_text, submitted_at')
      .eq('event_id', eventId)
      .eq('student_id', actorUserId)
      .order('question_id', { ascending: true });

    if (respErr) {
      return jsonResponse(
        { error: `Failed to load existing responses: ${respErr.message}` },
        500
      );
    }

    existingResponses = respRows || [];
  }

  const normalizedQuestions = (qRows || []).map((q) => {
    let parsedOptions = q.options ?? null;
    if (typeof parsedOptions === 'string') {
      try {
        parsedOptions = JSON.parse(parsedOptions);
      } catch {
        parsedOptions = [];
      }
    }

    return {
      question_id: q.question_id,
      template_id: q.template_id,
      question_text: q.question_text,
      question_type: q.question_type,
      is_required: Boolean(q.is_required),
      choice_mode: q.choice_mode || 'radio',
      options: parsedOptions,
    };
  });

  return jsonResponse({
    data: {
      template: tplRow,
      questions: normalizedQuestions,
      existing_responses: existingResponses,
      evaluation_unlocked: Boolean(eventMeta?.evaluation_unlocked),
    },
  });
}

if (action === 'submitEvaluationResponses') {
  if (!dbClient) {
    return jsonResponse({ error: 'Database client not configured.' }, 500);
  }

  const studentId = Number(
    payload?.studentId ??
      payload?.student_id ??
      profile?.user_id ??
      user?.user_id ??
      0
  );
  if (!studentId) {
    return jsonResponse(
      { error: 'Unauthorized: Valid student session required.' },
      401
    );
  }

  const eventId = String(
    payload?.eventId ?? payload?.event_id ?? ''
  ).trim();
  const rawAnswers = Array.isArray(payload?.responses)
    ? payload.responses
    : Array.isArray(payload?.answers)
      ? payload.answers
      : [];

  if (!eventId) {
    return jsonResponse({ error: 'Event ID is required.' }, 400);
  }
  if (rawAnswers.length === 0) {
    return jsonResponse(
      { error: 'Please provide evaluation answers before submitting.' },
      400
    );
  }

  const { data: evRow, error: evErr } = await dbClient
    .from('events')
    .select('event_id, title, event_status, evaluation_unlocked')
    .eq('event_id', eventId)
    .maybeSingle();

  if (evErr) {
    return jsonResponse(
      { error: `Failed to verify event: ${evErr.message}` },
      500
    );
  }
  if (!evRow) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }

  const statusLower = String(evRow.event_status || '')
    .trim()
    .toLowerCase();
  const isEvalOpen =
    Boolean(evRow.evaluation_unlocked) || statusLower === 'completed';
  if (!isEvalOpen) {
    return jsonResponse(
      { error: 'Evaluation is not currently open for this event.' },
      400
    );
  }

  const { data: attRows, error: attErr } = await dbClient
    .from('attendance_logs')
    .select('attendance_id')
    .eq('event_id', eventId)
    .eq('student_id', studentId)
    .limit(1);

  if (attErr) {
    return jsonResponse(
      { error: `Failed to verify event attendance: ${attErr.message}` },
      500
    );
  }
  if (!attRows || attRows.length === 0) {
    return jsonResponse(
      {
        error:
          'Only checked-in attendees can submit the post-event evaluation.',
      },
      403
    );
  }

  const { data: existingEvals, error: dupEvalErr } = await dbClient
    .from('evaluation_responses')
    .select('response_id')
    .eq('event_id', eventId)
    .eq('student_id', studentId)
    .limit(1);

  if (dupEvalErr) {
    return jsonResponse(
      {
        error: `Failed to check existing evaluation responses: ${dupEvalErr.message}`,
      },
      500
    );
  }

  if (existingEvals && existingEvals.length > 0) {
    return jsonResponse({
      data: {
        submitted: true,
        alreadySubmitted: true,
        eventId,
        responsesCount: 0,
      },
    });
  }

  const submittedAtIso = new Date().toISOString();
  const responseRows = rawAnswers
    .map((ans) => {
      const rawQId = ans?.question_id ?? ans?.questionId ?? null;
      const questionId = Number(rawQId);
      const answerVal =
        ans?.answer_text ??
        ans?.answerText ??
        ans?.answer ??
        ans?.rating ??
        ans?.value ??
        '';
      const cleanAnswer = String(answerVal ?? '').trim();
      if (!Number.isInteger(questionId) || questionId <= 0 || !cleanAnswer) {
        return null;
      }

      return {
        event_id: eventId,
        student_id: studentId,
        question_id: questionId,
        answer_text: cleanAnswer,
        submitted_at: submittedAtIso,
      };
    })
    .filter(Boolean);

  if (responseRows.length === 0) {
    return jsonResponse(
      {
        error:
          'Valid question IDs and non-empty evaluation answers are required.',
      },
      400
    );
  }

  const { data: insertedResponses, error: insEvalErr } = await dbClient
    .from('evaluation_responses')
    .insert(responseRows)
    .select();

  if (insEvalErr) {
    return jsonResponse(
      { error: `Failed to save evaluation responses: ${insEvalErr.message}` },
      500
    );
  }

  const auditAction =
    `EVALUATION_SUBMITTED|${eventId}|STUDENT_${studentId}|${
      insertedResponses?.length || responseRows.length
    }_ANSWERS`.slice(0, 255);

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: studentId,
    action_performed: auditAction,
    logged_at: submittedAtIso,
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  return jsonResponse({
    data: {
      submitted: true,
      alreadySubmitted: false,
      eventId,
      responsesCount: insertedResponses?.length ?? responseRows.length,
    },
  });
}

if (action === 'submitStudentEvaluation') {
  if (!dbClient) {
    return jsonResponse({ error: 'Database client not configured.' }, 500);
  }

  const studentId = Number(
    payload?.studentId ??
      payload?.student_id ??
      profile?.user_id ??
      user?.user_id ??
      0
  );
  if (!studentId) {
    return jsonResponse(
      { error: 'Unauthorized: Valid student session required.' },
      401
    );
  }

  const eventId = String(
    payload?.eventId ?? payload?.event_id ?? ''
  ).trim();
  const rawAnswers = Array.isArray(payload?.answers)
    ? payload.answers
    : Array.isArray(payload?.responses)
      ? payload.responses
      : [];
  const skipCertificate = Boolean(payload?.skipCertificate);

  if (!eventId) {
    return jsonResponse({ error: 'Event ID is required.' }, 400);
  }

  const { data: evRow, error: evErr } = await dbClient
    .from('events')
    .select(
      'event_id, title, event_status, evaluation_unlocked, template_id'
    )
    .eq('event_id', eventId)
    .maybeSingle();

  if (evErr) {
    return jsonResponse(
      { error: `Failed to verify event: ${evErr.message}` },
      500
    );
  }
  if (!evRow) {
    return jsonResponse({ error: 'Event not found.' }, 404);
  }

  const statusLower = String(evRow.event_status || '')
    .trim()
    .toLowerCase();
  const isEvalOpen =
    Boolean(evRow.evaluation_unlocked) || statusLower === 'completed';
  if (!isEvalOpen) {
    return jsonResponse(
      { error: 'Evaluation is not currently open for this event.' },
      400
    );
  }

  const { data: attRows, error: attErr } = await dbClient
    .from('attendance_logs')
    .select('attendance_id')
    .eq('event_id', eventId)
    .eq('student_id', studentId)
    .limit(1);

  if (attErr) {
    return jsonResponse(
      { error: `Failed to verify event attendance: ${attErr.message}` },
      500
    );
  }
  if (!attRows || attRows.length === 0) {
    return jsonResponse(
      {
        error:
          'Only checked-in attendees can submit the post-event evaluation.',
      },
      403
    );
  }

  const submittedAtIso = new Date().toISOString();
  const responseRows = rawAnswers
    .map((ans) => {
      const questionId = Number(ans?.question_id ?? ans?.questionId ?? 0);
      const rawVal =
        ans?.answer_text ??
        ans?.answerText ??
        ans?.answer ??
        ans?.value ??
        '';
      const cleanAnswer = Array.isArray(rawVal)
        ? rawVal
            .map((v) => String(v ?? '').trim())
            .filter(Boolean)
            .join(', ')
        : String(rawVal ?? '').trim();

      if (!Number.isInteger(questionId) || questionId <= 0 || !cleanAnswer) {
        return null;
      }

      return {
        event_id: eventId,
        student_id: studentId,
        question_id: questionId,
        answer_text: cleanAnswer,
        submitted_at: submittedAtIso,
      };
    })
    .filter(Boolean);

  const { data: existingEvals, error: existingEvalErr } = await dbClient
    .from('evaluation_responses')
    .select('response_id, question_id, answer_text, submitted_at')
    .eq('event_id', eventId)
    .eq('student_id', studentId);

  if (existingEvalErr) {
    return jsonResponse(
      {
        error: `Failed to check existing evaluation responses: ${existingEvalErr.message}`,
      },
      500
    );
  }

  let savedResponses = existingEvals || [];
  const alreadySubmitted = savedResponses.length > 0;

  if (!alreadySubmitted) {
    if (responseRows.length === 0) {
      return jsonResponse(
        {
          error:
            'Please provide at least one valid evaluation answer before submitting.',
        },
        400
      );
    }

    const { data: insertedRows, error: insEvalErr } = await dbClient
      .from('evaluation_responses')
      .insert(responseRows)
      .select();

    if (insEvalErr) {
      return jsonResponse(
        {
          error: `Failed to save evaluation responses: ${insEvalErr.message}`,
        },
        500
      );
    }
    savedResponses = insertedRows || [];
  }

  let certificateRecord = null;
  if (!skipCertificate) {
    const { data: existingCert, error: certLookupErr } = await dbClient
      .from('issued_certificates')
      .select(
        'certificate_id, certificate_code, event_id, student_id, issued_student_fullname, pdf_file_path, email_dispatch_status, issued_at'
      )
      .eq('event_id', eventId)
      .eq('student_id', studentId)
      .order('certificate_id', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (certLookupErr) {
      return jsonResponse(
        { error: `Failed to check issued certificate: ${certLookupErr.message}` },
        500
      );
    }

    if (existingCert) {
      certificateRecord = existingCert;
    } else {
      const studentFullName =
        String(
          payload?.studentFullName ??
            payload?.student_fullname ??
            profile?.fullname ??
            user?.fullname ??
            'DWCC Student'
        ).trim() || 'DWCC Student';

      const providedCode = String(
        payload?.certificateCode ?? payload?.certificate_code ?? ''
      ).trim();
      const generatedCode =
        providedCode ||
        `CERT-${String(eventId).replace(/[^A-Za-z0-9]/g, '').slice(0, 10).toUpperCase()}-${studentId}-${Date.now().toString(36).toUpperCase()}`;

      const pdfFilePath =
        String(
          payload?.pdfFilePath ?? payload?.pdf_file_path ?? ''
        ).trim() || `${eventId}/${studentId}_${generatedCode}.pdf`;

      const { data: insertedCert, error: insCertErr } = await dbClient
        .from('issued_certificates')
        .insert({
          certificate_code: generatedCode,
          event_id: eventId,
          student_id: studentId,
          issued_student_fullname: studentFullName,
          pdf_file_path: pdfFilePath,
          email_dispatch_status: 'Pending',
          issued_at: submittedAtIso,
        })
        .select()
        .single();

      if (insCertErr) {
        return jsonResponse(
          {
            error: `Failed to issue certificate record: ${insCertErr.message}`,
          },
          500
        );
      }
      certificateRecord = insertedCert;
    }
  }

  const auditAction =
    `STUDENT_EVALUATION_SUBMITTED|${eventId}|STUDENT_${studentId}|${savedResponses.length}_ANSWERS`.slice(
      0,
      255
    );

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: studentId,
    action_performed: auditAction,
    logged_at: submittedAtIso,
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  return jsonResponse({
    data: {
      submitted: true,
      alreadySubmitted,
      certificateSkipped: skipCertificate,
      eventId,
      responsesCount: savedResponses.length,
      certificate: certificateRecord,
    },
  });
}

  if (action === 'getCertificateTemplateForEvent') {
    if (!dbClient) {
      return jsonResponse({ error: 'Database client not configured.' }, 500);
    }

    const eventId = String(
      payload?.eventId ?? payload?.event_id ?? ''
    ).trim();
    const studentId = Number(
      payload?.studentId ??
      payload?.student_id ??
      profile?.user_id ??
      user?.user_id ??
      0
    );

    if (!eventId) {
      return jsonResponse({ error: 'Event ID is required.' }, 400);
    }

    const certPromise =
      Number.isInteger(studentId) && studentId > 0
        ? dbClient
          .from('issued_certificates')
          .select(
            'certificate_id, certificate_code, pdf_file_path, email_dispatch_status, issued_student_fullname, issued_at'
          )
          .eq('event_id', eventId)
          .eq('student_id', studentId)
          .order('certificate_id', { ascending: false })
          .limit(1)
          .maybeSingle()
        : Promise.resolve({ data: null, error: null });

    const tplPromise = dbClient
      .from('certificate_templates')
      .select(
        'cert_template_id, event_id, template_file_path, placeholder_positions_json, delivery_message'
      )
      .eq('event_id', eventId)
      .order('cert_template_id', { ascending: false })
      .limit(1)
      .maybeSingle();

    const [
      { data: certRow, error: certErr },
      { data: templateRow, error: tplErr },
    ] = await Promise.all([certPromise, tplPromise]);

    if (certErr) {
      return jsonResponse(
        { error: `Failed to check existing certificate: ${certErr.message}` },
        500
      );
    }
    if (tplErr) {
      return jsonResponse(
        { error: `Failed to load certificate template: ${tplErr.message}` },
        500
      );
    }

    let templateImageUrl = '';
    const tplPath = String(templateRow?.template_file_path || '').trim();
    if (tplPath) {
      if (/^https?:\/\//i.test(tplPath)) {
        templateImageUrl = tplPath;
      } else {
        for (const bucket of [
          'certificate-templates',
          'event-banners',
          'issued-certificates',
        ]) {
          const cleanPath = tplPath.replace(
            new RegExp(`^${bucket}/+`, 'i'),
            ''
          );
          const { data: signed } = await dbClient.storage
            .from(bucket)
            .createSignedUrl(cleanPath, 60 * 60);
          if (signed?.signedUrl) {
            templateImageUrl = signed.signedUrl;
            break;
          }
        }
      }
    }

    return jsonResponse({
      data: {
        existingCertificate: certRow || null,
        template: templateRow || null,
        templateImageUrl,
      },
    });
  }

  if (action === 'saveIssuedCertificateRecord') {
    if (!dbClient) {
      return jsonResponse({ error: 'Database client not configured.' }, 500);
    }

    const eventId = String(
      payload?.eventId ?? payload?.event_id ?? ''
    ).trim();
    const studentId = Number(
      payload?.studentId ??
      payload?.student_id ??
      profile?.user_id ??
      user?.user_id ??
      0
    );
    const certificateCode = String(
      payload?.certificate_code ?? payload?.certificateCode ?? ''
    ).trim();
    const issuedStudentFullname = String(
      payload?.issued_student_fullname ??
      payload?.studentFullName ??
      profile?.fullname ??
      'DWCC Student'
    )
      .trim()
      .slice(0, 150);
    const pdfBase64 = String(
      payload?.pdf_base64 ?? payload?.pdfBase64 ?? ''
    ).trim();

    if (
      !eventId ||
      !Number.isInteger(studentId) ||
      studentId <= 0 ||
      !certificateCode ||
      !pdfBase64
    ) {
      return jsonResponse(
        {
          error:
            'eventId, studentId, certificate_code, and pdf_base64 are required.',
        },
        400
      );
    }

    const safeEventSlug =
      eventId.replace(/[^a-zA-Z0-9_-]/g, '') || 'EVENT';
    const safeCodeSlug =
      certificateCode.replace(/[^a-zA-Z0-9_-]/g, '') || 'CERT';
    const storagePath = `issued/${safeEventSlug}/${studentId}-${safeCodeSlug}.pdf`;

    const cleanBase64 = pdfBase64
      .replace(/^data:[^;]+;base64,/i, '')
      .replace(/\s+/g, '')
      .trim();

    let bytes;
    try {
      const binaryStr = atob(cleanBase64);
      bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i += 1) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
    } catch {
      return jsonResponse({ error: 'Invalid base64 PDF payload.' }, 400);
    }

    let downloadUrl = '';
    const { error: uploadErr } = await dbClient.storage
      .from('issued-certificates')
      .upload(storagePath, bytes, {
        contentType: 'application/pdf',
        cacheControl: '3600',
        upsert: true,
      });

    if (!uploadErr) {
      const { data: signed } = await dbClient.storage
        .from('issued-certificates')
        .createSignedUrl(storagePath, 60 * 60 * 24 * 7);
      downloadUrl = signed?.signedUrl || '';
    } else {
      const { error: fallbackErr } = await dbClient.storage
        .from('event-banners')
        .upload(storagePath, bytes, {
          contentType: 'application/pdf',
          cacheControl: '3600',
          upsert: true,
        });
      if (fallbackErr) {
        return jsonResponse(
          {
            error: `Failed to upload certificate PDF: ${uploadErr.message || fallbackErr.message
              }`,
          },
          500
        );
      }
      const { data: pub } = dbClient.storage
        .from('event-banners')
        .getPublicUrl(storagePath);
      downloadUrl = pub?.publicUrl || '';
    }

    const issuedAtIso = new Date().toISOString();
    const { data: insertedCert, error: insertErr } = await dbClient
      .from('issued_certificates')
      .upsert(
        {
          certificate_code: certificateCode.slice(0, 100),
          event_id: eventId,
          student_id: studentId,
          issued_student_fullname: issuedStudentFullname || 'DWCC Student',
          pdf_file_path: storagePath.slice(0, 255),
          email_dispatch_status: 'Pending',
          issued_at: issuedAtIso,
        },
        { onConflict: 'event_id,student_id' }
      )
      .select(
        'certificate_id, certificate_code, event_id, student_id, issued_student_fullname, pdf_file_path, email_dispatch_status, issued_at'
      )
      .single();

    if (insertErr) {
      return jsonResponse(
        { error: `Failed to save issued certificate: ${insertErr.message}` },
        500
      );
    }

    const actorUserId = Number.isInteger(Number(profile?.user_id ?? user?.user_id))
      ? Number(profile?.user_id ?? user?.user_id)
      : studentId;
    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: actorUserId,
      action_performed:
        `CERTIFICATE_RECORD_SAVED|${eventId}|${studentId}|${certificateCode}`.slice(
          0,
          255
        ),
      logged_at: issuedAtIso,
    });

    if (auditErr) {
      console.warn('Audit log insert skipped/failed:', auditErr.message);
    }

    return jsonResponse({
      data: {
        certificate: insertedCert,
        pdf_file_path: storagePath,
        downloadUrl,
      },
    });
  }

if (
  action === 'issueOrResendEventCertificate' ||
  action === 'dispatchCertificateEmail'
) {
  if (!dbClient) {
    return jsonResponse({ error: 'Database client not configured.' }, 500);
  }

  const studentId = Number(
    payload?.studentId ??
      payload?.student_id ??
      profile?.user_id ??
      user?.user_id ??
      0
  );
  const eventId = String(
    payload?.eventId ?? payload?.event_id ?? ''
  ).trim();

  if (!Number.isInteger(studentId) || studentId <= 0 || !eventId) {
    return jsonResponse(
      { error: 'studentId and eventId are required.' },
      400
    );
  }

  const isSelf = Number(profile?.user_id ?? user?.user_id) === studentId;
  const isStaff = hasAllowedRole(profile, [
    'officer',
    'adviser',
    'isso',
    'admin',
  ]);
  if (!isSelf && !isStaff) {
    return jsonResponse(
      {
        error:
          'Forbidden: Cannot issue or resend certificates for another student.',
      },
      403
    );
  }

  const pdfFilePath = String(
    payload?.pdfFilePath ?? payload?.pdf_file_path ?? ''
  ).trim();
  const certificateUrl = String(
    payload?.certificateUrl ?? payload?.certificate_url ?? ''
  ).trim();
  const hasStoredAsset = Boolean(pdfFilePath || certificateUrl);
  const pdfBase64 = hasStoredAsset
    ? ''
    : String(payload?.pdfBase64 ?? payload?.pdf_base64 ?? '').trim();

  const recipientEmail = String(
    payload?.recipientEmail ?? payload?.recipient_email ?? ''
  ).trim();
  const studentName = String(
    payload?.studentName ?? payload?.student_name ?? ''
  ).trim();
  const eventTitle = String(
    payload?.eventTitle ?? payload?.event_title ?? ''
  ).trim();
  const eventDate = String(
    payload?.eventDate ?? payload?.event_date ?? ''
  ).trim();
  const certificateCode = String(
    payload?.certificateCode ?? payload?.certificate_code ?? ''
  ).trim();
  const certificateMessage = String(
    payload?.certificateMessage ?? payload?.certificate_message ?? ''
  ).trim();

  const certResult = await issueCertificateAndEmailStudent(dbClient, {
    studentId,
    eventId,
    profile: isSelf ? profile : null,
    existingCertificateId:
      payload?.certificateId ?? payload?.certificate_id ?? null,
    pdfBase64,
    pdfFilePath,
    certificateUrl,
    recipientEmail,
    studentName,
    eventTitle,
    eventDate,
    certificateCode,
    certificateMessage,
    ctx,
  });

  if (certResult.error) {
    return jsonResponse(
      { error: certResult.error },
      certResult.status || 400
    );
  }

  const actorUserId = Number.isInteger(
    Number(profile?.user_id ?? user?.user_id)
  )
    ? Number(profile?.user_id ?? user?.user_id)
    : studentId;

  const { error: auditErr } = await dbClient.from('audit_logs').insert({
    user_id: actorUserId,
    action_performed:
      `CERTIFICATE_${
        action === 'dispatchCertificateEmail' ? 'DISPATCHED' : 'ISSUED'
      }|${eventId}|${studentId}`.slice(0, 255),
    logged_at: new Date().toISOString(),
  });

  if (auditErr) {
    console.warn('Audit log insert skipped/failed:', auditErr.message);
  }

  return jsonResponse(certResult);
}

// Loads student's issued certificates with event, venue, and certificate template details
if (action === 'getMyCertificates') {
  const studentId = Number(
    profile?.user_id ?? user?.user_id ?? 0
  );
  if (!Number.isInteger(studentId) || studentId <= 0) {
    return jsonResponse({ error: 'Student profile ID not found.' }, 400);
  }

  const { data: certRows, error: certErr } = await dbClient
    .from('issued_certificates')
    .select(
      'certificate_id, event_id, student_id, certificate_code, issued_student_fullname, pdf_file_path, email_dispatch_status, issued_at'
    )
    .eq('student_id', studentId)
    .order('issued_at', { ascending: false });

  if (certErr) {
    return jsonResponse(
      { error: `Failed to load certificates: ${certErr.message}` },
      500
    );
  }

  if (!certRows || certRows.length === 0) {
    return jsonResponse({ data: { certificates: [] } });
  }

  const eventIds = Array.from(
    new Set(certRows.map((c) => c.event_id).filter(Boolean))
  );

  const [
    { data: eventsData, error: evErr },
    { data: tplData, error: tplErr },
  ] = await Promise.all([
    dbClient
      .from('events')
      .select(
        `
        event_id,
        title,
        description,
        school_year,
        semester,
        organizing_department_id,
        departments:organizing_department_id (
          department_id,
          department_code,
          department_name
        ),
        facility_clearances (
          clearance_id,
          event_date,
          start_time,
          end_time,
          clearance_status,
          venues ( venue_id, venue_name )
        )
        `
      )
      .in('event_id', eventIds),
    dbClient
      .from('certificate_templates')
      .select(
        'cert_template_id, event_id, template_file_path, placeholder_positions_json, delivery_message'
      )
      .in('event_id', eventIds),
  ]);

  if (evErr) {
    return jsonResponse(
      { error: `Failed to load certificate event metadata: ${evErr.message}` },
      500
    );
  }

  if (tplErr) {
    console.warn('Certificate template lookup warning:', tplErr.message);
  }

  const eventById = new Map(
    (eventsData || []).map((ev) => [String(ev.event_id), ev])
  );

  const tplByEvent = new Map(
    (tplData || []).map((t) => [String(t.event_id), t])
  );

  const certificates = certRows.map((cert) => {
    const eKey = String(cert.event_id);
    const ev = eventById.get(eKey) || {};
    const tpl = tplByEvent.get(eKey) || null;

    const clearances = Array.isArray(ev.facility_clearances)
      ? ev.facility_clearances
      : ev.facility_clearances
        ? [ev.facility_clearances]
        : [];
    const primaryFc =
      clearances.find((c) => c.clearance_status === 'Approved') ||
      clearances[0] ||
      null;
    const venueObj = Array.isArray(primaryFc?.venues)
      ? primaryFc.venues[0]
      : primaryFc?.venues || null;
    const deptObj = Array.isArray(ev.departments)
      ? ev.departments[0]
      : ev.departments || null;

    const resolvedTemplatePath = tpl?.template_file_path || null;

    return {
      certificate_id: cert.certificate_id,
      event_id: cert.event_id,
      certificate_code: cert.certificate_code,
      issued_student_fullname:
        cert.issued_student_fullname ||
        profile?.fullname ||
        'DWCC Student',
      dwcc_id_number: profile?.dwcc_id_number || '',
      pdf_file_path: cert.pdf_file_path || resolvedTemplatePath,
      email_dispatch_status: cert.email_dispatch_status || 'Pending',
      issued_at: cert.issued_at,
      event_title: ev.title || cert.event_id,
      school_year: ev.school_year || '',
      semester: ev.semester || '',
      department_code: deptObj?.department_code || 'DWCC',
      department_name:
        deptObj?.department_name || 'Divine Word College of Calapan',
      event_date: primaryFc?.event_date || null,
      venue_name: venueObj?.venue_name || 'Campus Facility',
      template_file_path: resolvedTemplatePath,
      placeholder_positions_json: tpl?.placeholder_positions_json || '[]',
    };
  });

  return jsonResponse({ data: { certificates } });
}

// Generates a time-limited signed URL for a certificate PDF/image asset
if (
  action === 'getCertificateAssetUrl' ||
  action === 'getSignedCertificateUrl'
) {
  const callerId = Number(profile?.user_id ?? user?.user_id ?? 0);
  if (!Number.isInteger(callerId) || callerId <= 0) {
    return jsonResponse(
      { error: 'Unauthorized: Valid session required.' },
      401
    );
  }

  const rawPath = String(
    payload?.filePath ??
      payload?.file_path ??
      payload?.pdf_file_path ??
      payload?.pdfFilePath ??
      ''
  ).trim();
  const rawCertId = payload?.certificate_id ?? payload?.certificateId ?? null;
  const hasCertIdParam =
    rawCertId !== null &&
    rawCertId !== undefined &&
    String(rawCertId).trim() !== '';
  const certificateId = hasCertIdParam ? Number(rawCertId) : null;

  if (!rawPath && !hasCertIdParam) {
    return jsonResponse(
      {
        error: 'filePath, pdf_file_path, or certificate_id is required.',
      },
      400
    );
  }

  if (
    hasCertIdParam &&
    (!Number.isInteger(certificateId) || certificateId <= 0)
  ) {
    return jsonResponse(
      { error: 'Valid certificate_id is required.' },
      400
    );
  }

  let certQuery = dbClient
    .from('issued_certificates')
    .select(
      'certificate_id, certificate_code, event_id, student_id, pdf_file_path'
    );

  if (hasCertIdParam) {
    certQuery = certQuery.eq('certificate_id', certificateId);
  } else {
    certQuery = certQuery.eq('pdf_file_path', rawPath);
  }

  const { data: certRow, error: certErr } = await certQuery.maybeSingle();

  if (certErr) {
    return jsonResponse(
      { error: `Failed to verify certificate record: ${certErr.message}` },
      500
    );
  }

  if (!certRow) {
    return jsonResponse({ error: 'Certificate record not found.' }, 404);
  }

  const isOwner = Number(certRow.student_id) === Number(callerId);
  const isStaffViewer =
    isIssoSuperAdmin(profile) ||
    hasAllowedRole(profile, ['adviser', 'officer', 'admin']);

  if (!isOwner && !isStaffViewer) {
    return jsonResponse(
      { error: 'Forbidden: You do not have access to this certificate.' },
      403
    );
  }

  const targetPath = String(certRow.pdf_file_path || rawPath || '').trim();
  if (!targetPath) {
    return jsonResponse(
      { error: 'Certificate asset path is missing.' },
      400
    );
  }

  if (/^https?:\/\//i.test(targetPath)) {
    return jsonResponse({
      data: {
        url: targetPath,
        signedUrl: targetPath,
        certificate_id: certRow.certificate_id,
        certificate_code: certRow.certificate_code,
      },
    });
  }

  for (const bucket of ['issued-certificates', 'event-banners']) {
    const cleanPath = targetPath.replace(new RegExp(`^${bucket}/+`, 'i'), '');
    const { data: signedData, error: signErr } = await dbClient.storage
      .from(bucket)
      .createSignedUrl(cleanPath, 60 * 60);

    if (!signErr && signedData?.signedUrl) {
      return jsonResponse({
        data: {
          url: signedData.signedUrl,
          signedUrl: signedData.signedUrl,
          bucket,
          certificate_id: certRow.certificate_id,
          certificate_code: certRow.certificate_code,
        },
      });
    }

    const { data: publicData } = dbClient.storage
      .from(bucket)
      .getPublicUrl(cleanPath);

    if (publicData?.publicUrl) {
      return jsonResponse({
        data: {
          url: publicData.publicUrl,
          signedUrl: publicData.publicUrl,
          bucket,
          certificate_id: certRow.certificate_id,
          certificate_code: certRow.certificate_code,
        },
      });
    }
  }

  return jsonResponse(
    { error: 'Unable to generate signed URL for certificate asset.' },
    404
  );
}

  // Loads student's digital DWCC ID card, attendance logs, and registration summary
  if (action === 'getStudentDigitalIdAndAttendance') {
    const studentId = Number(
      profile?.user_id ?? user?.user_id ?? 0
    );
    if (!Number.isInteger(studentId) || studentId <= 0) {
      return jsonResponse({ error: 'Student profile ID not found.' }, 400);
    }

    const [
      { data: attRows, error: attErr },
      { data: regRows, error: regErr },
      { data: certRows, error: certErr },
    ] = await Promise.all([
      dbClient
        .from('attendance_logs')
        .select(
          'attendance_id, event_id, participant_type, check_in_timestamp'
        )
        .eq('student_id', studentId)
        .order('check_in_timestamp', { ascending: false }),
      dbClient
        .from('event_registrations')
        .select('registration_id, event_id, registration_status')
        .eq('student_id', studentId),
      dbClient
        .from('issued_certificates')
        .select('certificate_id, event_id')
        .eq('student_id', studentId),
    ]);

    if (attErr || regErr || certErr) {
      return jsonResponse(
        {
          error:
            attErr?.message ||
            regErr?.message ||
            certErr?.message ||
            'Failed to load attendance history.',
        },
        500
      );
    }

    const eventIds = Array.from(
      new Set(
        [
          ...(attRows || []).map((a) => a.event_id),
          ...(regRows || []).map((r) => r.event_id),
        ].filter(Boolean)
      )
    );

    let eventById = new Map();
    if (eventIds.length > 0) {
      const { data: eventsData, error: evErr } = await dbClient
        .from('events')
        .select(
          `
        event_id,
        title,
        school_year,
        semester,
        organizing_department_id,
        departments:organizing_department_id (
          department_code,
          department_name
        ),
        facility_clearances (
          clearance_id,
          event_date,
          start_time,
          end_time,
          clearance_status,
          venues ( venue_id, venue_name )
        )
        `
        )
        .in('event_id', eventIds);

      if (evErr) {
        return jsonResponse(
          { error: `Failed to load event details: ${evErr.message}` },
          500
        );
      }

      eventById = new Map(
        (eventsData || []).map((ev) => [String(ev.event_id), ev])
      );
    }

    const attendanceHistory = (attRows || []).map((att) => {
      const ev = eventById.get(String(att.event_id)) || {};
      const clearances = Array.isArray(ev.facility_clearances)
        ? ev.facility_clearances
        : ev.facility_clearances
          ? [ev.facility_clearances]
          : [];
      const primaryFc =
        clearances.find((c) => c.clearance_status === 'Approved') ||
        clearances[0] ||
        null;
      const venueObj = Array.isArray(primaryFc?.venues)
        ? primaryFc.venues[0]
        : primaryFc?.venues || null;
      const deptObj = Array.isArray(ev.departments)
        ? ev.departments[0]
        : ev.departments || null;

      return {
        attendance_id: att.attendance_id,
        event_id: att.event_id,
        event_title: ev.title || att.event_id,
        participant_type: att.participant_type || 'Pre-Registered Attendee',
        check_in_timestamp: att.check_in_timestamp,
        event_date: primaryFc?.event_date || null,
        venue_name: venueObj?.venue_name || 'Campus Facility',
        department_code: deptObj?.department_code || 'DWCC',
      };
    });

    const activeRegistrationsCount = (regRows || []).filter(
      (r) => String(r.registration_status || '').trim() !== 'Cancelled'
    ).length;

    return jsonResponse({
      data: {
        identity: {
          user_id: profile.user_id,
          fullname: profile.fullname || 'DWCC Student',
          dwcc_id_number: profile.dwcc_id_number || 'N/A',
          email: profile.email || '',
          rfid_tag_uid: profile.rfid_tag_uid || null,
          account_status: profile.account_status || 'Active',
          department_code: profile.department_code || 'DWCC',
          department_name:
            profile.departments?.department_name ||
            'Divine Word College of Calapan',
        },
        stats: {
          events_attended: attendanceHistory.length,
          active_registrations: activeRegistrationsCount,
          certificates_earned: (certRows || []).length,
        },
        attendanceHistory,
      },
    });
  }

  if (action === 'updateMyProfile') {
    if (!profile?.user_id) {
      return jsonResponse(
        { error: 'Unauthorized: active session required.' },
        401
      );
    }

    const rawFullname = String(
      payload?.fullname ?? payload?.fullName ?? profile.fullname ?? ''
    ).trim();

    if (!rawFullname) {
      return jsonResponse({ error: 'Full name is required.' }, 400);
    }

    const roleName = String(
      profile?.roles?.role_name || profile?.role_name || profile?.role || ''
    )
      .trim()
      .toLowerCase();
    const isStudent = roleName === 'student' || roleName.includes('student');

    const hasEmailField = Object.prototype.hasOwnProperty.call(
      payload || {},
      'email'
    );
    let nextEmail = normalizeEmailValue(profile.email || '');

    if (!isStudent && hasEmailField) {
      nextEmail = normalizeEmailValue(payload.email || '');
      if (!nextEmail || !nextEmail.includes('@')) {
        return jsonResponse(
          { error: 'A valid email address is required.' },
          400
        );
      }
    }

    const rawPassword =
      typeof payload?.password === 'string' ? payload.password : '';
    const oldPassword =
      typeof payload?.oldPassword === 'string' ? payload.oldPassword : '';

    if (rawPassword) {
      if (!oldPassword) {
        return jsonResponse(
          { error: 'Old password is required to set a new password.' },
          400
        );
      }

      const pwdError = validateStrongPassword(rawPassword);
      if (pwdError) {
        return jsonResponse({ error: pwdError }, 400);
      }

      if (!profile.auth_user_id) {
        return jsonResponse(
          {
            error:
              'Your account is not linked to a Supabase Auth user yet, so password changes must be done by ISSO.',
          },
          400
        );
      }

      if (
        profile.email &&
        typeof dbClient.auth?.signInWithPassword === 'function'
      ) {
        const { error: verifyErr } = await dbClient.auth.signInWithPassword({
          email: profile.email,
          password: oldPassword,
        });
        if (verifyErr) {
          return jsonResponse(
            { error: 'Old password is incorrect.' },
            400
          );
        }
      }
    }

    if (profile.auth_user_id) {
      const authPatch = {
        email_confirm: true,
        user_metadata: {
          ...(profile.user_metadata || {}),
          fullname: rawFullname,
        },
      };

      if (!isStudent && nextEmail) {
        authPatch.email = nextEmail;
      }

      if (rawPassword) {
        authPatch.password = rawPassword;
      }

      const { error: authErr } = await dbClient.auth.admin.updateUserById(
        profile.auth_user_id,
        authPatch
      );

      if (authErr) {
        return jsonResponse({ error: authErr.message }, 400);
      }
    }

    const userUpdateFields = {
      fullname: rawFullname.slice(0, 150),
      ...(!isStudent && nextEmail ? { email: nextEmail.slice(0, 150) } : {}),
    };

    const { data: updatedRow, error: updErr } = await dbClient
      .from('users')
      .update(userUpdateFields)
      .eq('user_id', profile.user_id)
      .select(
        'user_id, auth_user_id, dwcc_id_number, fullname, email, role_id, department_id, account_status, rfid_tag_uid'
      )
      .single();

    if (updErr) {
      return jsonResponse({ error: updErr.message }, 500);
    }

    const actorUserId = Number.isInteger(Number(profile.user_id))
      ? Number(profile.user_id)
      : null;
    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: actorUserId,
      action_performed: `PROFILE_UPDATED|${profile.user_id}|${profile.dwcc_id_number || ''
        }|PWD_${rawPassword ? 'UPDATED' : 'UNCHANGED'}`.slice(0, 255),
      logged_at: new Date().toISOString(),
    });

    if (auditErr) {
      console.warn('Audit log insert skipped/failed:', auditErr.message);
    }

    return jsonResponse({
      data: {
        ...profile,
        ...updatedRow,
      },
    });
  }

if (action === 'getStudentFinesLedger') {
  const departmentId = Number(
    payload?.departmentId ?? payload?.department_id ?? profile?.department_id ?? 0
  );
  if (!Number.isInteger(departmentId) || departmentId <= 0) {
    return jsonResponse(
      { error: 'Department ID is required to load student fines.' },
      400
    );
  }

  const normalizeSYLocal = (sy = '') =>
    typeof normalizeSchoolYear === 'function'
      ? normalizeSchoolYear(sy)
      : String(sy || '')
          .replace(/\s*[–—-]\s*/g, '-')
          .trim();

  const buildSYVariantsLocal = (sy = '') => {
    const clean = normalizeSYLocal(sy);
    if (!clean) return [];
    return Array.from(
      new Set([
        clean,
        clean.replace('-', ' - '),
        clean.replace('-', ' – '),
        clean.replace('-', ' — '),
      ])
    );
  };

  const rawSY = String(
    payload?.schoolYear ?? payload?.school_year ?? ''
  ).trim();
  let schoolYear = normalizeSYLocal(rawSY);

  const rawSem = String(payload?.semester ?? '').trim();
  let semester = rawSem.toLowerCase() === 'summer' ? '' : rawSem;

  const { data: activeTerm } = await dbClient
    .from('academic_years')
    .select('school_year, active_semester, is_active')
    .eq('is_active', true)
    .order('academic_year_id', { ascending: false })
    .limit(1)
    .maybeSingle();

  const hasActiveAcademicYear = Boolean(activeTerm?.is_active);

  if (!schoolYear && activeTerm?.school_year) {
    schoolYear = normalizeSYLocal(activeTerm.school_year);
  }
  if (!semester && activeTerm?.active_semester) {
    const cleanSem = String(activeTerm.active_semester).trim();
    semester = cleanSem.toLowerCase() === 'summer' ? '' : cleanSem;
  }

  const parseYearNum = (val = '') => {
    const raw = String(val || '')
      .trim()
      .toLowerCase();
    if (!raw) return 1;
    if (/\b(4|4th|fourth|iv)\b/.test(raw) || /[^0-9]4$/.test(raw)) return 4;
    if (/\b(3|3rd|third|iii)\b/.test(raw) || /[^0-9]3$/.test(raw)) return 3;
    if (/\b(2|2nd|second|ii)\b/.test(raw) || /[^0-9]2$/.test(raw)) return 2;
    return 1;
  };

  const studentId =
    Number.isInteger(Number(profile?.user_id)) && Number(profile.user_id) > 0
      ? Number(profile.user_id)
      : null;

  let dwccId = String(
    profile?.dwcc_id_number ??
      payload?.dwccIdNumber ??
      payload?.dwcc_id_number ??
      ''
  ).trim();
  let studentName = String(
    profile?.fullname ?? profile?.full_name ?? ''
  ).trim();

  if (!dwccId && studentId) {
    const { data: userRow } = await dbClient
      .from('users')
      .select('dwcc_id_number, fullname, email')
      .eq('user_id', studentId)
      .maybeSingle();
    if (userRow?.dwcc_id_number) {
      dwccId = String(userRow.dwcc_id_number).trim();
    }
    if (!studentName && userRow?.fullname) {
      studentName = String(userRow.fullname).trim();
    }
  }

  // Resolve student's course_and_year and year level from active masterlists
  let studentYearNum = 1;
  let studentCourseAndYear = '';

  const { data: activeLists } = await dbClient
    .from('masterlists')
    .select(
      'masterlist_id, school_year, semester, is_active, uploaded_at, masterlist_entries ( entry_id, dwcc_id_number, full_name, course_and_year, email )'
    )
    .eq('department_id', departmentId)
    .eq('is_active', true)
    .order('uploaded_at', { ascending: false });

  const dwccLower = dwccId.toLowerCase();
  const emailLower = String(profile?.email || '')
    .trim()
    .toLowerCase();
  for (const ml of activeLists || []) {
    const found = (ml?.masterlist_entries || []).find((entry) => {
      const eDwcc = String(entry?.dwcc_id_number || '')
        .trim()
        .toLowerCase();
      const eEmail = String(entry?.email || '')
        .trim()
        .toLowerCase();
      return (
        (dwccLower && eDwcc === dwccLower) ||
        (emailLower && eEmail === emailLower)
      );
    });
    if (found) {
      if (!dwccId && found.dwcc_id_number) {
        dwccId = String(found.dwcc_id_number).trim();
      }
      if (!studentName && found.full_name) {
        studentName = String(found.full_name).trim();
      }
      if (found.course_and_year) {
        studentCourseAndYear = String(found.course_and_year).trim();
        studentYearNum = parseYearNum(found.course_and_year);
      }
      break;
    }
  }

  const syVariants = buildSYVariantsLocal(schoolYear);

  let settingsQuery = dbClient
    .from('semester_fine_settings')
    .select(
      'setting_id, department_id, school_year, semester, departmental_event_points, institutional_event_points, is_visible_to_students'
    )
    .eq('department_id', departmentId)
    .order('setting_id', { ascending: false });

  if (schoolYear && schoolYear !== 'ALL' && syVariants.length > 0) {
    settingsQuery = settingsQuery.in('school_year', syVariants);
  }
  if (semester && semester !== 'ALL') {
    settingsQuery = settingsQuery.eq('semester', semester);
  }

  let bracketsQuery = dbClient
    .from('semester_fine_brackets')
    .select(
      'bracket_id, department_id, school_year, semester, min_percentage, max_percentage, sanction_type, rate_per_point, in_kind_description, service_hours, requires_pledge, description, sort_order'
    )
    .eq('department_id', departmentId)
    .order('sort_order', { ascending: true })
    .order('min_percentage', { ascending: true });

  if (schoolYear && schoolYear !== 'ALL' && syVariants.length > 0) {
    bracketsQuery = bracketsQuery.in('school_year', syVariants);
  }
  if (semester && semester !== 'ALL') {
    bracketsQuery = bracketsQuery.eq('semester', semester);
  }

  let inKindQuery = dbClient
    .from('semester_in_kind_options')
    .select('option_id, department_id, school_year, semester, item_label')
    .eq('department_id', departmentId)
    .order('option_id', { ascending: true });

  if (schoolYear && schoolYear !== 'ALL' && syVariants.length > 0) {
    inKindQuery = inKindQuery.in('school_year', syVariants);
  }
  if (semester && semester !== 'ALL') {
    inKindQuery = inKindQuery.eq('semester', semester);
  }

  const [
    { data: settingsRows, error: settingsErr },
    { data: bracketsRows, error: bracketsErr },
    { data: inKindRows, error: inKindErr },
    { data: eventsRows, error: eventsErr },
  ] = await Promise.all([
    settingsQuery.limit(1),
    bracketsQuery,
    inKindQuery,
    dbClient
      .from('events')
      .select(
        `
        event_id,
        title,
        school_year,
        semester,
        audience_scope,
        event_status,
        requirement_type,
        required_year_level,
        fine_points,
        organizing_department_id,
        created_at,
        facility_clearances (
          clearance_id,
          event_date,
          clearance_status
        )
        `
      )
      .eq('organizing_department_id', departmentId)
      .neq('event_status', 'Cancelled')
      .order('created_at', { ascending: false }),
  ]);

  if (settingsErr || bracketsErr || inKindErr || eventsErr) {
    return jsonResponse(
      {
        error:
          settingsErr?.message ||
          bracketsErr?.message ||
          inKindErr?.message ||
          eventsErr?.message ||
          'Failed to load student fines.',
      },
      500
    );
  }

  const activeSettings =
    Array.isArray(settingsRows) && settingsRows.length > 0
      ? settingsRows[0]
      : null;
  const isVisibleToStudents = Boolean(
    activeSettings?.is_visible_to_students ?? false
  );

  const resolveEventDate = (ev) => {
    const clearances = Array.isArray(ev?.facility_clearances)
      ? ev.facility_clearances
      : ev?.facility_clearances
        ? [ev.facility_clearances]
        : [];
    const primaryFc =
      clearances.find((c) => c.clearance_status === 'Approved') ||
      clearances[0] ||
      null;
    return primaryFc?.event_date || '';
  };

  // Filter required events for this student (exclude Optional and non-matching year levels)
  const requiredEvents = (eventsRows ?? []).filter((ev) => {
    const semLower = String(ev?.semester || '')
      .trim()
      .toLowerCase();
    if (semLower === 'summer') return false;

    if (schoolYear && schoolYear !== 'ALL') {
      const evSY = normalizeSYLocal(ev?.school_year);
      if (evSY && evSY !== schoolYear) return false;
    }
    if (semester && semester !== 'ALL') {
      const evSem = String(ev?.semester || '')
        .trim()
        .toLowerCase();
      if (evSem && evSem !== semester.toLowerCase()) return false;
    }

    const reqType = String(ev?.requirement_type || 'Optional').trim();
    if (reqType === 'Optional') return false;
    if (
      reqType === 'Year Level Required' &&
      Number(ev?.required_year_level) !== studentYearNum
    ) {
      return false;
    }
    return true;
  });

  const eventIds = requiredEvents.map((e) => e.event_id).filter(Boolean);
  const attendedEventIds = new Set();
  const excusedEventIds = new Set();
  const assessedPointsByEvent = new Map();

  if (eventIds.length > 0 && (studentId || dwccId)) {
    const attPromises = [];
    const evFinePromises = [];

    if (studentId) {
      attPromises.push(
        dbClient
          .from('attendance_logs')
          .select('event_id')
          .in('event_id', eventIds)
          .eq('student_id', studentId)
      );
      evFinePromises.push(
        dbClient
          .from('student_event_fines')
          .select('event_id, points_assessed, assessment_status')
          .eq('department_id', departmentId)
          .in('event_id', eventIds)
          .eq('student_id', studentId)
      );
    }
    if (dwccId) {
      attPromises.push(
        dbClient
          .from('attendance_logs')
          .select('event_id')
          .in('event_id', eventIds)
          .ilike('dwcc_id_number', dwccId)
      );
      evFinePromises.push(
        dbClient
          .from('student_event_fines')
          .select('event_id, points_assessed, assessment_status')
          .eq('department_id', departmentId)
          .in('event_id', eventIds)
          .ilike('dwcc_id_number', dwccId)
      );
    }

    const [attRes, evFineRes] = await Promise.all([
      Promise.all(attPromises),
      Promise.all(evFinePromises),
    ]);

    attRes.forEach((r) => {
      (r?.data ?? []).forEach((row) => {
        if (row?.event_id) attendedEventIds.add(row.event_id);
      });
    });

    evFineRes.forEach((r) => {
      (r?.data ?? []).forEach((row) => {
        if (!row?.event_id) return;
        const st = String(row?.assessment_status || '')
          .trim()
          .toLowerCase();
        if (st === 'excused' || st === 'waived') {
          excusedEventIds.add(row.event_id);
        } else if (
          st === 'assessed' &&
          Number(row?.points_assessed ?? 0) > 0
        ) {
          assessedPointsByEvent.set(row.event_id, Number(row.points_assessed));
        }
      });
    });
  }

  let semFineRow = null;
  if (studentId || dwccId) {
    let semQuery = dbClient
      .from('student_semester_fines')
      .select(
        'ledger_id, dwcc_id_number, student_id, school_year, semester, pledge_submitted, in_kind_submitted, service_hours_completed, settlement_status'
      )
      .eq('department_id', departmentId);

    if (schoolYear && schoolYear !== 'ALL' && syVariants.length > 0) {
      semQuery = semQuery.in('school_year', syVariants);
    }
    if (semester && semester !== 'ALL') {
      semQuery = semQuery.eq('semester', semester);
    }
    if (dwccId && studentId) {
      semQuery = semQuery.or(
        `dwcc_id_number.ilike.${dwccId},student_id.eq.${studentId}`
      );
    } else if (dwccId) {
      semQuery = semQuery.ilike('dwcc_id_number', dwccId);
    } else {
      semQuery = semQuery.eq('student_id', studentId);
    }

    const { data: foundSem } = await semQuery.maybeSingle();
    semFineRow = foundSem || null;
  }

  const deptPts = Number(activeSettings?.departmental_event_points ?? 0);
  const instPts = Number(activeSettings?.institutional_event_points ?? 0);
  const brackets = Array.isArray(bracketsRows) ? bracketsRows : [];

  const getEventWeight = (ev) => {
    if (
      ev?.fine_points !== null &&
      ev?.fine_points !== undefined &&
      Number.isFinite(Number(ev.fine_points))
    ) {
      return Number(ev.fine_points);
    }
    return /campus|institutional|open to all/i.test(
      String(ev?.audience_scope || '')
    )
      ? instPts
      : deptPts;
  };

  const totalRequiredPoints = requiredEvents.reduce(
    (sum, ev) => sum + getEventWeight(ev),
    0
  );

  let missedPoints = 0;
  requiredEvents.forEach((ev) => {
    if (
      attendedEventIds.has(ev.event_id) ||
      excusedEventIds.has(ev.event_id)
    ) {
      return;
    }
    if (assessedPointsByEvent.has(ev.event_id)) {
      missedPoints += assessedPointsByEvent.get(ev.event_id);
    } else {
      missedPoints += getEventWeight(ev);
    }
  });

  const pct =
    totalRequiredPoints > 0
      ? Math.min(100, Math.round((missedPoints / totalRequiredPoints) * 100))
      : 0;

  // Resolve peso range (minPesos -> maxPesos) for a bracket
  const resolveBracketRange = (b) => {
    const minPct = Number(b?.min_percentage ?? 0);
    const maxPct = Number(b?.max_percentage ?? 0);
    const rate = Number(b?.rate_per_point ?? 0);

    if (minPct >= 1 && maxPct <= 50) {
      return {
        minPesos: 50,
        maxPesos: rate > 0 ? Math.max(50, Math.round(rate * 100)) : 280,
      };
    }
    if (minPct >= 51 && maxPct <= 75) {
      return {
        minPesos: 280,
        maxPesos: rate > 0 ? Math.max(280, Math.round(rate * 100)) : 400,
      };
    }
    if (minPct >= 76 && maxPct <= 100) {
      return {
        minPesos: 400,
        maxPesos: rate > 0 ? Math.max(400, Math.round(rate * 100)) : 500,
      };
    }

    const fallbackMax = rate > 0 ? Math.round(rate * 100) : 0;
    const fallbackMin =
      rate > 0 && minPct > 0 ? Math.round((minPct / 100) * fallbackMax) : 0;
    return {
      minPesos: fallbackMin,
      maxPesos: fallbackMax,
    };
  };

  // Interpolate peso amount from percentage (1% - 100%) using the matching bracket range
  const computePesosFromPct = (targetPct, bracket) => {
    const cleanPct = Math.min(100, Math.max(0, Math.round(Number(targetPct) || 0)));
    if (cleanPct <= 0 || !bracket) return 0;

    const minPct = Number(bracket?.min_percentage ?? 0);
    const maxPct = Number(bracket?.max_percentage ?? 100);
    const { minPesos, maxPesos } = resolveBracketRange(bracket);

    if (maxPct <= minPct) return Math.round(minPesos);
    const clampedPct = Math.min(maxPct, Math.max(minPct, cleanPct));
    const ratio = (clampedPct - minPct) / (maxPct - minPct);
    return Math.round(minPesos + ratio * (maxPesos - minPesos));
  };

  const sortedBrackets = [...brackets].sort(
    (a, b) => Number(a?.min_percentage ?? 0) - Number(b?.min_percentage ?? 0)
  );
  const matchedBracket =
    missedPoints > 0
      ? sortedBrackets.find(
          (b) =>
            pct >= Number(b?.min_percentage ?? 0) &&
            pct <= Number(b?.max_percentage ?? 100)
        ) ||
        sortedBrackets[sortedBrackets.length - 1] ||
        null
      : null;

  const computedPesos =
    missedPoints > 0 && matchedBracket
      ? computePesosFromPct(pct, matchedBracket)
      : 0;

  const totalFineAmount =
    isVisibleToStudents && missedPoints > 0 && matchedBracket
      ? computedPesos
      : 0;

  const normalizedBrackets = brackets.map((b) => {
    const minPct = Number(b?.min_percentage ?? 0);
    const maxPct = Number(b?.max_percentage ?? 0);
    const rate = Number(b?.rate_per_point ?? 0);
    const { minPesos, maxPesos } = resolveBracketRange(b);

    return {
      ...b,
      minPct,
      maxPct,
      ratePerPoint: rate,
      minAmount: minPesos,
      maxAmount: maxPesos,
    };
  });

  const items = requiredEvents.map((ev) => {
    const attended = attendedEventIds.has(ev.event_id);
    const excused = excusedEventIds.has(ev.event_id);
    const evPts = getEventWeight(ev);
    const eventMissedPts =
      attended || excused
        ? 0
        : assessedPointsByEvent.has(ev.event_id)
          ? assessedPointsByEvent.get(ev.event_id)
          : evPts;

    const eventFineAmount =
      !isVisibleToStudents || attended || excused || totalFineAmount <= 0
        ? 0
        : missedPoints > 0
          ? Math.round((eventMissedPts / missedPoints) * totalFineAmount)
          : 0;

    return {
      event_id: ev.event_id,
      title: ev.title,
      date: resolveEventDate(ev),
      requirement_type: ev.requirement_type,
      points: evPts,
      attendanceStatus: attended ? 'Attended' : excused ? 'Excused' : 'Absent',
      attended,
      fineAmount: eventFineAmount,
      sanctionType:
        !isVisibleToStudents || attended || excused
          ? 'None'
          : matchedBracket?.sanction_type || 'Monetary',
    };
  });

  return jsonResponse({
    data: {
      student: {
        student_id: studentId,
        dwcc_id_number: dwccId,
        name: studentName || 'Student',
        courseAndYear: studentCourseAndYear,
        yearNum: studentYearNum,
      },
      term: {
        schoolYear,
        semester,
        hasActiveAcademicYear,
      },
      isVisibleToStudents,
      summary: {
        totalRequiredPoints,
        missedPoints,
        percentage: isVisibleToStudents ? pct : 0,
        totalFines: isVisibleToStudents ? totalFineAmount : 0,
        sanctionType:
          isVisibleToStudents && missedPoints > 0
            ? matchedBracket?.sanction_type || 'Monetary'
            : 'None',
        requiresPledge: Boolean(
          isVisibleToStudents &&
            missedPoints > 0 &&
            (matchedBracket?.requires_pledge ||
              /pledge/i.test(String(matchedBracket?.sanction_type || '')))
        ),
        serviceHoursRequired: Number(matchedBracket?.service_hours ?? 0),
        writtenPagesRequired: 0,
        settlementStatus:
          missedPoints <= 0
            ? 'No Fines'
            : semFineRow?.settlement_status || 'Pending',
        pledgeSubmitted: Boolean(semFineRow?.pledge_submitted),
        inKindSubmitted: semFineRow?.in_kind_submitted || null,
        serviceHoursCompleted: Number(semFineRow?.service_hours_completed ?? 0),
      },
      items,
      brackets: isVisibleToStudents ? normalizedBrackets : [],
      inKindOptions: isVisibleToStudents
        ? (inKindRows ?? []).map((r) => r.item_label).filter(Boolean)
        : [],
    },
  });
}

  // ==========================================================
  // 5. Fallback for Unmatched Proxy Actions
  // ==========================================================
  return jsonResponse({ error: `Unsupported proxy action: ${action}` }, 400);
}

// ==========================================================
// Main Cloudflare Worker Fetch Entrypoint
// ==========================================================
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const originHeader = request.headers.get('Origin') || '';
    const isLocalhostOrigin =
      originHeader.startsWith('http://localhost') ||
      originHeader.startsWith('http://127.0.0.1');
    const isHttps = url.protocol === 'https:' && !isLocalhostOrigin;
    const isCrossOrigin = Boolean(
      originHeader && originHeader !== url.origin
    );

    const respond = (body, status = 200, extraHeaders = {}) =>
      jsonResponse(body, status, extraHeaders, request);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: getCorsHeaders(request),
      });
    }

    // 1. Auth Login Endpoint
if (url.pathname === '/api/auth/login' && request.method === 'POST') {
  try {
    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonResponse(
        { error: 'Invalid JSON request body.' },
        400,
        {},
        request
      );
    }

    const email = String(body?.email || '').trim().toLowerCase();
    const password = String(body?.password || '');

    if (!email || !password) {
      return jsonResponse(
        { error: 'Email and password are required.' },
        400,
        {},
        request
      );
    }

    const { dbClient, authClient } = getSupabaseClients(env);
    if (!dbClient || !authClient) {
      return jsonResponse(
        { error: 'Server Supabase configuration is missing.' },
        500,
        {},
        request
      );
    }

    const { data: signInData, error: signInErr } =
      await authClient.auth.signInWithPassword({ email, password });

    if (signInErr || !signInData?.session || !signInData?.user) {
      return jsonResponse(
        { error: signInErr?.message || 'Invalid login credentials.' },
        401,
        {},
        request
      );
    }

    const { profile, debugError } = await resolveProfileByAuthUser(
      dbClient,
      signInData.user
    );

    if (!profile) {
      await authClient.auth.signOut().catch(() => {});
      return jsonResponse(
        {
          error: `Authenticated in Supabase Auth, but profile lookup failed: ${
            debugError || 'No matching record in public.users.'
          }`,
        },
        403,
        {},
        request
      );
    }

    const statusNorm = String(profile.account_status || '')
      .trim()
      .toLowerCase();

    if (statusNorm === 'pending') {
      await authClient.auth.signOut().catch(() => {});
      return jsonResponse(
        {
          error:
            'Your account is still pending OTP verification. Please verify your @dwcc.edu.ph email before signing in.',
          code: 'ACCOUNT_PENDING_VERIFICATION',
          requiresOtp: true,
          redirectTo: 'verify',
          email: profile.email || email,
        },
        403,
        {},
        request
      );
    }

    if (statusNorm === 'closed') {
      await authClient.auth.signOut().catch(() => {});
      return jsonResponse(
        {
          error: 'This account is closed and cannot sign in or be reactivated.',
          code: 'ACCOUNT_CLOSED',
          account_status: profile.account_status || 'Closed',
        },
        403,
        {},
        request
      );
    }

    if (statusNorm !== 'active' && statusNorm !== 'inactive') {
      await authClient.auth.signOut().catch(() => {});
      return jsonResponse(
        {
          error: `Your account is currently ${
            profile.account_status || 'Inactive'
          }. Please contact your department officer or administrator.`,
          code: 'ACCOUNT_NOT_ACTIVE',
          account_status: profile.account_status || 'Inactive',
        },
        403,
        {},
        request
      );
    }

    // Check if there is currently an active academic year in academic_years
    const { data: activeTerm, error: termErr } = await dbClient
      .from('academic_years')
      .select('academic_year_id, school_year, active_semester, is_active')
      .eq('is_active', true)
      .order('academic_year_id', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (termErr) {
      await authClient.auth.signOut().catch(() => {});
      return jsonResponse(
        { error: `Failed to verify active academic year: ${termErr.message}` },
        500,
        {},
        request
      );
    }

    const hasActiveAcademicYear = Boolean(activeTerm);
    const isInactiveStudent =
      statusNorm === 'inactive' &&
      String(profile?.role_name || profile?.roles?.role_name || 'student')
        .trim()
        .toLowerCase()
        .includes('student');

    // If there IS an active academic year and the student is Inactive,
    // require reactivation via OTP ONLY if they are on the active masterlist for the active term.
    if (isInactiveStudent && hasActiveAcademicYear) {
      const normalizeSY = (v = '') =>
        String(v || '')
          .replace(/\s*[–—-]\s*/g, '-')
          .replace(/\s+/g, '')
          .trim();

      const activeSY = normalizeSY(activeTerm.school_year);
      const activeSem = String(activeTerm.active_semester || '')
        .trim()
        .toLowerCase();

      let mlQuery = dbClient
        .from('masterlists')
        .select(
          'masterlist_id, department_id, school_year, semester, is_active, uploaded_at, masterlist_entries ( entry_id, dwcc_id_number, email, verification_status )'
        )
        .eq('is_active', true)
        .order('uploaded_at', { ascending: false });

      if (profile.department_id) {
        mlQuery = mlQuery.eq('department_id', profile.department_id);
      }

      const { data: activeMasterlists, error: mlErr } = await mlQuery;

      if (mlErr) {
        await authClient.auth.signOut().catch(() => {});
        return jsonResponse(
          { error: `Failed to check active masterlist: ${mlErr.message}` },
          500,
          {},
          request
        );
      }

      const termMasterlists = (activeMasterlists || []).filter((ml) => {
        const mlSY = normalizeSY(ml?.school_year);
        const mlSem = String(ml?.semester || '')
          .trim()
          .toLowerCase();
        const matchesSY = !activeSY || !mlSY || mlSY === activeSY;
        const matchesSem = !activeSem || !mlSem || mlSem === activeSem;
        return matchesSY && matchesSem;
      });

      const targetDwccLower = String(profile.dwcc_id_number || '')
        .trim()
        .toLowerCase();

      let matchedEntry = null;
      for (const ml of termMasterlists) {
        const found = (ml.masterlist_entries || []).find(
          (entry) =>
            String(entry.dwcc_id_number || '')
              .trim()
              .toLowerCase() === targetDwccLower
        );
        if (found) {
          matchedEntry = found;
          break;
        }
      }

      await authClient.auth.signOut().catch(() => {});

      if (!termMasterlists.length || !matchedEntry) {
        return jsonResponse(
          {
            error:
              'Your account is Inactive for the current academic year, and your DWCC ID was not found in the active masterlist for this term. Please contact your department officer.',
            code: 'NOT_IN_ACTIVE_MASTERLIST',
            account_status: profile.account_status || 'Inactive',
            school_year: activeTerm.school_year,
            active_semester: activeTerm.active_semester,
            dwcc_id_number: profile.dwcc_id_number || '',
            email: profile.email || email,
          },
          403,
          {},
          request
        );
      }

      return jsonResponse(
        {
          error:
            'Your account is Inactive for the active academic year. Please complete OTP verification to reactivate your account.',
          code: 'ACCOUNT_REACTIVATION_OTP_REQUIRED',
          account_status: profile.account_status || 'Inactive',
          requiresOtp: true,
          requiresActivationOtp: true,
          school_year: activeTerm.school_year,
          active_semester: activeTerm.active_semester,
          dwcc_id_number: profile.dwcc_id_number || '',
          email: profile.email || email,
        },
        403,
        {},
        request
      );
    }

    // No active academic year (or non-student inactive account):
    // allow sign-in with restricted access for inactive student accounts.
    const isInactiveStudentAccess = statusNorm === 'inactive';
    const token = signInData.session.access_token;
    const maxAge = signInData.session.expires_in || 60 * 60 * 24;
    const actorUserId = Number.isInteger(Number(profile?.user_id))
      ? Number(profile.user_id)
      : null;

    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: actorUserId,
      action_performed: (isInactiveStudentAccess
        ? 'USER_LOGIN_INACTIVE_VIEW_ONLY'
        : 'USER_LOGIN'
      ).slice(0, 255),
      logged_at: new Date().toISOString(),
    });

    if (auditErr) {
      console.warn('Audit log insert skipped/failed:', auditErr.message);
    }

    return jsonResponse(
      {
        authenticated: true,
        user: profile,
        profile,
        accessToken: token,
        expires_at: signInData.session.expires_at ?? null,
        hasActiveAcademicYear,
        restrictedAccess: isInactiveStudentAccess,
        finesAndCertificatesOnly: isInactiveStudentAccess,
        redirectTo:
          isInactiveStudentAccess && !hasActiveAcademicYear
            ? '/students/certificates'
            : undefined,
      },
      200,
      {
        'Set-Cookie': buildSessionCookie(token, maxAge, isCrossOrigin, isHttps),
      },
      request
    );
  } catch (err) {
    return jsonResponse(
      { error: err?.message || 'Unexpected authentication error.' },
      500,
      {},
      request
    );
  }
}

// 2. Auth Session Check (/api/auth/session)
if (url.pathname === '/api/auth/session' && request.method === 'GET') {
  const auth = await getAuthenticatedSession(request, env);
  if (auth.error) {
    const isMissing = auth.status === 401;
    return respond(
      {
        user: null,
        authenticated: false,
        error: isMissing ? null : auth.error,
        code: auth.code || null,
      },
      isMissing ? 200 : auth.status
    );
  }

  const isClosedAccount =
    String(auth.profile?.account_status || '')
      .trim()
      .toLowerCase() === 'closed';

  return respond({
    user: auth.profile,
    authenticated: true,
    closedArchive: isClosedAccount,
  });
}

    // 3. Auth Logout
    if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
      return respond({ ok: true }, 200, {
        'Set-Cookie': clearSessionCookie(isCrossOrigin, isHttps),
      });
    }

    // 4. Unified Data Proxy
    if (url.pathname === '/api/proxy' && request.method === 'POST') {
      try {
        const body = await request.json();
        const action = String(body?.action || '').trim();
        const payload = body?.payload || {};

        if (!action) {
          return respond({ error: 'Missing proxy action.' }, 400);
        }

        const cors = getCorsHeaders(request);

        if (PUBLIC_PROXY_ACTIONS.has(action)) {
          const { dbClient, authClient } = getSupabaseClients(env);
          const res = await handlePublicAction(action, payload, {
            dbClient,
            authClient,
            env,
            request,
            ctx,
          });
          Object.entries(cors).forEach(([k, v]) => res.headers.set(k, v));
          return res;
        }

        const auth = await getAuthenticatedSession(request, env);
        if (auth.error) {
          return respond({ error: auth.error }, auth.status);
        }

        const res = await handleProtectedAction(action, payload, {
          dbClient: auth.dbClient,
          profile: auth.profile,
          user: auth.user,
          request,
          env,
          ctx,
        });
        Object.entries(cors).forEach(([k, v]) => res.headers.set(k, v));
        return res;
      } catch (err) {
        return respond(
          { error: err?.message || 'Proxy execution failed.' },
          500
        );
      }
    }

    // 5. Fallback to Static Frontend Assets (SPA)
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('OmnEvent Worker Running', { status: 200 });
  },
}; 