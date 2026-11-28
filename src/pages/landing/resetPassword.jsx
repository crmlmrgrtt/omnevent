import { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Lock, Eye, EyeOff, CheckCircle2, AlertCircle, ArrowLeft } from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';

const PASSWORD_REGEX = /^(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

function extractRecoveryParams(searchStr = '', hashStr = '') {
    const hashClean = hashStr.startsWith('#') ? hashStr.slice(1) : hashStr;
    const searchParams = new URLSearchParams(searchStr);
    const hashParams = new URLSearchParams(hashClean);

    const accessToken =
        hashParams.get('access_token') || searchParams.get('access_token') || '';
    const refreshToken =
        hashParams.get('refresh_token') || searchParams.get('refresh_token') || '';
    const code = searchParams.get('code') || hashParams.get('code') || '';
    const type = hashParams.get('type') || searchParams.get('type') || '';
    const errorDesc =
        hashParams.get('error_description') ||
        searchParams.get('error_description') ||
        '';

    return { accessToken, refreshToken, code, type, errorDesc };
}

export default function ResetPassword() {
    const navigate = useNavigate();
    const location = useLocation();

    const [recoveryParams, setRecoveryParams] = useState({
        accessToken: '',
        refreshToken: '',
        code: '',
        type: '',
        errorDesc: '',
    });
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [showConfirm, setShowConfirm] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');
    const [successMsg, setSuccessMsg] = useState('');

    useEffect(() => {
        const parsed = extractRecoveryParams(location.search, location.hash);
        setRecoveryParams(parsed);

        if (parsed.errorDesc) {
            setErrorMsg(decodeURIComponent(parsed.errorDesc));
        }
    }, [location.search, location.hash]);

    const hasValidToken = Boolean(recoveryParams.accessToken || recoveryParams.code);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setErrorMsg('');
        setSuccessMsg('');

        if (!hasValidToken) {
            setErrorMsg(
                'Missing or expired recovery link. Please open the link from your email or request a new reset link.'
            );
            return;
        }

        if (!newPassword || !confirmPassword) {
            setErrorMsg('Please enter and confirm your new password.');
            return;
        }

        if (!PASSWORD_REGEX.test(newPassword)) {
            setErrorMsg(
                'Password must be at least 8 characters long and include at least one number and one special character.'
            );
            return;
        }

        if (newPassword !== confirmPassword) {
            setErrorMsg('New password and confirmation do not match.');
            return;
        }

        setSubmitting(true);

        try {
            await callProxy('resetPassword', {
                password: newPassword,
                accessToken: recoveryParams.accessToken || undefined,
                refreshToken: recoveryParams.refreshToken || undefined,
                code: recoveryParams.code || undefined,
            });

            setSuccessMsg('Your password has been updated successfully. Redirecting to sign in...');
            setNewPassword('');
            setConfirmPassword('');

            setTimeout(() => {
                navigate('/login', { replace: true });
            }, 1800);
        } catch (err) {
            setErrorMsg(
                err?.message ||
                'Unable to update password. Your reset link may have expired—please request a new one.'
            );
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center bg-[#f4f7f4] px-4 py-10">
            <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-gray-200 p-6 sm:p-8">
                <div className="mb-6">
                    <button
                        type="button"
                        onClick={() => navigate('/login')}
                        className="inline-flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-900 mb-4"
                    >
                        <ArrowLeft className="w-4 h-4" />
                        Back to Sign In
                    </button>

                    <h1 className="text-2xl font-bold text-gray-900">Set or Reset Password</h1>
                    <p className="text-sm text-gray-600 mt-1">
                        OmnEvent — Divine Word College of Calapan, Inc.
                    </p>
                </div>

                {!hasValidToken && !successMsg ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 space-y-2">
                        <div className="flex items-center gap-2 font-semibold">
                            <AlertCircle className="w-4 h-4 shrink-0" />
                            <span>Invalid or Missing Reset Link</span>
                        </div>
                        <p>
                            Open the most recent password link sent to your email, or return to the sign-in page
                            and click <strong>Forgot password?</strong> to request a new one.
                        </p>
                    </div>
                ) : null}

                {errorMsg ? (
                    <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700 flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                        <span>{errorMsg}</span>
                    </div>
                ) : null}

                {successMsg ? (
                    <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-800 flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                        <span>{successMsg}</span>
                    </div>
                ) : null}

                {hasValidToken && !successMsg ? (
                    <form onSubmit={handleSubmit} className="mt-4 space-y-4">
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1">
                                New Password
                            </label>
                            <div className="relative">
                                <Lock className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                <input
                                    type={showPassword ? 'text' : 'password'}
                                    value={newPassword}
                                    onChange={(e) => setNewPassword(e.target.value)}
                                    placeholder="Enter new password"
                                    autoComplete="new-password"
                                    className="w-full pl-9 pr-10 py-2.5 text-sm border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-700"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPassword((prev) => !prev)}
                                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                                    className="text-gray-500 hover:text-gray-800 absolute right-3 top-1/2 -translate-y-1/2"
                                >
                                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                </button>
                            </div>
                            <p className="text-xs text-gray-500 mt-1.5">
                                Must be at least 8 characters, including at least one number and one special character.
                            </p>
                        </div>

                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1">
                                Confirm New Password
                            </label>
                            <div className="relative">
                                <Lock className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                <input
                                    type={showConfirm ? 'text' : 'password'}
                                    value={confirmPassword}
                                    onChange={(e) => setConfirmPassword(e.target.value)}
                                    placeholder="Re-enter new password"
                                    autoComplete="new-password"
                                    className="w-full pl-9 pr-10 py-2.5 text-sm border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-700"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowConfirm((prev) => !prev)}
                                    aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                                    className="text-gray-500 hover:text-gray-800 absolute right-3 top-1/2 -translate-y-1/2"
                                >
                                    {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                </button>
                            </div>
                        </div>

                        <button
                            type="submit"
                            disabled={submitting}
                            className="w-full py-2.5 px-4 rounded-xl bg-[#0A400C] hover:bg-[#083209] disabled:opacity-60 text-white text-sm font-semibold transition"
                        >
                            {submitting ? 'Updating Password...' : 'Save New Password'}
                        </button>
                    </form>
                ) : null}
            </div>
        </div>
    );
}