import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import PageGuard, { getDefaultRouteForRole } from './shared/PageGuard';

import {
  Calendar,
  Award,
  ClipboardCheck,
  Users,
  LayoutDashboard,
  CalendarCheck,
  ClipboardList,
  LayoutGrid,
  UserCheck,
  Database,
  ShieldAlert,
  CalendarDays,
  FileBarChart2,
  BarChart3,
  RotateCcw,
  Coins,
} from 'lucide-react';

// Public Pages
import LandingPortal from './pages/landing/LandingPortal';
import ResetPassword from './pages/landing/resetPassword';
import Settings from './shared/Settings';

// Student & Closed-Account Certificate Archive Pages
import BrowseEvents from './pages/students/BrowseEvents';
import MyEvaluations from './pages/students/MyEvaluations';
import MyCertificates from './pages/students/MyCertificates';
import MyFines from './pages/students/Fines';

// Officer Portal Pages
import Overview from './pages/officers/Overview';
import Masterlist from './pages/officers/StudentMasterlist';
import Events from './pages/officers/Events';
import CreateEvent from './pages/officers/CreateEvent';
import EditEvent from './pages/officers/EditEvent';
import Facility from './pages/officers/Facilities';
import PublishEvent from './pages/officers/Publish';
import Attendance from './pages/officers/Attendance';
import Evaluations from './pages/officers/Evaluations';
import RfidRegistration from './pages/officers/RfidRegistration';
import RegisteredParticipants from './pages/officers/RegisteredParticipants';
import Reports from './pages/officers/Reports';
import FinesLedger from './pages/officers/Fines';

// Adviser Portal Pages
import AdviserOverview from './pages/advisers/Overview';
import AdviserAccounts from './pages/advisers/Accounts';
import AdviserEvents from './pages/advisers/Events';
import AdviserEvaluations from './pages/advisers/Evaluations';
import AdviserCertificates from './pages/advisers/Certificates';
import AdviserReports from './pages/advisers/Reports';

// Admin Office Portal Pages
import AdminOverview from './pages/admin-office/Overview';
import AdminEvents from './pages/admin-office/EventProposals';
import AdminFacilityRequests from './pages/admin-office/FacilityRequests';
import AdminFacilitySchedules from './pages/admin-office/FacilitySchedule';
import AdminReports from './pages/admin-office/Reports';

// ISSO Portal Pages
import ISSOOverview from './pages/isso-super-admin/Overview';
import ISSOAccounts from './pages/isso-super-admin/Accounts';
import ISSORetention from './pages/isso-super-admin/Retention';
import ISSOAuditLogs from './pages/isso-super-admin/AuditLogs';

const CLOSED_CERTIFICATES_ROUTE = '/closed/certificates';

function isClosedAccount(profile) {
  return (
    String(profile?.account_status ?? profile?.status ?? '')
      .trim()
      .toLowerCase() === 'closed'
  );
}

