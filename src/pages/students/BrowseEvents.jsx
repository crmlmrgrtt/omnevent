import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Award,
  ClipboardCheck,
  CheckCircle2,
  X,
  Receipt,
  CreditCard,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const STUDENT_NAV_ITEMS = [
  { label: 'Events', to: '/students/events', icon: Calendar },
  { label: 'Evaluations', to: '/students/evaluations', icon: ClipboardCheck },
  { label: 'Certificates', to: '/students/certificates', icon: Award },
];

function formatTime12h(timeStr) {
  if (!timeStr) return '';
  const [hStr, mStr] = String(timeStr).split(':');
  const h = parseInt(hStr, 10);
  const m = mStr || '00';
  if (Number.isNaN(h)) return timeStr;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${m} ${suffix}`;
}

function formatDateDisplay(value) {
  if (!value) return 'TBA';
  const str = String(value);
  const dateOnlyMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const [, y, m, d] = dateOnlyMatch.map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  const dt = new Date(str);
  if (Number.isNaN(dt.getTime())) return str;
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatShortDate(value) {
  if (!value) return '';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

function formatFeeAmount(amount) {
  const num = Number(amount || 0);
  return num.toLocaleString('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: 2,
  });
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read receipt file.'));
    reader.readAsDataURL(file);
  });
}

function getApprovedClearance(ev) {
  const clearances = Array.isArray(ev?.facility_clearances)
    ? ev.facility_clearances
    : ev?.facility_clearances
    ? [ev.facility_clearances]
    : [];

  return (
    clearances.find((c) => c.clearance_status === 'Approved') ||
    clearances[0] ||
    null
  );
}

function isEventClosed(ev, now = new Date()) {
  if (!ev) return false;

  const statusText = String(ev.approval_status || ev.status || '')
    .trim()
    .toLowerCase();
  if (
    ['closed', 'completed', 'ended', 'cancelled', 'archived'].includes(
      statusText
    )
  ) {
    return true;
  }

  if (ev.is_closed === true || ev.isClosed === true) {
    return true;
  }

  if (ev.registration_deadline) {
    const deadlineDt = new Date(ev.registration_deadline);
    if (!Number.isNaN(deadlineDt.getTime()) && deadlineDt < now) {
      return true;
    }
  }

  const clearance = getApprovedClearance(ev);
  if (clearance?.event_date) {
    const dateStr = String(clearance.event_date).trim();
    const dateOnlyMatch = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      const [, y, m, d] = dateOnlyMatch.map(Number);
      const endTimeParts = String(clearance.end_time || '23:59:59').split(':');
      const endH = parseInt(endTimeParts[0], 10);
      const endM = parseInt(endTimeParts[1], 10);
      const eventEnd = new Date(
        y,
        m - 1,
        d,
        Number.isNaN(endH) ? 23 : endH,
        Number.isNaN(endM) ? 59 : endM,
        59
      );
      if (eventEnd < now) return true;
    } else {
      const eventDt = new Date(dateStr);
      if (!Number.isNaN(eventDt.getTime()) && eventDt < now) {
        return true;
      }
    }
  }

  return false;
}

function getEventScheduleAndVenue(ev) {
  const approvedClearance = getApprovedClearance(ev);

  const venueObj = approvedClearance?.venues
    ? Array.isArray(approvedClearance.venues)
      ? approvedClearance.venues[0]
      : approvedClearance.venues
    : null;

  const scheduleLabel = approvedClearance?.event_date
    ? `${formatDateDisplay(approvedClearance.event_date)}${
        approvedClearance.start_time
          ? ` · ${formatTime12h(approvedClearance.start_time)}${
              approvedClearance.end_time
                ? ` – ${formatTime12h(approvedClearance.end_time)}`
                : ''
            }`
          : ''
      }`
    : ev?.registration_deadline
    ? `Closes ${formatDateDisplay(ev.registration_deadline)}`
    : 'Schedule TBA';

  const venueLabel =
    venueObj?.venue_name ||
    (/\[Modality:\s*Online\]/i.test(ev?.description || '')
      ? 'Online Session'
      : 'DWCC Campus Venue');

  return { scheduleLabel, venueLabel };
}

function getRegistrationBadgeStyle(status) {
  const s = String(status || '').toLowerCase();
  if (s.includes('pending')) {
    return 'bg-amber-50 text-amber-800 border border-amber-200/80';
  }
  if (s.includes('rejected') || s.includes('cancelled')) {
    return 'bg-red-50 text-red-700 border border-red-200/80';
  }
  return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]';
}

export default function BrowseEvents() {
  const { profile } = useAuth();
  const [activeTab, setActiveTab] = useState('available'); // 'available' | 'registrations'
  const [availableEvents, setAvailableEvents] = useState([]);
  const [registrations, setRegistrations] = useState([]);
  const [loadingEvents, setLoadingEvents] = useState(true);
  const [registeringId, setRegisteringId] = useState(null);
  const [cancellingRegId, setCancellingRegId] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [notifRefreshKey, setNotifRefreshKey] = useState(0);

  // Paid event modal state
  const [pendingPaidEvent, setPendingPaidEvent] = useState(null);
  const [paymentReferenceNo, setPaymentReferenceNo] = useState('');
  const [receiptFile, setReceiptFile] = useState(null);
  const [receiptFilePath, setReceiptFilePath] = useState('');
  const [modalError, setModalError] = useState('');

  const fetchEventsAndRegistrations = useCallback(async () => {
    if (!profile?.user_id) return;
    setLoadingEvents(true);

    try {
      const payload = await callProxy('getStudentEventsAndRegistrations', {
        userId: profile.user_id,
        departmentId: profile.department_id,
      });

      const rawEvents = Array.isArray(payload?.events) ? payload.events : [];
      const myRegs = Array.isArray(payload?.registrations)
        ? payload.registrations
        : [];

      // Enforce published status & audience scope on client as well
      const eligiblePublished = rawEvents.filter((ev) => {
        const isPublished =
          String(ev?.approval_status || '').trim() === 'Published';
        const scope = String(ev?.audience_scope || '').trim().toLowerCase();
        const isOpenToAll =
          scope === 'open to all dwcc' ||
          scope === 'campus-wide' ||
          scope === 'all';
        const isSameDept =
          profile?.department_id &&
          Number(ev?.organizing_department_id) === Number(profile.department_id);

        return isPublished && (isOpenToAll || isSameDept);
      });

      setAvailableEvents(eligiblePublished);
      setRegistrations(myRegs);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `Failed to load events: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setLoadingEvents(false);
    }
  }, [profile?.user_id, profile?.department_id]);

  useEffect(() => {
    fetchEventsAndRegistrations();
  }, [fetchEventsAndRegistrations]);

  const activeRegistrationByEventId = useMemo(() => {
    const map = new Map();
    registrations.forEach((reg) => {
      const statusLower = String(reg?.registration_status || '')
        .trim()
        .toLowerCase();
      if (statusLower !== 'cancelled' && !map.has(String(reg.event_id))) {
        map.set(String(reg.event_id), reg);
      }
    });
    return map;
  }, [registrations]);

  const submitRegistration = async (ev, paymentDetails = {}) => {
    if (!profile?.user_id || !ev?.event_id) return;
    setRegisteringId(ev.event_id);
    setFeedback(null);
    setModalError('');

    try {
      const res = await callProxy('registerForStudentEvent', {
        eventId: ev.event_id,
        event_id: ev.event_id,
        studentId: profile.user_id,
        payment_reference_no: paymentDetails.paymentReferenceNo || null,
        paymentReferenceNo: paymentDetails.paymentReferenceNo || null,
        receipt_file_path: paymentDetails.receiptFilePath || null,
        receiptFilePath: paymentDetails.receiptFilePath || null,
      });

      const isPendingPayment =
        res?.registration_status === 'Pending Payment Verification';

      setFeedback({
        type: 'success',
        text: isPendingPayment
          ? 'Proof of payment submitted! Your registration is now Pending Payment Verification.'
          : 'Successfully registered! Present your DWCC ID at the RFID station on event day.',
      });

      setNotifRefreshKey((k) => k + 1);
      setPendingPaidEvent(null);
      setPaymentReferenceNo('');
      setReceiptFile(null);
      setReceiptFilePath('');
      await fetchEventsAndRegistrations();
    } catch (err) {
      const errText = `Registration failed: ${err?.message || 'Unknown error'}`;
      if (pendingPaidEvent) {
        setModalError(errText);
      } else {
        setFeedback({ type: 'error', text: errText });
      }
    } finally {
      setRegisteringId(null);
    }
  };

  const handleRegisterClick = async (ev) => {
    const fee = Number(ev?.registration_fee ?? ev?.registrationFee ?? 0);
    const isPaid = Boolean(ev?.is_paid_event ?? ev?.isPaidEvent) || fee > 0;

    if (isPaid) {
      setPendingPaidEvent({ ...ev, feeAmount: fee });
      setPaymentReferenceNo('');
      setReceiptFile(null);
      setReceiptFilePath('');
      setModalError('');
      return;
    }

    await submitRegistration(ev);
  };

  const handleCancelRegistration = async (reg) => {
    const regKey = reg?.registration_id ?? reg?.event_id;
    if (!profile?.user_id || !regKey) return;

    if (reg.isPastEvent || isEventClosed(reg.event)) {
      setFeedback({
        type: 'error',
        text: 'This event is already closed. Registration can no longer be cancelled.',
      });
      return;
    }

    const eventTitle = reg?.event?.title || reg?.event_id || 'this event';
    const confirmed = window.confirm(
      `Cancel your registration for "${eventTitle}"?`
    );
    if (!confirmed) return;

    setCancellingRegId(regKey);
    setFeedback(null);

    try {
      await callProxy('cancelStudentRegistration', {
        registrationId: reg.registration_id,
        registration_id: reg.registration_id,
        eventId: reg.event_id,
        studentId: profile.user_id,
      });

      setFeedback({
        type: 'success',
        text: `Registration for "${eventTitle}" has been cancelled.`,
      });
      setNotifRefreshKey((k) => k + 1);
      await fetchEventsAndRegistrations();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `Failed to cancel registration: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setCancellingRegId(null);
    }
  };

  const handlePaidModalSubmit = async (e) => {
    e.preventDefault();
    if (!pendingPaidEvent) return;

    const cleanRef = paymentReferenceNo.trim();

    if (!cleanRef && !receiptFile) {
      setModalError(
        'Please enter a payment reference number or upload a proof-of-payment receipt.'
      );
      return;
    }

    setRegisteringId(pendingPaidEvent.event_id);
    setModalError('');

    try {
      let uploadedStoragePath = null;

      if (receiptFile) {
        const base64Data = await fileToBase64(receiptFile);
        const uploadRes = await callProxy('uploadPaymentReceipt', {
          eventId: pendingPaidEvent.event_id,
          studentId: profile.user_id,
          fileName: receiptFile.name,
          contentType: receiptFile.type || 'application/octet-stream',
          base64Data,
        });
        uploadedStoragePath = uploadRes?.filePath || null;
      }

      await submitRegistration(pendingPaidEvent, {
        paymentReferenceNo: cleanRef,
        receiptFilePath: uploadedStoragePath,
      });
    } catch (err) {
      setModalError(`Registration failed: ${err?.message || 'Unknown error'}`);
      setRegisteringId(null);
    }
  };

  const handleReceiptFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) {
      setReceiptFile(null);
      setReceiptFilePath('');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setModalError('Receipt file must be 5 MB or smaller.');
      e.target.value = '';
      return;
    }

    setModalError('');
    setReceiptFile(file);
    setReceiptFilePath(file.name);
  };

  return (
    <SidebarLayout
      key={notifRefreshKey}
      portalLabel="DWCC STUDENT PORTAL"
      navItems={STUDENT_NAV_ITEMS}
    >
      <div className="space-y-6">
        {/* Hero Header */}
        <div>
          <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
            EVENTS
          </p>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
            Discover what’s happening
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            Find your next campus experience and track all past and current registrations.
          </p>
        </div>

        {/* Underline Tabs */}
        <div className="border-b border-gray-200 flex items-center gap-7">
          <button
            type="button"
            onClick={() => setActiveTab('available')}
            className={`pb-3 text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'available'
                ? 'border-[#1D4B2C] text-gray-900'
                : 'border-transparent text-gray-500 hover:text-gray-900'
            }`}
          >
            Available Events ({availableEvents.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('registrations')}
            className={`pb-3 text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'registrations'
                ? 'border-[#1D4B2C] text-gray-900'
                : 'border-transparent text-gray-500 hover:text-gray-900'
            }`}
          >
            My Registrations ({registrations.length})
          </button>
        </div>

        {/* Feedback Alert */}
        {feedback && (
          <div
            className={`p-3 rounded-xl border text-xs font-medium flex items-center gap-2 ${
              feedback.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 text-[#1D4B2C] shrink-0" />
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Section Subheader */}
        <div className="flex items-center justify-between pt-1">
          <h2 className="text-sm font-bold text-gray-900">
            {activeTab === 'available'
              ? 'Published events available to you'
              : 'All past & current registrations'}
          </h2>
          <span className="text-xs text-gray-400">
            {activeTab === 'available'
              ? `${availableEvents.length} ${
                  availableEvents.length === 1 ? 'event' : 'events'
                }`
              : `${registrations.length} ${
                  registrations.length === 1 ? 'record' : 'records'
                }`}
          </span>
        </div>

        {/* AVAILABLE EVENTS TAB */}
        {activeTab === 'available' ? (
          loadingEvents ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-80 rounded-2xl border border-gray-100 bg-gray-50/70 animate-pulse"
                />
              ))}
            </div>
          ) : availableEvents.length === 0 ? (
            <div className="rounded-2xl border border-gray-200/80 p-10 text-center space-y-1">
              <p className="text-sm font-semibold text-gray-900">
                No published events available right now
              </p>
              <p className="text-xs text-gray-500">
                Check back soon for published departmental and open-to-all DWCC activities.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {availableEvents.map((ev) => {
                const activeRegs = (ev.event_registrations || []).filter(
                  (r) => r.registration_status !== 'Cancelled'
                ).length;
                const slotsLeft =
                  typeof ev.max_registration_limit === 'number' &&
                  ev.max_registration_limit > 0
                    ? Math.max(0, ev.max_registration_limit - activeRegs)
                    : null;

                const now = new Date();
                const deadlinePassed =
                  ev.registration_deadline &&
                  new Date(ev.registration_deadline) < now;
                const isFull = slotsLeft !== null && slotsLeft <= 0;
                const isClosed = Boolean(
                  deadlinePassed || isFull || isEventClosed(ev, now)
                );

                const myReg = activeRegistrationByEventId.get(String(ev.event_id));
                const isRegistered = Boolean(myReg);

                const fee = Number(
                  ev?.registration_fee ?? ev?.registrationFee ?? 0
                );
                const isPaid =
                  Boolean(ev?.is_paid_event ?? ev?.isPaidEvent) || fee > 0;

                const { scheduleLabel, venueLabel } = getEventScheduleAndVenue(ev);

                return (
                  <article
                    key={ev.event_id}
                    className="rounded-2xl border border-gray-200 bg-white overflow-hidden flex flex-col justify-between shadow-2xs hover:shadow-md transition-shadow"
                  >
                    <div>
                      {/* Top Event Banner */}
                      <div className="h-36 bg-[#E6EFEA] relative overflow-hidden">
                        {ev.banner_url ? (
                          <img
                            src={ev.banner_url}
                            alt={ev.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-[#1D4B2C] to-[#12331D] p-4 flex flex-col justify-between text-white">
                            <span className="text-[10px] font-bold tracking-wider uppercase text-emerald-300">
                              {ev.departments?.department_code || 'DWCC'} EVENT
                            </span>
                            <p className="text-sm font-bold leading-snug line-clamp-2">
                              {ev.title}
                            </p>
                          </div>
                        )}

                        {/* Fee & Scope Pill */}
                        <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold shadow-2xs ${
                              isPaid
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-white/95 text-[#1D4B2C]'
                            }`}
                          >
                            {isPaid ? formatFeeAmount(fee) : 'Free'}
                          </span>
                        </div>
                      </div>

                      {/* Card Body */}
                      <div className="p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11px] font-semibold text-[#1D4B2C]">
                            {ev.departments?.department_name || 'Department Event'}
                          </p>
                          <span className="text-[10px] font-medium text-gray-400">
                            {ev.audience_scope || 'Open to All DWCC'}
                          </span>
                        </div>

                        <h3 className="text-sm font-bold text-gray-900 leading-snug line-clamp-2 min-h-[2.5rem]">
                          {ev.title}
                        </h3>

                        {/* Date & Venue */}
                        <div className="space-y-1.5 pt-1 text-xs text-gray-500">
                          <p>{scheduleLabel}</p>
                          <p>{venueLabel}</p>
                        </div>
                      </div>
                    </div>

                    {/* Card Footer */}
                    <div className="px-4 pb-4 pt-2 flex items-end justify-between gap-2">
                      <div className="text-[11px] leading-snug">
                        {isClosed ? (
                          <>
                            <p className="font-semibold text-gray-500">
                              Registration closed
                            </p>
                            {ev.registration_deadline && (
                              <p className="text-gray-400">
                                Deadline passed ·{' '}
                                {formatShortDate(ev.registration_deadline)}
                              </p>
                            )}
                          </>
                        ) : (
                          <>
                            <p className="font-semibold text-[#1D4B2C]">
                              {slotsLeft !== null
                                ? `${slotsLeft} slots left`
                                : 'Open slots'}
                            </p>
                            {ev.registration_deadline && (
                              <p className="text-gray-400">
                                Register by{' '}
                                {formatShortDate(ev.registration_deadline)}
                              </p>
                            )}
                          </>
                        )}
                      </div>

                      {isRegistered ? (
                        <span className="px-3 py-2 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] text-xs font-semibold shrink-0">
                          {myReg.registration_status ===
                          'Pending Payment Verification'
                            ? 'Pending Payment'
                            : 'Registered'}
                        </span>
                      ) : isClosed ? (
                        <button
                          type="button"
                          disabled
                          className="px-3.5 py-2 rounded-xl bg-gray-100 text-gray-400 text-xs font-semibold cursor-not-allowed shrink-0"
                        >
                          Registration closed
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={registeringId === ev.event_id}
                          onClick={() => handleRegisterClick(ev)}
                          className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-50 shrink-0"
                        >
                          {registeringId === ev.event_id
                            ? 'Registering...'
                            : isPaid
                            ? 'Pay & Register'
                            : 'Register'}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )
        ) : (
          /* MY REGISTRATIONS TAB (Includes all past & current event registrations) */
          loadingEvents ? (
            <div className="space-y-3">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-24 rounded-2xl border border-gray-100 bg-gray-50/70 animate-pulse"
                />
              ))}
            </div>
          ) : registrations.length === 0 ? (
            <div className="rounded-2xl border border-gray-200/80 p-10 text-center space-y-1">
              <p className="text-sm font-semibold text-gray-900">
                No event registrations recorded yet
              </p>
              <p className="text-xs text-gray-500">
                Events you register for—including past events—will appear here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {registrations.map((reg) => {
                const ev = reg.event || {};
                const { scheduleLabel, venueLabel } = getEventScheduleAndVenue(ev);
                const fee = Number(
                  reg.registrationFee ?? ev.registration_fee ?? 0
                );
                const isPaid = Boolean(reg.isPaidEvent) || fee > 0;
                const statusLower = String(reg.registration_status || '')
                  .trim()
                  .toLowerCase();
                const isCancelled = statusLower === 'cancelled';
                const eventClosed = Boolean(
                  reg.isPastEvent || isEventClosed(ev)
                );
                const showCancelButton = !isCancelled && !reg.hasAttended;
                const isCancelDisabled =
                  eventClosed || cancellingRegId === (reg.registration_id ?? reg.event_id);
                const regKey = reg.registration_id ?? reg.event_id;

                return (
                  <article
                    key={reg.registration_id ?? `${reg.event_id}-${reg.registration_timestamp}`}
                    className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[11px] font-semibold text-[#1D4B2C]">
                          {ev.departments?.department_name || 'Department Event'}
                        </span>
                        <span className="text-gray-300">·</span>
                        <span className="font-mono text-[11px] text-gray-400">
                          {reg.event_id}
                        </span>
                        {eventClosed && (
                          <span className="px-2 py-0.5 rounded-md bg-gray-100 text-gray-600 text-[10px] font-semibold">
                            {reg.isPastEvent ? 'Past Event' : 'Closed'}
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                            isPaid
                              ? 'bg-amber-50 text-amber-800 border border-amber-200/70'
                              : 'bg-[#F2F7F4] text-[#1D4B2C]'
                          }`}
                        >
                          {isPaid ? `Paid (${formatFeeAmount(fee)})` : 'Free Event'}
                        </span>
                      </div>

                      <h3 className="text-sm font-bold text-gray-900">
                        {ev.title || reg.event_id}
                      </h3>

                      <p className="text-xs text-gray-500">
                        {scheduleLabel} · {venueLabel}
                      </p>

                      {(reg.payment_reference_no || reg.receipt_file_path) && (
                        <p className="text-[11px] text-gray-500 flex items-center gap-1.5 pt-0.5">
                          <Receipt className="w-3.5 h-3.5 text-[#1D4B2C] shrink-0" />
                          <span>
                            {reg.payment_reference_no
                              ? `Ref: ${reg.payment_reference_no}`
                              : ''}
                            {reg.payment_reference_no && reg.receipt_file_path
                              ? ' · '
                              : ''}
                            {reg.receipt_file_path
                              ? `Receipt: ${reg.receipt_file_path}`
                              : ''}
                          </span>
                        </p>
                      )}
                    </div>

                    <div className="flex sm:flex-col items-start sm:items-end justify-between gap-2 shrink-0">
                      <span
                        className={`inline-flex items-center px-3 py-1 rounded-lg text-xs font-semibold ${getRegistrationBadgeStyle(
                          reg.registration_status
                        )}`}
                      >
                        {reg.registration_status || 'Registered'}
                      </span>

                      <span className="text-[11px] text-gray-400">
                        {reg.hasAttended
                          ? 'Attended'
                          : reg.registration_timestamp
                          ? `Registered ${formatDateDisplay(reg.registration_timestamp)}`
                          : ''}
                      </span>

                      {showCancelButton && (
                        <button
                          type="button"
                          disabled={isCancelDisabled}
                          title={
                            eventClosed
                              ? 'Event is already closed and cannot be cancelled'
                              : 'Cancel your registration'
                          }
                          onClick={() => handleCancelRegistration(reg)}
                          className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                            eventClosed
                              ? 'border-gray-200 bg-gray-100 text-gray-400 cursor-not-allowed'
                              : 'border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-50'
                          }`}
                        >
                          {cancellingRegId === regKey
                            ? 'Cancelling...'
                            : 'Cancel Registration'}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )
        )}

        {/* Bottom Tagline */}
        <p className="text-[11px] text-gray-400 pt-4">
          Discover. Participate. Be part of campus life.
        </p>
      </div>

      {/* PAID EVENT REGISTRATION / PROOF OF PAYMENT MODAL */}
      {pendingPaidEvent && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-xl space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                  PAID EVENT REGISTRATION
                </p>
                <h3 className="text-base font-bold text-gray-900 mt-0.5">
                  {pendingPaidEvent.title}
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Registration Fee:{' '}
                  <span className="font-bold text-gray-900">
                    {formatFeeAmount(pendingPaidEvent.feeAmount)}
                  </span>
                </p>
              </div>

              <button
                type="button"
                onClick={() => setPendingPaidEvent(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                aria-label="Close payment registration modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                {modalError}
              </div>
            )}

            <form onSubmit={handlePaidModalSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="paymentRefInput"
                  className="block text-xs font-semibold text-gray-800 mb-1"
                >
                  Payment Reference / Official Receipt No.
                </label>
                <div className="relative">
                  <CreditCard className="w-3.5 h-3.5 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="paymentRefInput"
                    type="text"
                    value={paymentReferenceNo}
                    onChange={(e) => setPaymentReferenceNo(e.target.value)}
                    placeholder="e.g. GCASH-123456789 or OR-2026-0045"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="receiptFileInput"
                  className="block text-xs font-semibold text-gray-800 mb-1"
                >
                  Proof of Payment Receipt
                </label>
                <input
                  id="receiptFileInput"
                  type="file"
                  accept="image/*,application/pdf"
                  onChange={handleReceiptFileChange}
                  className="w-full rounded-xl border border-gray-200 px-3 py-2 text-xs text-gray-600 file:mr-3 file:rounded-lg file:border-0 file:bg-[#E1EFE6] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[#1D4B2C] hover:file:bg-[#d2e7da]"
                />
                {receiptFilePath && (
                  <p className="text-[11px] text-[#1D4B2C] font-medium mt-1 truncate">
                    Attached: {receiptFilePath}
                  </p>
                )}
              </div>

              <p className="text-[11px] text-gray-400 leading-relaxed">
                Paid registrations are saved as{' '}
                <span className="font-semibold text-gray-600">
                  Pending Payment Verification
                </span>{' '}
                until an officer verifies your payment details.
              </p>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPendingPaidEvent(null)}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={registeringId === pendingPaidEvent.event_id}
                  className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  {registeringId === pendingPaidEvent.event_id
                    ? 'Submitting...'
                    : 'Submit Registration'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}