import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import PageGuard, { getHomeRouteForRole } from './shared/PageGuard';

// 1. Welcome & Public Verification Pages
import WelcomePortal from './pages/welcome/WelcomePortal';
import PublicVerify from './pages/welcome/PublicVerify';

function HomeRedirect() {
  const { session, role, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#041604] text-emerald-200 text-sm">
        Loading OmnEvent DWCC...
      </div>
    );
  }

  if (!session) return <Navigate to="/welcome" replace />;
  return <Navigate to={getHomeRouteForRole(role) || '/welcome'} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* Front Door & Public Verification */}
          <Route path="/welcome" element={<WelcomePortal />} />
          <Route path="/verify" element={<PublicVerify />} />
          <Route path="/verify/:code" element={<PublicVerify />} />

          {/* Role routes will be added here one by one as we build each user */}
          <Route path="/" element={<HomeRedirect />} />
          <Route path="*" element={<HomeRedirect />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}