const ROLE_PORTAL_CONFIG = {
  Student: {
    portalLabel: 'STUDENT PORTAL',
    navItems: [
      { label: 'Events', to: '/students/events', icon: Calendar },
      { label: 'Evaluations', to: '/students/evaluations', icon: ClipboardCheck },
      { label: 'Certificates', to: '/students/certificates', icon: Award },
      { label: 'Fines & Ledger', to: '/students/fines', icon: Coins },
    ],
  },
  'Department Officer': {
    portalLabel: 'OFFICER PORTAL',
    navItems: [
      { label: 'Overview', to: '/officers/overview', icon: LayoutDashboard },
      { label: 'Student Masterlist', to: '/officers/masterlist', icon: Users },
      { label: 'Events', to: '/officers/events', icon: CalendarCheck },
      { label: 'Facility Schedule', to: '/officers/facilities', icon: Calendar },
      { label: 'Attendance', to: '/officers/attendance', icon: ClipboardCheck },
      { label: 'Evaluations', to: '/officers/evaluations', icon: ClipboardList },
      { label: 'Fines & Ledger', to: '/officers/fines', icon: Coins },
      { label: 'Reports', to: '/officers/reports', icon: RotateCcw },
    ],
  },
  'Department Adviser': {
    portalLabel: 'DEPARTMENT ADVISER',
    navItems: [
      { label: 'Overview', to: '/adviser/overview', icon: LayoutGrid },
      { label: 'Officer Access Management', to: '/adviser/accounts', icon: UserCheck },
      { label: 'Department Events', to: '/adviser/events', icon: Calendar },
      { label: 'Department Evaluations', to: '/adviser/evaluations', icon: ClipboardCheck },
      { label: 'Distributed Certificates', to: '/adviser/certificates', icon: Award },
      { label: 'Reports', to: '/adviser/reports', icon: BarChart3 },
    ],
  },
  'Admin Office Personnel': {
    portalLabel: 'ADMIN OFFICE PORTAL',
    navItems: [
      { label: 'Overview', to: '/admin-office/overview', icon: LayoutGrid },
      { label: 'All Events Review', to: '/admin-office/events', icon: ClipboardCheck },
      { label: 'Approved Facility Schedule', to: '/admin-office/facility-schedule', icon: CalendarDays },
      { label: 'Reports', to: '/admin-office/reports', icon: FileBarChart2 },
    ],
  },
  'ISSO System Admin': {
    portalLabel: 'ISSO PORTAL',
    navItems: [
      { label: 'Overview', to: '/isso/overview', icon: LayoutGrid },
      { label: 'Account Management', to: '/isso/accounts', icon: Users },
      { label: '5-Yr Data Retention', to: '/isso/retention', icon: Database },
      { label: 'Audit Logs', to: '/isso/audit-logs', icon: ShieldAlert },
    ],
  },
};

function ClosedAccountCertificatesGuard({ children }) {
  const { session, profile, role, loading } = useAuth();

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

  if (!isClosedAccount(profile)) {
    const target = getDefaultRouteForRole(role);
    return <Navigate to={target || '/login'} replace />;
  }

  return children;
}

function RoleSettingsPage() {
  const { role } = useAuth();
  const config = ROLE_PORTAL_CONFIG[role] || {
    portalLabel: 'DWCC PORTAL',
    navItems: [],
  };

  return (
    <Settings
      navItems={config.navItems}
      portalLabel={config.portalLabel}
    />
  );
}

function HomeRedirect() {
  const { session, profile, role, loading } = useAuth();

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

  if (isClosedAccount(profile)) {
    return <Navigate to={CLOSED_CERTIFICATES_ROUTE} replace />;
  }

  const target = getDefaultRouteForRole(role);
  return <Navigate to={target || '/login'} replace />;
}

