import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  LayoutGrid,
  Users,
  FileCheck2,
  Database,
  ShieldAlert,
  RefreshCw,
  CheckCircle2,
  XCircle,
  ArrowRight,
  Activity,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const ISSO_NAV_ITEMS = [
  { label: 'Overview', to: '/isso/overview', icon: LayoutGrid },
  { label: 'Account Management', to: '/isso/accounts', icon: Users },
  { label: 'Alumni Petitions', to: '/isso/petitions', icon: FileCheck2 },
  { label: '5-Yr Data Retention', to: '/isso/retention', icon: Database },
  { label: 'Audit Logs', to: '/isso/audit-logs', icon: ShieldAlert },
];

const DEFAULT_RETENTION_ROWS = [
  { key: 'events', label: 'Events & Proposals', totalCount: 0, expiredCount: 0 },
  { key: 'registrations', label: 'Event Registrations', totalCount: 0, expiredCount: 0 },
  { key: 'attendance', label: 'Attendance Logs', totalCount: 0, expiredCount: 0 },
  { key: 'evaluations', label: 'Evaluation Responses', totalCount: 0, expiredCount: 0 },
  { key: 'certificates', label: 'Issued Certificates', totalCount: 0, expiredCount: 0 },
];

const DEFAULT_ROLE_ROWS = [
  { role: 'ISSO System Admin', active: 0, inactive: 0, total: 0 },
  { role: 'Department Adviser', active: 0, inactive: 0, total: 0 },
  { role: 'Department Officer', active: 0, inactive: 0, total: 0 },
  { role: 'Student', active: 0, inactive: 0, total: 0 },
];

function isIssoSystemAdmin(profile) {
  const roleName = String(
    profile?.roles?.role_name || profile?.role_name || ''
  )
    .trim()
    .toLowerCase();

  return (
    roleName === 'isso system admin' ||
    roleName === 'isso admin' ||
    roleName === 'system admin'
  );
}

function normalizeRoleSummaryRows(payload) {
  // Prefer structured accountSummary.byRole if present from getIssoOverviewData
  const byRole = payload?.accountSummary?.byRole;
  if (Array.isArray(byRole) && byRole.length > 0) {
    return byRole.map((item) => {
      const roleLabel =
        item.role_name || item.role || item.roleName || 'Unassigned';
      const active =
        item.active !== undefined ? Number(item.active || 0) : Number(item.count || 0);
      const inactive =
        item.inactive !== undefined ? Number(item.inactive || 0) : 0;
      const total =
        item.total !== undefined
          ? Number(item.total || 0)
          : item.count !== undefined
            ? Number(item.count || 0)
            : active + inactive;

      return {
        role: roleLabel,
        active,
        inactive,
        total,
      };
    });
  }

  // Fallback to payload.roleSummary if provided
  if (Array.isArray(payload?.roleSummary) && payload.roleSummary.length > 0) {
    return payload.roleSummary.map((r) => {
      const active = Number(r.active || 0);
      const inactive = Number(r.inactive || 0);
      return {
        role: r.role || r.role_name || 'Unassigned',
        active,
        inactive,
        total: r.total !== undefined ? Number(r.total || 0) : active + inactive,
      };
    });
  }

  // Never dump global account totals into a single role when per-role counts are absent
  return DEFAULT_ROLE_ROWS.map((r) => ({ ...r }));
}

