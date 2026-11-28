import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    ClipboardCheck,
    Award,
    MailCheck,
    Info,
    Eye,
    EyeOff,
    CheckCircle2,
    XCircle,
    Clock,
    KeyRound,
    RotateCcw,
} from 'lucide-react';
import { callProxy, loginWithProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import { getDefaultRouteForRole } from '../../shared/PageGuard';
import './landing.css';

const FEATURE_ITEMS = [
    {
        icon: ClipboardCheck,
        title: 'Digital Approvals & Attendance Sync',
        description: 'Cross-references registration with actual check-ins',
    },
    {
        icon: Award,
        title: 'Instant, Error-Free Certificates',
        description: 'Automated credential generation upon evaluation',
    },
    {
        icon: MailCheck,
        title: 'Direct Gmail Distribution',
        description: 'Eliminates manual issuing and follow-up delays',
    },
];

function cleanText(value = '') {
    return String(value || '').trim().replace(/\s+/g, ' ');
}

function isMiddleInitialOnly(middleName = '') {
    const cleaned = cleanText(middleName);
    if (!cleaned) return false;
    return cleaned.replace(/\./g, '').trim().length <= 1;
}

function buildFullName({ firstName = '', middleName = '', lastName = '' }) {
    const first = cleanText(firstName);
    const middle = cleanText(middleName);
    const last = cleanText(lastName);
    const given = [first, middle].filter(Boolean).join(' ');
    return last && given ? `${last}, ${given}` : last || given;
}

export default function LandingPortal({ initialTab = 'signin' }) {
    const auth = useAuth();
    const currentUser = auth.user || auth.profile || auth.session || null;
    const {
        role,
        loading,
        profileError,
        timedOutMessage,
        clearTimedOutMessage,
        signOut,
    } = auth;

    const navigate = useNavigate();
    const hasRedirected = useRef(false);

    const [activeTab, setActiveTab] = useState(initialTab);
    const [departments, setDepartments] = useState([]);

    // Sign In state
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);

    // Sign Up & OTP Activation state
    const [signupStep, setSignupStep] = useState('form');
    const [pendingOtpEmail, setPendingOtpEmail] = useState('');
    const [pendingDwccId, setPendingDwccId] = useState('');
    const [otpCode, setOtpCode] = useState('');
    const [resendingOtp, setResendingOtp] = useState(false);

    const [dwccId, setDwccId] = useState('');
    const [firstName, setFirstName] = useState('');
    const [middleName, setMiddleName] = useState('');
    const [lastName, setLastName] = useState('');
    const [departmentId, setDepartmentId] = useState('');
    const [signupEmail, setSignupEmail] = useState('');
    const [signupPassword, setSignupPassword] = useState('');
    const [showSignupPass, setShowSignupPass] = useState(false);
    const [agreeTerms, setAgreeTerms] = useState(false);

    // Verify state
    const [verifyCode, setVerifyCode] = useState('');
    const [verifyResult, setVerifyResult] = useState(null);
    const [verifyNotFound, setVerifyNotFound] = useState(false);

    // Shared UI & Petition Modal state
    const [errorMsg, setErrorMsg] = useState('');
    const [successMsg, setSuccessMsg] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [showPetitionModal, setShowPetitionModal] = useState(false);
    const [petitionId, setPetitionId] = useState('');
    const [petitionEmail, setPetitionEmail] = useState('');
    const [petitionReason, setPetitionReason] = useState('');

    const resetSignUpForm = () => {
        setDwccId('');
        setFirstName('');
        setMiddleName('');
        setLastName('');
        setSignupEmail('');
        setSignupPassword('');
        setShowSignupPass(false);
        setAgreeTerms(false);
        setSignupStep('form');
        setPendingOtpEmail('');
        setPendingDwccId('');
        setOtpCode('');
        if (departments.length > 0) {
            setDepartmentId(String(departments[0].department_id));
        }
    };

    useEffect(() => {
        let active = true;
        callProxy('getDepartments')
            .then((data) => {
                const list = Array.isArray(data) ? data : data?.departments || [];
                if (active && list.length > 0) {
                    setDepartments(list);
                    setDepartmentId((prev) => prev || String(list[0].department_id));
                }
            })
            .catch(() => { });
        return () => {
            active = false;
        };
    }, []);

    useEffect(() => {
        if (loading || profileError || !currentUser || hasRedirected.current) return;
        const target = getDefaultRouteForRole(role);
        if (target && window.location.pathname !== target) {
            hasRedirected.current = true;
            navigate(target, { replace: true });
        }
    }, [loading, profileError, currentUser, role, navigate]);

    const switchTab = (tab) => {
        setActiveTab(tab);
        setErrorMsg('');
        setSuccessMsg('');
        setVerifyResult(null);
        setVerifyNotFound(false);
        if (tab !== 'signup') {
            setSignupStep('form');
            setOtpCode('');
        }
        if (typeof clearTimedOutMessage === 'function') {
            clearTimedOutMessage();
        }
    };

    const handleSignIn = async (e) => {
        e.preventDefault();
        setSubmitting(true);
        setErrorMsg('');
        setSuccessMsg('');
        if (typeof clearTimedOutMessage === 'function') {
            clearTimedOutMessage();
        }

        try {
            const profile = await loginWithProxy(email.trim(), password);
            if (typeof auth.refreshSession === 'function') {
                await auth.refreshSession();
            } else if (typeof auth.setUser === 'function') {
                auth.setUser(profile);
            }
            setEmail('');
            setPassword('');
            setShowPassword(false);

            const target = getDefaultRouteForRole(profile?.role_name || role);
            if (target && !hasRedirected.current) {
                hasRedirected.current = true;
                navigate(target, { replace: true });
            }
        } catch (err) {
            setErrorMsg(err?.message || 'Sign in failed.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleForgotPassword = async () => {
        const cleanEmail = email.trim().toLowerCase();
        if (!cleanEmail) {
            setErrorMsg('Enter your DWCC email address first, then click Forgot password.');
            return;
        }

        setSubmitting(true);
        setErrorMsg('');
        setSuccessMsg('');

        try {
            await callProxy('resetPassword', {
                email: cleanEmail,
                redirectTo: `${window.location.origin}/reset-password`,
            });
            setSuccessMsg('Password reset link sent to your institutional email.');
            setEmail('');
            setPassword('');
        } catch (err) {
            setErrorMsg(err?.message || 'Unable to send password reset email.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleSignUp = async (e) => {
        e.preventDefault();
        setErrorMsg('');
        setSuccessMsg('');

        const cleanEmail = signupEmail.trim().toLowerCase();
        const cleanId = cleanText(dwccId);
        const cleanFirst = cleanText(firstName);
        const cleanMiddle = cleanText(middleName);
        const cleanLast = cleanText(lastName);

        if (isMiddleInitialOnly(cleanMiddle)) {
            setErrorMsg('Please enter your full middle name, not a middle initial.');
            return;
        }

        if (!cleanEmail.endsWith('@dwcc.edu.ph')) {
            setErrorMsg('Registration requires an official @dwcc.edu.ph email address.');
            return;
        }

        if (!agreeTerms) {
            setErrorMsg('Please agree to the Data Privacy Act consent before continuing.');
            return;
        }

        const fullname = buildFullName({
            firstName: cleanFirst,
            middleName: cleanMiddle,
            lastName: cleanLast,
        });

        setSubmitting(true);
        try {
            const signUpRes = await callProxy('signUp', {
                dwcc_id_number: cleanId,
                fullname,
                first_name: cleanFirst,
                middle_name: cleanMiddle || null,
                last_name: cleanLast,
                department_id: Number(departmentId) || null,
                email: cleanEmail,
                password: signupPassword,
            });

            const signUpData = signUpRes?.data ?? signUpRes;
            const targetEmail = signUpData?.email || cleanEmail;

            setPendingOtpEmail(targetEmail);
            setPendingDwccId(cleanId);
            setOtpCode('');
            setSignupStep('otp');
            setSuccessMsg(
                `An activation OTP has been sent to ${targetEmail}. Enter the code below to activate your account.`
            );
        } catch (err) {
            setErrorMsg(err?.message || 'Account creation failed.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleVerifyOtp = async (e) => {
        e.preventDefault();
        const cleanedOtp = cleanText(otpCode).replace(/\s+/g, '');
        if (!cleanedOtp) {
            setErrorMsg('Please enter the OTP sent to your email.');
            return;
        }

        const targetEmail = pendingOtpEmail || signupEmail.trim().toLowerCase();
        setSubmitting(true);
        setErrorMsg('');
        setSuccessMsg('');

        try {
            await callProxy('verifySignUpOtp', {
                email: targetEmail,
                otp: cleanedOtp,
                dwcc_id_number: pendingDwccId || cleanText(dwccId),
            });

            resetSignUpForm();
            setSuccessMsg('OTP verified! Your account is now active. Please sign in.');
            setEmail(targetEmail);
            setActiveTab('signin');
        } catch (err) {
            setErrorMsg(err?.message || 'Invalid or expired OTP. Please try again.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleResendOtp = async () => {
        const targetEmail = pendingOtpEmail || signupEmail.trim().toLowerCase();
        if (!targetEmail) return;

        setResendingOtp(true);
        setErrorMsg('');
        setSuccessMsg('');

        try {
            await callProxy('resendSignUpOtp', {
                email: targetEmail,
                dwcc_id_number: pendingDwccId || cleanText(dwccId),
            });
            setSuccessMsg(`A new OTP has been sent to ${targetEmail}.`);
        } catch (err) {
            setErrorMsg(err?.message || 'Unable to resend OTP right now.');
        } finally {
            setResendingOtp(false);
        }
    };

    const handleVerifyCertificate = async (e) => {
        e.preventDefault();
        const code = cleanText(verifyCode);
        if (!code) return;

        setSubmitting(true);
        setVerifyResult(null);
        setVerifyNotFound(false);

        try {
            const result = await callProxy('verifyPublicCredential', { code });
            if (result?.kind && result?.record) {
                setVerifyResult(result);
                setVerifyCode('');
            } else {
                setVerifyNotFound(true);
            }
        } catch {
            setVerifyNotFound(true);
        } finally {
            setSubmitting(false);
        }
    };

    const handlePetitionSubmit = async (e) => {
        e.preventDefault();
        setSubmitting(true);

        try {
            await callProxy('submitAccountPetition', {
                dwcc_id_number: cleanText(petitionId),
                email: petitionEmail.trim().toLowerCase(),
                reason: cleanText(petitionReason),
            });

            alert('Reactivation petition submitted to ISSO System Admin.');
            setShowPetitionModal(false);
            setPetitionId('');
            setPetitionEmail('');
            setPetitionReason('');
        } catch (err) {
            alert(err?.message || 'Failed to submit reactivation petition.');
        } finally {
            setSubmitting(false);
        }
    };

    const isBusy = submitting || loading;

    return (
        <div className="landing-canvas">
            <div className="landing-card grid grid-cols-1 lg:grid-cols-12">
                {/* LEFT PANEL */}
                <div className="landing-left-panel lg:col-span-6 p-8 sm:p-10 flex flex-col justify-between text-white">
                    <div className="space-y-6">
                        <div className="flex items-center gap-3">
                            <img
                                src="/dwcc-logo.png"
                                alt="Divine Word College of Calapan Logo"
                                className="w-10 h-10 rounded-full object-contain bg-[#1D4B2C] p-0.5 shrink-0"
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

                        <div className="pt-1">
                            <h1 className="text-2xl sm:text-[26px] font-bold leading-snug tracking-tight text-white">
                                Departmental Event &amp; Certificate Automation
                            </h1>
                            <p className="text-xs text-emerald-100/80 leading-relaxed mt-2.5">
                                Streamlining student event lifecycles across academic departments—from automated attendance tracking to verified digital credentials.
                            </p>
                        </div>

                        <div className="space-y-3 pt-1">
                            {FEATURE_ITEMS.map(({ icon: Icon, title, description }) => (
                                <div key={title} className="landing-feature-box">
                                    <div className="landing-feature-icon">
                                        <Icon className="w-4 h-4" />
                                    </div>
                                    <div>
                                        <h3 className="text-xs font-semibold text-white">{title}</h3>
                                        <p className="text-[11px] text-emerald-100/70 mt-0.5">
                                            {description}
                                        </p>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="landing-disclaimer-box mt-6">
                        <Info className="w-4 h-4 text-emerald-200/80 shrink-0" />
                        <p className="text-[11px] text-emerald-100/80 leading-relaxed">
                            Operates as an independent departmental tool; not affiliated with the DWCC Registrar&apos;s Office or central SIS.
                        </p>
                    </div>
                </div>

                {/* RIGHT PANEL */}
                <div className="landing-right-panel lg:col-span-6 p-8 sm:p-10">
                    <div className="landing-pill-tabs w-full max-w-sm mx-auto mb-6">
                        {[
                            { id: 'signin', label: 'Sign In' },
                            { id: 'signup', label: 'Sign Up' },
                            { id: 'verify', label: 'Verify Certificate' },
                        ].map((tab) => (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => switchTab(tab.id)}
                                className={`landing-pill-btn ${activeTab === tab.id ? 'active' : ''}`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    <div className="landing-scroll-body">
                        {timedOutMessage && (
                            <div
                                role="status"
                                className="mb-4 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start justify-between gap-3"
                            >
                                <div className="flex items-start gap-2.5">
                                    <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                                    <div className="space-y-0.5">
                                        <p className="font-bold text-amber-950">Session Timed Out</p>
                                        <p className="text-amber-800">{timedOutMessage}</p>
                                    </div>
                                </div>
                                {typeof clearTimedOutMessage === 'function' && (
                                    <button
                                        type="button"
                                        onClick={clearTimedOutMessage}
                                        className="text-[11px] font-semibold text-amber-900 hover:underline shrink-0"
                                    >
                                        Dismiss
                                    </button>
                                )}
                            </div>
                        )}

                        {(errorMsg || profileError) && (
                            <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 space-y-1">
                                <p>{errorMsg || `Profile error: ${profileError}`}</p>
                                {currentUser && (
                                    <button
                                        type="button"
                                        onClick={signOut}
                                        className="underline font-semibold"
                                    >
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
                                            placeholder="e.g., juan.delacruz@dwcc.edu.ph"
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
                                                onClick={() => setShowPassword((prev) => !prev)}
                                                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                                                aria-label="Toggle password visibility"
                                            >
                                                {showPassword ? (
                                                    <EyeOff className="w-4 h-4" />
                                                ) : (
                                                    <Eye className="w-4 h-4" />
                                                )}
                                            </button>
                                        </div>
                                    </div>

                                    <button type="submit" disabled={isBusy} className="landing-submit-btn mt-2">
                                        {isBusy ? 'Signing in...' : 'Sign In'}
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

                        {activeTab === 'signup' && signupStep === 'form' && (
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
                                                placeholder="e.g., 12345"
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

                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                        <div>
                                            <label className="block text-xs font-semibold text-gray-700 mb-1">
                                                First Name
                                            </label>
                                            <input
                                                type="text"
                                                required
                                                placeholder="e.g., Juan"
                                                value={firstName}
                                                onChange={(e) => setFirstName(e.target.value)}
                                                className="landing-field"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-semibold text-gray-700 mb-1">
                                                Middle Name
                                            </label>
                                            <input
                                                type="text"
                                                placeholder="e.g., Reyes"
                                                value={middleName}
                                                onChange={(e) => {
                                                    setMiddleName(e.target.value);
                                                    if (errorMsg.includes('middle name')) {
                                                        setErrorMsg('');
                                                    }
                                                }}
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
                                                placeholder="e.g., Dela Cruz"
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
                                            placeholder="e.g., juan.delacruz@dwcc.edu.ph"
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
                                                onClick={() => setShowSignupPass((prev) => !prev)}
                                                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                                                aria-label="Toggle password visibility"
                                            >
                                                {showSignupPass ? (
                                                    <EyeOff className="w-4 h-4" />
                                                ) : (
                                                    <Eye className="w-4 h-4" />
                                                )}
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
                                        <label
                                            htmlFor="privacy-consent"
                                            className="text-[11px] text-gray-600 leading-snug"
                                        >
                                            I consent to department masterlist verification under the{' '}
                                            <span className="font-semibold text-[#1D4B2C]">
                                                Data Privacy Act of 2012
                                            </span>
                                            .
                                        </label>
                                    </div>

                                    <button type="submit" disabled={submitting} className="landing-submit-btn">
                                        {submitting ? 'Sending OTP...' : 'Verify & Create Account'}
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

                        {activeTab === 'signup' && signupStep === 'otp' && (
                            <div className="space-y-4">
                                <div className="text-center">
                                    <div className="w-10 h-10 rounded-full bg-emerald-50 border border-emerald-200 text-[#1D4B2C] flex items-center justify-center mx-auto mb-2.5">
                                        <KeyRound className="w-5 h-5" />
                                    </div>
                                    <h2 className="text-xl font-bold text-gray-900">
                                        Activate your account
                                    </h2>
                                    <p className="text-xs text-gray-500 mt-1">
                                        Enter the one-time password (OTP) sent to{' '}
                                        <span className="font-semibold text-gray-800">
                                            {pendingOtpEmail || signupEmail}
                                        </span>
                                    </p>
                                </div>

                                <form onSubmit={handleVerifyOtp} className="space-y-4">
                                    <div>
                                        <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                                            One-Time Password (OTP)
                                        </label>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            autoComplete="one-time-code"
                                            required
                                            placeholder="Enter OTP code"
                                            value={otpCode}
                                            onChange={(e) => setOtpCode(e.target.value)}
                                            className="landing-field font-mono text-center tracking-widest text-base"
                                        />
                                    </div>

                                    <button
                                        type="submit"
                                        disabled={submitting || !otpCode.trim()}
                                        className="landing-submit-btn"
                                    >
                                        {submitting ? 'Activating Account...' : 'Verify OTP & Activate Account'}
                                    </button>
                                </form>

                                <div className="flex items-center justify-between text-xs pt-1">
                                    <button
                                        type="button"
                                        disabled={resendingOtp || submitting}
                                        onClick={handleResendOtp}
                                        className="inline-flex items-center gap-1.5 font-semibold text-[#1D4B2C] hover:underline disabled:opacity-50"
                                    >
                                        <RotateCcw className="w-3.5 h-3.5" />
                                        <span>{resendingOtp ? 'Resending...' : 'Resend OTP'}</span>
                                    </button>

                                    <button
                                        type="button"
                                        disabled={submitting || resendingOtp}
                                        onClick={() => {
                                            setSignupStep('form');
                                            setOtpCode('');
                                            setErrorMsg('');
                                            setSuccessMsg('');
                                        }}
                                        className="text-gray-500 hover:text-gray-800 hover:underline disabled:opacity-50"
                                    >
                                        Edit registration details
                                    </button>
                                </div>
                            </div>
                        )}

                        {activeTab === 'verify' && (
                            <div>
                                <div className="text-center mb-6">
                                    <h2 className="text-xl font-bold text-gray-900">
                                        Verify Digital Credential
                                    </h2>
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
                                                {verifyResult.record.users?.fullname ||
                                                    [
                                                        verifyResult.record.users?.first_name,
                                                        verifyResult.record.users?.last_name,
                                                    ]
                                                        .filter(Boolean)
                                                        .join(' ')}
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
                                            {verifyResult.record.departments?.department_name} •{' '}
                                            {verifyResult.record.audience_scope}
                                        </p>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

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