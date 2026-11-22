import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function SidebarLayout({
  portalLabel = 'DWCC PORTAL',
  navItems = [],
  headerCenter = null,
  footerTagline = 'Divine Word College of Calapan, Inc.',
  children,
}) {
  const { profile, role, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const activeItem =
    navItems.find((item) => location.pathname.startsWith(item.to)) || navItems[0];

  const fullName = profile
    ? `${profile.first_name} ${profile.last_name}`
    : 'DWCC User';

  const subtitle = profile?.dwcc_id_number
    ? `DWCC ID · ${profile.dwcc_id_number}`
    : `${role || 'Department Officer'}${
        profile?.departments?.department_code
          ? ` · ${profile.departments.department_code}`
          : ''
      }`;

  const handleLogout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen flex bg-[#F7FAF8] text-gray-900">
      {/* STICKY FULL-VIEWPORT SIDEBAR — Locked to PC screen height, non-scrollable */}
      <aside className="sticky top-0 h-screen w-64 shrink-0 overflow-hidden bg-[#1D4B2C] text-white flex flex-col justify-between p-5 select-none">
        <div className="space-y-5 min-h-0">
          {/* Brand Header with DWCC Logo */}
          <div className="flex items-center gap-3 px-1">
            <img
              src="/dwcc-logo.png"
              alt="Divine Word College of Calapan Logo"
              className="w-9 h-9 rounded-full object-contain bg-green p--1 shrink-0"
            />
            <div>
              <div className="text-base font-bold tracking-tight leading-none text-white">
                Omn<span className="text-emerald-300">Event</span>
              </div>
              <p className="text-[10px] font-semibold tracking-wider uppercase text-emerald-200/75 mt-1">
                {portalLabel}
              </p>
            </div>
          </div>

          {/* Navigation Links */}
          <div className="space-y-1.5">
            <p className="px-3.5 text-[10px] font-bold tracking-widest uppercase text-emerald-200/50">
              WORKSPACE
            </p>
            <nav className="space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
                        isActive
                          ? 'bg-white text-[#1D4B2C] shadow-xs'
                          : 'text-emerald-100/80 hover:bg-white/10 hover:text-white'
                      }`
                    }
                  >
                    {Icon && <Icon className="w-4 h-4 shrink-0" />}
                    <span className="leading-snug">{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </div>
        </div>

        {/* Bottom Attribution & Sign Out */}
        <div className="pt-3 border-t border-white/15 space-y-3 shrink-0">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-emerald-100/85 hover:bg-[#BE1A1A]/85 hover:text-white transition-colors"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Sign Out</span>
          </button>

          <p className="text-[11px] leading-relaxed text-emerald-100/65 px-1">
            {footerTagline}
          </p>
        </div>
      </aside>

      {/* MAIN CONTENT SHELL — Scrolls naturally while sidebar stays pinned */}
      <div className="flex-1 flex flex-col min-w-0 bg-[#F7FAF8]">
        {/* Sticky Top Header Bar */}
        <header className="sticky top-0 z-20 h-16 border-b border-gray-200/80 px-8 flex items-center justify-between gap-4 bg-white/95 backdrop-blur-xs shrink-0">
          <div className="flex items-center gap-2 shrink-0">
            <h2 className="text-sm font-bold text-gray-900">
              {activeItem?.label || 'Overview'}
            </h2>
          </div>

          {/* Optional Center Controls (e.g., School Year / Semester Selectors) */}
          {headerCenter && (
            <div className="hidden md:flex items-center gap-6">{headerCenter}</div>
          )}

          {/* User Identity */}
          <div className="text-right shrink-0">
            <p className="text-xs font-bold text-gray-900 leading-tight">
              {fullName}
            </p>
            <p className="text-[11px] font-mono text-gray-400 mt-0.5">
              {subtitle}
            </p>
          </div>
        </header>

        {/* Scrollable Workspace Canvas */}
        <main className="flex-1 px-8 py-8 max-w-7xl w-full">{children}</main>
      </div>
    </div>
  );
}