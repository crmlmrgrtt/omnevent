import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Award,
  X,
  Download,
  FileText,
  ExternalLink,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Lock,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { generateCertificateForStudent } from '../../utils/CertificateGenerator';
import { STUDENT_NAV_ITEMS } from './BrowseEvents';

const CLOSED_ACCOUNT_NAV_ITEMS = [
  { label: 'My Certificates', to: '/closed/certificates', icon: Award },
];

function isClosedAccount(profile) {
  return (
    String(profile?.account_status ?? profile?.status ?? '')
      .trim()
      .toLowerCase() === 'closed'
  );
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

function extractEventMeta(cert) {
  const ev = Array.isArray(cert?.events) ? cert.events[0] : cert?.events;
  const dept = Array.isArray(ev?.departments)
    ? ev.departments[0]
    : ev?.departments;
  const clearance = Array.isArray(ev?.facility_clearances)
    ? ev.facility_clearances[0]
    : ev?.facility_clearances;

  return {
    title:
      String(cert?.event_title || ev?.title || '').trim() ||
      'DWCC Event Certificate',
    eventDate:
      cert?.event_date || clearance?.event_date || cert?.issued_at || null,
    departmentName:
      String(cert?.department_name || dept?.department_name || '').trim() ||
      'Divine Word College of Calapan',
  };
}

function hasGeneratedStudentAsset(cert) {
  const path = String(cert?.pdf_file_path || '').trim();
  const tplPath = String(cert?.template_file_path || '').trim();
  if (!path) return false;
  if (tplPath && path === tplPath) return false;
  return true;
}

async function resolveCertificateUrl(cert) {
  if (!hasGeneratedStudentAsset(cert) && !cert?.certificate_id) return '';
  const raw = hasGeneratedStudentAsset(cert)
    ? String(cert.pdf_file_path).trim()
    : '';
  if (/^https?:\/\//i.test(raw)) return raw;

  const data = await callProxy('getCertificateAssetUrl', {
    certificateId: cert.certificate_id,
    filePath: raw,
  });

  const container = unwrapProxyPayload(data);
  return container?.url || container?.signedUrl || '';
}

function isPdfAsset(cert, url) {
  const pathLower = hasGeneratedStudentAsset(cert)
    ? String(cert.pdf_file_path).toLowerCase()
    : '';
  const urlLower = String(url || '').toLowerCase();
  return (
    pathLower.endsWith('.pdf') ||
    urlLower.includes('.pdf') ||
    urlLower.includes('application/pdf')
  );
}

function resolveRecipientName(cert, profile) {
  return (
    String(
      cert?.issued_student_fullname ??
        profile?.fullname ??
        profile?.full_name ??
        (profile
          ? `${profile.first_name || ''} ${profile.last_name || ''}`.trim()
          : '') ??
        'DWCC Student'
    ).trim() || 'DWCC Student'
  );
}

export default function MyCertificates() {
  const { profile, profileError } = useAuth();
  const navigate = useNavigate();
  const isClosed = isClosedAccount(profile);

  const [certificates, setCertificates] = useState([]);
  const [resolvedUrls, setResolvedUrls] = useState({});
  const [loading, setLoading] = useState(true);
  const [selectedCert, setSelectedCert] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [resendingId, setResendingId] = useState(null);
  const [toastMsg, setToastMsg] = useState('');
  const [toastError, setToastError] = useState(false);

  const loadCertificateUrl = useCallback(
    async (cert) => {
      if (!cert) return '';
      if (resolvedUrls[cert.certificate_id]) {
        return resolvedUrls[cert.certificate_id];
      }
      try {
        const url = await resolveCertificateUrl(cert);
        if (url) {
          setResolvedUrls((prev) => ({ ...prev, [cert.certificate_id]: url }));
        }
        return url;
      } catch (err) {
        console.warn(
          'Asset URL lookup failed for certificate:',
          cert.certificate_code,
          err
        );
        return '';
      }
    },
    [resolvedUrls]
  );

  const fetchCertificates = useCallback(
    async ({ preserveToast = false } = {}) => {
      if (!profile?.user_id) {
        if (profileError) setLoading(false);
        return;
      }

      setLoading(true);
      if (!preserveToast) {
        setToastMsg('');
        setToastError(false);
      }

      try {
        const payload = await callProxy('getMyCertificates', {
          studentId: profile.user_id,
        });
        const container = unwrapProxyPayload(payload);
        const list = Array.isArray(container)
          ? container
          : Array.isArray(container?.certificates)
            ? container.certificates
            : [];

        setCertificates(list);

        const directUrls = {};
        for (const cert of list) {
          if (!hasGeneratedStudentAsset(cert)) continue;
          const raw = String(cert.pdf_file_path).trim();
          if (/^https?:\/\//i.test(raw) && cert?.certificate_id) {
            directUrls[cert.certificate_id] = raw;
          }
        }
        if (Object.keys(directUrls).length > 0) {
          setResolvedUrls((prev) => ({ ...prev, ...directUrls }));
        }
      } catch (err) {
        console.error('Failed to load certificates:', err);
        setCertificates([]);
        setToastError(true);
        setToastMsg(
          err?.message || 'Unable to load certificates. Please try again.'
        );
      } finally {
        setLoading(false);
      }
    },
    [profile?.user_id, profileError]
  );

  useEffect(() => {
    fetchCertificates();
  }, [fetchCertificates]);

  const formatShortDate = (isoString) => {
    if (!isoString) return 'Date N/A';
    const dt = new Date(isoString);
    if (Number.isNaN(dt.getTime())) return String(isoString);
    return dt.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const formatLongDate = (isoString) => {
    if (!isoString) return 'Date N/A';
    const dt = new Date(isoString);
    if (Number.isNaN(dt.getTime())) return String(isoString);
    return dt.toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const handleOpenCertificate = async (cert) => {
    setSelectedCert(cert);
    if (!resolvedUrls[cert.certificate_id]) {
      await loadCertificateUrl(cert);
    }
  };

  const handleDownloadCertificate = async (cert) => {
    if (!cert) return;
    setDownloading(true);

    try {
      let fileUrl = await loadCertificateUrl(cert);

      if (!fileUrl && !isClosed && profile?.user_id) {
        const meta = extractEventMeta(cert);
        const generated = await generateCertificateForStudent({
          eventId: cert.event_id,
          eventTitle: meta.title,
          eventDate: meta.eventDate,
          studentId: profile.user_id,
          studentFullName: resolveRecipientName(cert, profile),
        });
        fileUrl = generated?.downloadUrl || '';
        if (fileUrl) {
          setResolvedUrls((prev) => ({
            ...prev,
            [cert.certificate_id]: fileUrl,
          }));
        }
      }

      const extension = isPdfAsset(cert, fileUrl) ? 'pdf' : 'png';

      if (fileUrl) {
        try {
          const res = await fetch(fileUrl);
          if (res.ok) {
            const blob = await res.blob();
            const isBlobPdf =
              extension === 'pdf' || blob.type === 'application/pdf';
            const finalExt = isBlobPdf ? 'pdf' : 'png';
            const blobUrl = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = blobUrl;
            link.download = `${cert.certificate_code || 'certificate'}.${finalExt}`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
            return;
          }
        } catch {
          // Fall back to opening signed/public URL in a new tab
        }
        window.open(fileUrl, '_blank', 'noopener,noreferrer');
        return;
      }

      window.print();
    } finally {
      setDownloading(false);
    }
  };

  const handleResendEmail = async (cert) => {
    if (isClosed || !cert || !profile?.user_id) return;
    setResendingId(cert.certificate_id);
    setToastMsg('');
    setToastError(false);

    try {
      const meta = extractEventMeta(cert);
      const recipientName = resolveRecipientName(cert, profile);
      const recipientEmail = String(profile?.email || '').trim();

      if (!recipientEmail) {
        setToastError(true);
        setToastMsg('No recipient email address found on your account profile.');
        return;
      }

      let pdfFilePath = hasGeneratedStudentAsset(cert)
        ? String(cert.pdf_file_path).trim()
        : '';
      let fileUrl = resolvedUrls[cert.certificate_id] || '';
      if (!fileUrl && !pdfFilePath) {
        fileUrl = await loadCertificateUrl(cert);
      }

      let pdfBase64 = '';

      if (!fileUrl && !pdfFilePath) {
        const generated = await generateCertificateForStudent({
          eventId: cert.event_id,
          eventTitle: meta.title,
          eventDate: meta.eventDate,
          studentId: profile.user_id,
          studentFullName: recipientName,
        });
        fileUrl = String(generated?.downloadUrl || '').trim();
        pdfFilePath = String(generated?.pdf_file_path || '').trim();
        if (!fileUrl && !pdfFilePath) {
          pdfBase64 = generated?.pdfBase64 || '';
        }
        if (fileUrl) {
          setResolvedUrls((prev) => ({
            ...prev,
            [cert.certificate_id]: fileUrl,
          }));
        }
      }

      const hasStoredAsset = Boolean(pdfFilePath || fileUrl);

      const dispatchPayload = {
        studentId: profile.user_id,
        eventId: cert.event_id,
        certificateId: cert.certificate_id,
        certificateCode: cert.certificate_code,
        studentName: recipientName,
        eventTitle: meta.title,
        eventDate: formatLongDate(meta.eventDate),
        recipientEmail,
        pdfFilePath,
        certificateUrl: fileUrl || '',
        ...(!hasStoredAsset && pdfBase64 ? { pdfBase64 } : {}),
      };

      const res = await callProxy(
        'issueOrResendEventCertificate',
        dispatchPayload
      );

      const container = unwrapProxyPayload(res);
      const serverError =
        container?.emailError || container?.error || res?.error || '';
      const sent = Boolean(
        !serverError &&
          (container?.emailSent ||
            container?.success ||
            container?.certificate?.email_dispatch_status === 'Sent' ||
            container?.email_dispatch_status === 'Sent' ||
            res?.email_dispatch_status === 'Sent')
      );

      setToastError(!sent);
      setToastMsg(
        sent
          ? `Certificate (${cert.certificate_code}) has been resent to ${container?.recipientEmail || recipientEmail}.`
          : `Email dispatch status: ${serverError || 'Failed'}.`
      );

      await fetchCertificates({ preserveToast: true });
    } catch (err) {
      setToastError(true);
      setToastMsg(err?.message || 'Unable to resend certificate email.');
    } finally {
      setResendingId(null);
    }
  };

  const renderCertificateSheet = (cert, compact = false) => {
    const meta = extractEventMeta(cert);
    const recipientName = resolveRecipientName(cert, profile);

    const assetUrl = resolvedUrls[cert.certificate_id] || '';
    const isPdf = isPdfAsset(cert, assetUrl);

    if (assetUrl && !isPdf) {
      return (
        <div
          className={`bg-white border border-gray-200/90 shadow-2xs overflow-hidden flex items-center justify-center aspect-[1.42/1] ${
            compact ? 'rounded-md' : 'rounded-xl'
          }`}
        >
          <img
            src={assetUrl}
            alt={`Certificate for ${recipientName} - ${meta.title}`}
            className="w-full h-full object-contain"
          />
        </div>
      );
    }

    if (assetUrl && isPdf) {
      if (compact) {
        return (
          <div className="bg-white border border-gray-200/90 shadow-2xs overflow-hidden rounded-md aspect-[1.42/1] flex flex-col items-center justify-center p-3 text-center gap-1.5">
            <div className="w-8 h-8 rounded-full bg-[#F2F7F4] border border-[#D4E4DA] flex items-center justify-center">
              <FileText className="w-4 h-4 text-[#1D4B2C]" />
            </div>
            <p className="text-[10px] font-bold text-gray-900 line-clamp-1">
              {recipientName}
            </p>
            <p className="text-[9px] font-mono text-[#1D4B2C] truncate max-w-full">
              {cert.certificate_code}
            </p>
            <span className="text-[8px] font-semibold uppercase tracking-wider text-gray-400">
              PDF Certificate Ready
            </span>
          </div>
        );
      }

      return (
        <div className="bg-white border border-gray-200/90 shadow-2xs overflow-hidden rounded-xl aspect-[1.42/1]">
          <iframe
            src={`${assetUrl}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
            title={`Certificate PDF for ${recipientName}`}
            className="w-full h-full border-0"
          />
        </div>
      );
    }

    return (
      <div
        className={`bg-white border border-gray-200/90 shadow-2xs flex flex-col items-center justify-between text-center select-none ${
          compact ? 'p-4 aspect-[1.42/1]' : 'p-8 sm:p-10 aspect-[1.42/1]'
        }`}
      >
        <div className="space-y-1">
          <p
            className={`font-bold tracking-widest uppercase text-[#1D4B2C] ${
              compact ? 'text-[6px]' : 'text-[10px]'
            }`}
          >
            DIVINE WORD COLLEGE OF CALAPAN
          </p>
          <h4
            className={`font-bold tracking-tight text-gray-900 ${
              compact ? 'text-xs pt-0.5' : 'text-2xl sm:text-3xl pt-1'
            }`}
          >
            CERTIFICATE
          </h4>
          <p
            className={`font-semibold tracking-widest uppercase text-[#1D4B2C] ${
              compact ? 'text-[5.5px]' : 'text-[10px]'
            }`}
          >
            OF PARTICIPATION
          </p>
        </div>

        <div
          className={
            compact ? 'space-y-0.5 my-auto' : 'space-y-2 my-auto w-full'
          }
        >
          <p className={`text-gray-400 ${compact ? 'text-[5.5px]' : 'text-xs'}`}>
            This certificate is proudly presented to
          </p>
          <p
            className={`font-bold text-gray-900 border-b border-gray-100 pb-1 mx-auto max-w-xs ${
              compact ? 'text-[10px]' : 'text-xl sm:text-2xl'
            }`}
          >
            {recipientName}
          </p>
          <p
            className={`text-gray-400 pt-0.5 ${
              compact ? 'text-[5.5px]' : 'text-xs'
            }`}
          >
            for actively participating in
          </p>
          <p
            className={`font-bold text-gray-900 line-clamp-1 ${
              compact ? 'text-[7.5px]' : 'text-sm sm:text-base'
            }`}
          >
            {meta.title}
          </p>
          <p
            className={`text-gray-400 ${
              compact ? 'text-[5px]' : 'text-[11px]'
            }`}
          >
            {formatLongDate(meta.eventDate)} · DWCC
          </p>
        </div>

        <div className="space-y-0.5">
          <p
            className={`font-semibold text-gray-700 ${
              compact ? 'text-[6px]' : 'text-xs'
            }`}
          >
            {meta.departmentName}
          </p>
          <p
            className={`font-mono font-semibold text-[#1D4B2C] ${
              compact ? 'text-[5px]' : 'text-[10px]'
            }`}
          >
            VERIFIED · {cert.certificate_code}
          </p>
        </div>
      </div>
    );
  };

  const selectedAssetUrl = selectedCert
    ? resolvedUrls[selectedCert.certificate_id] || ''
    : '';
  const selectedMeta = selectedCert ? extractEventMeta(selectedCert) : null;

  return (
    <SidebarLayout
      portalLabel={
        isClosed ? 'DWCC CERTIFICATE ARCHIVE' : 'DWCC STUDENT PORTAL'
      }
      navItems={isClosed ? CLOSED_ACCOUNT_NAV_ITEMS : STUDENT_NAV_ITEMS}
    >
      <div className="space-y-6">
        <div>
          <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
            {isClosed ? 'CLOSED ACCOUNT · CERTIFICATES' : 'CERTIFICATES'}
          </p>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
            Your experiences, recognized.
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            {isClosed
              ? 'Read-only archive of certificates earned while your account was active.'
              : 'A collection of the moments you showed up for.'}
          </p>
        </div>

        {isClosed && (
          <div
            role="status"
            className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5"
          >
            <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold text-amber-950">
                Account Closed — Certificate Archive Only
              </p>
              <p className="text-amber-800">
                This account is closed. Event registration, attendance, and
                account changes are disabled, but you can still view and
                download all previously issued certificates below.
              </p>
            </div>
          </div>
        )}

        {toastMsg && (
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
              toastError
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            <div className="flex items-center gap-2">
              {toastError ? (
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-[#1D4B2C] shrink-0" />
              )}
              <span>{toastMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setToastMsg('')}
              className="p-1 rounded-lg opacity-70 hover:opacity-100"
              aria-label="Dismiss message"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
            {[1, 2].map((n) => (
              <div
                key={n}
                className="h-80 rounded-2xl border border-gray-100 bg-gray-50/70 animate-pulse"
              />
            ))}
          </div>
        ) : certificates.length === 0 ? (
          <div className="pt-4 flex justify-center">
            <div className="w-full max-w-2xl rounded-2xl bg-[#F2F7F4] border border-[#E2ECE6] px-8 py-16 text-center flex flex-col items-center">
              <div className="w-11 h-11 rounded-full bg-white border border-[#D4E4DA] flex items-center justify-center mb-4">
                <Award className="w-5 h-5 text-[#1D4B2C]" />
              </div>

              <h2 className="text-lg font-bold text-gray-900">
                {isClosed
                  ? 'No stored certificates on record.'
                  : 'Your first certificate is ahead.'}
              </h2>
              <p className="text-xs text-gray-500 mt-1.5 max-w-sm leading-relaxed">
                {isClosed
                  ? 'There are no issued certificates linked to this closed account.'
                  : 'Attend an event and complete its evaluation. Your certificate will appear here and in your Gmail.'}
              </p>

              {!isClosed && (
                <button
                  type="button"
                  onClick={() => navigate('/students/events')}
                  className="mt-6 px-6 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors"
                >
                  Explore Available Events
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {!isClosed && (
              <div className="rounded-2xl bg-[#F2F7F4] border border-[#E2ECE6] px-5 py-3.5 text-xs text-gray-600">
                Your certificates are also delivered to your DWCC Gmail as a
                downloadable PDF attachment.
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <h2 className="text-sm font-bold text-gray-900">
                {isClosed ? 'Stored certificates' : 'Earned certificates'}
              </h2>
              <span className="text-xs text-gray-400">
                {certificates.length}{' '}
                {certificates.length === 1 ? 'certificate' : 'certificates'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {certificates.map((cert) => {
                const meta = extractEventMeta(cert);
                const emailStatus = cert.email_dispatch_status || 'Pending';

                return (
                  <article
                    key={cert.certificate_id}
                    className="rounded-2xl border border-gray-200 bg-white p-4 flex flex-col justify-between shadow-2xs hover:shadow-md transition-shadow"
                  >
                    <div className="rounded-xl bg-[#F2F7F4] p-4 flex items-center justify-center">
                      <div className="w-full max-w-[300px]">
                        {renderCertificateSheet(cert, true)}
                      </div>
                    </div>

                    <div className="pt-4 space-y-3">
                      <div className="space-y-1">
                        <h3 className="text-sm font-bold text-gray-900">
                          {meta.title}
                        </h3>
                        <p className="text-[11px] text-gray-400">
                          Issued {formatShortDate(cert.issued_at)}
                          {!isClosed && (
                            <>
                              {' '}
                              · Email:{' '}
                              <span
                                className={`font-medium ${
                                  emailStatus === 'Sent'
                                    ? 'text-[#1D4B2C]'
                                    : emailStatus === 'Failed'
                                      ? 'text-red-600'
                                      : 'text-gray-600'
                                }`}
                              >
                                {emailStatus}
                              </span>
                            </>
                          )}
                        </p>
                        <p className="text-[11px] font-mono font-semibold text-[#1D4B2C]">
                          {cert.certificate_code}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleOpenCertificate(cert)}
                          className="flex-1 py-2.5 px-4 rounded-xl border border-gray-200 hover:border-[#1D4B2C] hover:bg-[#F2F7F4] text-xs font-semibold text-gray-900 transition-colors"
                        >
                          View &amp; Download Certificate
                        </button>

                        {!isClosed && (
                          <button
                            type="button"
                            disabled={resendingId === cert.certificate_id}
                            onClick={() => handleResendEmail(cert)}
                            title="Send or resend certificate PDF to your DWCC Gmail"
                            className="py-2.5 px-3 rounded-xl border border-gray-200 hover:border-[#1D4B2C] hover:bg-[#F2F7F4] text-xs font-semibold text-[#1D4B2C] disabled:opacity-50 transition-colors flex items-center gap-1"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${
                                resendingId === cert.certificate_id
                                  ? 'animate-spin'
                                  : ''
                              }`}
                            />
                            <span>
                              {resendingId === cert.certificate_id
                                ? 'Resending...'
                                : 'Resend'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* VIEW & DOWNLOAD CERTIFICATE MODAL */}
      {selectedCert && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-gray-100 space-y-5">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-gray-900">
                  Your certificate
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {selectedMeta?.title || 'DWCC Event'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCert(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"
                aria-label="Close certificate preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-[#F2F7F4] border border-[#E2ECE6] p-5 sm:p-6">
              <div className="max-w-lg mx-auto">
                {renderCertificateSheet(selectedCert, false)}
              </div>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="space-y-1">
                <p className="text-[11px] text-gray-400">Verification code</p>
                <p className="text-xs font-mono font-bold text-gray-900">
                  {selectedCert.certificate_code}
                </p>
                <p className="text-[11px] text-gray-400 pt-0.5">
                  Certificate PDF
                  {!isClosed
                    ? ` · Email status: ${selectedCert.email_dispatch_status || 'Pending'}`
                    : ''}
                </p>
              </div>

              {selectedAssetUrl && (
                <a
                  href={selectedAssetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4B2C] hover:underline"
                >
                  <span>Open in new tab</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>

            <button
              type="button"
              disabled={downloading}
              onClick={() => handleDownloadCertificate(selectedCert)}
              className="w-full py-3 px-4 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>
                {downloading ? 'Preparing Download...' : 'Download Certificate'}
              </span>
            </button>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}