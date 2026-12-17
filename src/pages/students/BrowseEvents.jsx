import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Calendar,
  Award,
  ClipboardCheck,
  CheckCircle2,
  X,
  Receipt,
  Coins,
  CreditCard,
  Clock,
  MapPin,
  Users,
  Tag,
  AlertCircle,
  Sparkles,
  Sun,
  Lock,
  ArrowRight,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const ALL_STUDENT_NAV_ITEMS = [
  { label: 'Events', to: '/students/events', icon: Calendar },
  { label: 'Evaluations', to: '/students/evaluations', icon: ClipboardCheck },
  { label: 'Certificates', to: '/students/certificates', icon: Award },
  { label: 'Fines & Ledger', to: '/students/fines', icon: Coins },
];

export const INACTIVE_STUDENT_NAV_ITEMS = ALL_STUDENT_NAV_ITEMS.filter((item) =>
  ['/students/certificates', '/students/fines'].includes(item.to)
);

export const STUDENT_NAV_ITEMS = ALL_STUDENT_NAV_ITEMS;

function isStudentAccountInactive(profile) {
  const roleName = String(
    profile?.role_name ?? profile?.roles?.role_name ?? 'student'
  )
    .trim()
    .toLowerCase();
  const status = String(profile?.account_status ?? '')
    .trim()
    .toLowerCase();
  return roleName.includes('student') && status === 'inactive';
}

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

function parseDeadlineDate(value, endOfDayForDateOnly = true) {
  if (!value) return null;
  const str = String(value).trim();
  const dateOnlyMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const [, y, m, d] = dateOnlyMatch.map(Number);
    return endOfDayForDateOnly
      ? new Date(y, m - 1, d, 23, 59, 59, 999)
      : new Date(y, m - 1, d, 0, 0, 0, 0);
  }
  const dt = new Date(str);
  return Number.isNaN(dt.getTime()) ? null : dt;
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
  const dt = parseDeadlineDate(value, true);
  if (!dt) return '';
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

function parseStudentYearLevel(rawCourseOrYear = '') {
  if (typeof rawCourseOrYear === 'number' && Number.isFinite(rawCourseOrYear)) {
    return rawCourseOrYear >= 1 && rawCourseOrYear <= 6
      ? Number(rawCourseOrYear)
      : null;
  }

  const text = String(rawCourseOrYear ?? '').trim();
  if (!text) return null;

  if (/^[1-6]$/.test(text)) {
    return Number(text);
  }

  const explicitYearMatch =
    text.match(/\b(?:year|yr\.?)\s*([1-6])\b/i) ||
    text.match(/\b([1-6])(?:st|nd|rd|th)\b/i);
  if (explicitYearMatch) {
    return Number(explicitYearMatch[1]);
  }

  // Handles formats like "BSIT-4", "BSIT - 4", "BSIT 4", "BSIT4", "BSIT-4A", "BSIT 4A"
  // Does NOT accidentally capture "1" from "BSIT-14"
  const trailingMatch = text.match(
    /(?:[-–—/\s]|[A-Za-z])([1-6])(?!\d)(?:\s*[A-Za-z]+)?$/
  );
  if (trailingMatch) {
    return Number(trailingMatch[1]);
  }

  const standaloneMatch = text.match(/\b([1-6])\b/);
  if (standaloneMatch) {
    return Number(standaloneMatch[1]);
  }

  return null;
}

function extractProfileYearLevel(profile, fallbackYear = null) {
  const fromProfile = parseStudentYearLevel(
    profile?.course_and_year ??
      profile?.courseAndYear ??
      profile?.course_year ??
      profile?.program_year ??
      profile?.year_level ??
      profile?.yearLevel ??
      profile?.year ??
      profile?.student?.course_and_year ??
      profile?.student?.year_level ??
      profile?.students?.course_and_year ??
      profile?.students?.year_level ??
      ''
  );
  return fromProfile ?? fallbackYear;
}

