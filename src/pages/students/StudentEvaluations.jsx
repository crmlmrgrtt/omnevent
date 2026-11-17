import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';

export default function StudentEvaluations() {
  const { profile } = useAuth();
  const [availableEvals, setAvailableEvals] = useState([]);
  const [activeEvent, setActiveEvent] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [answers, setAnswers] = useState({});
  const [submitting, setSubmitting] = useState(false);

  const loadEvaluations = async () => {
    if (!profile?.user_id) return;

    const { data: attended } = await supabase
      .from('attendance_logs')
      .select(`
        event_id,
        events (
          event_id,
          title,
          evaluation_unlocked,
          departments ( department_code ),
          certificate_templates ( template_file_path )
        )
      `)
      .eq('student_id', profile.user_id);

    const { data: submitted } = await supabase
      .from('evaluation_responses')
      .select('event_id')
      .eq('student_id', profile.user_id);

    const submittedSet = new Set((submitted || []).map((s) => s.event_id));

    const unlockedList = (attended || [])
      .map((a) => a.events)
      .filter((ev) => ev && ev.evaluation_unlocked)
      .map((ev) => ({
        ...ev,
        isCompleted: submittedSet.has(ev.event_id),
      }));

    setAvailableEvals(unlockedList);
  };

  useEffect(() => {
    loadEvaluations();
  }, [profile]);

  const openEvaluationForm = async (ev) => {
    setActiveEvent(ev);
    setAnswers({});

    const { data: tpl } = await supabase
      .from('evaluation_templates')
      .select('template_id')
      .eq('event_id', ev.event_id)
      .maybeSingle();

    if (tpl) {
      const { data: qs } = await supabase
        .from('evaluation_questions')
        .select('question_id, question_text, question_type, sort_order')
        .eq('template_id', tpl.template_id)
        .order('sort_order', { ascending: true });

      setQuestions(qs || []);
    } else {
      setQuestions([]);
    }
  };

  const handleSubmitEvaluation = async (e) => {
    e.preventDefault();
    if (!activeEvent) return;
    setSubmitting(true);

    try {
      const { error: respErr } = await supabase.from('evaluation_responses').insert({
        event_id: activeEvent.event_id,
        student_id: profile.user_id,
        answers_json: answers,
      });

      if (respErr) throw respErr;

      const tplObj = Array.isArray(activeEvent.certificate_templates)
        ? activeEvent.certificate_templates[0]
        : activeEvent.certificate_templates;

      const certCode = `DWCC-${activeEvent.event_id}-${profile.student_id_number}-${Date.now().toString().slice(-4)}`;
      const templatePath =
        tplObj?.template_file_path || `https://omnevent.dwcc.edu.ph/verify/${certCode}`;

      const { data: certRow, error: certErr } = await supabase
        .from('issued_certificates')
        .insert({
          event_id: activeEvent.event_id,
          student_id: profile.user_id,
          certificate_url: templatePath,
          verification_hash: certCode,
          email_dispatched: true,
        })
        .select('certificate_id')
        .single();

      if (certErr) throw certErr;

      await supabase.functions.invoke('send-certificate-email', {
        body: {
          certificate_id: certRow.certificate_id,
          student_email: profile.email,
          student_name: `${profile.first_name} ${profile.last_name}`,
          event_title: activeEvent.title,
          template_file_path: templatePath,
          verification_hash: certCode,
        },
      });

      alert(`Thank you! Your evaluation was submitted and your certificate has been sent to ${profile.email}.`);
      setActiveEvent(null);
      loadEvaluations();
    } catch (err) {
      alert(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Post-Event Evaluations</h1>
        <p className="text-sm text-slate-500">
          Evaluations appear here once the hosting department finishes the event. Complete your evaluation to automatically receive your certificate in Gmail.
        </p>
      </div>

      {availableEvals.length === 0 ? (
        <div className="bg-white p-6 rounded-xl border border-slate-200 text-sm text-slate-500">
          No unlocked post-event evaluations available yet.
        </div>
      ) : (
        <div className="space-y-3">
          {availableEvals.map((ev) => (
            <div
              key={ev.event_id}
              className="bg-white p-5 rounded-xl border border-slate-200 flex items-center justify-between"
            >
              <div>
                <span className="text-xs font-semibold text-blue-800">{ev.departments?.department_code}</span>
                <h3 className="text-base font-bold text-slate-900">{ev.title}</h3>
              </div>

              {ev.isCompleted ? (
                <span className="px-3 py-1.5 bg-emerald-100 text-emerald-800 text-xs font-semibold rounded-lg">
                  Evaluated &bull; Certificate Sent
                </span>
              ) : (
                <button
                  onClick={() => openEvaluationForm(ev)}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium rounded-lg"
                >
                  Answer Evaluation
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {activeEvent && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleSubmitEvaluation}
            className="bg-white rounded-xl max-w-xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <h3 className="text-lg font-bold text-slate-900">Evaluate: {activeEvent.title}</h3>

            {questions.map((q, idx) => (
              <div key={q.question_id} className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-800">
                  {idx + 1}. {q.question_text}
                </label>

                {q.question_type === 'Likert' ? (
                  <select
                    required
                    value={answers[q.question_id] || ''}
                    onChange={(e) => setAnswers({ ...answers, [q.question_id]: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                  >
                    <option value="">Select Rating (1 - 5)</option>
                    <option value="5">5 - Strongly Agree / Very Satisfied</option>
                    <option value="4">4 - Agree / Satisfied</option>
                    <option value="3">3 - Neutral</option>
                    <option value="2">2 - Disagree / Dissatisfied</option>
                    <option value="1">1 - Strongly Disagree / Very Dissatisfied</option>
                  </select>
                ) : (
                  <textarea
                    rows={2}
                    required
                    value={answers[q.question_id] || ''}
                    onChange={(e) => setAnswers({ ...answers, [q.question_id]: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                )}
              </div>
            ))}

            <div className="flex justify-end gap-2 pt-3 border-t">
              <button
                type="button"
                onClick={() => setActiveEvent(null)}
                className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium rounded-lg"
              >
                {submitting ? 'Generating Certificate...' : 'Submit Evaluation & Send Certificate'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}