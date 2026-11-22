import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import PageGuard, { getDefaultRouteForRole } from './shared/PageGuard';

// Public Pages
import LandingPortal from './pages/landing/LandingPortal';

// Student Portal Pages
import BrowseEvents from './pages/students/BrowseEvents';
import MyEvaluations from './pages/students/MyEvaluations';
import MyCertificates from './pages/students/MyCertificates';

// Officer Portal Pages
import Overview from './pages/officers/Overview';
import Masterlist from './pages/officers/StudentMasterlist';
import Events from './pages/officers/Events';
import CreateEvent from './pages/officers/CreateEvent';
import Facility from './pages/officers/Facilities';
import PublishEvent from './pages/officers/Publish';
import Attendance from './pages/officers/Attendance';

// Admin Office Portal Pages
import AdminOverview from './pages/admin-office/Overview';
import AdminEvents from './pages/admin-office/EventProposals';
import AdminFacilities from './pages/admin-office/FacilityRequests';
import AdminSchedule from './pages/admin-office/FacilitySchedule';

function HomeRedirect() {
  const { session, role, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F2F7F4] text-[#1D4B2C] text-sm font-medium">
        Loading OmnEvent DWCC...
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/login" replace />;
  }

  const target = getDefaultRouteForRole(role);
  return <Navigate to={target || '/login'} replace />;
}

export default function App() {
  useEffect(() => {
    const handleContextMenu = (event) => {
      event.preventDefault();
    };

    document.addEventListener('contextmenu', handleContextMenu);
    return () => {
      document.removeEventListener('contextmenu', handleContextMenu);
    };
  }, []);
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* Root Entry Point */}
          <Route path="/" element={<HomeRedirect />} />

          {/* Front Door & Public Verification */}
          <Route path="/login" element={<LandingPortal initialTab="signin" />} />
          <Route path="/signup" element={<LandingPortal initialTab="signup" />} />
          <Route path="/verify" element={<LandingPortal initialTab="verify" />} />
          <Route path="/verify/:code" element={<LandingPortal initialTab="verify" />} />

          {/* Student Portal Routes */}
          <Route
            path="/students/events"
            element={
              <PageGuard allowedRoles={['Student']}>
                <BrowseEvents />
              </PageGuard>
            }
          />
          <Route
            path="/students/evaluations"
            element={
              <PageGuard allowedRoles={['Student']}>
                <MyEvaluations />
              </PageGuard>
            }
          />
          <Route
            path="/students/certificates"
            element={
              <PageGuard allowedRoles={['Student']}>
                <MyCertificates />
              </PageGuard>
            }
          />

          {/* Officer Portal Routes */}
          <Route
            path="/officers/overview"
            element={
              <PageGuard allowedRoles={['Department Officer']}>
                <Overview />
              </PageGuard>
            }
          />
          <Route
            path="/officers/masterlist"
            element={
              <PageGuard allowedRoles={['Department Officer']}>
                <Masterlist />
              </PageGuard>
            }
          />
          <Route
            path="/officers/events"
            element={
              <PageGuard allowedRoles={['Department Officer']}>
                <Events />
              </PageGuard>
            }
          />
          <Route
            path="/officers/events/create"
            element={
              <PageGuard allowedRoles={['Department Officer']}>
                <CreateEvent />
              </PageGuard>
            }
          />
          <Route
            path="/officers/facilities"
            element={
              <PageGuard allowedRoles={['Department Officer']}>
                <Facility />
              </PageGuard>
            }
          />
          <Route
            path="/officers/publish-event"
            element={
              <PageGuard allowedRoles={['Department Officer']}>
                <PublishEvent />
              </PageGuard>
            }
          />
          <Route
            path="/officers/attendance"
            element={
              <PageGuard allowedRoles={['Department Officer']}>
                <Attendance />
              </PageGuard>
            }
          />

          {/* Admin Office Portal Routes */}
          <Route
            path="/admin-office/overview"
            element={
              <PageGuard allowedRoles={['Admin Personnel']}>
                <AdminOverview />
              </PageGuard>
            }
          />
          <Route
            path="/admin-office/events"
            element={
              <PageGuard allowedRoles={['Admin Personnel']}>
                <AdminEvents />
              </PageGuard>
            }
          />
          <Route
            path="/admin-office/facilities"
            element={
              <PageGuard allowedRoles={['Admin Personnel']}>
                <AdminFacilities />
              </PageGuard>
            }
          />
          <Route
            path="/admin-office/schedule"
            element={
              <PageGuard allowedRoles={['Admin Personnel']}>
                <AdminSchedule />
              </PageGuard>
            }
          />

          {/* Catch-all Fallback */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}