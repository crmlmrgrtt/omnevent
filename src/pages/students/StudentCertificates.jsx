import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';

export default function StudentCertificates() {
  const { profile } = useAuth();
  const [certificates, setCertificates] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchCertificates = async () => {
      if (!profile?.user_id) return;
      setLoading(true);

      const { data } = await supabase
        .from('issued_certificates')
        .select(`
          certificate_id,
          certificate_url,
          verification_hash,
          email_dispatched,
          issued_at,
          events (
            title,
            departments ( department_code, department_name )
          )
        `)
        .eq('student_id', profile.user_id)
        .order('issued_at', { ascending: false });

      setCertificates(data || []);
      setLoading(false);
    };

    fetchCertificates();
  }, [profile]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">My Certificate Portfolio</h1>
        <p className="text-sm text-slate-500">
          Verified digital certificates earned from DWCC events. Certificates are automatically emailed to {profile?.email} upon evaluation completion.
        </p>
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Loading certificates...</p>
      ) : certificates.length === 0 ? (
        <div className="bg-white p-6 rounded-xl border border-slate-200 text-sm text-slate-500">
          You have no issued certificates yet. Complete post-event evaluations to unlock and receive your certificates.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {certificates.map((cert) => (
            <div
              key={cert.certificate_id}
              className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex flex-col justify-between space-y-4"
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-800">
                    {cert.events?.departments?.department_code}
                  </span>
                  <span className="text-xs text-emerald-700 font-medium">
                    {cert.email_dispatched ? 'Sent to Gmail' : 'Pending Email'}
                  </span>
                </div>
                <h3 className="text-base font-bold text-slate-900 pt-1">{cert.events?.title}</h3>
                <p className="text-xs font-mono text-slate-500">Verification Code: {cert.verification_hash}</p>
                <p className="text-xs text-slate-400">
                  Issued: {new Date(cert.issued_at).toLocaleDateString()}
                </p>
              </div>

              <a
                href={cert.certificate_url}
                target="_blank"
                rel="noreferrer"
                className="inline-block text-center px-4 py-2 bg-blue-900 hover:bg-blue-800 text-white text-xs font-medium rounded-lg"
              >
                Open / Download Certificate
              </a>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}