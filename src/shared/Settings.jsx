import { useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Save,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import SidebarLayout from '../shared/SidebarLayout';
import { callProxy } from '../lib/backendProxy';
import { useAuth } from '../context/AuthContext';

const CLOSED_ACCOUNT_CERTIFICATES_ROUTE = '/closed/certificates';

function isClosedAccount(profile) {
  return (
    String(profile?.account_status ?? profile?.status ?? '')
      .trim()
      .toLowerCase() === 'closed'
  );
}

function getInitials(name = '', email = '') {
  const cleanName = String(name || '').trim();
  if (cleanName) {
    const parts = cleanName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return cleanName.slice(0, 2).toUpperCase();
  }
  const cleanEmail = String(email || '').trim();
  return cleanEmail ? cleanEmail.slice(0, 2).toUpperCase() : 'DW';
}

export default function Setting({
  profile: propProfile = null,
  navItems = [],
  portalLabel = 'DWCC PORTAL',
  onProfileUpdated = null,
  onSaveProfile = null,
}) {
  const { profile: authProfile, role: authRole } = useAuth();
  const activeProfile = propProfile || authProfile || null;
  const isClosed = isClosedAccount(activeProfile);
  const currentRole =
    activeProfile?.roles?.role_name || activeProfile?.role || authRole || '';
  const isStudent = String(currentRole).trim().toLowerCase() === 'student';
  const isEmailEditable = !isStudent;

  const [fullname, setFullname] = useState(activeProfile?.fullname || '');
  const [email, setEmail] = useState(activeProfile?.email || '');

  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showOldPassword, setShowOldPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null);

  useEffect(() => {
    setFullname(activeProfile?.fullname || '');
    setEmail(activeProfile?.email || '');
  }, [activeProfile]);

  const userIdValue =
    activeProfile?.dwcc_id_number ||
    activeProfile?.student_number ||
    activeProfile?.user_id ||
    '—';

  const departmentValue =
    activeProfile?.departments?.department_name ||
    activeProfile?.departments?.department_code ||
    activeProfile?.department_name ||
    activeProfile?.department ||
    (String(currentRole).toLowerCase().includes('isso')
      ? 'ISSO / System-Wide'
      : '—');

  const roleValue = currentRole || '—';
  const accountStatusValue = activeProfile?.account_status || 'Active';

  const hasProfileChanges = useMemo(() => {
    const baseName = String(activeProfile?.fullname || '').trim();
    const baseEmail = String(activeProfile?.email || '')
      .trim()
      .toLowerCase();
    const nameChanged = fullname.trim() !== baseName;
    const emailChanged =
      isEmailEditable && email.trim().toLowerCase() !== baseEmail;
    const passwordChanged = Boolean(
      oldPassword || newPassword || confirmPassword
    );
    return nameChanged || emailChanged || passwordChanged;
  }, [
    activeProfile,
    fullname,
    email,
    isEmailEditable,
    oldPassword,
    newPassword,
    confirmPassword,
  ]);

  if (isClosed) {
    return <Navigate to={CLOSED_ACCOUNT_CERTIFICATES_ROUTE} replace />;
  }

  function validateForm() {
    if (!fullname.trim()) {
      return 'Full name is required.';
    }
    if (isEmailEditable && (!email.trim() || !email.includes('@'))) {
      return 'A valid email address is required.';
    }

    const wantsPasswordChange = Boolean(
      oldPassword || newPassword || confirmPassword
    );
    if (wantsPasswordChange) {
      if (!oldPassword) {
        return 'Enter your old password to set a new password.';
      }
      if (newPassword.length < 8) {
        return 'New password must be at least 8 characters long.';
      }
      if (newPassword !== confirmPassword) {
        return 'New Password and New Password Again do not match.';
      }
    }

    return null;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (isClosed) return;
    setStatusMessage(null);

    const validationError = validateForm();
    if (validationError) {
      setStatusMessage({ type: 'error', text: validationError });
      return;
    }

    setIsSaving(true);

    const payload = {
      fullname: fullname.trim(),
      ...(isEmailEditable ? { email: email.trim().toLowerCase() } : {}),
      ...(newPassword ? { password: newPassword, oldPassword } : {}),
    };

    try {
      let updatedProfile = null;

      if (typeof onSaveProfile === 'function') {
        updatedProfile = await onSaveProfile(payload);
      } else {
        const res = await callProxy('updateMyProfile', payload);
        if (res?.error) {
          throw new Error(res.error || 'Failed to update profile settings.');
        }
        updatedProfile = res?.data ?? res ?? null;
      }

      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowOldPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);

      if (updatedProfile && typeof onProfileUpdated === 'function') {
        onProfileUpdated(updatedProfile);
      }

      setStatusMessage({
        type: 'success',
        text: 'Settings saved successfully.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to save settings right now.',
      });
    } finally {
      setIsSaving(false);
    }
  }

  const resolvedPortalLabel =
    currentRole === 'Student'
      ? 'DWCC STUDENT PORTAL'
      : currentRole === 'Department Officer'
        ? 'OFFICER PORTAL'
        : currentRole === 'Department Adviser'
          ? 'DEPARTMENT ADVISER'
          : currentRole === 'Admin Office Personnel'
            ? 'ADMIN OFFICE PORTAL'
            : currentRole === 'ISSO System Admin'
              ? 'ISSO PORTAL'
              : portalLabel;

  const readOnlyInputClass =
    'mt-2 w-full rounded-xl border border-gray-200/80 bg-[#F7FAF8] px-4 py-3 text-xs font-medium text-gray-600 cursor-not-allowed focus:outline-none';

  const editableInputClass =
    'mt-2 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none transition';

  const passwordInputClass =
    'w-full rounded-xl border border-gray-200 bg-white pl-4 pr-10 py-3 text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none transition';

  return (
    <SidebarLayout portalLabel={resolvedPortalLabel} navItems={navItems}>
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-7xl space-y-6 text-gray-900"
        noValidate
      >
        {/* PAGE HEADER */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
              ACCOUNT &amp; SECURITY PREFERENCES
            </p>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
              Account Settings
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Manage your display profile, institutional contact details, and password security.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 rounded-full border border-[#C6DFCF] bg-[#E1EFE6]/70 px-3.5 py-1.5 text-[11px] font-semibold text-[#1D4B2C] self-start sm:self-auto">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>Status: {accountStatusValue}</span>
          </div>
        </div>

        {/* STATUS FEEDBACK BANNER */}
        {statusMessage && (
          <div
            role="status"
            className={`flex items-center gap-2.5 rounded-2xl border px-4 py-3.5 text-xs font-semibold ${
              statusMessage.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-[#C6DFCF] bg-[#F2F7F4] text-[#1D4B2C]'
            }`}
          >
            {statusMessage.type === 'success' && (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#1D4B2C]" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}

        {/* PROFILE SUMMARY BANNER */}
        <div className="w-full rounded-2xl border border-[#DCE8E0] bg-[#F2F7F4] px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="h-12 w-12 rounded-2xl bg-[#1D4B2C] text-white font-bold text-sm flex items-center justify-center shrink-0 shadow-2xs">
              {getInitials(
                fullname || activeProfile?.fullname,
                email || activeProfile?.email
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-bold text-gray-900 truncate">
                  {fullname.trim() || activeProfile?.fullname || 'DWCC User'}
                </p>
                <span className="inline-flex items-center rounded-full bg-[#E1EFE6] border border-[#C6DFCF] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#1D4B2C]">
                  {roleValue}
                </span>
              </div>
              <p className="text-xs text-[#365B43] truncate mt-0.5">
                {email || activeProfile?.email || 'No email assigned'} · ID:{' '}
                <span className="font-mono font-semibold">{userIdValue}</span>
              </p>
            </div>
          </div>

          <div className="text-xs text-[#365B43] sm:text-right shrink-0">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[#1D4B2C]/80">
              Assigned Scope
            </span>
            <span className="font-semibold text-gray-800">{departmentValue}</span>
          </div>
        </div>

        {/* 1. Personal Information */}
        <section className="w-full rounded-2xl border border-gray-200/90 bg-white p-6 sm:p-7 shadow-2xs space-y-6">
          <div className="flex items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
                <UserCheck className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-gray-900">
                  Personal Information
                </h2>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  Institutional ID, department, and role are managed by administration.
                </p>
              </div>
            </div>
          </div>

          {/* Locked Account Metadata: ID, Department, Role */}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            <div>
              <label
                htmlFor="settings-id"
                className="flex items-center justify-between text-xs font-semibold text-gray-800"
              >
                <span>ID</span>
                <Lock className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" />
              </label>
              <input
                id="settings-id"
                type="text"
                value={userIdValue}
                readOnly
                disabled
                className={readOnlyInputClass}
              />
            </div>

            <div>
              <label
                htmlFor="settings-department"
                className="flex items-center justify-between text-xs font-semibold text-gray-800"
              >
                <span>Department</span>
                <Lock className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" />
              </label>
              <input
                id="settings-department"
                type="text"
                value={departmentValue}
                readOnly
                disabled
                className={readOnlyInputClass}
              />
            </div>

            <div>
              <label
                htmlFor="settings-role"
                className="flex items-center justify-between text-xs font-semibold text-gray-800"
              >
                <span>Role</span>
                <Lock className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" />
              </label>
              <input
                id="settings-role"
                type="text"
                value={roleValue}
                readOnly
                disabled
                className={readOnlyInputClass}
              />
            </div>
          </div>

          {/* Personal Fields: Name (editable for all) & Email (non-editable for students) */}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 pt-1">
            <div>
              <label
                htmlFor="settings-name"
                className="block text-xs font-semibold text-gray-800"
              >
                Full Name
              </label>
              <input
                id="settings-name"
                type="text"
                value={fullname}
                onChange={(e) => setFullname(e.target.value)}
                placeholder="Enter your full name"
                className={editableInputClass}
              />
              <p className="mt-1.5 text-[11px] text-gray-400">
                Shown on your profile and generated event records.
              </p>
            </div>

            <div>
              <label
                htmlFor="settings-email"
                className="flex items-center justify-between text-xs font-semibold text-gray-800"
              >
                <span>Email Address</span>
                {isStudent && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-gray-400">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    Locked for students
                  </span>
                )}
              </label>
              <input
                id="settings-email"
                type="email"
                value={email}
                readOnly={isStudent}
                disabled={isStudent}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@dwcc.edu.ph"
                className={isStudent ? readOnlyInputClass : editableInputClass}
              />
              <p className="mt-1.5 text-[11px] text-gray-400">
                {isStudent
                  ? 'Contact ISSO or your department if your DWCC email needs updating.'
                  : 'Used for account notifications and sign-in.'}
              </p>
            </div>
          </div>
        </section>

        {/* 2. Change Password */}
        <section className="w-full rounded-2xl border border-gray-200/90 bg-white p-6 sm:p-7 shadow-2xs space-y-6">
          <div className="flex items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
                <KeyRound className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-gray-900">
                  Change Password
                </h2>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  Leave these fields blank if you only want to update your personal details. Use at least 8 characters.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            <div>
              <label
                htmlFor="settings-old-password"
                className="block text-xs font-semibold text-gray-800"
              >
                Old Password
              </label>
              <div className="relative mt-2">
                <input
                  id="settings-old-password"
                  type={showOldPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                  placeholder="Enter current password"
                  className={passwordInputClass}
                />
                <button
                  type="button"
                  onClick={() => setShowOldPassword((prev) => !prev)}
                  aria-label={
                    showOldPassword ? 'Hide old password' : 'Show old password'
                  }
                  title={
                    showOldPassword ? 'Hide old password' : 'Show old password'
                  }
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                >
                  {showOldPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="settings-new-password"
                className="block text-xs font-semibold text-gray-800"
              >
                New Password
              </label>
              <div className="relative mt-2">
                <input
                  id="settings-new-password"
                  type={showNewPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  className={passwordInputClass}
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((prev) => !prev)}
                  aria-label={
                    showNewPassword ? 'Hide new password' : 'Show new password'
                  }
                  title={
                    showNewPassword ? 'Hide new password' : 'Show new password'
                  }
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                >
                  {showNewPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
              {newPassword && (
                <p
                  className={`mt-1.5 text-[11px] font-medium ${
                    newPassword.length >= 8 ? 'text-[#1D4B2C]' : 'text-amber-700'
                  }`}
                >
                  {newPassword.length >= 8
                    ? 'Length requirement met (8+ characters)'
                    : `${8 - newPassword.length} more character(s) needed`}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="settings-new-password-again"
                className="block text-xs font-semibold text-gray-800"
              >
                New Password Again
              </label>
              <div className="relative mt-2">
                <input
                  id="settings-new-password-again"
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className={passwordInputClass}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  aria-label={
                    showConfirmPassword
                      ? 'Hide new password again'
                      : 'Show new password again'
                  }
                  title={
                    showConfirmPassword
                      ? 'Hide new password again'
                      : 'Show new password again'
                  }
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                >
                  {showConfirmPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
              {confirmPassword && (
                <p
                  className={`mt-1.5 text-[11px] font-medium ${
                    newPassword === confirmPassword
                      ? 'text-[#1D4B2C]'
                      : 'text-rose-600'
                  }`}
                >
                  {newPassword === confirmPassword
                    ? 'Passwords match'
                    : 'Passwords do not match'}
                </p>
              )}
            </div>
          </div>
        </section>

        {/* SAVE ACTION FOOTER */}
        <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <p className="text-[11px] text-gray-400">
            {hasProfileChanges
              ? 'You have unsaved changes.'
              : 'All profile fields are up to date.'}
          </p>

          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1D4B2C] px-6 py-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#153921] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{isSaving ? 'Saving...' : 'Save Changes'}</span>
          </button>
        </div>
      </form>
    </SidebarLayout>
  );
}