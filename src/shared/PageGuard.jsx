import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export function getDefaultRouteForRole(role) {
  if (!role) return null;
  const normalized = String(role).trim().toLowerCase();

  if (normalized.includes('student')) return '/students/events';
  if (
    normalized.includes('department officer') ||
    normalized.includes('officer')
  ) {
    return '/officers/overview';
  }
  if (normalized.includes('department adviser')) return '/adviser/overview';
  if (normalized.includes('isso') || normalized.includes('system')) {
    return '/isso/overview';
  }
  if (
    normalized.includes('admin personnel') ||
    normalized.includes('admin office') ||
    normalized.includes('admin')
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
  const { session, profile, role, profileError, loading, signOut } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f4f9f6] text-[#193d26] text-xs font-medium">
        Loading OmnEvent DWCC...
      </div>
    );
  }

  // 1. Unauthenticated -> send to landing portal
  if (!session) {
    return <Navigate to="/login" replace />;
  }

  const effectiveRole = resolveEffectiveRole(role, profile);
  const defaultRoute = getDefaultRouteForRole(effectiveRole);

  // 2. Profile or role failed to resolve -> show clean recovery UI instead of looping
  if (!profile || !effectiveRole || !defaultRoute || profileError) {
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

  // 3. Enforce Account Lifecycle Policies (BP-09)
  const status = profile.account_status;
  if (status === 'Suspended') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#f4f9f6] p-6 text-center space-y-3">
        <h2 className="text-base font-bold text-gray-900">Account Suspended</h2>
        <p className="text-xs text-gray-600 max-w-sm">
          Your OmnEvent DWCC account is currently suspended. Please contact the ISSO System Administrator for assistance.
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

  if (
    (status === 'Graduated' || status === 'Inactive') &&
    !allowedRoles.includes('Alumni_Restricted')
  ) {
    if (window.location.pathname !== '/alumni-portal') {
      return <Navigate to="/alumni-portal" replace />;
    }
  }

  // 4. Role-Based Access Control (BP-07) with normalized matching
  if (allowedRoles.length > 0) {
    const userRoleLower = effectiveRole.toLowerCase();
    const isAllowed = allowedRoles.some((allowed) => {
      const allowedLower = String(allowed || '').trim().toLowerCase();
      if (!allowedLower) return false;
      if (
        allowedLower.includes('department officer') &&
        userRoleLower.includes('department officer')
      ) {
        return true;
      }
      if (
        allowedLower.includes('isso system admin') &&
        (userRoleLower.includes('isso system admin'))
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

    if (!isAllowed && defaultRoute !== window.location.pathname) {
      return <Navigate to={defaultRoute} replace />;
    }
  }

  return children;
}