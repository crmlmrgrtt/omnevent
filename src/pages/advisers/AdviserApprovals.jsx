import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';

export default function AdviserApprovals() {
  const { profile } = useAuth();
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchDeptEvents = async () => {
    if (!profile?.department_id) return;
    setLoading(true);
    const { data } = await supabase
      .from('events')
      .select('*, venues(venue_name)')
      .eq('organizing_department_id', profile.department_id)
      .order('created_at', { ascending: false });

    setEvents(data || []);
    setLoading(false);
  };

  useEffect(() => {
    fetchDeptEvents();
  }, [profile]);

  const handleEndorse = async (ev) => {
    // If facility is required, advance to 'Proposal Endorsed - Pending Facility'; otherwise 'Approved'
    const nextStatus = ev.requires_facility ? 'Pending Facility' : 'Approved';
    const { error } = await supabase
      .from('events')
      .update({ approval_status: nextStatus })
      .eq('event_id', ev.event_id);

    if (error) {
      alert(error.message);
    } else {
      fetchDeptEvents();
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Department Adviser Endorsements</h1>
        <p className="text-sm text-slate-600">
          Review and endorse project proposals submitted by your department officers.
        </p>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 border-b text-xs uppercase text-slate-600">
            <tr>
              <th className="p-4">Event ID</th>
              <th className="p-4">Title</th>
              <th className="p-4">Facility Required?</th>
              <th className="p-4">Current Status</th>
              <th className="p-4">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {loading ? (
              <tr><td colSpan="5" className="p-4 text-center">Loading...</td></tr>
            ) : events.length === 0 ? (
              <tr><td colSpan="5" className="p-4 text-center text-slate-500">No proposals found.</td></tr>
            ) : (
              events.map((ev) => (
                <tr key={ev.event_id}>
                  <td className="p-4 font-mono font-semibold">{ev.event_code || ev.event_id}</td>
                  <td className="p-4">
                    <p className="font-medium">{ev.title}</p>
                    <p className="text-xs text-slate-500">{ev.venues?.venue_name || ev.custom_venue_location}</p>
                  </td>
                  <td className="p-4">{ev.requires_facility ? 'Yes' : 'No'}</td>
                  <td className="p-4">{ev.approval_status}</td>
                  <td className="p-4">
                    {ev.approval_status === 'Pending Proposal' && (
                      <button
                        onClick={() => handleEndorse(ev)}
                        className="px-3 py-1.5 bg-blue-900 text-white rounded text-xs font-medium"
                      >
                        Endorse Proposal
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}