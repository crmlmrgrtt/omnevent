import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Leaf,
    ClipboardCheck,
    Award,
    MailCheck,
    Info,
    Eye,
    EyeOff,
    CheckCircle2,
    XCircle,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';
import { getDefaultRouteForRole } from '../../shared/PageGuard';
import './landing.css';

export default function LandingPortal({ initialTab = 'signin' }) {
    const { session, role, loading, profileError, signOut } = useAuth();
    const navigate = useNavigate();
    const hasRedirected = useRef(false);

    // 'signin' | 'signup' | 'verify'
    const [activeTab, setActiveTab] = useState(initialTab);
    const [departments, setDepartments] = useState([]);

    // Sign In state
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);

    // Sign Up state
    const [dwccId, setDwccId] = useState('');
    const [firstName, setFirstName] = useState('');
    const [lastName, setLastName] = useState('');
    const [departmentId, setDepartmentId] = useState('');
    const [signupEmail, setSignupEmail] = useState('');
    const [signupPassword, setSignupPassword] = useState('');
    const [showSignupPass, setShowSignupPass] = useState(false);
    const [agreeTerms, setAgreeTerms] = useState(false);

    // Verify Certificate / Event state
    const [verifyCode, setVerifyCode] = useState('');
    const [verifyResult, setVerifyResult] = useState(null);
    const [verifyNotFound, setVerifyNotFound] = useState(false);

    // Shared Feedback & Modals
    const [errorMsg, setErrorMsg] = useState('');
    const [successMsg, setSuccessMsg] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [showPetitionModal, setShowPetitionModal] = useState(false);
    const [petitionId, setPetitionId] = useState('');
    const [petitionEmail, setPetitionEmail] = useState('');
    const [petitionReason, setPetitionReason] = useState('');

    // Form Clear Helpers
    const clearSignInFields = () => {
        setEmail('');
        setPassword('');
        setShowPassword(false);
    };

    const clearSignUpFields = () => {
        setDwccId('');
        setFirstName('');
        setLastName('');
        setSignupEmail('');
        setSignupPassword('');
        setShowSignupPass(false);
        setAgreeTerms(false);
        if (departments.length > 0) {
            setDepartmentId(String(departments[0].department_id));
        }
    };

    const clearVerifyFields = () => {
        setVerifyCode('');
    };

    useEffect(() => {
        supabase
            .from('departments')
            .select('department_id, department_code, department_name')
            .order('department_code')
            .then(({ data }) => {
                if (data && data.length > 0) {
                    setDepartments(data);
                    setDepartmentId(String(data[0].department_id));
                }
            });
    }, []);

    useEffect(() => {
        if (!loading) setSubmitting(false);
    }, [loading]);

    useEffect(() => {
        if (loading || !session || hasRedirected.current) return;
        const target = getDefaultRouteForRole(role);
        if (target && window.location.pathname !== target) {
            hasRedirected.current = true;
            navigate(target, { replace: true });
        }
    }, [loading, session, role, navigate]);

    const switchTab = (tab) => {
        setActiveTab(tab);
        setErrorMsg('');
        setSuccessMsg('');
        setVerifyResult(null);
        setVerifyNotFound(false);
    };

    const handleSignIn = async (e) => {
        e.preventDefault();
        hasRedirected.current = false;
        setSubmitting(true);
        setErrorMsg('');
        setSuccessMsg('');

        const { error } = await supabase.auth.signInWithPassword({
            email: email.trim(),
            password,
        });

        if (error) {
            setErrorMsg(error.message);
            setSubmitting(false);
            return;
        }

        // Clear Sign In text fields upon successful authentication
        clearSignInFields();
    };

    const handleForgotPassword = async () => {
        if (!email.trim()) {
            setErrorMsg('Enter your DWCC email address first, then click Forgot password.');
            return;
        }
        setSubmitting(true);
        setErrorMsg('');
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
            redirectTo: `${window.location.origin}/login`,
        });
        setSubmitting(false);
        if (error) {
            setErrorMsg(error.message);
        } else {
            setSuccessMsg('Password reset link sent to your institutional email.');
            clearSignInFields();
        }
    };

    const handleSignUp = async (e) => {
        e.preventDefault();
        setSubmitting(true);
        setErrorMsg('');
        setSuccessMsg('');

        const cleanEmail = signupEmail.trim().toLowerCase();
        const cleanId = dwccId.trim();

        if (!cleanEmail.endsWith('@dwcc.edu.ph')) {
            setErrorMsg('Registration requires an official @dwcc.edu.ph email address.');
            setSubmitting(false);
            return;
        }

        // 1. Verify against active semester masterlist (unauthenticated anon SELECT)
        const { data: match, error: matchErr } = await supabase
            .from('masterlist_entries')
            .select('entry_id, masterlists!inner(department_id, is_active)')
            .eq('dwcc_id_number', cleanId)
            .eq('masterlists.department_id', Number(departmentId))
            .eq('masterlists.is_active', true)
            .maybeSingle();

        if (matchErr || !match) {
            setErrorMsg(
                'Verification rejected: Your DWCC Student ID was not found in the active semester masterlist for the selected department.'
            );
            setSubmitting(false);
            return;
        }

        // 2. Create Supabase Auth user (DB trigger automatically creates the public.users row)
        const { data: authData, error: authErr } = await supabase.auth.signUp({
            email: cleanEmail,
            password: signupPassword,
            options: {
                data: {
                    dwcc_id_number: cleanId,
                    first_name: firstName.trim(),
                    last_name: lastName.trim(),
                    department_id: Number(departmentId),
                    role_id: 1, // Student
                },
            },
        });

        if (authErr) {
            setErrorMsg(authErr.message);
            setSubmitting(false);
            return;
        }

        // 3. Keep user unauthenticated until they explicitly Sign In
        if (authData?.session) {
            await supabase.auth.signOut({ scope: 'local' });
        }

        // Clear all Sign Up fields, prefill Sign In email, and switch tabs
        clearSignUpFields();
        setSuccessMsg('Masterlist match confirmed! Please sign in.');
        setEmail(cleanEmail);
        setActiveTab('signin');
        setSubmitting(false);
    };

    const handleVerifyCertificate = async (e) => {
        e.preventDefault();
        const code = verifyCode.trim();
        if (!code) return;

        setSubmitting(true);
        setVerifyResult(null);
        setVerifyNotFound(false);

        const { data: cert } = await supabase
            .from('issued_certificates')
            .select(`
                certificate_id,
                certificate_code,
                issued_at,
                users ( first_name, last_name, dwcc_id_number ),
                events ( title, event_id, departments ( department_code, department_name ) )
            `)
            .eq('certificate_code', code)
            .maybeSingle();

        if (cert) {
            setVerifyResult({ kind: 'certificate', record: cert });
            clearVerifyFields();
            setSubmitting(false);
            return;
        }

        const { data: ev } = await supabase
            .from('events')
            .select(`
                event_id,
                title,
                approval_status,
                audience_scope,
                departments ( department_code, department_name )
            `)
            .eq('event_id', code)
            .maybeSingle();

        if (ev) {
            setVerifyResult({ kind: 'event', record: ev });
            clearVerifyFields();
        } else {
            setVerifyNotFound(true);
        }
        setSubmitting(false);
    };

    const handlePetitionSubmit = async (e) => {
        e.preventDefault();
        setSubmitting(true);

        const { data: userRow } = await supabase
            .from('users')
            .select('user_id')
            .eq('dwcc_id_number', petitionId.trim())
            .eq('email', petitionEmail.trim().toLowerCase())
            .maybeSingle();

        if (!userRow) {
            alert('No Graduated or Inactive record matched that DWCC ID and email.');
            setSubmitting(false);
            return;
        }

        const { error } = await supabase.from('account_petitions').insert({
            user_id: userRow.user_id,
            reason: petitionReason.trim(),
            petition_status: 'Pending',
        });

        setSubmitting(false);
        if (error) {
            alert(error.message);
        } else {
            alert('Reactivation petition submitted to ISSO System Admin.');
            setShowPetitionModal(false);
            setPetitionId('');
            setPetitionEmail('');
            setPetitionReason('');
        }
    };

    return (
        <div className="landing-canvas">
            <div className="landing-card grid grid-cols-1 lg:grid-cols-12">
                {/* LEFT PANEL: Institutional Branding & Feature Cards */}
                <div className="landing-left-panel lg:col-span-6 p-8 sm:p-10 flex flex-col justify-between text-white">
                    <div className="space-y-6">
                        {/* Logo Header */}
                        <div className="flex items-center gap-3">
                            <img
                                src="/dwcc-logo.png"
                                alt="Divine Word College of Calapan Logo"
                                className="w-10 h-10 rounded-full object-contain bg-green p-0.05 shrink-0"
                            />
                            <div>
                                <span className="text-lg font-bold tracking-tight text-white">
                                    Omn<span className="text-emerald-300">Event</span>
                                </span>
                                <p className="text-[11px] text-emerald-200/80">
                                    Divine Word College of Calapan
                                </p>
                            </div>
                        </div>

                        {/* Headline */}
                        <div className="pt-1">
                            <h1 className="text-2xl sm:text-[26px] font-bold leading-snug tracking-tight text-white">
                                Departmental Event &amp; Certificate Automation
                            </h1>
                            <p className="text-xs text-emerald-100/80 leading-relaxed mt-2.5">
                                Streamlining student event lifecycles across academic departments—from automated attendance tracking to verified digital credentials.
                            </p>
                        </div>

                        {/* 3 Feature Cards */}
                        <div className="space-y-3 pt-1">
                            <div className="landing-feature-box">
                                <div className="landing-feature-icon">
                                    <ClipboardCheck className="w-4 h-4" />
                                </div>
                                <div>
                                    <h3 className="text-xs font-semibold text-white">
                                        Digital Approvals &amp; Attendance Sync
                                    </h3>
                                    <p className="text-[11px] text-emerald-100/70 mt-0.5">
                                        Cross-references registration with actual check-ins
                                    </p>
                                </div>
                            </div>

                            <div className="landing-feature-box">
                                <div className="landing-feature-icon">
                                    <Award className="w-4 h-4" />
                                </div>
                                <div>
                                    <h3 className="text-xs font-semibold text-white">
                                        Instant, Error-Free Certificates
                                    </h3>
                                    <p className="text-[11px] text-emerald-100/70 mt-0.5">
                                        Automated credential generation upon evaluation
                                    </p>
                                </div>
                            </div>

                            <div className="landing-feature-box">
                                <div className="landing-feature-icon">
                                    <MailCheck className="w-4 h-4" />
                                </div>
                                <div>
                                    <h3 className="text-xs font-semibold text-white">
                                        Direct Gmail Distribution
                                    </h3>
                                    <p className="text-[11px] text-emerald-100/70 mt-0.5">
                                        Eliminates manual issuing and follow-up delays
                                    </p>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Bottom Independent Tool Disclaimer */}
                    <div className="landing-disclaimer-box mt-6">
                        <Info className="w-4 h-4 text-emerald-200/80 shrink-0" />
                        <p className="text-[11px] text-emerald-100/80 leading-relaxed">
                            Operates as an independent departmental tool; not affiliated with the DWCC Registrar&apos;s Office or central SIS.
                        </p>
                    </div>
                </div>

                {/* RIGHT PANEL: Fixed-Height Container with Internal Scroll */}
                <div className="landing-right-panel lg:col-span-6 p-8 sm:p-10">
                    {/* Pinned Top 3-Tab Pill Bar */}
                    <div className="landing-pill-tabs w-full max-w-sm mx-auto mb-6">
                        <button
                            type="button"
                            onClick={() => switchTab('signin')}
                            className={`landing-pill-btn ${activeTab === 'signin' ? 'active' : ''}`}
                        >
                            Sign In
                        </button>
                        <button
                            type="button"
                            onClick={() => switchTab('signup')}
                            className={`landing-pill-btn ${activeTab === 'signup' ? 'active' : ''}`}
                        >
                            Sign Up
                        </button>
                        <button
                            type="button"
                            onClick={() => switchTab('verify')}
                            className={`landing-pill-btn ${activeTab === 'verify' ? 'active' : ''}`}
                        >
                            Verify Certificate
                        </button>
                    </div>

                    {/* Scrollable Form Region */}
                    <div className="landing-scroll-body">
                        {/* Alerts */}
                        {(errorMsg || profileError) && (
                            <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 space-y-1">
                                <p>{errorMsg || `Profile error: ${profileError}`}</p>
                                {session && (
                                    <button type="button" onClick={signOut} className="underline font-semibold">
                                        Reset Session
                                    </button>
                                )}
                            </div>
                        )}

                        {successMsg && (
                            <div className="mb-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                                {successMsg}
                            </div>
                        )}

                        {/* TAB 1: SIGN IN */}
                        {activeTab === 'signin' && (
                            <div>
                                <div className="text-center mb-6">
                                    <h2 className="text-xl font-bold text-gray-900">Welcome back</h2>
                                    <p className="text-xs text-gray-500 mt-1">
                                        Sign in to your departmental account
                                    </p>
                                </div>

                                <form onSubmit={handleSignIn} className="space-y-4">
                                    <div>
                                        <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                                            Email address
                                        </label>
                                        <input
                                            type="email"
                                            required
                                            placeholder="camille.santos@dwcc.edu.ph"
                                            value={email}
                                            onChange={(e) => setEmail(e.target.value)}
                                            className="landing-field"
                                        />
                                    </div>

                                    <div>
                                        <div className="flex items-center justify-between mb-1.5">
                                            <label className="block text-xs font-semibold text-gray-700">
                                                Password
                                            </label>
                                            <button
                                                type="button"
                                                onClick={handleForgotPassword}
                                                className="text-[11px] font-semibold text-[#1D4B2C] hover:underline"
                                            >
                                                Forgot password?
                                            </button>
                                        </div>
                                        <div className="relative">
                                            <input
                                                type={showPassword ? 'text' : 'password'}
                                                required
                                                placeholder="••••••••"
                                                value={password}
                                                onChange={(e) => setPassword(e.target.value)}
                                                className="landing-field pr-10"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setShowPassword(!showPassword)}
                                                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                                                aria-label="Toggle password visibility"
                                            >
                                                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                            </button>
                                        </div>
                                    </div>

                                    <button
                                        type="submit"
                                        disabled={submitting || loading}
                                        className="landing-submit-btn mt-2"
                                    >
                                        {submitting || loading ? 'Signing in...' : 'Sign In'}
                                    </button>
                                </form>

                                <p className="text-center text-xs text-gray-500 mt-5">
                                    New to OmnEvent?{' '}
                                    <button
                                        type="button"
                                        onClick={() => switchTab('signup')}
                                        className="font-semibold text-[#1D4B2C] hover:underline"
                                    >
                                        Create an account
                                    </button>
                                </p>
                            </div>
                        )}

                        {/* TAB 2: SIGN UP (Scrollable inside fixed card) */}
                        {activeTab === 'signup' && (
                            <div>
                                <div className="text-center mb-4">
                                    <h2 className="text-xl font-bold text-gray-900">Create student account</h2>
                                    <p className="text-xs text-gray-500 mt-1">
                                        Verified automatically against your department&apos;s semester masterlist
                                    </p>
                                </div>

                                <form onSubmit={handleSignUp} className="space-y-2">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div>
                                            <label className="block text-xs font-semibold text-gray-700 mb-1">
                                                DWCC Student ID
                                            </label>
                                            <input
                                                type="text"
                                                required
                                                placeholder="e.g., 2023-00412"
                                                value={dwccId}
                                                onChange={(e) => setDwccId(e.target.value)}
                                                className="landing-field"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-semibold text-gray-700 mb-1">
                                                Department
                                            </label>
                                            <select
                                                value={departmentId}
                                                onChange={(e) => setDepartmentId(e.target.value)}
                                                className="landing-field"
                                            >
                                                {departments.map((dept) => (
                                                    <option key={dept.department_id} value={dept.department_id}>
                                                        {dept.department_code} — {dept.department_name}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-2 gap-3">
                                        <div>
                                            <label className="block text-xs font-semibold text-gray-700 mb-1">
                                                First Name
                                            </label>
                                            <input
                                                type="text"
                                                required
                                                placeholder="Camille"
                                                value={firstName}
                                                onChange={(e) => setFirstName(e.target.value)}
                                                className="landing-field"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-semibold text-gray-700 mb-1">
                                                Last Name
                                            </label>
                                            <input
                                                type="text"
                                                required
                                                placeholder="Santos"
                                                value={lastName}
                                                onChange={(e) => setLastName(e.target.value)}
                                                className="landing-field"
                                            />
                                        </div>
                                    </div>

                                    <div>
                                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                                            Official DWCC Email
                                        </label>
                                        <input
                                            type="email"
                                            required
                                            placeholder="camille.santos@dwcc.edu.ph"
                                            value={signupEmail}
                                            onChange={(e) => setSignupEmail(e.target.value)}
                                            className="landing-field"
                                        />
                                    </div>

                                    <div>
                                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                                            Create Password
                                        </label>
                                        <div className="relative">
                                            <input
                                                type={showSignupPass ? 'text' : 'password'}
                                                required
                                                minLength={8}
                                                placeholder="Minimum 8 characters"
                                                value={signupPassword}
                                                onChange={(e) => setSignupPassword(e.target.value)}
                                                className="landing-field pr-10"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setShowSignupPass(!showSignupPass)}
                                                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                                            >
                                                {showSignupPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                            </button>
                                        </div>
                                    </div>

                                    <div className="flex items-start gap-2 pt-0.5">
                                        <input
                                            type="checkbox"
                                            id="privacy-consent"
                                            required
                                            checked={agreeTerms}
                                            onChange={(e) => setAgreeTerms(e.target.checked)}
                                            className="mt-0.5 rounded border-gray-300 text-[#1D4B2C] focus:ring-[#1D4B2C]"
                                        />
                                        <label htmlFor="privacy-consent" className="text-[11px] text-gray-600 leading-snug">
                                            I consent to department masterlist verification under the{' '}
                                            <span className="font-semibold text-[#1D4B2C]">Data Privacy Act of 2012</span>.
                                        </label>
                                    </div>

                                    <button type="submit" disabled={submitting} className="landing-submit-btn">
                                        {submitting ? 'Verifying Masterlist...' : 'Verify & Create Account'}
                                    </button>
                                </form>

                                <p className="text-center text-xs text-gray-500 mt-4 pb-1">
                                    Already have an account?{' '}
                                    <button
                                        type="button"
                                        onClick={() => switchTab('signin')}
                                        className="font-semibold text-[#1D4B2C] hover:underline"
                                    >
                                        Sign in
                                    </button>
                                </p>
                            </div>
                        )}

                        {/* TAB 3: VERIFY CERTIFICATE / EVENT */}
                        {activeTab === 'verify' && (
                            <div>
                                <div className="text-center mb-6">
                                    <h2 className="text-xl font-bold text-gray-900">Verify Digital Credential</h2>
                                    <p className="text-xs text-gray-500 mt-1">
                                        Enter a certificate verification code or official Event ID
                                    </p>
                                </div>

                                <form onSubmit={handleVerifyCertificate} className="space-y-4">
                                    <div>
                                        <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                                            Certificate Verification Code or Event ID
                                        </label>
                                        <input
                                            type="text"
                                            required
                                            placeholder="e.g., CERT-2026-SIT-98A1B2 or EVT-2026-SIT-001"
                                            value={verifyCode}
                                            onChange={(e) => setVerifyCode(e.target.value)}
                                            className="landing-field font-mono"
                                        />
                                    </div>

                                    <button type="submit" disabled={submitting} className="landing-submit-btn">
                                        {submitting ? 'Checking Registry...' : 'Verify Credential'}
                                    </button>
                                </form>

                                {verifyNotFound && (
                                    <div className="mt-4 p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-xs text-red-700">
                                        <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                                        <div>
                                            <p className="font-bold">Record Not Found</p>
                                            <p className="mt-0.5">
                                                No certificate or event matched that identifier in OmnEvent DWCC.
                                            </p>
                                        </div>
                                    </div>
                                )}

                                {verifyResult?.kind === 'certificate' && (
                                    <div className="mt-4 p-4 rounded-xl bg-emerald-50/80 border border-emerald-200 space-y-2 text-xs text-gray-800">
                                        <div className="flex items-center gap-1.5 text-[#1D4B2C] font-bold">
                                            <CheckCircle2 className="w-4 h-4" />
                                            <span>Verified Authentic DWCC Certificate</span>
                                        </div>
                                        <p>
                                            <span className="text-gray-500">Recipient:</span>{' '}
                                            <strong>
                                                {verifyResult.record.users?.first_name} {verifyResult.record.users?.last_name}
                                            </strong>{' '}
                                            ({verifyResult.record.users?.dwcc_id_number})
                                        </p>
                                        <p>
                                            <span className="text-gray-500">Event:</span>{' '}
                                            <strong>{verifyResult.record.events?.title}</strong>
                                        </p>
                                        <p>
                                            <span className="text-gray-500">Department:</span>{' '}
                                            {verifyResult.record.events?.departments?.department_name}
                                        </p>
                                    </div>
                                )}

                                {verifyResult?.kind === 'event' && (
                                    <div className="mt-4 p-4 rounded-xl bg-emerald-50/80 border border-emerald-200 space-y-1.5 text-xs text-gray-800">
                                        <div className="flex items-center justify-between">
                                            <span className="font-mono font-bold text-[#1D4B2C]">
                                                {verifyResult.record.event_id}
                                            </span>
                                            <span className="px-2 py-0.5 rounded-full bg-white border border-emerald-300 font-semibold text-[#1D4B2C]">
                                                {verifyResult.record.approval_status}
                                            </span>
                                        </div>
                                        <p className="font-bold text-gray-900">{verifyResult.record.title}</p>
                                        <p className="text-gray-600">
                                            {verifyResult.record.departments?.department_name} • {verifyResult.record.audience_scope}
                                        </p>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Pinned Bottom Alumni Petition Link */}
                    <div className="pt-4 mt-4 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-400 shrink-0">
                        <span>Graduated or inactive account?</span>
                        <button
                            type="button"
                            onClick={() => setShowPetitionModal(true)}
                            className="font-semibold text-[#1D4B2C] hover:underline"
                        >
                            Request Certificate Access
                        </button>
                    </div>
                </div>
            </div>

            {/* Alumni Account Reactivation Petition Modal */}
            {showPetitionModal && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
                    <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
                        <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                            <h3 className="text-sm font-bold text-gray-900">
                                Alumni Certificate Access Petition
                            </h3>
                            <button
                                type="button"
                                onClick={() => setShowPetitionModal(false)}
                                className="text-gray-400 hover:text-gray-700 text-xs font-bold"
                            >
                                ✕
                            </button>
                        </div>
                        <p className="text-xs text-gray-600">
                            Submit a reactivation request to ISSO System Administration to temporarily download your previously earned certificates.
                        </p>
                        <form onSubmit={handlePetitionSubmit} className="space-y-3">
                            <div>
                                <label className="block text-xs font-semibold text-gray-700 mb-1">
                                    Former DWCC Student ID
                                </label>
                                <input
                                    type="text"
                                    required
                                    placeholder="e.g., 2020-00185"
                                    value={petitionId}
                                    onChange={(e) => setPetitionId(e.target.value)}
                                    className="landing-field"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-semibold text-gray-700 mb-1">
                                    Registered DWCC Email
                                </label>
                                <input
                                    type="email"
                                    required
                                    placeholder="alumni@dwcc.edu.ph"
                                    value={petitionEmail}
                                    onChange={(e) => setPetitionEmail(e.target.value)}
                                    className="landing-field"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-semibold text-gray-700 mb-1">
                                    Reason for Request
                                </label>
                                <textarea
                                    rows="3"
                                    required
                                    placeholder="e.g., Needed for employment credential verification"
                                    value={petitionReason}
                                    onChange={(e) => setPetitionReason(e.target.value)}
                                    className="landing-field"
                                />
                            </div>
                            <div className="flex justify-end gap-2 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setShowPetitionModal(false)}
                                    className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={submitting}
                                    className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold disabled:opacity-50"
                                >
                                    {submitting ? 'Submitting...' : 'Submit Petition'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}