import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';

const STATUS_OPTIONS = [
  'Pending',
  'Project Proposal Approved',
  'Approved',
  'Rejected',
];

export default function FacilityApprovals() {
  const { profile } = useAuth();
  const [events, setEvents] = useState([]);
  const [searchEventId, setSearchEventId] = useState('');
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState(null);

  // Uniform Edit Status Modal State
  const [editingEvent, setEditingEvent] = useState(null);
  const [selectedStatus, setSelectedStatus] = useState('');
  const [editRemarks, setEditRemarks] = useState('');

  const fetchEvents = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('events')
      .select(`
        event_id,
        title,
        description,
        audience_scope,
        approval_status,
        created_at,
        departments ( department_code, department_name ),
        facility_clearances (
          clearance_id,
          venue_id,
          event_date,
          start_time,
          end_time,
          clearance_status,
          remarks,
          venues ( venue_name, max_capacity )
        )
      `)
      .order('created_at', { ascending: false });

    if (error) console.error('Error fetching events:', error);
    setEvents(data || []);
    setLoading(false);
  };

  useEffect(() => {
    fetchEvents();
  }, []);

  // Open the uniform Edit Status modal for any event
  const openEditModal = (ev, fc) => {
    setEditingEvent({ ...ev, fc });
    setSelectedStatus(ev.approval_status);
    setEditRemarks(fc?.remarks || '');
  };

  // Integrated Approve / Reject / Stage Update handler driven by Admin's selection
  const handleSaveEditedStatus = async (e) => {
    e.preventDefault();
    if (!editingEvent) return;

    const finalRemarks =
      editRemarks.trim() ||
      (selectedStatus === 'Rejected'
        ? 'Rejected by Admin Office'
        : selectedStatus === 'Approved'
        ? 'Approved by Admin Office'
        : `Status updated to ${selectedStatus} by Admin Office`);

    setProcessingId(editingEvent.event_id);
    try {
      // 1. Update event approval_status (unlocks Canva & Evaluations if set to 'Approved')
      const { error: evErr } = await supabase
        .from('events')
        .update({ approval_status: selectedStatus })
        .eq('event_id', editingEvent.event_id);

      if (evErr) throw evErr;

      // 2. If the event has a campus facility request, run the corresponding Approve/Reject/Pending update
      if (editingEvent.fc) {
        let mappedClearanceStatus = 'Pending';
        if (selectedStatus === 'Rejected') {
          mappedClearanceStatus = 'Rejected';
        } else if (['Approved', 'Published', 'Completed'].includes(selectedStatus)) {
          mappedClearanceStatus = 'Approved';
        }

        const { error: fcErr } = await supabase
          .from('facility_clearances')
          .update({
            clearance_status: mappedClearanceStatus,
            reviewed_by_admin_id: profile.user_id,
            remarks: finalRemarks,
            reviewed_at: new Date().toISOString(),
          })
          .eq('clearance_id', editingEvent.fc.clearance_id);

        if (fcErr) throw fcErr;
      }

      setEditingEvent(null);
      await fetchEvents();
    } catch (err) {
      alert(err.message);
    } finally {
      setProcessingId(null);
    }
  };

  const filtered = events.filter(
    (ev) =>
      String(ev.event_id).toLowerCase().includes(searchEventId.trim().toLowerCase()) ||
      ev.title.toLowerCase().includes(searchEventId.trim().toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Admin Office Event &amp; Facility Approvals</h1>
          <p className="text-sm text-slate-500">
            Search by Event ID from submitted project proposals and click Edit Status to approve, reject, or update event and facility statuses.
          </p>
        </div>

        <input
          type="text"
          value={searchEventId}
          onChange={(e) => setSearchEventId(e.target.value)}
          placeholder="Search Event ID or Title..."
          className="px-3 py-2 border border-slate-300 rounded-lg text-sm w-full md:w-72"
        />
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Loading event requests...</p>
      ) : (
        <div className="space-y-4">
          {filtered.map((ev) => {
            const fc = Array.isArray(ev.facility_clearances)
              ? ev.facility_clearances[0]
              : ev.facility_clearances;
            const isBusy = processingId === ev.event_id;

            return (
              <div
                key={ev.event_id}
                className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs bg-slate-100 text-slate-800 px-2.5 py-0.5 rounded border border-slate-300">
                      Event ID: {ev.event_id}
                    </span>
                    <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-800">
                      {ev.approval_status}
                    </span>
                    <span className="text-xs text-slate-500">
                      {ev.departments?.department_code} &bull; {ev.audience_scope}
                    </span>
                  </div>

                  <h3 className="text-base font-bold text-slate-900">{ev.title}</h3>
                  <p className="text-sm text-slate-600">{ev.description}</p>

                  {fc ? (
                    <p className="text-xs text-slate-700 pt-1">
                      Facility Request: <strong>{fc.venues?.venue_name}</strong> on {fc.event_date} ({fc.start_time} &ndash; {fc.end_time}) &bull; Clearance:{' '}
                      <span className="font-semibold">{fc.clearance_status}</span>
                    </p>
                  ) : (
                    <p className="text-xs text-slate-500 pt-1">
                      Online / Virtual Event (No campus facility required &mdash; Project proposal approval only)
                    </p>
                  )}
                </div>

                {/* Single Uniform Edit Status Button */}
                <div className="flex items-center shrink-0">
                  <button
                    disabled={isBusy}
                    onClick={() => openEditModal(ev, fc)}
                    className="px-4 py-2 bg-blue-900 hover:bg-blue-800 text-white text-xs font-medium rounded-lg disabled:opacity-50"
                  >
                    Edit Status
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Uniform Edit Status Modal (Handles Approve, Reject, and Stage Changes) */}
      {editingEvent && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleSaveEditedStatus}
            className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 shadow-lg"
          >
            <div>
              <h3 className="text-lg font-bold text-slate-900">Edit Event Status</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {editingEvent.title} (ID: {editingEvent.event_id})
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Select Action / Status</label>
              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                {STATUS_OPTIONS.map((status) => (
                  <option key={status} value={status}>
                    {status === 'Approved'
                      ? 'Approved (Approve Event & Facility)'
                      : status === 'Rejected'
                      ? 'Rejected (Reject Event & Facility)'
                      : status}
                  </option>
                ))}
              </select>
            </div>

            {editingEvent.fc && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Admin Remarks {selectedStatus === 'Rejected' ? '(Required for Rejection)' : '(Optional)'}
                </label>
                <textarea
                  rows={2}
                  required={selectedStatus === 'Rejected'}
                  value={editRemarks}
                  onChange={(e) => setEditRemarks(e.target.value)}
                  placeholder={
                    selectedStatus === 'Rejected'
                      ? 'State reason for rejecting this request...'
                      : 'Optional notes for the requesting department...'
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t">
              <button
                type="button"
                onClick={() => setEditingEvent(null)}
                className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={processingId === editingEvent.event_id}
                className={`px-5 py-2 text-white text-sm font-medium rounded-lg disabled:opacity-50 ${
                  selectedStatus === 'Rejected'
                    ? 'bg-red-600 hover:bg-red-700'
                    : selectedStatus === 'Approved'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-blue-900 hover:bg-blue-800'
                }`}
              >
                {selectedStatus === 'Approved'
                  ? 'Confirm Approval'
                  : selectedStatus === 'Rejected'
                  ? 'Confirm Rejection'
                  : 'Save Status'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}