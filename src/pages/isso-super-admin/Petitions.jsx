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
  const [processingId, setProcessingId] = useState(null);
  const [banner, setBanner] = useState(null);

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

  const fetchPetitions = useCallback(async () => {
    const userId = profile?.user_id;
    if (!userId) return;

    const seq = ++fetchSeqRef.current;
    if (!hasLoadedOnceRef.current) {
      setLoading(true);
    }

    try {
      const data = await callProxy('getIssoPetitionsData');
      if (seq !== fetchSeqRef.current) return;

      setPetitions(Array.isArray(data?.petitions) ? data.petitions : []);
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
      }
    }
  }, [profile?.user_id]);

  useEffect(() => {
    fetchPetitions();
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

    return { pending, approved, rejected };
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

      const reviewResult = await callProxy('reviewIssoAccountPetition', payload);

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
      await fetchPetitions();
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

  const tabs = [
    { key: 'Pending', label: 'Pending', count: tabCounts.pending },
    { key: 'Approved', label: 'Approved', count: tabCounts.approved },
    { key: 'Rejected', label: 'Rejected', count: tabCounts.rejected },
  ];

  const modalPetition = reviewModal?.petition || null;
  const isApprovingModal = reviewModal?.decision === 'Approved';
  const isProcessingModal =
    modalPetition && processingId === modalPetition.petition_id;

  return (
    <SidebarLayout
      portalLabel="ISSO WORKSPACE"
      sectionLabel="ADMINISTRATION"
      navItems={ISSO_NAV_ITEMS}
      headerTitle="Alumni Reactivation Petitions"
      headerSubtitle="Review alumni requests for temporary certificate access."
      footerTagline="DWCC · Information Systems & Security Office"
    >
      <div className="space-y-5">
        {/* Page Heading */}
        <div>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900">
            Alumni Reactivation Petitions
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
            Review alumni requests for temporary certificate access.
          </p>
        </div>

        {/* Certificate Access Policy Callout */}
        <section className="rounded-xl border border-emerald-200/75 bg-emerald-50/40 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-gray-900">
            Certificate access only
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Approval grants temporary, read-only access to existing certificates for 7 days. Event registration and profile changes remain disabled.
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

        {/* Status Tabs Row */}
        <div className="flex items-center gap-7 border-b border-gray-200/80 text-xs sm:text-sm">
          {tabs.map((tab) => {
            const isSelected = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`relative pb-2.5 inline-flex items-center gap-1.5 transition ${
                  isSelected
                    ? 'font-semibold text-gray-900'
                    : 'font-normal text-gray-500 hover:text-gray-800'
                }`}
              >
                <span>{tab.label}</span>
                <span className="text-xs text-gray-400 tabular-nums">
                  {tab.count}
                </span>
                {isSelected && (
                  <span className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-emerald-700 rounded-full" />
                )}
              </button>
            );
          })}
        </div>

        {/* Queue Summary & Search Input */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-xs text-gray-500 tabular-nums">
            {loading
              ? 'Loading petitions...'
              : `${visiblePetitions.length} ${
                  activeTab === 'Pending'
                    ? 'petitions awaiting review'
                    : `${activeTab.toLowerCase()} petitions`
                }`}
          </p>

          <div className="relative w-full sm:w-60">
            <Search className="h-3.5 w-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name or DWCC ID"
              className="w-full rounded-lg border border-gray-200 bg-white pl-8 pr-3 py-1.5 text-xs text-gray-900 placeholder:text-gray-400 focus:border-emerald-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Petitions Table Card */}
        <section className="rounded-xl border border-gray-200/85 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-emerald-50/45 border-b border-gray-200/70 text-[11px] font-medium text-gray-500">
                  <th className="py-3 px-4 font-medium">Alumnus / Alumna</th>
                  <th className="py-3 px-4 font-medium">Department</th>
                  <th className="py-3 px-4 font-medium">Request details</th>
                  <th className="py-3 px-4 font-medium text-right pr-6">
                    Actions
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-gray-100 text-xs sm:text-[13px]">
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
                  visiblePetitions.map((pet) => {
                    const isBusy = processingId === pet.petition_id;
                    const isPending =
                      (pet.petition_status || 'Pending') === 'Pending';

                    return (
                      <tr
                        key={pet.petition_id}
                        className="hover:bg-gray-50/70 transition-colors align-middle"
                      >
                        {/* Alumnus / Alumna */}
                        <td className="py-4 px-4 whitespace-nowrap">
                          <div className="font-semibold text-gray-900">
                            {pet.fullname}
                          </div>
                          <div className="text-[11px] text-gray-400 mt-0.5 tabular-nums">
                            {pet.dwcc_id_number} ·{' '}
                            {pet.active_email || pet.email}
                          </div>
                          {pet.active_email &&
                            pet.email &&
                            pet.active_email !== pet.email && (
                              <div className="text-[10px] text-gray-400 tabular-nums">
                                Former DWCC: {pet.email}
                              </div>
                            )}
                        </td>

                        {/* Department */}
                        <td className="py-4 px-4 whitespace-nowrap">
                          <div className="text-xs text-gray-700">
                            {getDepartmentLabel(pet)}
                          </div>
                          <div className="text-[11px] font-medium text-emerald-700 mt-0.5">
                            {pet.identity_verified
                              ? 'Identity verified'
                              : 'Unverified'}
                          </div>
                        </td>

                        {/* Request details */}
                        <td className="py-4 px-4">
                          <div className="text-xs text-gray-700">
                            {pet.reason}
                          </div>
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
                        <td className="py-4 px-4 pr-6 text-right whitespace-nowrap">
                          {isPending ? (
                            <div className="inline-flex items-center justify-end gap-3">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openReviewModal(pet, 'Approved')}
                                className="inline-flex items-center justify-center rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 transition disabled:opacity-50"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openReviewModal(pet, 'Rejected')}
                                className="text-xs font-medium text-rose-600 hover:text-rose-700 hover:underline disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span
                              className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-[11px] font-medium ${
                                pet.petition_status === 'Approved'
                                  ? 'border-emerald-200/80 bg-emerald-50 text-emerald-700'
                                  : 'border-rose-200/80 bg-rose-50 text-rose-700'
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

          {/* Table Footer */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 py-3 border-t border-gray-100 bg-white text-xs text-gray-400">
            <span className="tabular-nums">
              Showing all {visiblePetitions.length}{' '}
              {activeTab.toLowerCase()} petitions
            </span>

            <div className="flex items-center gap-1.5">
              <label htmlFor="petition-sort" className="text-gray-400">
                Sort:
              </label>
              <select
                id="petition-sort"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
                className="bg-transparent text-xs font-medium text-gray-600 focus:outline-none cursor-pointer"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </select>
            </div>
          </div>
        </section>
      </div>

      {/* Approve / Reject Reactivation Pop-up */}
      {modalPetition && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="petition-modal-title"
        >
          <div className="w-full max-w-[470px] rounded-2xl border border-gray-200/90 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3
                  id="petition-modal-title"
                  className="text-lg font-bold tracking-tight text-gray-900"
                >
                  {isApprovingModal
                    ? 'Approve reactivation?'
                    : 'Reject reactivation?'}
                </h3>
                <p className="text-xs text-gray-400 mt-0.5 tabular-nums">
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
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 disabled:opacity-45 transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isApprovingModal ? (
              <>
                <div className="mt-4 rounded-xl border border-gray-200/80 bg-[#f6f8f7] px-4 py-3.5">
                  <p className="text-xs font-semibold text-gray-800">
                    Temporary, read-only certificate access
                  </p>
                  <p className="text-xs text-gray-500 mt-1 tabular-nums">
                    Access: {formatAccessWindowLabel(new Date().toISOString())}
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Existing certificates only. No event registration, profile edits, or new submissions.
                  </p>
                </div>

                <p className="mt-4 text-xs text-gray-400">
                  Access expires automatically. The alumnus will receive an email with sign-in instructions.
                </p>
              </>
            ) : (
              <div className="mt-4 space-y-3">
                <p className="text-xs sm:text-[13px] text-gray-600">
                  No temporary read-only certificate access will be granted.
                </p>

                <div>
                  <label
                    htmlFor="petition-rejection-reason"
                    className="block text-xs font-semibold text-gray-800 mb-1.5"
                  >
                    Reason for rejection <span className="text-rose-600">*</span>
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
                    className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-xs sm:text-[13px] text-gray-800 placeholder:text-gray-400 focus:border-emerald-600 focus:outline-none resize-none"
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

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={closeReviewModal}
                disabled={isProcessingModal}
                className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-45 transition"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleConfirmReviewPetition}
                disabled={isProcessingModal}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium text-white disabled:opacity-50 transition ${
                  isApprovingModal
                    ? 'bg-[#1d7a46] hover:bg-[#166238]'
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