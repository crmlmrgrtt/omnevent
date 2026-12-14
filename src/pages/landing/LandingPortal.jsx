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

const CLOSED_ACCOUNT_CERTIFICATES_ROUTE = '/closed/certificates';
const INACTIVE_STUDENT_CERTIFICATES_ROUTE = '/students/certificates';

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
        title: 'Direct Email Distribution',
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

function getAccountStatus(account) {
    return String(account?.account_status ?? account?.status ?? '')
        .trim()
        .toLowerCase();
}

function isClosedAccount(account) {
    return getAccountStatus(account) === 'closed';
}

function isInactiveAccount(account) {
    return getAccountStatus(account) === 'inactive';
}

function isInactiveAccountError(err, msg = '') {
    const code = String(err?.code || '').trim().toUpperCase();
    const accountStatus = String(err?.account_status || '').trim().toLowerCase();
    return (
        code === 'ACCOUNT_NOT_ACTIVE' ||
        code === 'ACCOUNT_INACTIVE' ||
        accountStatus === 'inactive' ||
        /\binactive\b/i.test(msg)
    );
}

function resolvePostLoginRoute(account, fallbackRole, { noActiveTerm = false } = {}) {
    if (isClosedAccount(account)) {
        return CLOSED_ACCOUNT_CERTIFICATES_ROUTE;
    }
    if (isInactiveAccount(account) && noActiveTerm) {
        return INACTIVE_STUDENT_CERTIFICATES_ROUTE;
    }
    return getDefaultRouteForRole(account?.role_name || fallbackRole);
}

