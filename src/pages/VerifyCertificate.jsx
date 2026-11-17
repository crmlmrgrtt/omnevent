import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { supabase } from '../lib/supabaseClient';
import { CheckCircle2, XCircle, Search } from 'lucide-react';

export default function VerifyCertificate() {
  const { code } = useParams();
  const [searchCode, setSearchCode] = useState(code || '');
  const [cert, setCert] = useState(null);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);

  const verifyCode = async (targetCode) => {
    if (!targetCode.trim()) return;
    setLoading(true);
    setSearched(true);

    const { data, error } = await supabase
      .from('issued_certificates')
      .select(`
        certificate_code,
        issued_student_fullname,
        issued_at,
        events ( title, start_datetime, departments ( department_name ) )
      `)
      .eq('certificate_code', targetCode.trim().toUpperCase())
      .single();

    setCert(error ? null : data);
    setLoading(false);
  };

  useEffect(() => {
    if (code) verifyCode(code);
  }, [code]);

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="max-w-lg w-full bg-white rounded-xl shadow-md p-8">
        <h1 className="text-xl font-bold text-blue-950">DWCC Certificate Verification</h1>
        <p className="text-sm text-slate-500 mt-1">
          Enter the unique verification code printed on the certificate.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            verifyCode(searchCode);
          }}
          className="mt-4 flex gap-2"
        >
          <input
            type="text"
            value={searchCode}
            onChange={(e) => setSearchCode(e.target.value)}
            placeholder="e.g., CERT-EVT-2026-0001-..."
            className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-sm uppercase"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 bg-blue-900 text-white rounded-lg text-sm font-medium flex items-center gap-1"
          >
            <Search className="w-4 h-4" /> Verify
          </button>
        </form>

        {searched && !loading && (
          <div className="mt-6">
            {cert ? (
              <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200">
                <div className="flex items-center gap-2 text-emerald-800 font-semibold">
                  <CheckCircle2 className="w-5 h-5" /> Valid & Authentic Certificate
                </div>
                <dl className="mt-3 space-y-1 text-sm text-slate-700">
                  <div>
                    <dt className="inline font-medium">Recipient: </dt>
                    <dd className="inline">{cert.issued_student_fullname}</dd>
                  </div>
                  <div>
                    <dt className="inline font-medium">Event: </dt>
                    <dd className="inline">{cert.events?.title}</dd>
                  </div>
                  <div>
                    <dt className="inline font-medium">Organizer: </dt>
                    <dd className="inline">{cert.events?.departments?.department_name}</dd>
                  </div>
                  <div>
                    <dt className="inline font-medium">Issued On: </dt>
                    <dd className="inline">{new Date(cert.issued_at).toLocaleDateString()}</dd>
                  </div>
                </dl>
              </div>
            ) : (
              <div className="p-4 rounded-lg bg-red-50 border border-red-200 flex items-center gap-2 text-red-700 text-sm">
                <XCircle className="w-5 h-5 shrink-0" />
                Certificate code not found. Please verify the code and try again.
              </div>
            )}
          </div>
        )}

        <div className="mt-6 text-center">
          <Link to="/login" className="text-xs text-blue-700 hover:underline">
            &larr; Back to OmnEvent Login
          </Link>
        </div>
      </div>
    </div>
  );
}