import { useCallback, useEffect, useState } from 'react';
import { Calendar, Award, ClipboardCheck, CheckCircle2 } from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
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
  // Handle YYYY-MM-DD date strings in local time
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

export default function BrowseEvents() {
  const { profile } = useAuth();
  const [activeTab, setActiveTab] = useState('available'); // 'available' | 'registrations'
  const [events, setEvents] = useState([]);
  const [registeredIds, setRegisteredIds] = useState(new Set());
  const [loadingEvents, setLoadingEvents] = useState(true);
  const [registeringId, setRegisteringId] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const fetchEventsAndRegistrations = useCallback(async () => {
    if (!profile?.user_id) return;
    setLoadingEvents(true);

    const [{ data: eventsData, error: eventsErr }, { data: myRegs, error: regsErr }] =
      await Promise.all([
        supabase
          .from('events')
          .select(`
            event_id,
            title,
            description,
            banner_url,
            organizing_department_id,
            audience_scope,
            max_registration_limit,
            registration_deadline,
            approval_status,
            created_at,
            departments:organizing_department_id (
              department_id,
              department_code,
              department_name
            ),
            facility_clearances (
              clearance_id,
              event_date,
              start_time,
              end_time,
              clearance_status,
              venues (
                venue_id,
                venue_name,
                is_active
              )
            ),
            event_registrations (
              registration_id,
              student_id,
              registration_status
            )
          `)
          .in('approval_status', ['Published', 'Approved'])
          .order('created_at', { ascending: false }),
        supabase
          .from('event_registrations')
          .select('event_id, registration_status')
          .eq('student_id', profile.user_id)
          .neq('registration_status', 'Cancelled'),
      ]);

    if (eventsErr) {
      setFeedback({
        type: 'error',
        text: `Failed to load events: ${eventsErr.message}`,
      });
    } else if (eventsData) {
      const eligible = eventsData.filter(
        (ev) =>
          ev.audience_scope === 'Open to All DWCC' ||
          Number(ev.organizing_department_id) === Number(profile.department_id)
      );
      setEvents(eligible);
    }

    if (!regsErr && myRegs) {
      setRegisteredIds(new Set(myRegs.map((r) => r.event_id)));
    }

    setLoadingEvents(false);
  }, [profile?.user_id, profile?.department_id]);

  useEffect(() => {
    fetchEventsAndRegistrations();
  }, [fetchEventsAndRegistrations]);

  const handleRegister = async (eventId) => {
    if (!profile?.user_id) return;
    setRegisteringId(eventId);
    setFeedback(null);

    try {
      const { error } = await supabase.from('event_registrations').insert({
        event_id: eventId,
        student_id: profile.user_id,
        registration_status: 'Registered',
      });

      if (error) throw error;

      await supabase.from('audit_logs').insert({
        user_id: profile.user_id,
        action_performed: `EVENT_REGISTERED|${eventId}|STUDENT_${profile.user_id}`,
      });

      setFeedback({
        type: 'success',
        text: 'Successfully registered! Present your DWCC ID at the RFID station on event day.',
      });
      await fetchEventsAndRegistrations();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `Registration failed: ${err.message}`,
      });
    } finally {
      setRegisteringId(null);
    }
  };

  const displayedEvents =
    activeTab === 'available'
      ? events
      : events.filter((ev) => registeredIds.has(ev.event_id));

  return (
    <SidebarLayout portalLabel="DWCC STUDENT PORTAL" navItems={STUDENT_NAV_ITEMS}>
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
            Find your next campus experience.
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
            Available Events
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
            My Registrations ({registeredIds.size})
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
            {activeTab === 'available' ? 'Explore events' : 'Your registered events'}
          </h2>
          <span className="text-xs text-gray-400">
            {displayedEvents.length} {displayedEvents.length === 1 ? 'event' : 'events'}
          </span>
        </div>

        {/* Event Cards Grid */}
        {loadingEvents ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-80 rounded-2xl border border-gray-100 bg-gray-50/70 animate-pulse"
              />
            ))}
          </div>
        ) : displayedEvents.length === 0 ? (
          <div className="rounded-2xl border border-gray-200/80 p-10 text-center space-y-1">
            <p className="text-sm font-semibold text-gray-900">
              {activeTab === 'available'
                ? 'No upcoming events available right now'
                : 'You have not registered for any events yet'}
            </p>
            <p className="text-xs text-gray-500">
              Check back soon for upcoming departmental and institutional activities.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {displayedEvents.map((ev) => {
              const activeRegs = (ev.event_registrations || []).filter(
                (r) => r.registration_status !== 'Cancelled'
              ).length;
              const slotsLeft =
                typeof ev.max_registration_limit === 'number'
                  ? Math.max(0, ev.max_registration_limit - activeRegs)
                  : null;

              const now = new Date();
              const deadlinePassed =
                ev.registration_deadline && new Date(ev.registration_deadline) < now;
              const isFull = slotsLeft !== null && slotsLeft <= 0;
              const isClosed = Boolean(deadlinePassed || isFull);
              const isRegistered = registeredIds.has(ev.event_id);

              const clearances = ev.facility_clearances || [];
              const approvedClearance =
                clearances.find((c) => c.clearance_status === 'Approved') ||
                clearances[0] ||
                null;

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
                : ev.registration_deadline
                  ? `Closes ${formatDateDisplay(ev.registration_deadline)}`
                  : 'Schedule TBA';

              const venueLabel =
                venueObj?.venue_name ||
                (/\[Modality:\s*Online\]/i.test(ev.description || '')
                  ? 'Online Session'
                  : 'DWCC Campus Venue');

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
                    </div>

                    {/* Card Body */}
                    <div className="p-4 space-y-2.5">
                      <p className="text-[11px] font-semibold text-[#1D4B2C]">
                        {ev.departments?.department_name || 'Department Event'}
                      </p>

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
                              Deadline passed · {formatShortDate(ev.registration_deadline)}
                            </p>
                          )}
                        </>
                      ) : (
                        <>
                          <p className="font-semibold text-[#1D4B2C]">
                            {slotsLeft !== null ? `${slotsLeft} slots left` : 'Open slots'}
                          </p>
                          {ev.registration_deadline && (
                            <p className="text-gray-400">
                              Register by {formatShortDate(ev.registration_deadline)}
                            </p>
                          )}
                        </>
                      )}
                    </div>

                    {isRegistered ? (
                      <span className="px-3.5 py-2 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] text-xs font-semibold shrink-0">
                        Registered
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
                        onClick={() => handleRegister(ev.event_id)}
                        className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-50 shrink-0"
                      >
                        {registeringId === ev.event_id ? 'Registering...' : 'Register'}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Bottom Tagline */}
        <p className="text-[11px] text-gray-400 pt-4">
          Discover. Participate. Be part of campus life.
        </p>
      </div>
    </SidebarLayout>
  );
}