export default function LandingPortal({ initialTab = 'signin' }) {
    const auth = useAuth();
    const currentUser = auth.user || auth.profile || auth.session || null;
    const {
        role,
        loading,
        profileError,
        accountStatusError,
        timedOutMessage,
        clearTimedOutMessage,
        signOut,
    } = auth;

    const navigate = useNavigate();
    const hasRedirected = useRef(false);

    const [activeTab, setActiveTab] = useState(initialTab);
    const [departments, setDepartments] = useState([]);
    const [hasActiveTerm, setHasActiveTerm] = useState(true);

    // Sign In state
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);

    // Sign-In Inactive Account OTP Reactivation state
    const [reactivationStep, setReactivationStep] = useState(false);
    const [formerDwccEmail, setFormerDwccEmail] = useState('');
    const [personalGmail, setPersonalGmail] = useState('');
    const [reactivationOtpSentTo, setReactivationOtpSentTo] = useState('');
    const [reactivationDwccId, setReactivationDwccId] = useState('');
    const [reactivationPassword, setReactivationPassword] = useState('');
    const [reactivationOtp, setReactivationOtp] = useState('');
    const [resendingReactivationOtp, setResendingReactivationOtp] = useState(false);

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
    const [showPrivacyModal, setShowPrivacyModal] = useState(false);

    // Verify state
    const [verifyCode, setVerifyCode] = useState('');
    const [verifyResult, setVerifyResult] = useState(null);
    const [verifyNotFound, setVerifyNotFound] = useState(false);

    // Shared UI state
    const [errorMsg, setErrorMsg] = useState('');
    const [successMsg, setSuccessMsg] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const resetReactivationState = () => {
        setReactivationStep(false);
        setFormerDwccEmail('');
        setPersonalGmail('');
        setReactivationOtpSentTo('');
        setReactivationDwccId('');
        setReactivationPassword('');
        setReactivationOtp('');
        setResendingReactivationOtp(false);
    };

    const resetSignUpForm = () => {
        setDwccId('');
        setFirstName('');
        setMiddleName('');
        setLastName('');
        setSignupEmail('');
        setSignupPassword('');
        setShowSignupPass(false);
        setAgreeTerms(false);
        setShowPrivacyModal(false);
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
            .catch(() => {});

        callProxy('getAcademicTerms')
            .then((res) => {
                const termData = res?.data || res || {};
                if (!active) return;
                if (typeof termData?.hasActiveTerm === 'boolean') {
                    setHasActiveTerm(termData.hasActiveTerm);
                } else {
                    const activeSY = cleanText(
                        termData?.activeSchoolYear || termData?.active_school_year || ''
                    );
                    setHasActiveTerm(Boolean(activeSY));
                }
            })
            .catch(() => {});

        return () => {
            active = false;
        };
    }, []);

    useEffect(() => {
        if (loading || profileError || accountStatusError || !currentUser || hasRedirected.current) {
            return;
        }
        const activeAccount = auth.profile || currentUser;
        const target = resolvePostLoginRoute(activeAccount, role, {
            noActiveTerm: !hasActiveTerm,
        });
        if (target && window.location.pathname !== target) {
            hasRedirected.current = true;
            navigate(target, { replace: true });
        }
    }, [
        loading,
        profileError,
        accountStatusError,
        currentUser,
        auth.profile,
        role,
        hasActiveTerm,
        navigate,
    ]);

    useEffect(() => {
        if (!showPrivacyModal) return;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                setShowPrivacyModal(false);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [showPrivacyModal]);

    const switchTab = (tab) => {
        setActiveTab(tab);
        setErrorMsg('');
        setSuccessMsg('');
        setVerifyResult(null);
        setVerifyNotFound(false);
        resetReactivationState();
        if (tab !== 'signup') {
            setSignupStep('form');
            setOtpCode('');
            setShowPrivacyModal(false);
        }
        if (typeof clearTimedOutMessage === 'function') {
            clearTimedOutMessage();
        }
    };

    const completeLoginSession = async (
        loginEmail,
        loginPassword,
        { noActiveTerm = false } = {}
    ) => {
        const loggedInProfile = await loginWithProxy(loginEmail, loginPassword);
        if (typeof auth.refreshSession === 'function') {
            await auth.refreshSession();
        } else if (typeof auth.setUser === 'function') {
            auth.setUser(loggedInProfile);
        }
        setEmail('');
        setPassword('');
        setShowPassword(false);
        resetReactivationState();

        const resolvedNoActiveTerm = noActiveTerm || !hasActiveTerm;
        const target = resolvePostLoginRoute(loggedInProfile, role, {
            noActiveTerm: resolvedNoActiveTerm,
        });
        if (target && !hasRedirected.current) {
            hasRedirected.current = true;
            navigate(target, { replace: true });
        }
    };

    const requestReactivationOtpWithRecipient = async ({
        dwccAccountEmail,
        dwccIdNumber,
        recipientEmail,
    }) => {
        const cleanDwccEmail = cleanText(dwccAccountEmail).toLowerCase();
        const cleanDwccId = cleanText(dwccIdNumber);
        const cleanPersonalEmail = cleanText(recipientEmail).toLowerCase();

        const otpRes = await callProxy('requestActivationOtp', {
            email: cleanDwccEmail,
            account_email: cleanDwccEmail,
            dwcc_id_number: cleanDwccId,
            personal_email: cleanPersonalEmail,
            delivery_email: cleanPersonalEmail,
        });

        if (otpRes?.error) {
            return { error: otpRes.error, code: otpRes?.code || '' };
        }

        const otpInfo = otpRes?.data || {};
        return {
            data: {
                ...otpInfo,
                requiresActivationOtp: Boolean(
                    otpInfo.requiresActivationOtp ?? otpInfo.otpSent
                ),
                dwccAccountEmail: otpInfo.account_email || cleanDwccEmail,
                dwccIdNumber: otpInfo.dwcc_id_number || cleanDwccId,
                sentToEmail:
                    otpInfo.delivery_email ||
                    otpInfo.personal_email ||
                    otpInfo.email ||
                    cleanPersonalEmail,
            },
        };
    };

    const handleSignIn = async (e) => {
        e.preventDefault();
        setSubmitting(true);
        setErrorMsg('');
        setSuccessMsg('');
        if (typeof clearTimedOutMessage === 'function') {
            clearTimedOutMessage();
        }

        const cleanEmail = email.trim().toLowerCase();
        const rawPass = password;

        try {
            await completeLoginSession(cleanEmail, rawPass);
        } catch (err) {
            const msg = String(err?.message || 'Sign in failed.');

            if (isInactiveAccountError(err, msg)) {
                try {
                    const otpOutcome = await requestReactivationOtpWithRecipient({
                        dwccAccountEmail: cleanEmail,
                        dwccIdNumber: '',
                        recipientEmail: personalGmail,
                    });

                    const errCode = String(otpOutcome?.code || '').trim().toUpperCase();
                    const info = otpOutcome?.data || {};

                    // When there is no active academic term, ignore reactivation errors,
                    // sign in to the restricted view, and redirect to /students/certificates.
                    if (
                        errCode === 'NO_ACTIVE_TERM' ||
                        (!otpOutcome?.error && info.requiresActivationOtp === false)
                    ) {
                        setHasActiveTerm(false);
                        setErrorMsg('');
                        await completeLoginSession(cleanEmail, rawPass, {
                            noActiveTerm: true,
                        });
                        return;
                    }

                    if (otpOutcome?.error) {
                        setErrorMsg(otpOutcome.error);
                        return;
                    }

                    setHasActiveTerm(true);
                    setFormerDwccEmail(cleanEmail);
                    setPersonalGmail((prev) =>
                        cleanEmail.endsWith('@dwcc.edu.ph') ? prev : prev || info.sentToEmail || ''
                    );
                    setReactivationDwccId(info.dwccIdNumber || '');
                    setReactivationOtpSentTo(info.sentToEmail || '');
                    setReactivationPassword(rawPass);
                    setReactivationOtp('');
                    setReactivationStep(true);
                    setSuccessMsg(
                        info.sentToEmail
                            ? `A 6-digit reactivation OTP has been sent to ${info.sentToEmail}${
                                  info.school_year
                                      ? ` for ${info.school_year} (${info.active_semester || ''})`
                                      : ''
                              }.`
                            : 'Enter your former DWCC account and active personal Gmail to receive and verify your 6-digit reactivation OTP.'
                    );
                } catch {
                    // When no active academic term exists, complete login and go to /students/certificates
                    setHasActiveTerm(false);
                    setErrorMsg('');
                    await completeLoginSession(cleanEmail, rawPass, {
                        noActiveTerm: true,
                    });
                }
                return;
            }

            setErrorMsg(msg);
        } finally {
            setSubmitting(false);
        }
    };

    const handleSendReactivationOtp = async (e) => {
        if (e) e.preventDefault();
        const cleanDwccEmail = cleanText(formerDwccEmail).toLowerCase();
        const cleanPersonalEmail = cleanText(personalGmail).toLowerCase();

        if (!cleanDwccEmail && !cleanText(reactivationDwccId)) {
            setErrorMsg('Please enter your former DWCC account email or DWCC Student ID.');
            return;
        }
        if (!cleanPersonalEmail) {
            setErrorMsg('Please enter your current active personal Gmail address.');
            return;
        }

        setResendingReactivationOtp(true);
        setErrorMsg('');
        setSuccessMsg('');

        try {
            const outcome = await requestReactivationOtpWithRecipient({
                dwccAccountEmail: cleanDwccEmail,
                dwccIdNumber: reactivationDwccId,
                recipientEmail: cleanPersonalEmail,
            });

            if (outcome?.error) {
                setErrorMsg(outcome.error);
                return;
            }

            const info = outcome?.data || {};
            setFormerDwccEmail(info.dwccAccountEmail || cleanDwccEmail);
            setReactivationDwccId(info.dwccIdNumber || reactivationDwccId);
            setReactivationOtpSentTo(info.sentToEmail || cleanPersonalEmail);
            setSuccessMsg(
                `A 6-digit reactivation OTP has been sent to ${
                    info.sentToEmail || cleanPersonalEmail
                }.`
            );
        } catch (err) {
            setErrorMsg(err?.message || 'Unable to send reactivation OTP.');
        } finally {
            setResendingReactivationOtp(false);
        }
    };

    const handleVerifyReactivationOtp = async (e) => {
        e.preventDefault();
        const cleanDwccEmail = cleanText(formerDwccEmail).toLowerCase();
        const cleanPersonalEmail = cleanText(personalGmail).toLowerCase();
        const cleanedOtp = cleanText(reactivationOtp).replace(/\s+/g, '');

        if (!cleanDwccEmail && !cleanText(reactivationDwccId)) {
            setErrorMsg('Please enter your former DWCC account email or DWCC Student ID.');
            return;
        }
        if (!cleanPersonalEmail) {
            setErrorMsg('Please enter your current active personal Gmail address.');
            return;
        }
        if (!cleanedOtp) {
            setErrorMsg('Please enter the 6-digit reactivation OTP.');
            return;
        }

        setSubmitting(true);
        setErrorMsg('');
        setSuccessMsg('');

        try {
            const verifyRes = await callProxy('verifyStudentActivation', {
                email: cleanDwccEmail,
                account_email: cleanDwccEmail,
                personal_email: cleanPersonalEmail,
                delivery_email: cleanPersonalEmail,
                dwcc_id_number: reactivationDwccId,
                otp: cleanedOtp,
            });

            if (verifyRes?.error) {
                setErrorMsg(verifyRes.error);
                return;
            }

            const activatedDwcc =
                verifyRes?.data?.dwcc_id_number || reactivationDwccId;
            if (activatedDwcc) {
                setReactivationDwccId(activatedDwcc);
            }

            const loginIdentifier =
                verifyRes?.data?.email || cleanDwccEmail || email.trim().toLowerCase();
            const loginSecret = reactivationPassword || password;

            if (loginIdentifier && loginSecret) {
                await completeLoginSession(loginIdentifier, loginSecret);
            } else {
                resetReactivationState();
                setEmail(loginIdentifier);
                setSuccessMsg('Account activated! Please sign in with your DWCC account.');
            }
        } catch (err) {
            setErrorMsg(err?.message || 'Invalid or expired reactivation OTP.');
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
            const otpReqRes = await callProxy('requestSignupOtp', {
                dwcc_id_number: cleanId,
                fullname,
                first_name: cleanFirst,
                middle_name: cleanMiddle || null,
                last_name: cleanLast,
                department_id: Number(departmentId) || null,
                email: cleanEmail,
            });

            if (otpReqRes?.error) {
                setErrorMsg(otpReqRes.error);
                return;
            }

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
            const targetEmail =
                signUpData?.email || otpReqRes?.data?.email || cleanEmail;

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

    const isBusy = submitting || loading;
    const bannerError =
        errorMsg ||
        (!submitting && !reactivationStep ? accountStatusError?.message || profileError : '');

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

                        {bannerError && (
                            <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 space-y-1">
                                <p>{bannerError}</p>
                                {currentUser && (
                                    <button
                                        type="button"
                                        onClick={() => signOut()}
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

                        {activeTab === 'signin' && !reactivationStep && (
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
                                                placeholder="e.g., password123#"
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

                        {activeTab === 'signin' && reactivationStep && (
                            <div className="space-y-4">
                                <div className="text-center">
                                    <div className="w-10 h-10 rounded-full bg-emerald-50 border border-emerald-200 text-[#1D4B2C] flex items-center justify-center mx-auto mb-2.5">
                                        <KeyRound className="w-5 h-5" />
                                    </div>
                                    <h2 className="text-xl font-bold text-gray-900">
                                        Reactivate your account
                                    </h2>
                                    <p className="text-xs text-gray-500 mt-1">
                                        Enter your former DWCC account and active personal Gmail to send and verify your 6-digit OTP
                                        {reactivationOtpSentTo ? (
                                            <>
                                                {' '}(sent to{' '}
                                                <span className="font-semibold text-gray-800">
                                                    {reactivationOtpSentTo}
                                                </span>
                                                )
                                            </>
                                        ) : null}
                                        .
                                    </p>
                                </div>

                                <form onSubmit={handleVerifyReactivationOtp} className="space-y-3">
                                    <div>
                                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                                            Former DWCC Account Email
                                        </label>
                                        <input
                                            type="email"
                                            required
                                            placeholder="e.g., juan.delacruz@dwcc.edu.ph"
                                            value={formerDwccEmail}
                                            onChange={(e) => setFormerDwccEmail(e.target.value)}
                                            className="landing-field"
                                        />
                                    </div>

                                    <div>
                                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                                            Active Personal Gmail
                                        </label>
                                        <div className="flex gap-2">
                                            <input
                                                type="email"
                                                required
                                                placeholder="e.g., juandelacruz.personal@gmail.com"
                                                value={personalGmail}
                                                onChange={(e) => setPersonalGmail(e.target.value)}
                                                className="landing-field flex-1"
                                            />
                                            <button
                                                type="button"
                                                disabled={resendingReactivationOtp || submitting}
                                                onClick={handleSendReactivationOtp}
                                                className="px-3 py-2 rounded-xl border border-[#1D4B2C]/30 bg-emerald-50 text-[#1D4B2C] text-xs font-semibold hover:bg-emerald-100 disabled:opacity-50 shrink-0"
                                            >
                                                {resendingReactivationOtp ? 'Sending...' : 'Send OTP'}
                                            </button>
                                        </div>
                                    </div>

                                    <div>
                                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                                            Reactivation OTP
                                        </label>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            autoComplete="one-time-code"
                                            required
                                            placeholder="Enter 6-digit OTP"
                                            value={reactivationOtp}
                                            onChange={(e) => setReactivationOtp(e.target.value)}
                                            className="landing-field font-mono text-center tracking-widest text-base"
                                        />
                                    </div>

                                    <button
                                        type="submit"
                                        disabled={submitting || !reactivationOtp.trim()}
                                        className="landing-submit-btn"
                                    >
                                        {submitting
                                            ? 'Activating & Signing In...'
                                            : 'Verify OTP & Sign In'}
                                    </button>
                                </form>

                                <div className="flex items-center justify-between text-xs pt-1">
                                    <button
                                        type="button"
                                        disabled={resendingReactivationOtp || submitting}
                                        onClick={handleSendReactivationOtp}
                                        className="inline-flex items-center gap-1.5 font-semibold text-[#1D4B2C] hover:underline disabled:opacity-50"
                                    >
                                        <RotateCcw className="w-3.5 h-3.5" />
                                        <span>
                                            {resendingReactivationOtp ? 'Resending...' : 'Resend OTP'}
                                        </span>
                                    </button>

                                    <button
                                        type="button"
                                        disabled={submitting || resendingReactivationOtp}
                                        onClick={() => {
                                            resetReactivationState();
                                            setErrorMsg('');
                                            setSuccessMsg('');
                                        }}
                                        className="text-gray-500 hover:text-gray-800 hover:underline disabled:opacity-50"
                                    >
                                        Back to Sign In
                                    </button>
                                </div>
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
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    setShowPrivacyModal(true);
                                                }}
                                                className="font-semibold text-[#1D4B2C] underline hover:text-[#153921]"
                                            >
                                                Data Privacy Act of 2012
                                            </button>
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

                    <div className="pt-4 mt-4 border-t border-gray-100 text-center text-[11px] text-gray-400 shrink-0">
                        Closed accounts can sign in above to view and download stored certificates.
                    </div>
                </div>
            </div>

            {showPrivacyModal && (
                <div
                    className="fixed inset-0 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4 z-50"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="dpa-modal-title"
                    onClick={() => setShowPrivacyModal(false)}
                >
                    <div
                        className="bg-white rounded-2xl max-w-2xl w-full max-h-[86vh] flex flex-col shadow-2xl overflow-hidden"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between border-b border-gray-100 px-6 py-4 shrink-0">
                            <div>
                                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#1D4B2C]">
                                    Republic Act No. 10173
                                </p>
                                <h3 id="dpa-modal-title" className="text-sm font-bold text-gray-900">
                                    Data Privacy Act of 2012 — Privacy Notice
                                </h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowPrivacyModal(false)}
                                className="text-gray-400 hover:text-gray-700 text-xs font-bold"
                                aria-label="Close Data Privacy Notice"
                            >
                                ✕
                            </button>
                        </div>

                        <div className="overflow-y-auto px-6 py-4 space-y-4 text-xs text-gray-700 leading-relaxed">
                            <p>
                                This Privacy Notice explains how OmnEvent and Divine Word College of Calapan, Inc. (DWCC) collect, use, verify, and protect your personal data in compliance with the Data Privacy Act of 2012 (Republic Act No. 10173). It applies to students, event organizers, campus administrators, and graduated or inactive students accessing certificates through the platform.
                            </p>

                            <div>
                                <p className="font-bold text-gray-900">
                                    We take your privacy seriously. This Notice seeks to ensure that you know:
                                </p>
                                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                                    <li>What personal data we collect</li>
                                    <li>Why we collect it and our legal basis for doing so</li>
                                    <li>Who we share it with</li>
                                    <li>How long we keep it</li>
                                    <li>How we protect it</li>
                                    <li>What rights you have and how to exercise them</li>
                                </ul>
                            </div>

                            <div>
                                <p className="font-bold text-gray-900">Our commitments to you:</p>
                                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                                    <li>We will not send you unrelated promotional or marketing communications</li>
                                    <li>We will not sell your personal data or share it with external third parties for commercial or advertising purposes</li>
                                    <li>We will only share your personal data with authorized DWCC offices where necessary and with appropriate safeguards in place</li>
                                    <li>We apply Privacy by Design and Data Minimisation principles across the OmnEvent system</li>
                                    <li>We maintain appropriate technical and organisational measures to keep your personal data secure</li>
                                </ul>
                            </div>

                            <div className="space-y-1">
                                <p className="font-bold text-gray-900">1. ABOUT OMNEVENT &amp; DWCC</p>
                                <p>
                                    OmnEvent is the official campus event approval, RFID attendance cross-referencing, gated post-event evaluation, and automated digital certificate distribution platform of Divine Word College of Calapan, Inc. (DWCC), located in Calapan City, Oriental Mindoro, Philippines.
                                </p>
                                <p>
                                    This Notice applies to the OmnEvent web portal and all institutional event workflows administered through it. For the purposes of this Notice, references to “OmnEvent”, “DWCC”, “we”, “us”, and “our” refer to Divine Word College of Calapan, Inc. acting as the Personal Information Controller (PIC).
                                </p>
                            </div>

                            <div className="space-y-1">
                                <p className="font-bold text-gray-900">2. CONTACT DETAILS</p>
                                <p>
                                    If you have any questions about this Privacy Notice, how we handle your personal data, or how to exercise your data privacy rights, please contact the OmnEvent System Administrator through your respective academic department office or via official institutional channels at Divine Word College of Calapan, Inc., Gov. Infantado St., Calapan City, Oriental Mindoro.
                                </p>
                            </div>

                            <div className="space-y-1">
                                <p className="font-bold text-gray-900">3. SCOPE OF THIS NOTICE</p>
                                <p>This Notice applies to the following individuals whose personal data we process through OmnEvent:</p>
                                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                                    <li><strong>Students</strong> — currently enrolled DWCC students creating accounts, verifying enrollment against department semester masterlists, logging RFID event attendance, submitting post-event evaluations, and claiming digital certificates</li>
                                    <li><strong>Graduated or Inactive Students</strong> — former DWCC students accessing stored certificates or verifying previously issued event certificates</li>
                                    <li><strong>Student Organization Officers &amp; Event Organizers</strong> — authorized student leaders managing event proposals, attendance logs, and event evaluations</li>
                                    <li><strong>Faculty Advisers &amp; Campus Administrators</strong> — DWCC personnel reviewing, approving, and auditing campus events and institutional records</li>
                                </ul>
                            </div>

                            <div className="space-y-1">
                                <p className="font-bold text-gray-900">4. PERSONAL DATA WE COLLECT</p>
                                <p>
                                    We collect and process the following categories of personal data, subject to the principle of data minimisation — we only collect what is strictly necessary for account verification, event participation, and certificate issuance:
                                </p>
                                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                                    <li><strong>Student Identification Details</strong> — DWCC Student ID number and Academic Department</li>
                                    <li><strong>Personal Identity Details</strong> — First Name and Last Name</li>
                                    <li><strong>Institutional Contact Details</strong> — Official DWCC Email Address (@dwcc.edu.ph)</li>
                                    <li><strong>Account Security Credentials</strong> — Encrypted password (stored securely via cryptographic hashing; never stored in plain text)</li>
                                    <li><strong>Event Participation &amp; Verification Logs</strong> — Department semester masterlist verification status, RFID attendance timestamps, post-event evaluation completion status, and generated digital certificate records (including unique certificate verification codes)</li>
                                </ul>
                            </div>

                            <div className="space-y-1">
                                <p className="font-bold text-gray-900">5. WHY WE COLLECT IT AND OUR LEGAL BASIS</p>
                                <p>
                                    Under Republic Act No. 10173 (Data Privacy Act of 2012), we process your personal data based on your explicit consent upon account registration and DWCC&apos;s legitimate institutional interest in managing academic and co-curricular records. Specifically, we use your data to:
                                </p>
                                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                                    <li><strong>Verify Enrollment Status</strong> — automatically cross-reference your DWCC Student ID, name, and department against your department&apos;s official semester masterlist prior to activating your account</li>
                                    <li><strong>Authenticate &amp; Secure Access</strong> — create your student portal account, manage role-based dashboard permissions, and prevent unauthorized access</li>
                                    <li><strong>Manage Event Attendance &amp; Evaluations</strong> — record accurate RFID attendance and gate digital certificate access behind required post-event feedback</li>
                                    <li><strong>Issue &amp; Verify Digital Certificates</strong> — generate authentic, verifiable event certificates for current, graduated, or closed accounts</li>
                                </ul>
                            </div>

                            <div className="space-y-1">
                                <p className="font-bold text-gray-900">6. WHO WE SHARE YOUR DATA WITH</p>
                                <p>
                                    DWCC does not sell, rent, or disclose your personal data to external commercial third parties. Access to your data within OmnEvent is strictly role-based and limited to:
                                </p>
                                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                                    <li><strong>Authorized DWCC Academic Departments &amp; Student Affairs Offices</strong> — for semester masterlist matching and institutional event oversight</li>
                                    <li><strong>Authorized Student Organization Officers</strong> — limited strictly to participant lists and attendance records for approved events they manage</li>
                                    <li><strong>Trusted Infrastructure Service Providers</strong> — secure cloud database and storage infrastructure providers (such as Supabase PostgreSQL and Supabase Storage) bound by strict confidentiality and data protection safeguards</li>
                                </ul>
                            </div>

                            <div className="space-y-1">
                                <p className="font-bold text-gray-900">7. HOW LONG WE KEEP YOUR DATA</p>
                                <p>
                                    We retain your personal data only for as long as necessary to fulfill the purposes outlined in this Notice and in accordance with DWCC&apos;s institutional retention policies:
                                </p>
                                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                                    <li><strong>Active Account &amp; Masterlist Verification Data</strong> — retained while you remain an active student at DWCC</li>
                                    <li><strong>Certificate &amp; Attendance Verification Records</strong> — retained for institutional archival and certificate authenticity verification purposes (including via the Verify Certificate feature and read-only certificate access for closed accounts)</li>
                                </ul>
                            </div>

                            <div className="space-y-1">
                                <p className="font-bold text-gray-900">8. HOW WE PROTECT YOUR DATA</p>
                                <p>
                                    We implement appropriate organizational, physical, and technical security measures to protect your personal data against unauthorized access, alteration, disclosure, or destruction, including:
                                </p>
                                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                                    <li>Encrypted data transmission (HTTPS/TLS) and hashed password storage</li>
                                    <li>Role-based access control (RBAC) restricting administrative and masterlist views to authorized personnel</li>
                                    <li>Automated semester masterlist validation to prevent fraudulent account creation</li>
                                </ul>
                            </div>

                            <div className="space-y-1">
                                <p className="font-bold text-gray-900">9. YOUR RIGHTS AS A DATA SUBJECT</p>
                                <p>
                                    Under Section 16 of the Data Privacy Act of 2012 (RA 10173), you are entitled to the following rights:
                                </p>
                                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                                    <li><strong>Right to be Informed</strong> — to know whether personal data pertaining to you is being, or has been, processed</li>
                                    <li><strong>Right to Access</strong> — to request reasonable access to your personal data, attendance logs, and issued certificates</li>
                                    <li><strong>Right to Rectification</strong> — to dispute and have corrected any inaccuracy or error in your student profile or masterlist record</li>
                                    <li><strong>Right to Erasure or Blocking</strong> — to request the suspension, withdrawal, or removal of your personal data under conditions provided by law</li>
                                    <li><strong>Right to Object</strong> — to withhold or withdraw consent to the processing of your personal data (note that withdrawing consent for masterlist verification prevents account activation on OmnEvent)</li>
                                    <li><strong>Right to Damages &amp; File a Complaint</strong> — to be indemnified for damages due to inaccurate, incomplete, or unauthorized data use, and to file a complaint with the DWCC Data Protection Officer or the National Privacy Commission (NPC)</li>
                                </ul>
                            </div>

                            <div className="space-y-1 rounded-xl bg-gray-50 border border-gray-200 p-3">
                                <p className="font-bold text-gray-900">10. CONSENT DECLARATION</p>
                                <p>
                                    By checking the consent box and clicking &ldquo;Verify &amp; Create Account&rdquo;, you confirm that you have read and understood this Privacy Notice and voluntarily give your explicit consent to Divine Word College of Calapan, Inc. to collect, verify against your department&apos;s semester masterlist, and process your personal data through OmnEvent in accordance with the Data Privacy Act of 2012 (RA 10173).
                                </p>
                            </div>
                        </div>

                        <div className="flex justify-end gap-2 border-t border-gray-100 px-6 py-3.5 bg-gray-50 shrink-0">
                            <button
                                type="button"
                                onClick={() => setShowPrivacyModal(false)}
                                className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-600 hover:bg-gray-100"
                            >
                                Close
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setAgreeTerms(true);
                                    setShowPrivacyModal(false);
                                }}
                                className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold"
                            >
                                I Agree
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}