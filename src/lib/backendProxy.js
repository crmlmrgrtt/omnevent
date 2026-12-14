const DEFAULT_TIMEOUT_MS = 45000;
export const EMAIL_DISPATCH_TIMEOUT_MS = 60000;
const SESSION_TOKEN_STORAGE_KEY = 'omnevent_access_token';

// ==========================================
// INTERNAL TRANSPORT & RESPONSE HELPERS
// ==========================================

function getStoredAccessToken() {
  try {
    return sessionStorage.getItem(SESSION_TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function setStoredAccessToken(token) {
  try {
    if (token) {
      sessionStorage.setItem(SESSION_TOKEN_STORAGE_KEY, token);
    } else {
      sessionStorage.removeItem(SESSION_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted browser modes
  }
}

function normalizeHeaders(rawHeaders) {
  const result = {};
  if (!rawHeaders) return result;

  if (rawHeaders instanceof Headers) {
    rawHeaders.forEach((value, key) => {
      result[key] = value;
    });
    return result;
  }

  if (Array.isArray(rawHeaders)) {
    for (const [key, value] of rawHeaders) {
      if (key) result[key] = value;
    }
    return result;
  }

  return { ...rawHeaders };
}

function hasAuthorizationHeader(headersObj) {
  return Object.keys(headersObj).some((key) => key.toLowerCase() === 'authorization');
}

async function parseJsonSafe(response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { error: text };
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const effectiveTimeout =
    typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);
  const token = getStoredAccessToken();

  const mergedHeaders = normalizeHeaders(options.headers);
  if (token && !hasAuthorizationHeader(mergedHeaders)) {
    mergedHeaders.Authorization = `Bearer ${token}`;
  }

  try {
    return await fetch(url, {
      ...options,
      headers: mergedHeaders,
      credentials: options.credentials ?? 'include',
      signal: controller.signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('Request timed out. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// Converts a browser File/Blob to base64 and uploads it via the Worker proxy
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      resolve(commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl);
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export async function uploadEventAsset({ file, assetType, eventId, departmentId }, options = {}) {
  if (!file) {
    throw new Error('A file is required for upload.');
  }
  const base64Data = await fileToBase64(file);
  return callProxy(
    'uploadEventAsset',
    {
      assetType,
      eventId,
      departmentId,
      fileName: file.name,
      contentType: file.type || 'application/octet-stream',
      base64Data,
    },
    options
  );
}

// ==========================================
// CORE PROXY & AUTHENTICATION FUNCTIONS
// ==========================================

export async function callProxy(action, payload = {}, options = {}) {
  if (!action || typeof action !== 'string') {
    throw new Error('A valid proxy action name is required.');
  }

  const response = await fetchWithTimeout(
    '/api/proxy',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, payload }),
    },
    options.timeoutMs
  );

  const result = await parseJsonSafe(response);
  if (!response.ok) {
    if (response.status === 401) {
      setStoredAccessToken('');
    }
    const message =
      result?.error ||
      result?.message ||
      (response.status === 401
        ? 'Your session has expired. Please sign in again.'
        : 'Proxy request failed.');
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  return result.data;
}

export async function dispatchEmailWithProxy(action, payload = {}, options = {}) {
  return callProxy(action, payload, {
    timeoutMs: EMAIL_DISPATCH_TIMEOUT_MS,
    ...options,
  });
}

export async function loginWithProxy(email, password, options = {}) {
  const response = await fetchWithTimeout(
    '/api/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    },
    options.timeoutMs
  );

  const result = await parseJsonSafe(response);
  if (!response.ok) {
    const error = new Error(result?.error || result?.message || 'Login failed.');
    error.status = response.status;
    error.code = result?.code;
    error.requiresOtp = result?.requiresOtp;
    error.redirectTo = result?.redirectTo;
    error.email = result?.email;
    throw error;
  }

  if (result?.accessToken) {
    setStoredAccessToken(result.accessToken);
  }

  // Worker returns { user: profile, accessToken }
  return result.user ?? result.profile ?? null;
}

export async function getSessionProfile(options = {}) {
  try {
    const response = await fetchWithTimeout(
      '/api/auth/session',
      { method: 'GET' },
      options.timeoutMs
    );
    if (response.status === 401) {
      setStoredAccessToken('');
      return null;
    }
    if (!response.ok) {
      const result = await parseJsonSafe(response);
      const error = new Error(
        result?.error || result?.message || 'Unable to verify session.'
      );
      error.status = response.status;
      throw error;
    }
    const result = await parseJsonSafe(response);
    // Worker returns { user: auth.profile }
    return result.user ?? result.profile ?? null;
  } catch (err) {
    if (err?.name === 'AbortError' || err?.message === 'Request timed out. Please try again.') {
      throw err;
    }
    if (typeof err?.status === 'number') {
      throw err;
    }
    return null;
  }
}

export async function logoutWithProxy(options = {}) {
  setStoredAccessToken('');
  try {
    await fetchWithTimeout(
      '/api/auth/logout',
      { method: 'POST' },
      options.timeoutMs
    );
  } catch {
    // Ignore network errors on logout so client session cleanup still proceeds
  }
}

// ==========================================
// LANDING PAGE / PUBLIC PROXY HELPERS
// ==========================================

export async function getPublicDepartments(options = {}) {
  const data = await callProxy('getDepartments', {}, options);
  return Array.isArray(data) ? data : [];
}

export async function getPublicLandingData(payload = {}, options = {}) {
  return callProxy('getPublicLandingData', payload, options);
}

export async function verifyPublicCredential(payload = {}, options = {}) {
  return callProxy('verifyPublicCredential', payload, options);
}

export async function signUpWithProxy(payload = {}, options = {}) {
  return callProxy('signUp', payload, options);
}

export async function verifySignUpOtpWithProxy(payload = {}, options = {}) {
  return callProxy('verifySignUpOtp', payload, options);
}

export async function resendSignUpOtpWithProxy(payload = {}, options = {}) {
  return callProxy('resendSignUpOtp', payload, options);
}

export async function requestPasswordResetWithProxy(email, redirectTo, options = {}) {
  return callProxy('resetPassword', { email, redirectTo }, options);
}

export async function submitAccountPetitionWithProxy(payload = {}, options = {}) {
  return callProxy('submitAccountPetition', payload, options);
}

export async function getMyNotifications(payload = {}, options = {}) {
  return callProxy('getMyNotifications', payload, options);
}

export async function markNotificationsRead(notificationIds = [], options = {}) {
  return callProxy('markNotificationsRead', { notification_ids: notificationIds }, options);
}

// ==========================================
// OFFICER PORTAL PROXY HELPERS
// ==========================================

export async function getOfficerOverviewDashboard(payload = {}, options = {}) {
  return callProxy('getOfficerOverviewDashboard', payload, options);
}

export async function getOfficerMasterlistRoster(payload = {}, options = {}) {
  return callProxy('getOfficerMasterlistRoster', payload, options);
}

export async function getOfficerMasterlistHistory(payload = {}, options = {}) {
  return callProxy('getOfficerMasterlistHistory', payload, options);
}

export async function saveOfficerMasterlist(payload = {}, options = {}) {
  return callProxy('saveOfficerMasterlist', payload, options);
}

export async function getNextEventId(payload = {}, options = {}) {
  return callProxy('getNextEventId', payload, options);
}

export async function getActiveVenues(payload = {}, options = {}) {
  return callProxy('getActiveVenues', payload, options);
}

export async function createEventRequest(payload = {}, options = {}) {
  return callProxy('createEventRequest', payload, options);
}

export async function getOfficerEventsDirectory(payload = {}, options = {}) {
  return callProxy('getOfficerEventsDirectory', payload, options);
}

export async function getOfficerEventsList(payload = {}, options = {}) {
  return callProxy('getOfficerDepartmentEvents', payload, options);
}

export async function cancelOfficerEvent(payload = {}, options = {}) {
  return callProxy('cancelOfficerEvent', payload, options);
}

export async function getOfficerFacilitiesData(payload = {}, options = {}) {
  return callProxy('getFacilityScheduleAndRequests', payload, options);
}

export async function submitOfficerFacilityRequest(payload = {}, options = {}) {
  return callProxy('submitFacilityRequest', payload, options);
}

export async function requestOfficerFacilityReschedule(payload = {}, options = {}) {
  return callProxy('requestFacilityReschedule', payload, options);
}

export async function getOfficerPublishEvents(payload = {}, options = {}) {
  return callProxy('getPublishableDepartmentEvents', payload, options);
}

export async function getOfficerEventPublishSetup(payload = {}, options = {}) {
  return callProxy('getEventPublishSetup', payload, options);
}

export async function saveOfficerEventPublishSetup(payload = {}, options = {}) {
  return callProxy('saveEventPublishSetup', payload, options);
}

export async function getOfficerAttendanceEvents(payload = {}, options = {}) {
  return getOfficerEventsList(payload, options);
}

export async function getEventAttendanceConsole(payload = {}, options = {}) {
  return callProxy('getEventAttendanceAndRegs', payload, options);
}

export async function checkInOfficerStudentAttendance(payload = {}, options = {}) {
  return callProxy('checkInAttendee', payload, options);
}

export async function unlockOfficerEventEvaluations(payload = {}, options = {}) {
  return callProxy('unlockEventEvaluations', payload, options);
}

// ======================================================
// ISSO (Super Admin) — Overview & Alumni Petitions
// ======================================================

export async function getIssoOverviewData(payload = {}, options = {}) {
  return callProxy('getIssoOverviewData', payload, options);
}

export async function getIssoAccountsDirectory(payload = {}, options = {}) {
  return callProxy('getIssoAccountsDirectory', payload, options);
}

export async function createIssoAccount(payload = {}, options = {}) {
  return callProxy('createIssoAccount', payload, options);
}

export async function updateIssoAccount(payload = {}, options = {}) {
  return callProxy('updateIssoAccount', payload, options);
}

export async function toggleIssoAccountStatus(payload = {}, options = {}) {
  return callProxy('toggleIssoAccountStatus', payload, options);
}

export async function getIssoPetitionsData(payload = {}, options = {}) {
  return callProxy('getIssoPetitionsData', payload, options);
}

export async function reviewIssoAccountPetition(payload = {}, options = {}) {
  return callProxy('reviewIssoAccountPetition', payload, options);
}