function formatCompactTime(ts) {
  if (!ts) return '—';
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return String(ts);

  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isToday) {
    return date.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  }

  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function formatTimestamp(ts) {
  if (!ts) return '—';
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return String(ts);
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getStudentObject(petition) {
  if (!petition) return null;
  if (Array.isArray(petition.users)) return petition.users[0] || null;
  return petition.users || null;
}

function getActorObject(log) {
  if (!log) return null;
  if (Array.isArray(log.users)) return log.users[0] || null;
  return log.users || null;
}

function formatCompactActor(actor, userId) {
  const name = String(actor?.fullname || '').trim();
  const idNum = actor?.dwcc_id_number ? String(actor.dwcc_id_number).trim() : '';

  if (name && name.toLowerCase() !== 'system') return name;
  if (idNum) return idNum;
  if (userId === null || userId === undefined) return 'System';
  return `User #${userId}`;
}

function formatCompactAuditRow(rawAction = '') {
  const raw = String(rawAction || '').trim();
  const parts = raw.split('|').map((p) => p.trim());
  const code = parts[0] || '';
  const values = parts.slice(1);

  switch (code) {
    case 'EVENT_REQUEST_SUBMITTED': {
      const [eventId, title] = values;
      return {
        actionText: title ? `Requested "${title}"` : 'Submitted event request',
        reference: eventId || 'Event Request',
        raw,
      };
    }
    case 'EVENT_PUBLISHED': {
      const [eventId, title] = values;
      return {
        actionText: title ? `Published "${title}"` : 'Published event',
        reference: eventId || 'Published',
        raw,
      };
    }
    case 'EVENT_PROPOSAL_APPROVED': {
      const [eventId, statusDetail] = values;
      return {
        actionText: statusDetail || 'Approved event proposal',
        reference: eventId || 'Proposal',
        raw,
      };
    }
    case 'FACILITY_CLEARANCE_APPROVED': {
      const [eventId, clearanceRef] = values;
      return {
        actionText: 'Approved facility clearance',
        reference: clearanceRef || eventId || 'Facility',
        raw,
      };
    }
    case 'MASTERLIST_UPLOADED': {
      const [listId, fileName, , , rowCount] = values;
      return {
        actionText: fileName ? `Uploaded ${fileName}` : 'Uploaded masterlist',
        reference: rowCount
          ? `${rowCount} records`
          : listId
          ? `List #${listId}`
          : 'Masterlist',
        raw,
      };
    }
    case 'EVENT_REGISTERED': {
      const [eventId, studentRef] = values;
      return {
        actionText: 'Event registration recorded',
        reference: studentRef ? studentRef.replace(/_/g, ' ') : eventId || 'Registration',
        raw,
      };
    }
    case 'EVALUATION_SUBMITTED_AND_CERT_GENERATED': {
      const [eventId, certCode] = values;
      return {
        actionText: 'Evaluation & certificate issued',
        reference: certCode || eventId || 'Certificate',
        raw,
      };
    }
    case 'ISSO_PETITION_APPROVED':
    case 'ISSO_PETITION_REJECTED': {
      const isApproved = code === 'ISSO_PETITION_APPROVED';
      const [petitionId, refCode] = values;
      return {
        actionText: isApproved
          ? 'Approved alumni access'
          : 'Rejected alumni access',
        reference: refCode || (petitionId ? `Petition #${petitionId}` : 'ISSO'),
        raw,
      };
    }
    default: {
      const fallbackAction =
        code
          .toLowerCase()
          .replace(/_/g, ' ')
          .replace(/^\w/, (c) => c.toUpperCase()) || 'System activity';
      return {
        actionText: fallbackAction,
        reference: values[0] || values[1] || '',
        raw,
      };
    }
  }
}

function buildActivitySeries(recentAuditLogs, auditEventsCount) {
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const buckets = [];

  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - offset);
    buckets.push({
      key: d.toISOString().slice(0, 10),
      label: `${dayNames[d.getDay()]} ${d.getDate()}`,
      count: 0,
    });
  }

  const indexByKey = new Map(buckets.map((b, i) => [b.key, i]));

  (recentAuditLogs || []).forEach((log) => {
    if (!log?.logged_at) return;
    const d = new Date(log.logged_at);
    if (Number.isNaN(d.getTime())) return;
    d.setHours(0, 0, 0, 0);
    const key = d.toISOString().slice(0, 10);
    const idx = indexByKey.get(key);
    if (idx !== undefined) {
      buckets[idx].count += 1;
    }
  });

  const maxVal = Math.max(1, ...buckets.map((b) => b.count));
  const width = 560;
  const height = 126;
  const padX = 24;
  const padY = 18;
  const usableW = width - padX * 2;
  const usableH = height - padY * 2;

  const points = buckets.map((b, i) => {
    const x =
      buckets.length === 1
        ? width / 2
        : padX + (i / (buckets.length - 1)) * usableW;
    const y = padY + usableH - (b.count / maxVal) * usableH;
    return { ...b, x, y };
  });

  const polylinePoints = points.map((p) => `${p.x},${p.y}`).join(' ');
  const totalShown =
    Number(auditEventsCount || 0) > 0
      ? Number(auditEventsCount)
      : points.reduce((acc, p) => acc + p.count, 0);

  return { points, polylinePoints, maxVal, totalShown };
}

