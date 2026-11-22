import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  Award,
  ClipboardCheck,
  X,
  Download,
  FileText,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';

export const STUDENT_NAV_ITEMS = [
  { label: 'Events', to: '/students/events', icon: Calendar },
  { label: 'Evaluations', to: '/students/evaluations', icon: ClipboardCheck },
  { label: 'Certificates', to: '/students/certificates', icon: Award },
];

async function resolveCertificateUrl(cert) {
  if (!cert?.pdf_file_path) return '';
  const raw = String(cert.pdf_file_path).trim();
  if (/^https?:\/\//i.test(raw)) return raw;

  for (const bucket of ['issued-certificates', 'event-banners']) {
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUrl(raw, 60 * 60);
    if (!error && data?.signedUrl) {
      return data.signedUrl;
    }
  }

  return '';
}

function isPdfAsset(cert, url) {
  const pathLower = String(cert?.pdf_file_path || '').toLowerCase();
  const urlLower = String(url || '').toLowerCase();
  return (
    pathLower.endsWith('.pdf') ||
    urlLower.includes('.pdf') ||
    urlLower.includes('application/pdf')
  );
}

export default function MyCertificates() {
  const { profile } = useAuth();
  const navigate = useNavigate();

  const [certificates, setCertificates] = useState([]);
  const [resolvedUrls, setResolvedUrls] = useState({});
  const [loading, setLoading] = useState(true);
  const [selectedCert, setSelectedCert] = useState(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    const fetchCertificates = async () => {
      if (!profile?.user_id) return;
      setLoading(true);

      const { data, error } = await supabase
        .from('issued_certificates')
        .select(`
          certificate_id,
          certificate_code,
          issued_student_fullname,
          pdf_file_path,
          email_dispatch_status,
          issued_at,
          events (
            event_id,
            title,
            departments:organizing_department_id ( department_code, department_name ),
            facility_clearances ( event_date )
          )
        `)
        .eq('student_id', profile.user_id)
        .order('issued_at', { ascending: false });

      if (!error && data) {
        setCertificates(data);

        const urlEntries = await Promise.all(
          data.map(async (cert) => {
            const url = await resolveCertificateUrl(cert);
            return [cert.certificate_id, url];
          })
        );
        setResolvedUrls(Object.fromEntries(urlEntries));
      }
      setLoading(false);
    };

    fetchCertificates();
  }, [profile?.user_id]);

  const formatShortDate = (isoString) => {
    if (!isoString) return 'Date N/A';
    return new Date(isoString).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const formatLongDate = (isoString) => {
    if (!isoString) return 'Date N/A';
    return new Date(isoString).toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const handleDownloadCertificate = async (cert) => {
    if (!cert) return;
    setDownloading(true);

    try {
      const fileUrl =
        resolvedUrls[cert.certificate_id] || (await resolveCertificateUrl(cert));
      const extension = isPdfAsset(cert, fileUrl) ? 'pdf' : 'png';

      if (fileUrl) {
        try {
          const res = await fetch(fileUrl);
          if (res.ok) {
            const blob = await res.blob();
            const blobUrl = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = blobUrl;
            link.download = `${cert.certificate_code || 'certificate'}.${extension}`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            URL.revokeObjectURL(blobUrl);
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

  const renderCertificateSheet = (cert, compact = false) => {
    const ev = Array.isArray(cert.events) ? cert.events[0] : cert.events;
    const clearance = Array.isArray(ev?.facility_clearances)
      ? ev.facility_clearances[0]
      : ev?.facility_clearances;
    const eventDate = clearance?.event_date || cert.issued_at;
    const recipientName =
      cert.issued_student_fullname ||
      (profile
        ? `${profile.first_name || ''} ${profile.last_name || ''}`.trim()
        : '') ||
      'DWCC Student';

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
            alt={`Certificate for ${recipientName} - ${ev?.title || cert.certificate_code}`}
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

        <div className={compact ? 'space-y-0.5 my-auto' : 'space-y-2 my-auto w-full'}>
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
          <p className={`text-gray-400 pt-0.5 ${compact ? 'text-[5.5px]' : 'text-xs'}`}>
            for actively participating in
          </p>
          <p
            className={`font-bold text-gray-900 line-clamp-1 ${
              compact ? 'text-[7.5px]' : 'text-sm sm:text-base'
            }`}
          >
            {ev?.title || 'DWCC Campus Event'}
          </p>
          <p className={`text-gray-400 ${compact ? 'text-[5px]' : 'text-[11px]'}`}>
            {formatLongDate(eventDate)} · DWCC
          </p>
        </div>

        <div className="space-y-0.5">
          <p
            className={`font-semibold text-gray-700 ${
              compact ? 'text-[6px]' : 'text-xs'
            }`}
          >
            {ev?.departments?.department_name || 'Office of Student Affairs'}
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

  return (
    <SidebarLayout portalLabel="DWCC STUDENT PORTAL" navItems={STUDENT_NAV_ITEMS}>
      <div className="space-y-6">
        <div>
          <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
            CERTIFICATES
          </p>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
            Your experiences, recognized.
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            A collection of the moments you showed up for.
          </p>
        </div>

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
                Your first certificate is ahead.
              </h2>
              <p className="text-xs text-gray-500 mt-1.5 max-w-sm leading-relaxed">
                Attend an event and complete its evaluation. Your certificate will appear here and in your Gmail.
              </p>

              <button
                type="button"
                onClick={() => navigate('/students/events')}
                className="mt-6 px-6 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors"
              >
                Explore Available Events
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="rounded-2xl bg-[#F2F7F4] border border-[#E2ECE6] px-5 py-3.5 text-xs text-gray-600">
              Your certificates are also delivered to your Gmail.
            </div>

            <div className="flex items-center justify-between pt-1">
              <h2 className="text-sm font-bold text-gray-900">
                Earned certificates
              </h2>
              <span className="text-xs text-gray-400">
                {certificates.length}{' '}
                {certificates.length === 1 ? 'certificate' : 'certificates'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {certificates.map((cert) => {
                const ev = Array.isArray(cert.events)
                  ? cert.events[0]
                  : cert.events;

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
                          {ev?.title || 'DWCC Event Certificate'}
                        </h3>
                        <p className="text-[11px] text-gray-400">
                          Issued {formatShortDate(cert.issued_at)} · Email:{' '}
                          {cert.email_dispatch_status || 'Pending'}
                        </p>
                        <p className="text-[11px] font-mono font-semibold text-[#1D4B2C]">
                          {cert.certificate_code}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => setSelectedCert(cert)}
                        className="w-full py-2.5 px-4 rounded-xl border border-gray-200 hover:border-[#1D4B2C] hover:bg-[#F2F7F4] text-xs font-semibold text-gray-900 transition-colors"
                      >
                        View &amp; Download Certificate
                      </button>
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
                  {(Array.isArray(selectedCert.events)
                    ? selectedCert.events[0]?.title
                    : selectedCert.events?.title) || 'DWCC Event'}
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

            <div className="space-y-1">
              <p className="text-[11px] text-gray-400">Verification code</p>
              <p className="text-xs font-mono font-bold text-gray-900">
                {selectedCert.certificate_code}
              </p>
              <p className="text-[11px] text-gray-400 pt-1">
                Certificate PDF · Email status:{' '}
                {selectedCert.email_dispatch_status || 'Pending'}
              </p>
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