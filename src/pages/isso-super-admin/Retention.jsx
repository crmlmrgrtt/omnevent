import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutGrid,
  Users,
  FileCheck2,
  Database,
  ShieldAlert,
  ChevronDown,
  X,
  Loader2,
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

const PAGE_SIZE = 8;

const TAB_CONFIG = [
  { key: 'events', label: 'Events', singular: 'event', plural: 'events', idCol: 'Event ID', nameCol: 'Event' },
  { key: 'registrations', label: 'Registrations', singular: 'registration', plural: 'registrations', idCol: 'Record ID', nameCol: 'Student' },
  { key: 'attendance', label: 'Attendance', singular: 'attendance record', plural: 'attendance records', idCol: 'Log ID', nameCol: 'Attendee' },
  { key: 'evaluations', label: 'Evaluations', singular: 'evaluation', plural: 'evaluations', idCol: 'Response ID', nameCol: 'Respondent' },
  { key: 'certificates', label: 'Certificates', singular: 'certificate', plural: 'certificates', idCol: 'Certificate ID', nameCol: 'Recipient' },
];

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
  if (!isoString) return 'Nov 23, 2021';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return 'Nov 23, 2021';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function toCsvValue(val) {
  const str = String(val ?? '');
  return `"${str.replace(/"/g, '""')}"`;
}

