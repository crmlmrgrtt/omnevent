import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  XCircle,
  Clock,
  Search,
  Users,
  AlertTriangle,
  Receipt,
  RefreshCw,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

function normalizeSchoolYear(sy = '') {
  return String(sy || '')
    .replace(/\s*[–—-]\s*/g, '-')
    .trim();
}

function formatDisplaySY(sy = '') {
  const clean = normalizeSchoolYear(sy);
  return clean.includes('-') ? clean.replace('-', ' – ') : clean;
}

function formatDateTimePHT(isoTimestamp) {
  if (!isoTimestamp) return '—';
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('en-US', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function getStudentUser(row) {
  if (!row || typeof row !== 'object') return null;

  const candidates = [
    row.users,
    row.user,
    row.student,
    row.students,
  ];

  for (const cand of candidates) {
    if (Array.isArray(cand) && cand[0] && typeof cand[0] === 'object') {
      return cand[0];
    }
    if (cand && typeof cand === 'object') {
      return cand;
    }
  }

  if (
    row.first_name ||
    row.last_name ||
    row.fullname ||
    row.full_name ||
    row.student_name ||
    row.dwcc_id_number
  ) {
    return row;
  }

  return null;
}

function formatStudentName(row, userObj) {
  const src = userObj || row || {};
  const combined = `${src.first_name || ''} ${src.last_name || ''}`.trim();
  if (combined) return combined;

  const singleName = String(
    src.fullname ||
      src.full_name ||
      src.student_name ||
      src.name ||
      row?.fullname ||
      row?.full_name ||
      row?.student_name ||
      ''
  ).trim();
  if (singleName) return singleName;

  const sid = row?.student_id ?? src?.user_id ?? src?.student_id;
  return sid != null && sid !== '' ? `Student #${sid}` : 'Unknown Student';
}

function isPendingStatus(status = '') {
  return String(status || '').trim().toLowerCase().includes('pending');
}

function isRejectedStatus(status = '') {
  return String(status || '').trim().toLowerCase().includes('reject');
}

export default function RegisteredParticipants() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const eventId = String(searchParams.get('eventId') || '').trim();
  const schoolYearParam = normalizeSchoolYear(searchParams.get('sy') || '');
  const semesterParam = String(searchParams.get('sem') || '').trim();

  const [eventInfo, setEventInfo] = useState(null);
  const [registrations, setRegistrations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionKey, setActionKey] = useState(null);
  const [statusTab, setStatusTab] = useState('all'); // 'all' | 'pending' | 'registered' | 'rejected'
  const [searchQuery, setSearchQuery] = useState('');
  const [banner, setBanner] = useState(null);

  // Receipt Viewer Modal State
  const [receiptModal, setReceiptModal] = useState({
    open: false,
    loading: false,
    url: '',
    filePath: '',
    studentName: '',
    refNo: '',
    error: '',
  });

  const departmentName =
    profile?.departments?.department_name || 'Department Workspace';

  const backToAttendanceUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (schoolYearParam) params.set('sy', schoolYearParam);
    if (semesterParam) params.set('sem', semesterParam);
    const qs = params.toString();
    return qs ? `/officers/attendance?${qs}` : '/officers/attendance';
  }, [schoolYearParam, semesterParam]);

  const loadParticipants = useCallback(async () => {
    if (!eventId) {
      setRegistrations([]);
      setEventInfo(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setBanner(null);

    try {
      const res = await callProxy('getEventAttendanceAndRegs', {
        eventId,
        event_id: eventId,
        schoolYear: schoolYearParam || undefined,
        school_year: schoolYearParam || undefined,
        semester: semesterParam || undefined,
      });

      const payload = res?.data ?? res ?? {};
      const list = Array.isArray(payload?.registrations)
        ? payload.registrations
        : Array.isArray(payload)
        ? payload
        : [];

      setRegistrations(list);
      if (payload?.event) {
        setEventInfo(payload.event);
      }
    } catch (err) {
      setRegistrations([]);
      setBanner({
        type: 'error',
        text: `Failed to load participants: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setLoading(false);
    }
  }, [eventId, schoolYearParam, semesterParam]);

  useEffect(() => {
    loadParticipants();
  }, [loadParticipants]);

  const handleViewReceipt = useCallback(async (row, fullName, refNo) => {
    const rowId = row?.registration_id ?? row?.id;
    const receiptPath = row?.receipt_file_path || row?.receiptFilePath || '';
    if (!receiptPath && !rowId) return;

    setReceiptModal({
      open: true,
      loading: true,
      url: '',
      filePath: receiptPath,
      studentName: fullName,
      refNo,
      error: '',
    });

    try {
      const res = await callProxy('getPaymentReceiptUrl', {
        registrationId: rowId,
        registration_id: rowId,
        receiptFilePath: receiptPath,
        receipt_file_path: receiptPath,
      });

      const payload = res?.data ?? res ?? {};
      const resolvedUrl = payload?.signedUrl || payload?.url || '';

      if (res?.error || !resolvedUrl) {
        setReceiptModal((prev) => ({
          ...prev,
          loading: false,
          error: res?.error || 'Could not load receipt file.',
        }));
        return;
      }

      setReceiptModal((prev) => ({
        ...prev,
        loading: false,
        url: resolvedUrl,
        error: '',
      }));
    } catch (err) {
      setReceiptModal((prev) => ({
        ...prev,
        loading: false,
        error: `Failed to open receipt: ${err?.message || 'Unknown error'}`,
      }));
    }
  }, []);

  const handleDecision = async (row, nextStatus) => {
    const regId = row?.registration_id ?? row?.id;
    if (!regId || !eventId || !profile?.user_id) return;

    setActionKey(regId);
    setBanner(null);

    try {
      const res = await callProxy('validateEventRegistration', {
        registrationId: regId,
        registration_id: regId,
        eventId,
        event_id: eventId,
        studentId: row.student_id,
        student_id: row.student_id,
        status: nextStatus,
        registration_status: nextStatus,
        officerId: profile.user_id,
        verified_by_officer_id: profile.user_id,
      });

      if (res?.error) {
        setBanner({
          type: 'error',
          text: res.error,
        });
        return;
      }

      setRegistrations((prev) =>
        prev.map((item) => {
          const itemKey = item?.registration_id ?? item?.id;
          if (itemKey !== regId) return item;
          return {
            ...item,
            registration_status: nextStatus,
            verified_by_officer_id: profile.user_id,
          };
        })
      );

      setBanner({
        type: 'success',
        text: `Updated registration #${regId} to "${nextStatus}".`,
      });

      await loadParticipants();
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Could not update registration: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setActionKey(null);
    }
  };

  const pendingRegistrations = useMemo(
    () => registrations.filter((r) => isPendingStatus(r?.registration_status)),
    [registrations]
  );

  const confirmedRegistrations = useMemo(
    () =>
      registrations.filter(
        (r) =>
          String(r?.registration_status || '').trim().toLowerCase() ===
          'registered'
      ),
    [registrations]
  );

  const rejectedRegistrations = useMemo(
    () => registrations.filter((r) => isRejectedStatus(r?.registration_status)),
    [registrations]
  );

  const filteredRegistrations = useMemo(() => {
    const base =
      statusTab === 'pending'
        ? pendingRegistrations
        : statusTab === 'registered'
        ? confirmedRegistrations
        : statusTab === 'rejected'
        ? rejectedRegistrations
        : registrations;

    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;

    return base.filter((row) => {
      const u = getStudentUser(row);
      const displayName = formatStudentName(row, u).toLowerCase();
      const extraName = String(
        u?.fullname || u?.full_name || row?.fullname || row?.full_name || ''
      ).toLowerCase();
      const dwccId = String(
        u?.dwcc_id_number || row?.dwcc_id_number || ''
      ).toLowerCase();
      const refNo = String(
        row?.payment_reference_no || row?.paymentReferenceNo || ''
      ).toLowerCase();
      const statusStr = String(row?.registration_status || '').toLowerCase();
      return (
        displayName.includes(q) ||
        extraName.includes(q) ||
        dwccId.includes(q) ||
        refNo.includes(q) ||
        statusStr.includes(q)
      );
    });
  }, [
    statusTab,
    pendingRegistrations,
    confirmedRegistrations,
    rejectedRegistrations,
    registrations,
    searchQuery,
  ]);

  const headerSelectors = (
    <div className="flex items-center gap-5 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-3.5 py-1.5">
      <div>
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          Academic Year
        </p>
        <p className="text-xs font-bold text-gray-900 mt-1">
          {schoolYearParam ? formatDisplaySY(schoolYearParam) : 'All Terms'}
        </p>
      </div>

      <div className="h-6 w-px bg-[#C6DFCF]" />

      <div>
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          Semester
        </p>
        <p className="text-xs font-bold text-gray-900 mt-1">
          {semesterParam || 'All Semesters'}
        </p>
      </div>
    </div>
  );

  return (
    <SidebarLayout
      portalLabel="OFFICER PORTAL"
      navItems={OFFICER_NAV_ITEMS}
      headerCenter={headerSelectors}
      footerTagline="DWCC · Campus management"
    >
      <div className="space-y-6">
        {/* PAGE HEADER */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 rounded-2xl border border-[#DCE8E0] bg-gradient-to-r from-[#F7FAF8] via-white to-white p-5 sm:p-6 shadow-2xs">
          <div>
            <div className="inline-flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#1D4B2C]" />
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                {departmentName}
              </p>
            </div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
              Registered &amp; Pending Participants
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Event ID:{' '}
              <span className="font-mono font-bold text-gray-800">
                {eventId || 'No event selected'}
              </span>
              {eventInfo?.title ? ` · ${eventInfo.title}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap shrink-0">
            <button
              type="button"
              onClick={loadParticipants}
              disabled={loading || !eventId}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#1D4B2C] text-xs font-semibold text-gray-700 hover:text-[#1D4B2C] transition-colors disabled:opacity-45 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={() => navigate(backToAttendanceUrl)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#1D4B2C] text-xs font-semibold text-gray-700 hover:text-[#1D4B2C] transition-colors shadow-2xs cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Attendance</span>
            </button>
          </div>
        </div>

        {/* SUMMARY CARDS */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs">
            <p className="text-xs font-semibold text-gray-600">
              Pending Verification
            </p>
            <p className="text-3xl font-extrabold text-amber-800 mt-2 tabular-nums">
              {loading ? '—' : pendingRegistrations.length}
            </p>
            <p className="text-[11px] text-gray-400 mt-1">
              Awaiting officer approval or rejection
            </p>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs">
            <p className="text-xs font-semibold text-gray-600">
              Confirmed Registered
            </p>
            <p className="text-3xl font-extrabold text-[#1D4B2C] mt-2 tabular-nums">
              {loading ? '—' : confirmedRegistrations.length}
            </p>
            <p className="text-[11px] text-gray-400 mt-1">
              Eligible for RFID check-in
            </p>
          </div>

          <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs">
            <p className="text-xs font-semibold text-gray-600">
              Total Submissions
            </p>
            <p className="text-3xl font-extrabold text-gray-900 mt-2 tabular-nums">
              {loading ? '—' : registrations.length}
            </p>
            <p className="text-[11px] text-gray-400 mt-1 tabular-nums">
              {rejectedRegistrations.length} rejected
            </p>
          </div>
        </div>

        {banner && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-medium flex items-center gap-2.5 ${
              banner.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-[#F2F7F4] border-[#C6DFCF] text-[#1D4B2C]'
            }`}
          >
            {banner.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{banner.text}</span>
          </div>
        )}

        {/* PARTICIPANTS TABLE SECTION */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-gray-100">
            <div className="flex items-center gap-2 flex-wrap">
              {[
                { id: 'all', label: `All (${registrations.length})` },
                {
                  id: 'pending',
                  label: `Pending (${pendingRegistrations.length})`,
                },
                {
                  id: 'registered',
                  label: `Registered (${confirmedRegistrations.length})`,
                },
                {
                  id: 'rejected',
                  label: `Rejected (${rejectedRegistrations.length})`,
                },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusTab(tab.id)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer tabular-nums ${
                    statusTab === tab.id
                      ? 'bg-[#1D4B2C] text-white'
                      : 'bg-[#F2F7F4] text-gray-700 hover:bg-[#E1EFE6]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-72">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, DWCC ID, or ref #"
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] focus:bg-white text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
              />
            </div>
          </div>

          <div className="overflow-x-auto border border-gray-200/90 rounded-xl">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                  <th className="py-3.5 px-4">Student Name</th>
                  <th className="py-3.5 px-3">DWCC ID</th>
                  <th className="py-3.5 px-3">Payment / Receipt</th>
                  <th className="py-3.5 px-3">Submitted (PHT)</th>
                  <th className="py-3.5 px-3">Status</th>
                  <th className="py-3.5 px-4 text-right">Officer Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {!eventId ? (
                  <tr>
                    <td colSpan="6" className="py-10 text-center text-gray-400">
                      Missing eventId parameter. Return to Attendance &amp;
                      Evaluation Control to pick an event.
                    </td>
                  </tr>
                ) : loading ? (
                  <tr>
                    <td colSpan="6" className="py-10 text-center text-gray-400">
                      Loading participants...
                    </td>
                  </tr>
                ) : filteredRegistrations.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="py-10 text-center text-gray-400">
                      No participant records match this filter.
                    </td>
                  </tr>
                ) : (
                  filteredRegistrations.map((row, idx) => {
                    const u = getStudentUser(row);
                    const fullName = formatStudentName(row, u);
                    const dwccId = u?.dwcc_id_number || row?.dwcc_id_number || '—';
                    const statusLabel =
                      row.registration_status || 'Registered';
                    const pending = isPendingStatus(statusLabel);
                    const rejected = isRejectedStatus(statusLabel);
                    const rowId = row.registration_id ?? row.id;
                    const refNo =
                      row.payment_reference_no || row.paymentReferenceNo || '';
                    const receiptPath =
                      row.receipt_file_path || row.receiptFilePath || '';

                    return (
                      <tr
                        key={rowId}
                        className={
                          pending
                            ? 'bg-amber-50/40 hover:bg-amber-50/70 transition-colors'
                            : `${idx % 2 === 1 ? 'bg-[#FAFDFB]/60' : 'bg-white'} hover:bg-[#F7FAF8] transition-colors`
                        }
                      >
                        <td className="py-3.5 px-4 font-bold text-gray-900">
                          {fullName}
                        </td>
                        <td className="py-3.5 px-3 font-mono text-gray-600">
                          {dwccId}
                        </td>
                        <td className="py-3.5 px-3 text-gray-600">
                          {refNo || receiptPath ? (
                            <div className="space-y-1">
                              {refNo && (
                                <p className="font-mono text-[11px] font-semibold text-gray-800">
                                  Ref: {refNo}
                                </p>
                              )}
                              {receiptPath && (
                                <div className="space-y-1">
                                  <p className="text-[10px] text-gray-400 font-mono break-all">
                                    {receiptPath}
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleViewReceipt(row, fullName, refNo)
                                    }
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#DCE8E0] bg-[#F2F7F4] hover:bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-bold transition-colors cursor-pointer"
                                  >
                                    <Receipt className="w-3 h-3 shrink-0" />
                                    <span>View Receipt</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[11px] text-gray-400">
                              Free / None
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-3 font-mono text-gray-600 whitespace-nowrap tabular-nums">
                          {formatDateTimePHT(
                            row.registration_timestamp || row.created_at
                          )}
                        </td>
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          {pending ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FBF4E4] text-[#8A5D10] border border-[#F1E1BE] text-[11px] font-semibold">
                              <Clock className="w-3 h-3" />
                              <span>{statusLabel}</span>
                            </span>
                          ) : rejected ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-red-50 text-red-700 border border-red-200/80 text-[11px] font-semibold">
                              <XCircle className="w-3 h-3" />
                              <span>{statusLabel}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F2F7F4] text-[#1D4B2C] border border-[#DCE8E0] text-[11px] font-semibold">
                              <Users className="w-3 h-3" />
                              <span>{statusLabel}</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          {pending ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={actionKey === rowId}
                                onClick={() =>
                                  handleDecision(row, 'Registered')
                                }
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-[11px] font-bold transition-colors disabled:opacity-45 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Approve</span>
                              </button>
                              <button
                                type="button"
                                disabled={actionKey === rowId}
                                onClick={() =>
                                  handleDecision(row, 'Payment Rejected')
                                }
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold transition-colors disabled:opacity-45 cursor-pointer"
                              >
                                <XCircle className="w-3 h-3" />
                                <span>Reject</span>
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-gray-400">
                              Reviewed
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
        </section>
      </div>

      {/* RECEIPT PREVIEW MODAL */}
      {receiptModal.open && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-gray-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-4 pb-3 border-b border-gray-100">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                  Proof of Payment Receipt
                </p>
                <h2 className="text-base font-bold text-gray-900 mt-0.5">
                  {receiptModal.studentName || 'Student Receipt'}
                </h2>
                <p className="text-[11px] text-gray-500 mt-0.5 font-mono break-all">
                  {receiptModal.refNo ? `Ref: ${receiptModal.refNo} · ` : ''}
                  {receiptModal.filePath}
                </p>
              </div>

              <button
                type="button"
                onClick={() =>
                  setReceiptModal((prev) => ({ ...prev, open: false }))
                }
                className="px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#1D4B2C] text-xs font-semibold text-gray-600 hover:text-[#1D4B2C] transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] p-4 min-h-64 flex items-center justify-center overflow-auto">
              {receiptModal.loading ? (
                <p className="text-xs text-gray-400">
                  Loading receipt preview...
                </p>
              ) : receiptModal.error ? (
                <p className="text-xs font-medium text-red-600">
                  {receiptModal.error}
                </p>
              ) : /\.pdf($|\?)/i.test(receiptModal.filePath) ||
                /\.pdf($|\?)/i.test(receiptModal.url) ? (
                <iframe
                  src={receiptModal.url}
                  title="Payment Receipt PDF"
                  className="w-full h-96 rounded-lg border border-gray-200 bg-white"
                />
              ) : (
                <img
                  src={receiptModal.url}
                  alt="Uploaded payment receipt"
                  className="max-h-96 w-auto rounded-lg object-contain"
                />
              )}
            </div>

            {receiptModal.url && !receiptModal.loading && (
              <div className="flex items-center justify-end gap-2">
                <a
                  href={receiptModal.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-bold transition-colors"
                >
                  <span>Open Full File in New Tab</span>
                </a>
              </div>
            )}
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}