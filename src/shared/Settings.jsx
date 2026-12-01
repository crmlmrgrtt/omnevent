import { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import SidebarLayout from '../shared/SidebarLayout';
import { callProxy } from '../lib/backendProxy';
import { useAuth } from '../context/AuthContext';

export default function Setting({
  profile: propProfile = null,
  navItems = [],
  portalLabel = 'DWCC PORTAL',
  onProfileUpdated = null,
  onSaveProfile = null,
}) {
  const { profile: authProfile, role: authRole } = useAuth();
  const activeProfile = propProfile || authProfile || null;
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
    setStatusMessage(null);

    const validationError = validateForm();
    if (validationError) {
      setStatusMessage({ type: 'error', text: validationError });
      return;
    }

    setIsSaving(true);

    // Students can update Name and optional Password; Email is locked for students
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
      : currentRole === 'ISSO System Admin'
      ? 'ISSO PORTAL'
      : portalLabel;

  const readOnlyInputClass =
    'mt-2 w-full rounded-xl border border-gray-200/80 bg-[#F7FAF8] px-3.5 py-2.5 text-xs text-gray-600 cursor-not-allowed focus:outline-none';

  const editableInputClass =
    'mt-2 w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-xs text-gray-900 placeholder:text-gray-400 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none';

  const passwordInputClass =
    'w-full rounded-xl border border-gray-200 bg-white pl-3.5 pr-9 py-2.5 text-xs text-gray-900 placeholder:text-gray-400 focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15 focus:outline-none';

  return (
    <SidebarLayout portalLabel={resolvedPortalLabel} navItems={navItems}>
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-5xl space-y-5 text-gray-900"
        noValidate
      >
        {statusMessage && (
          <div
            role="status"
            className={`rounded-2xl border px-4 py-3 text-xs font-semibold ${
              statusMessage.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-emerald-200 bg-[#F2F7F4] text-[#1D4B2C]'
            }`}
          >
            {statusMessage.text}
          </div>
        )}

        {/* 1. Personal Information */}
        <section className="w-300 rounded-2xl border border-gray-200/80 bg-white p-6 shadow-xs">
          <h2 className="text-sm font-bold text-gray-900">
            Personal Information
          </h2>

          {/* Locked Account Metadata: ID, Department, Role */}
          <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-3">
            <div>
              <label
                htmlFor="settings-id"
                className="block text-xs font-semibold text-gray-800"
              >
                ID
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
                className="block text-xs font-semibold text-gray-800"
              >
                Department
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
                className="block text-xs font-semibold text-gray-800"
              >
                Role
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
          <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2">
            <div>
              <label
                htmlFor="settings-name"
                className="block text-xs font-semibold text-gray-800"
              >
                Name
              </label>
              <input
                id="settings-name"
                type="text"
                value={fullname}
                onChange={(e) => setFullname(e.target.value)}
                placeholder="Enter your full name"
                className={editableInputClass}
              />
            </div>

            <div>
              <label
                htmlFor="settings-email"
                className="block text-xs font-semibold text-gray-800"
              >
                Email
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
            </div>
          </div>
        </section>

        {/* 2. Change Password */}
        <section className="w-300 rounded-2xl border border-gray-200/80 bg-white p-6 shadow-xs">
          <h2 className="text-sm font-bold text-gray-900">Change Password</h2>

          <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-3">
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
                  placeholder="Enter your password"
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
                  placeholder="Enter your password"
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
                  placeholder="Enter your password"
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
            </div>
          </div>
        </section>

        <div className="w-300 flex justify-end">
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex items-center justify-center rounded-xl bg-[#1D4B2C] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#153921] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
          >
            {isSaving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </SidebarLayout>
  );
}