export default function Retention() {
  const { profile } = useAuth();

  const [activeTab, setActiveTab] = useState('events');
  const [datasets, setDatasets] = useState({
    events: [],
    registrations: [],
    attendance: [],
    evaluations: [],
    certificates: [],
  });
  const [counts, setCounts] = useState({
    events: 0,
    registrations: 0,
    attendance: 0,
    evaluations: 0,
    certificates: 0,
  });
  const [cutoffDate, setCutoffDate] = useState('');
  const [calculatedAt, setCalculatedAt] = useState('');
  const [expiringSoonTotal, setExpiringSoonTotal] = useState(0);

  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [ageFilter, setAgeFilter] = useState('ALL'); // 'ALL' | 'EXPIRED' | 'SOON' | 'WITHIN'
  const [currentPage, setCurrentPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [purging, setPurging] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [purgeModalOpen, setPurgeModalOpen] = useState(false);
  const [purgeConfirmText, setPurgeConfirmText] = useState('');
  const [banner, setBanner] = useState(null);
  const [notifRefreshKey, setNotifRefreshKey] = useState(0);

  const hasLoadedOnceRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const exportMenuRef = useRef(null);

  const fetchRetentionData = useCallback(async () => {
    const userId = profile?.user_id;
    if (!userId) return;

    const seq = ++fetchSeqRef.current;
    if (!hasLoadedOnceRef.current) {
      setLoading(true);
    }

    try {
      const data = await callProxy('getIssoRetentionData');
      if (seq !== fetchSeqRef.current) return;

      setDatasets({
        events: Array.isArray(data?.datasets?.events) ? data.datasets.events : [],
        registrations: Array.isArray(data?.datasets?.registrations)
          ? data.datasets.registrations
          : [],
        attendance: Array.isArray(data?.datasets?.attendance)
          ? data.datasets.attendance
          : [],
        evaluations: Array.isArray(data?.datasets?.evaluations)
          ? data.datasets.evaluations
          : [],
        certificates: Array.isArray(data?.datasets?.certificates)
          ? data.datasets.certificates
          : [],
      });

      setCounts({
        events: Number(data?.counts?.events ?? 0),
        registrations: Number(data?.counts?.registrations ?? 0),
        attendance: Number(data?.counts?.attendance ?? 0),
        evaluations: Number(data?.counts?.evaluations ?? 0),
        certificates: Number(data?.counts?.certificates ?? 0),
      });

      setCutoffDate(data?.cutoff_date || '');
      setCalculatedAt(data?.calculated_at || '');
      setExpiringSoonTotal(Number(data?.expiring_soon_total ?? 0));
      hasLoadedOnceRef.current = true;
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setBanner({
        type: 'error',
        text: `Failed to load retention records: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [profile?.user_id]);

  useEffect(() => {
    fetchRetentionData();
  }, [fetchRetentionData]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handleOutsideClick = (event) => {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(event.target)
      ) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [exportMenuOpen]);

  const currentTabMeta = useMemo(
    () => TAB_CONFIG.find((t) => t.key === activeTab) || TAB_CONFIG[0],
    [activeTab]
  );

  const currentRecords = useMemo(
    () => datasets[activeTab] || [],
    [datasets, activeTab]
  );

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

      if (ageFilter === 'EXPIRED' && !rec.is_expired) return false;
      if (ageFilter === 'SOON' && !rec.is_expiring_soon) return false;
      if (ageFilter === 'WITHIN' && (rec.is_expired || rec.is_expiring_soon)) {
        return false;
      }

      return true;
    });
  }, [currentRecords, categoryFilter, ageFilter]);

  const expiredInTabCount = useMemo(
    () => currentRecords.filter((r) => r.is_expired).length,
    [currentRecords]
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

  const hasActiveFilters = categoryFilter !== 'ALL' || ageFilter !== 'ALL';
  const isPurgeConfirmed = purgeConfirmText === 'PURGE';

  const resetFilters = () => {
    setCategoryFilter('ALL');
    setAgeFilter('ALL');
    setCurrentPage(1);
  };

  const openPurgeModal = () => {
    if (expiredInTabCount === 0 || purging) return;
    setPurgeConfirmText('');
    setPurgeModalOpen(true);
  };

  const closePurgeModal = () => {
    if (purging) return;
    setPurgeModalOpen(false);
    setPurgeConfirmText('');
  };

  const handleExportArchive = async (format) => {
    setExportMenuOpen(false);
    const rowsToExport =
      filteredRecords.length > 0 ? filteredRecords : currentRecords;

    try {
      let content = '';
      let mimeType = 'text/csv;charset=utf-8;';
      let extension = 'csv';

      if (format === 'json') {
        content = JSON.stringify(rowsToExport, null, 2);
        mimeType = 'application/json;charset=utf-8;';
        extension = 'json';
      } else {
        const headers = [
          currentTabMeta.nameCol,
          currentTabMeta.idCol,
          'Category',
          'Date',
          'Age',
          'Retention Status',
        ];
        const lines = [
          headers.map(toCsvValue).join(','),
          ...rowsToExport.map((r) =>
            [
              r.title,
              r.id,
              r.category,
              formatShortDate(r.record_date),
              r.age_label,
              r.retention_status,
            ]
              .map(toCsvValue)
              .join(',')
          ),
        ];
        content = lines.join('\n');
      }

      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.download = `dwcc-retention-${activeTab}-${stamp}.${extension}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      await callProxy('exportIssoRetentionArchive', {
        tab: activeTab,
        format,
        record_count: rowsToExport.length,
      });

      setBanner({
        type: 'success',
        text: `Exported ${rowsToExport.length} ${currentTabMeta.label.toLowerCase()} records as ${format.toUpperCase()} and logged to audit trail.`,
      });

      await dispatchNotification({
        userId: profile?.user_id ?? null,
        channel: 'In-App',
        title: `Retention Archive Exported (${format.toUpperCase()})`,
        messageBody: `Exported ${rowsToExport.length} ${currentTabMeta.label.toLowerCase()} records (${format.toUpperCase()}) for 5-year retention compliance.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Archive export failed: ${err?.message || 'Unknown error'}`,
      });
    }
  };

  const handleConfirmPurgeExpired = async () => {
    if (expiredInTabCount === 0 || purging || !isPurgeConfirmed) return;

    setPurging(true);
    setBanner(null);

    try {
      const res = await callProxy('purgeIssoExpiredData', { tab: activeTab });
      const purgedTotal = Number(res?.purged_count ?? expiredInTabCount);

      setBanner({
        type: 'success',
        text: `Purged ${purgedTotal} expired ${currentTabMeta.label.toLowerCase()} record(s).`,
      });

      await dispatchNotification({
        userId: profile?.user_id ?? null,
        channel: 'In-App',
        title: `Expired ${currentTabMeta.label} Purged`,
        messageBody: `Permanently removed ${purgedTotal} expired ${currentTabMeta.label.toLowerCase()} record(s) past the 5-year retention window.`,
      });

      setPurgeModalOpen(false);
      setPurgeConfirmText('');
      setCurrentPage(1);
      await fetchRetentionData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Purge failed: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setPurging(false);
    }
  };

  const cutoffLabel = formatCutoffDate(cutoffDate);

  return (
    <SidebarLayout
      key={notifRefreshKey}
      portalLabel="ISSO WORKSPACE"
      sectionLabel="ADMINISTRATION"
      navItems={ISSO_NAV_ITEMS}
      headerTitle="Data Retention & 5-Year Purge"
      headerSubtitle="Archive responsibly. Keep campus records within the retention window."
      footerTagline="DWCC · Information Systems & Security Office"
    >
      <div className="space-y-5">
        {/* Page Heading */}
        <div>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
            Data Retention &amp; 5-Year Purge
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
            Archive responsibly. Keep campus records within the retention window.
          </p>
        </div>

        {/* Amber Archive Before You Purge Notice */}
        <section className="rounded-xl border border-amber-200/90 bg-amber-50/65 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-amber-950">
            Archive before you purge
          </h2>
          <p className="text-xs text-amber-900/85 mt-0.5">
            Records dated before {cutoffLabel} are over 5 years old. Export an archive before permanently deleting expired data.
          </p>
          <p className="text-[11px] text-amber-800/75 mt-0.5 tabular-nums">
            {expiringSoonTotal} records will reach the limit in the next 30 days.
          </p>
        </section>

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

        {/* Dataset Tabs Row */}
        <div className="flex flex-wrap items-center gap-7 border-b border-gray-200/80 text-xs sm:text-sm">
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
                  setAgeFilter('ALL');
                  setCurrentPage(1);
                }}
                className={`relative pb-2.5 inline-flex items-center gap-1.5 transition ${
                  isSelected
                    ? 'font-semibold text-gray-900'
                    : 'font-normal text-gray-500 hover:text-gray-800'
                }`}
              >
                <span>{tab.label}</span>
                <span className="text-xs text-gray-400 tabular-nums">
                  {tabCount.toLocaleString()}
                </span>
                {isSelected && (
                  <span className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-emerald-700 rounded-full" />
                )}
              </button>
            );
          })}
        </div>

        {/* Filter & Action Toolbar */}
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="w-44">
              <label className="block text-xs font-medium text-gray-700 mb-1.5">
                Category
              </label>
              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-800 focus:border-emerald-600 focus:outline-none"
              >
                <option value="ALL">All categories</option>
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="w-40">
              <label className="block text-xs font-medium text-gray-700 mb-1.5">
                Age
              </label>
              <select
                value={ageFilter}
                onChange={(e) => {
                  setAgeFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-800 focus:border-emerald-600 focus:outline-none"
              >
                <option value="ALL">All ages</option>
                <option value="EXPIRED">Over 5 years</option>
                <option value="SOON">Expiring in 30d</option>
                <option value="WITHIN">Within 5 years</option>
              </select>
            </div>
          </div>

          <div
            ref={exportMenuRef}
            className="flex items-center gap-2.5 self-start lg:self-auto relative"
          >
            <div className="relative">
              <button
                type="button"
                onClick={() => setExportMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3.5 py-2 text-xs font-medium text-gray-800 hover:bg-gray-50 transition"
              >
                <span>Export Archive</span>
                <ChevronDown className="h-3.5 w-3.5 text-gray-500" />
              </button>

              {exportMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-60 rounded-2xl border border-gray-200/90 bg-white p-2 shadow-lg z-20 text-xs">
                  <div className="px-2.5 py-1.5">
                    <p className="font-semibold text-gray-900">Export Archive</p>
                    <p className="text-[11px] text-gray-400 mt-0.5 tabular-nums">
                      Download the current{' '}
                      {(filteredRecords.length > 0
                        ? filteredRecords.length
                        : currentRecords.length
                      ).toLocaleString()}{' '}
                      records.
                    </p>
                  </div>

                  <div className="mt-1 space-y-0.5">
                    <button
                      type="button"
                      onClick={() => handleExportArchive('csv')}
                      className="w-full rounded-xl bg-emerald-50/85 px-2.5 py-2 text-left transition hover:bg-emerald-100/80"
                    >
                      <div className="font-semibold text-emerald-950">CSV</div>
                      <div className="text-[11px] text-emerald-800/75 mt-0.5">
                        Spreadsheet friendly
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleExportArchive('json')}
                      className="w-full rounded-xl px-2.5 py-2 text-left transition hover:bg-gray-50"
                    >
                      <div className="font-semibold text-gray-900">JSON</div>
                      <div className="text-[11px] text-gray-400 mt-0.5">
                        Structured data with full fields.
                      </div>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={expiredInTabCount === 0 || purging}
              onClick={openPurgeModal}
              className="inline-flex items-center justify-center rounded-lg border border-rose-300 bg-white px-3.5 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 transition disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {purging ? 'Purging...' : 'Purge Expired Data'}
            </button>
          </div>
        </div>

        {/* Section Header with Expired Count & Calculation Date */}
        <div className="flex flex-wrap items-baseline justify-between gap-2 pt-1">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-base font-semibold text-gray-900 capitalize">
              {currentTabMeta.label} records
            </h2>
            <span className="text-xs font-medium text-amber-700 tabular-nums">
              {expiredInTabCount} expired {currentTabMeta.plural}
            </span>
          </div>

          <span className="text-xs text-gray-400 tabular-nums">
            Retention calculated as of{' '}
            {formatCutoffDate(calculatedAt || new Date().toISOString())}
          </span>
        </div>

        {/* Retention Table Card or Empty State Card */}
        {!loading && paginatedRecords.length === 0 ? (
          <section className="rounded-2xl border border-gray-200/85 bg-white p-6">
            <h3 className="text-sm font-bold text-gray-900">
              {hasActiveFilters || expiredInTabCount === 0
                ? 'No expired records'
                : `No ${currentTabMeta.label.toLowerCase()} records found`}
            </h3>
            <p className="text-xs text-gray-500 mt-1">
              {hasActiveFilters || expiredInTabCount === 0
                ? `All ${currentTabMeta.label.toLowerCase()} in this selection are within the 5-year retention window.`
                : `No ${currentTabMeta.label.toLowerCase()} records match the selected filter.`}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="mt-4 inline-flex items-center justify-center rounded-lg border border-gray-200 bg-white px-3.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 transition"
              >
                Reset filters
              </button>
            )}
          </section>
        ) : (
          <section className="rounded-xl border border-gray-200/85 bg-white overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-emerald-50/45 border-b border-gray-200/70 text-[11px] font-medium text-gray-500">
                    <th className="py-3 px-4 font-medium">
                      {currentTabMeta.nameCol}
                    </th>
                    <th className="py-3 px-4 font-medium">
                      {currentTabMeta.idCol}
                    </th>
                    <th className="py-3 px-4 font-medium">Category</th>
                    <th className="py-3 px-4 font-medium">Date</th>
                    <th className="py-3 px-4 font-medium">Age</th>
                    <th className="py-3 px-4 font-medium">Retention status</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-gray-100 text-xs sm:text-[13px]">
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
                    paginatedRecords.map((rec) => {
                      const isBadgeAmber = rec.is_expired || rec.is_expiring_soon;

                      return (
                        <tr
                          key={rec.record_key}
                          className="hover:bg-gray-50/70 transition-colors"
                        >
                          <td className="py-3.5 px-4 font-semibold text-gray-900 whitespace-nowrap">
                            {rec.title}
                          </td>
                          <td className="py-3.5 px-4 text-gray-500 font-mono text-xs whitespace-nowrap">
                            {rec.id}
                          </td>
                          <td className="py-3.5 px-4 text-gray-600 whitespace-nowrap">
                            {rec.category || '—'}
                          </td>
                          <td className="py-3.5 px-4 text-gray-600 whitespace-nowrap tabular-nums">
                            {formatShortDate(rec.record_date)}
                          </td>
                          <td className="py-3.5 px-4 text-gray-600 whitespace-nowrap tabular-nums">
                            {rec.age_label}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                                isBadgeAmber
                                  ? 'border-amber-200/90 bg-amber-50 text-amber-800'
                                  : 'border-emerald-200/80 bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {rec.retention_status}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3 border-t border-gray-100 bg-white text-xs text-gray-400">
              <span className="tabular-nums">
                Showing {rangeStart}–{rangeEnd} of{' '}
                {filteredRecords.length.toLocaleString()} {currentTabMeta.plural}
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
                  onClick={() =>
                    setCurrentPage((p) => Math.min(totalPages, p + 1))
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-45"
                >
                  <span>Next</span>
                  <span aria-hidden="true">→</span>
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Bottom Guidance Card */}
        <section className="rounded-xl border border-emerald-200/75 bg-emerald-50/35 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-gray-900">
            Keep an independent archive
          </h3>
          <p className="text-xs text-gray-500 mt-0.5">
            CSV is best for spreadsheets. JSON preserves structured record data. All archive and purge actions are recorded in the audit log.
          </p>
        </section>
      </div>

      {/* Purge Expired Data Confirmation Modal */}
      {purgeModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="purge-modal-title"
        >
          <div className="w-full max-w-[470px] rounded-2xl border border-gray-200/90 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3
                  id="purge-modal-title"
                  className="text-lg font-bold tracking-tight text-gray-900"
                >
                  Purge expired data?
                </h3>
                <p className="text-xs text-gray-400 mt-0.5 tabular-nums">
                  {currentTabMeta.label} · {expiredInTabCount.toLocaleString()}{' '}
                  records older than {cutoffLabel}
                </p>
              </div>

              <button
                type="button"
                onClick={closePurgeModal}
                disabled={purging}
                aria-label="Close modal"
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 disabled:opacity-45 transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-amber-200/90 bg-amber-50/75 px-4 py-3 text-xs leading-relaxed text-amber-950">
              <p className="font-semibold">This action cannot be undone.</p>
              <p className="text-amber-900/85 mt-0.5">
                Export an archive first. Only expired records in{' '}
                {currentTabMeta.label} will be removed. This action is recorded
                in the audit log.
              </p>
            </div>

            <div className="mt-4">
              <label
                htmlFor="purge-confirm-input"
                className="block text-xs font-semibold text-gray-800 mb-1.5"
              >
                Type PURGE to confirm
              </label>
              <input
                id="purge-confirm-input"
                type="text"
                autoComplete="off"
                value={purgeConfirmText}
                onChange={(e) => setPurgeConfirmText(e.target.value)}
                placeholder="PURGE"
                className="w-full rounded-xl border border-emerald-600/70 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-gray-900 placeholder:text-gray-400 focus:border-emerald-700 focus:outline-none"
              />
              <p className="text-[11px] text-gray-400 mt-1">
                The button is enabled only after the text matches PURGE exact.
              </p>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={closePurgeModal}
                disabled={purging}
                className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-45 transition"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={!isPurgeConfirmed || purging}
                onClick={handleConfirmPurgeExpired}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#c53b2b] px-4 py-2 text-xs font-medium text-white hover:bg-[#a93022] disabled:bg-gray-200 disabled:text-gray-400 disabled:cursor-not-allowed transition"
              >
                {purging && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {purging
                    ? 'Purging...'
                    : `Purge ${expiredInTabCount.toLocaleString()} records`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}