import React, { useState, useEffect, useRef } from 'react';

export default function OmnEventPortal() {
  // Navigation & View States ('signin' | 'signup' | 'verify' | 'dashboard')
  const [currentView, setCurrentView] = useState('signin');
  
  // Sign In Form States
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Sign Up Form States
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupId, setSignupId] = useState('');
  const [signupRole, setSignupRole] = useState('student');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupConfirm, setSignupConfirm] = useState('');
  const [signupError, setSignupError] = useState('');

  // Certificate Verification States
  const [certCode, setCertCode] = useState('');
  const [certResult, setCertResult] = useState(null);

  // Password Visibility Toggles
  const [showPassword, setShowPassword] = useState(false);
  const [showSignupPass, setShowSignupPass] = useState(false);
  const [showSignupConfirmPass, setShowSignupConfirmPass] = useState(false);

  // Toast Notification State
  const [toast, setToast] = useState(null);

  const triggerToast = (title, message, type = 'info') => {
    setToast({ title, message, type });
    setTimeout(() => setToast(null), 4000);
  };

  const isValidDwccEmail = (mail) => /^[^\s@]+@dwcc\.edu\.ph$/i.test(mail.trim());

  // Handle Supabase-integrated Sign In submission
  const handleLogin = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSubmitting(true);

    if (!isValidDwccEmail(email)) {
      setErrorMsg('Please enter a valid @dwcc.edu.ph institutional email.');
      setSubmitting(false);
      return;
    }

    // Simulated Supabase integration hook point:
    // const { error } = await supabase.auth.signInWithPassword({ email, password });
    setTimeout(() => {
      setSubmitting(false);
      if (password.length < 6) {
        setErrorMsg('Invalid password. Must be at least 6 characters.');
        triggerToast('Sign In Failed', 'Please check your credentials.', 'error');
      } else {
        triggerToast('Welcome Back!', 'Signed in to OmnEvent DWCC successfully.', 'success');
        setCurrentView('dashboard');
      }
    }, 800);
  };

  // Handle Sign Up submission
  const handleSignUp = async (e) => {
    e.preventDefault();
    setSignupError('');

    if (!signupName.trim()) {
      setSignupError('Full name is required.');
      return;
    }
    if (!isValidDwccEmail(signupEmail)) {
      setSignupError('Registration requires an official @dwcc.edu.ph email address.');
      return;
    }
    if (!signupId.trim()) {
      setSignupError('Student or Employee ID is required.');
      return;
    }
    if (signupPassword.length < 8) {
      setSignupError('Password must be at least 8 characters long.');
      return;
    }
    if (signupPassword !== signupConfirm) {
      setSignupError('Passwords do not match.');
      return;
    }

    triggerToast('Account Created', `Welcome to OmnEvent DWCC, ${signupName}!`, 'success');
    setCurrentView('dashboard');
  };

  // Handle Certificate Verification
  const handleVerify = (e) => {
    e.preventDefault();
    const code = certCode.trim().toUpperCase();
    
    const db = {
      'DWCC-2026-8841': {
        recipient: 'Juan Dela Cruz',
        program: 'BS Information Technology (SIT)',
        event: 'DWCC Annual Innovation & Computing Congress 2026',
        role: 'Participant',
        issuer: 'School of Information Technology — DWCC',
        dateIssued: 'October 28, 2026'
      },
      'DWCC-2026-1024': {
        recipient: 'Maria Clara Santos',
        program: 'BS Accountancy',
        event: 'Campus Leadership & Governance Summit',
        role: 'Resource Speaker',
        issuer: 'Office of Student Affairs — DWCC',
        dateIssued: 'November 05, 2026'
      }
    };

    if (db[code]) {
      setCertResult({ found: true, code, data: db[code] });
      triggerToast('Certificate Verified', 'Authentic DWCC credential confirmed.', 'success');
    } else {
      setCertResult({ found: false, code });
      triggerToast('Not Found', 'No matching certificate found in registry.', 'error');
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-3 sm:p-6 lg:p-10 bg-[#F3F7F4] font-sans antialiased selection:bg-[#0A400C]/20 selection:text-[#0A400C]">
      
      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-5 right-5 z-50 flex items-start gap-3 p-4 rounded-xl bg-white border border-[#C6DFCD] shadow-[0_12px_30px_-6px_rgba(10,64,12,0.18)] max-w-sm animate-bounce">
          <div className={`w-2.5 h-2.5 rounded-full mt-1 shrink-0 ${toast.type === 'success' ? 'bg-emerald-500' : toast.type === 'error' ? 'bg-rose-500' : 'bg-[#0A400C]'}`} />
          <div>
            <p className="text-xs font-bold text-[#0A260C]">{toast.title}</p>
            <p className="text-xs text-[#4A5D4E] mt-0.5">{toast.message}</p>
          </div>
        </div>
      )}

      {/* Main Split-Screen Container */}
      <main className="w-full max-w-[1140px] min-h-[660px] bg-white rounded-3xl border border-[#DCE6DF] shadow-[0_24px_60px_-15px_rgba(10,64,12,0.12)] overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        
        {/* LEFT PANEL: Deep Forest Green (#0A400C) Branding Showcase */}
        <section className="lg:col-span-6 p-8 sm:p-12 lg:p-14 flex flex-col justify-between relative overflow-hidden text-white" style={{ background: 'radial-gradient(circle at 16% 14%, rgba(34, 197, 94, 0.24) 0%, rgba(10, 64, 12, 0.82) 38%, #051206 100%), linear-gradient(145deg, #0A400C 0%, #072909 52%, #041405 100%)' }}>
          
          {/* Ambient Glows */}
          <div className="absolute -top-24 -left-24 w-96 h-96 bg-emerald-500/20 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute -bottom-24 -right-24 w-96 h-96 bg-[#0A400C]/40 rounded-full blur-3xl pointer-events-none" />

          {/* Top Tag */}
          <div className="relative z-10">
            <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full text-xs font-medium bg-[#0A400C]/80 text-emerald-200 border border-emerald-400/20 backdrop-blur-md">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Divine Word College of Calapan
            </span>
          </div>

          {/* Centerpiece Logo & Title */}
          <div className="relative z-10 my-auto py-8 flex flex-col items-center text-center">
            <div className="mb-6 p-4 rounded-2xl bg-[#0A400C]/70 border border-emerald-400/20 shadow-xl backdrop-blur-sm">
              <svg className="w-12 h-12 text-emerald-300" viewBox="0 0 64 64" fill="none">
                <path d="M30 8L12 18.5V24.5L30 14V8Z" fill="currentColor" fillOpacity="0.8"/>
                <path d="M34 8L52 18.5V24.5L34 14V8Z" fill="currentColor"/>
                <path d="M12 28.5V45.5L26 53.6V47.6L17 42.3V31.4L12 28.5Z" fill="currentColor" fillOpacity="0.7"/>
                <path d="M52 28.5V45.5L38 53.6V47.6L47 42.3V31.4L52 28.5Z" fill="currentColor" fillOpacity="0.9"/>
              </svg>
            </div>

            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight mb-2">
              OmnEvent DWCC
            </h1>
            <p className="text-base font-medium text-emerald-100/90 mb-3">
              Centralized Campus Event &amp; Certificate Portal
            </p>
            <p className="text-sm text-emerald-100/70 max-w-sm leading-relaxed">
              Access events, manage registrations, and verify campus certificates all in one place.
            </p>
          </div>

          {/* Bottom Footer Feature Pill */}
          <div className="relative z-10 hidden sm:flex items-center justify-center gap-6 pt-4 border-t border-emerald-400/10 text-xs text-emerald-100/75">
            <span>✓ Verified Digital Credentials</span>
            <span>•</span>
            <span>✓ Unified Campus Events</span>
          </div>
        </section>

        {/* RIGHT PANEL: Light Mode Interactive Forms */}
        <section className="lg:col-span-6 bg-gradient-to-b from-white to-[#FAFDFB] p-7 sm:p-12 lg:p-14 flex flex-col justify-center relative">
          <div className="w-full max-w-[400px] mx-auto">

            {/* ================= SIGN IN VIEW ================= */}
            {currentView === 'signin' && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-2xl sm:text-[28px] font-bold text-[#0A260C] tracking-tight">Welcome Back</h2>
                  <p className="text-sm text-[#4A5D4E] mt-1">Sign in to access your DWCC account</p>
                </div>

                {errorMsg && (
                  <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs border border-rose-200">
                    {errorMsg}
                  </div>
                )}

                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#1B381E] mb-1.5">DWCC Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="student.sit@dwcc.edu.ph"
                      className="w-full px-4 py-3 rounded-xl bg-[#F6F9F7] border border-[#D0DDD4] text-sm text-[#0F2411] placeholder-[#7B8F80] focus:bg-white focus:outline-none focus:border-[#0A400C] focus:ring-4 focus:ring-[#15803D]/15 transition-all"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between mb-1.5">
                      <label className="text-xs font-semibold text-[#1B381E]">Password</label>
                      <button type="button" onClick={() => triggerToast('Password Recovery', 'Reset link sent to email.', 'info')} className="text-xs text-[#0A400C] hover:underline">
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full px-4 py-3 pr-10 rounded-xl bg-[#F6F9F7] border border-[#D0DDD4] text-sm text-[#0F2411] placeholder-[#7B8F80] focus:bg-white focus:outline-none focus:border-[#0A400C] focus:ring-4 focus:ring-[#15803D]/15 transition-all"
                      />
                      <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs text-[#5C7060]">
                        {showPassword ? 'Hide' : 'Show'}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-[#0A400C] to-[#145A18] hover:from-[#0D5210] hover:to-[#186B1D] text-white font-semibold text-sm shadow-[0_8px_20px_-4px_rgba(10,64,12,0.35)] transition-all disabled:opacity-50"
                  >
                    {submitting ? 'Signing in...' : 'Sign In'}
                  </button>
                </form>

                <div className="text-center pt-2">
                  <p className="text-sm text-[#4A5D4E]">
                    Don't have an account?{' '}
                    <button type="button" onClick={() => setCurrentView('signup')} className="text-[#0A400C] font-semibold hover:underline">
                      Sign up
                    </button>
                  </p>
                </div>

                <div className="pt-3 border-t border-[#E2ECE5]">
                  <button
                    type="button"
                    onClick={() => setCurrentView('verify')}
                    className="w-full p-3 rounded-xl bg-[#F1F8F3] hover:bg-[#E5F3E9] border border-[#C6DFCD] flex items-center justify-between text-left transition-all"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-[#0A400C] flex items-center justify-center text-white text-xs">✓</div>
                      <div>
                        <p className="text-xs font-bold text-[#0A260C]">Verify an Issued Certificate</p>
                        <p className="text-[11px] text-[#4A5D4E]">Check authenticity instantly</p>
                      </div>
                    </div>
                    <span className="text-[#0A400C] font-bold">&rarr;</span>
                  </button>
                </div>
              </div>
            )}

            {/* ================= SIGN UP VIEW ================= */}
            {currentView === 'signup' && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-2xl font-bold text-[#0A260C] tracking-tight">Create an Account</h2>
                  <p className="text-sm text-[#4A5D4E] mt-0.5">Register with official DWCC credentials</p>
                </div>

                {signupError && (
                  <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs border border-rose-200">
                    {signupError}
                  </div>
                )}

                <form onSubmit={handleSignUp} className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#1B381E] mb-1">Full Name</label>
                    <input
                      type="text"
                      required
                      value={signupName}
                      onChange={(e) => setSignupName(e.target.value)}
                      placeholder="Juan Dela Cruz"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F9F7] border border-[#D0DDD4] text-sm text-[#0F2411] focus:bg-white focus:outline-none focus:border-[#0A400C]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#1B381E] mb-1">DWCC Email</label>
                    <input
                      type="email"
                      required
                      value={signupEmail}
                      onChange={(e) => setSignupEmail(e.target.value)}
                      placeholder="student.sit@dwcc.edu.ph"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F9F7] border border-[#D0DDD4] text-sm text-[#0F2411] focus:bg-white focus:outline-none focus:border-[#0A400C]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-semibold text-[#1B381E] mb-1">Role</label>
                      <select
                        value={signupRole}
                        onChange={(e) => setSignupRole(e.target.value)}
                        className="w-full px-3 py-2.5 rounded-xl bg-[#F6F9F7] border border-[#D0DDD4] text-sm text-[#0F2411] focus:bg-white focus:outline-none focus:border-[#0A400C]"
                      >
                        <option value="student">Student</option>
                        <option value="faculty">Faculty</option>
                        <option value="organizer">Officer</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#1B381E] mb-1">ID Number</label>
                      <input
                        type="text"
                        required
                        value={signupId}
                        onChange={(e) => setSignupId(e.target.value)}
                        placeholder="2023-00412"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F9F7] border border-[#D0DDD4] text-sm text-[#0F2411] focus:bg-white focus:outline-none focus:border-[#0A400C]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#1B381E] mb-1">Password</label>
                    <input
                      type="password"
                      required
                      value={signupPassword}
                      onChange={(e) => setSignupPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F9F7] border border-[#D0DDD4] text-sm text-[#0F2411] focus:bg-white focus:outline-none focus:border-[#0A400C]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#1B381E] mb-1">Confirm Password</label>
                    <input
                      type="password"
                      required
                      value={signupConfirm}
                      onChange={(e) => setSignupConfirm(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F9F7] border border-[#D0DDD4] text-sm text-[#0F2411] focus:bg-white focus:outline-none focus:border-[#0A400C]"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#0A400C] to-[#145A18] hover:from-[#0D5210] hover:to-[#186B1D] text-white font-semibold text-sm shadow-md transition-all mt-2"
                  >
                    Create Account
                  </button>
                </form>

                <div className="text-center pt-2">
                  <p className="text-sm text-[#4A5D4E]">
                    Already have an account?{' '}
                    <button type="button" onClick={() => setCurrentView('signin')} className="text-[#0A400C] font-semibold hover:underline">
                      Sign in
                    </button>
                  </p>
                </div>
              </div>
            )}

            {/* ================= CERTIFICATE VERIFY VIEW ================= */}
            {currentView === 'verify' && (
              <div className="space-y-5">
                <button
                  type="button"
                  onClick={() => setCurrentView('signin')}
                  className="px-3 py-1.5 rounded-lg bg-[#F6F9F7] border border-[#D0DDD4] text-xs font-semibold text-[#1B381E] hover:bg-[#EAF2EC] transition-all"
                >
                  &larr; Back to Sign In
                </button>

                <div>
                  <h2 className="text-2xl font-bold text-[#0A260C] tracking-tight">Verify DWCC Certificate</h2>
                  <p className="text-sm text-[#4A5D4E] mt-1">Enter the unique serial code printed on the e-certificate.</p>
                </div>

                <form onSubmit={handleVerify} className="space-y-4">
                  <div>
                    <div className="flex justify-between mb-1">
                      <label className="text-xs font-semibold text-[#1B381E]">Serial Code</label>
                      <button
                        type="button"
                        onClick={() => setCertCode('DWCC-2026-8841')}
                        className="text-xs text-[#0A400C] font-semibold hover:underline"
                      >
                        Try sample (DWCC-2026-8841)
                      </button>
                    </div>
                    <input
                      type="text"
                      required
                      value={certCode}
                      onChange={(e) => setCertCode(e.target.value)}
                      placeholder="e.g. DWCC-2026-8841"
                      className="w-full px-4 py-3 rounded-xl bg-[#F6F9F7] border border-[#D0DDD4] text-sm font-mono uppercase text-[#0F2411] focus:bg-white focus:outline-none focus:border-[#0A400C]"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-[#0A400C] to-[#145A18] text-white font-semibold text-sm shadow-md transition-all"
                  >
                    Verify Certificate
                  </button>
                </form>

                {certResult && (
                  <div className={`p-4 rounded-xl border ${certResult.found ? 'bg-[#ECFDF3] border-[#A7F3D0] text-[#065F46]' : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'}`}>
                    {certResult.found ? (
                      <div className="space-y-1.5 text-xs">
                        <p className="font-bold text-emerald-800">✓ VERIFIED OFFICIAL CERTIFICATE ({certResult.code})</p>
                        <p>Recipient: <strong>{certResult.data.recipient}</strong></p>
                        <p>Program: {certResult.data.program}</p>
                        <p>Event: {certResult.data.event}</p>
                        <p>Issued by: {certResult.data.issuer}</p>
                      </div>
                    ) : (
                      <p className="text-xs">No matching record found for <strong className="font-mono">{certResult.code}</strong>.</p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* ================= DASHBOARD PREVIEW VIEW ================= */}
            {currentView === 'dashboard' && (
              <div className="space-y-4">
                <div className="p-5 rounded-2xl bg-[#F6F9F7] border border-[#DCE6DF] space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-[#ECFDF3] text-[#065F46] border border-[#A7F3D0]">
                      Active Session
                    </span>
                    <button onClick={() => setCurrentView('signin')} className="text-xs text-rose-600 font-semibold hover:underline">
                      Sign Out
                    </button>
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-[#0A260C]">{signupName || 'DWCC Member'}</h3>
                    <p className="text-xs text-[#0A400C] font-mono">{signupEmail || email || 'student.sit@dwcc.edu.ph'}</p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl bg-white border border-[#DCE6DF]">
                      <p className="text-xs text-[#4A5D4E]">Registered Events</p>
                      <p className="text-xl font-bold text-[#0A260C]">3</p>
                    </div>
                    <div className="p-3 rounded-xl bg-white border border-[#DCE6DF]">
                      <p className="text-xs text-[#4A5D4E]">Certificates</p>
                      <p className="text-xl font-bold text-[#0A400C]">2</p>
                    </div>
                  </div>
                </div>
              </div>
            )}

          </div>
        </section>

      </main>
    </div>
  );
}