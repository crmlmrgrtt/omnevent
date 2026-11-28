import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { callProxy, getSessionProfile, logoutWithProxy } from '../lib/backendProxy';

const AuthContext = createContext({});

const IDLE_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes of inactivity for any role
const ACTIVITY_WRITE_THROTTLE_MS = 2000;
const LAST_ACTIVE_KEY = 'omnevent_last_active_at';
const ACTIVITY_EVENTS = [
  'mousemove',
  'mousedown',
  'keydown',
  'scroll',
  'touchstart',
  'wheel',
];

function buildSessionFromProfile(userProfile) {
  if (!userProfile) return null;
  const authId = userProfile.auth_user_id || userProfile.user_id || null;
  return {
    user: {
      id: authId,
      user_id: userProfile.user_id,
      email: userProfile.email || '',
      role: userProfile.roles?.role_name ?? userProfile.role_name ?? null,
    },
  };
}

function normalizeProfileData(data) {
  if (!data || typeof data !== 'object') return null;
  const raw = data.profile && typeof data.profile === 'object' ? data.profile : data;
  const roleObj = Array.isArray(raw.roles) ? raw.roles[0] : raw.roles;
  const deptObj = Array.isArray(raw.departments) ? raw.departments[0] : raw.departments;
  return {
    ...raw,
    roles: roleObj || null,
    departments: deptObj || null,
  };
}

export const AuthProvider = ({ children }) => {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [profileError, setProfileError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [timedOutMessage, setTimedOutMessage] = useState(null);

  const idleTimerRef = useRef(null);
  const lastWriteRef = useRef(0);

  const loadProfileFromProxy = useCallback(async ({ showLoading = true } = {}) => {
    if (showLoading) {
      setLoading(true);
    }

    try {
      setProfileError(null);

      // Check active HttpOnly cookie session first so unauthenticated visitors don't trigger 401 errors
      const sessionProfile = await getSessionProfile();
      let normalized = normalizeProfileData(sessionProfile);

      if (!normalized) {
        const proxyData = await callProxy('getMyProfile', {});
        normalized = normalizeProfileData(proxyData);
      }

      if (!normalized) {
        setSession(null);
        setProfile(null);
        return null;
      }

      setProfile(normalized);
      setSession(buildSessionFromProfile(normalized));
      return normalized;
    } catch (err) {
      const status = err?.status;
      const message =
        err instanceof Error ? err.message : 'Unable to load DWCC user profile.';

      if (
        status === 401 ||
        /401|unauthorized|missing session|invalid or expired session|session expired/i.test(
          message
        )
      ) {
        setSession(null);
        setProfile(null);
        setProfileError(null);
        return null;
      }

      console.error('Error loading DWCC user profile:', message);
      setProfile(null);
      setProfileError(message);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const signOut = useCallback(async ({ reason = null } = {}) => {
    if (idleTimerRef.current) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    lastWriteRef.current = 0;

    try {
      await logoutWithProxy();
    } finally {
      localStorage.removeItem(LAST_ACTIVE_KEY);
      setSession(null);
      setProfile(null);
      setProfileError(null);
      setLoading(false);
      if (reason) {
        setTimedOutMessage(reason);
      }
    }
  }, []);

  const clearTimedOutMessage = useCallback(() => {
    setTimedOutMessage(null);
  }, []);

  useEffect(() => {
    let active = true;

    (async () => {
      if (!active) return;
      await loadProfileFromProxy({ showLoading: true });
    })();

    const handleStorageChange = (event) => {
      if (!active) return;
      if (event.key === LAST_ACTIVE_KEY && event.newValue === null) {
        setSession(null);
        setProfile(null);
        setProfileError(null);
        setLoading(false);
      }
    };

    window.addEventListener('storage', handleStorageChange);

    return () => {
      active = false;
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [loadProfileFromProxy]);

  // 10-minute inactivity timer for any authenticated user regardless of role
  useEffect(() => {
    if (!session) {
      if (idleTimerRef.current) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      return;
    }

    setTimedOutMessage(null);

    const expireIfIdle = () => {
      const lastActive = Number(localStorage.getItem(LAST_ACTIVE_KEY) || Date.now());
      const elapsed = Date.now() - lastActive;
      if (elapsed >= IDLE_TIMEOUT_MS) {
        signOut({
          reason: 'You were automatically logged out due to 10 minutes of inactivity.',
        });
        return true;
      }
      return false;
    };

    const scheduleLogout = (remainingMs) => {
      if (idleTimerRef.current) {
        window.clearTimeout(idleTimerRef.current);
      }
      idleTimerRef.current = window.setTimeout(() => {
        if (!expireIfIdle()) {
          const lastActive = Number(localStorage.getItem(LAST_ACTIVE_KEY) || Date.now());
          scheduleLogout(IDLE_TIMEOUT_MS - (Date.now() - lastActive));
        }
      }, Math.max(0, remainingMs));
    };

    const recordActivity = () => {
      const now = Date.now();
      if (now - lastWriteRef.current < ACTIVITY_WRITE_THROTTLE_MS) {
        return;
      }
      lastWriteRef.current = now;
      localStorage.setItem(LAST_ACTIVE_KEY, String(now));
      scheduleLogout(IDLE_TIMEOUT_MS);
    };

    const handleCrossTabActivity = (event) => {
      if (event.key === LAST_ACTIVE_KEY && event.newValue) {
        const lastActive = Number(event.newValue);
        if (Number.isFinite(lastActive)) {
          lastWriteRef.current = lastActive;
          const elapsed = Date.now() - lastActive;
          if (elapsed < IDLE_TIMEOUT_MS) {
            scheduleLogout(IDLE_TIMEOUT_MS - elapsed);
          }
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (!expireIfIdle()) {
          const lastActive = Number(localStorage.getItem(LAST_ACTIVE_KEY) || Date.now());
          scheduleLogout(IDLE_TIMEOUT_MS - (Date.now() - lastActive));
        }
      }
    };

    // Initialize activity timestamp on mount/login
    if (expireIfIdle()) {
      return;
    }

    const existingLastActive = Number(localStorage.getItem(LAST_ACTIVE_KEY));
    const initialLastActive =
      existingLastActive && Date.now() - existingLastActive < IDLE_TIMEOUT_MS
        ? existingLastActive
        : Date.now();

    lastWriteRef.current = initialLastActive;
    localStorage.setItem(LAST_ACTIVE_KEY, String(initialLastActive));
    scheduleLogout(IDLE_TIMEOUT_MS - (Date.now() - initialLastActive));

    ACTIVITY_EVENTS.forEach((eventName) => {
      window.addEventListener(eventName, recordActivity, { passive: true });
    });
    window.addEventListener('storage', handleCrossTabActivity);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      if (idleTimerRef.current) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      ACTIVITY_EVENTS.forEach((eventName) => {
        window.removeEventListener(eventName, recordActivity);
      });
      window.removeEventListener('storage', handleCrossTabActivity);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [session, signOut]);

  const refreshProfile = useCallback(
    () => loadProfileFromProxy({ showLoading: true }),
    [loadProfileFromProxy]
  );

  const value = {
    session,
    user: session?.user ?? null,
    profile,
    profileError,
    role: profile?.roles?.role_name ?? profile?.role_name ?? null,
    loading,
    timedOutMessage,
    clearTimedOutMessage,
    signOut,
    refreshProfile,
    refreshSession: refreshProfile,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => useContext(AuthContext);