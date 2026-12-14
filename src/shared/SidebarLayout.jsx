import { useCallback, useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Bell, LogOut, Filter, X, Settings } from 'lucide-react';
import { callProxy } from '../lib/backendProxy';
import { useAuth } from '../context/AuthContext';

function getNormalizedAccountStatus(profile) {
  return String(profile?.account_status ?? profile?.status ?? '')
    .trim()
    .toLowerCase();
}

function isClosedAccount(profile) {
  return getNormalizedAccountStatus(profile) === 'closed';
}

function isInactiveAccount(profile) {
  return getNormalizedAccountStatus(profile) === 'inactive';
}

function isInactiveStudentAccount(profile, role) {
  if (!isInactiveAccount(profile)) return false;
  const resolvedRole = String(
    role || profile?.roles?.role_name || profile?.role_name || ''
  )
    .trim()
    .toLowerCase();
  return !resolvedRole || resolvedRole === 'student';
}

function isAllowedInactiveStudentNavItem(item) {
  const path = String(item?.to || '').trim().toLowerCase();
  const label = String(item?.label || '').trim().toLowerCase();
  return (
    path.includes('/fines') ||
    path.includes('/certificates') ||
    label.includes('fine') ||
    label.includes('certificate')
  );
}

function formatSyncraTime(isoString) {
  if (!isoString) return 'Just now';
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return '';

  const now = new Date();
  const diffSec = Math.max(0, Math.floor((now.getTime() - dt.getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} ${diffMin === 1 ? 'min' : 'mins'} ago`;

  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} ${diffHr === 1 ? 'hr' : 'hrs'} ago`;

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    dt.getFullYear() === yesterday.getFullYear() &&
    dt.getMonth() === yesterday.getMonth() &&
    dt.getDate() === yesterday.getDate()
  ) {
    return 'Yesterday';
  }

  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

function getInitials(title = '') {
  const clean = String(title || '').trim();
  if (!clean) return 'DW';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

function isRequestLike(item) {
  return /petition|request|approval|review|reactivation|purge/i.test(
    `${item?.title || ''} ${item?.message_body || ''}`
  );
}

export default function SidebarLayout({
  portalLabel = 'DWCC PORTAL',
  navItems = [],
  settingsPath = '/settings',
  settingsLabel = 'Settings',
  headerCenter = null,
  footerTagline = 'Divine Word College of Calapan, Inc.',
  children,
}) {
  const { profile, role, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const isClosed = isClosedAccount(profile);
  const isInactiveStudent = isInactiveStudentAccount(profile, role);
  const isRestrictedAccount = isClosed || isInactiveStudent;

  const [panelOpen, setPanelOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [activeTab, setActiveTab] = useState('all'); // 'all' | 'unread'
  const [requestsOnly, setRequestsOnly] = useState(false);
  const [loadingNotifs, setLoadingNotifs] = useState(false);

  const baseNavItems = isClosed
    ? navItems.filter((item) => item.to !== settingsPath)
    : isInactiveStudent
      ? navItems.filter(
          (item) =>
            item.to !== settingsPath && isAllowedInactiveStudentNavItem(item)
        )
      : navItems;

  const resolvedNavItems =
    isRestrictedAccount || baseNavItems.some((item) => item.to === settingsPath)
      ? baseNavItems
      : [
          ...baseNavItems,
          {
            label: settingsLabel,
            to: settingsPath,
            icon: Settings,
          },
        ];

  const activeItem =
    resolvedNavItems.find((item) => location.pathname.startsWith(item.to)) ||
    resolvedNavItems[0];

  const fullName = profile?.fullname || 'DWCC User';

  const subtitle = isClosed
    ? `${
        profile?.dwcc_id_number
          ? `DWCC ID · ${profile.dwcc_id_number} · `
          : ''
      }Closed Account`
    : isInactiveStudent
      ? `${
          profile?.dwcc_id_number
            ? `DWCC ID · ${profile.dwcc_id_number} · `
            : ''
        }Inactive Account`
      : profile?.dwcc_id_number
        ? `DWCC ID · ${profile.dwcc_id_number}`
        : `${role || 'Department Officer'}${
            profile?.departments?.department_code
              ? ` · ${profile.departments.department_code}`
              : ''
          }`;

  const fetchNotifications = useCallback(async () => {
    if (isClosed || !profile?.user_id) return;
    setLoadingNotifs(true);
    try {
      const res = await callProxy('getMyNotifications', {
        limit: 50,
        unreadOnly: false,
      });
      const payload = res?.data ?? res;
      const list = Array.isArray(payload?.notifications)
        ? payload.notifications
        : Array.isArray(payload)
          ? payload
          : [];

      setNotifications(list);
      if (typeof payload?.unreadCount === 'number') {
        setUnreadCount(payload.unreadCount);
      } else {
        setUnreadCount(list.filter((n) => !n.is_read).length);
      }
    } catch {
      // Non-blocking notification fetch
    } finally {
      setLoadingNotifs(false);
    }
  }, [isClosed, profile?.user_id]);

  // Fetch on route change + background poll every 60 seconds (non-closed accounts)
  useEffect(() => {
    if (isClosed) return;
    fetchNotifications();
    const timer = setInterval(fetchNotifications, 60000);
    return () => clearInterval(timer);
  }, [isClosed, fetchNotifications, location.pathname]);

  useEffect(() => {
    if (!panelOpen) return;
    const onEscape = (e) => {
      if (e.key === 'Escape') setPanelOpen(false);
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [panelOpen]);

  const handleTogglePanel = () => {
    if (isClosed) return;
    const next = !panelOpen;
    setPanelOpen(next);
    if (next) {
      fetchNotifications();
    }
  };

  const handleNotificationClick = async (item) => {
    if (!item || isClosed) return;

    if (!item.is_read && item.notification_id) {
      setNotifications((prev) =>
        prev.map((n) =>
          n.notification_id === item.notification_id ? { ...n, is_read: true } : n
        )
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));

      try {
        await callProxy('markNotificationRead', {
          notificationId: item.notification_id,
        });
      } catch {
        fetchNotifications();
      }
    }

    const targetLink = item.link_url || item.link;
    if (targetLink && typeof targetLink === 'string' && targetLink.startsWith('/')) {
      setPanelOpen(false);
      navigate(targetLink);
    }
  };

  const handleMarkAllRead = async () => {
    if (isClosed || unreadCount === 0) return;

    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    setUnreadCount(0);

    try {
      await callProxy('markAllNotificationsRead');
    } catch {
      fetchNotifications();
    }
  };

  const handleLogout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  const visibleNotifications = notifications.filter((item) => {
    if (activeTab === 'unread' && item.is_read) return false;
    if (requestsOnly && !isRequestLike(item)) return false;
    return true;
  });

  return (
    <div className="min-h-screen flex bg-[#F7FAF8] text-gray-900">
      {/* STICKY FULL-VIEWPORT SIDEBAR */}
      <aside className="sticky top-0 h-screen w-64 shrink-0 overflow-hidden bg-[#1D4B2C] text-white flex flex-col justify-between p-5 select-none">
        <div className="space-y-5 min-h-0">
          {/* Brand Header with DWCC Logo */}
          <div className="flex items-center gap-3 px-1">
            <img
              src="/dwcclogo.jpg"
              alt="Divine Word College of Calapan Logo"
              className="w-9 h-9 rounded-full object-contain bg-white p-1 shrink-0"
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
              {isRestrictedAccount ? 'ARCHIVE' : 'WORKSPACE'}
            </p>
            <nav className="space-y-1">
              {resolvedNavItems.map((item) => {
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
            className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-emerald-100/85 hover:bg-[#BE1A1A]/85 hover:text-white transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Sign Out</span>
          </button>

          <p className="text-[11px] leading-relaxed text-emerald-100/65 px-1">
            {footerTagline}
          </p>
        </div>
      </aside>

      {/* MAIN CONTENT SHELL */}
      <div className="flex-1 flex flex-col min-w-0 bg-[#F7FAF8]">
        {/* Sticky Top Header Bar */}
        <header className="sticky top-0 z-20 h-16 border-b border-gray-200/80 px-8 flex items-center justify-between gap-4 bg-white/95 backdrop-blur-xs shrink-0">
          <div className="flex items-center gap-2 shrink-0">
            <h2 className="text-sm font-bold text-gray-900">
              {activeItem?.label || 'Overview'}
            </h2>
          </div>

          {headerCenter && (
            <div className="hidden md:flex items-center gap-6">{headerCenter}</div>
          )}

          {/* Right Side: User Identity + Notification Bell */}
          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <p className="text-xs font-bold text-gray-900 leading-tight">
                {fullName}
              </p>
              <p className="text-[11px] font-mono text-gray-400 mt-0.5">
                {subtitle}
              </p>
            </div>

            {!isClosed && profile?.user_id && (
              <button
                type="button"
                onClick={handleTogglePanel}
                aria-expanded={panelOpen}
                aria-label="Open notifications panel"
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 hover:border-[#1D4B2C]/40 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 inline-flex min-w-4 h-4 items-center justify-center rounded-full bg-[#1D4B2C] px-1 text-[10px] font-bold text-white">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Workspace Canvas */}
        <main className="flex-1 px-8 py-8 max-w-7xl w-full">{children}</main>
      </div>

      {/* RIGHT-SCREEN NOTIFICATION PANEL */}
      {!isClosed && panelOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end items-start pt-16 px-4 sm:px-6 pb-6"
          role="dialog"
          aria-modal="true"
          aria-label="Notifications panel"
        >
          {/* Click-outside Backdrop */}
          <button
            type="button"
            aria-label="Close notifications panel"
            onClick={() => setPanelOpen(false)}
            className="fixed inset-0 bg-[#0F2918]/10 cursor-pointer"
          />

          {/* Floating Right-Anchored Panel Card */}
          <aside className="relative z-10 flex max-h-[calc(100vh-5.5rem)] w-full max-w-[440px] flex-col rounded-2xl border border-gray-200/90 bg-white shadow-2xl overflow-hidden">
            {/* Top Row: Title + Mark all as read + Close */}
            <div className="flex items-center justify-between px-5 pt-5 pb-3 shrink-0">
              <h2 className="text-lg font-bold tracking-tight text-gray-900">
                Notifications
              </h2>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  disabled={unreadCount === 0}
                  className="text-xs font-semibold text-[#1D4B2C] hover:text-[#153921] disabled:text-gray-300 disabled:cursor-not-allowed transition cursor-pointer"
                >
                  Mark all as read
                </button>
                <button
                  type="button"
                  onClick={() => setPanelOpen(false)}
                  aria-label="Close notifications"
                  className="rounded-lg p-1 text-gray-400 hover:bg-[#F2F7F4] hover:text-gray-700 transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Underline Tabs Row: All Notifications | Unread (N) + Filter Icon */}
            <div className="flex items-center justify-between border-b border-gray-200/80 px-5 shrink-0">
              <div className="flex items-center gap-5">
                <button
                  type="button"
                  onClick={() => setActiveTab('all')}
                  className={`relative pb-2.5 text-xs font-semibold transition cursor-pointer ${
                    activeTab === 'all'
                      ? 'text-[#1D4B2C]'
                      : 'text-gray-500 hover:text-gray-800'
                  }`}
                >
                  <span>All Notifications</span>
                  {activeTab === 'all' && (
                    <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[#1D4B2C]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('unread')}
                  className={`relative pb-2.5 text-xs font-semibold transition cursor-pointer ${
                    activeTab === 'unread'
                      ? 'text-[#1D4B2C]'
                      : 'text-gray-500 hover:text-gray-800'
                  }`}
                >
                  <span>Unread ({unreadCount})</span>
                  {activeTab === 'unread' && (
                    <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[#1D4B2C]" />
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={() => setRequestsOnly((prev) => !prev)}
                title={
                  requestsOnly
                    ? 'Showing request alerts only (click to show all)'
                    : 'Filter request/petition alerts'
                }
                aria-pressed={requestsOnly}
                className={`mb-1 rounded-lg p-1.5 transition cursor-pointer ${
                  requestsOnly
                    ? 'bg-[#E1EFE6] text-[#1D4B2C]'
                    : 'text-gray-400 hover:bg-[#F2F7F4] hover:text-gray-700'
                }`}
              >
                <Filter className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Notification Feed List */}
            <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
              {loadingNotifs && notifications.length === 0 ? (
                <div className="py-12 text-center text-xs text-gray-400">
                  Loading notifications...
                </div>
              ) : visibleNotifications.length === 0 ? (
                <div className="py-12 px-6 text-center text-xs text-gray-400">
                  {activeTab === 'unread'
                    ? 'No unread notifications.'
                    : requestsOnly
                      ? 'No request or petition notifications.'
                      : 'No notifications yet.'}
                </div>
              ) : (
                visibleNotifications.map((item) => {
                  const isUnread = !item.is_read;
                  const requestAlert = isRequestLike(item);

                  return (
                    <div
                      key={item.notification_id}
                      onClick={() => handleNotificationClick(item)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleNotificationClick(item);
                        }
                      }}
                      className={`flex items-start justify-between gap-3 px-5 py-3.5 transition cursor-pointer ${
                        isUnread
                          ? 'bg-[#F2F7F4]/85 hover:bg-[#E1EFE6]/60'
                          : 'bg-white hover:bg-gray-50/80'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        {/* Avatar + Corner Status Badge */}
                        <div className="relative mt-0.5 shrink-0">
                          <div
                            className={`flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold ${
                              isUnread
                                ? 'bg-[#1D4B2C] text-white'
                                : 'bg-[#E1EFE6] text-[#1D4B2C]'
                            }`}
                          >
                            {getInitials(item.title)}
                          </div>
                          <span
                            className={`absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold ring-2 ring-white ${
                              requestAlert
                                ? 'bg-amber-500 text-white'
                                : 'bg-emerald-600 text-white'
                            }`}
                          >
                            {requestAlert ? '!' : '✓'}
                          </span>
                        </div>

                        {/* Title + Message Body */}
                        <div className="min-w-0">
                          <p
                            className={`text-xs leading-snug ${
                              isUnread
                                ? 'font-bold text-gray-900'
                                : 'font-semibold text-gray-800'
                            }`}
                          >
                            {item.title}
                          </p>
                          <p className="mt-0.5 text-xs leading-snug text-gray-500 line-clamp-2">
                            {item.message_body}
                          </p>
                        </div>
                      </div>

                      {/* Right Timestamp + Unread Dot */}
                      <div className="flex flex-col items-end gap-1.5 shrink-0 pt-0.5">
                        <span className="text-[11px] text-gray-400 whitespace-nowrap">
                          {formatSyncraTime(item.sent_at || item.created_at)}
                        </span>
                        {isUnread && (
                          <span
                            title="Unread"
                            className="h-2 w-2 rounded-full bg-[#1D4B2C]"
                          />
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}