function getEventRequirementStatusForStudent(
  ev,
  profile,
  resolvedStudentYear = null
) {
  const reqType = String(ev?.requirement_type || 'Optional').trim() || 'Optional';
  if (reqType === 'Optional') {
    return {
      isRequired: false,
      isYearRestricted: false,
      targetYear: null,
      label: 'Optional',
    };
  }

  const sameDept =
    Boolean(profile?.department_id) &&
    Number(ev?.organizing_department_id) === Number(profile.department_id);

  if (!sameDept) {
    return {
      isRequired: false,
      isYearRestricted: false,
      targetYear: null,
      label: 'Optional',
    };
  }

  if (reqType === 'Department Required') {
    return {
      isRequired: true,
      isYearRestricted: false,
      targetYear: null,
      label: 'Required · Department',
    };
  }

  if (reqType === 'Year Level Required') {
    const targetYear = Number(ev?.required_year_level || 0) || null;
    const studentYear = extractProfileYearLevel(profile, resolvedStudentYear);
    const matchesYear = Boolean(
      targetYear && studentYear && Number(targetYear) === Number(studentYear)
    );
    return {
      isRequired: matchesYear,
      isYearRestricted: Boolean(targetYear && !matchesYear),
      targetYear,
      label: targetYear
        ? matchesYear
          ? `Required · Year ${targetYear}`
          : `Year ${targetYear} Only`
        : 'Year Level Required',
    };
  }

  return {
    isRequired: false,
    isYearRestricted: false,
    targetYear: null,
    label: reqType,
  };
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

function getRemainingSlots(ev) {
  const explicitRemaining = ev?.remaining_slots ?? ev?.remainingSlots;
  if (
    explicitRemaining !== undefined &&
    explicitRemaining !== null &&
    explicitRemaining !== ''
  ) {
    const parsedRem = Number(explicitRemaining);
    if (Number.isFinite(parsedRem) && parsedRem >= 0) {
      return parsedRem;
    }
  }

  const maxCap = Number(
    ev?.max_registration_limit ?? ev?.maxRegistrationLimit ?? 0
  );
  if (!Number.isFinite(maxCap) || maxCap <= 0) {
    return null;
  }

  const explicitCount =
    ev?.active_registrations_count ??
    ev?.registered_count ??
    ev?.registeredCount;
  if (
    explicitCount !== undefined &&
    explicitCount !== null &&
    explicitCount !== ''
  ) {
    const parsedCount = Number(explicitCount);
    if (Number.isFinite(parsedCount) && parsedCount >= 0) {
      return Math.max(0, maxCap - parsedCount);
    }
  }

  const regs = Array.isArray(ev?.event_registrations)
    ? ev.event_registrations
    : Array.isArray(ev?.registrations)
      ? ev.registrations
      : [];

  const activeCount = regs.filter((r) => {
    const status = String(r?.registration_status || '').trim().toLowerCase();
    return status !== 'cancelled' && status !== 'payment rejected';
  }).length;

  return Math.max(0, maxCap - activeCount);
}

function isEventEnded(ev, now = new Date()) {
  if (!ev) return false;

  const statusText = String(
    ev.event_status || ev.approval_status || ev.status || ''
  )
    .trim()
    .toLowerCase();
  if (['completed', 'ended', 'cancelled', 'archived'].includes(statusText)) {
    return true;
  }

  if (ev.is_closed === true || ev.isClosed === true) {
    return true;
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

function getRegistrationState(ev, now = new Date(), slotsLeft = null) {
  if (!ev) {
    return {
      isOpen: false,
      label: 'Registration closed',
      reason: 'closed',
    };
  }

  const statusText = String(
    ev.event_status || ev.approval_status || ev.status || ''
  )
    .trim()
    .toLowerCase();
  if (
    ['closed', 'completed', 'ended', 'cancelled', 'archived'].includes(
      statusText
    ) ||
    ev.is_closed === true ||
    ev.isClosed === true ||
    isEventEnded(ev, now)
  ) {
    return {
      isOpen: false,
      label: 'Registration closed',
      reason: 'closed',
    };
  }

  const deadlineDt = parseDeadlineDate(ev.registration_deadline, true);
  const deadlinePassed = Boolean(deadlineDt && deadlineDt < now);
  const isFull = slotsLeft !== null && slotsLeft <= 0;

  const regStatusRaw = String(ev.registration_status || '')
    .trim()
    .toLowerCase();

  if (regStatusRaw === 'not yet open') {
    return {
      isOpen: false,
      label: 'Not yet open',
      reason: 'not_yet_open',
    };
  }

  if (regStatusRaw === 'full' || isFull) {
    return {
      isOpen: false,
      label: 'Registration full',
      reason: 'full',
    };
  }

  if (regStatusRaw === 'closed' || deadlinePassed) {
    return {
      isOpen: false,
      label: 'Registration closed',
      reason: 'closed',
    };
  }

  return {
    isOpen: true,
    label: 'Open',
    reason: 'open',
  };
}

function getEventScheduleAndVenue(ev) {
  const approvedClearance = getApprovedClearance(ev);
  const modalityLower = String(ev?.modality ?? ev?.event_modality ?? '')
    .trim()
    .toLowerCase();
  const isOnline =
    modalityLower === 'online' ||
    modalityLower === 'virtual' ||
    modalityLower.includes('online') ||
    modalityLower.includes('virtual');

  const venueObj = approvedClearance?.venues
    ? Array.isArray(approvedClearance.venues)
      ? approvedClearance.venues[0]
      : approvedClearance.venues
    : null;

  const dateText = approvedClearance?.event_date
    ? formatDateDisplay(approvedClearance.event_date)
    : ev?.event_date
      ? formatDateDisplay(ev.event_date)
      : ev?.proposed_event_date
        ? formatDateDisplay(ev.proposed_event_date)
        : 'Date TBA';

  const startTime = approvedClearance?.start_time || ev?.start_time || '';
  const endTime = approvedClearance?.end_time || ev?.end_time || '';
  const timeRangeText = startTime
    ? `${formatTime12h(startTime)}${endTime ? ` – ${formatTime12h(endTime)}` : ''}`
    : '';

  const scheduleLabel =
    approvedClearance?.event_date || ev?.event_date
      ? `${dateText}${timeRangeText ? ` · ${timeRangeText}` : ''}`
      : ev?.registration_deadline
        ? `Closes ${formatDateDisplay(ev.registration_deadline)}`
        : 'Schedule TBA';

  const venueLabel =
    venueObj?.venue_name ||
    ev?.venue_name ||
    (isOnline ? 'Online Session' : 'DWCC Campus Venue');

  return {
    scheduleLabel,
    dateText,
    timeRangeText,
    venueLabel,
    isOnline,
    clearanceStatus: approvedClearance?.clearance_status || null,
  };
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
  const isInactiveStudent = useMemo(
    () => isStudentAccountInactive(profile),
    [profile]
  );
  const navItems = useMemo(
    () =>
      isInactiveStudent ? INACTIVE_STUDENT_NAV_ITEMS : ALL_STUDENT_NAV_ITEMS,
    [isInactiveStudent]
  );

  const [activeTab, setActiveTab] = useState('available');
  const [availableEvents, setAvailableEvents] = useState([]);
  const [registrations, setRegistrations] = useState([]);
  const [rosterYearLevel, setRosterYearLevel] = useState(null);
  const [isVacation, setIsVacation] = useState(false);
  const [vacationMessage, setVacationMessage] = useState('');
  const [activeAcademicYear, setActiveAcademicYear] = useState(null);
  const [loadingEvents, setLoadingEvents] = useState(true);
  const [registeringId, setRegisteringId] = useState(null);
  const [cancellingRegId, setCancellingRegId] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [notifRefreshKey, setNotifRefreshKey] = useState(0);

  // Event details modal state
  const [selectedEventDetail, setSelectedEventDetail] = useState(null);

  // Paid event modal state
  const [pendingPaidEvent, setPendingPaidEvent] = useState(null);
  const [paymentReferenceNo, setPaymentReferenceNo] = useState('');
  const [receiptFile, setReceiptFile] = useState(null);
  const [receiptFilePath, setReceiptFilePath] = useState('');
  const [modalError, setModalError] = useState('');

  const resolvedStudentYear = useMemo(
    () => extractProfileYearLevel(profile, rosterYearLevel),
    [profile, rosterYearLevel]
  );

  const getReqStatus = useCallback(
    (ev) => getEventRequirementStatusForStudent(ev, profile, resolvedStudentYear),
    [profile, resolvedStudentYear]
  );

  const fetchEventsAndRegistrations = useCallback(async () => {
    if (!profile?.user_id) return;
    if (isInactiveStudent) {
      setAvailableEvents([]);
      setRegistrations([]);
      setLoadingEvents(false);
      return;
    }

    setLoadingEvents(true);

    try {
      const payload = await callProxy('getStudentEventsAndRegistrations', {
        userId: profile.user_id,
        departmentId: profile.department_id,
        _ts: Date.now(),
      });

      const sourceObj =
        payload?.data && typeof payload.data === 'object'
          ? payload.data
          : payload;

      const vacationFlag = Boolean(
        sourceObj?.is_vacation ||
          ('active_academic_year' in (sourceObj || {}) &&
            !sourceObj?.active_academic_year)
      );

      setIsVacation(vacationFlag);
      setActiveAcademicYear(sourceObj?.active_academic_year ?? null);
      setVacationMessage(
        String(sourceObj?.vacation_message || '').trim() ||
          'There is currently no active academic year or term in session. Campus and departmental events are paused for the academic break / vacation and will appear once the new term opens.'
      );

      const directYear =
        parseStudentYearLevel(
          sourceObj?.studentYearLevel ??
            sourceObj?.student_year_level ??
            sourceObj?.course_and_year ??
            sourceObj?.student?.course_and_year ??
            sourceObj?.student?.year_level ??
            ''
        ) ?? null;

      if (directYear) {
        setRosterYearLevel(directYear);
      } else if (!extractProfileYearLevel(profile, null)) {
        const dwccId = String(profile?.dwcc_id_number || '').trim();
        const fullname = String(profile?.fullname || '').trim();
        const deptId = Number(profile?.department_id || 0);

        if (deptId > 0 && (dwccId || fullname)) {
          try {
            const rosterRes = await callProxy('getMasterlistEntries', {
              departmentId: deptId,
              dwccIdNumber: dwccId || undefined,
              fullname: fullname || undefined,
            });
            const rosterData = rosterRes?.data ?? rosterRes ?? {};
            const entries = Array.isArray(rosterData?.entries)
              ? rosterData.entries
              : Array.isArray(rosterData)
                ? rosterData
                : [];
            const matchedEntry =
              entries.find(
                (row) =>
                  (dwccId &&
                    String(row?.dwcc_id_number || '').trim().toLowerCase() ===
                      dwccId.toLowerCase()) ||
                  (fullname &&
                    String(row?.full_name ?? row?.fullname ?? '')
                      .trim()
                      .toLowerCase() === fullname.toLowerCase())
              ) || entries[0];

            const parsedFromRoster = parseStudentYearLevel(
              matchedEntry?.course_and_year ??
                matchedEntry?.year_level ??
                matchedEntry?.course ??
                ''
            );
            if (parsedFromRoster) {
              setRosterYearLevel(parsedFromRoster);
            }
          } catch {
            // Ignore optional roster lookup failure
          }
        }
      }

      const rawEvents = Array.isArray(sourceObj?.events)
        ? sourceObj.events
        : [];
      const myRegs = Array.isArray(sourceObj?.registrations)
        ? sourceObj.registrations
        : [];

      const eligiblePublished = vacationFlag
        ? []
        : rawEvents.filter((ev) => {
            const statusVal = String(
              ev?.event_status ?? ev?.approval_status ?? ''
            ).trim();
            const isPublished = statusVal === 'Published';
            const scope = String(ev?.audience_scope || '').trim().toLowerCase();
            const isOpenToAll =
              scope === 'open to all dwcc' ||
              scope === 'campus-wide' ||
              scope === 'all';
            const isSameDept =
              profile?.department_id &&
              Number(ev?.organizing_department_id) ===
                Number(profile.department_id);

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
  }, [
    profile,
    isInactiveStudent,
  ]);

  useEffect(() => {
    fetchEventsAndRegistrations();
  }, [fetchEventsAndRegistrations]);

  const activeRegistrationByEventId = useMemo(() => {
    const map = new Map();
    registrations.forEach((reg) => {
      const statusLower = String(reg?.registration_status || '')
        .trim()
        .toLowerCase();
      if (
        statusLower !== 'cancelled' &&
        statusLower !== 'payment rejected' &&
        !map.has(String(reg.event_id))
      ) {
        map.set(String(reg.event_id), reg);
      }
    });
    return map;
  }, [registrations]);

  const submitRegistration = async (ev, paymentDetails = {}) => {
    if (!profile?.user_id || !ev?.event_id || isVacation || isInactiveStudent) {
      return;
    }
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

      const createdReg = res?.data?.registration ?? res?.registration ?? res;
      const isPendingPayment =
        createdReg?.registration_status === 'Pending Payment Verification';

      setFeedback({
        type: 'success',
        text: isPendingPayment
          ? 'Proof of payment submitted! Your registration is now Pending Payment Verification.'
          : 'Successfully registered! Present your DWCC ID at the RFID station on event day.',
      });

      setNotifRefreshKey((k) => k + 1);
      setPendingPaidEvent(null);
      setSelectedEventDetail(null);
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
    if (isInactiveStudent) {
      setFeedback({
        type: 'error',
        text: 'Your account is Inactive. Only Certificates and Fines & Ledger are available.',
      });
      return;
    }

    if (isVacation) {
      setFeedback({
        type: 'error',
        text: 'Event registration is unavailable during the academic break / vacation.',
      });
      return;
    }

    const reqInfo = getReqStatus(ev);
    if (reqInfo.isYearRestricted) {
      setFeedback({
        type: 'error',
        text: reqInfo.targetYear
          ? `This event is required for Year ${reqInfo.targetYear} students.`
          : 'This event is restricted to a specific year level.',
      });
      return;
    }

    const fee = Number(ev?.registration_fee ?? ev?.registrationFee ?? 0);
    const isPaid = Boolean(ev?.is_paid_event ?? ev?.isPaidEvent) || fee > 0;

    if (isPaid) {
      setSelectedEventDetail(null);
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
    if (isInactiveStudent) return;
    const regKey = reg?.registration_id ?? reg?.event_id;
    if (!profile?.user_id || !regKey) return;

    if (reg.isPastEvent || isEventEnded(reg.event)) {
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
    if (!pendingPaidEvent || isInactiveStudent) return;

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

  const openEventDetailsFromCard = (e, ev) => {
    if (isInactiveStudent) return;
    if (e.target.closest('button, a, input, select, textarea')) return;
    setSelectedEventDetail(ev);
  };

  const detailMeta = useMemo(() => {
    if (!selectedEventDetail || isInactiveStudent) return null;
    const ev = selectedEventDetail;
    const slotsLeft = getRemainingSlots(ev);
    const now = new Date();
    const regState = getRegistrationState(ev, now, slotsLeft);
    const reqInfo = getReqStatus(ev);
    const myReg = activeRegistrationByEventId.get(String(ev.event_id));
    const fee = Number(ev?.registration_fee ?? ev?.registrationFee ?? 0);
    const isPaid = Boolean(ev?.is_paid_event ?? ev?.isPaidEvent) || fee > 0;
    const schedule = getEventScheduleAndVenue(ev);
    const maxCap = Number(ev?.max_registration_limit ?? 0);
    const regCount = Number(
      ev?.registered_count ??
        (Array.isArray(ev?.event_registrations)
          ? ev.event_registrations.filter((r) => {
              const s = String(r?.registration_status || '')
                .trim()
                .toLowerCase();
              return s !== 'cancelled' && s !== 'payment rejected';
            }).length
          : 0)
    );

    return {
      ev,
      slotsLeft,
      regState,
      reqInfo,
      myReg,
      fee,
      isPaid,
      schedule,
      maxCap,
      regCount,
    };
  }, [
    selectedEventDetail,
    getReqStatus,
    activeRegistrationByEventId,
    isInactiveStudent,
  ]);

  if (isInactiveStudent) {
    return (
      <SidebarLayout
        key={notifRefreshKey}
        portalLabel="DWCC STUDENT PORTAL"
        navItems={navItems}
      >
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-amber-800">
                INACTIVE ACCOUNT · LIMITED ACCESS
              </p>
              <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
                Student Dashboard
              </h1>
              <p className="text-xs text-gray-500 mt-1">
                Your account status is currently Inactive. Only your Certificates
                and Fines &amp; Ledger are available.
              </p>
            </div>

            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200/80 self-start sm:self-auto">
              <Lock className="w-3.5 h-3.5 text-amber-700" />
              <span>Account Status: Inactive</span>
            </span>
          </div>

          <div className="rounded-2xl border border-amber-200/90 bg-amber-50/70 p-4 sm:p-5 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs text-amber-950">
              <p className="font-bold">
                Events, Registrations, and Evaluations are unavailable while
                Inactive
              </p>
              <p className="text-amber-900/90 leading-relaxed">
                You can still view and download your previously issued
                certificates and check your fines &amp; ledger records below.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <Link
              to="/students/certificates"
              className="rounded-2xl border border-gray-200 bg-white p-6 hover:border-[#1D4B2C]/40 hover:shadow-md transition-all flex flex-col justify-between gap-5 group"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="w-11 h-11 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center">
                  <Award className="w-5 h-5" />
                </div>
                <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-[#E1EFE6] text-[#1D4B2C]">
                  Available
                </span>
              </div>

              <div className="space-y-1">
                <h2 className="text-base font-bold text-gray-900 group-hover:text-[#1D4B2C] transition-colors">
                  My Certificates
                </h2>
                <p className="text-xs text-gray-500 leading-relaxed">
                  View and download certificates earned from attended events.
                </p>
              </div>

              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4B2C]">
                <span>Open Certificates</span>
                <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
              </div>
            </Link>

            <Link
              to="/students/fines"
              className="rounded-2xl border border-gray-200 bg-white p-6 hover:border-[#1D4B2C]/40 hover:shadow-md transition-all flex flex-col justify-between gap-5 group"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="w-11 h-11 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center">
                  <Coins className="w-5 h-5" />
                </div>
                <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-[#E1EFE6] text-[#1D4B2C]">
                  Available
                </span>
              </div>

              <div className="space-y-1">
                <h2 className="text-base font-bold text-gray-900 group-hover:text-[#1D4B2C] transition-colors">
                  Fines &amp; Ledger
                </h2>
                <p className="text-xs text-gray-500 leading-relaxed">
                  Review your required event attendance records, fines, and
                  settlement status.
                </p>
              </div>

              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4B2C]">
                <span>Open Fines &amp; Ledger</span>
                <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
              </div>
            </Link>
          </div>
        </div>
      </SidebarLayout>
    );
  }

  return (
    <SidebarLayout
      key={notifRefreshKey}
      portalLabel="DWCC STUDENT PORTAL"
      navItems={navItems}
    >
      <div className="space-y-6">
        {/* Hero Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
              EVENTS
            </p>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
              Discover what’s happening
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Click any event to view complete details, or track all past and
              current registrations.
            </p>
          </div>

          {!loadingEvents && (
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold self-start sm:self-auto ${
                isVacation
                  ? 'bg-amber-50 text-amber-800 border border-amber-200/80'
                  : 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]'
              }`}
            >
              {isVacation ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-600" />
                  <span>Academic Break / Vacation</span>
                </>
              ) : (
                <>
                  <Calendar className="w-3.5 h-3.5 text-[#1D4B2C]" />
                  <span>
                    {[
                      activeAcademicYear?.school_year
                        ? `AY ${activeAcademicYear.school_year}`
                        : null,
                      activeAcademicYear?.active_semester || null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </>
              )}
            </span>
          )}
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
            Available Events ({isVacation ? 0 : availableEvents.length})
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
              ? isVacation
                ? 'Term status'
                : 'Published events available to you'
              : 'All past & current registrations'}
          </h2>
          <span className="text-xs text-gray-400">
            {activeTab === 'available'
              ? isVacation
                ? 'No active term'
                : `${availableEvents.length} ${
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
          ) : isVacation ? (
            <div className="rounded-2xl border border-amber-200/80 bg-gradient-to-br from-amber-50/70 via-white to-[#F2F7F4] p-8 sm:p-12 text-center space-y-3">
              <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-100/90 text-amber-700 flex items-center justify-center shadow-2xs">
                <Sun className="w-6 h-6" />
              </div>
              <div className="space-y-1.5 max-w-lg mx-auto">
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                  ACADEMIC BREAK · VACATION
                </p>
                <h3 className="text-base sm:text-lg font-bold text-gray-900">
                  It’s currently academic vacation
                </h3>
                <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">
                  {vacationMessage}
                </p>
              </div>
              <p className="text-[11px] text-gray-500 pt-1">
                Your student account remains active—you can still review{' '}
                <button
                  type="button"
                  onClick={() => setActiveTab('registrations')}
                  className="font-semibold text-[#1D4B2C] underline underline-offset-2 hover:text-[#153921]"
                >
                  My Registrations
                </button>
                , past evaluations, certificates, and fines &amp; ledger.
              </p>
            </div>
          ) : availableEvents.length === 0 ? (
            <div className="rounded-2xl border border-gray-200/80 p-10 text-center space-y-1">
              <p className="text-sm font-semibold text-gray-900">
                No published events available right now
              </p>
              <p className="text-xs text-gray-500">
                Check back soon for published departmental and open-to-all DWCC
                activities.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {availableEvents.map((ev) => {
                const slotsLeft = getRemainingSlots(ev);
                const now = new Date();
                const regState = getRegistrationState(ev, now, slotsLeft);
                const isClosed = !regState.isOpen;

                const reqInfo = getReqStatus(ev);
                const myReg = activeRegistrationByEventId.get(
                  String(ev.event_id)
                );
                const isRegistered = Boolean(myReg);

                const fee = Number(
                  ev?.registration_fee ?? ev?.registrationFee ?? 0
                );
                const isPaid =
                  Boolean(ev?.is_paid_event ?? ev?.isPaidEvent) || fee > 0;

                const { scheduleLabel, venueLabel } =
                  getEventScheduleAndVenue(ev);

                return (
                  <article
                    key={ev.event_id}
                    onClick={(e) => openEventDetailsFromCard(e, ev)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedEventDetail(ev);
                      }
                    }}
                    className="rounded-2xl border border-gray-200 bg-white overflow-hidden flex flex-col justify-between shadow-2xs hover:shadow-md hover:border-[#1D4B2C]/35 transition-all cursor-pointer group"
                  >
                    <div>
                      <div className="h-36 bg-[#E6EFEA] relative overflow-hidden">
                        {ev.banner_url ? (
                          <img
                            src={ev.banner_url}
                            alt={ev.title}
                            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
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

                        <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                          {reqInfo.isRequired && (
                            <span className="px-2.5 py-0.5 rounded-full bg-[#1D4B2C] text-white text-[10px] font-bold shadow-2xs">
                              {reqInfo.label}
                            </span>
                          )}
                        </div>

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

                      <div className="p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11px] font-semibold text-[#1D4B2C]">
                            {ev.departments?.department_name ||
                              'Department Event'}
                          </p>
                          <span className="text-[10px] font-medium text-gray-400">
                            {ev.audience_scope || 'Campus-Wide'}
                          </span>
                        </div>

                        <h3 className="text-sm font-bold text-gray-900 group-hover:text-[#1D4B2C] transition-colors leading-snug line-clamp-2 min-h-[2.5rem]">
                          {ev.title}
                        </h3>

                        <div className="space-y-1.5 pt-1 text-xs text-gray-500">
                          <p>{scheduleLabel}</p>
                          <p>{venueLabel}</p>
                        </div>
                      </div>
                    </div>

                    <div className="px-4 pb-4 pt-2 flex items-end justify-between gap-2">
                      <div className="text-[11px] leading-snug">
                        {isClosed ? (
                          <>
                            <p className="font-semibold text-gray-500">
                              {regState.label}
                            </p>
                            {ev.registration_deadline && (
                              <p className="text-gray-400">
                                {regState.reason === 'closed'
                                  ? `Deadline · ${formatShortDate(ev.registration_deadline)}`
                                  : `Register by ${formatShortDate(ev.registration_deadline)}`}
                              </p>
                            )}
                          </>
                        ) : reqInfo.isYearRestricted ? (
                          <>
                            <p className="font-semibold text-amber-800">
                              {reqInfo.label}
                            </p>
                            <p className="text-gray-400">
                              Not required for your year level
                            </p>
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
                          {regState.label}
                        </button>
                      ) : reqInfo.isYearRestricted ? (
                        <button
                          type="button"
                          disabled
                          className="px-3.5 py-2 rounded-xl bg-gray-100 text-gray-400 text-xs font-semibold cursor-not-allowed shrink-0"
                        >
                          {reqInfo.targetYear
                            ? `Year ${reqInfo.targetYear} Only`
                            : 'Restricted'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={registeringId === ev.event_id}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRegisterClick(ev);
                          }}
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
          /* MY REGISTRATIONS TAB */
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
                const { scheduleLabel, venueLabel } =
                  getEventScheduleAndVenue(ev);
                const reqInfo = getReqStatus(ev);
                const fee = Number(
                  reg.registrationFee ?? ev.registration_fee ?? 0
                );
                const isPaid = Boolean(reg.isPaidEvent) || fee > 0;
                const statusLower = String(reg.registration_status || '')
                  .trim()
                  .toLowerCase();
                const isCancelled = statusLower === 'cancelled';
                const eventClosed = Boolean(reg.isPastEvent || isEventEnded(ev));
                const showCancelButton = !isCancelled && !reg.hasAttended;
                const isCancelDisabled =
                  eventClosed ||
                  cancellingRegId === (reg.registration_id ?? reg.event_id);
                const regKey = reg.registration_id ?? reg.event_id;

                const matchedAvailable = availableEvents.find(
                  (a) => String(a.event_id) === String(reg.event_id)
                );
                const detailTarget = matchedAvailable || {
                  ...ev,
                  event_id: ev.event_id || reg.event_id,
                  title: ev.title || reg.event_id,
                };

                return (
                  <article
                    key={
                      reg.registration_id ??
                      `${reg.event_id}-${reg.registration_timestamp}`
                    }
                    onClick={(e) => {
                      if (e.target.closest('button, a')) return;
                      setSelectedEventDetail(detailTarget);
                    }}
                    className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs hover:border-[#1D4B2C]/35 transition-colors cursor-pointer"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[11px] font-semibold text-[#1D4B2C]">
                          {ev.departments?.department_name ||
                            'Department Event'}
                        </span>
                        <span className="text-gray-300">·</span>
                        <span className="font-mono text-[11px] text-gray-400">
                          {reg.event_id}
                        </span>
                        {reqInfo.isRequired && (
                          <span className="px-2 py-0.5 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[10px] font-bold">
                            {reqInfo.label}
                          </span>
                        )}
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
                          {isPaid
                            ? `Paid (${formatFeeAmount(fee)})`
                            : 'Free Event'}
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
                            ? `Registered ${formatDateDisplay(
                                reg.registration_timestamp
                              )}`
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
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCancelRegistration(reg);
                          }}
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

        <p className="text-[11px] text-gray-400 pt-4">
          Discover. Participate. Be part of campus life.
        </p>
      </div>

      {/* COMPLETE EVENT DETAILS MODAL */}
      {detailMeta && (
        <div
          onClick={() => setSelectedEventDetail(null)}
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-2xl border border-gray-200 bg-white shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
          >
            <div className="relative h-44 sm:h-52 bg-[#1D4B2C] shrink-0">
              {detailMeta.ev.banner_url ? (
                <img
                  src={detailMeta.ev.banner_url}
                  alt={detailMeta.ev.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full bg-gradient-to-br from-[#1D4B2C] to-[#0F2717] p-6 flex flex-col justify-end text-white">
                  <span className="text-[10px] font-bold tracking-wider uppercase text-emerald-300">
                    {detailMeta.ev.departments?.department_code || 'DWCC'} EVENT
                  </span>
                </div>
              )}

              <button
                type="button"
                onClick={() => setSelectedEventDetail(null)}
                className="absolute top-3.5 right-3.5 p-2 rounded-full bg-black/55 hover:bg-black/75 text-white transition-colors"
                aria-label="Close event details modal"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="absolute bottom-3 left-3.5 flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-1 rounded-full bg-white/95 text-[#1D4B2C] text-[11px] font-bold shadow-xs">
                  {detailMeta.ev.departments?.department_name ||
                    detailMeta.ev.department_name ||
                    'DWCC Event'}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-black/60 text-white text-[11px] font-medium">
                  {detailMeta.ev.audience_scope || 'Campus-Wide'}
                </span>
                {detailMeta.ev.modality && (
                  <span className="px-2.5 py-1 rounded-full bg-black/60 text-white text-[11px] font-medium">
                    {detailMeta.ev.modality}
                  </span>
                )}
              </div>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 flex-1">
              <div>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-mono text-[11px] text-gray-400">
                    {detailMeta.ev.event_id}
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        detailMeta.isPaid
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-[#E1EFE6] text-[#1D4B2C]'
                      }`}
                    >
                      {detailMeta.isPaid
                        ? `Fee: ${formatFeeAmount(detailMeta.fee)}`
                        : 'Free Event'}
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                        detailMeta.reqInfo.isRequired
                          ? 'bg-[#1D4B2C] text-white'
                          : 'bg-gray-100 text-gray-700'
                      }`}
                    >
                      {detailMeta.reqInfo.label}
                    </span>
                  </div>
                </div>

                <h2 className="text-xl font-bold text-gray-900 mt-1.5">
                  {detailMeta.ev.title}
                </h2>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">
                  About This Event
                </h3>
                <p className="text-xs sm:text-sm text-gray-700 leading-relaxed whitespace-pre-line">
                  {detailMeta.ev.description?.trim()
                    ? detailMeta.ev.description
                    : 'No additional event description has been provided by the organizer.'}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-2xl bg-[#F7FAF8] border border-gray-200/80 p-4 text-xs">
                <div className="flex items-start gap-2.5">
                  <Calendar className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[11px] text-gray-400">Event Date</p>
                    <p className="font-semibold text-gray-900">
                      {detailMeta.schedule.dateText}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <Clock className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[11px] text-gray-400">Time</p>
                    <p className="font-semibold text-gray-900">
                      {detailMeta.schedule.timeRangeText || 'To be announced'}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <MapPin className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[11px] text-gray-400">Venue / Location</p>
                    <p className="font-semibold text-gray-900">
                      {detailMeta.schedule.venueLabel}
                    </p>
                    {detailMeta.schedule.clearanceStatus && (
                      <p className="text-[11px] text-gray-500">
                        Facility Status: {detailMeta.schedule.clearanceStatus}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <Users className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[11px] text-gray-400">
                      Capacity &amp; Slots
                    </p>
                    <p className="font-semibold text-gray-900">
                      {detailMeta.maxCap > 0
                        ? `${detailMeta.regCount} / ${detailMeta.maxCap} registered${
                            detailMeta.slotsLeft !== null
                              ? ` (${detailMeta.slotsLeft} slots left)`
                              : ''
                          }`
                        : `${detailMeta.regCount} registered (No cap)`}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <Tag className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[11px] text-gray-400">
                      Registration Deadline &amp; Status
                    </p>
                    <p className="font-semibold text-gray-900">
                      {detailMeta.ev.registration_deadline
                        ? formatDateDisplay(detailMeta.ev.registration_deadline)
                        : 'No deadline set'}{' '}
                      ·{' '}
                      <span className="text-[#1D4B2C]">
                        {detailMeta.regState.label}
                      </span>
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <Sparkles className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[11px] text-gray-400">
                      Requirement &amp; Fine Points
                    </p>
                    <p className="font-semibold text-gray-900">
                      {detailMeta.ev.requirement_type || 'Optional'}
                      {detailMeta.ev.required_year_level
                        ? ` (Year ${detailMeta.ev.required_year_level})`
                        : ''}
                      {detailMeta.ev.fine_points !== null &&
                      detailMeta.ev.fine_points !== undefined
                        ? ` · ${detailMeta.ev.fine_points} pts`
                        : ''}
                    </p>
                  </div>
                </div>
              </div>

              {(detailMeta.ev.school_year || detailMeta.ev.semester) && (
                <p className="text-[11px] text-gray-400">
                  Academic Term:{' '}
                  <span className="font-medium text-gray-600">
                    {[detailMeta.ev.school_year, detailMeta.ev.semester]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </p>
              )}

              {detailMeta.reqInfo.isYearRestricted && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    {detailMeta.reqInfo.targetYear
                      ? `This event is required for Year ${detailMeta.reqInfo.targetYear} students.`
                      : 'This event is restricted to a specific year level.'}
                  </span>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-gray-100 bg-gray-50/60 flex items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setSelectedEventDetail(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Close
              </button>

              {detailMeta.myReg ? (
                <span className="px-4 py-2 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] text-xs font-semibold">
                  {detailMeta.myReg.registration_status ===
                  'Pending Payment Verification'
                    ? 'Pending Payment Verification'
                    : `Registered (${detailMeta.myReg.registration_status})`}
                </span>
              ) : isVacation ? (
                <button
                  type="button"
                  disabled
                  className="px-4 py-2 rounded-xl bg-gray-200 text-gray-400 text-xs font-semibold cursor-not-allowed"
                >
                  Academic Break / Vacation
                </button>
              ) : !detailMeta.regState.isOpen ? (
                <button
                  type="button"
                  disabled
                  className="px-4 py-2 rounded-xl bg-gray-200 text-gray-400 text-xs font-semibold cursor-not-allowed"
                >
                  {detailMeta.regState.label}
                </button>
              ) : detailMeta.reqInfo.isYearRestricted ? (
                <button
                  type="button"
                  disabled
                  className="px-4 py-2 rounded-xl bg-gray-200 text-gray-400 text-xs font-semibold cursor-not-allowed"
                >
                  {detailMeta.reqInfo.targetYear
                    ? `Year ${detailMeta.reqInfo.targetYear} Only`
                    : 'Restricted'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={registeringId === detailMeta.ev.event_id}
                  onClick={() => handleRegisterClick(detailMeta.ev)}
                  className="px-5 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  {registeringId === detailMeta.ev.event_id
                    ? 'Registering...'
                    : detailMeta.isPaid
                      ? `Pay ${formatFeeAmount(detailMeta.fee)} & Register`
                      : 'Register for Event'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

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