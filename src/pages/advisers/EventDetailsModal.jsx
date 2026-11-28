import { X, Calendar, Clock, MapPin, Users, ShieldCheck, Lock } from 'lucide-react';

function formatLongDate(dateStr) {
  if (!dateStr) return 'Date TBA';
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const dt = y && m && d ? new Date(y, m - 1, d) : new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return String(dateStr);
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatTimeRange(start, end) {
  if (!start && !end) return 'Schedule TBA';
  const fmt = (t) => {
    if (!t) return 'TBA';
    const [h, m] = String(t).split(':');
    const hour = Number(h);
    if (Number.isNaN(hour)) return String(t);
    const suffix = hour >= 12 ? 'PM' : 'AM';
    const h12 = hour % 12 || 12;
    return `${h12}:${m || '00'} ${suffix}`;
  };
  return end ? `${fmt(start)} – ${fmt(end)}` : fmt(start);
}

function getStatusPillClasses(status) {
  switch (status) {
    case 'Published':
      return 'bg-[#E1EFE6] text-[#1D4B2C] border border-[#C6DFCF]';
    case 'Approved':
      return 'bg-emerald-50 text-emerald-800 border border-emerald-200/80';
    case 'Completed':
      return 'bg-gray-100 text-gray-700 border border-gray-200/80';
    case 'Pending':
      return 'bg-amber-50 text-amber-800 border border-amber-200/80';
    case 'Declined':
    case 'Cancelled':
      return 'bg-red-50 text-red-700 border border-red-200/80';
    default:
      return 'bg-gray-100 text-gray-600 border border-gray-200/80';
  }
}

export default function AdviserEventDetailsModal({ event, onClose }) {
  if (!event) return null;

  const regCount = Number(event.registered_count || 0);
  const capCount = Number(event.max_registration_limit || 0);
  const fillPct =
    capCount > 0 ? Math.min(100, Math.round((regCount / capCount) * 100)) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-gray-200 bg-white shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-gray-100 px-6 py-5">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="font-mono text-xs font-semibold text-gray-500 bg-gray-100 px-2.5 py-0.5 rounded-md">
                {event.event_id}
              </span>
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-semibold ${getStatusPillClasses(
                  event.oversight_status
                )}`}
              >
                {event.oversight_status}
              </span>
              {event.clearance_status && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-medium bg-[#F2F7F4] text-[#1D4B2C]">
                  <ShieldCheck className="w-3 h-3" />
                  Facility: {event.clearance_status}
                </span>
              )}
            </div>
            <h2 className="text-lg font-bold text-gray-900 mt-2">
              {event.title}
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              {event.department_name} · {event.audience_scope}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-gray-400 hover:bg-gray-100 hover:text-gray-700 transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          <div className="rounded-xl bg-[#FAFDFB] border border-gray-200/80 p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
              Event Overview
            </p>
            <p className="text-xs text-gray-700 leading-relaxed whitespace-pre-line">
              {event.description || 'No detailed description provided for this event record.'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
            <div className="rounded-xl border border-gray-200/80 p-3.5 flex items-start gap-3">
              <Calendar className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
              <div>
                <p className="text-[11px] text-gray-400 font-medium">Event Date</p>
                <p className="font-semibold text-gray-900 mt-0.5">
                  {formatLongDate(event.event_date)}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-gray-200/80 p-3.5 flex items-start gap-3">
              <Clock className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
              <div>
                <p className="text-[11px] text-gray-400 font-medium">Time Schedule</p>
                <p className="font-semibold text-gray-900 mt-0.5">
                  {formatTimeRange(event.start_time, event.end_time)}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-gray-200/80 p-3.5 flex items-start gap-3">
              <MapPin className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
              <div>
                <p className="text-[11px] text-gray-400 font-medium">Venue / Modality</p>
                <p className="font-semibold text-gray-900 mt-0.5">
                  {event.venue_name || 'Campus Facility'}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-gray-200/80 p-3.5 flex items-start gap-3">
              <Users className="w-4 h-4 text-[#1D4B2C] shrink-0 mt-0.5" />
              <div className="w-full">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] text-gray-400 font-medium">
                    Registration & Check-Ins
                  </p>
                  <span className="text-[11px] font-semibold text-gray-700">
                    {capCount > 0 ? `${regCount} / ${capCount}` : `${regCount} reg`}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full rounded-full bg-gray-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#1D4B2C]"
                    style={{ width: `${fillPct}%` }}
                  />
                </div>
                <p className="text-[11px] text-gray-500 mt-1">
                  {Number(event.attendance_count || 0)} verified check-ins ·{' '}
                  {event.is_paid_event
                    ? `Paid (₱${Number(event.registration_fee || 0).toFixed(2)})`
                    : 'Free'}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 rounded-xl bg-[#F2F7F4] border border-[#DCE8E0] px-4 py-3 text-xs text-[#1D4B2C]">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              <strong>Read-only oversight:</strong> Department Advisers can inspect event schedules, registration counts, and approval stages without altering event records.
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-gray-100 px-6 py-4 bg-[#FAFDFB]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors"
          >
            Close Details
          </button>
        </div>
      </div>
    </div>
  );
}