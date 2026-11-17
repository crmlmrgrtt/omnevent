import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import ProtectedRoute, { getDefaultRouteForRole } from './components/ProtectedRoute';
import DashboardLayout from './components/DashboardLayout';

// Public Pages
import Login from './pages/Login';
import VerifyCertificate from './pages/VerifyCertificate';

// Batch A: Officer, Adviser, & Admin Pages
import OfficerEvents from './pages/officers/OfficerEvents';
import RfidAttendanceStation from './pages/officers/RfidAttendanceStation';
import AdviserApprovals from './pages/advisers/AdviserApprovals';
import FacilityApprovals from './pages/admin/FacilityApprovals';

// Batch B: Student & ISSO System Admin Pages
import StudentEvents from './pages/students/StudentEvents';
import StudentEvaluations from './pages/students/StudentEvaluations';
import StudentCertificates from './pages/students/StudentCertificates';
import IssoUserManagement from './pages/isso/IssoUserManagement';

function RootRedirect() {
  const { session, role, loading } = useAuth();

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

  const target = getDefaultRouteForRole(role);
  return <Navigate to={target || '/login'} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* Public Routes */}
          <Route path="/login" element={<Login />} />
          <Route path="/verify" element={<VerifyCertificate />} />
          <Route path="/verify/:code" element={<VerifyCertificate />} />

          {/* Student Portal Routes */}
          <Route
            path="/student/events"
            element={
              <ProtectedRoute allowedRoles={['Student']}>
                <DashboardLayout>
                  <StudentEvents />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/student/evaluations"
            element={
              <ProtectedRoute allowedRoles={['Student']}>
                <DashboardLayout>
                  <StudentEvaluations />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/student/certificates"
            element={
              <ProtectedRoute allowedRoles={['Student']}>
                <DashboardLayout>
                  <StudentCertificates />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />

          {/* Department / School Officer Routes */}
          <Route
            path="/officer/events"
            element={
              <ProtectedRoute allowedRoles={['School Officer', 'Department Officer']}>
                <DashboardLayout>
                  <OfficerEvents />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/officer/rfid"
            element={
              <ProtectedRoute allowedRoles={['School Officer', 'Department Officer']}>
                <DashboardLayout>
                  <RfidAttendanceStation />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />

          {/* Department Adviser Routes */}
          <Route
            path="/adviser/approvals"
            element={
              <ProtectedRoute allowedRoles={['Department Adviser']}>
                <DashboardLayout>
                  <AdviserApprovals />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />

          {/* Admin Office Personnel Routes */}
          <Route
            path="/admin/facilities"
            element={
              <ProtectedRoute allowedRoles={['Admin Personnel', 'Admin Office']}>
                <DashboardLayout>
                  <FacilityApprovals />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />

          {/* ISSO System Admin Routes */}
          <Route
            path="/isso/users"
            element={
              <ProtectedRoute allowedRoles={['ISSO Admin', 'System Admin']}>
                <DashboardLayout>
                  <IssoUserManagement />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />

          {/* Root & Catch-All Fallback */}
          <Route path="/" element={<RootRedirect />} />
          <Route path="*" element={<RootRedirect />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}