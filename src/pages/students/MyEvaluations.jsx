import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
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
    .replace(/\{\{\s*fullname\s*\}\}/gi, values.studentName || '')
    .replace(/\{\{\s*event_title\s*\}\}/gi, values.eventTitle || '')
    .replace(/\{\{\s*event_date\s*\}\}/gi, values.eventDate || '')
    .replace(/\{\{\s*certificate_code\s*\}\}/gi, values.certificateCode || '')
    .replace(/\{\{\s*department_name\s*\}\}/gi, values.departmentName || 'DWCC');
}

function formatDate(dateInput) {
  if (!dateInput) return 'Date TBA';
  const dt = new Date(dateInput);
  if (Number.isNaN(dt.getTime())) return String(dateInput);
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function resolveStudentFullName(profile) {
  return (
    String(
      profile?.fullname ??
        profile?.full_name ??
        [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') ??
        profile?.email ??
        'DWCC Student'
    ).trim() || 'DWCC Student'
  );
}

function resolveStudentEmail(profile) {
  return String(
    profile?.email ??
      profile?.dwcc_email ??
      profile?.user_email ??
      ''
  ).trim();
}

function unwrapProxyPayload(payload) {
  if (
    payload &&
    typeof payload === 'object' &&
    payload.data &&
    !Array.isArray(payload.data)
  ) {
    return payload.data;
  }
  return payload || {};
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

  const fetchAttendedEvaluations = useCallback(async () => {
    if (!profile?.user_id) return;
    setLoading(true);
    setErrorMsg('');

    try {
      const payload = await callProxy('getStudentEvaluations', {
        studentId: profile.user_id,
      });

      const container = unwrapProxyPayload(payload);

      if (Array.isArray(container?.evaluations)) {
        const seen = new Set();
        const normalized = [];

        for (const item of container.evaluations) {
          const evId = item?.event_id;
          if (!evId || seen.has(evId)) continue;
          seen.add(evId);

          const isCompleted = Boolean(
            item?.has_submitted ||
              item?.eval_status === 'Submitted' ||
              item?.certificate?.certificate_code
          );

          normalized.push({
            ...item,
            event_id: evId,
            title: item?.title || 'Untitled Event',
            eventDate: item?.event_date || item?.check_in_timestamp || null,
            venueName: item?.venue_name || 'Online / Campus Venue',
            departmentLabel:
              item?.department_name || item?.department_code || 'DWCC Event',
            evaluation_unlocked: Boolean(item?.evaluation_unlocked),
            isCompleted,
            certificateCode: item?.certificate?.certificate_code || null,
          });
        }

        setAttendedEvents(normalized);
        return;
      }

      const logs = Array.isArray(container?.logs) ? container.logs : [];
      const submittedRows = Array.isArray(container?.submittedRows)
        ? container.submittedRows
        : [];
      const issuedRows = Array.isArray(container?.issuedRows)
        ? container.issuedRows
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
        const dept = Array.isArray(ev.departments)
          ? ev.departments[0]
          : ev.departments;

        normalized.push({
          ...ev,
          eventDate: clearance?.event_date || row.check_in_timestamp,
          venueName: venue?.venue_name || 'Online / Campus Venue',
          departmentLabel: dept?.department_name || 'DWCC Event',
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
  }, [profile?.user_id]);

  useEffect(() => {
    fetchAttendedEvaluations();
  }, [fetchAttendedEvaluations]);

  const handleOpenEvaluation = async (ev) => {
    if (!ev.evaluation_unlocked || ev.isCompleted) return;
    setActiveEvent(ev);
    setAnswers({});
    setErrorMsg('');

    if (Array.isArray(ev.questions) && ev.questions.length > 0) {
      setQuestions(ev.questions);
      setLoadingQuestions(false);
      return;
    }

    if (!ev.template_id && !ev.event_id) {
      setQuestions([]);
      setLoadingQuestions(false);
      return;
    }

    setLoadingQuestions(true);

    try {
      const data = await callProxy('getEvaluationQuestions', {
        eventId: ev.event_id,
        templateId: ev.template_id || null,
      });
      const qContainer = unwrapProxyPayload(data);
      setQuestions(
        Array.isArray(qContainer) ? qContainer : qContainer?.questions || []
      );
    } catch {
      setQuestions([]);
    } finally {
      setLoadingQuestions(false);
    }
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
        const setupContainer = unwrapProxyPayload(setupData);
        rawTemplate =
          setupContainer?.certificateTemplate?.delivery_message ??
          setupContainer?.delivery_message ??
          setupContainer?.certificateMessage ??
          '';
      } catch {
        // Fall back to default message if lookup isn't available
      }
    }

    return interpolateDeliveryMessage(rawTemplate, {
      studentName: fullName,
      eventTitle: ev?.title || '',
      eventDate: formatDate(ev?.eventDate),
      certificateCode: certCode || '',
      departmentName: ev?.departmentLabel || 'DWCC',
    });
  };

  const handleSubmitEvaluation = async (e) => {
    e.preventDefault();
    if (!activeEvent || !profile?.user_id) return;
    setErrorMsg('');

    const missingRequired = questions.find(
      (q) => q.is_required && !String(answers[q.question_id] ?? '').trim()
    );
    if (missingRequired) {
      setErrorMsg(
        `Please answer the required question: "${missingRequired.question_text}"`
      );
      return;
    }

    setSubmitting(true);

    try {
      const fullName = resolveStudentFullName(profile);
      const studentEmail = resolveStudentEmail(profile);

      const responseRows = questions
        .map((q) => {
          const cleanAnswer = String(answers[q.question_id] ?? '').trim();
          if (!cleanAnswer) return null;
          return {
            event_id: activeEvent.event_id,
            student_id: profile.user_id,
            question_id: q.question_id,
            answer_text: cleanAnswer,
          };
        })
        .filter(Boolean);

      if (questions.length > 0 && responseRows.length === 0) {
        setErrorMsg('Please provide at least one answer before submitting.');
        setSubmitting(false);
        return;
      }

      // 1. Save evaluation responses FIRST so evaluation_responses exists before certificate generation
      try {
        await callProxy('submitEvaluationResponses', {
          eventId: activeEvent.event_id,
          event_id: activeEvent.event_id,
          studentId: profile.user_id,
          student_id: profile.user_id,
          responses: responseRows,
          answers: responseRows,
        });
      } catch (evalSaveErr) {
        await callProxy('submitStudentEvaluation', {
          eventId: activeEvent.event_id,
          event_id: activeEvent.event_id,
          studentId: profile.user_id,
          student_id: profile.user_id,
          skipCertificate: true,
          answers: responseRows,
          responses: responseRows,
        }).catch(() => {
          throw evalSaveErr;
        });
      }

      // 2. Generate PDF on canvas & upload to Supabase bucket 'issued-certificates'
      const generatedCert = await generateCertificateForStudent({
        eventId: activeEvent.event_id,
        eventTitle: activeEvent.title,
        eventDate: activeEvent.eventDate,
        studentId: profile.user_id,
        studentFullName: fullName,
      });

      const resolvedCertCode = generatedCert?.certificate_code || '';
      const resolvedCertId = generatedCert?.certificate_id || null;
      const resolvedPdfPath = generatedCert?.pdf_file_path || '';
      const resolvedCertUrl = generatedCert?.downloadUrl || '';
      const resolvedPdfBase64 = generatedCert?.pdfBase64 || '';

      const resolvedEmailBody = await getCustomDeliveryMessage(
        activeEvent,
        fullName,
        resolvedCertCode
      );

      // 3. Dispatch email with the PDF attachment and interpolated message
      let emailStatus = 'Pending';
      let emailFailureDetail = '';

      if (!studentEmail) {
        emailStatus = 'Failed';
        emailFailureDetail = 'No email address found on your account profile.';
      } else {
        const emailPayload = {
          certificate_id: resolvedCertId,
          certificateId: resolvedCertId,
          event_id: activeEvent.event_id,
          eventId: activeEvent.event_id,
          student_id: profile.user_id,
          studentId: profile.user_id,
          recipient_email: studentEmail,
          recipientEmail: studentEmail,
          student_name: fullName,
          studentName: fullName,
          event_title: activeEvent.title,
          eventTitle: activeEvent.title,
          event_date: formatDate(activeEvent.eventDate),
          eventDate: formatDate(activeEvent.eventDate),
          certificate_code: resolvedCertCode,
          certificateCode: resolvedCertCode,
          pdf_file_path: resolvedPdfPath,
          pdfFilePath: resolvedPdfPath,
          certificate_url: resolvedCertUrl,
          certificateUrl: resolvedCertUrl,
          certificate_message: resolvedEmailBody,
          certificateMessage: resolvedEmailBody,
          email_body: resolvedEmailBody,
          pdf_base64: resolvedPdfBase64,
          pdfBase64: resolvedPdfBase64,
        };

        try {
          let fnData;
          let primaryErr = null;

          try {
            fnData = await callProxy('dispatchCertificateEmail', emailPayload);
          } catch (err1) {
            primaryErr = err1;
            fnData = await callProxy(
              'issueOrResendEventCertificate',
              emailPayload
            );
          }

          const dispatchContainer = unwrapProxyPayload(fnData);
          const serverError =
            dispatchContainer?.emailError ||
            dispatchContainer?.error ||
            fnData?.error ||
            '';

          const isSent = Boolean(
            dispatchContainer?.emailSent ||
              dispatchContainer?.success ||
              dispatchContainer?.email_dispatch_status === 'Sent' ||
              fnData?.email_dispatch_status === 'Sent'
          );

          if (isSent && !serverError) {
            emailStatus = 'Sent';
          } else {
            emailStatus = 'Failed';
            emailFailureDetail =
              serverError ||
              primaryErr?.message ||
              'Email service reported failure.';
          }
        } catch (mailErr) {
          console.error('Certificate email dispatch failed:', mailErr);
          emailStatus = 'Failed';
          emailFailureDetail =
            mailErr?.message || 'Unable to reach certificate email service.';
        }
      }

      const emailStatusNote =
        emailStatus === 'Sent' && studentEmail
          ? ` and emailed to ${studentEmail}`
          : ` (email status: ${emailStatus}${
              emailFailureDetail ? ` — ${emailFailureDetail}` : ''
            })`;

      const submittedEventTitle = activeEvent.title;
      setFeedback(
        `Evaluation submitted for "${submittedEventTitle}"! Certificate (${resolvedCertCode}) has been generated${emailStatusNote}.`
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

        {feedback && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#1D4B2C] shrink-0" />
            <span>{feedback}</span>
          </div>
        )}

        <div className="flex items-center justify-between pt-2">
          <h2 className="text-sm font-bold text-gray-900">Attended events</h2>
          <span className="text-xs text-gray-400">
            {attendedEvents.length}{' '}
            {attendedEvents.length === 1 ? 'event' : 'events'}
          </span>
        </div>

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
              Once your attendance is recorded at a DWCC event, it will appear
              here.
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
                      {ev.departmentLabel ||
                        ev.departments?.department_name ||
                        'DWCC Event'}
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
              noValidate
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
                  Click submit below to confirm your attendance feedback and
                  generate your certificate.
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