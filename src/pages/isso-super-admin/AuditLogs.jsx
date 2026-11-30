import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutGrid,
  Users,
  FileCheck2,
  Database,
  ShieldAlert,
  Search,
  ArrowUpDown,
  RefreshCw,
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

const PAGE_SIZE = 10;
const PHT_TIMEZONE = 'Asia/Manila';

function getPhtDateKey(dateInput) {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: PHT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);

  const year = parts.find((p) => p.type === 'year')?.value || '';
  const month = parts.find((p) => p.type === 'month')?.value || '';
  const day = parts.find((p) => p.type === 'day')?.value || '';
  return `${year}-${month}-${day}`;
}

function formatPhtDateLabel(dateKey) {
  if (!dateKey || dateKey === 'all') return 'All dates';
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;

  const utcMidday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('en-US', {
    timeZone: PHT_TIMEZONE,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(utcMidday);
}

function formatPhtTimestamp(dateInput) {
  if (!dateInput) return '—';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '—';

  const datePart = new Intl.DateTimeFormat('en-US', {
    timeZone: PHT_TIMEZONE,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(d);

  const timePart = new Intl.DateTimeFormat('en-GB', {
    timeZone: PHT_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(d);

  return `${datePart} · ${timePart}`;
}

function parseAuditAction(rawAction = '', actorName = 'System') {
  const cleaned = String(rawAction || '').trim();
  const parts = cleaned
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);

  const code = (parts[0] || '').toUpperCase();
  const arg1 = parts[1] || '';
  const arg2 = parts[2] || '';
  const arg3 = parts[3] || '';

  const detailStr = (...items) => {
    const valid = items.filter((v) => v && !String(v).endsWith('_DELETED'));
    return valid.length ? ` · ${valid.join(' · ')}` : '';
  };

  if (code === 'ISSO_ACCOUNT_CREATED') {
    return {
      actionLabel: `Created account${detailStr(arg1, arg2)}`,
      moduleName: 'Account Management',
    };
  }

  if (code === 'ISSO_ACCOUNT_UPDATED') {
    return {
      actionLabel: `Updated account role${detailStr(arg1, arg2)}`,
      moduleName: 'Account Management',
    };
  }

  if (code === 'ISSO_ACCOUNT_CLOSED') {
    return {
      actionLabel: `Closed account${detailStr(arg1, arg2)}`,
      moduleName: 'Account Management',
    };
  }

  if (code === 'ISSO_ACCOUNT_REOPENED') {
    return {
      actionLabel: `Reopened account${detailStr(arg1, arg2)}`,
      moduleName: 'Account Management',
    };
  }

  if (code === 'ISSO_PETITION_APPROVED') {
    return {
      actionLabel: `Approved alumni access${detailStr(arg1, arg2)}`,
      moduleName: 'Alumni Petitions',
    };
  }

  if (code === 'ISSO_PETITION_REJECTED') {
    return {
      actionLabel: `Rejected alumni petition${detailStr(arg1, arg2)}`,
      moduleName: 'Alumni Petitions',
    };
  }

  if (code === 'ISSO_RETENTION_EXPORT') {
    const dataset = arg1
      ? arg1.charAt(0).toUpperCase() + arg1.slice(1).toLowerCase()
      : 'Archive';
    const fmt = arg2 ? arg2.toUpperCase() : 'CSV';
    return {
      actionLabel: `Exported archive · ${dataset} / ${fmt}`,
      moduleName: 'Data Retention',
    };
  }

  if (code === 'ISSO_RETENTION_PURGE') {
    const tableName = arg1 ? arg1.replace(/_/g, ' ') : 'expired records';
    const countPart = arg2 ? ` (${arg2.replace(/_/g, ' ').toLowerCase()})` : '';
    return {
      actionLabel: `Purged expired data · ${tableName}${countPart}`,
      moduleName: 'Data Retention',
    };
  }

  if (code.startsWith('EVENT_PUBLISHED')) {
    return {
      actionLabel: `Published event${detailStr(arg1, arg2)}`,
      moduleName: 'Events & Proposals',
    };
  }

  if (code.startsWith('EVENT_PROPOSAL_APPROVED')) {
    return {
      actionLabel: `Approved event proposal${detailStr(arg1, arg2)}`,
      moduleName: 'Events & Proposals',
    };
  }

  if (
    code.startsWith('EVENT_REJECTED') ||
    code.startsWith('EVENT_PROPOSAL_REJECTED')
  ) {
    return {
      actionLabel: `Declined event proposal${detailStr(arg1, arg2)}`,
      moduleName: 'Events & Proposals',
    };
  }

  if (code.startsWith('EVENT_CANCELLED')) {
    return {
      actionLabel: `Cancelled event${detailStr(arg1, arg2)}`,
      moduleName: 'Events & Proposals',
    };
  }

  if (
    code.startsWith('EVENT_REQUEST_SUBMITTED') ||
    code.startsWith('EVENT_DRAFT_CREATED')
  ) {
    return {
      actionLabel: `Submitted event request${detailStr(arg1, arg2)}`,
      moduleName: 'Events & Proposals',
    };
  }

  if (code.startsWith('FACILITY_')) {
    const prefix = code.includes('RESCHEDULE')
      ? 'Requested facility reschedule'
      : 'Submitted facility request';
    return {
      actionLabel: `${prefix}${detailStr(arg1, arg2, arg3)}`,
      moduleName: 'Facility Clearances',
    };
  }

  if (code.startsWith('MASTERLIST_')) {
    const prefix = code.includes('EXCLUDED')
      ? 'Excluded masterlist entry'
      : 'Uploaded student masterlist';
    return {
      actionLabel: `${prefix}${detailStr(arg1, arg2, arg3)}`,
      moduleName: 'Masterlist Verification',
    };
  }

  if (code.startsWith('EVALUATIONS_UNLOCKED')) {
    return {
      actionLabel: `Unlocked post-event evaluation${detailStr(arg1, arg2)}`,
      moduleName: 'Evaluations & Certificates',
    };
  }

  return {
    actionLabel: cleaned.replace(/\|/g, ' · ') || 'Recorded system activity',
    moduleName: actorName === 'System' ? 'System' : 'Administration',
  };
}

export default function AuditLogs() {
  const { profile } = useAuth();

  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [banner, setBanner] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedUser, setSelectedUser] = useState('all');
  const [selectedAction, setSelectedAction] = useState('all');
  const [selectedDate, setSelectedDate] = useState(() => getPhtDateKey(new Date()));
  const [sortOrder, setSortOrder] = useState('desc');
  const [currentPage, setCurrentPage] = useState(1);

  const hasLoadedOnceRef = useRef(false);
  const fetchSeqRef = useRef(0);

  const todayPhtKey = useMemo(() => getPhtDateKey(new Date()), []);

  const fetchAuditLogs = useCallback(async () => {
    const userId = profile?.user_id;
    if (!userId) return;

    const seq = ++fetchSeqRef.current;
    if (!hasLoadedOnceRef.current) {
      setLoading(true);
    }

    try {
      const data = await callProxy('getIssoAuditLogs', { limit: 500 });
      if (seq !== fetchSeqRef.current) return;

      const rawList = Array.isArray(data?.logs) ? data.logs : [];
      const formatted = rawList.map((row) => {
        const actorName = row.actor_name || 'System';
        const parsed = parseAuditAction(row.action_performed, actorName);
        return {
          log_id: row.log_id,
          user_id: row.user_id,
          actor_name: actorName,
          actor_dwcc_id: row.actor_dwcc_id || '',
          action_label: parsed.actionLabel,
          module_name: parsed.moduleName,
          ip_address: row.ip_address || '',
          logged_at: row.logged_at,
          timestamp_pht: formatPhtTimestamp(row.logged_at),
          date_key_pht: getPhtDateKey(row.logged_at),
        };
      });

      setLogs(formatted);
      hasLoadedOnceRef.current = true;
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setBanner({
        type: 'error',
        text: `Failed to load system audit logs: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [profile?.user_id]);

  useEffect(() => {
    fetchAuditLogs();
  }, [fetchAuditLogs]);

  const handleManualSync = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setBanner(null);

    try {
      await fetchAuditLogs();
      setBanner({
        type: 'success',
        text: 'Audit log stream synced with latest PHT entries.',
      });
    } finally {
      setRefreshing(false);
    }
  };

  const userOptions = useMemo(() => {
    return Array.from(
      new Set(logs.map((item) => item.actor_name).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));
  }, [logs]);

  const actionOptions = useMemo(() => {
    return Array.from(
      new Set(logs.map((item) => item.action_label).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));
  }, [logs]);

  const dateOptions = useMemo(() => {
    const keys = new Set([todayPhtKey]);
    logs.forEach((item) => {
      if (item.date_key_pht) keys.add(item.date_key_pht);
    });
    return Array.from(keys).sort((a, b) => b.localeCompare(a));
  }, [logs, todayPhtKey]);

  const filteredLogs = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    const matched = logs.filter((entry) => {
      if (selectedUser !== 'all' && entry.actor_name !== selectedUser) {
        return false;
      }

      if (selectedAction !== 'all' && entry.action_label !== selectedAction) {
        return false;
      }

      if (selectedDate !== 'all' && entry.date_key_pht !== selectedDate) {
        return false;
      }

      if (!query) return true;

      const searchable = [
        entry.timestamp_pht,
        entry.actor_name,
        entry.actor_dwcc_id,
        entry.action_label,
        entry.module_name,
        entry.ip_address,
      ]
        .join(' ')
        .toLowerCase();

      return searchable.includes(query);
    });

    return [...matched].sort((a, b) => {
      const aTime = a.logged_at ? new Date(a.logged_at).getTime() : 0;
      const bTime = b.logged_at ? new Date(b.logged_at).getTime() : 0;
      return sortOrder === 'desc' ? bTime - aTime : aTime - bTime;
    });
  }, [logs, searchQuery, selectedUser, selectedAction, selectedDate, sortOrder]);

  const totalEntries = filteredLogs.length;
  const totalPages = Math.max(1, Math.ceil(totalEntries / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedLogs = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredLogs.slice(start, start + PAGE_SIZE);
  }, [filteredLogs, safePage]);

  const isViewingToday = selectedDate === todayPhtKey;
  const headingTitle = isViewingToday
    ? "Today's activity"
    : selectedDate === 'all'
    ? 'All activity'
    : `Activity · ${formatPhtDateLabel(selectedDate)}`;

  const rangeStart = totalEntries === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PAGE_SIZE, totalEntries);

  return (
    <SidebarLayout
      portalLabel="ISSO WORKSPACE"
      sectionLabel="ADMINISTRATION"
      navItems={ISSO_NAV_ITEMS}
      headerTitle="System Audit Logs"
      headerSubtitle="A read-only record of administrative and system activity."
      footerTagline="DWCC · Information Systems & Security Office"
    >
      <div className="space-y-5">
        {/* Page Heading + Read-only Badge & Sync */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
              System Audit Logs
            </h1>
            <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
              A read-only record of administrative and system activity.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleManualSync}
              disabled={refreshing || loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 transition"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
              />
              <span>{refreshing ? 'Syncing...' : 'Sync Logs'}</span>
            </button>

            <span className="inline-flex shrink-0 items-center rounded-md border border-gray-200/80 bg-gray-100/85 px-2.5 py-1.5 text-xs font-medium text-gray-500">
              Read-only
            </span>
          </div>
        </div>

        {/* Feedback Banner */}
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

        {/* Filters Row */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          <div className="md:col-span-5">
            <label
              htmlFor="audit-search"
              className="block text-xs font-medium text-gray-700 mb-1.5"
            >
              Search audit logs
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
              <input
                id="audit-search"
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search action, module or keyword"
                className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-8.5 pr-3 text-xs text-gray-800 placeholder:text-gray-400 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="audit-user"
              className="block text-xs font-medium text-gray-700 mb-1.5"
            >
              User
            </label>
            <select
              id="audit-user"
              value={selectedUser}
              onChange={(e) => {
                setSelectedUser(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-800 focus:border-emerald-600 focus:outline-none"
            >
              <option value="all">All users</option>
              {userOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="audit-action"
              className="block text-xs font-medium text-gray-700 mb-1.5"
            >
              Action
            </label>
            <select
              id="audit-action"
              value={selectedAction}
              onChange={(e) => {
                setSelectedAction(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-800 focus:border-emerald-600 focus:outline-none"
            >
              <option value="all">All actions</option>
              {actionOptions.map((act) => (
                <option key={act} value={act}>
                  {act}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="audit-date"
              className="block text-xs font-medium text-gray-700 mb-1.5"
            >
              Date
            </label>
            <select
              id="audit-date"
              value={selectedDate}
              onChange={(e) => {
                setSelectedDate(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-800 focus:border-emerald-600 focus:outline-none"
            >
              <option value="all">All dates</option>
              {dateOptions.map((dateKey) => (
                <option key={dateKey} value={dateKey}>
                  {formatPhtDateLabel(dateKey)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Immutability & PHT Notice Strip */}
        <section className="rounded-xl border border-gray-200/85 bg-[#f5f8f6] px-5 py-3.5 text-xs text-gray-500">
          <span className="font-semibold text-gray-900">
            Audit logs are immutable.
          </span>{' '}
          Entries cannot be edited or deleted. All timestamps use Philippine
          Standard Time (UTC+08:00).
        </section>

        {/* Activity Table Card */}
        <section className="rounded-xl border border-gray-200/85 bg-white overflow-hidden">
          <div className="flex items-center justify-between gap-4 px-5 py-4">
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-base font-semibold text-gray-900">
                {headingTitle}
              </h2>
              <span className="text-xs text-gray-400 tabular-nums">
                {totalEntries.toLocaleString()}{' '}
                {totalEntries === 1 ? 'entry' : 'entries'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'));
                setCurrentPage(1);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-gray-500 hover:bg-gray-50 hover:text-gray-800 transition"
            >
              <span>{sortOrder === 'desc' ? 'Newest first' : 'Oldest first'}</span>
              <ArrowUpDown className="h-3 w-3 text-gray-400" />
            </button>
          </div>

          <div className="overflow-x-auto border-t border-gray-200/75">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#f8faf9] border-b border-gray-200/75 text-xs font-medium text-gray-500">
                  <th className="py-3 px-5 font-medium">Timestamp · PHT</th>
                  <th className="py-3 px-5 font-medium">User</th>
                  <th className="py-3 px-5 font-medium">Action</th>
                  <th className="py-3 px-5 font-medium text-right">Module</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-gray-200/55 text-xs sm:text-[13px]">
                {loading ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-gray-400">
                      Loading system audit logs...
                    </td>
                  </tr>
                ) : paginatedLogs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-gray-400">
                      No audit log entries match the selected filter.
                    </td>
                  </tr>
                ) : (
                  paginatedLogs.map((row, index) => {
                    const isTintedRow = index % 2 === 1;
                    return (
                      <tr
                        key={row.log_id}
                        className={`transition-colors hover:bg-emerald-50/35 ${
                          isTintedRow ? 'bg-[#f4f8f5]/75' : 'bg-white'
                        }`}
                      >
                        <td className="py-3.5 px-5 text-xs text-gray-500 whitespace-nowrap tabular-nums">
                          {row.timestamp_pht}
                        </td>
                        <td className="py-3.5 px-5 font-semibold text-gray-900 whitespace-nowrap">
                          {row.actor_name}
                        </td>
                        <td className="py-3.5 px-5 text-gray-600">
                          {row.action_label}
                        </td>
                        <td className="py-3.5 px-5 text-xs text-gray-400 text-right whitespace-nowrap">
                          {row.module_name}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-5 py-3.5 border-t border-gray-200/75 bg-white text-xs text-gray-400">
            <span className="tabular-nums">
              Showing {rangeStart}–{rangeEnd} of {totalEntries.toLocaleString()}{' '}
              entries{isViewingToday ? ' today' : ''}
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-45"
              >
                <span aria-hidden="true">←</span>
                <span>Previous</span>
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-45"
              >
                <span>Next</span>
                <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>
        </section>

        {/* Bottom Policy Note */}
        <p className="text-xs text-gray-400">
          Records are retained according to campus data-retention policy.
        </p>
      </div>
    </SidebarLayout>
  );
}