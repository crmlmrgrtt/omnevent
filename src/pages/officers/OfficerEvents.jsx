import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';

export default function OfficerEvents() {
  const { profile } = useAuth();
  const [events, setEvents] = useState([]);
  const [venues, setVenues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // 1. Event Request Form (Evaluations & Canva templates are LOCKED at this stage)
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [audienceScope, setAudienceScope] = useState('Department-Only');
  const [maxLimit, setMaxLimit] = useState(100);
  const [regDeadline, setRegDeadline] = useState('');
  const [selectedVenue, setSelectedVenue] = useState(''); // 'ONLINE' or venue_id
  const [eventDate, setEventDate] = useState('');
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('17:00');

  // 2. Publish Modal State (UNLOCKED only when approval_status === 'Approved')
  const [publishingEvent, setPublishingEvent] = useState(null);
  const [templateFilePath, setTemplateFilePath] = useState('');
  const [evalQuestions, setEvalQuestions] = useState([
    { question_text: 'How satisfied were you with the overall event organization?', question_type: 'Likert' },
    { question_text: 'What did you learn or enjoy most from this activity?', question_type: 'Open-Ended' },
  ]);

  const isCampusFacility = selectedVenue !== '' && selectedVenue !== 'ONLINE';

  const fetchData = async () => {
    if (!profile?.department_id) return;
    setLoading(true);

    const [{ data: eventsData, error: evErr }, { data: venuesData }] = await Promise.all([
      supabase
        .from('events')
        .select(`
          event_id,
          title,
          description,
          audience_scope,
          max_registration_limit,
          registration_deadline,
          approval_status,
          evaluation_unlocked,
          created_at,
          certificate_templates (
            template_id,
            template_file_path
          ),
          facility_clearances (
            clearance_id,
            venue_id,
            event_date,
            start_time,
            end_time,
            clearance_status,
            remarks,
            venues ( venue_name )
          )
        `)
        .eq('organizing_department_id', profile.department_id)
        .order('created_at', { ascending: false }),
      supabase.from('venues').select('venue_id, venue_name, max_capacity').order('venue_name'),
    ]);

    if (evErr) console.error('Error fetching events:', evErr);
    setEvents(eventsData || []);
    setVenues(venuesData || []);
    setLoading(false);
  };

  useEffect(() => {
    fetchData();
  }, [profile]);

  // Step 1: Create initial Event Request (Generates Event ID; Canva & Evaluations stay locked)
  const handleCreateEvent = async (e) => {
    e.preventDefault();
    if (!profile?.department_id) {
      alert('Your officer account has no assigned department.');
      return;
    }

    setSubmitting(true);
    try {
      const { data: newEvent, error: eventErr } = await supabase
        .from('events')
        .insert({
          title,
          description,
          organizing_department_id: profile.department_id,
          created_by_officer_id: profile.user_id,
          audience_scope: audienceScope,
          max_registration_limit: Number(maxLimit) || 100,
          registration_deadline: regDeadline ? new Date(regDeadline).toISOString() : null,
          approval_status: 'Pending',
          evaluation_unlocked: false,
        })
        .select('event_id')
        .single();

      if (eventErr) throw eventErr;

      if (isCampusFacility) {
        const { error: fcErr } = await supabase.from('facility_clearances').insert({
          event_id: newEvent.event_id,
          venue_id: Number(selectedVenue),
          event_date: eventDate,
          start_time: startTime,
          end_time: endTime,
          clearance_status: 'Pending',
        });
        if (fcErr) throw fcErr;
      }

      alert(
        `Event Request Created!\nGenerated Event ID: ${newEvent.event_id}\nCanva templates and evaluations will unlock once the Admin Office approves this Event ID.`
      );

      setTitle('');
      setDescription('');
      setSelectedVenue('');
      setEventDate('');
      fetchData();
    } catch (err) {
      alert(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  // Step 2: Unlocked ONLY after Admin Office approval — Configure Canva Template & Evaluations
  const handlePublishEvent = async (e) => {
    e.preventDefault();
    if (!publishingEvent || publishingEvent.approval_status !== 'Approved') return;

    try {
      // A. Save Canva certificate template into `certificate_templates.template_file_path`
      const { data: existingCertTpl } = await supabase
        .from('certificate_templates')
        .select('template_id')
        .eq('event_id', publishingEvent.event_id)
        .maybeSingle();

      if (existingCertTpl) {
        const { error: certUpdErr } = await supabase
          .from('certificate_templates')
          .update({
            template_file_path: templateFilePath,
          })
          .eq('template_id', existingCertTpl.template_id);
        if (certUpdErr) throw certUpdErr;
      } else {
        const { error: certInsErr } = await supabase
          .from('certificate_templates')
          .insert({
            event_id: publishingEvent.event_id,
            template_file_path: templateFilePath,
          });
        if (certInsErr) throw certInsErr;
      }

      // B. Save Evaluation Template & Questions
      const { data: existingEvalTpl } = await supabase
        .from('evaluation_templates')
        .select('template_id')
        .eq('event_id', publishingEvent.event_id)
        .maybeSingle();

      let evalTemplateId = existingEvalTpl?.template_id;

      if (!evalTemplateId) {
        const { data: createdTpl, error: tplErr } = await supabase
          .from('evaluation_templates')
          .insert({
            event_id: publishingEvent.event_id,
            title: `${publishingEvent.title} - Post-Event Evaluation`,
          })
          .select('template_id')
          .single();

        if (tplErr) throw tplErr;
        evalTemplateId = createdTpl.template_id;
      } else {
        await supabase.from('evaluation_questions').delete().eq('template_id', evalTemplateId);
      }

      const validQuestions = evalQuestions
        .filter((q) => q.question_text.trim() !== '')
        .map((q, idx) => ({
          template_id: evalTemplateId,
          question_text: q.question_text.trim(),
          question_type: q.question_type,
          sort_order: idx + 1,
        }));

      if (validQuestions.length > 0) {
        const { error: qErr } = await supabase.from('evaluation_questions').insert(validQuestions);
        if (qErr) throw qErr;
      }

      // C. Mark Event as Published
      const { error: pubErr } = await supabase
        .from('events')
        .update({ approval_status: 'Published' })
        .eq('event_id', publishingEvent.event_id);

      if (pubErr) throw pubErr;

      alert('Canva template & evaluation saved! Event is now Published to students.');
      setPublishingEvent(null);
      fetchData();
    } catch (err) {
      alert(err.message);
    }
  };

  const toggleEvaluationVisibility = async (ev) => {
    const nextUnlocked = !ev.evaluation_unlocked;
    const { error } = await supabase
      .from('events')
      .update({
        evaluation_unlocked: nextUnlocked,
        approval_status: nextUnlocked ? 'Completed' : ev.approval_status,
      })
      .eq('event_id', ev.event_id);

    if (error) alert(error.message);
    else fetchData();
  };

  const getStatusBanner = (ev) => {
    const fc = Array.isArray(ev.facility_clearances) ? ev.facility_clearances[0] : ev.facility_clearances;
    if (ev.approval_status === 'Project Proposal Approved' && fc) {
      return 'Project Proposal Approved, please process your facility request';
    }
    if (ev.approval_status === 'Pending' && fc) {
      return 'Awaiting Admin Office Proposal & Facility Clearance';
    }
    if (ev.approval_status === 'Pending' && !fc) {
      return 'Awaiting Admin Office Proposal Approval (Online / No Facility)';
    }
    return ev.approval_status;
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Department Event Requests & Publishing</h1>
        <p className="text-sm text-slate-500">
          Request an event first to generate your Event ID. Canva certificate templates and evaluation forms unlock automatically once the Admin Office approves your event.
        </p>
      </div>

      {/* Step 1: Request New Event (Evaluations & Canva Locked) */}
      <form onSubmit={handleCreateEvent} className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-800">1. Request New Event (Generates Event ID)</h2>
          <span className="text-xs bg-slate-100 text-slate-600 px-2.5 py-1 rounded-md border border-slate-200">
            Canva Template &amp; Evaluation Builder Locked Until Admin Approval
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Event Title</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Annual IT Symposium 2026"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Audience Scope</label>
            <select
              value={audienceScope}
              onChange={(e) => setAudienceScope(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            >
              <option value="Department-Only">Department-Only</option>
              <option value="Campus-Wide">Campus-Wide</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">Event Description &amp; Objectives</label>
          <textarea
            rows={3}
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Max Registration Limit</label>
            <input
              type="number"
              min="1"
              value={maxLimit}
              onChange={(e) => setMaxLimit(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Registration Deadline</label>
            <input
              type="datetime-local"
              value={regDeadline}
              onChange={(e) => setRegDeadline(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Venue / Modality</label>
            <select
              required
              value={selectedVenue}
              onChange={(e) => setSelectedVenue(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            >
              <option value="">Select Venue or Online...</option>
              <option value="ONLINE">Online / Virtual (No Facility Required)</option>
              {venues.map((v) => (
                <option key={v.venue_id} value={v.venue_id}>
                  {v.venue_name} (Cap: {v.max_capacity})
                </option>
              ))}
            </select>
          </div>
        </div>

        {isCampusFacility && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 bg-slate-50 rounded-lg border border-slate-200">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Event Date</label>
              <input
                type="date"
                required
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Start Time</label>
              <input
                type="time"
                required
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">End Time</label>
              <input
                type="time"
                required
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="px-5 py-2.5 bg-blue-900 hover:bg-blue-800 text-white text-sm font-medium rounded-lg disabled:opacity-50"
        >
          {submitting ? 'Generating Event ID...' : 'Submit Event Request & Generate Event ID'}
        </button>
      </form>

      {/* Step 2: Department Events List (Publish unlocks ONLY when Admin approves) */}
      <div className="space-y-4">
        <h2 className="text-lg font-semibold text-slate-800">2. Department Event Requests &amp; Status</h2>

        {loading ? (
          <p className="text-sm text-slate-500">Loading events...</p>
        ) : events.length === 0 ? (
          <p className="text-sm text-slate-500">No events requested yet.</p>
        ) : (
          events.map((ev) => {
            const fc = Array.isArray(ev.facility_clearances) ? ev.facility_clearances[0] : ev.facility_clearances;
            const certTpl = Array.isArray(ev.certificate_templates)
              ? ev.certificate_templates[0]
              : ev.certificate_templates;

            return (
              <div
                key={ev.event_id}
                className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-0.5 text-xs font-mono font-semibold bg-slate-100 text-slate-800 rounded border border-slate-300">
                      Event ID: {ev.event_id}
                    </span>
                    <span className="px-2.5 py-0.5 text-xs font-medium rounded-full bg-amber-100 text-amber-800">
                      {getStatusBanner(ev)}
                    </span>
                    <span className="text-xs text-slate-500">{ev.audience_scope}</span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{ev.title}</h3>
                  <p className="text-sm text-slate-600">{ev.description}</p>
                  <p className="text-xs text-slate-500">
                    {fc
                      ? `Venue: ${fc.venues?.venue_name} • ${fc.event_date} (${fc.start_time} - ${fc.end_time}) • Facility: ${fc.clearance_status}`
                      : 'Venue: Online / Virtual (No campus facility required)'}
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {['Pending', 'Project Proposal Approved'].includes(ev.approval_status) && (
                    <span className="px-3 py-2 bg-slate-100 text-slate-500 text-xs font-medium rounded-lg border border-slate-200">
                      Locked (Awaiting Admin Approval)
                    </span>
                  )}

                  {ev.approval_status === 'Approved' && (
                    <button
                      onClick={() => {
                        setPublishingEvent(ev);
                        setTemplateFilePath(certTpl?.template_file_path || '');
                      }}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium rounded-lg"
                    >
                      Configure Canva &amp; Evaluations to Publish
                    </button>
                  )}

                  {['Published', 'Completed'].includes(ev.approval_status) && (
                    <button
                      onClick={() => toggleEvaluationVisibility(ev)}
                      className={`px-4 py-2 text-xs font-medium rounded-lg ${
                        ev.evaluation_unlocked
                          ? 'bg-slate-200 text-slate-800 hover:bg-slate-300'
                          : 'bg-indigo-600 text-white hover:bg-indigo-700'
                      }`}
                    >
                      {ev.evaluation_unlocked
                        ? 'Evaluations Active (Close)'
                        : 'Finish Event & Unlock Evaluations'}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Unlocked Only After Admin Approval: Canva Template & Evaluation Builder Modal */}
      {publishingEvent && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handlePublishEvent}
            className="bg-white rounded-xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <h3 className="text-lg font-bold text-slate-900">
              Publish Approved Event: {publishingEvent.title} (ID: {publishingEvent.event_id})
            </h3>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Canva Certificate Template File Path / Design URL
              </label>
              <input
                type="text"
                required
                value={templateFilePath}
                onChange={(e) => setTemplateFilePath(e.target.value)}
                placeholder="https://www.canva.com/design/... or storage file path"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-sm font-semibold text-slate-800">Post-Event Evaluation Questions</label>
                <button
                  type="button"
                  onClick={() =>
                    setEvalQuestions([...evalQuestions, { question_text: '', question_type: 'Likert' }])
                  }
                  className="text-xs text-blue-700 font-medium hover:underline"
                >
                  + Add Question
                </button>
              </div>

              {evalQuestions.map((q, idx) => (
                <div key={idx} className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={q.question_text}
                    onChange={(e) => {
                      const next = [...evalQuestions];
                      next[idx].question_text = e.target.value;
                      setEvalQuestions(next);
                    }}
                    placeholder={`Question ${idx + 1}`}
                    className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                  <select
                    value={q.question_type}
                    onChange={(e) => {
                      const next = [...evalQuestions];
                      next[idx].question_type = e.target.value;
                      setEvalQuestions(next);
                    }}
                    className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                  >
                    <option value="Likert">Likert (1-5)</option>
                    <option value="Open-Ended">Open-Ended</option>
                  </select>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t">
              <button
                type="button"
                onClick={() => setPublishingEvent(null)}
                className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium rounded-lg"
              >
                Publish Event Now
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}