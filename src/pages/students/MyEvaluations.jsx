import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  X,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { generateCertificateForStudent } from '../../utils/CertificateGenerator';

import { STUDENT_NAV_ITEMS } from './BrowseEvents';

const DEFAULT_CERTIFICATE_MESSAGE =
  'Congratulations {{student_name}}! Thank you for participating in {{event_title}} on {{event_date}}. Your certificate is ready with verification code {{certificate_code}}.';

function interpolateDeliveryMessage(templateText, values) {
  const base = String(templateText || '').trim() || DEFAULT_CERTIFICATE_MESSAGE;
  return base
    .replace(/\{\{\s*student_name\s*\}\}/gi, values.studentName || '')
    .replace(/\{\{\s*event_title\s*\}\}/gi, values.eventTitle || '')
    .replace(/\{\{\s*event_date\s*\}\}/gi, values.eventDate || '')
    .replace(/\{\{\s*certificate_code\s*\}\}/gi, values.certificateCode || '');
}

export default function MyEvaluations() {
  const { profile } = useAuth();
  const [attendedEvents, setAttendedEvents] = useState([]);
  const [loading, setLoading] = useState(true);

  // Active Evaluation Modal State
  const [activeEvent, setActiveEvent] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [answers, setAnswers] = useState({});
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const fetchAttendedEvaluations = async () => {
    if (!profile?.user_id) return;
    setLoading(true);

    try {
      const payload = await callProxy('getStudentEvaluations', {
        studentId: profile.user_id,
      });

      const logs = Array.isArray(payload?.logs) ? payload.logs : [];
      const submittedRows = Array.isArray(payload?.submittedRows)
        ? payload.submittedRows
        : [];
      const issuedRows = Array.isArray(payload?.issuedRows)
        ? payload.issuedRows
        : [];

      const completedSet = new Set(submittedRows.map((r) => r.event_id));
      const certMap = new Map(
        issuedRows.map((c) => [c.event_id, c.certificate_code])
      );

      const seen = new Set();
      const normalized = [];

      for (const row of logs) {
        const ev = Array.isArray(row.events) ? row.events[0] : row.events;
        if (!ev || seen.has(ev.event_id)) continue;
        seen.add(ev.event_id);

        const clearance = Array.isArray(ev.facility_clearances)
          ? ev.facility_clearances[0]
          : ev.facility_clearances;
        const venue = Array.isArray(clearance?.venues)
          ? clearance.venues[0]
          : clearance?.venues;

        normalized.push({
          ...ev,
          eventDate: clearance?.event_date || row.check_in_timestamp,
          venueName: venue?.venue_name || 'Online / Campus Venue',
          isCompleted: completedSet.has(ev.event_id),
          certificateCode: certMap.get(ev.event_id) || null,
        });
      }

      setAttendedEvents(normalized);
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to load attended evaluations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAttendedEvaluations();
  }, [profile?.user_id]);

  const handleOpenEvaluation = async (ev) => {
    if (!ev.evaluation_unlocked || ev.isCompleted) return;
    setActiveEvent(ev);
    setAnswers({});
    setErrorMsg('');
    setLoadingQuestions(true);

    try {
      if (ev.template_id) {
        const data = await callProxy('getEvaluationQuestions', {
          templateId: ev.template_id,
        });
        setQuestions(Array.isArray(data) ? data : data?.questions || []);
      } else {
        setQuestions([]);
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to load evaluation questions.');
      setQuestions([]);
    } finally {
      setLoadingQuestions(false);
    }
  };

  const formatDate = (dateInput) => {
    if (!dateInput) return 'Date TBA';
    return new Date(dateInput).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const getCustomDeliveryMessage = async (ev, fullName, certCode) => {
    let rawTemplate =
      ev?.certificateTemplate?.delivery_message ??
      ev?.delivery_message ??
      ev?.certificateMessage ??
      '';

    if (!rawTemplate && ev?.event_id) {
      try {
        const setupData = await callProxy('getEventPublishSetup', {
          eventId: ev.event_id,
          templateId: ev.template_id || null,
          approvalStatus: ev.approval_status,
        });
        rawTemplate =
          setupData?.certificateTemplate?.delivery_message ??
          setupData?.certificateMessage ??
          '';
      } catch {
        // Fall back to default message if lookup isn't available
      }
    }

    const formattedEventDate = formatDate(ev?.eventDate);

    return interpolateDeliveryMessage(rawTemplate, {
      studentName: fullName,
      eventTitle: ev?.title || '',
      eventDate: formattedEventDate,
      certificateCode: certCode || '',
    });
  };

  const handleSubmitEvaluation = async (e) => {
    e.preventDefault();
    if (!activeEvent || !profile?.user_id) return;
    setSubmitting(true);
    setErrorMsg('');

    try {
      const responseRows = questions.map((q) => ({
        event_id: activeEvent.event_id,
        student_id: profile.user_id,
        question_id: q.question_id,
        answer_text: String(answers[q.question_id] ?? '').trim(),
      }));

      if (responseRows.length > 0) {
        await callProxy('submitEvaluationResponses', {
          eventId: activeEvent.event_id,
          responses: responseRows,
        });
      }

      const fullName =
        profile?.full_name ||
        [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') ||
        profile?.email ||
        'DWCC Student';

      // 1. Generate PDF certificate via client generator
      const generatedCert = await generateCertificateForStudent({
        eventId: activeEvent.event_id,
        eventTitle: activeEvent.title,
        eventDate: activeEvent.eventDate,
        studentId: profile.user_id,
        studentFullName: fullName,
      });

      const resolvedEmailBody = await getCustomDeliveryMessage(
        activeEvent,
        fullName,
        generatedCert?.certificate_code || ''
      );

      // 2. Dispatch certificate email & finalize status via Worker proxy
      let emailStatusNote = '';
      if (profile?.email && generatedCert?.certificate_id) {
        const fnData = await callProxy('dispatchCertificateEmail', {
          certificate_id: generatedCert.certificate_id,
          event_id: activeEvent.event_id,
          student_id: profile.user_id,
          recipient_email: profile.email,
          student_name: fullName,
          event_title: activeEvent.title,
          event_date: formatDate(activeEvent.eventDate),
          certificate_code: generatedCert.certificate_code,
          certificate_url: generatedCert.downloadUrl || '',
          certificate_message: resolvedEmailBody,
          certificateMessage: resolvedEmailBody,
          email_body: resolvedEmailBody,
          pdf_base64: generatedCert.pdfBase64 || '',
        });

        if (fnData?.email_dispatch_status === 'Sent') {
          emailStatusNote = ` and emailed to ${profile.email}`;
        } else {
          emailStatusNote = ` (email status: ${fnData?.email_dispatch_status || 'Failed'})`;
        }
      } else {
        emailStatusNote = ' (missing recipient email or certificate ID)';
      }

      const auditAction =
        `EVALUATION_SUBMITTED_AND_CERT_GENERATED|${activeEvent.event_id}|${generatedCert.certificate_code}`.slice(
          0,
          255
        );

      await callProxy('recordAuditLog', {
        actionPerformed: auditAction,
      });

      const submittedEventTitle = activeEvent.title;

      setFeedback(
        `Evaluation submitted for "${submittedEventTitle}"! Certificate (${generatedCert.certificate_code}) has been generated${emailStatusNote}.`
      );

      setActiveEvent(null);
      setAnswers({});
      await fetchAttendedEvaluations();
    } catch (err) {
      setErrorMsg(
        err?.message || 'Unable to submit evaluation. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SidebarLayout
      portalLabel="DWCC STUDENT PORTAL"
      navItems={STUDENT_NAV_ITEMS}
    >
      <div className="space-y-6">
        {/* Hero Header */}
        <div>
          <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
            EVALUATIONS
          </p>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
            A little feedback. A better campus.
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            Share your experience and unlock your certificate.
          </p>
        </div>

        {/* Info Callout Banner */}
        <div className="rounded-2xl bg-[#F2F7F4] border border-[#E2ECE6] px-5 py-4 flex items-center gap-3.5">
          <div className="w-7 h-7 rounded-full bg-white border border-[#D4E4DA] flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-4 h-4 text-[#1D4B2C]" />
          </div>
          <div>
            <p className="text-xs font-bold text-gray-900">
              Attend. Reflect. Get recognized.
            </p>
            <p className="text-xs text-gray-500 mt-0.5">
              Complete an evaluation to generate and view your certificate.
            </p>
          </div>
        </div>

        {/* Submission Success Banner */}
        {feedback && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#1D4B2C] shrink-0" />
            <span>{feedback}</span>
          </div>
        )}

        {/* Section Subheader */}
        <div className="flex items-center justify-between pt-2">
          <h2 className="text-sm font-bold text-gray-900">Attended events</h2>
          <span className="text-xs text-gray-400">
            {attendedEvents.length}{' '}
            {attendedEvents.length === 1 ? 'event' : 'events'}
          </span>
        </div>

        {/* Attended Events List */}
        {loading ? (
          <div className="space-y-4">
            {[1, 2].map((n) => (
              <div
                key={n}
                className="h-32 rounded-2xl border border-gray-100 bg-gray-50/70 animate-pulse"
              />
            ))}
          </div>
        ) : attendedEvents.length === 0 ? (
          <div className="rounded-2xl border border-gray-200/80 p-10 text-center space-y-1">
            <p className="text-sm font-semibold text-gray-900">
              No attended events recorded yet
            </p>
            <p className="text-xs text-gray-500">
              Once your RFID attendance is scanned at a DWCC event, it will appear here.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {attendedEvents.map((ev) => {
              const isUnlocked = Boolean(ev.evaluation_unlocked);
              const isCompleted = ev.isCompleted || Boolean(ev.certificateCode);

              return (
                <article
                  key={ev.event_id}
                  className={`rounded-2xl border px-6 py-5 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                    isUnlocked || isCompleted
                      ? 'bg-white border-gray-200 shadow-2xs'
                      : 'bg-[#F7FAF8] border-gray-200/75'
                  }`}
                >
                  <div className="space-y-1.5">
                    <p
                      className={`text-[11px] font-semibold ${
                        isUnlocked || isCompleted
                          ? 'text-[#1D4B2C]'
                          : 'text-gray-500'
                      }`}
                    >
                      {ev.departments?.department_name || 'DWCC Event'}
                    </p>

                    <h3
                      className={`text-base font-bold leading-snug ${
                        isUnlocked || isCompleted
                          ? 'text-gray-900'
                          : 'text-gray-600'
                      }`}
                    >
                      {ev.title}
                    </h3>

                    <p className="text-xs text-gray-400 pt-0.5">
                      {formatDate(ev.eventDate)} · {ev.venueName}
                    </p>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-3 shrink-0">
                    {isCompleted ? (
                      <>
                        <span className="px-3 py-1 rounded-full bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                          Completed
                        </span>
                        <span className="px-4 py-2 rounded-xl bg-[#F2F7F4] text-[#1D4B2C] text-xs font-semibold border border-[#D4E4DA]">
                          Certificate Ready
                        </span>
                      </>
                    ) : isUnlocked ? (
                      <>
                        <span className="px-3 py-1 rounded-full bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                          Ready for feedback
                        </span>
                        <button
                          type="button"
                          onClick={() => handleOpenEvaluation(ev)}
                          className="px-5 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors"
                        >
                          Answer Evaluation
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="px-3 py-1 rounded-full bg-gray-200/75 text-gray-500 text-[11px] font-semibold">
                          Evaluation locked
                        </span>
                        <button
                          type="button"
                          disabled
                          className="px-5 py-2.5 rounded-xl bg-gray-200/80 text-gray-400 text-xs font-semibold cursor-not-allowed"
                        >
                          Waiting for organizer
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <p className="text-[11px] text-gray-400 pt-2">
          Evaluations open when the organizer releases them.
        </p>
      </div>

      {/* EVALUATION SURVEY MODAL */}
      {activeEvent && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-xl w-full p-6 shadow-2xl border border-gray-100 max-h-[90vh] flex flex-col">
            <div className="flex items-start justify-between border-b border-gray-100 pb-4 shrink-0">
              <div>
                <p className="text-[10px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                  POST-EVENT EVALUATION
                </p>
                <h3 className="text-base font-bold text-gray-900 mt-0.5">
                  {activeEvent.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveEvent(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"
                aria-label="Close evaluation modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmitEvaluation}
              className="overflow-y-auto py-4 space-y-5 flex-1 pr-1"
            >
              {errorMsg && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                  {errorMsg}
                </div>
              )}

              {loadingQuestions ? (
                <p className="text-xs text-gray-500 py-6 text-center">
                  Loading evaluation questions...
                </p>
              ) : questions.length === 0 ? (
                <p className="text-xs text-gray-600 py-4">
                  Click submit below to confirm your attendance feedback and generate your certificate.
                </p>
              ) : (
                questions.map((q, idx) => (
                  <div key={q.question_id} className="space-y-2">
                    <label className="block text-xs font-semibold text-gray-800">
                      {idx + 1}. {q.question_text}{' '}
                      {q.is_required && <span className="text-red-500">*</span>}
                    </label>

                    {q.question_type === 'Likert Scale' ? (
                      <div className="grid grid-cols-5 gap-2">
                        {[
                          { val: '5', label: '5 · Strongly Agree' },
                          { val: '4', label: '4 · Agree' },
                          { val: '3', label: '3 · Neutral' },
                          { val: '2', label: '2 · Disagree' },
                          { val: '1', label: '1 · Strongly Disagree' },
                        ].map((opt) => {
                          const selected = answers[q.question_id] === opt.val;
                          return (
                            <button
                              key={opt.val}
                              type="button"
                              onClick={() =>
                                setAnswers((prev) => ({
                                  ...prev,
                                  [q.question_id]: opt.val,
                                }))
                              }
                              className={`py-2 px-1.5 rounded-xl border text-[11px] font-semibold text-center transition-colors ${
                                selected
                                  ? 'bg-[#1D4B2C] text-white border-[#1D4B2C]'
                                  : 'bg-[#F7FAF8] text-gray-700 border-gray-200 hover:border-[#1D4B2C]/50'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <textarea
                        rows={3}
                        required={q.is_required}
                        placeholder="Write your feedback here..."
                        value={answers[q.question_id] || ''}
                        onChange={(e) =>
                          setAnswers((prev) => ({
                            ...prev,
                            [q.question_id]: e.target.value,
                          }))
                        }
                        className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                      />
                    )}
                  </div>
                ))
              )}

              <div className="flex justify-end gap-2 pt-4 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setActiveEvent(null)}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || loadingQuestions}
                  className="px-5 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50 transition-colors"
                >
                  {submitting
                    ? 'Submitting & Generating Certificate...'
                    : 'Submit Evaluation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}