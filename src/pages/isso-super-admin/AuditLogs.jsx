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
  Calendar,
  X,
  Lock,
  Activity,
  Layers,
  Clock,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Download,
  FileText,
  Loader2,
  UserCheck,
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

const ROLE_ID_TO_NAME = {
  1: 'Student',
  2: 'Department Officer',
  3: 'Department Adviser',
  4: 'Admin Office Personnel',
  5: 'ISSO System Admin',
};

const ROLE_FILTER_ORDER = [
  'Student',
  'Department Officer',
  'Department Adviser',
  'Admin Office Personnel',
  'ISSO System Admin',
  'System',
];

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
  if (!dateKey) return '';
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

function escapeCsvCell(value) {
  const str =
    value === null || value === undefined
      ? ''
      : String(value).replace(/\r\n|\r|\n/g, ' ');
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function downloadCsvFile(filename, headers, rows) {
  const csvLines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([`\uFEFF${csvLines.join('\r\n')}`], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openPrintableAuditPdf({
  scopeLabel,
  moduleLabel,
  roleLabel,
  generatedBy,
  headers,
  rows,
}) {
  const printWindow = window.open('', '_blank', 'width=1100,height=800');
  if (!printWindow) {
    throw new Error(
      'Pop-up blocked by browser. Please allow pop-ups to export as PDF.'
    );
  }

  const generatedAt = new Date().toLocaleString('en-US', {
    timeZone: PHT_TIMEZONE,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const theadHtml = headers
    .map((h) => `<th>${escapeHtml(h)}</th>`)
    .join('');

  const tbodyHtml = rows
    .map(
      (row) =>
        `<tr>${row
          .map((cell) => `<td>${escapeHtml(cell)}</td>`)
          .join('')}</tr>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>ISSO System Audit Logs</title>
  <style>
    @page {
      size: A4 landscape;
      margin: 14mm;
    }
    *, *::before, *::after {
      box-sizing: border-box;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #111827;
      margin: 0;
      padding: 0;
      font-size: 10px;
      line-height: 1.4;
    }
    .header {
      border-bottom: 2px solid #1D4B2C;
      padding-bottom: 10px;
      margin-bottom: 12px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 16px;
    }
    .eyebrow {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #1D4B2C;
      margin: 0 0 3px 0;
    }
    h1 {
      font-size: 17px;
      margin: 0;
      color: #111827;
    }
    .subtitle {
      margin: 3px 0 0 0;
      color: #4B5563;
      font-size: 10px;
    }
    .meta {
      text-align: right;
      font-size: 9px;
      color: #374151;
    }
    .meta div {
      margin-bottom: 2px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 4px;
    }
    th {
      background: #1D4B2C;
      color: #FFFFFF;
      text-align: left;
      font-size: 8.5px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 6px 8px;
      border: 1px solid #1D4B2C;
    }
    td {
      padding: 6px 8px;
      border: 1px solid #D1D5DB;
      vertical-align: top;
      word-break: break-word;
    }
    tr:nth-child(even) td {
      background: #F9FAFB;
    }
    .footer {
      margin-top: 12px;
      padding-top: 8px;
      border-top: 1px solid #E5E7EB;
      font-size: 8.5px;
      color: #6B7280;
      display: flex;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <p class="eyebrow">Divine Word College of Calapan · Information Systems &amp; Security Office</p>
      <h1>System Audit Logs</h1>
      <p class="subtitle">Date Scope: <strong>${escapeHtml(scopeLabel)}</strong> · Module: <strong>${escapeHtml(moduleLabel)}</strong> · Role: <strong>${escapeHtml(roleLabel)}</strong></p>
    </div>
    <div class="meta">
      <div><strong>Generated (PHT):</strong> ${escapeHtml(generatedAt)}</div>
      <div><strong>Generated By:</strong> ${escapeHtml(generatedBy)}</div>
      <div><strong>Total Entries:</strong> ${rows.length.toLocaleString()}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>${theadHtml}</tr>
    </thead>
    <tbody>
      ${tbodyHtml}
    </tbody>
  </table>

  <div class="footer">
    <span>OmnEvent DWCC · Immutable Audit Trail (UTC+08:00)</span>
    <span>Confidential — For Authorized ISSO Audit Use Only</span>
  </div>

  <script>
    window.onload = function () {
      setTimeout(function () {
        window.focus();
        window.print();
      }, 250);
    };
  </script>
</body>
</html>`;

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
}

async function exportAuditPdf({
  filename,
  scopeLabel,
  moduleLabel,
  roleLabel,
  generatedBy,
  headers,
  rows,
}) {
  try {
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ]);

    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'pt',
      format: 'a4',
    });

    const generatedAt = new Date().toLocaleString('en-US', {
      timeZone: PHT_TIMEZONE,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    doc.setFontSize(8.5);
    doc.setTextColor(29, 75, 44);
    doc.text(
      'DIVINE WORD COLLEGE OF CALAPAN · INFORMATION SYSTEMS & SECURITY OFFICE',
      40,
      34
    );

    doc.setFontSize(15);
    doc.setTextColor(17, 24, 39);
    doc.text('System Audit Logs', 40, 54);

    doc.setFontSize(9.5);
    doc.setTextColor(75, 85, 99);
    doc.text(
      `Date Scope: ${scopeLabel}   |   Module: ${moduleLabel}   |   Role: ${roleLabel}`,
      40,
      70
    );
    doc.text(
      `Generated (PHT): ${generatedAt}   |   By: ${generatedBy}   |   Entries: ${rows.length.toLocaleString()}`,
      40,
      84
    );

    autoTable(doc, {
      startY: 96,
      head: [headers],
      body: rows.map((r) => r.map((c) => (c == null ? '' : String(c)))),
      styles: {
        fontSize: 8,
        cellPadding: 5,
        textColor: [17, 24, 39],
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [29, 75, 44],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
      },
      alternateRowStyles: {
        fillColor: [249, 250, 251],
      },
      margin: { left: 40, right: 40, bottom: 32 },
      didDrawPage: (data) => {
        const pageCount = doc.internal.getNumberOfPages();
        const pageHeight = doc.internal.pageSize.getHeight();
        doc.setFontSize(8);
        doc.setTextColor(107, 114, 128);
        doc.text(
          'OmnEvent DWCC · Immutable Audit Trail (UTC+08:00) — Confidential',
          40,
          pageHeight - 16
        );
        doc.text(
          `Page ${data.pageNumber} of ${pageCount}`,
          doc.internal.pageSize.getWidth() - 40,
          pageHeight - 16,
          { align: 'right' }
        );
      },
    });

    doc.save(filename);
    return { mode: 'download' };
  } catch {
    openPrintableAuditPdf({
      scopeLabel,
      moduleLabel,
      roleLabel,
      generatedBy,
      headers,
      rows,
    });
    return { mode: 'print' };
  }
}

function resolveRoleName(row = {}, rawAction = '', actorName = 'System') {
  const roleId = Number(row.role_id ?? row.actor_role_id);
  if (ROLE_ID_TO_NAME[roleId]) {
    return ROLE_ID_TO_NAME[roleId];
  }

  const explicitRole = String(
    row.role_name ?? row.actor_role ?? row.role ?? ''
  ).trim();
  if (explicitRole) {
    const matched = Object.values(ROLE_ID_TO_NAME).find(
      (name) => name.toLowerCase() === explicitRole.toLowerCase()
    );
    return matched || explicitRole;
  }

  const code = String(rawAction || '')
    .split('|')[0]
    .trim()
    .toUpperCase();

  if (code.startsWith('ISSO_')) return 'ISSO System Admin';
  if (
    code.startsWith('EVENT_PUBLISHED') ||
    code.startsWith('EVENT_PROPOSAL_') ||
    code.startsWith('EVENT_REJECTED') ||
    code.startsWith('EVENT_CANCELLED') ||
    code.startsWith('FACILITY_')
  ) {
    return 'Admin Office Personnel';
  }
  if (
    code.startsWith('EVENT_REQUEST_') ||
    code.startsWith('EVENT_DRAFT_') ||
    code.startsWith('MASTERLIST_') ||
    code.startsWith('EVALUATIONS_')
  ) {
    return 'Department Officer';
  }
  if (!row.user_id || actorName === 'System') return 'System';
  return 'Student';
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

  if (code === 'ISSO_ACCOUNT_UPDATED' || code === 'ISSO_ACCOUNT_PASSWORD_RESET') {
    return {
      actionLabel:
        code === 'ISSO_ACCOUNT_PASSWORD_RESET'
          ? `Reset account password${detailStr(arg1, arg2)}`
          : `Updated account role${detailStr(arg1, arg2)}`,
      moduleName: 'Account Management',
    };
  }

  if (code === 'ISSO_ACCOUNT_CLOSED' || code === 'ACCOUNT_CLOSED') {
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

  if (code.startsWith('SIGNUP_OTP_') || code.startsWith('ACTIVATION_OTP_')) {
    return {
      actionLabel: `${cleaned.replace(/\|/g, ' · ')}`,
      moduleName: 'Account Verification',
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
  const [exportingFormat, setExportingFormat] = useState(null);
  const [banner, setBanner] = useState(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRole, setSelectedRole] = useState('all');
  const [selectedModule, setSelectedModule] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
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
      const res = await callProxy('getIssoAuditLogs', { limit: 1000 });
      const data = res?.data || res || {};
      if (seq !== fetchSeqRef.current) return;

      const rawList = Array.isArray(data?.logs) ? data.logs : [];
      const formatted = rawList.map((row, idx) => {
        const actorName = row.actor_name || 'System';
        const rawAction = row.action_performed || '';
        const parsed = parseAuditAction(rawAction, actorName);
        const roleName = resolveRoleName(row, rawAction, actorName);
        return {
          log_id: row.log_id ?? `log-${idx}`,
          user_id: row.user_id ?? null,
          actor_name: actorName,
          actor_dwcc_id: row.actor_dwcc_id || '',
          role_name: roleName,
          raw_action: rawAction,
          action_label: parsed.actionLabel,
          module_name: parsed.moduleName,
          ip_address: row.ip_address || '',
          logged_at: row.logged_at,
          timestamp_pht: formatPhtTimestamp(row.logged_at),
          date_key_pht: getPhtDateKey(row.logged_at),
        };
      });

      setLogs(formatted);
      setLastUpdatedAt(new Date());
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

  const roleOptions = useMemo(() => {
    const present = new Set(logs.map((item) => item.role_name).filter(Boolean));
    const ordered = ROLE_FILTER_ORDER.filter((r) => present.has(r));
    const extras = Array.from(present)
      .filter((r) => !ROLE_FILTER_ORDER.includes(r))
      .sort((a, b) => a.localeCompare(b));
    return [...ordered, ...extras];
  }, [logs]);

  const moduleOptions = useMemo(() => {
    return Array.from(
      new Set(logs.map((item) => item.module_name).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));
  }, [logs]);

  const moduleCount = moduleOptions.length;

  const todayLogsCount = useMemo(() => {
    if (!todayPhtKey) return 0;
    return logs.filter((item) => item.date_key_pht === todayPhtKey).length;
  }, [logs, todayPhtKey]);

  const effectiveFrom =
    dateFrom && dateTo && dateFrom > dateTo ? dateTo : dateFrom;
  const effectiveTo =
    dateFrom && dateTo && dateFrom > dateTo ? dateFrom : dateTo;

  const filteredLogs = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    const matched = logs.filter((entry) => {
      if (selectedRole !== 'all' && entry.role_name !== selectedRole) {
        return false;
      }

      if (selectedModule !== 'all' && entry.module_name !== selectedModule) {
        return false;
      }

      if (
        effectiveFrom &&
        (!entry.date_key_pht || entry.date_key_pht < effectiveFrom)
      ) {
        return false;
      }

      if (
        effectiveTo &&
        (!entry.date_key_pht || entry.date_key_pht > effectiveTo)
      ) {
        return false;
      }

      if (!query) return true;

      const searchable = [
        entry.timestamp_pht,
        entry.actor_name,
        entry.actor_dwcc_id,
        entry.role_name,
        entry.raw_action,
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
  }, [
    logs,
    searchQuery,
    selectedRole,
    selectedModule,
    effectiveFrom,
    effectiveTo,
    sortOrder,
  ]);

  const totalEntries = filteredLogs.length;
  const totalPages = Math.max(1, Math.ceil(totalEntries / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedLogs = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredLogs.slice(start, start + PAGE_SIZE);
  }, [filteredLogs, safePage]);

  const hasDateRange = Boolean(effectiveFrom || effectiveTo);
  const isSingleDayToday = Boolean(
    todayPhtKey && effectiveFrom === todayPhtKey && effectiveTo === todayPhtKey
  );

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    selectedRole !== 'all' ||
    selectedModule !== 'all' ||
    hasDateRange;

  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedRole('all');
    setSelectedModule('all');
    setDateFrom('');
    setDateTo('');
    setCurrentPage(1);
  };

  const headingTitle = isSingleDayToday
    ? "Today's activity"
    : !hasDateRange
      ? 'All system activity'
      : effectiveFrom && effectiveTo
        ? effectiveFrom === effectiveTo
          ? `Activity · ${formatPhtDateLabel(effectiveFrom)}`
          : `Activity · ${formatPhtDateLabel(effectiveFrom)} – ${formatPhtDateLabel(effectiveTo)}`
        : effectiveFrom
          ? `Activity · From ${formatPhtDateLabel(effectiveFrom)}`
          : `Activity · Up to ${formatPhtDateLabel(effectiveTo)}`;

  const activeScopeLabel = !hasDateRange
    ? 'All Recorded Dates'
    : effectiveFrom && effectiveTo
      ? effectiveFrom === effectiveTo
        ? formatPhtDateLabel(effectiveFrom)
        : `${formatPhtDateLabel(effectiveFrom)} – ${formatPhtDateLabel(effectiveTo)}`
      : effectiveFrom
        ? `From ${formatPhtDateLabel(effectiveFrom)}`
        : `Up to ${formatPhtDateLabel(effectiveTo)}`;

  const buildExportTableData = () => {
    const headers = [
      'Timestamp (PHT)',
      'User',
      'Role',
      'DWCC ID',
      'Action',
      'Module',
    ];
    const rows = filteredLogs.map((r) => [
      r.timestamp_pht,
      r.actor_name,
      r.role_name,
      r.actor_dwcc_id || '—',
      r.action_label,
      r.module_name,
    ]);
    return { headers, rows };
  };

  const buildFileStamp = () => {
    const base = new Date().toISOString().slice(0, 10);
    const modPart =
      selectedModule === 'all'
        ? 'all-modules'
        : selectedModule.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const rolePart =
      selectedRole === 'all'
        ? ''
        : `_${selectedRole.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const rangePart =
      effectiveFrom || effectiveTo
        ? `_${effectiveFrom || 'start'}_to_${effectiveTo || 'end'}`
        : '';
    return `${modPart}${rolePart}${rangePart}_${base}`;
  };

  const handleExportCsv = async () => {
    if (exportingFormat || filteredLogs.length === 0) return;
    setExportingFormat('CSV');
    setBanner(null);

    try {
      const { headers, rows } = buildExportTableData();
      const filename = `ISSO_Audit_Logs_${buildFileStamp()}.csv`;
      downloadCsvFile(filename, headers, rows);

      await callProxy('exportIssoRetentionArchive', {
        tab: 'audit_logs',
        tables: ['audit_logs'],
        format: 'CSV',
        record_count: filteredLogs.length,
        module: selectedModule,
        role: selectedRole,
        date_from: effectiveFrom || null,
        date_to: effectiveTo || null,
      });

      setBanner({
        type: 'success',
        text: `Downloaded CSV with ${filteredLogs.length.toLocaleString()} filtered audit log entry(ies).`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: `CSV export failed: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleExportPdf = async () => {
    if (exportingFormat || filteredLogs.length === 0) return;
    setExportingFormat('PDF');
    setBanner(null);

    try {
      const { headers, rows } = buildExportTableData();
      const filename = `ISSO_Audit_Logs_${buildFileStamp()}.pdf`;
      const result = await exportAuditPdf({
        filename,
        scopeLabel: activeScopeLabel,
        moduleLabel: selectedModule === 'all' ? 'All Modules' : selectedModule,
        roleLabel: selectedRole === 'all' ? 'All Roles' : selectedRole,
        generatedBy: profile?.fullname || profile?.email || 'ISSO System Admin',
        headers,
        rows,
      });

      await callProxy('exportIssoRetentionArchive', {
        tab: 'audit_logs',
        tables: ['audit_logs'],
        format: 'PDF',
        record_count: filteredLogs.length,
        module: selectedModule,
        role: selectedRole,
        date_from: effectiveFrom || null,
        date_to: effectiveTo || null,
      });

      setBanner({
        type: 'success',
        text:
          result?.mode === 'download'
            ? `Downloaded PDF with ${filteredLogs.length.toLocaleString()} filtered audit log entry(ies).`
            : `Prepared PDF report for ${filteredLogs.length.toLocaleString()} filtered audit log entry(ies) (choose "Save as PDF" in the print dialog).`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: `PDF export failed: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const syncedTimestampText = useMemo(() => {
    if (!lastUpdatedAt) return 'Syncing...';
    return lastUpdatedAt.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [lastUpdatedAt]);

  const rangeStart = totalEntries === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PAGE_SIZE, totalEntries);

  return (
    <SidebarLayout
      portalLabel="ISSO WORKSPACE"
      sectionLabel="ADMINISTRATION"
      navItems={ISSO_NAV_ITEMS}
      headerTitle="System Audit Logs"
      headerSubtitle="Immutable administrative actions and system activity"
      footerTagline="DWCC · Information Systems & Security Office"
    >
      <div className="space-y-6">
        {/* INSTITUTIONAL BANNER HEADER */}
        <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE8E0] pb-4">
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                DIVINE WORD COLLEGE OF CALAPAN · ISSO WORKSPACE
              </p>
              <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 mt-1">
                System Audit Logs
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                A read-only record of administrative, security, and campus portal activity stamped in Philippine Standard Time.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleManualSync}
                disabled={refreshing || loading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] text-xs font-semibold text-gray-700 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    refreshing || loading ? 'animate-spin' : ''
                  }`}
                />
                <span>{refreshing ? 'Syncing...' : 'Sync Logs'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 text-xs">
            <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  Active Audit Window
                </p>
                <p className="font-bold text-gray-900 mt-0.5 tabular-nums">
                  {activeScopeLabel}
                  {selectedModule !== 'all' ? ` · ${selectedModule}` : ''}
                  {selectedRole !== 'all' ? ` · ${selectedRole}` : ''}
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums">
                <Lock className="w-3 h-3" />
                Immutable Trail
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

        {/* 4-CARD KPI SUMMARY STRIP */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Recorded audit entries
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : logs.length.toLocaleString()}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1 tabular-nums">
                {totalEntries.toLocaleString()} matching active filter
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4" />
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              if (!todayPhtKey) return;
              if (isSingleDayToday) {
                setDateFrom('');
                setDateTo('');
              } else {
                setDateFrom(todayPhtKey);
                setDateTo(todayPhtKey);
              }
              setCurrentPage(1);
            }}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#C5D9CE] transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Today&apos;s activity
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-[#1D4B2C] mt-1.5 tabular-nums">
                {loading ? '—' : todayLogsCount.toLocaleString()}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                {isSingleDayToday
                  ? 'Showing today · Click to clear'
                  : 'Click to filter today’s entries'}
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4" />
            </div>
          </button>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Distinct roles
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : roleOptions.length.toLocaleString()}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Students, officers, advisers &amp; admins
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <UserCheck className="w-4 h-4" />
            </div>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Monitored modules
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : moduleCount.toLocaleString()}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1">
                5-year retention compliance
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4" />
            </div>
          </div>
        </section>

        {/* Feedback Banner */}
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

        {/* Filters Card */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12 items-end">
            <div className="md:col-span-4">
              <label
                htmlFor="audit-search"
                className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-1.5"
              >
                Search Audit Logs
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  id="audit-search"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="Search action, module, role, or actor"
                  className="w-full rounded-xl border border-gray-200 bg-white py-2.5 pl-10 pr-3.5 text-xs text-gray-900 placeholder:text-gray-400 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
                />
              </div>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="audit-role"
                className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-1.5"
              >
                Role
              </label>
              <select
                id="audit-role"
                value={selectedRole}
                onChange={(e) => {
                  setSelectedRole(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-xs font-medium text-gray-900 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
              >
                <option value="all">All roles</option>
                {roleOptions.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="audit-module"
                className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-1.5"
              >
                Module
              </label>
              <select
                id="audit-module"
                value={selectedModule}
                onChange={(e) => {
                  setSelectedModule(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-xs font-medium text-gray-900 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
              >
                <option value="all">All modules</option>
                {moduleOptions.map((mod) => (
                  <option key={mod} value={mod}>
                    {mod}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-4">
              <div className="flex items-center justify-between mb-1.5">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                  <Calendar className="h-3.5 w-3.5 text-[#1D4B2C]" />
                  <span>Date Range</span>
                </span>
                {(dateFrom || dateTo) && (
                  <button
                    type="button"
                    onClick={() => {
                      setDateFrom('');
                      setDateTo('');
                      setCurrentPage(1);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D4B2C] hover:underline cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                    <span>Clear dates</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="audit-date-from" className="sr-only">
                    From date
                  </label>
                  <input
                    id="audit-date-from"
                    type="date"
                    value={dateFrom}
                    max={dateTo || undefined}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      setCurrentPage(1);
                    }}
                    aria-label="From date"
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs text-gray-800 focus:border-[#1D4B2C] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="audit-date-to" className="sr-only">
                    To date
                  </label>
                  <input
                    id="audit-date-to"
                    type="date"
                    value={dateTo}
                    min={dateFrom || undefined}
                    onChange={(e) => {
                      setDateTo(e.target.value);
                      setCurrentPage(1);
                    }}
                    aria-label="To date"
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs text-gray-800 focus:border-[#1D4B2C] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Activity Table Card with Visible Export Controls */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <ShieldAlert className="w-4 h-4 text-[#1D4B2C]" />
                <h2 className="text-base font-bold text-gray-900">
                  {headingTitle}
                </h2>
                {!loading && (
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums">
                    {totalEntries.toLocaleString()}{' '}
                    {totalEntries === 1 ? 'entry' : 'entries'}
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Chronological security ledger stamped in Philippine Standard Time (UTC+08:00)
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-600 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset filters</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'));
                  setCurrentPage(1);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] transition cursor-pointer"
              >
                <span>
                  {sortOrder === 'desc' ? 'Newest first' : 'Oldest first'}
                </span>
                <ArrowUpDown className="h-3.5 w-3.5 text-gray-400" />
              </button>

              <div className="h-5 w-px bg-gray-200 hidden sm:block mx-0.5" />

              <button
                type="button"
                onClick={handleExportCsv}
                disabled={
                  loading || totalEntries === 0 || Boolean(exportingFormat)
                }
                title={`Export ${totalEntries.toLocaleString()} filtered log(s) to CSV`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#1D4B2C]/35 bg-[#F2F7F4] hover:bg-[#E1EFE6] text-[#1D4B2C] text-xs font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                {exportingFormat === 'CSV' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {exportingFormat === 'CSV' ? 'Exporting...' : 'Export CSV'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleExportPdf}
                disabled={
                  loading || totalEntries === 0 || Boolean(exportingFormat)
                }
                title={`Export ${totalEntries.toLocaleString()} filtered log(s) as PDF`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#163B22] text-white text-xs font-semibold transition-colors shadow-2xs disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                {exportingFormat === 'PDF' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileText className="w-3.5 h-3.5" />
                )}
                <span>
                  {exportingFormat === 'PDF' ? 'Exporting...' : 'Export PDF'}
                </span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#EEF5F0] border-b border-[#D5E4DA] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                  <th className="py-3.5 px-4">Timestamp</th>
                  <th className="py-3.5 px-3.5">User</th>
                  <th className="py-3.5 px-3.5">Role</th>
                  <th className="py-3.5 px-3.5">Action</th>
                  <th className="py-3.5 px-4 text-right">Module</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-gray-100 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-gray-400">
                      Loading system audit logs...
                    </td>
                  </tr>
                ) : paginatedLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-gray-400">
                      No audit log entries match the selected filter.
                    </td>
                  </tr>
                ) : (
                  paginatedLogs.map((row, index) => (
                    <tr
                      key={row.log_id}
                      className={`transition-colors hover:bg-[#F2F7F4]/80 ${
                        index % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                      }`}
                    >
                      <td className="py-3.5 px-4 text-xs text-gray-600 font-mono whitespace-nowrap tabular-nums">
                        {row.timestamp_pht}
                      </td>
                      <td className="py-3.5 px-3.5 font-bold text-gray-900 whitespace-nowrap">
                        {row.actor_name}
                      </td>
                      <td className="py-3.5 px-3.5 text-gray-700 font-medium whitespace-nowrap">
                        {row.role_name}
                      </td>
                      <td className="py-3.5 px-3.5 text-gray-700">
                        {row.action_label}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <span className="inline-flex items-center rounded-full border border-[#C5D9CE] bg-[#E1EFE6] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#1D4B2C]">
                          {row.module_name}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1 text-xs text-gray-400">
            <span className="tabular-nums">
              Showing {rangeStart}–{rangeEnd} of {totalEntries.toLocaleString()}{' '}
              entries{isSingleDayToday ? ' today' : ''}
            </span>

            <div className="flex items-center gap-2 self-end sm:self-auto">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-45 cursor-pointer"
              >
                <span aria-hidden="true">←</span>
                <span>Previous</span>
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-45 cursor-pointer"
              >
                <span>Next</span>
                <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>

          {/* Bottom Immutability & Retention Guidance Strip */}
          <div className="px-4 py-3 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-[#1D4B2C]">
            <div className="flex items-center gap-2.5">
              <Lock className="w-4 h-4 shrink-0" />
              <span>
                <strong className="font-bold">
                  Immutable Audit Trail &amp; Retention:
                </strong>{' '}
                Audit log entries cannot be edited or deleted and are retained
                according to the 5-year campus data-retention policy.
              </span>
            </div>
            <span className="text-[11px] font-medium text-[#1D4B2C]/80 shrink-0">
              Philippine Standard Time (UTC+08:00)
            </span>
          </div>
        </section>
      </div>
    </SidebarLayout>
  );
}