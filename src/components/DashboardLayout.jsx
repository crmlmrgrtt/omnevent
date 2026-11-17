import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  Calendar,
  Award,
  ClipboardCheck,
  QrCode,
  Building2,
  Users,
  CheckSquare,
  LogOut,
} from 'lucide-react';

const NAV_BY_ROLE = {
  Student: [
    { label: 'Campus Events', path: '/student/events', icon: Calendar },
    { label: 'Evaluations', path: '/student/evaluations', icon: ClipboardCheck },
    { label: 'Certificate Portfolio', path: '/student/certificates', icon: Award },
  ],
  'Department Officer': [
    { label: 'Department Events', path: '/officer/events', icon: Calendar },
    { label: 'RFID Attendance Station', path: '/officer/rfid', icon: QrCode },
  ],
  'Department Adviser': [
    { label: 'Event Endorsements', path: '/adviser/approvals', icon: CheckSquare },
  ],
  'Admin Personnel': [
    { label: 'Facility & Event Approvals', path: '/admin/facilities', icon: Building2 },
  ],
  'ISSO System Admin': [
    { label: 'User & Petition Management', path: '/isso/users', icon: Users },
  ],
};

export default function DashboardLayout({ children }) {
  const { profile, role, signOut } = useAuth();
  const location = useLocation();
  const navItems = NAV_BY_ROLE[role] || [];

  return (
    <div className="min-h-screen flex bg-slate-100">
      {/* Sidebar */}
      <aside className="w-64 bg-blue-950 text-white flex flex-col">
        <div className="p-6 border-b border-blue-900">
          <h1 className="text-xl font-bold tracking-wide">OmnEvent</h1>
          <p className="text-xs text-blue-300 mt-1">Divine Word College of Calapan</p>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition ${
                  active
                    ? 'bg-blue-700 text-white'
                    : 'text-blue-200 hover:bg-blue-900 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t border-blue-900">
          <div className="mb-3 text-xs">
            <p className="font-semibold text-white">
              {profile?.first_name} {profile?.last_name}
            </p>
            <p className="text-blue-300">
              {role} {profile?.departments?.department_code ? `• ${profile.departments.department_code}` : ''}
            </p>
            {profile?.account_status !== 'Active' && (
              <span className="inline-block mt-1 px-2 py-0.5 bg-amber-500/20 text-amber-300 rounded text-[11px]">
                Status: {profile?.account_status} (Read-Only)
              </span>
            )}
          </div>
          <button
            onClick={signOut}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-blue-900 hover:bg-red-600 text-xs font-medium transition"
          >
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-8 overflow-y-auto">{children}</main>
    </div>
  );
}