import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutGrid,
  Users,
  FileCheck2,
  Database,
  ShieldAlert,
  Search,
  Loader2,
  X,
  RefreshCw,
  Clock,
  CheckCircle2,
  XCircle,
  Lock,
  AlertTriangle,
  ShieldCheck,
  RotateCcw,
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

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function formatPetitionDate(isoString) {
  if (!isoString) return 'Date N/A';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Date N/A';

  const monthDayYear = date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const timePart = date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

  return `${monthDayYear} · ${timePart}`;
}

function getDepartmentLabel(pet) {
  const deptCode = pet?.department_code || 'DWCC';
  const deptName = pet?.department_name;
  if (deptName && deptName !== 'Campus' && deptName !== deptCode) {
    return `${deptCode} · ${deptName}`;
  }
  return deptCode;
}

function formatAccessWindowLabel(startIsoString, endIsoString = null) {
  const startDate = startIsoString ? new Date(startIsoString) : new Date();
  const safeStart = Number.isNaN(startDate.getTime()) ? new Date() : startDate;

  const parsedEnd = endIsoString ? new Date(endIsoString) : null;
  const endDate =
    parsedEnd && !Number.isNaN(parsedEnd.getTime())
      ? parsedEnd
      : new Date(safeStart.getTime() + SEVEN_DAYS_MS);

  const sameYear = safeStart.getFullYear() === endDate.getFullYear();
  const sameMonth = sameYear && safeStart.getMonth() === endDate.getMonth();

  const startLabel = safeStart.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });

  const endLabel = endDate.toLocaleDateString('en-US', {
    ...(sameMonth ? {} : { month: 'short' }),
    day: 'numeric',
    year: 'numeric',
  });

  return `${startLabel}–${endLabel} (7 days)`;
}

function buildPetitionDecisionEmail({
  petition,
  decision,
  accessWindow,
  rejectionReason,
}) {
  const recipientName = petition?.fullname || 'DWCC Alumnus/Alumna';
  const idSuffix = petition?.dwcc_id_number
    ? ` (${petition.dwcc_id_number})`
    : '';
  const portalUrl =
    typeof window !== 'undefined' ? window.location.origin : '';

  if (decision === 'Approved') {
    const subject = 'DWCC Account Petition Approved — 7-Day Certificate Access';
    const text = [
      `Hello ${recipientName}${idSuffix},`,
      '',
      'Your petition for temporary account access has been APPROVED by the Information Systems & Security Office (ISSO).',
      `Access Window: ${accessWindow}`,
      'Scope: Read-only access to your existing certificates only. Event registration, profile edits, and new submissions remain disabled.',
      'Your temporary access will expire automatically at the end of the 7-day window.',
      portalUrl ? `Portal link: ${portalUrl}` : '',
      '',
      '— DWCC Information Systems & Security Office (ISSO)',
    ]
      .filter((line) => line !== '')
      .join('\n');

    return { subject, text };
  }

  const subject = 'DWCC Account Petition Update — Request Rejected';
  const text = [
    `Hello ${recipientName}${idSuffix},`,
    '',
    'Your petition for temporary account access has been REJECTED by the Information Systems & Security Office (ISSO).',
    `Reason: ${rejectionReason}`,
    'No temporary read-only certificate access was granted for this request. You may submit a new petition once the issue above is addressed.',
    portalUrl ? `Portal link: ${portalUrl}` : '',
    '',
    '— DWCC Information Systems & Security Office (ISSO)',
  ]
    .filter((line) => line !== '')
    .join('\n');

  return { subject, text };
}

