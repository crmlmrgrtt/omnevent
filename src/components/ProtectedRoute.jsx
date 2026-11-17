import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export const getDefaultRouteForRole = (role) => {
  if (!role) return null;
  const normalized = role.toLowerCase();

  if (normalized.includes('student')) return '/student/events';
  if (normalized.includes('officer')) return '/officer/events';
  if (normalized.includes('adviser')) return '/adviser/approvals';
  if (normalized.includes('isso') || normalized.includes('system')) return '/isso/users';
  if (normalized.includes('admin') || normalized.includes('office') || normalized.includes('personnel')) {
    return '/admin/facilities';
  }

  return null;
};

export default function ProtectedRoute({ allowedRoles, children }) {
  const { session, role, profileError, loading, signOut } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600">
        Loading OmnEvent DWCC...
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/login" replace />;
  }

  const defaultRoute = getDefaultRouteForRole(role);
  if (!role || !defaultRoute || profileError) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 p-6 text-center space-y-3">
        <p className="text-red-600 font-medium">
          Signed in, but your DWCC role could not be resolved ({role || profileError || 'No role assigned'}).
        </p>
        <button
          onClick={signOut}
          className="px-4 py-2 bg-blue-900 text-white rounded-lg text-sm"
        >
          Sign Out
        </button>
      </div>
    );
  }

  if (allowedRoles && allowedRoles.length > 0) {
    const userRoleLower = role.toLowerCase();
    const isAllowed = allowedRoles.some((r) => {
      const allowedLower = r.toLowerCase();
      if (allowedLower.includes('officer') && userRoleLower.includes('officer')) return true;
      if ((allowedLower.includes('isso') || allowedLower.includes('system')) &&
          (userRoleLower.includes('isso') || userRoleLower.includes('system'))) return true;
      if ((allowedLower.includes('admin') || allowedLower.includes('office')) &&
          (userRoleLower.includes('admin') || userRoleLower.includes('office'))) return true;
      return allowedLower === userRoleLower;
    });

    if (!isAllowed && defaultRoute !== window.location.pathname) {
      return <Navigate to={defaultRoute} replace />;
    }
  }

  return children;
}