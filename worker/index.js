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
  'verifySignUpOtp',
  'resendSignUpOtp',
  'resetPassword',
  'submitAccountPetition',
]);

// Allowed campus facility operating window: 07:00 AM (420m) to 10:00 PM (1320m)
const MIN_FACILITY_MINUTES = 7 * 60;  // 07:00 (7:00 AM)
const MAX_FACILITY_MINUTES = 22 * 60; // 22:00 (10:00 PM)

// Event statuses that permit live attendance check-ins and evaluation unlocks
const ACTIVE_ATTENDANCE_STATUSES = new Set(['approved', 'published']);

// Schema CHECK constraint values
const ALLOWED_AUDIENCE_SCOPES = new Set(['Department-Only', 'Campus-Wide']);

const ALLOWED_APPROVAL_STATUSES = new Set([
  'Pending',
  'Project Proposal Approved',
  'Approved',
  'Published',
  'Completed',
  'Rejected',
  'Cancelled',
]);

const ALLOWED_USER_ACCOUNT_STATUSES = new Set([
  'Active',
  'Inactive',
  'Pending',
]);

const ALLOWED_MASTERLIST_SEMESTERS = new Set([
  '1st Semester',
  '2nd Semester',
  'Summer',
]);

// 5-Year Data Retention threshold (in milliseconds)
const RETENTION_YEARS = 5;
const NEARING_PURGE_WINDOW_DAYS = 30;

// ==========================================================
// Helper Functions
// (Internal utility functions — not HTTP routes or proxy actions)
// ==========================================================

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

  // Matches public.users.account_status CHECK ('Active', 'Inactive', 'Pending')
  const normalizedStatus = String(profile.account_status || '').trim().toLowerCase();
  if (normalizedStatus !== 'active') {
    return { error: `Account is ${profile.account_status}.`, status: 403 };
  }

  return { profile, user: authData.user, dbClient, authClient, status: 200 };
}

// [HELPER] Checks whether a profile's role matches any allowed role keyword.
function hasAllowedRole(profile, allowedKeywords = []) {
  const roleLower = String(profile?.role_name || '').trim().toLowerCase();
  if (!roleLower) return false;
  return allowedKeywords.some((kw) => roleLower.includes(kw.toLowerCase()));
}

