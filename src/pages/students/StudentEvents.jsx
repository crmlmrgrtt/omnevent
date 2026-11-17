import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';

export default function StudentEvents() {
  const { profile } = useAuth();
  const [events, setEvents] = useState([]);
  const [registeredIds, setRegisteredIds] = useState(new Set());
  const [loading, setLoading] = useState(true);

  const loadEvents = async () => {
    if (!profile?.user_id) return;
    setLoading(true);

    const [{ data: eventsData }, { data: regsData }] = await Promise.all([
      supabase
        .from('events')
        .select(`
          event_id,
          title,
          description,
          audience_scope,
          organizing_department_id,
          max_registration_limit,
          registration_deadline,
          pubmat_url,
          approval_status,
          departments ( department_code, department_name ),
          facility_clearances (
            event_date,
            start_time,
            end_time,
            venues ( venue_name )
          )
        `)
        .eq('approval_status', 'Published')
        .order('created_at', { ascending: false }),
      supabase.from('event_registrations').select('event_id').eq('student_id', profile.user_id),
    ]);

    setEvents(eventsData || []);
    setRegisteredIds(new Set((regsData || []).map((r) => r.event_id)));
    setLoading(false);
  };

  useEffect(() => {
    loadEvents();
  }, [profile]);

  const handleRegister = async (ev) => {
    if (profile.account_status !== 'Active') {
      alert('Only Active enrolled students can register for new events.');
      return;
    }

    if (ev.audience_scope === 'Department-Only' && ev.organizing_department_id !== profile.department_id) {
      alert('This event is exclusive to students of the hosting department.');
      return;
    }

    const { error } = await supabase.from('event_registrations').insert({
      event_id: ev.event_id,
      student_id: profile.user_id,
      registration_type: 'Pre-Registered',
    });

    if (error) {
      alert(error.message);
    } else {
      alert('Successfully registered for the event!');
      loadEvents();
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Published Campus Events</h1>
        <p className="text-sm text-slate-500">
          Browse Campus-Wide and Department-Only activities at Divine Word College of Calapan.
        </p>
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Loading published events...</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {events.map((ev) => {
            const fc = Array.isArray(ev.facility_clearances) ? ev.facility_clearances[0] : ev.facility_clearances;
            const isRegistered = registeredIds.has(ev.event_id);
            const isDeptRestricted =
              ev.audience_scope === 'Department-Only' && ev.organizing_department_id !== profile.department_id;

            return (
              <div
                key={ev.event_id}
                className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col justify-between"
              >
                <div>
                  {ev.pubmat_url && (
                    <img src={ev.pubmat_url} alt={ev.title} className="w-full h-44 object-cover" />
                  )}
                  <div className="p-5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-800">
                        {ev.departments?.department_code} &bull; {ev.audience_scope}
                      </span>
                      <span className="text-xs font-mono text-slate-400">ID: {ev.event_id}</span>
                    </div>
                    <h3 className="text-lg font-bold text-slate-900">{ev.title}</h3>
                    <p className="text-sm text-slate-600">{ev.description}</p>
                    <p className="text-xs text-slate-500 pt-1">
                      {fc
                        ? `Venue: ${fc.venues?.venue_name} • ${fc.event_date} (${fc.start_time} - ${fc.end_time})`
                        : 'Venue: Online / Virtual Event'}
                    </p>
                  </div>
                </div>

                <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
                  <span className="text-xs text-slate-500">Capacity: {ev.max_registration_limit}</span>

                  {isRegistered ? (
                    <span className="px-4 py-1.5 bg-emerald-100 text-emerald-800 text-xs font-semibold rounded-lg">
                      Registered
                    </span>
                  ) : isDeptRestricted ? (
                    <span className="px-3 py-1.5 bg-slate-200 text-slate-600 text-xs font-medium rounded-lg">
                      Department-Only ({ev.departments?.department_code})
                    </span>
                  ) : (
                    <button
                      onClick={() => handleRegister(ev)}
                      className="px-4 py-1.5 bg-blue-900 hover:bg-blue-800 text-white text-xs font-medium rounded-lg"
                    >
                      Register Now
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}