import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutGrid,
  Users,
  Database,
  ShieldAlert,
  Download,
  FileText,
  RefreshCw,
  X,
  Loader2,
  ShieldCheck,
  Clock,
  Trash2,
  Lock,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const ISSO_NAV_ITEMS = [
  { label: 'Overview', to: '/isso/overview', icon: LayoutGrid },
  { label: 'Account Management', to: '/isso/accounts', icon: Users },
  { label: '5-Yr Data Retention', to: '/isso/retention', icon: Database },
  { label: 'Audit Logs', to: '/isso/audit-logs', icon: ShieldAlert },
];

const PAGE_SIZE = 8;

const TAB_CONFIG = [
  {
    key: 'events',
    label: 'Events & Registrations',
    singular: 'event / registration record',
    plural: 'event & registration records',
    idCol: 'Event / Reg / Clearance ID',
    nameCol: 'Event / Registration / Clearance',
    relatedTables: ['events', 'facility_clearances', 'event_registrations'],
    description:
      'Event proposals, facility_clearance records, and linked event_registrations older than 5 years. Purging expired events automatically deletes their associated event registrations.',
  },
  {
    key: 'attendance',
    label: 'Attendance Logs',
    singular: 'attendance record',
    plural: 'attendance records',
    idCol: 'Attendance ID',
    nameCol: 'Attendee Name',
    relatedTables: ['attendance_logs'],
    description:
      'Check-in logs older than 5 years, held automatically if the attendee still has an active account.',
  },
  {
    key: 'evaluations',
    label: 'Evaluations',
    singular: 'evaluation record',
    plural: 'evaluation records',
    idCol: 'Record ID',
    nameCol: 'Evaluation / Question / Template',
    relatedTables: [
      'evaluation_responses',
      'evaluation_questions',
      'evaluation_templates',
    ],
    description:
      'Evaluation responses, questions, and evaluation templates older than 5 years, protected when tied to active accounts or active events.',
  },
  {
    key: 'certificates',
    label: 'Issued Certificates',
    singular: 'certificate',
    plural: 'certificates',
    idCol: 'Certificate ID',
    nameCol: 'Recipient Name',
    relatedTables: ['issued_certificates'],
    description:
      'Generated participation certificates older than 5 years, held if the recipient account remains active.',
  },
  {
    key: 'accounts',
    label: 'Accounts',
    singular: 'account',
    plural: 'accounts',
    idCol: 'Account / DWCC ID',
    nameCol: 'Account Holder',
    relatedTables: ['users'],
    description:
      'User accounts older than 5 years. Active accounts are protected from purge; inactive or archived accounts past 5 years are eligible.',
  },
  {
    key: 'masterlist',
    label: 'Masterlist',
    singular: 'masterlist batch',
    plural: 'masterlist batches',
    idCol: 'Masterlist ID',
    nameCol: 'Masterlist File / Term',
    relatedTables: ['masterlists'],
    description:
      'Uploaded department masterlist batches older than 5 years, excluding currently active semester rosters.',
  },
  {
    key: 'masterlist_entries',
    label: 'Masterlist Entries',
    singular: 'masterlist entry',
    plural: 'masterlist entries',
    idCol: 'Entry ID',
    nameCol: 'Student Roster Entry',
    relatedTables: ['masterlist_entries'],
    description:
      'Individual masterlist_entries older than 5 years, held when linked to an Active user account or an active masterlist batch.',
  },
];

const EMPTY_DATASETS = {
  events: [],
  attendance: [],
  evaluations: [],
  certificates: [],
  accounts: [],
  masterlist: [],
  masterlist_entries: [],
};

const EMPTY_COUNTS = {
  events: 0,
  attendance: 0,
  evaluations: 0,
  certificates: 0,
  accounts: 0,
  masterlist: 0,
  masterlist_entries: 0,
};

function formatShortDate(isoString) {
  if (!isoString) return 'Date N/A';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return 'Date N/A';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
  });
}

