import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export const CLOSED_ACCOUNT_CERTIFICATES_ROUTE = '/closed/certificates';
export const INACTIVE_STUDENT_ALLOWED_ROUTES = new Set([
  '/students/events',
  '/students/certificates',
  '/students/fines',
]);

export function getDefaultRouteForRole(role, accountStatus = '') {
  const normalizedStatus = String(accountStatus || '')
    .trim()
    .toLowerCase();

  if (normalizedStatus === 'closed') {
    return CLOSED_ACCOUNT_CERTIFICATES_ROUTE;
  }

  if (!role) return null;
  const normalized = String(role).trim().toLowerCase();

  if (normalized.includes('student')) {
    return normalizedStatus === 'inactive'
      ? '/students/events'
      : '/students/events';
  }
  if (
    normalized.includes('department officer') ||
    normalized.includes('officer')
  ) {
    return '/officers/overview';
  }
  if (
    normalized.includes('department adviser') ||
    normalized.includes('adviser') ||
    normalized.includes('advisor')
  ) {
    return '/adviser/overview';
  }
  if (normalized.includes('isso') || normalized.includes('system')) {
    return '/isso/overview';
  }
  if (
    normalized.includes('admin personnel') ||
    normalized.includes('admin office') ||
    normalized.includes('admin') ||
    normalized.includes('office') ||
    normalized.includes('personnel')
  ) {
    return '/admin-office/overview';
  }

  return null;
}

function resolveEffectiveRole(role, profile) {
  const candidate =
    role ||
    profile?.role_name ||
    (Array.isArray(profile?.roles)
      ? profile.roles[0]?.role_name
      : profile?.roles?.role_name) ||
    null;

  return typeof candidate === 'string' && candidate.trim()
    ? candidate.trim()
    : null;
}

export default function PageGuard({ allowedRoles = [], children }) {
  const { session, user, profile, role, profileError, loading, signOut } =
    useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f4f9f6] text-[#193d26] text-xs font-medium">
        Loading OmnEvent DWCC...
      </div>
    );
  }

  // 1. Unauthenticated -> send to login
  if (!session || !user) {
    return <Navigate to="/login" replace />;
  }

  const effectiveRole = resolveEffectiveRole(role, profile);
  const statusNormalized = String(profile?.account_status || '')
    .trim()
    .toLowerCase();
  const isClosed = statusNormalized === 'closed';
  const isInactive = statusNormalized === 'inactive';
  const defaultRoute = getDefaultRouteForRole(
    effectiveRole,
    profile?.account_status
  );

  // 2. Profile or role failed to resolve -> show clean recovery UI instead of looping
  if (!profile || (!isClosed && (!effectiveRole || !defaultRoute)) || profileError) {
    const detailMessage = profileError
      ? profileError
      : !effectiveRole
        ? 'No role assigned'
        : `Unmapped role: "${effectiveRole}"`;

    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#f4f9f6] p-6 text-center space-y-3">
        <p className="text-xs font-semibold text-red-700">
          Signed in, but your DWCC profile could not be resolved ({detailMessage}).
        </p>
        <button
          type="button"
          onClick={signOut}
          className="px-4 py-2 rounded-xl bg-[#1D4B2C] text-white text-xs font-semibold hover:bg-[#153921]"
        >
          Sign Out
        </button>
      </div>
    );
  }

  // 3. Enforce Account Lifecycle Policies
  if (statusNormalized === 'suspended') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#f4f9f6] p-6 text-center space-y-3">
        <h2 className="text-base font-bold text-gray-900">Account Suspended</h2>
        <p className="text-xs text-gray-600 max-w-sm">
          Your OmnEvent DWCC account is currently suspended. Please contact the
          ISSO System Administrator for assistance.
        </p>
        <button
          type="button"
          onClick={signOut}
          className="px-4 py-2 rounded-xl bg-[#1D4B2C] text-white text-xs font-semibold hover:bg-[#153921]"
        >
          Sign Out
        </button>
      </div>
    );
  }

  if (isClosed) {
    if (
      !allowedRoles.includes('Closed_Account') &&
      location.pathname !== CLOSED_ACCOUNT_CERTIFICATES_ROUTE
    ) {
      return <Navigate to={CLOSED_ACCOUNT_CERTIFICATES_ROUTE} replace />;
    }
    return children;
  }

  // 4. Role-Based Access Control with normalized matching
  if (allowedRoles.length > 0) {
    const userRoleLower = String(effectiveRole).toLowerCase();
    const isAllowed = allowedRoles.some((allowed) => {
      const allowedLower = String(allowed || '')
        .trim()
        .toLowerCase();
      if (!allowedLower || allowedLower === 'closed_account') return false;
      if (
        allowedLower.includes('department officer') &&
        userRoleLower.includes('department officer')
      ) {
        return true;
      }
      if (
        allowedLower.includes('isso system admin') &&
        userRoleLower.includes('isso system admin')
      ) {
        return true;
      }
      if (
        (allowedLower.includes('admin personnel') ||
          allowedLower.includes('admin office')) &&
        (userRoleLower.includes('admin personnel') ||
          userRoleLower.includes('admin office') ||
          userRoleLower.includes('admin'))
      ) {
        return true;
      }
      return allowedLower === userRoleLower;
    });

    if (!isAllowed && defaultRoute !== location.pathname) {
      return <Navigate to={defaultRoute} replace />;
    }
  }

  // 5. Inactive students stay on their dashboard with only Certificates & Fines available
  if (
    userRoleLowerIncludesStudent(effectiveRole) &&
    isInactive &&
    !INACTIVE_STUDENT_ALLOWED_ROUTES.has(location.pathname)
  ) {
    return <Navigate to="/students/events" replace />;
  }

  return children;
}

function userRoleLowerIncludesStudent(role) {
  return String(role || '')
    .trim()
    .toLowerCase()
    .includes('student');
}