// [HELPER] Checks whether a profile or role string belongs to ISSO / Super Admin governance.
function isIssoSuperAdmin(profileOrRoleName) {
  const roleName =
    typeof profileOrRoleName === 'string'
      ? profileOrRoleName
      : String(
        profileOrRoleName?.role_name ||
        (Array.isArray(profileOrRoleName?.roles)
          ? profileOrRoleName.roles[0]?.role_name
          : profileOrRoleName?.roles?.role_name) ||
        ''
      );

  const normalized = roleName.trim().toLowerCase();
  return [
    'isso system admin',
    'isso admin',
    'isso',
    'super admin',
    'system admin',
  ].includes(normalized);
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

// [HELPER] Normalizes semester labels to match masterlists_semester_check ('1st Semester', '2nd Semester', 'Summer').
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
  if (lower.includes('summer')) {
    return 'Summer';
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
  if (cleanSem === 'Summer') {
    return { schoolYear: cleanSY, semester: '2nd Semester' };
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

// [HELPER] Returns numeric semester rank (1st=1, 2nd=2, Summer=3).
function getSemesterOrdinal(semester = '') {
  const s = String(semester || '').trim().toLowerCase();
  if (s.includes('1st')) return 1;
  if (s.includes('2nd')) return 2;
  if (s.includes('summer')) return 3;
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
// [HELPER] Validates event creation payload, academic term, registration fee, and facility clearance payload.
function validateEventCreationPayload(
  payload = {},
  venueRecord = null,
  onlineVenueRecord = null,
  activeTerm = null
) {
  const ev = payload?.event || {};
  const fr = payload?.facilityRequest || null;

  const eventId = String(ev.event_id || '').trim();
  const title = String(ev.title || '').trim();
  const description = String(ev.description || '').trim();
  const schoolYear = normalizeSchoolYear(ev.school_year || '');
  const semester = normalizeSemesterValue(ev.semester || '');
  const audienceScope = normalizeAudienceScope(ev.audience_scope);
  const maxLimit = Number(ev.max_registration_limit);
  const regDeadline = normalizeDateOnly(ev.registration_deadline);

  const isPaidEvent = Boolean(ev.is_paid_event);
  const rawFee = ev.registration_fee;
  let cleanFee = 0;

  const isOnlineEvent =
    String(fr?.clearance_status || '').trim() === 'No Approval Required' ||
    (String(description).includes('[Modality: Online]') && !Number(fr?.venue_id));

  if (
    !eventId ||
    !title ||
    !description ||
    !schoolYear ||
    !semester ||
    !audienceScope ||
    !String(ev.registration_deadline || '').trim()
  ) {
    return { ok: false, error: 'All required event fields must be provided.' };
  }

  if (!ALLOWED_AUDIENCE_SCOPES.has(audienceScope)) {
    return {
      ok: false,
      error: 'Audience scope must be either "Department-Only" or "Campus-Wide".',
    };
  }

  const effectiveActiveTerm = activeTerm || payload?.activeAcademicYear || {
    school_year: schoolYear,
    active_semester: semester,
  };

  if (isPastTerm(schoolYear, semester, effectiveActiveTerm)) {
    return {
      ok: false,
      error: `Cannot create an event for ${semester} (${schoolYear}) because that term has already passed.`,
    };
  }

  if (!Number.isInteger(maxLimit) || maxLimit <= 0) {
    return { ok: false, error: 'Participant limit must be a positive whole number.' };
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

  if (!regDeadline) {
    return {
      ok: false,
      error: 'Registration deadline must be a valid YYYY-MM-DD date.',
    };
  }

  const rawApprovalStatus = String(ev.approval_status || '').trim();
  const approvalStatus = ALLOWED_APPROVAL_STATUSES.has(rawApprovalStatus)
    ? rawApprovalStatus
    : 'Pending';

  const baseEvent = {
    event_id: eventId,
    title,
    description,
    school_year: schoolYear,
    semester,
    audience_scope: audienceScope,
    max_registration_limit: maxLimit,
    is_paid_event: isPaidEvent,
    registration_fee: isPaidEvent ? cleanFee : 0,
    registration_deadline: regDeadline,
    approval_status: approvalStatus,
    evaluation_unlocked: Boolean(ev.evaluation_unlocked),
  };

  if (isOnlineEvent) {
    const resolvedVenueId =
      Number(fr?.venue_id) || Number(onlineVenueRecord?.venue_id) || null;
    if (!Number.isInteger(resolvedVenueId) || resolvedVenueId <= 0) {
      return {
        ok: false,
        error: 'An online venue record is required because facility_clearances.venue_id is NOT NULL.',
      };
    }

    const eventDate =
      normalizeDateOnly(fr?.event_date) || getTodayDateStr();
    const startTime =
      normalizeTimeString(fr?.start_time) || '08:00:00';
    const endTime =
      normalizeTimeString(fr?.end_time) || '17:00:00';

    return {
      ok: true,
      cleanEvent: baseEvent,
      cleanFacilityRequest: {
        venue_id: resolvedVenueId,
        event_date: eventDate,
        start_time: startTime,
        end_time: endTime,
        clearance_status: 'No Approval Required',
        remarks:
          String(fr?.remarks || '').trim() ||
          'Online activity — tracked in schedule; no facility clearance required.',
      },
    };
  }

  const venueId = Number(fr?.venue_id);
  const eventDate = normalizeDateOnly(fr?.event_date);
  const startTime = normalizeTimeString(fr?.start_time);
  const endTime = normalizeTimeString(fr?.end_time);

  if (!Number.isInteger(venueId) || venueId <= 0 || !eventDate || !startTime || !endTime) {
    return {
      ok: false,
      error: 'Venue, valid YYYY-MM-DD event date, start time, and end time are required for campus facility events.',
    };
  }

  if (eventDate < getTodayDateStr()) {
    return {
      ok: false,
      error: 'Campus facility event date cannot be in the past.',
    };
  }

  if (regDeadline > eventDate) {
    return {
      ok: false,
      error: 'Registration deadline cannot be after the event date.',
    };
  }

  const startMins = parseTimeMinutes(startTime);
  const endMins = parseTimeMinutes(endTime);
  if (startMins === null || endMins === null) {
    return { ok: false, error: 'Invalid start or end time format.' };
  }

  if (!isWithinVenueOperatingWindow(startMins, endMins, venueRecord)) {
    return {
      ok: false,
      error: 'Event schedule is outside allowed facility operating hours.',
    };
  }

  if (endMins <= startMins) {
    return { ok: false, error: 'End time must be later than start time.' };
  }

  if (!venueRecord) {
    return { ok: false, error: 'Selected campus venue was not found.' };
  }

  if (venueRecord.is_active === false) {
    return { ok: false, error: `${venueRecord.venue_name} is currently inactive.` };
  }

  const maxVenueCap = Number(venueRecord.max_capacity);
  if (Number.isFinite(maxVenueCap) && maxVenueCap > 0 && maxLimit > maxVenueCap) {
    return {
      ok: false,
      error: `Participant limit (${maxLimit}) must be less than or equal to ${venueRecord.venue_name}'s maximum capacity (${maxVenueCap}).`,
    };
  }

  return {
    ok: true,
    cleanEvent: baseEvent,
    cleanFacilityRequest: {
      venue_id: venueId,
      event_date: eventDate,
      start_time: startTime,
      end_time: endTime,
      clearance_status: 'Draft',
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
      { error: 'Account creation requires an official @dwcc.edu.ph email address.' },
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

  const normalizedRole = String(roleRow.role_name || '').trim().toLowerCase();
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
        { error: `Failed to verify active department masterlist: ${listErr.message}` },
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
        String(e.dwcc_id_number || '').trim().toLowerCase() ===
        dwccIdNumber.toLowerCase()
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
    .select('user_id, dwcc_id_number, email, fullname, account_status, department_id')
    .or(`dwcc_id_number.ilike.${safeDwccId},email.ilike.${safeEmailFilter}`);

  if (existingUsersErr) {
    return jsonResponse(
      { error: `Failed to check existing user accounts: ${existingUsersErr.message}` },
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
    action_performed: `ISSO_ACCOUNT_CREATED|${insertedUser.user_id}|${dwccIdNumber}|${email}|PWD_${
      rawPassword.trim() ? 'SET' : 'TEMP_GENERATED'
    }|MAIL_${passwordPromptEmailSent ? 'SENT' : 'SKIPPED_OR_FAILED'}`.slice(
      0,
      255
    ),
  });

  return jsonResponse({
    data: {
      ...insertedUser,
      password_prompt_email_sent: passwordPromptEmailSent,
      password_prompt_email_error: passwordPromptEmailError,
    },
  });
}

// [HELPER] Updates a campus account (self-edit or other account) and syncs password/email in Auth.
async function updateIssoAccount(dbClient, actorUser, payload) {
  const targetUserId = Number(payload?.user_id);
  if (!targetUserId) {
    return jsonResponse({ error: 'user_id is required.' }, 400);
  }

  const { data: existingUser, error: fetchErr } = await dbClient
    .from('users')
    .select(
      'user_id, auth_user_id, dwcc_id_number, fullname, email, role_id, department_id, account_status, rfid_tag_uid'
    )
    .eq('user_id', targetUserId)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!existingUser) {
    return jsonResponse({ error: 'Target account not found.' }, 404);
  }

  const isSelfEdit = Number(actorUser?.user_id) === Number(existingUser.user_id);
  const fullname = String(payload?.fullname ?? '').trim();
  const email = String(payload?.email ?? '').trim().toLowerCase();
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
  const accountStatus = isSelfEdit
    ? existingUser.account_status
    : payload?.account_status === 'Inactive'
      ? 'Inactive'
      : 'Active';
  const rfidTagUid = isSelfEdit
    ? existingUser.rfid_tag_uid
    : payload?.rfid_tag_uid
      ? String(payload.rfid_tag_uid).trim()
      : null;

  if (!isSelfEdit && (!dwccIdNumber || !roleId)) {
    return jsonResponse({ error: 'ID and role are required.' }, 400);
  }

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
      rfid_tag_uid: rfidTagUid,
    })
    .eq('user_id', targetUserId)
    .select(
      'user_id, auth_user_id, dwcc_id_number, fullname, email, role_id, department_id, account_status, rfid_tag_uid'
    )
    .single();

  if (updateErr) throw updateErr;

  const actionCode = rawPassword
    ? 'ISSO_ACCOUNT_PASSWORD_RESET'
    : 'ISSO_ACCOUNT_UPDATED';

  await dbClient.from('audit_logs').insert({
    user_id: actorUser?.user_id ?? null,
    action_performed: `${actionCode}|${targetUserId}|${dwccIdNumber}|${isSelfEdit ? 'SELF' : 'ADMIN_ASSISTED'
      }|PWD_${rawPassword ? 'UPDATED' : 'UNCHANGED'}`.slice(0, 255),
  });

  return jsonResponse({ data: updatedUser });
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

async function deleteIssoAccount(dbClient, actorUser, payload = {}, env = null) {
  const targetUserId = Number(payload?.user_id ?? payload?.userId);

  if (!targetUserId || Number.isNaN(targetUserId)) {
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
      'user_id, auth_user_id, dwcc_id_number, fullname, email, role_id, department_id, account_status, rfid_tag_uid, roles(role_name)'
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
    targetUser.auth_user_id || (await findAuthUserIdByEmail(adminClient, targetUser.email));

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

  await adminClient.from('audit_logs').insert({
    user_id: actorUser?.user_id ?? null,
    action_performed:
      `ISSO_ACCOUNT_DELETED|${targetUserId}|${targetUser.dwcc_id_number || ''}|${targetUser.email || ''
        }|AUTH_${authDeleted ? 'DELETED' : 'NONE'}`.slice(0, 255),
  });

  return jsonResponse({
    data: {
      deleted_user_id: targetUserId,
      auth_user_id: resolvedAuthUserId,
      auth_deleted: authDeleted,
    },
  });
}

// [HELPER] Creates a new campus department via ISSO Admin API and logs the audit trail.
async function createIssoDepartment(dbClient, actorUser, payload) {
  const departmentCode = String(payload?.department_code || '')
    .trim()
    .toUpperCase();
  const departmentName = String(payload?.department_name || '').trim();

  if (!departmentCode || !departmentName) {
    return jsonResponse(
      { error: 'Department code and department name are required.' },
      400
    );
  }

  const { data: existingDept, error: lookupErr } = await dbClient
    .from('departments')
    .select('department_id, department_code, department_name')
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
    })
    .select('department_id, department_code, department_name')
    .single();

  if (insertErr) throw insertErr;

  await dbClient.from('audit_logs').insert({
    user_id: actorUser?.user_id ?? null,
    action_performed: `ISSO_DEPARTMENT_CREATED|${insertedDept.department_id}|${departmentCode}|${departmentName}`.slice(
      0,
      255
    ),
  });

  return jsonResponse({ data: insertedDept });
}

async function sendPasswordRecoveryViaGmail(dbClient, { email, fullname, redirectTo, isNewAccount = false }) {
  const { data: linkData, error: linkErr } = await dbClient.auth.admin.generateLink({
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

  const { error: fnErr } = await dbClient.functions.invoke('send-reset-password', {
    body: {
      recipientEmail: email,
      fullname,
      resetLink: actionLink,
      isNewAccount,
    },
  });

  if (fnErr) {
    return { sent: false, error: fnErr.message };
  }

  return { sent: true, error: null };
}

const ALLOWED_ACADEMIC_SEMESTERS = new Set([
  '1st Semester',
  '2nd Semester',
  'Summer',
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

// [HELPER] Creates a new academic year row in public.academic_years and logs an audit trail.
async function createAcademicYear(dbClient, actorUser, payload = {}) {
  const schoolYear = normalizeAcademicYearRange(
    payload?.school_year ??
    payload?.schoolYear ??
    (payload?.from_year && payload?.to_year
      ? `${payload.from_year}-${payload.to_year}`
      : '')
  );

  if (!schoolYear) {
    return jsonResponse(
      {
        error:
          'Valid school_year is required (e.g., "2026-2027" with consecutive start and end years).',
      },
      400
    );
  }

  const rawSemester = String(
    payload?.active_semester ?? payload?.activeSemester ?? '1st Semester'
  ).trim();
  const activeSemester = ALLOWED_ACADEMIC_SEMESTERS.has(rawSemester)
    ? rawSemester
    : null;

  if (!activeSemester) {
    return jsonResponse(
      {
        error:
          'Invalid active_semester. Use "1st Semester", "2nd Semester", or "Summer".',
      },
      400
    );
  }

  const startDate =
    payload?.start_date && String(payload.start_date).trim()
      ? String(payload.start_date).trim()
      : null;
  const endDate =
    payload?.end_date && String(payload.end_date).trim()
      ? String(payload.end_date).trim()
      : null;

  if (!isValidAcademicDate(startDate) || !isValidAcademicDate(endDate)) {
    return jsonResponse(
      { error: 'start_date and end_date must be valid YYYY-MM-DD dates.' },
      400
    );
  }

  if (startDate && endDate && startDate > endDate) {
    return jsonResponse(
      { error: 'start_date cannot be later than end_date.' },
      400
    );
  }

  // Always save a newly created academic year/term as active
  const setActive = true;

  const { data: existingYear, error: lookupErr } = await dbClient
    .from('academic_years')
    .select('academic_year_id, school_year, active_semester')
    .eq('school_year', schoolYear)
    .eq('active_semester', activeSemester)
    .maybeSingle();

  if (lookupErr) throw lookupErr;
  if (existingYear) {
    return jsonResponse(
      {
        error: `Academic year "${schoolYear}" (${activeSemester}) already exists.`,
      },
      409
    );
  }

  const { error: deactivateErr } = await dbClient
    .from('academic_years')
    .update({ is_active: false })
    .eq('is_active', true);

  if (deactivateErr) throw deactivateErr;

  const { data: insertedYear, error: insertErr } = await dbClient
    .from('academic_years')
    .insert({
      school_year: schoolYear,
      active_semester: activeSemester,
      start_date: startDate,
      end_date: endDate,
      is_active: setActive,
      created_by: actorUser?.user_id ?? payload?.created_by ?? null,
    })
    .select(
      'academic_year_id, school_year, active_semester, start_date, end_date, is_active, created_by, created_at'
    )
    .single();

  if (insertErr) throw insertErr;

  await dbClient.from('audit_logs').insert({
    user_id: actorUser?.user_id ?? payload?.created_by ?? null,
    action_performed:
      `ISSO_ACADEMIC_YEAR_CREATED|${insertedYear.academic_year_id}|${schoolYear}|${activeSemester}|ACTIVE_YES`.slice(
        0,
        255
      ),
  });

  return jsonResponse({ data: insertedYear });
}

/**
- Ensures the caller is an authenticated adviser and resolves the department_id
- they are allowed to access. Any adviser belonging to `targetDeptId` can access
- all department data for that department.
 */
function resolveAdviserDepartmentScope(profile, payload, options = {}) {
  const { requireDeptId = true } = options;

  if (!hasAllowedRole(profile, ['adviser'])) {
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
  const roleName = String(
    (Array.isArray(profile?.roles) ? profile.roles[0]?.role_name : profile?.roles?.role_name) || ''
  ).toLowerCase();

  const now = new Date();
  const toManilaDateStr = (d) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(d);

  const todayStr = toManilaDateStr(now);
  const tomorrowStr = toManilaDateStr(new Date(now.getTime() + 24 * 60 * 60 * 1000));

  // 1. ISSO: 1-day temporary access expiration warning & 5-year data purge due
  if (isIssoSuperAdmin(profile)) {
    await evaluateIssoPetitionExpirationReminders(dbClient);

    const fiveYearsAgo = new Date(now);
    fiveYearsAgo.setFullYear(now.getFullYear() - 5);

    const { count } = await dbClient
      .from('events')
      .select('event_id', { count: 'exact', head: true })
      .lt('created_at', fiveYearsAgo.toISOString());

    if ((count || 0) > 0) {
      const issoIds = await getUserIdsByRole(dbClient, 'isso');
      const targetIssoIds = issoIds.length > 0 ? issoIds : userId ? [userId] : [];
      if (targetIssoIds.length > 0) {
        await notifyUsers(dbClient, {
          userIds: targetIssoIds,
          title: '5-Year Data Retention Purge Due',
          message: `${count} archived event record(s) have exceeded the 5-year Data Privacy retention period and require purging.`,
          link: '/isso/retention',
          dedupeKey: `isso-purge-due-${todayStr}`,
        });
      }
    }
  }

  // 2. ADVISER: Department data nearing purge (within 30 days of 5-yr mark) & Stale events (>= 5 days)
  if ((roleName.includes('adviser') || roleName.includes('advisor')) && deptId && userId) {
    const fiveYearsAgo = new Date(now);
    fiveYearsAgo.setFullYear(now.getFullYear() - 5);
    const nearingCutoff = new Date(fiveYearsAgo.getTime() + 30 * 24 * 60 * 60 * 1000);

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

    const fiveDaysAgo = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000).toISOString();
    const { data: staleEvents } = await dbClient
      .from('events')
      .select('event_id, title, approval_status, updated_at, created_at')
      .eq('organizing_department_id', deptId)
      .in('approval_status', ['Pending', 'Project Proposal Approved', 'Approved']);

    for (const ev of staleEvents || []) {
      const lastChange = ev.updated_at || ev.created_at;
      if (lastChange && lastChange <= fiveDaysAgo) {
        await notifyUsers(dbClient, {
          userIds: [userId],
          title: 'Event Status Unchanged for 5 Days',
          message: `Event "${ev.title}" (${ev.event_id}) has remained in "${ev.approval_status}" status for 5+ days.`,
          link: '/adviser/events',
          dedupeKey: `adv-stale-${ev.event_id}-${ev.approval_status}-${userId}`,
        });
      }
    }
  }

  // 3. OFFICER: Event nearing (1 day before) & Approved event unpublished for >= 2 days
  if (roleName.includes('officer') && deptId && userId) {
    const { data: deptEvents } = await dbClient
      .from('events')
      .select('event_id, title, approval_status, updated_at, created_at, facility_clearances(event_date)')
      .eq('organizing_department_id', deptId)
      .in('approval_status', ['Approved', 'Published']);

    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();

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

  // 4. STUDENT: Registered event starting tomorrow (1-day-before reminder)
  if (roleName.includes('student') && userId) {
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
          link: '/student/events',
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
      approval_status,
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

const ALLOWED_VALIDATION_STATUSES = new Set([
  'Registered',
  'Payment Rejected',
  'Rejected',
]);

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

async function resolveEventDeliveryMessage(dbClient, eventId, fallbackMessage = '') {
  const direct = String(fallbackMessage || '').trim();
  if (direct) return direct;

  if (!dbClient || !eventId) return '';

  try {
    const { data: tpl } = await dbClient
      .from('certificate_templates')
      .select('delivery_message')
      .eq('event_id', eventId)
      .maybeSingle();

    return String(tpl?.delivery_message || '').trim();
  } catch (err) {
    console.warn('Failed to resolve event delivery message:', err);
    return '';
  }
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

    const queryClient =
      typeof serviceClient !== 'undefined' && serviceClient
        ? serviceClient
        : typeof adminClient !== 'undefined' && adminClient
          ? adminClient
          : dbClient;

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
          approval_status,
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

    // 1. Check if an account already exists in `users`
    const { data: existingUsers, error: existingUsersErr } = await dbClient
      .from('users')
      .select('user_id, dwcc_id_number, email, fullname, account_status, department_id')
      .or(`dwcc_id_number.ilike.${safeDwccId},email.ilike.${safeEmailFilter}`);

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

      // Account exists but is not Active yet (e.g., 'Pending' OTP verification)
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
            'Your email address does not match the email recorded on the active masterlist. \nPlease make sure to use your official dwcc email.',
        },
        403
      );
    }

    const matchedEntry = finalMatchedEntries[0];
    const resolvedDepartmentId =
      departmentId ?? activeListById.get(matchedEntry.masterlist_id)?.department_id ?? null;

    // 3. Create account with initial 'Pending' status until OTP verification succeeds
    const { data: signUpData, error: signUpErr } = await authClient.auth.signUp({
      email,
      password,
      options: {
        data: {
          dwcc_id_number: dwccIdNumber,
          fullname,
          first_name: firstName || null,
          middle_name: middleName || null,
          last_name: lastName || null,
          department_id: resolvedDepartmentId,
          account_status: 'Pending',
        },
      },
    });

    if (signUpErr) {
      return jsonResponse({ error: signUpErr.message }, 400);
    }

    // Ensure public.users row exists with 'Pending' status
    if (signUpData?.user?.id) {
      const safeAuthId = sanitizeFilterValue(signUpData.user.id);
      const { data: existingProfile } = await dbClient
        .from('users')
        .select('user_id')
        .or(`auth_user_id.eq.${safeAuthId},email.ilike.${safeEmailFilter}`)
        .maybeSingle();

      if (!existingProfile) {
        const { data: studentRole } = await dbClient
          .from('roles')
          .select('role_id')
          .ilike('role_name', 'student')
          .maybeSingle();

        await dbClient.from('users').insert({
          auth_user_id: signUpData.user.id,
          dwcc_id_number: dwccIdNumber,
          fullname,
          email,
          department_id: resolvedDepartmentId,
          role_id: studentRole?.role_id ?? null,
          account_status: 'Pending',
        });
      } else {
        await dbClient
          .from('users')
          .update({ account_status: 'Pending' })
          .eq('user_id', existingProfile.user_id);
      }
    }

    if (matchedEntry?.entry_id) {
      const updateFields = { verification_status: 'Matched' };
      if (!normalizeEmailValue(matchedEntry.email || '')) {
        updateFields.email = email;
      }
      await dbClient
        .from('masterlist_entries')
        .update(updateFields)
        .eq('entry_id', matchedEntry.entry_id);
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
        user: signUpData?.user || null,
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

    const email = normalizeEmailValue(payload?.email || '');
    const otp = String(payload?.otp || '').trim();

    if (!email || !otp) {
      return jsonResponse({ error: 'Email and OTP are required.' }, 400);
    }

    const { data: otpRow, error: otpErr } = await dbClient
      .from('signup_otps')
      .select('otp_id, email, otp_hash, expires_at, used_at')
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
        { error: 'No active OTP found for this email. Please request a new OTP.' },
        400
      );
    }

    if (new Date(otpRow.expires_at).getTime() <= Date.now()) {
      return jsonResponse(
        { error: 'This OTP has expired. Please click Resend OTP for a new code.' },
        400
      );
    }

    const incomingHash = await hashOtpValue(otp);
    if (incomingHash !== otpRow.otp_hash) {
      return jsonResponse({ error: 'Invalid OTP code. Please try again.' }, 400);
    }

    const { error: markUsedErr } = await dbClient
      .from('signup_otps')
      .update({ used_at: new Date().toISOString() })
      .eq('otp_id', otpRow.otp_id)
      .is('used_at', null);

    if (markUsedErr) {
      return jsonResponse(
        { error: `Failed to finalize OTP verification: ${markUsedErr.message}` },
        500
      );
    }

    const safeEmail = sanitizeFilterValue(email);
    const { data: userRow, error: userLookupErr } = await dbClient
      .from('users')
      .select('user_id, auth_user_id, email, account_status')
      .ilike('email', safeEmail)
      .maybeSingle();

    if (userLookupErr) {
      return jsonResponse(
        { error: `Failed to load user account: ${userLookupErr.message}` },
        500
      );
    }

    if (userRow?.user_id) {
      const { error: activateErr } = await dbClient
        .from('users')
        .update({ account_status: 'Active' })
        .eq('user_id', userRow.user_id);

      if (activateErr) {
        return jsonResponse(
          { error: `Failed to activate user account: ${activateErr.message}` },
          500
        );
      }
    }

    const authUserId =
      userRow?.auth_user_id || (await findAuthUserIdByEmail(dbClient, email));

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

    await dbClient.from('audit_logs').insert({
      user_id: userRow?.user_id ?? null,
      action_performed: `SIGNUP_OTP_VERIFIED|${email}`.slice(0, 255),
    });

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

    const email = normalizeEmailValue(payload?.email || '');
    const dwccIdNumber = String(
      payload?.dwcc_id_number ?? payload?.dwccId ?? ''
    ).trim();

    if (!email) {
      return jsonResponse({ error: 'Email is required to resend OTP.' }, 400);
    }

    const safeEmail = sanitizeFilterValue(email);
    const { data: userRow } = await dbClient
      .from('users')
      .select('dwcc_id_number, fullname, account_status')
      .ilike('email', safeEmail)
      .maybeSingle();

    if (
      String(userRow?.account_status || '').trim().toLowerCase() === 'active'
    ) {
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

    if (!otpResult.sent) {
      return jsonResponse(
        { error: otpResult.error || 'Unable to resend OTP.' },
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

  return jsonResponse({ error: `Unsupported public action: ${action}` }, 400);
}

// ==========================================================
// Protected Proxy Action Handler (Session Required)
// Order per role: ISSO -> Adviser -> Officers -> Students
// ==========================================================
async function handleProtectedAction(
  action,
  payload,
  { dbClient, profile, user = null, request = null, env = null }
) {
  // Returns the currently authenticated user's profile
  if (action === 'getMyProfile') {
    return jsonResponse({ data: profile });
  }

  // Returns available school years and semesters from masterlists with the top item as active
  if (action === 'getAcademicTerms') {
    const requestedDeptId = Number(
      payload?.departmentId ?? payload?.department_id ?? 0
    );

    const { data: ayRows, error: ayErr } = await dbClient
      .from('academic_years')
      .select(
        'academic_year_id, school_year, active_semester, start_date, end_date, is_active, created_at'
      )
      .order('is_active', { ascending: false })
      .order('start_date', { ascending: false })
      .order('academic_year_id', { ascending: false });

    if (ayErr) {
      return jsonResponse(
        { error: `Failed to load academic years: ${ayErr.message}` },
        500
      );
    }

    const activeRow =
      (ayRows ?? []).find((r) => Boolean(r?.is_active)) || ayRows?.[0] || null;

    const aySchoolYears = Array.from(
      new Set(
        (ayRows ?? [])
          .map((r) => normalizeSchoolYear(r?.school_year))
          .filter(Boolean)
      )
    );

    // Optionally also include any school years already in masterlists for this department
    let mlQuery = dbClient
      .from('masterlists')
      .select('school_year, semester, is_active, uploaded_at, masterlist_id')
      .order('is_active', { ascending: false })
      .order('uploaded_at', { ascending: false });

    if (requestedDeptId > 0) {
      mlQuery = mlQuery.eq('department_id', requestedDeptId);
    }

    const { data: mlRows, error: mlErr } = await mlQuery;
    if (mlErr) {
      return jsonResponse(
        { error: `Failed to load masterlist terms: ${mlErr.message}` },
        500
      );
    }

    const mlSchoolYears = Array.from(
      new Set(
        (mlRows ?? [])
          .map((r) => normalizeSchoolYear(r?.school_year))
          .filter(Boolean)
      )
    );

    const schoolYears = Array.from(
      new Set([...aySchoolYears, ...mlSchoolYears])
    );

    const semesters = Array.from(
      new Set(
        [
          activeRow?.active_semester,
          ...(ayRows ?? []).map((r) => r?.active_semester),
          ...(mlRows ?? []).map((r) => r?.semester),
          '1st Semester',
          '2nd Semester',
          'Summer',
        ]
          .map((s) => String(s || '').trim())
          .filter(Boolean)
      )
    );

    const safeSchoolYears =
      schoolYears.length > 0 ? schoolYears : ['2026-2027', '2025-2026'];

    const activeSchoolYear =
      normalizeSchoolYear(activeRow?.school_year) || safeSchoolYears[0];

    const activeSemester =
      String(activeRow?.active_semester || '').trim() ||
      semesters[0] ||
      '1st Semester';

    return jsonResponse({
      data: {
        schoolYears: safeSchoolYears,
        semesters,
        activeSchoolYear,
        activeSemester,
      },
    });
  }

  // Resolves active masterlist metadata and available terms
  if (action === 'getActiveMasterlistTerm') {
    const requestedDeptId = Number(payload?.departmentId ?? profile?.department_id ?? 0);
    const termCtx = await resolveMasterlistTermContext(dbClient, requestedDeptId);

    if (termCtx.error) {
      return jsonResponse(
        { error: `Failed to query masterlists: ${termCtx.error}` },
        500
      );
    }

    return jsonResponse({
      data: {
        activeMasterlist: termCtx.activeMasterlist,
        masterlists: termCtx.masterlists,
        availableSchoolYears: termCtx.availableSchoolYears,
        availableSemesters: termCtx.availableSemesters,
      },
    });
  }

  // Loads current user's notifications & unread count (all roles)
  if (action === 'getMyNotifications' || action === 'getStudentNotifications') {
    const userId = Number(profile?.user_id || 0);
    if (!userId) {
      return jsonResponse({ error: 'User profile ID not found.' }, 400);
    }

    if (isIssoSuperAdmin(profile)) {
      await evaluateIssoPetitionExpirationReminders(dbClient);
    }

    await evaluateScheduledNotifications(dbClient, profile);

    const limit = Math.min(Number(payload?.limit || 50), 100);
    const { data: rows, error } = await dbClient
      .from('notifications')
      .select('notification_id, channel, title, message_body, link_url, is_read, sent_status, sent_at')
      .eq('user_id', userId)
      .order('sent_at', { ascending: false })
      .limit(limit);

    if (error) {
      return jsonResponse({ error: `Failed to load notifications: ${error.message}` }, 500);
    }

    const notifications = rows ?? [];
    const unreadCount = notifications.filter((n) => !n.is_read).length;

    return jsonResponse({
      data: {
        notifications,
        unreadCount,
      },
    });
  }

  // Marks one or all notifications as read for the current user (all roles)
  if (
    action === 'markNotificationRead' ||
    action === 'markAllNotificationsRead' ||
    action === 'markStudentNotificationsRead'
  ) {
    const userId = Number(profile?.user_id || 0);
    if (!userId) {
      return jsonResponse({ error: 'User profile ID not found.' }, 400);
    }

    const notificationId =
      action !== 'markAllNotificationsRead' && payload?.notificationId
        ? Number(payload.notificationId)
        : null;

    let query = dbClient
      .from('notifications')
      .update({ is_read: true })
      .eq('user_id', userId);

    if (notificationId) {
      query = query.eq('notification_id', notificationId);
    } else {
      query = query.eq('is_read', false);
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
        'petition_id, user_id, reason, status, reviewed_by_admin_id, submitted_at',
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
    const roleName = String(roleObj?.role_name || '').trim() || 'Unassigned';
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

    // 4. Record audit log entry (matched to your public.audit_logs columns)
    try {
      await dbClient.from('audit_logs').insert({
        user_id: profile.user_id,
        action_performed: `SYSTEM_HEALTH_CHECK|${profile.dwcc_id_number || profile.user_id
          }|${Date.now() - startedAt}ms`.slice(0, 255),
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

    return jsonResponse({
      data: {
        overallStatus,
        latencyMs: totalLatencyMs,
        checkedAt: new Date().toISOString(),
        checkedBy: {
          user_id: profile.user_id,
          dwcc_id_number: profile.dwcc_id_number,
          role_name: profile.role_name,
        },
        checks,
      },
    });
  }

  // Loads all accounts, roles, and departments for ISSO Account Management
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
        created_at,
        roles (
          role_id,
          role_name
        ),
        departments (
          department_id,
          department_code,
          department_name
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
      .select('department_id, department_code, department_name')
      .order('department_code', { ascending: true }),
    dbClient
      .from('academic_years')
      .select(
        'academic_year_id, school_year, active_semester, start_date, end_date, is_active, created_at'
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
      rfid_tag_uid: row.rfid_tag_uid || '',
      created_at: row.created_at || null,
      role_name: roleObj?.role_name || 'User',
      department_code: deptObj?.department_code || '—',
      department_name: deptObj?.department_name || 'Campus-Wide',
    };
  });

  const ayList = Array.isArray(academicYearsRows) ? academicYearsRows : [];
  const activeAyRow =
    ayList.find((r) => Boolean(r?.is_active)) || ayList[0] || null;
  const activeAcademicYear = String(activeAyRow?.school_year || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();
  const activeSemester = String(activeAyRow?.active_semester || '').trim();

  return jsonResponse({
    data: {
      users: normalizedUsers,
      roles: rolesRows || [],
      departments: departmentsRows || [],
      academicYears: ayList,
      activeAcademicYear,
      activeSemester,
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
    return updateIssoAccount(dbClient, profile, payload);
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

    const targetUserId = Number(payload?.user_id);
    const nextStatus =
      payload?.next_status === 'Inactive' ? 'Inactive' : 'Active';

    if (!targetUserId) {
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
      .select('user_id, fullname, email, department_id, role_id, account_status, roles(role_name)')
      .eq('user_id', targetUserId)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!targetUser) {
      return jsonResponse({ error: 'Target account not found.' }, 404);
    }

    const targetRoleName = Array.isArray(targetUser.roles)
      ? targetUser.roles[0]?.role_name
      : targetUser.roles?.role_name;

    const normalizedRole = String(targetRoleName || '').trim().toLowerCase();
    const isOfficer = normalizedRole.includes('officer');
    const isAdviser =
      normalizedRole.includes('adviser') || normalizedRole.includes('advisor');

    // Block closing Adviser or Officer accounts if they still have ongoing events
    if (nextStatus === 'Inactive' && (isOfficer || isAdviser)) {
      const ONGOING_EVENT_STATUSES = [
        'Pending',
        'Project Proposal Approved',
        'Approved',
        'Published',
      ];

      let eventsQuery = dbClient
        .from('events')
        .select('event_id, title, approval_status')
        .in('approval_status', ONGOING_EVENT_STATUSES);

      if (isOfficer && isAdviser) {
        eventsQuery = eventsQuery.or(
          `created_by_officer_id.eq.${targetUser.user_id},approved_by_adviser_id.eq.${targetUser.user_id}`
        );
      } else if (isOfficer) {
        eventsQuery = eventsQuery.eq('created_by_officer_id', targetUser.user_id);
      } else if (isAdviser) {
        eventsQuery = eventsQuery.eq('approved_by_adviser_id', targetUser.user_id);
      }

      const { data: ongoingEvents, error: eventsErr } = await eventsQuery;
      if (eventsErr) throw eventsErr;

      if (ongoingEvents && ongoingEvents.length > 0) {
        const sampleList = ongoingEvents
          .slice(0, 3)
          .map((ev) => `${ev.event_id} (${ev.approval_status})`)
          .join(', ');

        return jsonResponse(
          {
            error: `Cannot close account while there are ongoing events (${ongoingEvents.length}): ${sampleList}. Complete, reject, or cancel them first.`,
          },
          400
        );
      }
    }

    const { data: updatedUser, error: updateErr } = await dbClient
      .from('users')
      .update({ account_status: nextStatus })
      .eq('user_id', targetUserId)
      .select('user_id, fullname, email, account_status')
      .single();

    if (updateErr) throw updateErr;

    await dbClient.from('audit_logs').insert({
      user_id: profile?.user_id ?? null,
      action_performed: `${nextStatus === 'Inactive' ? 'ISSO_ACCOUNT_CLOSED' : 'ISSO_ACCOUNT_REOPENED'
        }|${targetUserId}|${targetUser.email}`.slice(0, 255),
    });

    // Notify department Adviser(s) when an Officer account is closed or reopened by ISSO
    if (isOfficer && targetUser.department_id) {
      const adviserIds = await getUserIdsByRole(
        dbClient,
        'adviser',
        targetUser.department_id
      );

      if (adviserIds.length > 0) {
        const isClosed = nextStatus === 'Inactive';
        await notifyUsers(dbClient, {
          userIds: adviserIds,
          title: isClosed
            ? 'Officer Account Closed by ISSO'
            : 'Officer Account Reopened by ISSO',
          message: isClosed
            ? `Department officer account for ${targetUser.fullname} (${targetUser.email}) has been closed by ISSO.`
            : `Department officer account for ${targetUser.fullname} (${targetUser.email}) has been reopened by ISSO.`,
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
        .select('user_id, dwcc_id_number, fullname, email, account_status, department_id, created_at')
        .in('user_id', userIds);

      if (usersErr) {
        return jsonResponse({ error: usersErr.message }, 500);
      }

      usersById = new Map((userRows || []).map((u) => [Number(u.user_id), u]));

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

      // Prefer persisted access_expires_at; fall back to submitted_at + 7 days for legacy rows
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

    const petitionId = Number(payload?.petition_id);
    const decision = String(payload?.decision || '').trim(); // 'Approved' | 'Rejected'

    if (!petitionId || !['Approved', 'Rejected'].includes(decision)) {
      return jsonResponse(
        { error: 'Valid petition_id and decision (Approved or Rejected) are required.' },
        400
      );
    }

    const { data: existingPetition, error: fetchErr } = await dbClient
      .from('account_petitions')
      .select('petition_id, user_id, status, submitted_at')
      .eq('petition_id', petitionId)
      .single();

    if (fetchErr || !existingPetition) {
      return jsonResponse(
        { error: fetchErr?.message || 'Petition not found.' },
        404
      );
    }

    const baseMs = Date.now();
    const accessExpiresAt =
      decision === 'Approved'
        ? new Date(baseMs + 7 * 24 * 60 * 60 * 1000).toISOString()
        : null;

    const { data: updatedPetition, error: updateErr } = await dbClient
      .from('account_petitions')
      .update({
        status: decision,
        reviewed_by_admin_id: profile?.user_id ?? null,
        access_expires_at: accessExpiresAt,
      })
      .eq('petition_id', petitionId)
      .select(
        'petition_id, user_id, active_email, status, reviewed_by_admin_id, submitted_at, access_expires_at'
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
        .select('user_id, dwcc_id_number, fullname')
        .eq('user_id', existingPetition.user_id)
        .maybeSingle();

      if (targetUser) {
        alumnusLabel = targetUser.fullname || alumnusLabel;
        idLabel = targetUser.dwcc_id_number || idLabel;
      }

      if (decision === 'Approved') {
        await dbClient
          .from('users')
          .update({ account_status: 'Active' })
          .eq('user_id', existingPetition.user_id);
      }
    }

    const logPrefix =
      decision === 'Approved' ? 'ISSO_PETITION_APPROVED' : 'ISSO_PETITION_REJECTED';

    await dbClient.from('audit_logs').insert({
      user_id: profile?.user_id ?? null,
      action_performed: `${logPrefix}|${idLabel}|${alumnusLabel}|7_DAYS_READ_ONLY`,
    });

    return jsonResponse({
      data: {
        ...updatedPetition,
        petition_status: updatedPetition.status,
        access_expires_at: updatedPetition.access_expires_at ?? accessExpiresAt,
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
    const cutoffIso = new Date(nowMs - 5 * 365.25 * 24 * 60 * 60 * 1000).toISOString();

    const [
      { data: eventRows, error: evtErr },
      { data: regRows, error: regErr },
      { data: attRows, error: attErr },
      { data: evalRows, error: evalErr },
      { data: certRows, error: certErr },
      { data: deptRows, error: deptErr },
      { data: userRows, error: userErr },
    ] = await Promise.all([
      dbClient
        .from('events')
        .select('event_id, title, audience_scope, organizing_department_id, created_at')
        .order('created_at', { ascending: false }),
      dbClient
        .from('event_registrations')
        .select('registration_id, event_id, student_id, registration_status, registration_timestamp')
        .order('registration_timestamp', { ascending: false }),
      dbClient
        .from('attendance_logs')
        .select('attendance_id, event_id, student_id, participant_type, check_in_timestamp')
        .order('check_in_timestamp', { ascending: false }),
      dbClient
        .from('evaluation_responses')
        .select('response_id, event_id, student_id, answer_text, submitted_at')
        .order('submitted_at', { ascending: false }),
      dbClient
        .from('issued_certificates')
        .select('certificate_id, certificate_code, event_id, student_id, issued_student_fullname, issued_at')
        .order('issued_at', { ascending: false }),
      dbClient.from('departments').select('department_id, department_code, department_name'),
      dbClient.from('users').select('user_id, dwcc_id_number, fullname, department_id'),
    ]);

    const firstErr = evtErr || regErr || attErr || evalErr || certErr || deptErr || userErr;
    if (firstErr) {
      return jsonResponse({ error: firstErr.message }, 500);
    }

    const deptMap = new Map(
      (deptRows || []).map((d) => [Number(d.department_id), d.department_code || d.department_name])
    );
    const userMap = new Map((userRows || []).map((u) => [Number(u.user_id), u]));
    const eventMap = new Map((eventRows || []).map((e) => [String(e.event_id), e]));

    const eventsDataset = (eventRows || []).map((e) => {
      const deptCode = deptMap.get(Number(e.organizing_department_id)) || e.audience_scope || 'Campus';
      const meta = buildRetentionMeta(e.created_at, nowMs);
      return {
        record_key: `events:${e.event_id}`,
        id: e.event_id,
        title: e.title || e.event_id,
        code: e.event_id,
        category: deptCode,
        record_date: e.created_at,
        ...meta,
      };
    });

    const registrationsDataset = (regRows || []).map((r) => {
      const student = userMap.get(Number(r.student_id));
      const evt = eventMap.get(String(r.event_id));
      const deptCode = deptMap.get(Number(student?.department_id)) || 'Student';
      const meta = buildRetentionMeta(r.registration_timestamp, nowMs);
      return {
        record_key: `registrations:${r.registration_id}`,
        id: `REG-${r.registration_id}`,
        title: student?.fullname || `Student #${r.student_id}`,
        code: r.event_id || `REG-${r.registration_id}`,
        category: deptCode,
        record_date: r.registration_timestamp,
        subtitle: evt?.title || r.registration_status || 'Registered',
        ...meta,
      };
    });

    const attendanceDataset = (attRows || []).map((a) => {
      const student = userMap.get(Number(a.student_id));
      const deptCode = deptMap.get(Number(student?.department_id)) || a.participant_type || 'Attendee';
      const meta = buildRetentionMeta(a.check_in_timestamp, nowMs);
      return {
        record_key: `attendance:${a.attendance_id}`,
        id: `ATT-${a.attendance_id}`,
        title: student?.fullname || `Attendee #${a.student_id}`,
        code: a.event_id || `ATT-${a.attendance_id}`,
        category: deptCode,
        record_date: a.check_in_timestamp,
        subtitle: a.participant_type || 'Check-in',
        ...meta,
      };
    });

    const evaluationsDataset = (evalRows || []).map((ev) => {
      const student = userMap.get(Number(ev.student_id));
      const deptCode = deptMap.get(Number(student?.department_id)) || 'Evaluation';
      const meta = buildRetentionMeta(ev.submitted_at, nowMs);
      return {
        record_key: `evaluations:${ev.response_id}`,
        id: `EVAL-${ev.response_id}`,
        title: student?.fullname || `Respondent #${ev.student_id}`,
        code: ev.event_id || `EVAL-${ev.response_id}`,
        category: deptCode,
        record_date: ev.submitted_at,
        subtitle: ev.answer_text || 'Submitted response',
        ...meta,
      };
    });

    const certificatesDataset = (certRows || []).map((c) => {
      const student = userMap.get(Number(c.student_id));
      const deptCode = deptMap.get(Number(student?.department_id)) || 'Certificate';
      const meta = buildRetentionMeta(c.issued_at, nowMs);
      return {
        record_key: `certificates:${c.certificate_id}`,
        id: c.certificate_code || `CERT-${c.certificate_id}`,
        title: c.issued_student_fullname || student?.fullname || `Recipient #${c.student_id}`,
        code: c.event_id || c.certificate_code,
        category: deptCode,
        record_date: c.issued_at,
        ...meta,
      };
    });

    const datasets = {
      events: eventsDataset,
      registrations: registrationsDataset,
      attendance: attendanceDataset,
      evaluations: evaluationsDataset,
      certificates: certificatesDataset,
    };

    const allRecords = Object.values(datasets).flat();
    const expiredTotal = allRecords.filter((r) => r.is_expired).length;
    const expiringSoonTotal = allRecords.filter((r) => r.is_expiring_soon).length;

    return jsonResponse({
      data: {
        cutoff_date: cutoffIso,
        calculated_at: new Date(nowMs).toISOString(),
        expired_total: expiredTotal,
        expiring_soon_total: expiringSoonTotal,
        counts: {
          events: eventsDataset.length,
          registrations: registrationsDataset.length,
          attendance: attendanceDataset.length,
          evaluations: evaluationsDataset.length,
          certificates: certificatesDataset.length,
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

    const tab = String(payload?.tab || 'events').trim();
    const format = String(payload?.format || 'csv').trim().toUpperCase();
    const recordCount = Number(payload?.record_count || 0);

    await dbClient.from('audit_logs').insert({
      user_id: profile?.user_id ?? null,
      action_performed: `ISSO_RETENTION_EXPORT|${tab.toUpperCase()}|${format}|${recordCount}_RECORDS`,
    });

    return jsonResponse({ data: { ok: true } });
  }

  // Permanently purges records older than 5 years for the selected dataset tab
  if (action === 'purgeIssoExpiredData') {
    if (!isIssoSuperAdmin(profile)) {
      return jsonResponse(
        { error: 'Forbidden: ISSO Super Admin access required.' },
        403
      );
    }

    const tab = String(payload?.tab || '').trim();
    const fiveYearsAgoIso = new Date(
      Date.now() - 5 * 365.25 * 24 * 60 * 60 * 1000
    ).toISOString();

    const tabConfigMap = {
      events: { table: 'events', dateCol: 'created_at', label: 'Events & Proposals' },
      registrations: { table: 'event_registrations', dateCol: 'registration_timestamp', label: 'Event Registrations' },
      attendance: { table: 'attendance_logs', dateCol: 'check_in_timestamp', label: 'Attendance Logs' },
      evaluations: { table: 'evaluation_responses', dateCol: 'submitted_at', label: 'Evaluation Responses' },
      certificates: { table: 'issued_certificates', dateCol: 'issued_at', label: 'Issued Certificates' },
    };

    const cfg = tabConfigMap[tab];
    if (!cfg) {
      return jsonResponse({ error: 'Invalid retention dataset tab.' }, 400);
    }

    // 1. Identify affected departments before purging so their Advisers can be notified
    const deptCounts = new Map();
    if (cfg.table === 'events') {
      const { data: expEvents } = await dbClient
        .from('events')
        .select('organizing_department_id')
        .lt(cfg.dateCol, fiveYearsAgoIso);

      for (const row of expEvents || []) {
        const dId = Number(row.organizing_department_id || 0);
        if (dId) deptCounts.set(dId, (deptCounts.get(dId) || 0) + 1);
      }
    } else {
      const { data: expRows } = await dbClient
        .from(cfg.table)
        .select('event_id, events(organizing_department_id)')
        .lt(cfg.dateCol, fiveYearsAgoIso);

      for (const row of expRows || []) {
        const ev = Array.isArray(row.events) ? row.events[0] : row.events;
        const dId = Number(ev?.organizing_department_id || 0);
        if (dId) deptCounts.set(dId, (deptCounts.get(dId) || 0) + 1);
      }
    }

    // 2. Permanently purge the expired records
    const { data: deletedRows, error: delErr } = await dbClient
      .from(cfg.table)
      .delete()
      .lt(cfg.dateCol, fiveYearsAgoIso)
      .select('*');

    if (delErr) {
      return jsonResponse({ error: delErr.message }, 400);
    }

    const purgedCount = Array.isArray(deletedRows) ? deletedRows.length : 0;

    await dbClient.from('audit_logs').insert({
      user_id: profile?.user_id ?? null,
      action_performed: `ISSO_RETENTION_PURGE|${cfg.table}|${purgedCount}_DELETED`,
    });

    // 3. Notify each affected department's Adviser(s)
    if (purgedCount > 0 && deptCounts.size > 0) {
      for (const [deptId, countForDept] of deptCounts.entries()) {
        const adviserIds = await getUserIdsByRole(dbClient, 'adviser', deptId);
        if (adviserIds.length > 0) {
          await notifyUsers(dbClient, {
            userIds: adviserIds,
            title: 'Department Old Data Purged',
            message: `${countForDept} expired ${cfg.label.toLowerCase()} record(s) from your department (over 5 years old) have been purged by ISSO under data retention policy.`,
            link: '/adviser/events',
          });
        }
      }
    }

    return jsonResponse({
      data: {
        purged_count: purgedCount,
        table: cfg.table,
      },
    });
  }

  // Loads immutable system audit logs with user attribution for ISSO System Audit Logs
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
        .select('user_id, fullname, dwcc_id_number'),
    ]);

    if (logsErr || usersErr) {
      return jsonResponse(
        {
          error:
            logsErr?.message ||
            usersErr?.message ||
            'Failed to load system audit logs.',
        },
        500
      );
    }

    const usersById = new Map(
      (usersRows || []).map((u) => [Number(u.user_id), u])
    );

    const enrichedLogs = (logsRows || []).map((row) => {
      const actor =
        row.user_id !== null && row.user_id !== undefined
          ? usersById.get(Number(row.user_id)) || null
          : null;

      return {
        log_id: row.log_id,
        user_id: row.user_id ?? null,
        action_performed: row.action_performed || '',
        logged_at: row.logged_at,
        actor_name: actor?.fullname || 'System',
        actor_dwcc_id: actor?.dwcc_id_number || null,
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

  if (action === 'createAcademicYear') {
    if (!isIssoSuperAdmin(profile)) {
      return jsonResponse(
        { error: 'Forbidden: ISSO Super Admin access required.' },
        403
      );
    }
    return await createAcademicYear(dbClient, profile, payload);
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
  // 2. Department Adviser Functions
  // ==========================================================
  // Loads department-scoped KPIs, upcoming events, evaluation summary, and audit logs for the selected term
  if (action === 'getAdviserOverviewData') {
    const scope = resolveAdviserDepartmentScope(profile, payload);
    if (!scope.ok) return scope.response;
    const deptId = scope.deptId;

    const targetSY = normalizeSchoolYear(
      payload?.school_year ?? payload?.schoolYear ?? ''
    );
    const targetSemester = String(payload?.semester ?? '').trim();

    const [
      { data: deptRow, error: deptErr },
      { data: deptUsers, error: usersErr },
      { data: deptEventsData, error: eventsErr },
      { data: auditLogsData, error: auditErr },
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
          organizing_department_id,
          approved_by_adviser_id,
          approval_status,
          evaluation_unlocked,
          created_at,
          departments:organizing_department_id ( department_id, department_name, department_code ),
          facility_clearances (
            clearance_id,
            venue_id,
            event_date,
            start_time,
            end_time,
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
          : primaryFc?.venues;
        const deptObj = Array.isArray(ev.departments)
          ? ev.departments[0]
          : ev.departments;

        const eventDateStr = String(primaryFc?.event_date || '').slice(0, 10);
        const isPast = Boolean(eventDateStr && eventDateStr < todayStr);
        const rawStatus = String(ev.approval_status || 'Pending').trim();
        const rawLower = rawStatus.toLowerCase();

        let displayStatus = rawStatus || 'Pending';
        if (
          rawLower === 'completed' ||
          (isPast && ['approved', 'published'].includes(rawLower))
        ) {
          displayStatus = 'Completed';
        } else if (rawLower === 'published') {
          displayStatus = 'Published';
        } else if (rawLower === 'approved') {
          displayStatus = 'Approved';
        } else if (rawLower === 'project proposal approved') {
          displayStatus = 'Project Proposal Approved';
        } else if (['rejected', 'declined'].includes(rawLower)) {
          displayStatus = 'Rejected';
        } else if (['cancelled', 'canceled'].includes(rawLower)) {
          displayStatus = 'Cancelled';
        } else if (
          ['pending', 'pending queue', 'pending review'].includes(rawLower)
        ) {
          displayStatus = 'Pending';
        } else if (!isPast && eventDateStr) {
          displayStatus = 'Upcoming';
        }

        return {
          event_id: ev.event_id,
          event_title: ev.title,
          title: ev.title,
          event_date: primaryFc?.event_date || null,
          start_time: primaryFc?.start_time || null,
          venue_name: venueObj?.venue_name || 'Campus Facility',
          organizer_name:
            deptObj?.department_name || deptRow?.department_name || 'Department',
          approved_by_adviser_id: ev.approved_by_adviser_id ?? null,
          display_status: displayStatus,
        };
      });

    const eventIds = termEvents.map((e) => e.event_id).filter(Boolean);

    let responsesCount = 0;
    let participantsCount = 0;
    let certificatesDistributed = 0;
    let averageRating = 0;

    if (eventIds.length > 0) {
      const [regsRes, evalsRes, certsRes] = await Promise.all([
        dbClient
          .from('event_registrations')
          .select('registration_id, registration_status')
          .in('event_id', eventIds),
        dbClient
          .from('evaluation_responses')
          .select('*')
          .in('event_id', eventIds),
        dbClient
          .from('issued_certificates')
          .select('certificate_id')
          .in('event_id', eventIds),
      ]);

      if (!regsRes.error && Array.isArray(regsRes.data)) {
        participantsCount = regsRes.data.filter(
          (r) =>
            String(r.registration_status || '').trim().toLowerCase() !==
            'cancelled'
        ).length;
      }

      if (!evalsRes.error && Array.isArray(evalsRes.data)) {
        const uniqueRespondents = new Set(
          evalsRes.data.map((r) =>
            r.student_id != null
              ? `stu-${r.student_id}`
              : `row-${r.response_id ?? r.evaluation_id ?? Math.random()}`
          )
        );
        responsesCount = uniqueRespondents.size;

        const ratings = evalsRes.data
          .map((row) =>
            Number(
              row.likert_rating ??
              row.rating_value ??
              row.rating ??
              row.score ??
              row.answer_text ??
              0
            )
          )
          .filter((n) => Number.isFinite(n) && n >= 1 && n <= 5);
        if (ratings.length > 0) {
          averageRating =
            ratings.reduce((sum, val) => sum + val, 0) / ratings.length;
        }
      }

      if (!certsRes.error && Array.isArray(certsRes.data)) {
        certificatesDistributed = certsRes.data.length;
      }
    }

    const completedEvents = termEvents.filter(
      (e) => e.display_status === 'Completed'
    ).length;
    const upcomingEventsCount = termEvents.filter((e) =>
      [
        'Upcoming',
        'Pending',
        'Project Proposal Approved',
        'Approved',
        'Published',
      ].includes(e.display_status)
    ).length;
    const evaluationResponsePct =
      participantsCount > 0
        ? Math.min(100, Math.round((responsesCount / participantsCount) * 100))
        : 0;

    const EXCLUDED_OVERVIEW_STATUSES = new Set([
      'rejected',
      'declined',
      'cancelled',
      'canceled',
    ]);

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
        return eventIds.some((id) => actionStr.includes(String(id)));
      })
      .slice(0, 4)
      .map((row) => {
        const actor = deptUsersById.get(Number(row.user_id)) || null;
        return {
          ...row,
          actor_name: actor?.fullname || 'Department Officer',
        };
      });

    return jsonResponse({
      data: {
        department: deptRow || {
          department_id: deptId,
          department_name:
            profile?.departments?.department_name ||
            'School of Information Technology',
          department_code: profile?.departments?.department_code || 'SIT',
        },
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
  const allowedStatuses = new Set(['Active', 'Inactive', 'Pending']);
  const accountStatus = allowedStatuses.has(rawStatus)
    ? rawStatus
    : 'Active';
  const rfidTagUid = String(payload?.rfid_tag_uid || '').trim() || null;

  let roleId = payload?.role_id ? Number(payload.role_id) : null;
  if (!roleId) {
    const { data: officerRole } = await dbClient
      .from('roles')
      .select('role_id')
      .ilike('role_name', '%officer%')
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

  // Block reuse if an Active account in public.users already holds this email
  const { data: activeUserWithEmail, error: activeLookupErr } = await dbClient
    .from('users')
    .select('user_id, account_status')
    .ilike('email', email)
    .eq('account_status', 'Active')
    .maybeSingle();

  if (activeLookupErr) {
    return jsonResponse({ error: activeLookupErr.message }, 400);
  }
  if (activeUserWithEmail) {
    return jsonResponse(
      {
        error:
          'This email belongs to an Active account. Inactivate the current officer account first before reusing this email.',
      },
      400
    );
  }

  let authUserId = null;
  let reusedExistingAuth = false;

  const { data: authCreated, error: authErr } =
    await dbClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        fullname,
        dwcc_id_number: dwccIdNumber,
      },
    });

  if (authErr || !authCreated?.user?.id) {
    const isAlreadyRegistered = /already been registered|already exists|email_exists/i.test(
      String(authErr?.message || '')
    );

    if (!isAlreadyRegistered || typeof findAuthUserIdByEmail !== 'function') {
      return jsonResponse(
        { error: authErr?.message || 'Failed to create auth account.' },
        400
      );
    }

    const existingAuthId = await findAuthUserIdByEmail(dbClient, email);
    if (!existingAuthId) {
      return jsonResponse(
        {
          error:
            authErr?.message ||
            'A user with this email address has already been registered.',
        },
        400
      );
    }

    const { data: authUpdated, error: authUpdateErr } =
      await dbClient.auth.admin.updateUserById(existingAuthId, {
        password,
        email_confirm: true,
        user_metadata: {
          fullname,
          dwcc_id_number: dwccIdNumber,
        },
      });

    if (authUpdateErr || !authUpdated?.user?.id) {
      return jsonResponse(
        {
          error:
            authUpdateErr?.message ||
            'Failed to update existing auth account for reuse.',
        },
        400
      );
    }

    authUserId = authUpdated.user.id;
    reusedExistingAuth = true;
  } else {
    authUserId = authCreated.user.id;
  }

  const { data: createdUser, error: insertErr } = await dbClient
    .from('users')
    .upsert(
      {
        auth_user_id: authUserId,
        dwcc_id_number: dwccIdNumber,
        fullname,
        email,
        role_id: roleId,
        department_id: adviserDeptId,
        account_status: accountStatus,
        rfid_tag_uid: rfidTagUid,
      },
      { onConflict: 'auth_user_id' }
    )
    .select(
      'user_id, auth_user_id, dwcc_id_number, fullname, email, department_id, role_id, account_status, created_at'
    )
    .single();

  if (insertErr) {
    if (!reusedExistingAuth && authUserId) {
      await dbClient.auth.admin.deleteUser(authUserId).catch(() => {});
    }
    return jsonResponse({ error: insertErr.message }, 400);
  }

  await dbClient.from('audit_logs').insert({
    user_id: profile?.user_id ?? null,
    action_performed:
      `ADVISER_OFFICER_CREATED|${createdUser.user_id}|${dwccIdNumber}|${fullname}|${accountStatus}`.slice(
        0,
        255
      ),
  });

  return jsonResponse({
    data: {
      ...createdUser,
      temporary_password: password,
    },
  });
}

  if (action === 'updateAdviserOfficerAccess') {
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

  const targetUserId = Number(payload?.userId ?? payload?.user_id ?? 0);
  const rawNextStatus = String(
    payload?.account_status ??
      payload?.accountStatus ??
      (payload?.grantAccess === false ? 'Inactive' : 'Active')
  ).trim();

  if (!targetUserId) {
    return jsonResponse({ error: 'Officer user_id is required.' }, 400);
  }

  if (rawNextStatus !== 'Active' && rawNextStatus !== 'Inactive') {
    return jsonResponse(
      { error: 'Invalid account_status. Must be Active or Inactive.' },
      400
    );
  }

  const { data: targetUser, error: fetchErr } = await dbClient
    .from('users')
    .select(
      'user_id, auth_user_id, dwcc_id_number, fullname, email, department_id, role_id, account_status, roles(role_name)'
    )
    .eq('user_id', targetUserId)
    .eq('department_id', adviserDeptId)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!targetUser) {
    return jsonResponse(
      { error: 'Officer account not found in your department.' },
      404
    );
  }

  const targetRoleName = String(
    targetUser?.roles?.role_name || payload?.targetRole || ''
  ).toLowerCase();
  if (!targetRoleName.includes('officer')) {
    return jsonResponse(
      { error: 'Target account is not a Department Officer.' },
      400
    );
  }

  if (rawNextStatus === 'Inactive') {
    const originalEmail = String(targetUser.email || '').trim().toLowerCase();
    const releasedEmail = originalEmail.startsWith('retired+')
      ? originalEmail
      : `retired+${targetUser.user_id}.${Date.now()}.${originalEmail}`;

    const { data: updatedInactive, error: updateErr } = await dbClient
      .from('users')
      .update({
        account_status: 'Inactive',
        auth_user_id: null,
        email: releasedEmail,
      })
      .eq('user_id', targetUserId)
      .eq('department_id', adviserDeptId)
      .select(
        'user_id, auth_user_id, dwcc_id_number, fullname, email, department_id, role_id, account_status'
      )
      .single();

    if (updateErr) throw updateErr;

    await dbClient.from('audit_logs').insert({
      user_id: profile?.user_id ?? null,
      action_performed:
        `ADVISER_OFFICER_INACTIVATED|${updatedInactive.user_id}|${updatedInactive.dwcc_id_number}|${originalEmail}|EMAIL_RELEASED`.slice(
          0,
          255
        ),
    });

    return jsonResponse({
      data: {
        ...updatedInactive,
        released_email: originalEmail,
        email_released_for_reuse: true,
      },
    });
  }

  // Reactivating: check if an Active user already holds this email
  const currentEmail = String(targetUser.email || '').trim().toLowerCase();
  const cleanEmail = currentEmail.includes('retired+')
    ? currentEmail.split('.').slice(2).join('.')
    : currentEmail;

  const { data: activeConflict } = await dbClient
    .from('users')
    .select('user_id')
    .ilike('email', cleanEmail)
    .eq('account_status', 'Active')
    .neq('user_id', targetUserId)
    .maybeSingle();

  if (activeConflict) {
    return jsonResponse(
      {
        error:
          'Cannot reactivate because this email is currently assigned to an Active account.',
      },
      400
    );
  }

  const { data: updatedActive, error: reactivateErr } = await dbClient
    .from('users')
    .update({
      account_status: 'Active',
      email: cleanEmail,
    })
    .eq('user_id', targetUserId)
    .eq('department_id', adviserDeptId)
    .select(
      'user_id, auth_user_id, dwcc_id_number, fullname, email, department_id, role_id, account_status'
    )
    .single();

  if (reactivateErr) throw reactivateErr;

  await dbClient.from('audit_logs').insert({
    user_id: profile?.user_id ?? null,
    action_performed:
      `ADVISER_OFFICER_REACTIVATED|${updatedActive.user_id}|${updatedActive.dwcc_id_number}|${updatedActive.email}`.slice(
        0,
        255
      ),
  });

  return jsonResponse({
    data: updatedActive,
  });
}

  // Loads department events, registration/attendance counts, and term metadata for Department Adviser
  if (action === 'getAdviserDepartmentEvents') {
    const scope = resolveAdviserDepartmentScope(profile, payload);
    if (!scope.ok) return scope.response;
    const deptId = scope.deptId;

    const targetSY = normalizeSchoolYear(
      payload?.school_year ?? payload?.schoolYear ?? ''
    );
    const targetSemester = String(payload?.semester ?? '').trim();

    const [
      { data: deptRow, error: deptErr },
      { data: eventsData, error: eventsErr },
      { data: workflowLogs, error: logsErr },
      termCtx,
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
          school_year,
          semester,
          is_paid_event,
          registration_fee,
          audience_scope,
          max_registration_limit,
          registration_deadline,
          approval_status,
          approved_by_adviser_id,
          evaluation_unlocked,
          created_at,
          organizing_department_id,
          departments:organizing_department_id (
            department_id,
            department_code,
            department_name
          ),
          facility_clearances (
            clearance_id,
            venue_id,
            event_date,
            start_time,
            end_time,
            clearance_status,
            remarks,
            venues (
              venue_id,
              venue_name,
              max_capacity
            )
          ),
          event_registrations (
            registration_id,
            registration_status
          ),
          attendance_logs (
            attendance_id
          )
          `
        )
        .eq('organizing_department_id', deptId)
        .order('created_at', { ascending: false }),
      dbClient
        .from('audit_logs')
        .select('action_performed')
        .or(
          'action_performed.ilike.EVENT_PUBLISHED|%,action_performed.ilike.EVENT_CANCELLED_BY_DEPT|%'
        ),
      resolveMasterlistTermContext(dbClient, deptId),
    ]);

    if (deptErr || eventsErr || logsErr || termCtx.error) {
      return jsonResponse(
        {
          error:
            deptErr?.message ||
            eventsErr?.message ||
            logsErr?.message ||
            termCtx.error ||
            'Failed to load department events.',
        },
        500
      );
    }

    const publishedEventIds = new Set();
    const cancelledByDeptIds = new Set();

    (workflowLogs || []).forEach((row) => {
      const actionStr = String(row.action_performed || '');
      const [code, evId] = actionStr.split('|');
      if (code === 'EVENT_PUBLISHED' && evId) {
        publishedEventIds.add(String(evId).trim());
      } else if (code === 'EVENT_CANCELLED_BY_DEPT' && evId) {
        cancelledByDeptIds.add(String(evId).trim());
      }
    });

    const todayStr = getTodayDateStr();

    const mappedEvents = (eventsData || [])
      .filter((ev) => eventMatchesTerm(ev, targetSY, targetSemester))
      .map((ev) => {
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

        const isPublished =
          publishedEventIds.has(String(ev.event_id)) ||
          String(ev.approval_status || '').trim().toLowerCase() === 'published';

        const isCompletedByFlag =
          Boolean(ev.evaluation_unlocked) ||
          String(ev.approval_status || '').trim().toLowerCase() === 'completed';

        const eventDateStr = String(primaryFc?.event_date || '').slice(0, 10);
        const isPastDate = Boolean(eventDateStr && eventDateStr < todayStr);

        const rawStatus = String(ev.approval_status || 'Pending').trim();
        const rawStatusLower = rawStatus.toLowerCase();

        let oversightStatus = 'Pending';
        if (isCompletedByFlag) {
          oversightStatus = 'Completed';
        } else if (isPublished) {
          oversightStatus = isPastDate ? 'Completed' : 'Published';
        } else if (rawStatusLower === 'approved') {
          oversightStatus = isPastDate ? 'Completed' : 'Approved';
        } else if (rawStatusLower === 'project proposal approved') {
          oversightStatus = 'Project Proposal Approved';
        } else if (
          rawStatusLower === 'cancelled' ||
          cancelledByDeptIds.has(String(ev.event_id))
        ) {
          oversightStatus = 'Cancelled';
        } else if (['rejected', 'declined'].includes(rawStatusLower)) {
          oversightStatus = 'Rejected';
        } else {
          oversightStatus = 'Pending';
        }

        const registrations = Array.isArray(ev.event_registrations)
          ? ev.event_registrations
          : [];
        const registeredCount = registrations.filter(
          (r) =>
            String(r.registration_status || '').trim().toLowerCase() !==
            'cancelled'
        ).length;
        const attendanceCount = Array.isArray(ev.attendance_logs)
          ? ev.attendance_logs.length
          : 0;
        const maxLimit = Number(ev.max_registration_limit) || 0;

        return {
          event_id: ev.event_id,
          title: ev.title,
          description: ev.description || '',
          school_year: ev.school_year || targetSY || '',
          semester: ev.semester || targetSemester || '',
          is_paid_event: Boolean(ev.is_paid_event),
          registration_fee: Number(ev.registration_fee || 0),
          audience_scope: ev.audience_scope || 'Department Exclusive',
          max_registration_limit: maxLimit || null,
          registration_deadline: ev.registration_deadline || null,
          approval_status: rawStatus || 'Pending',
          approved_by_adviser_id: ev.approved_by_adviser_id ?? null,
          oversight_status: oversightStatus,
          evaluation_unlocked: Boolean(ev.evaluation_unlocked),
          created_at: ev.created_at || null,
          organizing_department_id: ev.organizing_department_id,
          department_name:
            deptObj?.department_name ||
            deptRow?.department_name ||
            'Department',
          department_code:
            deptObj?.department_code || deptRow?.department_code || '',
          organizer_label:
            deptObj?.department_code
              ? `${deptObj.department_code} Student Council`
              : deptObj?.department_name || 'Department Organization',
          event_date: primaryFc?.event_date || null,
          start_time: primaryFc?.start_time || null,
          end_time: primaryFc?.end_time || null,
          venue_name: venueObj?.venue_name || 'Online / Campus TBA',
          clearance_status: primaryFc?.clearance_status || null,
          clearance_remarks: primaryFc?.remarks || null,
          registered_count: registeredCount,
          attendance_count: attendanceCount,
        };
      });

    return jsonResponse({
      data: {
        department: deptRow || {
          department_id: deptId,
          department_name:
            profile?.departments?.department_name ||
            'School of Information Technology',
          department_code: profile?.departments?.department_code || 'SIT',
        },
        events: mappedEvents,
        activeMasterlist: termCtx.activeMasterlist,
        availableSchoolYears: termCtx.availableSchoolYears,
        availableSemesters: termCtx.availableSemesters,
      },
    });
  }

  // Updates adviser-controlled event approval status (Pending, Project Proposal Approved, Approved, Rejected)
  if (action === 'updateAdviserEventStatus') {
    const scope = resolveAdviserDepartmentScope(profile, payload);
    if (!scope.ok) return scope.response;
    const targetDeptId = scope.deptId;

    const eventId = payload?.event_id;
    const requestedStatus = String(payload?.approval_status || '').trim();
    const remarks = String(payload?.remarks ?? payload?.reason ?? '').trim();

    const allowedStatuses = new Set([
      'Pending',
      'Project Proposal Approved',
      'Approved',
      'Rejected',
    ]);

    if (!eventId || !allowedStatuses.has(requestedStatus)) {
      return jsonResponse(
        {
          error:
            'Valid event_id and approval_status (Pending, Project Proposal Approved, Approved, or Rejected) are required.',
        },
        400
      );
    }

    if (requestedStatus === 'Rejected' && !remarks) {
      return jsonResponse(
        { error: 'A reason is required when rejecting an event.' },
        400
      );
    }

    const { data: eventRow, error: fetchErr } = await dbClient
      .from('events')
      .select(
        'event_id, title, organizing_department_id, created_by_officer_id, approval_status'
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
    if (eventDeptId !== targetDeptId) {
      return jsonResponse(
        { error: 'Forbidden: Event belongs to a different department.' },
        403
      );
    }

    const updateFields = {
      approval_status: requestedStatus,
    };

    if (
      requestedStatus === 'Approved' ||
      requestedStatus === 'Project Proposal Approved'
    ) {
      updateFields.approved_by_adviser_id = profile?.user_id ?? null;
    } else if (requestedStatus === 'Pending' || requestedStatus === 'Rejected') {
      updateFields.approved_by_adviser_id = null;
    }

    const { data: updatedEvent, error: updErr } = await dbClient
      .from('events')
      .update(updateFields)
      .eq('event_id', eventId)
      .select('event_id, title, approval_status, approved_by_adviser_id')
      .single();

    if (updErr) {
      return jsonResponse({ error: updErr.message }, 400);
    }

    let approvedFacilities = [];
    if (requestedStatus === 'Approved') {
      const facilityRemarks =
        remarks || 'Automatically approved upon event approval by Adviser';

      const { data: updatedFacilities, error: facilityErr } = await dbClient
        .from('facility_clearances')
        .update({
          clearance_status: 'Approved',
          reviewed_at: new Date().toISOString(),
          remarks: facilityRemarks,
        })
        .eq('event_id', eventId)
        .not('clearance_status', 'in', '("Superseded","No Approval Required")')
        .select('clearance_id, event_id, venue_id, clearance_status');

      if (facilityErr) {
        return jsonResponse({ error: facilityErr.message }, 400);
      }

      approvedFacilities = Array.isArray(updatedFacilities)
        ? updatedFacilities
        : [];
    }

    const facilityAuditSuffix =
      requestedStatus === 'Approved'
        ? `|FACILITY_AUTO_APPROVED(${approvedFacilities.length})`
        : '';

    const auditTag = requestedStatus.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    await dbClient.from('audit_logs').insert({
      user_id: profile?.user_id ?? null,
      action_performed: `ADVISER_EVENT_${auditTag}|${eventId}${facilityAuditSuffix}|${remarks ? remarks.replace(/\|/g, '/') : eventRow.title
        }`.slice(0, 255),
    });

    // 1. Notify Officer(s) that the Adviser updated the event status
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
          ? ' You can now configure and publish it on the student portal.'
          : '';
      await notifyUsers(dbClient, {
        userIds: officerRecipients,
        title: `Event Status Updated: ${requestedStatus}`,
        message: `Adviser ${profile?.fullname || ''} updated "${eventRow.title}" (${eventId}) to "${requestedStatus}".${remarks ? ` Remarks: ${remarks}` : ''
          }${nextStepNote}`,
        link:
          requestedStatus === 'Approved'
            ? '/officers/publish-event'
            : '/officers/events',
      });
    }

    // 2. If Rejected, notify any registered Students that the event was cancelled/rejected
    if (requestedStatus === 'Rejected') {
      const { data: activeRegs } = await dbClient
        .from('event_registrations')
        .select('student_id')
        .eq('event_id', eventId)
        .neq('registration_status', 'Cancelled');

      const registeredStudentIds = (activeRegs || [])
        .map((r) => Number(r.student_id))
        .filter((id) => Number.isFinite(id) && id > 0);

      if (registeredStudentIds.length > 0) {
        await notifyUsers(dbClient, {
          userIds: registeredStudentIds,
          title: `Event Cancelled: ${eventRow.title}`,
          message: `The event "${eventRow.title}" (${eventId}) you registered for was not approved and has been cancelled.`,
          link: '/students/events',
        });
      }
    }

    return jsonResponse({
      data: {
        ...updatedEvent,
        approved_facilities: approvedFacilities,
      },
    });
  }

  // Loads department post-event evaluation analytics & anonymous comments for Department Adviser
  if (action === 'getAdviserDepartmentEvaluations') {
    const scope = resolveAdviserDepartmentScope(profile, payload);
    if (!scope.ok) return scope.response;
    const deptId = scope.deptId;

    const targetSY = normalizeSchoolYear(
      payload?.school_year ?? payload?.schoolYear ?? ''
    );
    const targetSemester = String(payload?.semester ?? '').trim();
    const requestedEventId = String(
      payload?.event_id ?? payload?.eventId ?? ''
    ).trim();
    const ratingFilter = String(
      payload?.rating_filter ?? payload?.ratingFilter ?? 'all'
    )
      .trim()
      .toLowerCase();

    const [
      { data: deptRow, error: deptErr },
      { data: eventsData, error: eventsErr },
      { data: responsesData, error: respErr },
      termCtx,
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
        template_id,
        approval_status,
        evaluation_unlocked,
        created_at,
        facility_clearances (
          event_date,
          venues ( venue_name )
        ),
        event_registrations (
          registration_id,
          registration_status
        ),
        attendance_logs (
          attendance_id
        )
        `
        )
        .eq('organizing_department_id', deptId)
        .order('created_at', { ascending: false }),
      dbClient
        .from('evaluation_responses')
        .select('*'),
      resolveMasterlistTermContext(dbClient, deptId),
    ]);

    if (deptErr || eventsErr || respErr || termCtx.error) {
      return jsonResponse(
        {
          error:
            deptErr?.message ||
            eventsErr?.message ||
            respErr?.message ||
            termCtx.error ||
            'Failed to load department evaluations.',
        },
        500
      );
    }

    const termEvents = (eventsData || []).filter((ev) =>
      eventMatchesTerm(ev, targetSY, targetSemester)
    );

    const completedEvents = termEvents
      .map((ev) => {
        const clearances = Array.isArray(ev.facility_clearances)
          ? ev.facility_clearances
          : ev.facility_clearances
            ? [ev.facility_clearances]
            : [];
        const primaryFc = clearances[0] || null;
        const venueObj = Array.isArray(primaryFc?.venues)
          ? primaryFc.venues[0]
          : primaryFc?.venues || null;

        const statusLower = String(ev.approval_status || '')
          .trim()
          .toLowerCase();
        const isCompleted =
          Boolean(ev.evaluation_unlocked) || statusLower === 'completed';

        const registeredCount = (ev.event_registrations || []).filter(
          (r) =>
            String(r.registration_status || '').trim().toLowerCase() !==
            'cancelled'
        ).length;
        const attendanceCount = Array.isArray(ev.attendance_logs)
          ? ev.attendance_logs.length
          : 0;

        return {
          event_id: ev.event_id,
          title: ev.title,
          template_id: ev.template_id || null,
          event_date: primaryFc?.event_date || null,
          venue_name: venueObj?.venue_name || 'Online / Campus TBA',
          status_label: isCompleted ? 'Completed' : ev.approval_status || 'Pending',
          evaluation_unlocked: Boolean(ev.evaluation_unlocked),
          is_completed: isCompleted,
          registered_count: registeredCount,
          attendance_count: attendanceCount,
        };
      })
      .filter((ev) => ev.is_completed);

    const activeEvent =
      completedEvents.find((ev) => String(ev.event_id) === requestedEventId) ||
      completedEvents[0] ||
      null;

    if (!activeEvent) {
      return jsonResponse({
        data: {
          department: deptRow || null,
          completedEvents: [],
          selectedEvent: null,
          summary: {
            overallAverage: null,
            totalResponses: 0,
            allRatingsCount: 0,
            eligibleParticipants: 0,
            responseRate: 0,
            evaluationClosedLabel: null,
          },
          questionAverages: [],
          comments: [],
          availableSchoolYears: termCtx.availableSchoolYears,
          availableSemesters: termCtx.availableSemesters,
        },
      });
    }

    let questionsList = [];
    let resolvedEvalTemplateId = activeEvent.template_id || null;

    if (!resolvedEvalTemplateId) {
      const { data: evalTplRows } = await dbClient
        .from('evaluation_templates')
        .select('template_id')
        .eq('event_id', activeEvent.event_id)
        .order('template_id', { ascending: false })
        .limit(1);
      resolvedEvalTemplateId = evalTplRows?.[0]?.template_id || null;
    }

    if (resolvedEvalTemplateId) {
      const { data: qRows } = await dbClient
        .from('evaluation_questions')
        .select('question_id, question_text, question_type, is_required, display_order')
        .eq('template_id', resolvedEvalTemplateId)
        .order('display_order', { ascending: true })
        .order('question_id', { ascending: true });
      questionsList = Array.isArray(qRows) ? qRows : [];
    }

    const questionMap = new Map();
    questionsList.forEach((q, idx) => {
      questionMap.set(String(q.question_id), {
        code: String(idx + 1).padStart(2, '0'),
        text: q.question_text,
        type: q.question_type || 'Likert Scale',
      });
    });

    const eventResponses = (responsesData || []).filter(
      (row) => String(row.event_id) === String(activeEvent.event_id)
    );

    const questionStats = new Map();
    const ensureQuestionStat = (qId, fallbackLabel, idxNum) => {
      const key = String(qId || `q-${idxNum}`);
      if (!questionStats.has(key)) {
        const meta = questionMap.get(String(qId));
        questionStats.set(key, {
          question_id: key,
          code: meta?.code || String(idxNum).padStart(2, '0'),
          statement: meta?.text || fallbackLabel || `Question ${idxNum}`,
          sum: 0,
          count: 0,
        });
      }
      return questionStats.get(key);
    };

    questionsList.forEach((q, idx) => {
      if (
        String(q.question_type || '').toLowerCase().includes('text') ||
        String(q.question_type || '').toLowerCase().includes('open')
      ) {
        return;
      }
      ensureQuestionStat(q.question_id, q.question_text, idx + 1);
    });

    let allRatingsSum = 0;
    let allRatingsCount = 0;
    let latestSubmittedAt = null;
    const rawComments = [];

    eventResponses.forEach((resp, respIdx) => {
      const submittedAt = resp.submitted_at || resp.created_at || null;
      if (
        submittedAt &&
        (!latestSubmittedAt || new Date(submittedAt) > new Date(latestSubmittedAt))
      ) {
        latestSubmittedAt = submittedAt;
      }

      const rawAnswerStr = String(resp.answer_text ?? '').trim();
      const parsedAnswerNum =
        rawAnswerStr !== '' && /^[1-5](\.0+)?$/.test(rawAnswerStr)
          ? Number(rawAnswerStr)
          : 0;

      const numericRating = Number(
        resp.likert_rating ?? resp.rating ?? resp.score ?? parsedAnswerNum ?? 0
      );
      const commentText = String(
        resp.text_answer ??
        resp.comment ??
        resp.feedback_text ??
        resp.comments ??
        (parsedAnswerNum === 0 ? rawAnswerStr : '')
      ).trim();

      const qKey = String(resp.question_id ?? 'general');
      if (numericRating >= 1 && numericRating <= 5) {
        allRatingsSum += numericRating;
        allRatingsCount += 1;
        const stat = ensureQuestionStat(
          qKey,
          `Survey criterion ${questionStats.size + 1}`,
          questionStats.size + 1
        );
        stat.sum += numericRating;
        stat.count += 1;
      }

      if (commentText) {
        rawComments.push({
          id: resp.response_id ?? resp.evaluation_id ?? `comment-${respIdx}`,
          authorLabel: 'Anonymous student',
          comment: commentText,
          rating:
            numericRating >= 1 && numericRating <= 5
              ? Math.round(numericRating)
              : null,
          submitted_at: submittedAt,
        });
      }
    });

    const uniqueRespondents = new Set(
      eventResponses.map((r) =>
        r.student_id != null
          ? `stu-${r.student_id}`
          : `row-${r.response_id ?? r.evaluation_id ?? Math.random()}`
      )
    );
    const totalResponses = uniqueRespondents.size;

    const eligibleParticipants =
      activeEvent.registered_count > 0
        ? activeEvent.registered_count
        : Math.max(activeEvent.attendance_count, totalResponses);

    const responseRate =
      eligibleParticipants > 0
        ? Math.min(100, Math.round((totalResponses / eligibleParticipants) * 100))
        : 0;

    const extractRating = (r) => {
      const ans = String(r.answer_text ?? '').trim();
      const parsedAns = /^[1-5](\.0+)?$/.test(ans) ? Number(ans) : 0;
      return Number(r.likert_rating ?? r.rating ?? r.score ?? parsedAns ?? 0);
    };

    const filteredNumericSum =
      ratingFilter !== 'all' && Number(ratingFilter) >= 1 && Number(ratingFilter) <= 5
        ? eventResponses
          .map(extractRating)
          .filter((n) => Math.round(n) === Number(ratingFilter))
          .reduce((acc, n) => acc + n, 0)
        : allRatingsSum;

    const filteredNumericCount =
      ratingFilter !== 'all' && Number(ratingFilter) >= 1 && Number(ratingFilter) <= 5
        ? eventResponses
          .map(extractRating)
          .filter((n) => Math.round(n) === Number(ratingFilter)).length
        : allRatingsCount;

    const overallAverage =
      filteredNumericCount > 0
        ? Number((filteredNumericSum / filteredNumericCount).toFixed(1))
        : null;

    const questionAverages = Array.from(questionStats.values()).map((q) => ({
      question_id: q.question_id,
      code: q.code,
      statement: q.statement,
      average: q.count > 0 ? Number((q.sum / q.count).toFixed(1)) : 0,
      responses_count: q.count,
    }));

    const filteredComments = rawComments
      .filter((c) => {
        if (ratingFilter === 'all') return true;
        const targetScore = Number(ratingFilter);
        if (!targetScore) return true;
        return c.rating === targetScore;
      })
      .sort(
        (a, b) =>
          new Date(b.submitted_at || 0).getTime() -
          new Date(a.submitted_at || 0).getTime()
      );

    return jsonResponse({
      data: {
        department: deptRow || null,
        completedEvents,
        selectedEvent: activeEvent,
        summary: {
          overallAverage,
          totalResponses,
          allRatingsCount,
          eligibleParticipants,
          responseRate,
          latestSubmittedAt,
        },
        questionAverages,
        comments: filteredComments,
        availableSchoolYears: termCtx.availableSchoolYears,
        availableSemesters: termCtx.availableSemesters,
      },
    });
  }

  // Loads distributed certificates & email delivery statuses for Department Adviser
  if (action === 'getAdviserDepartmentCertificates') {
    const scope = resolveAdviserDepartmentScope(profile, payload);
    if (!scope.ok) return scope.response;
    const deptId = scope.deptId;

    const targetSY = normalizeSchoolYear(
      payload?.school_year ?? payload?.schoolYear ?? ''
    );
    const targetSemester = String(payload?.semester ?? '').trim();

    const [
      { data: deptRow, error: deptErr },
      { data: eventsData, error: eventsErr },
      { data: certsData, error: certsErr },
      { data: usersData, error: usersErr },
      termCtx,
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
          approval_status,
          evaluation_unlocked,
          created_at,
          facility_clearances (
            event_date
          )
          `
        )
        .eq('organizing_department_id', deptId)
        .order('created_at', { ascending: false }),
      dbClient
        .from('issued_certificates')
        .select('*')
        .order('issued_at', { ascending: false }),
      dbClient
        .from('users')
        .select('user_id, dwcc_id_number, fullname, email'),
      resolveMasterlistTermContext(dbClient, deptId),
    ]);

    if (deptErr || eventsErr || certsErr || usersErr || termCtx.error) {
      return jsonResponse(
        {
          error:
            deptErr?.message ||
            eventsErr?.message ||
            certsErr?.message ||
            usersErr?.message ||
            termCtx.error ||
            'Failed to load distributed certificates.',
        },
        500
      );
    }

    const termEvents = (eventsData || []).filter((ev) =>
      eventMatchesTerm(ev, targetSY, targetSemester)
    );

    const eventMap = new Map();
    const eventFilterOptions = [];

    termEvents.forEach((ev) => {
      const clearances = Array.isArray(ev.facility_clearances)
        ? ev.facility_clearances
        : ev.facility_clearances
          ? [ev.facility_clearances]
          : [];
      const primaryFc = clearances[0] || null;

      eventMap.set(String(ev.event_id), ev);
      eventFilterOptions.push({
        event_id: ev.event_id,
        title: ev.title,
        event_date: primaryFc?.event_date || null,
      });
    });

    const userMap = new Map();
    (usersData || []).forEach((u) => {
      userMap.set(String(u.user_id), u);
    });

    const normalizeDeliveryStatus = (rawStatus, pdfPath) => {
      const val = String(rawStatus || '').trim().toLowerCase();
      if (['delivered', 'confirmed'].includes(val)) return 'Delivered';
      if (['sent', 'sent to gmail', 'dispatched'].includes(val)) {
        return pdfPath ? 'Delivered' : 'Sent to Gmail';
      }
      if (['failed', 'error'].includes(val)) return 'Failed';
      return 'Sent to Gmail';
    };

    const mappedCertificates = (certsData || [])
      .filter((cert) => eventMap.has(String(cert.event_id)))
      .map((cert, idx) => {
        const ev = eventMap.get(String(cert.event_id));
        const student = cert.student_id
          ? userMap.get(String(cert.student_id))
          : null;

        const fullName =
          String(cert.issued_student_fullname || '').trim() ||
          String(student?.fullname || '').trim() ||
          'DWCC Student';

        const dwccIdNumber =
          student?.dwcc_id_number ||
          cert.dwcc_id_number ||
          'N/A';

        const deliveryStatus = normalizeDeliveryStatus(
          cert.email_dispatch_status,
          cert.pdf_file_path
        );

        return {
          certificate_id: cert.certificate_id ?? `cert-${idx}`,
          certificate_code:
            cert.certificate_code || `DWCC-${cert.event_id}-${idx + 1}`,
          event_id: cert.event_id,
          event_title: ev?.title || cert.event_id,
          student_id: cert.student_id || null,
          student_name: fullName,
          dwcc_id_number: dwccIdNumber,
          pdf_file_path: cert.pdf_file_path || null,
          email_dispatch_status: cert.email_dispatch_status || 'Sent',
          delivery_status: deliveryStatus,
          issued_at: cert.issued_at || cert.created_at || null,
        };
      });

    return jsonResponse({
      data: {
        department: deptRow || null,
        certificates: mappedCertificates,
        eventOptions: eventFilterOptions,
        availableSchoolYears: termCtx.availableSchoolYears,
        availableSemesters: termCtx.availableSemesters,
      },
    });
  }

  // Loads department user/officer accounts for Adviser Officer Access Management
  if (action === 'getAdviserOfficerDirectory') {
    const scope = resolveAdviserDepartmentScope(profile, payload);
    if (!scope.ok) return scope.response;
    const targetDeptId = scope.deptId;

    const { data: rows, error: usersErr } = await dbClient
      .from('users')
      .select(
        `
        user_id,
        dwcc_id_number,
        fullname,
        email,
        department_id,
        account_status,
        created_at,
        roles:role_id (
          role_id,
          role_name
        )
        `
      )
      .eq('department_id', targetDeptId)
      .order('fullname', { ascending: true });

    if (usersErr) {
      return jsonResponse(
        { error: `Failed to load officer directory: ${usersErr.message}` },
        500
      );
    }

    const members = (rows || []).map((u) => {
      const roleObj = Array.isArray(u?.roles) ? u.roles[0] : u?.roles;
      const resolvedRoleName = roleObj?.role_name || 'Student';

      const computedFullname =
        String(u?.fullname || '').trim() || 'Unnamed User';

      return {
        user_id: u.user_id,
        dwcc_id_number: u.dwcc_id_number || '',
        fullname: computedFullname,
        email: u.email || '',
        department_id: u.department_id,
        account_status: u.account_status || 'Active',
        created_at: u.created_at,
        role_name: resolvedRoleName,
      };
    });

    return jsonResponse({ data: { members } });
  }

  // ==========================================================
  // 3. Officer Functions
  // ==========================================================

  if (action === 'getActiveVenues') {
    const { data, error } = await dbClient
      .from('venues')
      .select('*')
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

    const prefix = String(
      payload?.prefix || `EVT-${new Date().getFullYear()}-`
    ).trim();

    const { data, error } = await dbClient
      .from('events')
      .select('event_id')
      .ilike('event_id', `${sanitizeFilterValue(prefix)}%`);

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

    const nextEventId = `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
    return jsonResponse({ data: { nextEventId, eventIds } });
  }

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

    let venueRecord = null;
    const requestedVenueId = Number(payload?.facilityRequest?.venue_id);
    if (requestedVenueId > 0) {
      const { data: venueData, error: venueErr } = await dbClient
        .from('venues')
        .select('*')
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

    let onlineVenueRecord = null;
    const isOnlineRequest =
      String(payload?.facilityRequest?.clearance_status || '').trim() ===
      'No Approval Required' ||
      (String(payload?.event?.description || '').includes('[Modality: Online]') &&
        !requestedVenueId);

    if (isOnlineRequest && !requestedVenueId) {
      const { data: onlineRows } = await dbClient
        .from('venues')
        .select('*')
        .ilike('venue_name', '%online%')
        .limit(1);
      onlineVenueRecord =
        Array.isArray(onlineRows) && onlineRows[0] ? onlineRows[0] : null;
    }

    const validation = validateEventCreationPayload(
      payload,
      venueRecord,
      onlineVenueRecord
    );
    if (!validation.ok) {
      return jsonResponse({ error: validation.error }, 400);
    }

    const { cleanEvent, cleanFacilityRequest } = validation;

    const { data: createdEvent, error: eventErr } = await dbClient
      .from('events')
      .insert({
        ...cleanEvent,
        organizing_department_id: departmentId,
        created_by_officer_id: officerId,
      })
      .select()
      .single();

    if (eventErr || !createdEvent) {
      return jsonResponse(
        {
          error: `Failed to create event request: ${eventErr?.message || 'Unknown error'
            }`,
        },
        500
      );
    }

    let createdClearance = null;
    if (cleanFacilityRequest) {
      const { data: fcData, error: fcErr } = await dbClient
        .from('facility_clearances')
        .insert({
          event_id: createdEvent.event_id,
          ...cleanFacilityRequest,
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

      createdClearance = fcData;
    }

    const auditAction = String(
      payload?.auditAction ||
      `EVENT_REQUEST_SUBMITTED|${createdEvent.event_id}|${createdEvent.title}|${createdEvent.school_year}|${createdEvent.semester}`
    ).trim();

    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: profile.user_id,
      action_performed: auditAction,
    });

    if (auditErr) {
      console.warn('Audit log insert skipped/failed:', auditErr.message);
    }

    // Notify department Adviser(s) that an officer created a new event request
    const adviserIds = await getUserIdsByRole(dbClient, 'adviser', departmentId);
    if (adviserIds.length > 0) {
      await notifyUsers(dbClient, {
        userIds: adviserIds,
        title: `New Event Created: ${createdEvent.event_id}`,
        message: `${profile.fullname || 'An officer'} created the event request "${createdEvent.title}" (${createdEvent.event_id}).`,
        link: '/adviser/events',
        dedupeKey: `adv-event-created-${createdEvent.event_id}`,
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

  if (action === 'getOfficerEventsDirectory') {
    if (!hasAllowedRole(profile, ['officer'])) {
      return jsonResponse(
        { error: 'Forbidden: Officer access required.' },
        403
      );
    }

    const departmentId = Number(payload?.departmentId ?? profile.department_id);
    if (!departmentId) {
      return jsonResponse(
        { error: 'Department ID is required to load department events.' },
        400
      );
    }

    const [
      { data: eventsData, error: eventsErr },
      { data: workflowLogs, error: logsErr },
      termCtx,
    ] = await Promise.all([
      dbClient
        .from('events')
        .select(
          `
          event_id,
          title,
          school_year,
          semester,
          is_paid_event,
          registration_fee,
          audience_scope,
          max_registration_limit,
          registration_deadline,
          approval_status,
          created_at,
          organizing_department_id,
          facility_clearances (
            clearance_id,
            event_date,
            start_time,
            end_time,
            clearance_status,
            venues ( venue_name )
          ),
          event_registrations ( registration_id, registration_status ),
          attendance_logs ( attendance_id )
        `
        )
        .eq('organizing_department_id', departmentId)
        .order('created_at', { ascending: false }),
      dbClient
        .from('audit_logs')
        .select('action_performed')
        .or(
          'action_performed.ilike.EVENT_PUBLISHED|%,action_performed.ilike.EVENT_REJECTED|%,action_performed.ilike.EVENT_PROPOSAL_REJECTED|%,action_performed.ilike.EVENT_CANCELLED_BY_DEPT|%'
        ),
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

    const publishedLogs = (workflowLogs ?? []).filter((row) =>
      String(row.action_performed || '').startsWith('EVENT_PUBLISHED|')
    );

    return jsonResponse({
      data: {
        events: eventsData ?? [],
        publishedLogs,
        auditLogs: workflowLogs ?? [],
        activeMasterlist: termCtx.activeMasterlist,
        masterlists: termCtx.masterlists,
        availableSchoolYears: termCtx.availableSchoolYears,
        availableSemesters: termCtx.availableSemesters,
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
    const departmentId = Number(payload?.departmentId ?? profile.department_id);

    if (!eventId) {
      return jsonResponse({ error: 'Event ID is required.' }, 400);
    }

    const { data: existingEvent, error: fetchErr } = await dbClient
      .from('events')
      .select('event_id, title, organizing_department_id, approval_status')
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
        { error: 'Forbidden: You can only cancel events for your department.' },
        403
      );
    }

    if (existingEvent.approval_status === 'Rejected') {
      return jsonResponse(
        { error: 'Rejected events cannot be marked as department-cancelled.' },
        400
      );
    }

    const { data: updatedEvent, error: updateErr } = await dbClient
      .from('events')
      .update({ approval_status: 'Cancelled' })
      .eq('event_id', eventId)
      .select()
      .single();

    if (updateErr) {
      return jsonResponse(
        { error: `Failed to cancel event: ${updateErr.message}` },
        500
      );
    }

    const auditEntry = `EVENT_CANCELLED_BY_DEPT|${existingEvent.event_id}|${existingEvent.title
      }${reason ? `|${reason}` : ''}`;

    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: profile.user_id,
      action_performed: auditEntry,
    });

    if (auditErr) {
      console.warn('Audit log insert skipped/failed:', auditErr.message);
    }

    const targetDeptId = Number(existingEvent.organizing_department_id || departmentId || 0);
    if (targetDeptId) {
      const adviserIds = await getUserIdsByRole(dbClient, 'adviser', targetDeptId);
      if (adviserIds.length > 0) {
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

    if (registeredStudentIds.length > 0) {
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
    const result = await handleGetEventAttendanceAndRegs(payload, profile, dbClient);
    if (result.error) return jsonResponse({ error: result.error }, result.status || 400);
    return jsonResponse(result);
  }

  if (action === 'validateEventRegistration') {
    const result = await handleValidateEventRegistration(payload, profile, dbClient);
    if (result.error) return jsonResponse({ error: result.error }, result.status || 400);
    return jsonResponse(result);
  }

  if (action === 'getPaymentReceiptUrl') {
    const callerId = Number(profile?.user_id ?? 0);
    if (!callerId) {
      return jsonResponse(
        { error: 'Unauthorized: Valid session required.' },
        401
      );
    }

    const isStaff = hasAllowedRole(profile, ['officer', 'adviser', 'isso', 'admin']);
    const registrationId = Number(
      payload?.registrationId ?? payload?.registration_id ?? 0
    );
    const rawPath = String(
      payload?.receiptFilePath ??
      payload?.receipt_file_path ??
      payload?.filePath ??
      ''
    ).trim();

    if (!registrationId && (!isStaff || !rawPath)) {
      return jsonResponse(
        { error: 'registrationId is required.' },
        400
      );
    }

    let regRow = null;
    if (registrationId) {
      const { data, error } = await dbClient
        .from('event_registrations')
        .select('registration_id, event_id, student_id, receipt_file_path')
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

      if (!isStaff && Number(data.student_id) !== callerId) {
        return jsonResponse(
          { error: 'Forbidden: You can only view your own payment receipt.' },
          403
        );
      }
      regRow = data;
    }

    const targetPath = String(regRow?.receipt_file_path || rawPath || '').trim();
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

    for (const bucketName of ['payment-receipts']) {
      const { data: signedData, error: signErr } = await dbClient.storage
        .from(bucketName)
        .createSignedUrl(targetPath, 60 * 60);

      if (!signErr && signedData?.signedUrl) {
        return jsonResponse({
          data: {
            url: signedData.signedUrl,
            signedUrl: signedData.signedUrl,
            bucket: bucketName,
            filePath: targetPath,
          },
        });
      }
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

    const departmentId = Number(payload?.departmentId ?? profile.department_id);
    const { schoolYear, semester } = parseTermFilter(payload);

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

    const masterlistIds = scopedMasterlists.map((m) => m.masterlist_id);
    let masterlistEntries = [];
    if (masterlistIds.length > 0) {
      const { data: entriesData, error: entriesErr } = await dbClient
        .from('masterlist_entries')
        .select('entry_id, dwcc_id_number, masterlist_id')
        .in('masterlist_id', masterlistIds);

      if (entriesErr) {
        return jsonResponse(
          { error: `Failed to load masterlist entries: ${entriesErr.message}` },
          500
        );
      }
      masterlistEntries = entriesData ?? [];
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
          school_year,
          semester,
          is_paid_event,
          registration_fee,
          audience_scope,
          approval_status,
          evaluation_unlocked,
          created_at,
          organizing_department_id,
          facility_clearances (
            clearance_id,
            event_date,
            start_time,
            end_time,
            clearance_status,
            venues ( venue_name )
          ),
          event_registrations ( registration_id, registration_status ),
          attendance_logs ( attendance_id )
        `
        )
        .eq('organizing_department_id', departmentId)
        .order('created_at', { ascending: false }),
      dbClient
        .from('venues')
        .select('venue_id, venue_name')
        .order('venue_name', { ascending: true }),
      dbClient
        .from('audit_logs')
        .select('action_performed')
        .or(
          'action_performed.ilike.EVENT_PUBLISHED|%,action_performed.ilike.EVENT_DRAFT_CREATED|%,action_performed.ilike.MASTERLIST_ENTRY_EXCLUDED|%'
        ),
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

    return jsonResponse({
      data: {
        scopedSchoolYear: schoolYear,
        scopedSemester: semester,
        activeMasterlist: termCtx.activeMasterlist,
        availableSchoolYears: termCtx.availableSchoolYears,
        availableSemesters: termCtx.availableSemesters,
        masterlists: scopedMasterlists,
        masterlistEntries,
        excludedIds,
        events: (eventsData ?? []).filter((ev) =>
          eventMatchesTerm(ev, schoolYear, semester)
        ),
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

    const departmentId = Number(payload?.departmentId ?? profile.department_id);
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
        departments:department_id( department_code, department_name ),
        roles:role_id ( role_name )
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
        .select('*')
        .eq('masterlist_id', requestedMasterlistId)
        .eq('department_id', departmentId)
        .maybeSingle();

      if (specificErr) {
        return jsonResponse(
          { error: `Failed to load selected masterlist: ${specificErr.message}` },
          500
        );
      }

      if (!specificList) {
        return jsonResponse(
          { error: 'Selected masterlist batch was not found for this department.' },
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
        .select('*')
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
          'entry_id, masterlist_id, dwcc_id_number, full_name, course_and_year, gender, email, verification_status'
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

  if (action === 'getOfficerMasterlistHistory') {
    if (!hasAllowedRole(profile, ['officer'])) {
      return jsonResponse(
        { error: 'Forbidden: Officer access required.' },
        403
      );
    }

    const departmentId = Number(payload?.departmentId ?? profile.department_id);
    const { schoolYear, semester } = parseTermFilter(payload);

    if (!departmentId) {
      return jsonResponse(
        { error: 'Department ID is required to load masterlist upload history.' },
        400
      );
    }

    const [
      { data: usersData, error: usersErr },
      { error: mlErr, masterlists: masterlistsData },
    ] = await Promise.all([
      dbClient
        .from('users')
        .select('dwcc_id_number, roles:role_id ( role_name )')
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
    const excludedNonStudentIds = new Set();

    (usersData || []).forEach((u) => {
      const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
      const roleName = String(roleObj?.role_name || '').toLowerCase();
      const idNorm = String(u.dwcc_id_number || '').trim().toLowerCase();
      if (!idNorm) return;

      if (
        roleName.includes('adviser') ||
        roleName.includes('admin') ||
        roleName.includes('officer')
      ) {
        excludedNonStudentIds.add(idNorm);
      } else {
        registeredStudentIds.add(idNorm);
      }
    });

    const history = (masterlistsData || []).map((row, index) => {
      const studentEntries = (row.masterlist_entries || []).filter((entry) => {
        const idNorm = String(entry.dwcc_id_number || '').trim().toLowerCase();
        return Boolean(idNorm) && !excludedNonStudentIds.has(idNorm);
      });

      const withoutAccountCount = studentEntries.filter((entry) => {
        const idNorm = String(entry.dwcc_id_number || '').trim().toLowerCase();
        return !registeredStudentIds.has(idNorm);
      }).length;

      const cleanSY = normalizeSchoolYear(row.school_year);
      const isActive = Boolean(row.is_active);

      return {
        id: row.masterlist_id,
        masterlist_id: row.masterlist_id,
        file_name: row.file_name,
        fileName: row.file_name,
        school_year: cleanSY,
        schoolYear: cleanSY,
        semester: row.semester,
        is_active: isActive,
        isActive,
        uploaded_at: row.uploaded_at,
        uploaded_by_officer_id: row.uploaded_by_officer_id ?? null,
        rowsParsed: studentEntries.length,
        totalEntries: studentEntries.length,
        matchedCount: studentEntries.length - withoutAccountCount,
        withoutAccountCount,
        isWarningSubtitle: withoutAccountCount > 0,
        subtitle:
          withoutAccountCount > 0
            ? `${withoutAccountCount} ${withoutAccountCount === 1 ? 'student has' : 'students have'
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

  if (action === 'saveOfficerMasterlist') {
    if (!hasAllowedRole(profile, ['officer'])) {
      return jsonResponse(
        { error: 'Forbidden: Officer access required.' },
        403
      );
    }

    const departmentId = Number(payload?.departmentId ?? profile.department_id);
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
      ).trim();

      if (!dwccId || !fullName) continue;

      const key = dwccId.toLowerCase();
      if (!dedupedById.has(key)) {
        const emailRaw = String(item?.email || '').trim().toLowerCase();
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
        const combinedCourseYear = [course, yearLevel].filter(Boolean).join(' ');
        const courseAndYear = String(
          item?.course_and_year ??
          item?.courseAndYear ??
          combinedCourseYear
        ).trim();
        const gender = String(item?.gender ?? item?.Gender ?? '').trim();

        dedupedById.set(key, {
          dwcc_id_number: dwccId,
          full_name: fullName,
          course_and_year: courseAndYear || null,
          gender: gender || null,
          email: emailRaw || null,
        });
      }
    }

    const cleanEntries = Array.from(dedupedById.values());
    if (cleanEntries.length === 0) {
      return jsonResponse(
        { error: 'No valid entries with both DWCC ID and full name were found.' },
        400
      );
    }

    const { data: deptUsers, error: usersErr } = await dbClient
      .from('users')
      .select('dwcc_id_number, email, account_status')
      .eq('department_id', departmentId);

    if (usersErr) {
      return jsonResponse(
        { error: `Failed to verify existing user accounts: ${usersErr.message}` },
        500
      );
    }

    const { data: existingLists, error: existingErr } = await dbClient
      .from('masterlists')
      .select('masterlist_id, school_year, semester, is_active')
      .eq('department_id', departmentId)
      .eq('is_active', true);

    if (existingErr) {
      return jsonResponse(
        { error: `Failed to check existing active masterlists: ${existingErr.message}` },
        500
      );
    }

    const idsToDeactivate = (existingLists || [])
      .filter((m) => matchesTerm(m, schoolYear, semester))
      .map((m) => m.masterlist_id);

    if (idsToDeactivate.length > 0) {
      const { error: deactivateErr } = await dbClient
        .from('masterlists')
        .update({ is_active: false })
        .in('masterlist_id', idsToDeactivate);

      if (deactivateErr) {
        return jsonResponse(
          { error: `Failed to deactivate previous masterlist: ${deactivateErr.message}` },
          500
        );
      }
    }

    const { data: createdMasterlist, error: insertMlErr } = await dbClient
      .from('masterlists')
      .insert({
        department_id: departmentId,
        uploaded_by_officer_id: profile.user_id,
        school_year: schoolYear,
        semester,
        file_name: fileName,
        is_active: true,
      })
      .select()
      .single();

    if (insertMlErr || !createdMasterlist) {
      return jsonResponse(
        {
          error: `Failed to create masterlist record: ${insertMlErr?.message || 'Unknown error'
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

      // Only index active accounts (or accounts where status isn't marked inactive/alumni/dropped)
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

      const isMatch = isSameAccountMatch || Boolean(!matchedById && matchedByEmail);

      return {
        masterlist_id: createdMasterlist.masterlist_id,
        dwcc_id_number: String(entry.dwcc_id_number || '').trim(),
        full_name: String(entry.full_name || '').trim().toUpperCase(),
        course_and_year: entry.course_and_year,
        gender: entry.gender,
        email: cleanEmail || null,
        verification_status: isMatch ? 'Matched' : 'Pending',
      };
    });

    const { data: insertedEntries, error: insertEntriesErr } = await dbClient
      .from('masterlist_entries')
      .insert(entryRows)
      .select();

    if (insertEntriesErr) {
      await dbClient
        .from('masterlists')
        .delete()
        .eq('masterlist_id', createdMasterlist.masterlist_id);

      return jsonResponse(
        { error: `Failed to save masterlist entries: ${insertEntriesErr.message}` },
        500
      );
    }

    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: profile.user_id,
      action_performed: `MASTERLIST_UPLOADED|${createdMasterlist.masterlist_id}|${fileName}|${schoolYear}|${semester}|${insertedEntries?.length || 0
        }`,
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

    const departmentId = Number(payload?.departmentId ?? profile.department_id);
    if (!departmentId) {
      return jsonResponse(
        { error: 'Department ID is required to load facility schedules.' },
        400
      );
    }

    const [
      { data: venuesData, error: venuesErr },
      { data: deptEventsData, error: eventsErr },
      { data: clearancesData, error: clearErr },
    ] = await Promise.all([
      dbClient
        .from('venues')
        .select('*')
        .order('venue_name', { ascending: true }),
      dbClient
        .from('events')
        .select(
          'event_id, title, approval_status, organizing_department_id, created_at'
        )
        .eq('organizing_department_id', departmentId)
        .neq('approval_status', 'Cancelled')
        .neq('approval_status', 'Rejected')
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
          clearance_status,
          remarks,
          created_at,
          venues ( venue_id, venue_name, max_capacity, is_active ),
          events (
            event_id,
            title,
            organizing_department_id,
            departments:organizing_department_id ( department_code, department_name )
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

    return jsonResponse({
      data: {
        venues: venuesData ?? [],
        events: deptEventsData ?? [],
        clearances: clearancesData ?? [],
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
    const venueId = Number(payload?.venueId ?? payload?.venue_id);
    const eventDate = String(
      payload?.eventDate ?? payload?.event_date ?? ''
    ).trim();
    const startTime = String(
      payload?.startTime ?? payload?.start_time ?? ''
    ).trim();
    const endTime = String(payload?.endTime ?? payload?.end_time ?? '').trim();
    const departmentId = Number(payload?.departmentId ?? profile.department_id);

    if (
      !eventId ||
      !Number.isInteger(venueId) ||
      venueId <= 0 ||
      !eventDate ||
      !startTime ||
      !endTime
    ) {
      return jsonResponse(
        { error: 'Event, venue, date, start time, and end time are required.' },
        400
      );
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || eventDate < getTodayDateStr()) {
      return jsonResponse(
        { error: 'Event date must be a valid today or future date (YYYY-MM-DD).' },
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
        {
          error:
            'Campus facility schedules are only allowed between 7:00 AM and 10:00 PM.',
        },
        400
      );
    }

    const [{ data: evRow, error: evErr }, { data: venueRow, error: venueErr }] =
      await Promise.all([
        dbClient
          .from('events')
          .select('event_id, title, organizing_department_id, approval_status')
          .eq('event_id', eventId)
          .maybeSingle(),
        dbClient
          .from('venues')
          .select('venue_id, venue_name, is_active')
          .eq('venue_id', venueId)
          .maybeSingle(),
      ]);

    if (evErr || venueErr) {
      return jsonResponse(
        {
          error:
            evErr?.message ||
            venueErr?.message ||
            'Failed to verify event or venue.',
        },
        500
      );
    }

    if (!evRow) {
      return jsonResponse({ error: 'Event not found.' }, 404);
    }

    if (departmentId && Number(evRow.organizing_department_id) !== departmentId) {
      return jsonResponse(
        { error: 'Forbidden: Event does not belong to your department.' },
        403
      );
    }

    if (
      ![
        'Approved',
        'Project Proposal Approved',
      ].includes(String(evRow.approval_status || '').trim())
    ) {
      return jsonResponse(
        {
          error: `Facility requests require an eligible event (current status: ${evRow.approval_status}).`,
        },
        400
      );
    }

    if (!venueRow || !venueRow.is_active) {
      return jsonResponse(
        { error: 'Selected venue is unavailable or inactive.' },
        400
      );
    }

    const { data: existingBookings, error: overlapErr } = await dbClient
      .from('facility_clearances')
      .select('clearance_id, start_time, end_time, clearance_status')
      .eq('venue_id', venueId)
      .eq('event_date', eventDate)
      .in('clearance_status', ['Approved', 'Pending Queue']);

    if (overlapErr) {
      return jsonResponse(
        { error: `Failed to check venue availability: ${overlapErr.message}` },
        500
      );
    }

    const hasApprovedConflict = (existingBookings || []).some((row) => {
      if (String(row.clearance_status) !== 'Approved') return false;
      const exStart = parseTimeMinutes(row.start_time);
      const exEnd = parseTimeMinutes(row.end_time);
      if (exStart === null || exEnd === null) return false;
      return startMins < exEnd && endMins > exStart;
    });

    if (hasApprovedConflict) {
      return jsonResponse(
        {
          error: `${venueRow.venue_name} already has an approved booking during that time slot.`,
        },
        409
      );
    }

    const { data: createdClearance, error: insertErr } = await dbClient
      .from('facility_clearances')
      .insert({
        event_id: eventId,
        venue_id: venueId,
        event_date: eventDate,
        start_time: startTime,
        end_time: endTime,
        clearance_status: 'Pending Queue',
        remarks: null,
      })
      .select()
      .single();

    if (insertErr) {
      return jsonResponse(
        { error: `Failed to submit facility request: ${insertErr.message}` },
        500
      );
    }

    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: profile.user_id,
      action_performed: `FACILITY_REQUEST_SUBMITTED|${eventId}|${venueRow.venue_name}|${eventDate}|${startTime}-${endTime}`,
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

    const previousClearanceId =
      payload?.previousClearanceId ?? payload?.clearance_id ?? null;
    const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
    const venueId = Number(payload?.venueId ?? payload?.venue_id);
    const eventDate = String(
      payload?.eventDate ?? payload?.event_date ?? ''
    ).trim();
    const startTime = String(
      payload?.startTime ?? payload?.start_time ?? ''
    ).trim();
    const endTime = String(payload?.endTime ?? payload?.end_time ?? '').trim();
    const reason = String(payload?.reason ?? '').trim();

    if (
      !eventId ||
      !Number.isInteger(venueId) ||
      venueId <= 0 ||
      !eventDate ||
      !startTime ||
      !endTime ||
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

    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || eventDate < getTodayDateStr()) {
      return jsonResponse(
        { error: 'New event date must be a valid today or future date (YYYY-MM-DD).' },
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
        {
          error:
            'Campus facility schedules are only allowed between 7:00 AM and 10:00 PM.',
        },
        400
      );
    }

    const [{ data: evRow, error: evErr }, { data: venueRow, error: venueErr }] =
      await Promise.all([
        dbClient
          .from('events')
          .select('event_id, organizing_department_id')
          .eq('event_id', eventId)
          .maybeSingle(),
        dbClient
          .from('venues')
          .select('venue_id, venue_name, is_active')
          .eq('venue_id', venueId)
          .maybeSingle(),
      ]);

    if (evErr || venueErr) {
      return jsonResponse(
        { error: evErr?.message || venueErr?.message || 'Failed to verify request.' },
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
        { error: 'Forbidden: Event does not belong to your department.' },
        403
      );
    }

    if (!venueRow || !venueRow.is_active) {
      return jsonResponse(
        { error: 'Selected venue is unavailable or inactive.' },
        400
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
      if (previousClearanceId && String(row.clearance_id) === String(previousClearanceId)) {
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

    if (previousClearanceId) {
      const { error: supersedeErr } = await dbClient
        .from('facility_clearances')
        .update({ clearance_status: 'Superseded' })
        .eq('clearance_id', previousClearanceId)
        .eq('event_id', eventId);

      if (supersedeErr) {
        return jsonResponse(
          { error: `Failed to update previous clearance: ${supersedeErr.message}` },
          500
        );
      }
    }

    const { data: newClearance, error: insertErr } = await dbClient
      .from('facility_clearances')
      .insert({
        event_id: eventId,
        venue_id: venueId,
        event_date: eventDate,
        start_time: startTime,
        end_time: endTime,
        clearance_status: 'Pending Queue',
        remarks: `Reschedule requested: ${reason}`,
      })
      .select()
      .single();

    if (insertErr) {
      return jsonResponse(
        { error: `Failed to submit reschedule request: ${insertErr.message}` },
        500
      );
    }

    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: profile.user_id,
      action_performed: `FACILITY_RESCHEDULE_REQUESTED|${eventId}|${venueId}|${eventDate}|${startTime}-${endTime}|${reason}`,
    });

    if (auditErr) {
      console.warn('Audit log insert skipped/failed:', auditErr.message);
    }

    return jsonResponse({
      data: { clearance: newClearance },
    });
  }

    if (action === 'getPublishableDepartmentEvents') {
  if (!hasAllowedRole(profile, ['officer'])) {
    return jsonResponse(
      { error: 'Forbidden: Officer access required.' },
      403
    );
  }

  const departmentId = Number(payload?.departmentId ?? profile.department_id);
  if (!departmentId) {
    return jsonResponse(
      { error: 'Department ID is required to load events.' },
      400
    );
  }

  const { data: eventsRows, error: eventsErr } = await dbClient
    .from('events')
    .select(
      `
      *,
      facility_clearances (
        clearance_id,
        venue_id,
        event_date,
        start_time,
        end_time,
        clearance_status
      )
      `
    )
    .eq('organizing_department_id', departmentId)
    .not('approval_status', 'in', '("Cancelled","Rejected")')
    .order('created_at', { ascending: false });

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
          { error: 'Forbidden: Officer access required.' },
          403
        );
      }

      const eventId = String(payload?.eventId ?? '').trim();
      const requestedTemplateId = payload?.templateId ?? null;

      if (!eventId) {
        return jsonResponse(
          { error: 'Event ID is required to load publish setup.' },
          400
        );
      }

      const DEFAULT_CERTIFICATE_MESSAGE =
        'Congratulations {{student_name}}! Thank you for participating in {{event_title}} on {{event_date}}. Your certificate is ready with verification code {{certificate_code}}.';

      const [
        { data: pubLogs, error: pubErr },
        { data: evMeta, error: evMetaErr },
        { data: evalTemplates, error: evalTplErr },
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
          .select('event_id, template_id, approval_status')
          .eq('event_id', eventId)
          .maybeSingle(),
        dbClient
          .from('evaluation_templates')
          .select('template_id, event_id, template_name, instructions')
          .eq('event_id', eventId)
          .order('template_id', { ascending: false })
          .limit(1),
      ]);

      if (pubErr || evMetaErr || evalTplErr) {
        return jsonResponse(
          {
            error:
              pubErr?.message ||
              evMetaErr?.message ||
              evalTplErr?.message ||
              'Failed to load event publish setup.',
          },
          500
        );
      }

      let activeEvalTemplate = evalTemplates?.[0] || null;
      const fallbackEvalTemplateId =
        activeEvalTemplate?.template_id ||
        requestedTemplateId ||
        evMeta?.template_id ||
        null;

      if (!activeEvalTemplate && fallbackEvalTemplateId) {
        const { data: tplById } = await dbClient
          .from('evaluation_templates')
          .select('template_id, event_id, template_name, instructions')
          .eq('template_id', fallbackEvalTemplateId)
          .maybeSingle();
        activeEvalTemplate = tplById || null;
      }

      let questionsRows = [];
      if (activeEvalTemplate?.template_id) {
        const { data: qData, error: qErr } = await dbClient
          .from('evaluation_questions')
          .select('question_id, question_text, question_type, is_required')
          .eq('template_id', activeEvalTemplate.template_id)
          .order('question_id', { ascending: true });

        if (qErr) {
          return jsonResponse(
            { error: `Failed to load evaluation questions: ${qErr.message}` },
            500
          );
        }
        questionsRows = (qData ?? []).map((q, idx) => ({
          ...q,
          display_order: idx + 1,
        }));
      }

      const { data: certTemplateRow, error: certErr } = await dbClient
        .from('certificate_templates')
        .select('*')
        .eq('event_id', eventId)
        .order('cert_template_id', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (certErr) {
        return jsonResponse(
          { error: `Failed to load certificate template: ${certErr.message}` },
          500
        );
      }

      const resolvedCertificateMessage =
        String(certTemplateRow?.delivery_message ?? '').trim() ||
        DEFAULT_CERTIFICATE_MESSAGE;

      const effectiveStatus = String(
        evMeta?.approval_status ?? payload?.approvalStatus ?? ''
      ).trim();

      const isPublished =
        (pubLogs || []).length > 0 || effectiveStatus === 'Published';

      return jsonResponse({
        data: {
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

    const folderPrefix =
      String(payload?.folderPrefix || 'banners').replace(/[^a-zA-Z0-9_-]/g, '') ||
      'banners';
    const departmentId = Number(payload?.departmentId ?? profile.department_id);
    const eventId = String(payload?.eventId || 'EVENT').replace(
      /[^a-zA-Z0-9_-]/g,
      ''
    );
    const fileName = String(payload?.fileName || 'asset.png');
    const contentType = String(payload?.contentType || 'application/octet-stream');
    const base64Data = String(payload?.base64Data || '').replace(/\s+/g, '');

    if (!base64Data) {
      return jsonResponse({ error: 'File payload is missing.' }, 400);
    }

    const rawExt = fileName.includes('.')
      ? fileName.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '')
      : 'png';
    const ext = rawExt || 'png';
    const filePath = `${folderPrefix}/${departmentId || 'dept'
      }/${eventId}-${Date.now()}.${ext}`;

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

    return jsonResponse({
      data: {
        filePath,
        publicUrl: urlData?.publicUrl || '',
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

    const eventId = String(payload?.eventId ?? '').trim();
    if (!eventId) {
      return jsonResponse({ error: 'Event ID is required.' }, 400);
    }

    const { data: evRow, error: evFetchErr } = await dbClient
      .from('events')
      .select(
        'event_id, title, organizing_department_id, approval_status, template_id'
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
    const wasAlreadyPublished =
      String(evRow.approval_status || '').trim() === 'Published';

    if (
      publishNow &&
      !['Approved', 'Published'].includes(
        String(evRow.approval_status || '').trim()
      )
    ) {
      return jsonResponse(
        {
          error: `Cannot publish event while approval status is "${evRow.approval_status}".`,
        },
        400
      );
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
      String(certPayload.templateFilePath || '').trim() ||
      'templates/dwcc_default_certificate.png';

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
      existingCert?.cert_template_id ?? payload?.existingTemplateId ?? null;

    if (certTemplateId) {
      const { error: certUpdErr } = await dbClient
        .from('certificate_templates')
        .update({
          template_file_path: resolvedTemplatePath,
          placeholder_positions_json:
            certPayload.placeholderPositionsJson || '[]',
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
          placeholder_positions_json:
            certPayload.placeholderPositionsJson || '[]',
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

    const rawScope = String(payload?.audienceScope || '').trim();
    const normalizedScope =
      rawScope === 'Campus-Wide' ||
        rawScope.toLowerCase() === 'open to all dwcc'
        ? 'Campus-Wide'
        : 'Department-Only';

    const eventPatch = {
      description: payload?.description ?? null,
      banner_url: payload?.bannerUrl ?? null,
      audience_scope: normalizedScope,
      max_registration_limit: payload?.maxRegistrationLimit ?? null,
      registration_deadline: payload?.registrationDeadline ?? null,
      ...(publishNow ? { approval_status: 'Published' } : {}),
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
    const { data: existingTemplates, error: evalFindErr } = await dbClient
      .from('evaluation_templates')
      .select('template_id')
      .eq('event_id', eventId)
      .order('template_id', { ascending: false })
      .limit(1);

    if (evalFindErr) {
      return jsonResponse(
        {
          error: `Failed to load evaluation template: ${evalFindErr.message}`,
        },
        500
      );
    }

    let evalTemplateId = existingTemplates?.[0]?.template_id || null;
    const evalTemplateName = `${payload?.eventTitle || evRow.title || eventId
      } Evaluation`;

    if (evalTemplateId) {
      const { error: evalUpdErr } = await dbClient
        .from('evaluation_templates')
        .update({ template_name: evalTemplateName })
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
    } else if (questionsList.length > 0) {
      const { data: newEvalTpl, error: evalInsErr } = await dbClient
        .from('evaluation_templates')
        .insert({
          event_id: eventId,
          template_name: evalTemplateName,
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

    if (evalTemplateId) {
      const { error: linkEvTplErr } = await dbClient
        .from('events')
        .update({ template_id: evalTemplateId })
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

    if (evalTemplateId && questionsList.length > 0) {
      const allowedTypes = new Set([
        'Likert Scale',
        'Multiple Choice',
        'Open Text',
      ]);

      const rowsToInsert = questionsList.map((q) => ({
        template_id: evalTemplateId,
        question_text: String(q.questionText ?? '').trim(),
        question_type: allowedTypes.has(q.questionType)
          ? q.questionType
          : 'Likert Scale',
        is_required: q.isRequired !== undefined ? Boolean(q.isRequired) : true,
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

    const auditAction = publishNow
      ? `EVENT_PUBLISHED|${eventId}|${evRow.title}`
      : `EVENT_SETUP_DRAFT_SAVED|${eventId}|${evRow.title}`;

    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: profile.user_id,
      action_performed: auditAction,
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
        isPublished: publishNow,
        templateId: certTemplateId,
        evalTemplateId,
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

    const departmentId = Number(payload?.departmentId ?? profile.department_id);
    if (!departmentId) {
      return jsonResponse(
        { error: 'Department ID is required to load events.' },
        400
      );
    }

    const { data: eventsRows, error: eventsErr } = await dbClient
      .from('events')
      .select(
        `
        *,
        facility_clearances (
          clearance_id,
          venue_id,
          event_date,
          start_time,
          end_time,
          clearance_status
        )
        `
      )
      .eq('organizing_department_id', departmentId)
      .neq('approval_status', 'Cancelled')
      .neq('approval_status', 'Rejected')
      .order('created_at', { ascending: false });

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

  if (action === 'getOfficerMasterlistSnapshot') {
    if (!hasAllowedRole(profile, ['officer'])) {
      return jsonResponse(
        { error: 'Forbidden: Officer access required.' },
        403
      );
    }

    const departmentId = Number(payload?.departmentId ?? profile.department_id);
    const schoolYear = normalizeSchoolYear(payload?.schoolYear ?? '');
    const semester = String(payload?.semester ?? '').trim();

    if (!departmentId) {
      return jsonResponse(
        { error: 'Department ID is required to load masterlist.' },
        400
      );
    }

    let mlQuery = dbClient
      .from('masterlists')
      .select('*')
      .eq('department_id', departmentId)
      .order('is_active', { ascending: false })
      .order('uploaded_at', { ascending: false })
      .limit(1);

    if (schoolYear) {
      mlQuery = mlQuery.eq('school_year', schoolYear);
    }
    if (semester) {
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
            'Failed to load masterlist snapshot.',
        },
        500
      );
    }

    const excludedIds = (nonStudents || [])
      .filter((u) => {
        const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
        const rName = String(roleObj?.role_name || '').toLowerCase();
        return rName && rName !== 'student';
      })
      .map((u) => String(u.dwcc_id_number).trim())
      .filter(Boolean);

    const activeMasterlist = mlRows?.[0] || null;
    let entries = [];

    if (activeMasterlist?.masterlist_id) {
      const { data: entryRows, error: entryErr } = await dbClient
        .from('masterlist_entries')
        .select('*')
        .eq('masterlist_id', activeMasterlist.masterlist_id);

      if (entryErr) {
        return jsonResponse(
          { error: `Failed to load masterlist entries: ${entryErr.message}` },
          500
        );
      }
      entries = entryRows ?? [];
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

    const eventId = String(payload?.eventId ?? '').trim();
    const identifier = String(payload?.identifier ?? '').trim();
    const safeIdentifier = sanitizeFilterValue(identifier);
    const officerId = Number(payload?.officerId ?? profile?.user_id ?? 0);
    const departmentId = Number(
      payload?.departmentId ?? profile?.department_id ?? 0
    );

    if (!eventId || !identifier || !safeIdentifier) {
      return jsonResponse(
        { error: 'Event ID and student DWCC ID or RFID are required.' },
        400
      );
    }

    if (!officerId) {
      return jsonResponse(
        { error: 'Officer ID is required to record attendance.' },
        400
      );
    }

    const { data: evCheck, error: evCheckErr } = await dbClient
      .from('events')
      .select(
        'event_id, school_year, semester, audience_scope, is_paid_event, registration_fee, approval_status, evaluation_unlocked, organizing_department_id'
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
      profile?.department_id &&
      Number(evCheck.organizing_department_id) !== Number(profile.department_id)
    ) {
      return jsonResponse(
        { error: 'Forbidden: Event belongs to another department.' },
        403
      );
    }

    const evStatusLower = String(evCheck.approval_status || '')
      .trim()
      .toLowerCase();
    if (evCheck.evaluation_unlocked || evStatusLower === 'completed') {
      return jsonResponse(
        { error: 'This event is already completed. Check-in is closed.' },
        400
      );
    }
    if (!ACTIVE_ATTENDANCE_STATUSES.has(evStatusLower)) {
      return jsonResponse(
        {
          error: `Cannot check in attendees while event status is "${evCheck.approval_status}".`,
        },
        400
      );
    }

    const targetDeptId = Number(
      evCheck.organizing_department_id || departmentId || 0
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
        departments:department_id ( department_code, department_name )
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

    // Resolve active masterlist for event department/term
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

    // Name and DWCC ID from masterlist_entries when student is not in users
    const resolvedDwccId = String(
      student?.dwcc_id_number || masterlistMatch?.dwcc_id_number || identifier
    ).trim();
    const resolvedFullName =
      String(student?.fullname || '').trim() ||
      String(masterlistMatch?.full_name || '').trim() ||
      resolvedDwccId ||
      'Student';
    const resolvedCourseYear =
      String(masterlistMatch?.course_and_year || '').trim() ||
      'Enrolled Student';

    if (student) {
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
    } else if (isDeptExclusive && targetDeptId && !masterlistMatch) {
      return jsonResponse({
        data: {
          error: `Student "${identifier}" is not in your active department masterlist.`,
          clearInput: true,
        },
      });
    }

    const effectiveStudent = student
      ? {
          ...student,
          fullname: resolvedFullName,
          dwcc_id_number: resolvedDwccId,
        }
      : {
          user_id: null,
          fullname: resolvedFullName,
          dwcc_id_number: resolvedDwccId,
          rfid_tag_uid: null,
          account_status: 'Masterlist Only',
          department_id: targetDeptId || null,
          departments: null,
        };

    // Duplicate check-in guard
    if (student?.user_id) {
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
    } else {
      const { data: masterLogs, error: dupMasterErr } = await dbClient
        .from('attendance_logs')
        .select('attendance_id, check_in_timestamp, dwcc_id_number')
        .eq('event_id', eventId)
        .is('student_id', null);

      if (dupMasterErr && !/dwcc_id_number/i.test(dupMasterErr.message)) {
        return jsonResponse(
          { error: `Failed to verify existing check-in: ${dupMasterErr.message}` },
          500
        );
      }

      const alreadyCheckedIn = (masterLogs || []).some(
        (r) =>
          String(r.dwcc_id_number || '').trim().toLowerCase() ===
          resolvedDwccId.toLowerCase()
      );

      if (alreadyCheckedIn) {
        return jsonResponse({
          data: {
            error: `${resolvedFullName} (${resolvedDwccId}) is already checked in for this event.`,
            clearInput: true,
          },
        });
      }
    }

    let existingReg = null;
    if (student?.user_id) {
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
      existingReg = regRow || null;
    }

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
    let { data: insertedLog, error: logInsErr } = await dbClient
      .from('attendance_logs')
      .insert({
        event_id: eventId,
        student_id: student?.user_id ?? null,
        dwcc_id_number: resolvedDwccId,
        participant_type: participantType,
        verified_by_officer_id: officerId,
        check_in_timestamp: timestampIso,
      })
      .select()
      .single();

    if (logInsErr && /dwcc_id_number/i.test(logInsErr.message)) {
      const retryLog = await dbClient
        .from('attendance_logs')
        .insert({
          event_id: eventId,
          student_id: student?.user_id ?? null,
          participant_type: participantType,
          verified_by_officer_id: officerId,
          check_in_timestamp: timestampIso,
        })
        .select()
        .single();
      insertedLog = retryLog.data;
      logInsErr = retryLog.error;
    }

    if (logInsErr) {
      return jsonResponse(
        { error: `Failed to record attendance log: ${logInsErr.message}` },
        500
      );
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
        student: effectiveStudent,
        masterlistMatch,
        isWalkIn,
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

    const eventId = String(payload?.eventId ?? '').trim();
    if (!eventId) {
      return jsonResponse({ error: 'Event ID is required.' }, 400);
    }

    const { data: evRow, error: evErr } = await dbClient
      .from('events')
      .select(
        'event_id, title, organizing_department_id, approval_status, evaluation_unlocked'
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
      profile.department_id &&
      Number(evRow.organizing_department_id) !== Number(profile.department_id)
    ) {
      return jsonResponse(
        { error: 'Forbidden: Event belongs to another department.' },
        403
      );
    }

    // Determine target toggle state: explicit action/payload or flip current boolean
    let nextUnlocked;
    if (action === 'lockEventEvaluations') {
      nextUnlocked = false;
    } else if (typeof payload?.unlock === 'boolean') {
      nextUnlocked = payload.unlock;
    } else if (typeof payload?.evaluationUnlocked === 'boolean') {
      nextUnlocked = payload.evaluationUnlocked;
    } else if (action === 'toggleEventEvaluations') {
      nextUnlocked = !Boolean(evRow.evaluation_unlocked);
    } else {
      // Default for unlockEventEvaluations when no explicit boolean is sent
      nextUnlocked = true;
    }

    const evStatusLower = String(evRow.approval_status || '')
      .trim()
      .toLowerCase();

    const allowedForToggle = new Set([
      ...ACTIVE_ATTENDANCE_STATUSES,
      ...(nextUnlocked ? [] : ['completed']),
    ]);

    if (!allowedForToggle.has(evStatusLower)) {
      return jsonResponse(
        {
          error: `Cannot ${nextUnlocked ? 'unlock' : 'lock'
            } evaluations while event status is "${evRow.approval_status}".`,
        },
        400
      );
    }

    const markCompleted = nextUnlocked && payload?.markCompleted !== false;
    const patch = {
      evaluation_unlocked: nextUnlocked,
      ...(markCompleted ? { approval_status: 'Completed' } : {}),
    };

    const { error: updErr } = await dbClient
      .from('events')
      .update(patch)
      .eq('event_id', eventId);

    if (updErr) {
      return jsonResponse(
        {
          error: `Failed to ${nextUnlocked ? 'unlock' : 'lock'
            } evaluations: ${updErr.message}`,
        },
        500
      );
    }

    const resolvedTitle = String(payload?.eventTitle || evRow.title || eventId).trim();

    const { error: auditErr } = await dbClient.from('audit_logs').insert({
      user_id: profile.user_id,
      action_performed: `${nextUnlocked ? 'EVALUATIONS_UNLOCKED' : 'EVALUATIONS_LOCKED'
        }|${eventId}|${resolvedTitle}`,
    });

    if (auditErr) {
      console.warn('Audit log insert skipped/failed:', auditErr.message);
    }

    // 1. Notify department Adviser(s) that evaluations were opened or locked
    const deptId = Number(evRow.organizing_department_id || 0);
    if (deptId) {
      const adviserIds = await getUserIdsByRole(dbClient, 'adviser', deptId);
      if (adviserIds.length > 0) {
        await notifyUsers(dbClient, {
          userIds: adviserIds,
          title: nextUnlocked
            ? `Evaluations Opened: ${resolvedTitle}`
            : `Evaluations Locked: ${resolvedTitle}`,
          message: nextUnlocked
            ? `${profile.fullname || 'An officer'} opened post-event evaluations for "${resolvedTitle}" (${eventId}).`
            : `${profile.fullname || 'An officer'} closed/locked post-event evaluations for "${resolvedTitle}" (${eventId}).`,
          link: '/adviser/evaluations',
        });
      }
    }

    // 2. Notify checked-in Students (attendance_logs) that evaluations opened or closed
    const { data: checkedInRows } = await dbClient
      .from('attendance_logs')
      .select('student_id')
      .eq('event_id', eventId);

    const attendeeIds = Array.from(
      new Set(
        (checkedInRows || [])
          .map((row) => Number(row.student_id))
          .filter((id) => Number.isFinite(id) && id > 0)
      )
    );

    if (attendeeIds.length > 0) {
      await notifyUsers(dbClient, {
        userIds: attendeeIds,
        title: nextUnlocked
          ? `Evaluation Open: ${resolvedTitle}`
          : `Evaluation Closed: ${resolvedTitle}`,
        message: nextUnlocked
          ? `Post-event evaluation for "${resolvedTitle}" is now open in your Student Dashboard. Submit your feedback to receive your certificate.`
          : `Post-event evaluation for "${resolvedTitle}" has been closed by the organizing department.`,
        link: '/students/evaluations',
      });
    }

    return jsonResponse({
      data: {
        ok: true,
        eventId,
        evaluationUnlocked: nextUnlocked,
        approvalStatus: markCompleted ? 'Completed' : evRow.approval_status,
      },
    });
  }

  // Loads department events, evaluation templates/questions, and student evaluation responses for Officers
  if (action === 'getOfficerEvaluationsReport') {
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
      return jsonResponse({ error: 'Department ID is required.' }, 400);
    }

    const { data: events, error: evErr } = await dbClient
      .from('events')
      .select(
        `
        event_id,
        title,
        description,
        organizing_department_id,
        template_id,
        approval_status,
        evaluation_unlocked,
        created_at,
        facility_clearances (
          event_date,
          clearance_status,
          venues ( venue_name )
        )
      `
      )
      .eq('organizing_department_id', deptId)
      .in('approval_status', ['Published', 'Completed'])
      .order('created_at', { ascending: false });

    if (evErr) {
      return jsonResponse(
        { error: `Failed to load department events: ${evErr.message}` },
        500
      );
    }

    const eventList = events || [];
    const eventIds = eventList.map((e) => e.event_id);
    const templateIds = Array.from(
      new Set(eventList.map((e) => e.template_id).filter(Boolean))
    );

    if (eventIds.length === 0) {
      return jsonResponse({
        data: {
          events: [],
          templates: [],
          questions: [],
          responses: [],
          attendanceLogs: [],
        },
      });
    }

    const [
      { data: templates },
      { data: questions },
      { data: responses, error: respErr },
      { data: attendanceLogs },
    ] = await Promise.all([
      templateIds.length > 0
        ? dbClient
          .from('evaluation_templates')
          .select('template_id, template_name, instructions')
          .in('template_id', templateIds)
        : Promise.resolve({ data: [] }),
      templateIds.length > 0
        ? dbClient
          .from('evaluation_questions')
          .select(
            'question_id, template_id, question_text, question_type, is_required'
          )
          .in('template_id', templateIds)
          .order('question_id', { ascending: true })
        : Promise.resolve({ data: [] }),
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
            dwcc_id_number,
            fullname
          )
        `
        )
        .in('event_id', eventIds)
        .order('submitted_at', { ascending: false }),
      dbClient
        .from('attendance_logs')
        .select('attendance_id, event_id, student_id')
        .in('event_id', eventIds),
    ]);

    if (respErr) {
      return jsonResponse(
        { error: `Failed to load evaluation responses: ${respErr.message}` },
        500
      );
    }

    return jsonResponse({
      data: {
        events: eventList,
        templates: templates || [],
        questions: questions || [],
        responses: responses || [],
        attendanceLogs: attendanceLogs || [],
      },
    });
  }

  // Loads all student accounts in the officer's department for RFID tag registration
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
        { error: 'Department ID is required to load the student RFID directory.' },
        400
      );
    }

    if (profile?.department_id && Number(profile.department_id) !== deptId) {
      return jsonResponse(
        { error: 'Forbidden: You can only view the RFID directory for your assigned department.' },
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
        const rName = String(roleObj?.role_name || '').trim().toLowerCase();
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
    const targetRoleName = String(targetRoleObj?.role_name || '').trim().toLowerCase();
    if (targetRoleName && targetRoleName !== 'student') {
      return jsonResponse(
        {
          error: `Account "${dwccId}" belongs to a ${targetRoleObj?.role_name || 'non-student'} account and cannot be bound here.`,
        },
        400
      );
    }

    // Enforce department match
    if (deptId && Number(targetUser.department_id) !== deptId) {
      return jsonResponse(
        {
          error: `Student ${targetUser.fullname || dwccId} (${targetUser.dwcc_id_number}) belongs to another department.`,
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

    // 4. Record audit log entry (matches your audit_logs columns: user_id, action_performed)
    await dbClient.from('audit_logs').insert({
      user_id: profile?.user_id ?? null,
      action_performed: `RFID_REGISTERED|${updatedUser.dwcc_id_number}|${rfidUid}`.slice(0, 255),
    });

    return jsonResponse({
      data: {
        success: true,
        student: updatedUser,
      },
    });
  }

  // ==========================================================
  // 4. Student Functions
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

    const [
      { data: publishedEventsData, error: pubErr },
      { data: departmentsData, error: deptErr },
      { data: allMyRegsData, error: regsErr },
      { data: myAttendanceData, error: attErr },
      { data: myEvalsData, error: evalErr },
      { data: myCertsData, error: certErr },
    ] = await Promise.all([
      dbClient
        .from('events')
        .select(`
          event_id,
          title,
          description,
          banner_url,
          organizing_department_id,
          audience_scope,
          is_paid_event,
          registration_fee,
          max_registration_limit,
          registration_deadline,
          approval_status,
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
        .eq('approval_status', 'Published')
        .order('created_at', { ascending: false }),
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
            organizing_department_id,
            audience_scope,
            is_paid_event,
            registration_fee,
            registration_deadline,
            approval_status,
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
        .select('certificate_id, event_id, certificate_code, pdf_file_path, issued_at')
        .eq('student_id', studentId),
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

    const pickPrimaryClearance = (clearancesRaw) => {
      const list = Array.isArray(clearancesRaw)
        ? clearancesRaw
        : clearancesRaw
          ? [clearancesRaw]
          : [];
      return (
        list.find((c) => c.clearance_status === 'Approved') ||
        list.find((c) => c.clearance_status === 'No Approval Required') ||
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

    const eligiblePublishedEvents = (publishedEventsData || [])
      .filter((ev) => {
        const scope = String(ev.audience_scope || '').trim();
        if (scope === 'Department Exclusive') {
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

        const allRegs = Array.isArray(ev.event_registrations)
          ? ev.event_registrations
          : [];
        const activeRegs = allRegs.filter(
          (r) => String(r.registration_status || '').trim() !== 'Cancelled'
        );
        const myActiveReg =
          activeRegs.find((r) => Number(r.student_id) === Number(studentId)) ||
          null;

        const maxCap = Number(ev.max_registration_limit ?? 0);
        const remainingSlots =
          maxCap > 0 ? Math.max(0, maxCap - activeRegs.length) : null;

        return {
          event_id: ev.event_id,
          title: ev.title,
          description: ev.description || '',
          banner_url: ev.banner_url || null,
          organizing_department_id: ev.organizing_department_id,
          department_code: deptObj?.department_code || 'DWCC',
          department_name: deptObj?.department_name || 'Campus-Wide',
          audience_scope: ev.audience_scope || 'Open to All DWCC',
          is_paid_event: Boolean(ev.is_paid_event),
          registration_fee: Number(ev.registration_fee ?? 0),
          max_registration_limit: maxCap > 0 ? maxCap : null,
          registered_count: activeRegs.length,
          remaining_slots: remainingSlots,
          registration_deadline: ev.registration_deadline || null,
          approval_status: ev.approval_status,
          evaluation_unlocked: Boolean(ev.evaluation_unlocked),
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
          organizing_department_id: ev.organizing_department_id ?? null,
          department_code: deptObj?.department_code || 'DWCC',
          department_name: deptObj?.department_name || 'Campus-Wide',
          audience_scope: ev.audience_scope || 'Open to All DWCC',
          is_paid_event: Boolean(ev.is_paid_event),
          registration_fee: Number(ev.registration_fee ?? 0),
          registration_deadline: ev.registration_deadline || null,
          approval_status: ev.approval_status || 'Published',
          evaluation_unlocked: Boolean(ev.evaluation_unlocked),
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

    const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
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
        organizing_department_id,
        audience_scope,
        is_paid_event,
        registration_fee,
        max_registration_limit,
        registration_deadline,
        approval_status,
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

    if (String(evRow.approval_status || '').trim() !== 'Published') {
      return jsonResponse(
        { error: 'Registration is only available for published events.' },
        400
      );
    }

    if (
      String(evRow.audience_scope || '').trim() === 'Department Exclusive' &&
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

    if (
      evRow.registration_deadline &&
      new Date(evRow.registration_deadline).getTime() < Date.now()
    ) {
      return jsonResponse(
        { error: 'The registration deadline for this event has passed.' },
        400
      );
    }

    const allRegs = Array.isArray(evRow.event_registrations)
      ? evRow.event_registrations
      : [];
    const activeRegs = allRegs.filter(
      (r) => String(r.registration_status || '').trim() !== 'Cancelled'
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

    const maxCap = Number(evRow.max_registration_limit ?? 0);
    if (maxCap > 0 && activeRegs.length >= maxCap) {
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
          String(r.registration_status || '').trim()
        )
    );

    if (isPaid && paymentReferenceNo) {
      let refQuery = dbClient
        .from('event_registrations')
        .select('registration_id')
        .ilike('payment_reference_no', paymentReferenceNo)
        .neq('registration_status', 'Payment Rejected');

      if (reusablePriorReg?.registration_id) {
        refQuery = refQuery.neq('registration_id', reusablePriorReg.registration_id);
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
          registration_timestamp: new Date().toISOString(),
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

    await dbClient.from('audit_logs').insert({
      user_id: studentId,
      action_performed: `STUDENT_EVENT_REGISTERED|${eventId}|${initialStatus}|${evRow.title}`,
    });

    return jsonResponse({
      data: {
        registration: savedReg,
      },
    });
  }

  if (action === 'uploadPaymentReceipt') {
    const eventId = String(payload?.eventId || 'EVENT').replace(/[^a-zA-Z0-9_-]/g, '');
    const studentId = Number(payload?.studentId ?? profile.user_id);
    const fileName = String(payload?.fileName || 'receipt.png');
    const contentType = String(payload?.contentType || 'application/octet-stream');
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
      ? fileName.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '')
      : 'png';
    const ext = rawExt || 'png';
    const filePath = `${eventId}/${studentId}_${Date.now()}.${ext}`;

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

    // Matches your Supabase Storage bucket name ("payment-receipt")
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

    return jsonResponse({
      data: {
        filePath,
      },
    });
  }

  // Cancels a student's active registration before the event begins
  if (action === 'cancelStudentRegistration') {
    const studentId = profile?.user_id ?? user?.user_id;
    if (!studentId) {
      return jsonResponse(
        { error: 'Unauthorized: Valid student session required.' },
        401
      );
    }

    const registrationId = Number(
      payload?.registrationId ?? payload?.registration_id ?? 0
    );
    if (!registrationId) {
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

    if (String(regRow.registration_status || '').trim() === 'Cancelled') {
      return jsonResponse(
        { error: 'This registration is already cancelled.' },
        400
      );
    }

    const { data: attRow } = await dbClient
      .from('attendance_logs')
      .select('attendance_id')
      .eq('event_id', regRow.event_id)
      .eq('student_id', studentId)
      .maybeSingle();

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
      : regRow.events;
    await dbClient.from('audit_logs').insert({
      user_id: studentId,
      action_performed: `STUDENT_REGISTRATION_CANCELLED|${regRow.event_id}|${evObj?.title || regRow.event_id}`,
    });

    return jsonResponse({
      data: {
        registration: cancelledReg,
      },
    });
  }

  // Loads student's eligible/completed events, evaluation questions, and submitted status
  if (action === 'getStudentEvaluations') {
    const studentId = Number(profile?.user_id ?? user?.user_id ?? 0);
    let dwccIdNumber = String(profile?.dwcc_id_number ?? user?.dwcc_id_number ?? '').trim();

    if (!studentId && !dwccIdNumber) {
      return jsonResponse({ error: 'Student profile ID not found.' }, 400);
    }

    if (!dwccIdNumber && studentId) {
      const { data: userRow } = await dbClient
        .from('users')
        .select('dwcc_id_number')
        .eq('user_id', studentId)
        .maybeSingle();
      dwccIdNumber = String(userRow?.dwcc_id_number || '').trim();
    }

    let attQuery = dbClient
      .from('attendance_logs')
      .select('attendance_id, event_id, student_id, dwcc_id_number, check_in_timestamp, participant_type')
      .order('check_in_timestamp', { ascending: false });

    if (studentId && dwccIdNumber) {
      const safeDwccId = sanitizeFilterValue(dwccIdNumber);
      attQuery = attQuery.or(
        `student_id.eq.${studentId},dwcc_id_number.ilike.${safeDwccId}`
      );
    } else if (studentId) {
      attQuery = attQuery.eq('student_id', studentId);
    } else {
      const safeDwccId = sanitizeFilterValue(dwccIdNumber);
      attQuery = attQuery.ilike('dwcc_id_number', safeDwccId);
    }

    const [
      { data: attendanceRows, error: attErr },
      { data: responseRows, error: respErr },
      { data: certRows, error: certErr },
    ] = await Promise.all([
      attQuery,
      studentId
        ? dbClient
            .from('evaluation_responses')
            .select('response_id, event_id, question_id, answer_text, submitted_at')
            .eq('student_id', studentId)
        : Promise.resolve({ data: [], error: null }),
      studentId
        ? dbClient
            .from('issued_certificates')
            .select(
              'certificate_id, event_id, certificate_code, pdf_file_path, issued_at'
            )
            .eq('student_id', studentId)
        : Promise.resolve({ data: [], error: null }),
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
        approval_status,
        evaluation_unlocked,
        organizing_department_id,
        departments:organizing_department_id (
          department_id,
          department_code,
          department_name
        ),
        facility_clearances (
          event_date,
          start_time,
          end_time,
          clearance_status,
          venues ( venue_name )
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
            'question_id, template_id, question_text, question_type, is_required'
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
          approval_status: ev.approval_status || '',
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

 if (action === 'submitEvaluationResponses') {
    if (!dbClient) {
      return jsonResponse({ error: 'Database client not configured.' }, 500);
    }

    const studentId = Number(
      payload?.studentId ?? payload?.student_id ?? profile?.user_id ?? user?.user_id ?? 0
    );
    if (!studentId) {
      return jsonResponse(
        { error: 'Unauthorized: Valid student session required.' },
        401
      );
    }

    const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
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
      .select('event_id, title, approval_status, evaluation_unlocked')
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

    const statusLower = String(evRow.approval_status || '').trim().toLowerCase();
    const isEvalOpen =
      Boolean(evRow.evaluation_unlocked) || statusLower === 'completed';
    if (!isEvalOpen) {
      return jsonResponse(
        { error: 'Evaluation is not currently open for this event.' },
        400
      );
    }

    const dwccIdNumber = String(profile?.dwcc_id_number || '').trim();
    let attQuery = dbClient
      .from('attendance_logs')
      .select('attendance_id')
      .eq('event_id', eventId);

    if (dwccIdNumber) {
      attQuery = attQuery.or(
        `student_id.eq.${studentId},dwcc_id_number.ilike.${sanitizeFilterValue(dwccIdNumber)}`
      );
    } else {
      attQuery = attQuery.eq('student_id', studentId);
    }

    const { data: attRows, error: attErr } = await attQuery.limit(1);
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
        const questionId = ans?.question_id ?? ans?.questionId ?? null;
        const answerVal =
          ans?.answer_text ??
          ans?.answerText ??
          ans?.answer ??
          ans?.rating ??
          ans?.value ??
          '';
        const cleanAnswer = String(answerVal ?? '').trim();
        if (!cleanAnswer) return null;

        return {
          event_id: eventId,
          student_id: studentId,
          question_id: questionId ? Number(questionId) : null,
          answer_text: cleanAnswer,
          submitted_at: submittedAtIso,
        };
      })
      .filter(Boolean);

    if (responseRows.length === 0) {
      return jsonResponse(
        { error: 'At least one non-empty evaluation response is required.' },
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

    await dbClient.from('audit_logs').insert({
      user_id: studentId,
      action_performed:
        `EVALUATION_SUBMITTED|${eventId}|STUDENT_${studentId}|${insertedResponses?.length || responseRows.length}_ANSWERS`.slice(
          0,
          255
        ),
    });

    return jsonResponse({
      data: {
        submitted: true,
        alreadySubmitted: false,
        eventId,
        responsesCount: insertedResponses?.length ?? responseRows.length,
      },
    });
  }

  if (action === 'getCertificateTemplateForEvent') {
    if (!dbClient) {
      return jsonResponse({ error: 'Database client not configured.' }, 500);
    }

    const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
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

    const certPromise = studentId
      ? dbClient
          .from('issued_certificates')
          .select(
            'certificate_id, certificate_code, pdf_file_path, email_dispatch_status, issued_student_fullname'
          )
          .eq('event_id', eventId)
          .eq('student_id', studentId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null });

    const tplPromise = dbClient
      .from('certificate_templates')
      .select(
        'cert_template_id, template_file_path, placeholder_positions_json, delivery_message'
      )
      .eq('event_id', eventId)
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

    const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();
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
    ).trim();
    const pdfBase64 = String(
      payload?.pdf_base64 ?? payload?.pdfBase64 ?? ''
    ).trim();

    if (!eventId || !studentId || !certificateCode || !pdfBase64) {
      return jsonResponse(
        {
          error:
            'eventId, studentId, certificate_code, and pdf_base64 are required.',
        },
        400
      );
    }

    const storagePath = `issued/${eventId}/${studentId}-${certificateCode}.pdf`;
    const cleanBase64 = pdfBase64
      .replace(/^data:[^;]+;base64,/i, '')
      .replace(/\s+/g, '')
      .trim();
    const binaryStr = atob(cleanBase64);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }

    let downloadUrl = '';
    const { error: uploadErr } = await dbClient.storage
      .from('issued-certificates')
      .upload(storagePath, bytes, {
        contentType: 'application/pdf',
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
          upsert: true,
        });
      if (fallbackErr) {
        return jsonResponse(
          {
            error: `Failed to upload certificate PDF: ${uploadErr.message || fallbackErr.message}`,
          },
          500
        );
      }
      const { data: pub } = dbClient.storage
        .from('event-banners')
        .getPublicUrl(storagePath);
      downloadUrl = pub?.publicUrl || '';
    }

    const { data: insertedCert, error: insertErr } = await dbClient
      .from('issued_certificates')
      .upsert(
        {
          certificate_code: certificateCode,
          event_id: eventId,
          student_id: studentId,
          issued_student_fullname: issuedStudentFullname,
          pdf_file_path: storagePath,
          email_dispatch_status: 'Pending',
        },
        { onConflict: 'event_id,student_id' }
      )
      .select(
        'certificate_id, certificate_code, pdf_file_path, email_dispatch_status, issued_student_fullname'
      )
      .single();

    if (insertErr) {
      return jsonResponse(
        { error: `Failed to save issued certificate: ${insertErr.message}` },
        500
      );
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
    const eventId = String(payload?.eventId ?? payload?.event_id ?? '').trim();

    if (!studentId || !eventId) {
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

    const certResult = await issueCertificateAndEmailStudent(dbClient, {
      studentId,
      eventId,
      profile: isSelf ? profile : null,
      existingCertificateId:
        payload?.certificateId ?? payload?.certificate_id ?? null,
      recipientEmail: String(
        payload?.recipientEmail ?? payload?.recipient_email ?? ''
      ).trim(),
      studentName: String(
        payload?.studentName ?? payload?.student_name ?? ''
      ).trim(),
      eventTitle: String(
        payload?.eventTitle ?? payload?.event_title ?? ''
      ).trim(),
      eventDate: String(payload?.eventDate ?? payload?.event_date ?? '').trim(),
      certificateCode: String(
        payload?.certificateCode ?? payload?.certificate_code ?? ''
      ).trim(),
      certificateMessage: String(
        payload?.certificateMessage ??
          payload?.certificate_message ??
          payload?.email_body ??
          ''
      ).trim(),
      pdfBase64,
      pdfFilePath,
      certificateUrl,
    });

    if (certResult.error) {
      return jsonResponse(
        { error: certResult.error },
        certResult.status || 400
      );
    }

    return jsonResponse(certResult);
  }

  /// Loads student's issued certificates with event, venue, and certificate template details
  if (action === 'getMyCertificates') {
    const studentId = Number(profile?.user_id || 0);
    if (!studentId) {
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

    const [{ data: eventsData, error: evErr }, { data: tplData, error: tplErr }] =
      await Promise.all([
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
              event_date,
              start_time,
              end_time,
              clearance_status,
              venues ( venue_name )
            )
            `
          )
          .in('event_id', eventIds),
        dbClient
          .from('certificate_templates')
          .select('*')
          .in('event_id', eventIds)
          .order('cert_template_id', { ascending: false }),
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

    const tplByEvent = new Map();
    (tplData || []).forEach((t) => {
      const key = String(t.event_id);
      if (!tplByEvent.has(key)) {
        tplByEvent.set(key, t);
      }
    });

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
          cert.issued_student_fullname || profile.fullname || 'DWCC Student',
        dwcc_id_number: profile.dwcc_id_number || '',
        pdf_file_path: cert.pdf_file_path || resolvedTemplatePath,
        email_dispatch_status: cert.email_dispatch_status || 'Generated',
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
    if (!callerId) {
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
    const certificateId =
      payload?.certificate_id ?? payload?.certificateId ?? null;

    if (!rawPath && !certificateId) {
      return jsonResponse(
        { error: 'filePath, pdf_file_path, or certificate_id is required.' },
        400
      );
    }

    let certQuery = dbClient
      .from('issued_certificates')
      .select('certificate_id, student_id, pdf_file_path');

    if (certificateId) {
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
        data: { url: targetPath, signedUrl: targetPath },
      });
    }

    for (const bucket of ['issued-certificates', 'event-banners']) {
      const { data: signedData, error: signErr } = await dbClient.storage
        .from(bucket)
        .createSignedUrl(targetPath, 60 * 60);

      if (!signErr && signedData?.signedUrl) {
        return jsonResponse({
          data: {
            url: signedData.signedUrl,
            signedUrl: signedData.signedUrl,
            bucket,
          },
        });
      }

      const { data: publicData } = dbClient.storage
        .from(bucket)
        .getPublicUrl(targetPath);

      if (publicData?.publicUrl) {
        return jsonResponse({
          data: {
            url: publicData.publicUrl,
            signedUrl: publicData.publicUrl,
            bucket,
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
    const studentId = Number(profile?.user_id || 0);
    if (!studentId) {
      return jsonResponse({ error: 'Student profile ID not found.' }, 400);
    }

    const [
      { data: attRows, error: attErr },
      { data: regRows, error: regErr },
      { data: certRows, error: certErr },
    ] = await Promise.all([
      dbClient
        .from('attendance_logs')
        .select('attendance_id, event_id, participant_type, check_in_timestamp')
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
      new Set([
        ...(attRows || []).map((a) => a.event_id),
        ...(regRows || []).map((r) => r.event_id),
      ].filter(Boolean))
    );

    let eventById = new Map();
    if (eventIds.length > 0) {
      const { data: eventsData } = await dbClient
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
            event_date,
            start_time,
            end_time,
            clearance_status,
            venues ( venue_name )
          )
          `
        )
        .in('event_id', eventIds);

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

    // Verify current password against Supabase Auth before changing it
    if (profile.email && typeof dbClient.auth?.signInWithPassword === 'function') {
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
    fullname: rawFullname,
    ...(!isStudent && nextEmail ? { email: nextEmail } : {}),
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

  await dbClient.from('audit_logs').insert({
    user_id: profile.user_id,
    action_performed: `PROFILE_UPDATED|${profile.user_id}|${
      profile.dwcc_id_number || ''
    }|PWD_${rawPassword ? 'UPDATED' : 'UNCHANGED'}`.slice(0, 255),
  });

  return jsonResponse({
    data: {
      ...profile,
      ...updatedRow,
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
    const isCrossOrigin = Boolean(originHeader && originHeader !== url.origin);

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
        const body = await request.json();
        const email = String(body?.email || '').trim().toLowerCase();
        const password = String(body?.password || '');

        if (!email || !password) {
          return respond({ error: 'Email and password are required.' }, 400);
        }

        const { dbClient, authClient } = getSupabaseClients(env);
        if (!dbClient || !authClient) {
          return respond(
            { error: 'Server Supabase configuration is missing.' },
            500
          );
        }

        const { data: signInData, error: signInErr } =
          await authClient.auth.signInWithPassword({ email, password });

        if (signInErr || !signInData?.session || !signInData?.user) {
          return respond(
            { error: signInErr?.message || 'Invalid login credentials.' },
            401
          );
        }

        const { profile, debugError } = await resolveProfileByAuthUser(
          dbClient,
          signInData.user
        );
        if (!profile) {
          return respond(
            {
              error: `Authenticated in Supabase Auth, but profile lookup failed: ${debugError || 'No matching record in public.users.'
                }`,
            },
            403
          );
        }

        const statusNorm = String(profile.account_status || '').trim().toLowerCase();
        if (statusNorm === 'pending') {
          return respond(
            {
              error:
                'Your account is still pending OTP verification. Please verify your @dwcc.edu.ph email before signing in.',
              code: 'ACCOUNT_PENDING_VERIFICATION',
              requiresOtp: true,
              redirectTo: 'verify',
              email: profile.email || email,
            },
            403
          );
        }

        if (statusNorm !== 'active') {
          return respond(
            {
              error: `Your account is currently ${profile.account_status || 'inactive'
                }. Please contact your department officer or administrator.`,
              code: 'ACCOUNT_NOT_ACTIVE',
            },
            403
          );
        }

        const token = signInData.session.access_token;
        const maxAge = signInData.session.expires_in || 60 * 60 * 24;

        await dbClient.from('audit_logs').insert({
          user_id: profile.user_id,
          action_performed: 'USER_LOGIN',
        });

        return respond(
          { user: profile, accessToken: token },
          200,
          { 'Set-Cookie': buildSessionCookie(token, maxAge, isCrossOrigin, isHttps) }
        );
      } catch (err) {
        return respond(
          { error: err?.message || 'Unexpected authentication error.' },
          500
        );
      }
    }

    // 2. Auth Session Check
    if (url.pathname === '/api/auth/session' && request.method === 'GET') {
      const auth = await getAuthenticatedSession(request, env);
      if (auth.error) {
        const isMissing = auth.status === 401;
        return respond(
          {
            user: null,
            authenticated: false,
            error: isMissing ? null : auth.error,
          },
          isMissing ? 200 : auth.status
        );
      }
      return respond({ user: auth.profile, authenticated: true });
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