function formatCutoffDate(isoString) {
  if (!isoString) return 'Dec 4, 2021';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return 'Dec 4, 2021';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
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

function openPrintableRetentionPdf({
  tabLabel,
  cutoffLabel,
  generatedBy,
  headers,
  rows,
  purgeableCount,
  restrictedCount,
}) {
  const printWindow = window.open('', '_blank', 'width=1100,height=800');
  if (!printWindow) {
    throw new Error(
      'Pop-up blocked by browser. Please allow pop-ups to export as PDF.'
    );
  }

  const generatedAt = new Date().toLocaleString('en-US', {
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
  <title>ISSO 5-Year Data Retention Report — ${escapeHtml(tabLabel)}</title>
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
      font-size: 10.5px;
      line-height: 1.4;
    }
    .header {
      border-bottom: 2px solid #1D4B2C;
      padding-bottom: 10px;
      margin-bottom: 14px;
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
      font-size: 18px;
      margin: 0;
      color: #111827;
    }
    .subtitle {
      margin: 3px 0 0 0;
      color: #4B5563;
      font-size: 10.5px;
    }
    .meta {
      text-align: right;
      font-size: 9.5px;
      color: #374151;
    }
    .meta div {
      margin-bottom: 2px;
    }
    .summary {
      display: flex;
      gap: 12px;
      margin-bottom: 12px;
    }
    .pill {
      background: #F2F7F4;
      border: 1px solid #C5D9CE;
      border-radius: 6px;
      padding: 6px 10px;
      font-size: 10px;
    }
    .pill strong {
      color: #1D4B2C;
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
      font-size: 9px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 7px 8px;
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
      margin-top: 14px;
      padding-top: 8px;
      border-top: 1px solid #E5E7EB;
      font-size: 9px;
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
      <h1>5-Year Data Retention Archive — ${escapeHtml(tabLabel)}</h1>
      <p class="subtitle">Retention Cutoff Date: Records dated before <strong>${escapeHtml(cutoffLabel)}</strong></p>
    </div>
    <div class="meta">
      <div><strong>Generated At:</strong> ${escapeHtml(generatedAt)}</div>
      <div><strong>Generated By:</strong> ${escapeHtml(generatedBy)}</div>
      <div><strong>Total Exported:</strong> ${rows.length.toLocaleString()} record(s)</div>
    </div>
  </div>

  <div class="summary">
    <div class="pill"><strong>Eligible to Purge (&gt;5 yrs):</strong> ${purgeableCount.toLocaleString()}</div>
    <div class="pill"><strong>Protected / Restricted:</strong> ${restrictedCount.toLocaleString()}</div>
    <div class="pill"><strong>Compliance Standard:</strong> Data Privacy Act of 2012 (RA 10173)</div>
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
    <span>OmnEvent DWCC · Institutional Governance &amp; Retention Report</span>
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

async function exportRetentionPdf({
  filename,
  tabLabel,
  cutoffLabel,
  generatedBy,
  headers,
  rows,
  purgeableCount,
  restrictedCount,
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
    doc.text(`5-Year Data Retention Archive — ${tabLabel}`, 40, 54);

    doc.setFontSize(9.5);
    doc.setTextColor(75, 85, 99);
    doc.text(
      `Cutoff Date: Before ${cutoffLabel}   |   Generated: ${generatedAt}   |   By: ${generatedBy}`,
      40,
      70
    );
    doc.text(
      `Exported: ${rows.length.toLocaleString()} record(s)   |   Eligible to Purge (>5 yrs): ${purgeableCount.toLocaleString()}   |   Protected/Restricted: ${restrictedCount.toLocaleString()}`,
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
          'OmnEvent DWCC · Data Privacy Act of 2012 (RA 10173) — Confidential',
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
    openPrintableRetentionPdf({
      tabLabel,
      cutoffLabel,
      generatedBy,
      headers,
      rows,
      purgeableCount,
      restrictedCount,
    });
    return { mode: 'print' };
  }
}

// Evaluates whether a >5-year-old record is restricted from purge due to active account,
// active masterlist/template, or active event / facility_clearance lifecycle.
function evaluateRecordPurgeRestriction(rec, tabKey) {
  if (!rec?.is_expired) {
    return { restricted: false, reason: '' };
  }

  if (rec.purge_restricted === true || rec.is_restricted === true) {
    return {
      restricted: true,
      reason: rec.restriction_reason || 'Restricted by retention policy',
    };
  }

  const accountStatus = String(
    rec.user_account_status ?? rec.account_status ?? ''
  )
    .trim()
    .toLowerCase();

  if (tabKey === 'accounts' && accountStatus === 'active') {
    return {
      restricted: true,
      reason: 'Account status is Active',
    };
  }

  if (
    !['events', 'accounts', 'masterlist'].includes(tabKey) &&
    accountStatus === 'active' &&
    rec.allow_active_account_purge !== true
  ) {
    return {
      restricted: true,
      reason: 'User account is Active',
    };
  }

  if (tabKey === 'masterlist' && rec.is_active === true) {
    return {
      restricted: true,
      reason: 'Masterlist batch is Active',
    };
  }

  if (
    tabKey === 'masterlist_entries' &&
    (rec.masterlist_is_active === true || accountStatus === 'active')
  ) {
    return {
      restricted: true,
      reason:
        accountStatus === 'active'
          ? 'Linked user account is Active'
          : 'Parent masterlist is Active',
    };
  }

  if (tabKey === 'evaluations' && rec.is_active === true) {
    return {
      restricted: true,
      reason: 'Evaluation template/question is Active',
    };
  }

  if (tabKey === 'events') {
    const eventOrClearanceStatus = String(
      rec.event_status ??
        rec.approval_status ??
        rec.clearance_status ??
        rec.status ??
        ''
    )
      .trim()
      .toLowerCase();

    if (
      [
        'pending',
        'pending queue',
        'pending review',
        'approved',
        'published',
        'active',
      ].includes(eventOrClearanceStatus)
    ) {
      return {
        restricted: true,
        reason: `Record is ${
          rec.clearance_status ||
          rec.event_status ||
          rec.approval_status ||
          'Active'
        }`,
      };
    }

    if (
      rec.source_table === 'event_registrations' &&
      accountStatus === 'active' &&
      rec.allow_active_account_purge !== true
    ) {
      return {
        restricted: true,
        reason: 'User account is Active',
      };
    }
  }

  return { restricted: false, reason: '' };
}

export default function Retention() {
  const { profile } = useAuth();

  const [activeTab, setActiveTab] = useState('events');
  const [datasets, setDatasets] = useState(EMPTY_DATASETS);
  const [counts, setCounts] = useState(EMPTY_COUNTS);
  const [cutoffDate, setCutoffDate] = useState('');
  const [calculatedAt, setCalculatedAt] = useState('');
  const [expiringSoonTotal, setExpiringSoonTotal] = useState(0);

  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [restrictionFilter, setRestrictionFilter] = useState('ALL');
  const [currentPage, setCurrentPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exportingFormat, setExportingFormat] = useState(null);
  const [purging, setPurging] = useState(false);
  const [exportedTabs, setExportedTabs] = useState(() => new Set());
  const [purgeModalOpen, setPurgeModalOpen] = useState(false);
  const [purgeConfirmText, setPurgeConfirmText] = useState('');
  const [banner, setBanner] = useState(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [notifRefreshKey, setNotifRefreshKey] = useState(0);

  const hasLoadedOnceRef = useRef(false);
  const fetchSeqRef = useRef(0);

  const fetchRetentionData = useCallback(
    async (isManualRefresh = false) => {
      const userId = profile?.user_id;
      if (!userId) return;

      const seq = ++fetchSeqRef.current;
      if (isManualRefresh) {
        setRefreshing(true);
      } else if (!hasLoadedOnceRef.current) {
        setLoading(true);
      }

      try {
        const rawRes = await callProxy('getIssoRetentionData');
        const data = rawRes?.data || rawRes || {};
        if (seq !== fetchSeqRef.current) return;

        const ds = data?.datasets || {};

        const rawEvents = Array.isArray(ds.events) ? ds.events : [];
        const rawRegistrations = Array.isArray(ds.registrations)
          ? ds.registrations
          : [];
        const seenEventKeys = new Set(
          rawEvents.map(
            (r) => r.record_key || `${r.source_table || 'events'}:${r.id}`
          )
        );
        const mergedEventsAndRegs = [...rawEvents];
        for (const reg of rawRegistrations) {
          const key =
            reg.record_key ||
            `${reg.source_table || 'event_registrations'}:${reg.id}`;
          if (!seenEventKeys.has(key)) {
            seenEventKeys.add(key);
            mergedEventsAndRegs.push({
              ...reg,
              source_table: reg.source_table || 'event_registrations',
            });
          }
        }
        mergedEventsAndRegs.sort(
          (a, b) => new Date(b.record_date || 0) - new Date(a.record_date || 0)
        );

        const masterlistRows = Array.isArray(ds.masterlist)
          ? ds.masterlist
          : Array.isArray(ds.masterlists)
            ? ds.masterlists
            : [];
        const masterlistEntryRows = Array.isArray(ds.masterlist_entries)
          ? ds.masterlist_entries
          : Array.isArray(ds.masterlist_names)
            ? ds.masterlist_names
            : [];
        const accountRows = Array.isArray(ds.accounts)
          ? ds.accounts
          : Array.isArray(ds.users)
            ? ds.users
            : [];

        setDatasets({
          events: mergedEventsAndRegs,
          attendance: Array.isArray(ds.attendance) ? ds.attendance : [],
          evaluations: Array.isArray(ds.evaluations) ? ds.evaluations : [],
          certificates: Array.isArray(ds.certificates) ? ds.certificates : [],
          accounts: accountRows,
          masterlist: masterlistRows,
          masterlist_entries: masterlistEntryRows,
        });

        const c = data?.counts || {};
        setCounts({
          events: mergedEventsAndRegs.length,
          attendance: Number(
            c.attendance ??
              (Array.isArray(ds.attendance) ? ds.attendance.length : 0)
          ),
          evaluations: Number(
            c.evaluations ??
              (Array.isArray(ds.evaluations) ? ds.evaluations.length : 0)
          ),
          certificates: Number(
            c.certificates ??
              (Array.isArray(ds.certificates) ? ds.certificates.length : 0)
          ),
          accounts: Number(c.accounts ?? c.users ?? accountRows.length),
          masterlist: Number(
            c.masterlist ?? c.masterlists ?? masterlistRows.length
          ),
          masterlist_entries: Number(
            c.masterlist_entries ??
              c.masterlist_names ??
              masterlistEntryRows.length
          ),
        });

        setCutoffDate(data?.cutoff_date || '');
        setCalculatedAt(data?.calculated_at || '');
        setExpiringSoonTotal(Number(data?.expiring_soon_total ?? 0));
        setLastUpdatedAt(new Date());
        hasLoadedOnceRef.current = true;
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        setBanner({
          type: 'error',
          text: `Failed to load retention records: ${
            err?.message || 'Unknown error'
          }`,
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

  useEffect(() => {
    fetchRetentionData(false);
  }, [fetchRetentionData]);

  const currentTabMeta = useMemo(
    () => TAB_CONFIG.find((t) => t.key === activeTab) || TAB_CONFIG[0],
    [activeTab]
  );

  const currentRecords = useMemo(() => {
    const rawList = datasets[activeTab] || [];
    return rawList.map((rec) => {
      const check = evaluateRecordPurgeRestriction(rec, activeTab);
      const isPurgeEligible = Boolean(rec.is_expired) && !check.restricted;
      return {
        ...rec,
        is_purge_restricted: check.restricted,
        restriction_reason: check.reason,
        is_purge_eligible: isPurgeEligible,
      };
    });
  }, [datasets, activeTab]);

  const categoryOptions = useMemo(() => {
    const set = new Set();
    currentRecords.forEach((r) => {
      if (r.category) set.add(r.category);
    });
    return Array.from(set);
  }, [currentRecords]);

  const filteredRecords = useMemo(() => {
    return currentRecords.filter((rec) => {
      if (categoryFilter !== 'ALL' && rec.category !== categoryFilter) {
        return false;
      }

      if (restrictionFilter === 'PURGEABLE' && !rec.is_purge_eligible) {
        return false;
      }
      if (restrictionFilter === 'RESTRICTED' && !rec.is_purge_restricted) {
        return false;
      }

      return true;
    });
  }, [currentRecords, categoryFilter, restrictionFilter]);

  const expiredInTabCount = useMemo(
    () => currentRecords.filter((r) => r.is_expired).length,
    [currentRecords]
  );

  const purgeableInTabCount = useMemo(
    () => currentRecords.filter((r) => r.is_purge_eligible).length,
    [currentRecords]
  );

  const restrictedExpiredCount = useMemo(
    () =>
      currentRecords.filter((r) => r.is_expired && r.is_purge_restricted)
        .length,
    [currentRecords]
  );

  const totalAllDatasets = useMemo(
    () => Object.values(counts).reduce((sum, n) => sum + Number(n || 0), 0),
    [counts]
  );

  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedRecords = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredRecords.slice(start, start + PAGE_SIZE);
  }, [filteredRecords, safePage]);

  const rangeStart =
    filteredRecords.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PAGE_SIZE, filteredRecords.length);

  const hasActiveFilters =
    categoryFilter !== 'ALL' || restrictionFilter !== 'ALL';
  const isPurgeConfirmed = purgeConfirmText === 'PURGE';
  const hasExportedCurrentTab = exportedTabs.has(activeTab);
  const cutoffLabel = formatCutoffDate(cutoffDate);
  const exportableCount =
    filteredRecords.length > 0 ? filteredRecords.length : currentRecords.length;

  const resetFilters = () => {
    setCategoryFilter('ALL');
    setRestrictionFilter('ALL');
    setCurrentPage(1);
  };

  const openPurgeModal = () => {
    if (purgeableInTabCount === 0 || purging) return;
    setPurgeConfirmText('');
    setPurgeModalOpen(true);
  };

  const closePurgeModal = () => {
    if (purging) return;
    setPurgeModalOpen(false);
    setPurgeConfirmText('');
  };

  const buildExportTableData = () => {
    const rowsToExport =
      filteredRecords.length > 0 || hasActiveFilters
        ? filteredRecords
        : currentRecords;

    const headers = [
      currentTabMeta.nameCol,
      currentTabMeta.idCol,
      'Category',
      'Record Date',
      'Record Age',
      'Retention Status',
      'Purge Status',
      'Restriction Note',
    ];

    const rows = rowsToExport.map((r) => [
      r.title,
      r.id,
      r.category || 'General',
      formatShortDate(r.record_date),
      r.age_label,
      r.retention_status,
      r.is_purge_eligible
        ? 'Eligible to Purge (>5 yrs)'
        : r.is_purge_restricted
          ? 'Restricted (Held)'
          : 'Within 5-Yr Window',
      r.restriction_reason || 'None',
    ]);

    return { rowsToExport, headers, rows };
  };

  const handleExportCsv = async () => {
    if (exportingFormat) return;
    const { rowsToExport, headers, rows } = buildExportTableData();
    if (rowsToExport.length === 0) return;

    setExportingFormat('CSV');
    setBanner(null);

    try {
      const stamp = new Date().toISOString().slice(0, 10);
      downloadCsvFile(
        `ISSO_Retention_${activeTab}_${stamp}.csv`,
        headers,
        rows
      );

      setExportedTabs((prev) => {
        const next = new Set(prev);
        next.add(activeTab);
        return next;
      });

      await callProxy('exportIssoRetentionArchive', {
        tab: activeTab,
        tables: currentTabMeta.relatedTables,
        format: 'CSV',
        record_count: rowsToExport.length,
        filtered: hasActiveFilters,
      });

      setBanner({
        type: 'success',
        text: `Downloaded CSV with ${rowsToExport.length.toLocaleString()} ${currentTabMeta.label.toLowerCase()} record(s) and logged the export in the audit trail.`,
      });

      setNotifRefreshKey((k) => k + 1);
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
    if (exportingFormat) return;
    const { rowsToExport, headers, rows } = buildExportTableData();
    if (rowsToExport.length === 0) return;

    setExportingFormat('PDF');
    setBanner(null);

    try {
      const stamp = new Date().toISOString().slice(0, 10);
      const purgeableExportCount = rowsToExport.filter(
        (r) => r.is_purge_eligible
      ).length;
      const restrictedExportCount = rowsToExport.filter(
        (r) => r.is_expired && r.is_purge_restricted
      ).length;

      const result = await exportRetentionPdf({
        filename: `ISSO_Retention_${activeTab}_${stamp}.pdf`,
        tabLabel: currentTabMeta.label,
        cutoffLabel,
        generatedBy: profile?.fullname || profile?.email || 'ISSO System Admin',
        headers,
        rows,
        purgeableCount: purgeableExportCount,
        restrictedCount: restrictedExportCount,
      });

      setExportedTabs((prev) => {
        const next = new Set(prev);
        next.add(activeTab);
        return next;
      });

      await callProxy('exportIssoRetentionArchive', {
        tab: activeTab,
        tables: currentTabMeta.relatedTables,
        format: 'PDF',
        record_count: rowsToExport.length,
        filtered: hasActiveFilters,
      });

      setBanner({
        type: 'success',
        text:
          result?.mode === 'download'
            ? `Downloaded PDF report with ${rowsToExport.length.toLocaleString()} ${currentTabMeta.label.toLowerCase()} record(s) and logged the export in the audit trail.`
            : `Prepared PDF report for ${rowsToExport.length.toLocaleString()} ${currentTabMeta.label.toLowerCase()} record(s) (choose "Save as PDF" in the print dialog) and logged the export in the audit trail.`,
      });

      setNotifRefreshKey((k) => k + 1);
    } catch (err) {
      setBanner({
        type: 'error',
        text: `PDF export failed: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleConfirmPurgeExpired = async () => {
    if (purgeableInTabCount === 0 || purging || !isPurgeConfirmed) return;

    setPurging(true);
    setBanner(null);

    try {
      const eligibleRecords = currentRecords.filter((r) => r.is_purge_eligible);
      const purgeableIds = eligibleRecords
        .map((r) => r.id)
        .filter((v) => v !== undefined && v !== null);

      const rawRes = await callProxy('purgeIssoExpiredData', {
        tab: activeTab,
        tables: currentTabMeta.relatedTables,
        include_facility_clearance: activeTab === 'events',
        include_event_registrations: activeTab === 'events',
        cascade_event_registrations: activeTab === 'events',
        include_evaluation_questions_and_templates: activeTab === 'evaluations',
        retention_years: 5,
        enforce_restrictions: true,
        eligible_ids: purgeableIds,
        eligible_records: eligibleRecords.map((r) => ({
          id: r.id,
          raw_id: r.raw_id ?? r.id,
          record_key: r.record_key,
          source_table: r.source_table || r.table_name || null,
          category: r.category || null,
        })),
      });
      const res = rawRes?.data || rawRes || {};

      const purgedTotal = Number(res?.purged_count ?? purgeableInTabCount);
      const skippedRestricted = Number(
        res?.skipped_restricted_count ?? restrictedExpiredCount
      );

      setBanner({
        type: 'success',
        text:
          skippedRestricted > 0
            ? `Permanently purged ${purgedTotal} expired ${currentTabMeta.label.toLowerCase()} record(s) over 5 years old. Held ${skippedRestricted} restricted record(s).`
            : `Permanently purged ${purgedTotal} expired ${currentTabMeta.label.toLowerCase()} record(s) over 5 years old.`,
      });

      setNotifRefreshKey((k) => k + 1);
      setPurgeModalOpen(false);
      setPurgeConfirmText('');
      setCurrentPage(1);
      await fetchRetentionData(false);
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Purge failed: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setPurging(false);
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

  return (
    <SidebarLayout
      key={notifRefreshKey}
      portalLabel="ISSO WORKSPACE"
      sectionLabel="ADMINISTRATION"
      navItems={ISSO_NAV_ITEMS}
      headerTitle="Data Retention & 5-Year Purge"
      headerSubtitle="Review, export, and purge campus records older than 5 years with account protections"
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
                5-Year Data Retention
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Records dated before{' '}
                <span className="font-bold text-gray-900">{cutoffLabel}</span>{' '}
                exceed the 5-year retention window and can be purged unless linked to an active account, active roster, or ongoing event/clearance.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => fetchRetentionData(true)}
                disabled={loading || refreshing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] text-xs font-semibold text-gray-700 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    loading || refreshing ? 'animate-spin' : ''
                  }`}
                />
                <span>{refreshing ? 'Syncing...' : 'Sync'}</span>
              </button>

              <button
                type="button"
                disabled={purgeableInTabCount === 0 || purging}
                onClick={openPurgeModal}
                title={
                  purgeableInTabCount === 0
                    ? 'No unrestricted records over 5 years old available to purge'
                    : `Purge ${purgeableInTabCount} eligible expired record(s)`
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-rose-200 bg-rose-50/80 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {purging
                    ? 'Purging...'
                    : `Purge Expired (${purgeableInTabCount})`}
                </span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 text-xs">
            <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  5-Year Retention Cutoff
                </p>
                <p className="font-bold text-gray-900 mt-0.5 tabular-nums">
                  Records dated before {cutoffLabel}
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]">
                <ShieldCheck className="w-3 h-3" />
                Active Account Guard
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
          <button
            type="button"
            onClick={() => {
              setRestrictionFilter((prev) =>
                prev === 'PURGEABLE' ? 'ALL' : 'PURGEABLE'
              );
              setCurrentPage(1);
            }}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#C5D9CE] transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Eligible to purge (&gt;5 yrs)
              </p>
              <p
                className={`text-2xl sm:text-[28px] font-bold mt-1.5 tabular-nums ${
                  purgeableInTabCount > 0 ? 'text-rose-700' : 'text-gray-900'
                }`}
              >
                {loading ? '—' : purgeableInTabCount.toLocaleString()}
              </p>
              <p className="text-[11px] text-rose-600 font-medium mt-1">
                Unrestricted in {currentTabMeta.label}
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <Trash2 className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setRestrictionFilter((prev) =>
                prev === 'RESTRICTED' ? 'ALL' : 'RESTRICTED'
              );
              setCurrentPage(1);
            }}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#C5D9CE] transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Protected by restrictions
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-[#1D4B2C] mt-1.5 tabular-nums">
                {loading ? '—' : restrictedExpiredCount.toLocaleString()}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1">
                Active accounts, rosters, or open events
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
          </button>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Expiring within 30 days
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-amber-700 mt-1.5 tabular-nums">
                {loading ? '—' : expiringSoonTotal.toLocaleString()}
              </p>
              <p className="text-[11px] text-amber-700 font-medium mt-1">
                Across all retention datasets
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4" />
            </div>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Tracked campus records
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : totalAllDatasets.toLocaleString()}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Across {TAB_CONFIG.length} governance tables
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <Database className="w-4 h-4" />
            </div>
          </div>
        </section>

        {/* FEEDBACK BANNER */}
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

        {/* MAIN DATASET & RETENTION TABLE CARD */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          {/* Dataset Switcher Pills */}
          <div className="flex flex-wrap gap-2 border-b border-gray-100 pb-4">
            {TAB_CONFIG.map((tab) => {
              const isSelected = activeTab === tab.key;
              const tabCount = counts[tab.key] ?? 0;

              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.key);
                    setCategoryFilter('ALL');
                    setRestrictionFilter('ALL');
                    setCurrentPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer tabular-nums ${
                    isSelected
                      ? 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]'
                      : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800 border border-transparent'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10.5px] font-bold ${
                      isSelected
                        ? 'bg-white text-[#1D4B2C]'
                        : 'bg-gray-100 text-gray-600'
                    }`}
                  >
                    {tabCount.toLocaleString()}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Active Tab Header, Filters & Table Export Actions */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Database className="w-4 h-4 text-[#1D4B2C]" />
                <h2 className="text-base font-bold text-gray-900">
                  {currentTabMeta.label}
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-50 text-amber-800 border border-amber-200/80 tabular-nums">
                  {expiredInTabCount.toLocaleString()} past 5-year limit
                </span>
              </div>
              <p className="text-xs text-gray-500 mt-1">
                {currentTabMeta.description}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:underline cursor-pointer mr-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset filters</span>
                </button>
              )}

              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setCurrentPage(1);
                }}
                aria-label="Filter by category"
                className="px-3.5 py-2 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-900 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
              >
                <option value="ALL">All Categories</option>
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <select
                value={restrictionFilter}
                onChange={(e) => {
                  setRestrictionFilter(e.target.value);
                  setCurrentPage(1);
                }}
                aria-label="Filter by purge restriction"
                className="px-3.5 py-2 rounded-xl border border-gray-200 bg-white text-xs font-medium text-gray-900 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
              >
                <option value="ALL">All Purge Statuses</option>
                <option value="PURGEABLE">Eligible to Purge (&gt;5 yrs)</option>
                <option value="RESTRICTED">Restricted (Protected)</option>
              </select>

              <div className="h-5 w-px bg-gray-200 hidden sm:block mx-0.5" />

              <button
                type="button"
                onClick={handleExportCsv}
                disabled={
                  loading || exportableCount === 0 || Boolean(exportingFormat)
                }
                title={`Export ${exportableCount.toLocaleString()} record(s) to CSV`}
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
                  loading || exportableCount === 0 || Boolean(exportingFormat)
                }
                title={`Export ${exportableCount.toLocaleString()} record(s) as PDF`}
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

          {!loading && paginatedRecords.length === 0 ? (
            <div className="rounded-xl border border-gray-200/80 bg-[#FAFDFB] p-8 text-center">
              <h3 className="text-sm font-bold text-gray-900">
                {hasActiveFilters
                  ? 'No matching retention records'
                  : `No ${currentTabMeta.label.toLowerCase()} records found`}
              </h3>
              <p className="text-xs text-gray-500 mt-1">
                {hasActiveFilters
                  ? 'Try adjusting or resetting your active category or purge status filters.'
                  : `There are currently no ${currentTabMeta.label.toLowerCase()} records queued for retention review.`}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-4 inline-flex items-center justify-center rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 transition cursor-pointer"
                >
                  Reset Filters
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#EEF5F0] border-b border-[#D5E4DA] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                      <th className="py-3.5 px-4">{currentTabMeta.nameCol}</th>
                      <th className="py-3.5 px-3.5">{currentTabMeta.idCol}</th>
                      <th className="py-3.5 px-3.5">Category</th>
                      <th className="py-3.5 px-3.5">Date Recorded</th>
                      <th className="py-3.5 px-3.5">Age</th>
                      <th className="py-3.5 px-4">
                        Retention &amp; Purge Status
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-gray-100 bg-white">
                    {loading ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="py-10 text-center text-gray-400"
                        >
                          Loading retention records...
                        </td>
                      </tr>
                    ) : (
                      paginatedRecords.map((rec, idx) => {
                        const isBadgeAmber =
                          rec.is_expired || rec.is_expiring_soon;

                        return (
                          <tr
                            key={rec.record_key || rec.id}
                            className={`transition-colors hover:bg-[#F2F7F4]/80 ${
                              idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                            }`}
                          >
                            <td className="py-3.5 px-4 font-bold text-gray-900 whitespace-nowrap">
                              {rec.title}
                            </td>
                            <td className="py-3.5 px-3.5 whitespace-nowrap">
                              <span className="inline-block px-2 py-0.5 rounded bg-[#E1EFE6]/70 text-[#1D4B2C] font-mono text-[10.5px] font-bold">
                                {rec.id}
                              </span>
                            </td>
                            <td className="py-3.5 px-3.5 text-gray-600 whitespace-nowrap">
                              {rec.category || 'General'}
                            </td>
                            <td className="py-3.5 px-3.5 text-gray-600 whitespace-nowrap tabular-nums">
                              {formatShortDate(rec.record_date)}
                            </td>
                            <td className="py-3.5 px-3.5 text-gray-700 font-semibold whitespace-nowrap tabular-nums">
                              {rec.age_label}
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                                    isBadgeAmber
                                      ? 'border-amber-200/80 bg-amber-50 text-amber-800'
                                      : 'border-[#C5D9CE] bg-[#E1EFE6] text-[#1D4B2C]'
                                  }`}
                                >
                                  {rec.retention_status}
                                </span>

                                {rec.is_expired && rec.is_purge_restricted && (
                                  <span
                                    title={rec.restriction_reason}
                                    className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[10.5px] font-semibold text-slate-700"
                                  >
                                    <ShieldCheck className="w-3 h-3 text-slate-600" />
                                    <span>
                                      {rec.restriction_reason || 'Restricted'}
                                    </span>
                                  </span>
                                )}

                                {rec.is_purge_eligible && (
                                  <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-rose-700">
                                    Eligible to Purge
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* PAGINATION & AS-OF FOOTER */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 text-xs text-gray-400">
                <div className="tabular-nums">
                  Showing {rangeStart}–{rangeEnd} of{' '}
                  {filteredRecords.length.toLocaleString()}{' '}
                  {currentTabMeta.plural} · Retention evaluated as of{' '}
                  {formatCutoffDate(calculatedAt || new Date().toISOString())}
                </div>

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
                    onClick={() =>
                      setCurrentPage((p) => Math.min(totalPages, p + 1))
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-45 cursor-pointer"
                  >
                    <span>Next</span>
                    <span aria-hidden="true">→</span>
                  </button>
                </div>
              </div>
            </>
          )}

          {/* BOTTOM COMPLIANCE NOTE */}
          <div className="px-4 py-3 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#1D4B2C]">
            <div className="flex items-start gap-2.5">
              <Lock className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                <strong className="font-bold">
                  Archive &amp; Account Protection Policy:
                </strong>{' '}
                Export a CSV or PDF backup before purging. Purging expired events
                automatically removes their associated event registrations and
                facility clearances, while active accounts, active rosters, and
                open events remain protected. All exports and purges are logged
                in System Audit Logs.
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* PURGE EXPIRED DATA CONFIRMATION MODAL */}
      {purgeModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="purge-modal-title"
        >
          <div className="w-full max-w-[490px] rounded-2xl border border-gray-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-4">
              <div>
                <h3
                  id="purge-modal-title"
                  className="text-base font-bold tracking-tight text-gray-900"
                >
                  Confirm 5-Year Data Purge
                </h3>
                <p className="text-xs text-gray-500 mt-0.5 tabular-nums">
                  {currentTabMeta.label} · {purgeableInTabCount.toLocaleString()}{' '}
                  eligible record(s) recorded before {cutoffLabel}
                  {restrictedExpiredCount > 0
                    ? ` (${restrictedExpiredCount.toLocaleString()} restricted held)`
                    : ''}
                </p>
              </div>

              <button
                type="button"
                onClick={closePurgeModal}
                disabled={purging}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-45 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-amber-200/90 bg-amber-50/75 px-4 py-3 text-xs leading-relaxed text-amber-950 space-y-1">
              <p className="font-bold">
                Permanent deletion cannot be undone.
              </p>
              <p className="text-amber-900/85">
                {hasExportedCurrentTab
                  ? `Backup already exported for ${currentTabMeta.label}. `
                  : 'Recommendation: Export a CSV or PDF backup before continuing. '}
                {activeTab === 'events'
                  ? 'Purging eligible events over 5 years old will also automatically delete all event registrations and facility clearances linked to those purged events. '
                  : `Only unrestricted ${currentTabMeta.label.toLowerCase()} older than 5 years will be purged; `}
                Active accounts, active rosters, and active events/clearances are
                automatically skipped.
              </p>
            </div>

            <div className="mt-4">
              <label
                htmlFor="purge-confirm-input"
                className="block text-[11px] font-semibold text-gray-700 mb-1.5"
              >
                Type PURGE to confirm permanent deletion
              </label>
              <input
                id="purge-confirm-input"
                type="text"
                autoComplete="off"
                value={purgeConfirmText}
                onChange={(e) => setPurgeConfirmText(e.target.value)}
                placeholder="PURGE"
                className="w-full rounded-xl border border-[#1D4B2C]/60 bg-white px-3.5 py-2.5 text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
              />
              <p className="text-[11px] text-gray-400 mt-1">
                Enter <span className="font-mono font-bold">PURGE</span> in all
                caps to enable the purge button.
              </p>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5 pt-3 border-t border-gray-100">
              <button
                type="button"
                onClick={closePurgeModal}
                disabled={purging}
                className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-45 transition cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={
                  !isPurgeConfirmed || purging || purgeableInTabCount === 0
                }
                onClick={handleConfirmPurgeExpired}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#c53b2b] px-4 py-2 text-xs font-semibold text-white hover:bg-[#a93022] disabled:bg-gray-200 disabled:text-gray-400 disabled:cursor-not-allowed transition cursor-pointer"
              >
                {purging && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {purging
                    ? 'Purging...'
                    : `Purge ${purgeableInTabCount.toLocaleString()} Record(s)`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}