export default function Overview({
  notificationsRoute = '/isso/notifications',
}) {
  const { profile } = useAuth();
  const navigate = useNavigate();

  const canCheckSystemHealth = isIssoSystemAdmin(profile);

  const [overviewData, setOverviewData] = useState({
    activeAccountsCount: 0,
    totalAccountsCount: 0,
    pendingPetitionsCount: 0,
    expiredRecordsCount: 0,
    auditEventsCount: 0,
    pendingPetitions: [],
    retentionSummary: DEFAULT_RETENTION_ROWS,
    recentAuditLogs: [],
    roleSummary: DEFAULT_ROLE_ROWS,
  });

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [healthReport, setHealthReport] = useState(null);
  const [reviewingId, setReviewingId] = useState(null);
  const [banner, setBanner] = useState(null);
  const [lastUpdatedLabel, setLastUpdatedLabel] = useState('');

  const hasLoadedOnceRef = useRef(false);
  const fetchSeqRef = useRef(0);

  const fetchIssoOverview = useCallback(async (isManualRefresh = false) => {
    const userId = profile?.user_id;
    if (!userId) return;

    const seq = ++fetchSeqRef.current;

    if (!hasLoadedOnceRef.current) {
      setLoading(true);
    } else if (isManualRefresh) {
      setRefreshing(true);
    }

    try {
      const payload = await callProxy('getIssoOverviewData');

      if (seq !== fetchSeqRef.current) return;

      if (payload) {
        const activeTotal = Number(payload.activeAccountsCount ?? 0);
        const totalAccounts = Number(payload.totalAccountsCount ?? 0);
        const derivedRoleRows = normalizeRoleSummaryRows(payload);

        setOverviewData((prev) => ({
          ...prev,
          activeAccountsCount: activeTotal,
          totalAccountsCount: totalAccounts,
          pendingPetitionsCount: Number(payload.pendingPetitionsCount ?? 0),
          expiredRecordsCount: Number(payload.expiredRecordsCount ?? 0),
          auditEventsCount: Number(payload.auditEventsCount ?? 0),
          pendingPetitions: Array.isArray(payload.pendingPetitions)
            ? payload.pendingPetitions
            : [],
          retentionSummary:
            Array.isArray(payload.retentionSummary) && payload.retentionSummary.length > 0
              ? payload.retentionSummary
              : prev.retentionSummary,
          recentAuditLogs: Array.isArray(payload.recentAuditLogs)
            ? payload.recentAuditLogs
            : [],
          roleSummary: derivedRoleRows,
        }));
        setLastUpdatedLabel(
          new Date().toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: true,
          })
        );
        hasLoadedOnceRef.current = true;
      }
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setBanner({
        type: 'error',
        text: `Failed to load ISSO overview: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [profile?.user_id]);

  // ISSO System Admin function to check overall system health
  const handleCheckSystemHealth = useCallback(async () => {
    if (!canCheckSystemHealth) {
      setBanner({
        type: 'error',
        text: 'Only the ISSO System Admin can run system health checks.',
      });
      return;
    }

    setCheckingHealth(true);
    setBanner(null);
    const startTime = performance.now();

    try {
      const res = await callProxy('getSystemHealth', {
        checkedByUserId: profile?.user_id,
      });
      const latencyMs = Math.round(performance.now() - startTime);

      const checks =
        Array.isArray(res?.checks) && res.checks.length > 0
          ? res.checks
          : [
              {
                name: 'Proxy & Database',
                status: 'Healthy',
                detail: `${latencyMs} ms response`,
              },
              {
                name: 'Audit Trail',
                status: 'Healthy',
                detail: `${Number(overviewData.auditEventsCount || 0).toLocaleString()} events logged`,
              },
              {
                name: '5-Yr Retention Watch',
                status:
                  Number(overviewData.expiredRecordsCount || 0) > 0
                    ? 'Warning'
                    : 'Healthy',
                detail: `${Number(overviewData.expiredRecordsCount || 0).toLocaleString()} past 5 yrs`,
              },
            ];

      const hasError = checks.some(
        (c) => c.status === 'Error' || c.status === 'Degraded'
      );
      const hasWarning = checks.some((c) => c.status === 'Warning');
      const overallStatus =
        res?.overallStatus ||
        (hasError ? 'Degraded' : hasWarning ? 'Attention Needed' : 'Healthy');

      setHealthReport({
        overallStatus,
        latencyMs,
        checkedAt: new Date().toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        }),
        checks,
      });

      setBanner({
        type: hasError ? 'error' : 'success',
        text: `System health check completed (${overallStatus} · ${latencyMs} ms).`,
      });
    } catch (err) {
      const latencyMs = Math.round(performance.now() - startTime);
      setHealthReport({
        overallStatus: 'Degraded',
        latencyMs,
        checkedAt: new Date().toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        }),
        checks: [
          {
            name: 'Proxy & Database',
            status: 'Error',
            detail: err?.message || 'Unable to reach proxy',
          },
        ],
      });
      setBanner({
        type: 'error',
        text: `System health check failed: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setCheckingHealth(false);
    }
  }, [
    canCheckSystemHealth,
    overviewData.auditEventsCount,
    overviewData.expiredRecordsCount,
    profile?.user_id,
  ]);

  useEffect(() => {
    fetchIssoOverview(false);
  }, [fetchIssoOverview]);

  const handleReviewPetition = async (petitionId, status) => {
    if (!petitionId || !['Approved', 'Rejected'].includes(status)) return;

    setReviewingId(petitionId);
    setBanner(null);

    try {
      await callProxy('reviewIssoAccountPetition', {
        petitionId,
        status,
        reviewedByAdminId: profile?.user_id,
      });

      setBanner({
        type: 'success',
        text: `Petition #${petitionId} has been ${status.toLowerCase()}.`,
      });

      await fetchIssoOverview(false);
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Failed to update petition #${petitionId}: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setReviewingId(null);
    }
  };

  const navItemsWithBadges = ISSO_NAV_ITEMS.map((item) => {
    if (item.to === '/isso/petitions' && overviewData.pendingPetitionsCount > 0) {
      return { ...item, badge: overviewData.pendingPetitionsCount };
    }
    return item;
  });

  const kpiCards = [
    {
      label: 'Active Accounts',
      value: loading ? '—' : overviewData.activeAccountsCount.toLocaleString(),
      subtext: loading
        ? 'Checking directory...'
        : `${overviewData.totalAccountsCount.toLocaleString()} total registered`,
      status: 'Operational',
      statusTone: 'text-emerald-700',
      dotTone: 'bg-emerald-500',
    },
    {
      label: 'Alumni Petitions',
      value: loading ? '—' : overviewData.pendingPetitionsCount.toLocaleString(),
      subtext: 'Pending access reviews',
      status: overviewData.pendingPetitionsCount > 0 ? 'Needs review' : 'Clear',
      statusTone:
        overviewData.pendingPetitionsCount > 0 ? 'text-amber-700' : 'text-emerald-700',
      dotTone:
        overviewData.pendingPetitionsCount > 0 ? 'bg-amber-500' : 'bg-emerald-500',
    },
    {
      label: 'Past 5-Yr Retention',
      value: loading ? '—' : overviewData.expiredRecordsCount.toLocaleString(),
      subtext: 'DPA 2012 retention watch',
      status: overviewData.expiredRecordsCount > 0 ? 'Action needed' : 'Compliant',
      statusTone:
        overviewData.expiredRecordsCount > 0 ? 'text-rose-700' : 'text-emerald-700',
      dotTone:
        overviewData.expiredRecordsCount > 0 ? 'bg-rose-500' : 'bg-emerald-500',
    },
    {
      label: 'Security Audit Log',
      value: loading ? '—' : overviewData.auditEventsCount.toLocaleString(),
      subtext: `Last scan · ${lastUpdatedLabel || 'Syncing'}`,
      status: 'Immutable trail',
      statusTone: 'text-emerald-700',
      dotTone: 'bg-emerald-500',
    },
  ];

  const activityChart = buildActivitySeries(
    overviewData.recentAuditLogs,
    overviewData.auditEventsCount
  );

  const inactiveTotal = overviewData.roleSummary.reduce(
    (sum, r) => sum + Number(r.inactive || 0),
    0
  );

  return (
    <SidebarLayout
      portalLabel="ISSO WORKSPACE"
      navItems={navItemsWithBadges}
      notificationsRoute={notificationsRoute}
      footerTagline="DWCC · Information Systems & Security Office"
    >
      <div className="space-y-6">
        {/* Top Heading & Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
              Dashboard
            </h1>
            <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
              System health, account activity, and governance compliance at a glance.
            </p>
            {lastUpdatedLabel && (
              <p className="text-[11px] text-gray-400 mt-1">
                Last checked today, {lastUpdatedLabel}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            {canCheckSystemHealth && (
              <button
                type="button"
                onClick={handleCheckSystemHealth}
                disabled={checkingHealth}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs sm:text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50 transition"
              >
                <Activity
                  className={`h-3.5 w-3.5 ${checkingHealth ? 'animate-pulse' : ''}`}
                />
                <span>{checkingHealth ? 'Checking Health...' : 'Check System Health'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => fetchIssoOverview(true)}
              disabled={loading || refreshing}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 transition"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {/* Status / Error Banner */}
        {banner && (
          <div
            role="alert"
            className={`flex items-start justify-between gap-4 rounded-xl border px-4 py-3 text-xs sm:text-sm ${
              banner.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs font-semibold underline opacity-80 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Top 4-Card Status Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {kpiCards.map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-gray-200/85 bg-white p-4 sm:p-5 flex flex-col justify-between gap-3"
            >
              <div>
                <p className="text-xs font-medium text-gray-500">{item.label}</p>
                <p className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1.5">
                  {item.value}
                </p>
                <p className="text-xs text-gray-400 mt-1">{item.subtext}</p>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-medium">
                <span className={`h-2 w-2 rounded-full ${item.dotTone}`} />
                <span className={item.statusTone}>{item.status}</span>
              </div>
            </div>
          ))}
        </div>

        {/* Main 2-Column Asymmetric Dashboard Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-[1.65fr_1fr] gap-6 items-start">
          {/* LEFT COLUMN */}
          <div className="space-y-6 min-w-0">
            {/* Campus / Governance Activity Trend Card */}
            <section className="rounded-xl border border-gray-200/85 bg-white p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-gray-900">
                    Governance & audit activity
                  </h2>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Recorded system actions and event workflows
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs text-gray-500">
                  <span className="h-2 w-2 rounded-full bg-emerald-600" />
                  <span>Last 7 days</span>
                </span>
              </div>

              <div className="mt-4 flex items-baseline gap-3">
                <span className="text-2xl sm:text-3xl font-bold text-gray-900 tabular-nums">
                  {loading ? '—' : activityChart.totalShown.toLocaleString()}
                </span>
                <span className="text-xs font-medium text-emerald-700">
                  Live audit stream
                </span>
              </div>

              <div className="mt-4">
                <svg
                  viewBox="0 0 560 126"
                  className="w-full h-32 overflow-visible"
                  role="img"
                  aria-label="7-day audit activity trend"
                >
                  <line
                    x1="24"
                    y1="18"
                    x2="536"
                    y2="18"
                    stroke="#f1f5f9"
                    strokeWidth="1"
                  />
                  <line
                    x1="24"
                    y1="63"
                    x2="536"
                    y2="63"
                    stroke="#f1f5f9"
                    strokeWidth="1"
                  />
                  <line
                    x1="24"
                    y1="108"
                    x2="536"
                    y2="108"
                    stroke="#e2e8f0"
                    strokeWidth="1"
                  />

                  <polyline
                    fill="none"
                    stroke="#15803d"
                    strokeWidth="2.2"
                    points={activityChart.polylinePoints}
                  />

                  {activityChart.points.map((pt) => (
                    <g key={pt.key}>
                      <circle cx={pt.x} cy={pt.y} r="3.5" fill="#15803d" />
                      <text
                        x={pt.x}
                        y="123"
                        textAnchor="middle"
                        className="fill-gray-400 text-[10px]"
                      >
                        {pt.label}
                      </text>
                    </g>
                  ))}
                </svg>
              </div>
            </section>

            {/* Account Summary Table (By Role) */}
            <section className="rounded-xl border border-gray-200/85 bg-white p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-base font-semibold text-gray-900">
                    Account summary by role
                  </h2>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Distribution of active and inactive accounts across roles
                  </p>
                </div>
                <span className="text-xs text-gray-400 tabular-nums">
                  {loading
                    ? '—'
                    : `${overviewData.totalAccountsCount.toLocaleString()} total`}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-gray-100 text-[11px] font-medium text-gray-400">
                      <th className="py-2 pr-3 font-medium text-left">Role</th>
                      <th className="py-2 px-2 font-medium text-right">Active</th>
                      <th className="py-2 px-2 font-medium text-right">Inactive</th>
                      <th className="py-2 pl-2 font-medium text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {overviewData.roleSummary.map((row) => {
                      const activeNum = Number(row.active || 0);
                      const inactiveNum = Number(row.inactive || 0);
                      const roleTotal =
                        row.total !== undefined
                          ? Number(row.total || 0)
                          : activeNum + inactiveNum;

                      return (
                        <tr key={row.role} className="text-gray-700">
                          <td className="py-2.5 pr-3 font-medium text-gray-800">
                            {row.role}
                          </td>
                          <td className="py-2.5 px-2 tabular-nums text-right text-emerald-700 font-medium">
                            {loading ? '—' : activeNum.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-2 text-gray-500 tabular-nums text-right">
                            {loading ? '—' : inactiveNum.toLocaleString()}
                          </td>
                          <td className="py-2.5 pl-2 font-semibold text-gray-900 tabular-nums text-right">
                            {loading ? '—' : roleTotal.toLocaleString()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Recent Activity Table with Headers & Alternating Green Rows */}
            <section className="h-169 rounded-xl border border-gray-200/85 bg-white p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h2 className="text-base font-semibold text-gray-900">Recent activity</h2>
                <button
                  type="button"
                  onClick={() => navigate('/isso/audit-logs')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800 transition"
                >
                  <span>View audit logs</span>
                  <span aria-hidden="true">→</span>
                </button>
              </div>

              {loading ? (
                <div className="py-8 text-center text-xs sm:text-sm text-gray-400">
                  Loading recent activity...
                </div>
              ) : overviewData.recentAuditLogs.length === 0 ? (
                <div className="py-8 text-center text-xs sm:text-sm text-gray-400">
                  No audit log entries recorded yet.
                </div>
              ) : (
                <div className="rounded-lg border border-gray-100 overflow-hidden">
                  <div className="hidden sm:grid sm:grid-cols-[115px_165px_1fr_140px] items-center gap-3 px-3.5 py-2 bg-gray-50/80 border-b border-gray-100 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                    <span>Time</span>
                    <span>Actor</span>
                    <span>Activity</span>
                    <span className="text-right">Reference</span>
                  </div>

                  <div className="divide-y divide-gray-100/70">
                    {overviewData.recentAuditLogs.map((log, idx) => {
                      const actor = getActorObject(log);
                      const actorName = formatCompactActor(actor, log.user_id);
                      const item = formatCompactAuditRow(log.action_performed);
                      const isAltRow = idx % 2 === 1;

                      return (
                        <div
                          key={log.log_id}
                          title={item.raw}
                          className={`px-3.5 py-2.5 text-xs sm:text-[13px] grid grid-cols-1 sm:grid-cols-[115px_165px_1fr_140px] items-center gap-1 sm:gap-3 transition-colors ${
                            isAltRow ? 'bg-emerald-50/45' : 'bg-white'
                          } hover:bg-gray-50`}
                        >
                          <span className="text-gray-400 tabular-nums">
                            {formatCompactTime(log.logged_at)}
                          </span>
                          <span className="font-semibold text-gray-800 truncate">
                            {actorName}
                          </span>
                          <span className="text-gray-700 truncate">
                            {item.actionText}
                          </span>
                          <span className="text-gray-400 sm:text-right truncate">
                            {item.reference || '—'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* RIGHT COLUMN */}
          <div className="space-y-6 min-w-0">
            {/* ISSO System Admin Health Card */}
            {canCheckSystemHealth && (
              <section className="rounded-xl border border-gray-200/85 bg-white p-5 sm:p-6">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h2 className="text-base font-semibold text-gray-900">System health</h2>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                      healthReport?.overallStatus === 'Degraded'
                        ? 'text-rose-700'
                        : healthReport?.overallStatus === 'Attention Needed'
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        healthReport?.overallStatus === 'Degraded'
                          ? 'bg-rose-500'
                          : healthReport?.overallStatus === 'Attention Needed'
                          ? 'bg-amber-500'
                          : 'bg-emerald-600'
                      }`}
                    />
                    <span>{healthReport?.overallStatus || 'Ready'}</span>
                  </span>
                </div>

                <p className="text-xs text-gray-500 mb-3.5">
                  {healthReport
                    ? `Checked at ${healthReport.checkedAt} · ${healthReport.latencyMs} ms`
                    : 'Run a diagnostic check on proxy connectivity, audit logs, and retention.'}
                </p>

                {healthReport?.checks?.length > 0 && (
                  <div className="space-y-2 mb-4">
                    {healthReport.checks.map((chk) => (
                      <div
                        key={chk.name}
                        className="flex items-center justify-between gap-2 rounded-lg border border-gray-100 bg-gray-50/60 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-gray-800 truncate">{chk.name}</p>
                          <p className="text-[11px] text-gray-400 truncate">{chk.detail}</p>
                        </div>
                        <span
                          className={`shrink-0 font-semibold ${
                            chk.status === 'Error'
                              ? 'text-rose-700'
                              : chk.status === 'Warning'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {chk.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleCheckSystemHealth}
                  disabled={checkingHealth}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs font-medium text-gray-800 hover:bg-gray-100 disabled:opacity-50 transition"
                >
                  <Activity className="h-3.5 w-3.5 text-emerald-700" />
                  <span>
                    {checkingHealth ? 'Running Check...' : 'Run System Health Check'}
                  </span>
                </button>
              </section>
            )}

            {/* Security & Account Status Card */}
            <section className="rounded-xl border border-gray-200/85 bg-white p-5 sm:p-6">
              <div className="flex items-center justify-between gap-2 mb-4">
                <h2 className="text-base font-semibold text-gray-900">Security</h2>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                  <span className="h-2 w-2 rounded-full bg-emerald-600" />
                  <span>Active RBAC</span>
                </span>
              </div>

              <div className="space-y-3.5 text-xs sm:text-sm">
                <div className="flex items-center justify-between py-1">
                  <span className="text-gray-500">Active accounts</span>
                  <span className="text-lg font-bold text-gray-900 tabular-nums">
                    {loading ? '—' : overviewData.activeAccountsCount.toLocaleString()}
                  </span>
                </div>

                <div className="flex items-center justify-between py-1">
                  <span className="text-gray-500">Inactive</span>
                  <span className="text-lg font-bold text-amber-600 tabular-nums">
                    {loading ? '—' : inactiveTotal.toLocaleString()}
                  </span>
                </div>
              </div>
            </section>

            {/* Needs Your Attention Card */}
            <section className="rounded-xl border border-gray-200/85 bg-white p-5 sm:p-6">
              <h2 className="text-base font-semibold text-gray-900 mb-4">
                Needs your attention
              </h2>

              <div className="space-y-4">
                <div className="rounded-lg border border-gray-100 bg-gray-50/50 p-3.5">
                  <div className="flex items-baseline gap-3">
                    <span className="text-2xl font-bold text-emerald-700 tabular-nums">
                      {loading
                        ? '—'
                        : String(overviewData.pendingPetitionsCount)}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-semibold text-gray-900">
                        Alumni reactivation petitions
                      </p>
                      <button
                        type="button"
                        onClick={() => navigate('/isso/petitions')}
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800 mt-0.5"
                      >
                        <span>Review petitions</span>
                        <span aria-hidden="true">→</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-gray-100 bg-gray-50/50 p-3.5">
                  <div className="flex items-baseline gap-3">
                    <span className="text-2xl font-bold text-amber-600 tabular-nums">
                      {loading
                        ? '—'
                        : String(overviewData.expiredRecordsCount)}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-semibold text-gray-900">
                        Records past 5 years
                      </p>
                      <button
                        type="button"
                        onClick={() => navigate('/isso/retention')}
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800 mt-0.5"
                      >
                        <span>Open retention monitor</span>
                        <span aria-hidden="true">→</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Pending Petitions Action Queue */}
            <section className="rounded-xl border border-gray-200/85 bg-white p-5 sm:p-6 flex flex-col max-h-[340px]">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-gray-100 shrink-0">
                <h2 className="text-base font-semibold text-gray-900">Petition queue</h2>
                <button
                  type="button"
                  onClick={() => navigate('/isso/petitions')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800"
                >
                  <span>All</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto mt-3 space-y-2.5 pr-1">
                {loading ? (
                  <p className="py-6 text-center text-xs text-gray-400">
                    Loading petitions...
                  </p>
                ) : overviewData.pendingPetitions.length === 0 ? (
                  <p className="py-6 text-center text-xs text-gray-400">
                    No pending petitions right now.
                  </p>
                ) : (
                  overviewData.pendingPetitions.map((petition) => {
                    const student = getStudentObject(petition);
                    const studentName =
                      String(student?.fullname || '').trim() ||
                      `Student #${petition.student_id}`;
                    const isBusy = reviewingId === petition.petition_id;

                    return (
                      <div
                        key={petition.petition_id}
                        className="rounded-lg border border-gray-100 bg-gray-50/50 p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-semibold text-gray-900 truncate">
                              {studentName}
                            </p>
                            <p className="text-[11px] text-gray-400">
                              {student?.dwcc_id_number || 'No ID'} ·{' '}
                              {formatTimestamp(petition.submitted_at)}
                            </p>
                          </div>
                        </div>

                        {petition.reason && (
                          <p className="text-xs text-gray-600 line-clamp-2">
                            {petition.reason}
                          </p>
                        )}

                        <div className="flex items-center justify-end gap-1.5 pt-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handleReviewPetition(petition.petition_id, 'Rejected')
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                          >
                            <XCircle className="h-3 w-3" />
                            <span>Reject</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handleReviewPetition(petition.petition_id, 'Approved')
                            }
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            <span>{isBusy ? 'Saving...' : 'Approve'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            {/* 5-Year DPA Retention Window Card */}
            <section className="rounded-xl border border-gray-200/85 bg-white p-5 sm:p-6">
              <h2 className="text-base font-semibold text-gray-900">Retention window</h2>
              <p className="text-xs text-gray-500 mt-1.5 leading-relaxed">
                Records older than 5 years under DPA 2012 should be archived and reviewed before permanent removal.
              </p>

              <div className="mt-3 space-y-2">
                {overviewData.retentionSummary.slice(0, 3).map((row) => (
                  <div
                    key={row.key || row.label}
                    className="flex items-center justify-between text-xs py-1 border-b border-gray-50 last:border-b-0"
                  >
                    <span className="text-gray-600 truncate">{row.label}</span>
                    <span className="font-semibold text-gray-800 tabular-nums">
                      {Number(row.expiredCount || 0).toLocaleString()} past 5y
                    </span>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => navigate('/isso/retention')}
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800 mt-3.5"
              >
                <span>Open data retention</span>
                <span aria-hidden="true">→</span>
              </button>
            </section>
          </div>
        </div>
      </div>
    </SidebarLayout>
  );
} 