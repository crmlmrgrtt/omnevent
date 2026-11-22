import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export function getDefaultRouteForRole(role) {
  if (!role) return null;
  const normalized = role.toLowerCase();

  if (normalized.includes('student')) return '/students/events';
  if (normalized.includes('officer')) return '/officers/Overview';
  if (normalized.includes('adviser')) return '/advisers/officers';
  if (normalized.includes('isso') || normalized.includes('system')) return '/isso/accounts';
  if (
    normalized.includes('admin') ||
    normalized.includes('office') ||
    normalized.includes('personnel')
  ) {
    return '/admin-office/overview';
  }

  return null;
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

  // 2. Profile or role failed to resolve -> show clean recovery UI instead of looping
  const defaultRoute = getDefaultRouteForRole(role);
  if (!profile || !role || !defaultRoute || profileError) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#f4f9f6] p-6 text-center space-y-3">
        <p className="text-xs font-semibold text-red-700">
          Signed in, but your DWCC profile could not be resolved (
          {role || profileError || 'No role assigned'}).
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
    const userRoleLower = role.toLowerCase();
    const isAllowed = allowedRoles.some((allowed) => {
      const allowedLower = allowed.toLowerCase();
      if (allowedLower.includes('officer') && userRoleLower.includes('officer')) return true;
      if (
        (allowedLower.includes('isso') || allowedLower.includes('system')) &&
        (userRoleLower.includes('isso') || userRoleLower.includes('system'))
      ) {
        return true;
      }
      if (
        (allowedLower.includes('admin') ||
          allowedLower.includes('office') ||
          allowedLower.includes('personnel')) &&
        (userRoleLower.includes('admin') ||
          userRoleLower.includes('office') ||
          userRoleLower.includes('personnel'))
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