import { useState, useEffect, useRef } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';

export default function RfidAttendanceStation() {
  const { profile } = useAuth();
  const [events, setEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState('');
  const [rfidInput, setRfidInput] = useState('');
  const [logs, setLogs] = useState([]);
  const [scanBanner, setScanBanner] = useState(null);
  const inputRef = useRef(null);

  useEffect(() => {
    const loadEvents = async () => {
      if (!profile?.department_id) return;
      const { data } = await supabase
        .from('events')
        .select('event_id, title, audience_scope')
        .eq('organizing_department_id', profile.department_id)
        .in('approval_status', ['Published', 'Completed'])
        .order('created_at', { ascending: false });

      setEvents(data || []);
      if (data?.length > 0) setSelectedEventId(String(data[0].event_id));
    };
    loadEvents();
  }, [profile]);

  const fetchAttendanceLogs = async (evId) => {
    if (!evId) return;
    const { data } = await supabase
      .from('attendance_logs')
      .select(`
        attendance_id,
        time_in,
        is_walk_in,
        users!attendance_logs_student_id_fkey (
          student_id_number,
          first_name,
          last_name,
          departments ( department_code )
        )
      `)
      .eq('event_id', evId)
      .order('time_in', { ascending: false });

    setLogs(data || []);
  };

  useEffect(() => {
    if (selectedEventId) fetchAttendanceLogs(selectedEventId);
  }, [selectedEventId]);

  const handleRfidScan = async (e) => {
    e.preventDefault();
    const uid = rfidInput.trim();
    setRfidInput('');
    if (!uid || !selectedEventId) return;

    try {
      const { data: student, error: userErr } = await supabase
        .from('users')
        .select('user_id, student_id_number, first_name, last_name, department_id, account_status')
        .eq('rfid_uid', uid)
        .maybeSingle();

      if (userErr) throw userErr;
      if (!student) {
        setScanBanner({ type: 'error', text: `Unregistered RFID UID: ${uid}` });
        return;
      }

      if (student.account_status !== 'Active') {
        setScanBanner({
          type: 'error',
          text: `Access Denied: ${student.first_name} ${student.last_name} is ${student.account_status}`,
        });
        return;
      }

      const { data: existingLog } = await supabase
        .from('attendance_logs')
        .select('attendance_id')
        .eq('event_id', selectedEventId)
        .eq('student_id', student.user_id)
        .maybeSingle();

      if (existingLog) {
        setScanBanner({
          type: 'warn',
          text: `Already Checked In: ${student.first_name} ${student.last_name} (${student.student_id_number})`,
        });
        return;
      }

      const { data: existingReg } = await supabase
        .from('event_registrations')
        .select('registration_id')
        .eq('event_id', selectedEventId)
        .eq('student_id', student.user_id)
        .maybeSingle();

      let isWalkIn = false;

      if (!existingReg) {
        isWalkIn = true;
        const { error: walkInRegErr } = await supabase.from('event_registrations').insert({
          event_id: Number(selectedEventId),
          student_id: student.user_id,
          registration_type: 'Walk-In',
        });
        if (walkInRegErr) throw walkInRegErr;
      }

      const { error: attErr } = await supabase.from('attendance_logs').insert({
        event_id: Number(selectedEventId),
        student_id: student.user_id,
        scanned_by_officer_id: profile.user_id,
        is_walk_in: isWalkIn,
      });

      if (attErr) throw attErr;

      setScanBanner({
        type: 'success',
        text: `${isWalkIn ? '[WALK-IN]' : '[REGISTERED]'} Checked In: ${student.first_name} ${student.last_name} (${student.student_id_number})`,
      });

      fetchAttendanceLogs(selectedEventId);
    } catch (err) {
      setScanBanner({ type: 'error', text: err.message });
    } finally {
      inputRef.current?.focus();
    }
  };

  const preRegisteredCount = logs.filter((l) => !l.is_walk_in).length;
  const walkInCount = logs.filter((l) => l.is_walk_in).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">RFID Attendance Station</h1>
          <p className="text-sm text-slate-500">
            Tap student RFID card to verify registration status and classify Pre-Registered vs. Walk-In attendees.
          </p>
        </div>

        <select
          value={selectedEventId}
          onChange={(e) => setSelectedEventId(e.target.value)}
          className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
        >
          {events.map((ev) => (
            <option key={ev.event_id} value={ev.event_id}>
              [ID: {ev.event_id}] {ev.title}
            </option>
          ))}
        </select>
      </div>

      {/* Live Headcount Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200">
          <p className="text-xs text-slate-500 uppercase font-semibold">Total Checked In</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{logs.length}</p>
        </div>
        <div className="bg-emerald-50 p-4 rounded-xl border border-emerald-200">
          <p className="text-xs text-emerald-700 uppercase font-semibold">Pre-Registered Attendees</p>
          <p className="text-2xl font-bold text-emerald-900 mt-1">{preRegisteredCount}</p>
        </div>
        <div className="bg-amber-50 p-4 rounded-xl border border-amber-200">
          <p className="text-xs text-amber-700 uppercase font-semibold">Walk-In Attendees</p>
          <p className="text-2xl font-bold text-amber-900 mt-1">{walkInCount}</p>
        </div>
      </div>

      {/* RFID Scanner Input */}
      <form onSubmit={handleRfidScan} className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-3">
        <label className="block text-sm font-semibold text-slate-800">Active RFID Card Reader Input</label>
        <div className="flex gap-3">
          <input
            ref={inputRef}
            type="text"
            autoFocus
            value={rfidInput}
            onChange={(e) => setRfidInput(e.target.value)}
            placeholder="Tap RFID card or type UID and press Enter..."
            className="flex-1 px-4 py-3 border-2 border-blue-900 rounded-lg font-mono text-base"
          />
          <button
            type="submit"
            className="px-6 py-3 bg-blue-900 text-white text-sm font-medium rounded-lg hover:bg-blue-800"
          >
            Scan UID
          </button>
        </div>

        {scanBanner && (
          <div
            className={`p-3 rounded-lg text-sm font-medium ${
              scanBanner.type === 'success'
                ? 'bg-emerald-100 text-emerald-900'
                : scanBanner.type === 'warn'
                ? 'bg-amber-100 text-amber-900'
                : 'bg-red-100 text-red-900'
            }`}
          >
            {scanBanner.text}
          </div>
        )}
      </form>

      {/* Attendance Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-3">Student ID</th>
              <th className="px-4 py-3">Name</th>
              <th className="px-4 py-3">Department</th>
              <th className="px-4 py-3">Classification</th>
              <th className="px-4 py-3">Time In</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {logs.map((log) => (
              <tr key={log.attendance_id}>
                <td className="px-4 py-3 font-mono text-xs">{log.users?.student_id_number}</td>
                <td className="px-4 py-3 font-medium">
                  {log.users?.first_name} {log.users?.last_name}
                </td>
                <td className="px-4 py-3">{log.users?.departments?.department_code}</td>
                <td className="px-4 py-3">
                  <span
                    className={`px-2 py-0.5 text-xs font-semibold rounded-full ${
                      log.is_walk_in ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {log.is_walk_in ? 'Walk-In' : 'Registered'}
                  </span>
                </td>
                <td className="px-4 py-3 text-slate-500">{new Date(log.time_in).toLocaleTimeString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}