export default function Petitions() {
  const { profile } = useAuth();

  const [petitions, setPetitions] = useState([]);
  const [activeTab, setActiveTab] = useState('Pending'); // 'Pending' | 'Approved' | 'Rejected'
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOrder, setSortOrder] = useState('newest'); // 'newest' | 'oldest'

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [processingId, setProcessingId] = useState(null);
  const [banner, setBanner] = useState(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  // Review pop-up state: { petition, decision: 'Approved' | 'Rejected' }
  const [reviewModal, setReviewModal] = useState(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [rejectionError, setRejectionError] = useState('');

  const hasLoadedOnceRef = useRef(false);
  const fetchSeqRef = useRef(0);

  // Outgoing petition decision email helper (non-blocking)
  const dispatchPetitionDecisionEmail = useCallback(
    async ({ petition, decision, accessWindow, rejectionReason: reason }) => {
      const recipientEmail = String(
        petition?.active_email || petition?.email || ''
      ).trim();
      if (!recipientEmail) {
        return { sent: false, error: 'No email address on petition.' };
      }

      const { subject, text } = buildPetitionDecisionEmail({
        petition,
        decision,
        accessWindow,
        rejectionReason: reason,
      });

      try {
        await callProxy('sendPetitionDecisionEmail', {
          petition_id: petition.petition_id,
          user_id: petition.user_id ?? null,
          recipientEmail,
          active_email: recipientEmail,
          recipientName: petition.fullname || 'DWCC User',
          dwcc_id_number: petition.dwcc_id_number || null,
          decision,
          access_window: decision === 'Approved' ? accessWindow : null,
          rejection_reason: decision === 'Rejected' ? reason : null,
          subject,
          messageBody: text,
          sent_by: profile?.user_id ?? null,
        });
        return { sent: true, error: null };
      } catch (err) {
        return {
          sent: false,
          error: err?.message || 'Failed to send email.',
        };
      }
    },
    [profile?.user_id]
  );

  const fetchPetitions = useCallback(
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
        const res = await callProxy('getIssoPetitionsData');
        const data = res?.data || res || {};
        if (seq !== fetchSeqRef.current) return;

        setPetitions(Array.isArray(data?.petitions) ? data.petitions : []);
        setLastUpdatedAt(new Date());
        hasLoadedOnceRef.current = true;
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        setBanner({
          type: 'error',
          text: `Failed to load alumni petitions: ${err?.message || 'Unknown error'}`,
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
    fetchPetitions(false);
  }, [fetchPetitions]);

  const tabCounts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;

    petitions.forEach((p) => {
      if (p.petition_status === 'Approved') approved += 1;
      else if (p.petition_status === 'Rejected') rejected += 1;
      else pending += 1;
    });

    return {
      pending,
      approved,
      rejected,
      total: petitions.length,
    };
  }, [petitions]);

  const visiblePetitions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = petitions.filter((p) => {
      const status = p.petition_status || 'Pending';
      if (status !== activeTab) return false;

      if (!q) return true;

      const haystack = [
        p.fullname,
        p.dwcc_id_number,
        p.email,
        p.active_email,
        p.department_code,
        p.department_name,
        p.reason,
        p.rejection_reason,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return haystack.includes(q);
    });

    return [...filtered].sort((a, b) => {
      const timeA = a.created_at ? new Date(a.created_at).getTime() : 0;
      const timeB = b.created_at ? new Date(b.created_at).getTime() : 0;
      return sortOrder === 'newest' ? timeB - timeA : timeA - timeB;
    });
  }, [petitions, activeTab, searchQuery, sortOrder]);

  const openReviewModal = (petition, decision) => {
    if (!petition?.petition_id) return;
    if (processingId === petition.petition_id) return;

    setReviewModal({ petition, decision });
    setRejectionReason('');
    setRejectionError('');
  };

  const closeReviewModal = () => {
    if (reviewModal && processingId === reviewModal.petition?.petition_id) {
      return;
    }
    setReviewModal(null);
    setRejectionReason('');
    setRejectionError('');
  };

  const handleConfirmReviewPetition = async () => {
    const petition = reviewModal?.petition;
    const decision = reviewModal?.decision;
    if (!petition?.petition_id || !decision) return;

    const trimmedReason = rejectionReason.trim();
    if (decision === 'Rejected' && !trimmedReason) {
      setRejectionError('Please provide a reason for rejection.');
      return;
    }

    setProcessingId(petition.petition_id);
    setRejectionError('');
    setBanner(null);

    try {
      const payload = {
        petition_id: petition.petition_id,
        decision,
      };
      if (decision === 'Rejected') {
        payload.rejection_reason = trimmedReason;
      }

      const rawResult = await callProxy('reviewIssoAccountPetition', payload);
      const reviewResult = rawResult?.data || rawResult || {};

      const isApproved = decision === 'Approved';
      const expiresAt =
        reviewResult?.access_expires_at ||
        new Date(Date.now() + SEVEN_DAYS_MS).toISOString();
      const startIso = isApproved
        ? new Date(new Date(expiresAt).getTime() - SEVEN_DAYS_MS).toISOString()
        : new Date().toISOString();
      const accessWindow = formatAccessWindowLabel(startIso, expiresAt);

      const emailResult = await dispatchPetitionDecisionEmail({
        petition,
        decision,
        accessWindow,
        rejectionReason: trimmedReason,
      });

      const targetEmail = String(
        petition?.active_email || petition?.email || ''
      ).trim();

      const emailNotice = targetEmail
        ? emailResult.sent
          ? ` Email sent to ${targetEmail}.`
          : ` (Email notice failed: ${emailResult.error})`
        : '';

      setBanner({
        type: 'success',
        text: isApproved
          ? `Approved reactivation petition for ${petition.fullname} (7-day read-only certificate access granted).${emailNotice}`
          : `Rejected reactivation petition for ${petition.fullname}.${emailNotice}`,
      });

      setReviewModal(null);
      setRejectionReason('');
      await fetchPetitions(false);
    } catch (err) {
      const message =
        err?.message || `Failed to ${decision.toLowerCase()} petition.`;
      if (decision === 'Rejected') {
        setRejectionError(message);
      } else {
        setBanner({
          type: 'error',
          text: message,
        });
      }
    } finally {
      setProcessingId(null);
    }
  };

  const navItemsWithBadges = ISSO_NAV_ITEMS.map((item) => {
    if (item.to === '/isso/petitions' && tabCounts.pending > 0) {
      return { ...item, badge: tabCounts.pending };
    }
    return item;
  });

  const tabs = [
    { key: 'Pending', label: 'Pending', count: tabCounts.pending },
    { key: 'Approved', label: 'Approved', count: tabCounts.approved },
    { key: 'Rejected', label: 'Rejected', count: tabCounts.rejected },
  ];

  const modalPetition = reviewModal?.petition || null;
  const isApprovingModal = reviewModal?.decision === 'Approved';
  const isProcessingModal =
    modalPetition && processingId === modalPetition.petition_id;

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
      portalLabel="ISSO WORKSPACE"
      sectionLabel="ADMINISTRATION"
      navItems={navItemsWithBadges}
      headerTitle="Alumni Petitions"
      headerSubtitle="Review alumni requests for temporary 7-day read-only certificate access"
      footerTagline="DWCC · Information Systems & Security Office"
    >
      <div className="space-y-6">
        {/* INSTITUTIONAL BANNER HEADER (Aligned with AdminReports, AdviserReports, Accounts, AuditLogs & Overview) */}
        <div className="rounded-2xl border border-[#C5D9CE] bg-[#F7FAF8] p-5 sm:p-6 shadow-2xs">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[#DCE8E0] pb-4">
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                DIVINE WORD COLLEGE OF CALAPAN · ISSO WORKSPACE
              </p>
              <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-gray-900 mt-1">
                Alumni Petitions
              </h1>
              <p className="text-xs text-gray-600 mt-1">
                Review and verify alumni reactivation petitions for temporary read-only access to issued campus certificates.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => fetchPetitions(true)}
                disabled={loading || refreshing}
                className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-[#F2F7F4] hover:border-[#C6DFCF] hover:text-[#1D4B2C] disabled:opacity-50 transition cursor-pointer"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    loading || refreshing ? 'animate-spin' : ''
                  }`}
                />
                <span>{refreshing ? 'Refreshing...' : 'Refresh Queue'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 text-xs">
            <div className="rounded-xl bg-white border border-gray-200/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  Access Grant Policy
                </p>
                <p className="font-bold text-gray-900 mt-0.5">
                  Read-Only Certificate Retrieval Only
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]">
                <ShieldCheck className="w-3 h-3" />
                7-Day Read-Only Scope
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
            onClick={() => setActiveTab('Pending')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#C5D9CE] transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Pending review
              </p>
              <p
                className={`text-2xl sm:text-[28px] font-bold mt-1.5 tabular-nums ${
                  tabCounts.pending > 0 ? 'text-amber-700' : 'text-gray-900'
                }`}
              >
                {loading ? '—' : tabCounts.pending.toLocaleString()}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                {tabCounts.pending > 0
                  ? 'Awaiting ISSO verification'
                  : 'Queue is clear'}
              </p>
            </div>
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                tabCounts.pending > 0
                  ? 'bg-amber-50 text-amber-700'
                  : 'bg-[#E1EFE6] text-[#1D4B2C]'
              }`}
            >
              <Clock className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('Approved')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#C5D9CE] transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Approved petitions
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-[#1D4B2C] mt-1.5 tabular-nums">
                {loading ? '—' : tabCounts.approved.toLocaleString()}
              </p>
              <p className="text-[11px] text-[#1D4B2C] font-medium mt-1">
                Granted 7-day certificate access
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('Rejected')}
            className="text-left rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs hover:border-[#C5D9CE] transition-colors flex items-start justify-between gap-3 cursor-pointer"
          >
            <div>
              <p className="text-xs font-medium text-gray-500">
                Rejected petitions
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : tabCounts.rejected.toLocaleString()}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                Declined with audit reason
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-700 flex items-center justify-center shrink-0">
              <XCircle className="w-4 h-4" />
            </div>
          </button>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-gray-500">
                Total petitions
              </p>
              <p className="text-2xl sm:text-[28px] font-bold text-gray-900 mt-1.5 tabular-nums">
                {loading ? '—' : tabCounts.total.toLocaleString()}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                All recorded alumni requests
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <FileCheck2 className="w-4 h-4" />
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

        {/* PETITION QUEUE SECTION CARD */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          {/* Header & Search */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <FileCheck2 className="w-4 h-4 text-[#1D4B2C]" />
                <h2 className="text-base font-bold text-gray-900">
                  {activeTab} Petition Queue
                </h2>
                {!loading && (
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE] tabular-nums">
                    {visiblePetitions.length.toLocaleString()}{' '}
                    {activeTab === 'Pending'
                      ? 'awaiting review'
                      : `${activeTab.toLowerCase()} record(s)`}
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Verify alumni identity details and approve or reject temporary certificate retrieval requests.
              </p>
            </div>

            <div className="w-full sm:w-72">
              <div className="relative">
                <Search className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search name, DWCC ID, email, or reason"
                  className="w-full rounded-xl border border-gray-200 bg-white pl-10 pr-3.5 py-2.5 text-xs text-gray-900 placeholder:text-gray-400 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Filter Tabs & Sort Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              {tabs.map((tab) => {
                const isSelected = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveTab(tab.key)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer tabular-nums inline-flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C5D9CE]'
                        : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800 border border-transparent'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10.5px] font-bold ${
                        isSelected
                          ? 'bg-white text-[#1D4B2C]'
                          : 'bg-gray-100 text-gray-500'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              {searchQuery.trim() !== '' && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4B2C] hover:underline cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset search</span>
                </button>
              )}

              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="petition-sort"
                  className="text-xs text-gray-400"
                >
                  Sort:
                </label>
                <select
                  id="petition-sort"
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value)}
                  className="rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 focus:border-[#1D4B2C] focus:outline-none cursor-pointer"
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
              </div>
            </div>
          </div>

          {/* Petitions Table (Sage Header + Zebra Striping aligned with Reports & Accounts) */}
          <div className="overflow-x-auto border border-gray-200/90 rounded-xl shadow-2xs">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#EEF5F0] border-b border-[#D5E4DA] text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                  <th className="py-3.5 px-4">Alumnus / Alumna</th>
                  <th className="py-3.5 px-3.5">Department</th>
                  <th className="py-3.5 px-3.5">Request Details</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-gray-100 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-gray-400">
                      Loading alumni petitions...
                    </td>
                  </tr>
                ) : visiblePetitions.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-gray-400">
                      No {activeTab.toLowerCase()} petitions found.
                    </td>
                  </tr>
                ) : (
                  visiblePetitions.map((pet, idx) => {
                    const isBusy = processingId === pet.petition_id;
                    const isPending =
                      (pet.petition_status || 'Pending') === 'Pending';

                    return (
                      <tr
                        key={pet.petition_id}
                        className={`transition-colors hover:bg-[#F2F7F4]/80 align-middle ${
                          idx % 2 === 1 ? 'bg-[#FAFDFB]' : 'bg-white'
                        }`}
                      >
                        {/* Alumnus / Alumna */}
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="font-bold text-gray-900">
                            {pet.fullname}
                          </div>
                          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                            <span className="inline-block px-2 py-0.5 rounded bg-[#E1EFE6]/70 text-[#1D4B2C] font-mono text-[10.5px] font-bold tabular-nums">
                              {pet.dwcc_id_number || '—'}
                            </span>
                            <span className="text-[11px] text-gray-500">
                              {pet.active_email || pet.email}
                            </span>
                          </div>
                          {pet.active_email &&
                            pet.email &&
                            pet.active_email !== pet.email && (
                              <div className="text-[11px] text-gray-400 mt-0.5 tabular-nums">
                                Former DWCC: {pet.email}
                              </div>
                            )}
                        </td>

                        {/* Department */}
                        <td className="py-3.5 px-3.5 whitespace-nowrap">
                          <div className="font-medium text-gray-700">
                            {getDepartmentLabel(pet)}
                          </div>
                          <div className="mt-1">
                            {pet.identity_verified ? (
                              <span className="inline-flex items-center rounded-full border border-[#C5D9CE] bg-[#E1EFE6] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#1D4B2C]">
                                Identity verified
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-full border border-amber-200/80 bg-amber-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-amber-800">
                                Unverified
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Request Details */}
                        <td className="py-3.5 px-3.5">
                          <div className="text-gray-700">{pet.reason}</div>
                          <div className="text-[11px] text-gray-400 mt-0.5 tabular-nums">
                            {formatPetitionDate(pet.created_at)}
                            {pet.petition_status === 'Approved' &&
                            pet.access_expires_at
                              ? ` · Access until ${formatPetitionDate(pet.access_expires_at)}`
                              : ''}
                            {pet.petition_status === 'Rejected' &&
                            pet.rejection_reason
                              ? ` · Reason: ${pet.rejection_reason}`
                              : ''}
                          </div>
                        </td>

                        {/* Actions */}
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          {isPending ? (
                            <div className="inline-flex items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openReviewModal(pet, 'Approved')}
                                className="inline-flex items-center justify-center rounded-xl bg-[#1D4B2C] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#153921] transition disabled:opacity-50 cursor-pointer"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openReviewModal(pet, 'Rejected')}
                                className="inline-flex items-center justify-center rounded-xl border border-rose-200/80 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition disabled:opacity-50 cursor-pointer"
                              >
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span
                              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${
                                pet.petition_status === 'Approved'
                                  ? 'border-[#C5D9CE] bg-[#E1EFE6] text-[#1D4B2C]'
                                  : 'border-rose-200 bg-rose-50 text-rose-700'
                              }`}
                            >
                              {pet.petition_status}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Bottom Certificate Access Guidance Strip */}
          <div className="px-4 py-3 rounded-xl bg-[#F7FAF8] border border-[#DCE8E0] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-[#1D4B2C]">
            <div className="flex items-center gap-2.5">
              <Lock className="w-4 h-4 shrink-0" />
              <span>
                <strong className="font-bold">Certificate Access Only:</strong>{' '}
                Approval grants temporary, read-only access to existing
                certificates for 7 days. Event registration, profile changes,
                and new submissions remain disabled.
              </span>
            </div>
            <span className="text-[11px] font-medium text-[#1D4B2C]/80 shrink-0">
              Auto-expires after 7 days
            </span>
          </div>
        </section>
      </div>

      {/* Approve / Reject Reactivation Pop-up */}
      {modalPetition && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="petition-modal-title"
        >
          <div className="w-full max-w-[470px] rounded-2xl border border-gray-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-4">
              <div>
                <h3
                  id="petition-modal-title"
                  className="text-base font-bold tracking-tight text-gray-900"
                >
                  {isApprovingModal
                    ? 'Approve Reactivation?'
                    : 'Reject Reactivation?'}
                </h3>
                <p className="text-xs text-gray-500 mt-0.5 tabular-nums">
                  {modalPetition.fullname || '—'}
                  {modalPetition.dwcc_id_number
                    ? ` · ${modalPetition.dwcc_id_number}`
                    : ''}
                </p>
              </div>

              <button
                type="button"
                onClick={closeReviewModal}
                disabled={isProcessingModal}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-45 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isApprovingModal ? (
              <>
                <div className="mt-4 rounded-xl border border-[#C6DFCF] bg-[#F2F7F4] px-4 py-3.5">
                  <p className="text-xs font-bold text-[#1D4B2C]">
                    Temporary, read-only certificate access
                  </p>
                  <p className="text-xs text-[#365B43] mt-1 tabular-nums">
                    Access: {formatAccessWindowLabel(new Date().toISOString())}
                  </p>
                  <p className="text-xs text-[#365B43] mt-0.5">
                    Existing certificates only. No event registration, profile
                    edits, or new submissions.
                  </p>
                </div>

                <p className="mt-4 text-xs text-gray-500">
                  Access expires automatically. The alumnus will receive an email
                  with sign-in instructions.
                </p>
              </>
            ) : (
              <div className="mt-4 space-y-3">
                <p className="text-xs text-gray-600">
                  No temporary read-only certificate access will be granted.
                </p>

                <div>
                  <label
                    htmlFor="petition-rejection-reason"
                    className="block text-[11px] font-semibold text-gray-700 mb-1.5"
                  >
                    Reason for rejection{' '}
                    <span className="text-rose-600">*</span>
                  </label>
                  <textarea
                    id="petition-rejection-reason"
                    rows={3}
                    value={rejectionReason}
                    onChange={(e) => {
                      setRejectionReason(e.target.value);
                      if (rejectionError) setRejectionError('');
                    }}
                    placeholder="Please provide additional proof of alumni identity."
                    className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-xs text-gray-800 placeholder:text-gray-400 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none resize-none"
                  />
                  {rejectionError ? (
                    <p className="text-[11px] font-medium text-rose-600 mt-1">
                      {rejectionError}
                    </p>
                  ) : (
                    <p className="text-[11px] text-gray-400 mt-1">
                      This reason will be included in the notification email.
                    </p>
                  )}
                </div>
              </div>
            )}

            <div className="mt-6 flex items-center justify-end gap-2.5 pt-3 border-t border-gray-100">
              <button
                type="button"
                onClick={closeReviewModal}
                disabled={isProcessingModal}
                className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-45 transition cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleConfirmReviewPetition}
                disabled={isProcessingModal}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 transition cursor-pointer ${
                  isApprovingModal
                    ? 'bg-[#1D4B2C] hover:bg-[#153921]'
                    : 'bg-[#c53b2b] hover:bg-[#a93022]'
                }`}
              >
                {isProcessingModal && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>
                  {isApprovingModal ? 'Approve access' : 'Reject petition'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}