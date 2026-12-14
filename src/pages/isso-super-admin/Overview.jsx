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
  Lock,
  AlertTriangle,
  ShieldCheck,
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
  {
    key: 'registrations',
    label: 'Event Registrations',
    totalCount: 0,
    expiredCount: 0,
  },
  {
    key: 'attendance',
    label: 'Attendance Logs',
    totalCount: 0,
    expiredCount: 0,
  },
  {
    key: 'evaluations',
    label: 'Evaluation Responses',
    totalCount: 0,
    expiredCount: 0,
  },
  {
    key: 'certificates',
    label: 'Issued Certificates',
    totalCount: 0,
    expiredCount: 0,
  },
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
  const byRole = payload?.accountSummary?.byRole;
  if (Array.isArray(byRole) && byRole.length > 0) {
    return byRole.map((item) => {
      const roleLabel =
        item.role_name || item.role || item.roleName || 'Unassigned';
      const active =
        item.active !== undefined
          ? Number(item.active || 0)
          : Number(item.count || 0);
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

  if (Array.isArray(payload?.roleSummary) && payload.roleSummary.length > 0) {
    return payload.roleSummary.map((r) => {
      const active = Number(r.active || 0);
      const inactive = Number(r.inactive || 0);
      return {
        role: r.role || r.role_name || 'Unassigned',
        active,
        inactive,
        total:
          r.total !== undefined ? Number(r.total || 0) : active + inactive,
      };
    });
  }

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
  const idNum = actor?.dwcc_id_number
    ? String(actor.dwcc_id_number).trim()
    : '';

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
        reference: studentRef
          ? studentRef.replace(/_/g, ' ')
          : eventId || 'Registration',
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
    case 'ISSO_RETENTION_PURGE': {
      const [tableName, deletedPart, restrictedPart] = values;
      return {
        actionText: `Purged expired ${tableName || 'records'} (>5 yrs)`,
        reference:
          [deletedPart, restrictedPart].filter(Boolean).join(' · ') ||
          '5-Yr Purge',
        raw,
      };
    }
    case 'ISSO_RETENTION_EXPORT': {
      const [tabName, fmt, recCount] = values;
      return {
        actionText: `Exported ${tabName || 'retention'} archive (${fmt || 'CSV'})`,
        reference: recCount || 'Export',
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
    restrictedExpiredCount: 0,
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
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  const hasLoadedOnceRef = useRef(false);
  const fetchSeqRef = useRef(0);

  const fetchIssoOverview = useCallback(
    async (isManualRefresh = false) => {
      const userId = profile?.user_id;
      if (!userId) return;

      const seq = ++fetchSeqRef.current;

      if (!hasLoadedOnceRef.current) {
        setLoading(true);
      } else if (isManualRefresh) {
        setRefreshing(true);
      }

      try {
        const rawRes = await callProxy('getIssoOverviewData');
        const payload = rawRes?.data || rawRes;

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
            restrictedExpiredCount: Number(payload.restrictedExpiredCount ?? 0),
            auditEventsCount: Number(payload.auditEventsCount ?? 0),
            pendingPetitions: Array.isArray(payload.pendingPetitions)
              ? payload.pendingPetitions
              : [],
            retentionSummary:
              Array.isArray(payload.retentionSummary) &&
              payload.retentionSummary.length > 0
                ? payload.retentionSummary
                : prev.retentionSummary,
            recentAuditLogs: Array.isArray(payload.recentAuditLogs)
              ? payload.recentAuditLogs
              : [],
            roleSummary: derivedRoleRows,
          }));
          setLastUpdatedAt(new Date());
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
    },
    [profile?.user_id]
  );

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
      const rawRes = await callProxy('getSystemHealth', {
        checkedByUserId: profile?.user_id,
      });
      const res = rawRes?.data || rawRes || {};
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
                detail: `${Number(
                  overviewData.auditEventsCount || 0
                ).toLocaleString()} events logged`,
              },
              {
                name: '5-Yr Retention Policy',
                status:
                  Number(overviewData.expiredRecordsCount || 0) > 0
                    ? 'Warning'
                    : 'Healthy',
                detail: `${Number(
                  overviewData.expiredRecordsCount || 0
                ).toLocaleString()} over 5 yrs (${Number(
                  overviewData.restrictedExpiredCount || 0
                ).toLocaleString()} restricted)`,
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
    overviewData.restrictedExpiredCount,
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
    if (
      item.to === '/isso/petitions' &&
      overviewData.pendingPetitionsCount > 0
    ) {
      return { ...item, badge: overviewData.pendingPetitionsCount };
    }
    return item;
  });

  const activityChart = buildActivitySeries(
    overviewData.recentAuditLogs,
    overviewData.auditEventsCount
  );

  const inactiveTotal = overviewData.roleSummary.reduce(
    (sum, r) => sum + Number(r.inactive || 0),
    0
  );

  const syncedTimestampText = lastUpdatedAt
    ? lastUpdatedAt.toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'Syncing...';

  return (
    <SidebarLayout
      portalLabel="ISSO WORKSPACE"
      sectionLabel="ADMINISTRATION"
      navItems={navItemsWithBadges}
      notificationsRoute={notificationsRoute}
      headerTitle="Overview"
      headerSubtitle="Account governance, alumni petitions, audit trails, and 5-year retention controls"
      footerTagline="DWCC · Information Systems & Security Office"
    >
      <div className="space-y-6">
        {/* INSTITUTIONAL BANNER HEADER (Aligned with AdminReports, AdviserReports, Accounts & AuditLogs) */}
        <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE8E0] pb-4">
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                DIVINE WORD COLLEGE OF CALAPAN · ISSO WORKSPACE
              </p>
              <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 mt-1">
                ISSO Governance Overview
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Account status, alumni petitions, immutable audit logs, and 5-year retention purge controls with active-account protections.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => fetchIssoOverview(true)}
                disabled={loading || refreshing}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] disabled:opacity-50 transition cursor-pointer"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    loading || refreshing ? 'animate-spin' : ''
                  }`}
                />
                <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
              </button>

              {canCheckSystemHealth && (
                <button
                  type="button"
                  onClick={handleCheckSystemHealth}
                  disabled={checkingHealth}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1D4B2C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163B22] disabled:opacity-50 transition shadow-2xs cursor-pointer"
                >
                  <Activity
                    className={`h-3.5 w-3.5 ${
                      checkingHealth ? 'animate-pulse' : ''
                    }`}
                  />
                  <span>
                    {checkingHealth
                      ? 'Checking Health...'
                      : 'Check System Health'}
                  </span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 text-xs">
            <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  Governance &amp; Retention Scope
                </p>
                <p className="font-bold text-gray-900 mt-0.5">
                  Campus Identity, RBAC &amp; 5-Year Retention Policy
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]">
                <ShieldCheck className="w-3 h-3" />
                Active RBAC
              </span>
            </div>

            <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                Last Synced
              </p>
              <p className="font-semibold text-gray-700 mt-0.5 tabular-nums">
                {syncedTimestampText}
              </p>
            </div>
          </div>
        </div>

        {/* Status / Error Banner */}
        {banner && (
          <div
            role="alert"
            className={`p-3.5 rounded-xl border text-xs font-medium flex items-start justify-between gap-4 ${
              banner.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-[#F2F7F4] border-[#C6DFCF] text-[#1D4B2C]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {banner.type === 'error' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#1D4B2C]" />
              )}
              <span>{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs font-semibold underline opacity-80 hover:opacity-100 shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* 4-CARD KPI SUMMARY STRIP */}
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() => navigate('/isso/accounts')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#C5D9CE] transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Active accounts
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading
                  ? '—'
                  : overviewData.activeAccountsCount.toLocaleString()}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1 tabular-nums">
                {loading
                  ? 'Checking directory...'
                  : `${overviewData.totalAccountsCount.toLocaleString()} total registered`}
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/isso/petitions')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#C5D9CE] transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Alumni petitions
              </p>
              <p
                className={`text-2xl sm:text-[28px] font-bold mt-1.5 tabular-nums ${
                  overviewData.pendingPetitionsCount > 0
                    ? 'text-amber-700'
                    : 'text-gray-900'
                }`}
              >
                {loading
                  ? '—'
                  : overviewData.pendingPetitionsCount.toLocaleString()}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                {overviewData.pendingPetitionsCount > 0
                  ? 'Pending access reviews'
                  : 'All petitions cleared'}
              </p>
            </div>
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                overviewData.pendingPetitionsCount > 0
                  ? 'bg-amber-50 text-amber-700'
                  : 'bg-[#E1EFE6] text-[#1D4B2C]'
              }`}
            >
              <FileCheck2 className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/isso/retention')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#C5D9CE] transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Over 5-yr retention
              </p>
              <p
                className={`text-2xl sm:text-[28px] font-bold mt-1.5 tabular-nums ${
                  overviewData.expiredRecordsCount > 0
                    ? 'text-rose-700'
                    : 'text-gray-900'
                }`}
              >
                {loading
                  ? '—'
                  : overviewData.expiredRecordsCount.toLocaleString()}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                {overviewData.restrictedExpiredCount > 0
                  ? `${overviewData.restrictedExpiredCount.toLocaleString()} held by lifecycle rules`
                  : 'Purgeable when unrestricted'}
              </p>
            </div>
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                overviewData.expiredRecordsCount > 0
                  ? 'bg-rose-50 text-rose-700'
                  : 'bg-[#E1EFE6] text-[#1D4B2C]'
              }`}
            >
              <Database className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/isso/audit-logs')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#C5D9CE] transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Security audit log
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-[#1D4B2C] mt-1.5 tabular-nums">
                {loading
                  ? '—'
                  : overviewData.auditEventsCount.toLocaleString()}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Immutable trail · PHT stamped
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4 h-4" />
            </div>
          </button>
        </section>

        {/* Main 2-Column Asymmetric Dashboard Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-[1.65fr_1fr] gap-6 items-start">
          {/* LEFT COLUMN */}
          <div className="space-y-6 min-w-0">
            {/* Governance & Audit Activity Trend Card */}
            <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs">
              <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[#1D4B2C]" />
                    <h2 className="text-base font-bold text-gray-900">
                      Governance &amp; Audit Activity
                    </h2>
                  </div>
                  <p className="text-xs text-gray-500 mt-1">
                    Recorded system actions, retention purges, and event workflows
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C5D9CE] bg-[#E1EFE6] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#1D4B2C]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#1D4B2C]" />
                  <span>Last 7 days</span>
                </span>
              </div>

              <div className="mt-4 flex items-baseline gap-3">
                <span className="text-2xl sm:text-3xl font-bold text-gray-900 tabular-nums">
                  {loading ? '—' : activityChart.totalShown.toLocaleString()}
                </span>
                <span className="text-xs font-semibold text-[#1D4B2C]">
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
                    stroke="#eef3f0"
                    strokeWidth="1"
                  />
                  <line
                    x1="24"
                    y1="63"
                    x2="536"
                    y2="63"
                    stroke="#eef3f0"
                    strokeWidth="1"
                  />
                  <line
                    x1="24"
                    y1="108"
                    x2="536"
                    y2="108"
                    stroke="#dce8e0"
                    strokeWidth="1"
                  />

                  <polyline
                    fill="none"
                    stroke="#1D4B2C"
                    strokeWidth="2.2"
                    points={activityChart.polylinePoints}
                  />

                  {activityChart.points.map((pt) => (
                    <g key={pt.key}>
                      <circle cx={pt.x} cy={pt.y} r="3.5" fill="#1D4B2C" />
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
            <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 pb-4">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Users className="w-4 h-4 text-[#1D4B2C]" />
                    <h2 className="text-base font-bold text-gray-900">
                      Account Summary by Role
                    </h2>
                    {!loading && (
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums">
                        {overviewData.totalAccountsCount.toLocaleString()} total
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 mt-1">
                    Active accounts are protected from old-record purge; inactive/archived accounts are eligible once past 5 years
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => navigate('/isso/accounts')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:text-[#153921] transition cursor-pointer shrink-0"
                >
                  <span>Manage accounts</span>
                  <span aria-hidden="true">→</span>
                </button>
              </div>

              <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#EEF5F0] border-b border-[#D5E4DA] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                      <th className="py-3.5 px-4 text-left">Role</th>
                      <th className="py-3.5 px-3.5 text-right">Active</th>
                      <th className="py-3.5 px-3.5 text-right">Inactive</th>
                      <th className="py-3.5 px-4 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {overviewData.roleSummary.map((row, idx) => {
                      const activeNum = Number(row.active || 0);
                      const inactiveNum = Number(row.inactive || 0);
                      const roleTotal =
                        row.total !== undefined
                          ? Number(row.total || 0)
                          : activeNum + inactiveNum;

                      return (
                        <tr
                          key={row.role}
                          className={`transition-colors hover:bg-[#F2F7F4]/80 ${
                            idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                          }`}
                        >
                          <td className="py-3.5 px-4 font-bold text-gray-900">
                            {row.role}
                          </td>
                          <td className="py-3.5 px-3.5 tabular-nums text-right text-[#1D4B2C] font-bold">
                            {loading ? '—' : activeNum.toLocaleString()}
                          </td>
                          <td className="py-3.5 px-3.5 text-gray-500 tabular-nums text-right">
                            {loading ? '—' : inactiveNum.toLocaleString()}
                          </td>
                          <td className="py-3.5 px-4 font-bold text-gray-900 tabular-nums text-right">
                            {loading ? '—' : roleTotal.toLocaleString()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Recent Activity Table */}
            <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-[#1D4B2C]" />
                    <h2 className="text-base font-bold text-gray-900">
                      Recent Activity
                    </h2>
                  </div>
                  <p className="text-xs text-gray-500 mt-1">
                    Latest security, account, petition, and retention events
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/isso/audit-logs')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:text-[#153921] transition cursor-pointer shrink-0"
                >
                  <span>View audit logs</span>
                  <span aria-hidden="true">→</span>
                </button>
              </div>

              {loading ? (
                <div className="py-8 text-center text-xs text-gray-400">
                  Loading recent activity...
                </div>
              ) : overviewData.recentAuditLogs.length === 0 ? (
                <div className="py-8 text-center text-xs text-gray-400">
                  No audit log entries recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#EEF5F0] border-b border-[#D5E4DA] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                        <th className="py-3.5 px-4">Time</th>
                        <th className="py-3.5 px-3.5">Actor</th>
                        <th className="py-3.5 px-3.5">Activity</th>
                        <th className="py-3.5 px-4 text-right">Reference</th>
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-gray-100 bg-white">
                      {overviewData.recentAuditLogs.map((log, idx) => {
                        const actor = getActorObject(log);
                        const actorName = formatCompactActor(
                          actor,
                          log.user_id
                        );
                        const item = formatCompactAuditRow(
                          log.action_performed
                        );

                        return (
                          <tr
                            key={log.log_id}
                            title={item.raw}
                            className={`transition-colors hover:bg-[#F2F7F4]/80 ${
                              idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                            }`}
                          >
                            <td className="py-3.5 px-4 text-gray-600 font-mono whitespace-nowrap tabular-nums">
                              {formatCompactTime(log.logged_at)}
                            </td>
                            <td className="py-3.5 px-3.5 font-bold text-gray-900 whitespace-nowrap">
                              {actorName}
                            </td>
                            <td className="py-3.5 px-3.5 text-gray-700">
                              {item.actionText}
                            </td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <span className="inline-block px-2 py-0.5 rounded bg-[#E1EFE6]/70 text-[#1D4B2C] font-mono text-[10.5px] font-semibold">
                                {item.reference || '—'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          {/* RIGHT COLUMN */}
          <div className="space-y-6 min-w-0">
            {/* ISSO System Admin Health Card */}
            {canCheckSystemHealth && (
              <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h2 className="text-base font-bold text-gray-900">
                    System Health
                  </h2>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${
                      healthReport?.overallStatus === 'Degraded'
                        ? 'border-rose-200 bg-rose-50 text-rose-700'
                        : healthReport?.overallStatus === 'Attention Needed'
                          ? 'border-amber-200 bg-amber-50 text-amber-800'
                          : 'border-[#C5D9CE] bg-[#E1EFE6] text-[#1D4B2C]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        healthReport?.overallStatus === 'Degraded'
                          ? 'bg-rose-500'
                          : healthReport?.overallStatus === 'Attention Needed'
                            ? 'bg-amber-500'
                            : 'bg-[#1D4B2C]'
                      }`}
                    />
                    <span>{healthReport?.overallStatus || 'Ready'}</span>
                  </span>
                </div>

                <p className="text-xs text-gray-500 mb-3.5">
                  {healthReport
                    ? `Checked at ${healthReport.checkedAt} · ${healthReport.latencyMs} ms`
                    : 'Run a diagnostic check on proxy connectivity, audit logs, and 5-year retention rules.'}
                </p>

                {healthReport?.checks?.length > 0 && (
                  <div className="space-y-2 mb-4">
                    {healthReport.checks.map((chk) => (
                      <div
                        key={chk.name}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[#DCE8E0] bg-[#FAFDFB] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-gray-800 truncate">
                            {chk.name}
                          </p>
                          <p className="text-[11px] text-gray-400 truncate">
                            {chk.detail}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 font-bold ${
                            chk.status === 'Error'
                              ? 'text-rose-700'
                              : chk.status === 'Warning'
                                ? 'text-amber-800'
                                : 'text-[#1D4B2C]'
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
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-gray-700 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] disabled:opacity-50 transition cursor-pointer"
                >
                  <Activity className="h-3.5 w-3.5 text-[#1D4B2C]" />
                  <span>
                    {checkingHealth
                      ? 'Running Check...'
                      : 'Run System Health Check'}
                  </span>
                </button>
              </section>
            )}

            {/* Security & Account Status Card */}
            <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs">
              <div className="flex items-center justify-between gap-2 mb-4">
                <h2 className="text-base font-bold text-gray-900">
                  Security &amp; Restrictions
                </h2>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C5D9CE] bg-[#E1EFE6] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#1D4B2C]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#1D4B2C]" />
                  <span>Active RBAC</span>
                </span>
              </div>

              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between py-1">
                  <span className="text-gray-500">Active accounts</span>
                  <span className="text-lg font-bold text-[#1D4B2C] tabular-nums">
                    {loading
                      ? '—'
                      : overviewData.activeAccountsCount.toLocaleString()}
                  </span>
                </div>

                <div className="flex items-center justify-between py-1">
                  <span className="text-gray-500">
                    Inactive / non-active
                  </span>
                  <span className="text-lg font-bold text-amber-700 tabular-nums">
                    {loading ? '—' : inactiveTotal.toLocaleString()}
                  </span>
                </div>

                <div className="text-[11px] text-[#1D4B2C] bg-[#F7FAF8] rounded-xl border border-[#DCE8E0] px-3.5 py-2.5 mt-2 flex items-start gap-2">
                  <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    Records older than 5 years linked to Active accounts or open event statuses are automatically protected from purge.
                  </span>
                </div>
              </div>
            </section>

            {/* Needs Your Attention Card */}
            <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs">
              <h2 className="text-base font-bold text-gray-900 mb-4">
                Needs Your Attention
              </h2>

              <div className="space-y-3.5">
                <div className="rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] p-3.5">
                  <div className="flex items-baseline gap-3">
                    <span className="text-2xl font-bold text-[#1D4B2C] tabular-nums">
                      {loading
                        ? '—'
                        : String(overviewData.pendingPetitionsCount)}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-gray-900">
                        Alumni reactivation petitions
                      </p>
                      <button
                        type="button"
                        onClick={() => navigate('/isso/petitions')}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:text-[#153921] mt-0.5 cursor-pointer"
                      >
                        <span>Review petitions</span>
                        <span aria-hidden="true">→</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-3.5">
                  <div className="flex items-baseline gap-3">
                    <span className="text-2xl font-bold text-amber-700 tabular-nums">
                      {loading
                        ? '—'
                        : String(overviewData.expiredRecordsCount)}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-gray-900">
                        Records over 5 years old
                      </p>
                      <button
                        type="button"
                        onClick={() => navigate('/isso/retention')}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:text-[#153921] mt-0.5 cursor-pointer"
                      >
                        <span>Open 5-yr data retention</span>
                        <span aria-hidden="true">→</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Pending Petitions Action Queue */}
            <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 flex flex-col max-h-[340px] shadow-2xs">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-gray-100 shrink-0">
                <h2 className="text-base font-bold text-gray-900">
                  Petition Queue
                </h2>
                <button
                  type="button"
                  onClick={() => navigate('/isso/petitions')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:text-[#153921] cursor-pointer"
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
                        className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-gray-900 truncate">
                              {studentName}
                            </p>
                            <p className="text-[11px] text-gray-400 font-mono">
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
                              handleReviewPetition(
                                petition.petition_id,
                                'Rejected'
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50/70 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                          >
                            <XCircle className="h-3 w-3" />
                            <span>Reject</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handleReviewPetition(
                                petition.petition_id,
                                'Approved'
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-xl bg-[#1D4B2C] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#153921] disabled:opacity-50 cursor-pointer"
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

            {/* 5-Year Retention Window Card */}
            <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs">
              <h2 className="text-base font-bold text-gray-900">
                5-Year Retention Policy
              </h2>
              <p className="text-xs text-gray-500 mt-1.5 leading-relaxed">
                Records older than 5 years are purged after archiving, except records tied to active user accounts or ongoing event statuses.
              </p>

              <div className="mt-3 space-y-2">
                {overviewData.retentionSummary.slice(0, 3).map((row) => (
                  <div
                    key={row.key || row.label}
                    className="flex items-center justify-between text-xs py-1.5 border-b border-gray-100 last:border-b-0"
                  >
                    <span className="text-gray-600 truncate">{row.label}</span>
                    <span className="font-bold text-[#1D4B2C] tabular-nums">
                      {Number(row.expiredCount || 0).toLocaleString()} &gt;5 yrs
                    </span>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => navigate('/isso/retention')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:text-[#153921] mt-3.5 cursor-pointer"
              >
                <span>Open 5-yr data retention</span>
                <span aria-hidden="true">→</span>
              </button>
            </section>
          </div>
        </div>
      </div>
    </SidebarLayout>
  );
}