export default function App() {
  useEffect(() => {
    const handleContextMenu = (event) => {
      event.preventDefault();
    };

    const handleKeyDown = (event) => {
      const key = (event.key || '').toLowerCase();
      const code = event.code || '';
      const ctrlOrMeta = event.ctrlKey || event.metaKey;

      // F12
      const isF12 = key === 'f12' || code === 'F12';

      // Ctrl+Shift+I / J / C / K or Cmd+Option+I / J / C
      const isInspectShortcut =
        (ctrlOrMeta && event.shiftKey && ['i', 'j', 'c', 'k'].includes(key)) ||
        (event.metaKey && event.altKey && ['i', 'j', 'c'].includes(key));

      // Ctrl+U or Cmd+Option+U (View Source)
      const isViewSource =
        (ctrlOrMeta && key === 'u') ||
        (event.metaKey && event.altKey && key === 'u');

      // Ctrl+S or Cmd+S (Save Page)
      const isSavePage = ctrlOrMeta && key === 's';

      if (isF12 || isInspectShortcut || isViewSource || isSavePage) {
        event.preventDefault();
        event.stopPropagation();
        return false;
      }
    };

    document.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('keydown', handleKeyDown, { capture: true });

    return () => {
      document.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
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
          <Route path="/reset-password" element={<ResetPassword />} />

          {/* Closed Account Read-Only Certificate Archive */}
          <Route
            path="/closed/certificates"
            element={
              <ClosedAccountCertificatesGuard>
                <MyCertificates />
              </ClosedAccountCertificatesGuard>
            }
          />

          <Route
            path="/settings"
            element={
              <PageGuard
                allowedRoles={[
                  'Student',
                  'Department Officer',
                  'Department Adviser',
                  'Admin Office Personnel',
                  'ISSO System Admin',
                ]}
              >
                <RoleSettingsPage />
              </PageGuard>
            }
          />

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
          <Route
            path="/students/fines"
            element={
              <PageGuard allowedRoles={['Student']}>
                <MyFines />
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
            path="/officers/events/edit"
            element={
              <PageGuard allowedRoles={['Department Officer']}>
                <EditEvent />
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
            path="/officers/events/publish"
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
          <Route
            path="/officers/attendance/registered-participants"
            element={
              <PageGuard allowedRoles={['Department Officer']}>
                <RegisteredParticipants />
              </PageGuard>
            }
          />
          <Route path="/officers/evaluations" element={<Evaluations />} />
          <Route path="/officers/masterlist/rfid-registration" element={<RfidRegistration />} />
          <Route path="/officers/reports" element={<Reports />} />
          <Route path="/officers/fines" element={<FinesLedger />} />

          {/* Adviser Portal Routes */}
          <Route
            path="/adviser/overview"
            element={
              <PageGuard allowedRoles={['Department Adviser']}>
                <AdviserOverview />
              </PageGuard>
            }
          />
          <Route
            path="/adviser/accounts"
            element={
              <PageGuard allowedRoles={['Department Adviser']}>
                <AdviserAccounts />
              </PageGuard>
            }
          />
          <Route
            path="/adviser/events"
            element={
              <PageGuard allowedRoles={['Department Adviser']}>
                <AdviserEvents />
              </PageGuard>
            }
          />
          <Route
            path="/adviser/evaluations"
            element={
              <PageGuard allowedRoles={['Department Adviser']}>
                <AdviserEvaluations />
              </PageGuard>
            }
          />
          <Route
            path="/adviser/certificates"
            element={
              <PageGuard allowedRoles={['Department Adviser']}>
                <AdviserCertificates />
              </PageGuard>
            }
          />
          <Route
            path="/adviser/reports"
            element={
              <PageGuard allowedRoles={['Department Adviser']}>
                <AdviserReports />
              </PageGuard>
            }
          />

          {/* Admin Office Portal Routes */}
          <Route
            path="/admin-office/overview"
            element={
              <PageGuard allowedRoles={['Admin Office Personnel']}>
                <AdminOverview />
              </PageGuard>
            }
          />
          <Route
            path="/admin-office/events"
            element={
              <PageGuard allowedRoles={['Admin Office Personnel']}>
                <AdminEvents />
              </PageGuard>
            }
          />
          <Route
            path="/admin-office/facility-requests"
            element={
              <PageGuard allowedRoles={['Admin Office Personnel']}>
                <AdminFacilityRequests />
              </PageGuard>
            }
          />
          <Route
            path="/admin-office/facility-schedule"
            element={
              <PageGuard allowedRoles={['Admin Office Personnel']}>
                <AdminFacilitySchedules />
              </PageGuard>
            }
          />
          <Route
            path="/admin-office/reports"
            element={
              <PageGuard allowedRoles={['Admin Office Personnel']}>
                <AdminReports />
              </PageGuard>
            }
          />

          {/* ISSO Portal Routes */}
          <Route
            path="/isso/overview"
            element={
              <PageGuard allowedRoles={['ISSO System Admin']}>
                <ISSOOverview />
              </PageGuard>
            }
          />
          <Route
            path="/isso/accounts"
            element={
              <PageGuard allowedRoles={['ISSO System Admin']}>
                <ISSOAccounts />
              </PageGuard>
            }
          />
          <Route
            path="/isso/retention"
            element={
              <PageGuard allowedRoles={['ISSO System Admin']}>
                <ISSORetention />
              </PageGuard>
            }
          />
          <Route
            path="/isso/audit-logs"
            element={
              <PageGuard allowedRoles={['ISSO System Admin']}>
                <ISSOAuditLogs />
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