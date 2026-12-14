import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CreditCard,
  CheckCircle2,
  AlertCircle,
  Search,
  RefreshCw,
  UserCheck,
  ArrowLeft,
  ShieldCheck,
  Info,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

function getStudentDisplayName(student) {
  if (!student) return '';
  if (student.fullname) return String(student.fullname).trim();
  if (student.full_name) return String(student.full_name).trim();
  return [student.first_name, student.middle_name, student.last_name]
    .filter(Boolean)
    .join(' ')
    .trim();
}

export default function RfidRegistration() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const rfidInputRef = useRef(null);
  const dwccIdInputRef = useRef(null);

  const [rfidUid, setRfidUid] = useState('');
  const [dwccIdNumber, setDwccIdNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState(null);
  const [pendingOverwrite, setPendingOverwrite] = useState(null);

  const [students, setStudents] = useState([]);
  const [loadingDirectory, setLoadingDirectory] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'registered' | 'unregistered'

  const departmentName =
    profile?.departments?.department_name || 'Department Workspace';
  const departmentCode =
    profile?.departments?.department_code || 'DEPT';

  const fetchStudentDirectory = useCallback(async () => {
    if (!profile?.department_id) {
      setLoadingDirectory(false);
      return;
    }
    setLoadingDirectory(true);
    try {
      const rawRes = await callProxy('getDepartmentRfidDirectory', {
        departmentId: profile.department_id,
        department_id: profile.department_id,
      });
      const res = rawRes?.data || rawRes || {};
      const list = Array.isArray(res?.students) ? res.students : [];
      setStudents(list);
    } catch (err) {
      setBanner({
        type: 'error',
        text: `Failed to load student directory: ${err?.message || 'Unknown error'}`,
      });
    } finally {
      setLoadingDirectory(false);
    }
  }, [profile?.department_id]);

  useEffect(() => {
    fetchStudentDirectory();
  }, [fetchStudentDirectory]);

  // Auto-focus the RFID scanner input on mount
  useEffect(() => {
    rfidInputRef.current?.focus();
  }, []);

  // USB RFID readers act as a keyboard wedge and emit Enter after scanning
  const handleRfidKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (rfidUid.trim()) {
        dwccIdInputRef.current?.focus();
      }
    }
  };

  const submitRfidBinding = async (overwrite = false) => {
    const cleanRfid = rfidUid.trim();
    const cleanDwccId = dwccIdNumber.trim();

    if (!cleanRfid) {
      setBanner({
        type: 'error',
        text: 'Tap or enter an RFID tag UID first before binding.',
      });
      rfidInputRef.current?.focus();
      return;
    }

    if (!cleanDwccId) {
      setBanner({
        type: 'error',
        text: 'Enter the student’s DWCC ID Number to link the scanned RFID card.',
      });
      dwccIdInputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setBanner(null);

    try {
      const rawRes = await callProxy('registerStudentRfid', {
        departmentId: profile?.department_id,
        department_id: profile?.department_id,
        rfid_tag_uid: cleanRfid,
        dwcc_id_number: cleanDwccId,
        overwrite,
      });
      const res = rawRes?.data || rawRes || {};

      if (res?.requiresConfirmation) {
        setPendingOverwrite({
          student: res.student,
          existingRfid: res.existingRfid,
          newRfid: cleanRfid,
        });
        return;
      }

      const boundStudent = res?.student;
      const boundName =
        getStudentDisplayName(boundStudent) || cleanDwccId;

      setPendingOverwrite(null);
      setRfidUid('');
      setDwccIdNumber('');
      setBanner({
        type: 'success',
        text: `RFID (${cleanRfid}) successfully bound to ${boundName} (${
          boundStudent?.dwcc_id_number || cleanDwccId
        }).`,
      });

      await fetchStudentDirectory();
      setTimeout(() => rfidInputRef.current?.focus(), 50);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err?.message || 'Failed to register student RFID.',
      });
      setTimeout(() => rfidInputRef.current?.focus(), 50);
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    submitRfidBinding(false);
  };

  const registeredCount = useMemo(
    () => students.filter((s) => Boolean(s.rfid_tag_uid)).length,
    [students]
  );

  const unregisteredCount = useMemo(
    () => students.length - registeredCount,
    [students.length, registeredCount]
  );

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return students.filter((s) => {
      if (statusFilter === 'registered' && !s.rfid_tag_uid) return false;
      if (statusFilter === 'unregistered' && s.rfid_tag_uid) return false;

      if (!q) return true;
      const fullName = getStudentDisplayName(s);
      const haystack = [
        s.dwcc_id_number,
        fullName,
        s.email,
        s.rfid_tag_uid,
        s.course_and_year,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [students, searchQuery, statusFilter]);

  const headerCenterContent = (
    <div className="flex items-center gap-4 rounded-xl border border-[#DCE8E0] bg-[#F7FAF8] px-3.5 py-1.5">
      <div>
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 leading-none">
          Department Scope
        </p>
        <p className="text-xs font-bold text-gray-900 mt-1">
          {departmentCode} · Student RFID Registry
        </p>
      </div>
    </div>
  );

  return (
    <SidebarLayout
      portalLabel="OFFICER PORTAL"
      navItems={OFFICER_NAV_ITEMS}
      headerCenter={headerCenterContent}
      footerTagline="DWCC · Campus management"
    >
      <div className="space-y-6">
        {/* PAGE HEADER */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 rounded-2xl border border-[#DCE8E0] bg-gradient-to-r from-[#F7FAF8] via-white to-white p-5 sm:p-6 shadow-2xs">
          <div>
            <div className="inline-flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#1D4B2C]" />
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#1D4B2C]">
                {departmentName}
              </p>
            </div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
              Student RFID Registration
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Scan a student’s RFID card and enter their DWCC ID number to automatically link their card for {departmentName} event check-ins.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/officers/masterlist')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#1D4B2C] text-gray-700 hover:text-[#1D4B2C] text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-gray-500" />
              <span>Back to Masterlist</span>
            </button>

            <div className="inline-flex items-center gap-3 px-4 py-2 rounded-xl bg-[#F2F7F4] border border-[#DCE8E0]">
              <div className="w-7 h-7 rounded-lg bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs font-bold text-[#1D4B2C] leading-tight tabular-nums">
                  {loadingDirectory
                    ? 'Loading registry...'
                    : `${registeredCount.toLocaleString()} of ${students.length.toLocaleString()} cards linked`}
                </p>
                <p className="text-[11px] text-[#1D4B2C]/80 mt-0.5 tabular-nums">
                  {registeredCount} registered · {unregisteredCount} unregistered
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 1: TWO-STEP RFID SCAN & DWCC ID BINDING CARD */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex items-start justify-between gap-4 pb-4 border-b border-gray-100">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Scan &amp; Assign RFID Card
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Keep the cursor in <span className="font-semibold text-gray-700">Step 1</span> when tapping a physical RFID card. Focus automatically advances to <span className="font-semibold text-gray-700">Step 2</span> so you can enter the DWCC ID Number and press <span className="font-semibold text-gray-700">Enter</span>.
              </p>
            </div>
            <div className="w-8 h-8 rounded-lg bg-[#F2F7F4] border border-[#DCE8E0] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <CreditCard className="w-4 h-4" />
            </div>
          </div>

          {banner && (
            <div
              className={`p-3.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 ${
                banner.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-[#F2F7F4] border-[#C6DFCF] text-[#1D4B2C]'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {banner.type === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                )}
                <span>{banner.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setBanner(null)}
                className="text-[11px] font-bold underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {pendingOverwrite && (
            <div className="p-4 rounded-xl border border-[#F1E1BE] bg-[#FBF4E4] text-xs text-[#8A5D10] space-y-3">
              <p className="font-medium">
                <strong className="font-bold">
                  {getStudentDisplayName(pendingOverwrite.student)} (
                  {pendingOverwrite.student.dwcc_id_number})
                </strong>{' '}
                already has an assigned RFID tag (
                <span className="font-mono font-semibold">
                  {pendingOverwrite.existingRfid}
                </span>
                ). Do you want to replace it with{' '}
                <span className="font-mono font-bold">
                  {pendingOverwrite.newRfid}
                </span>
                ?
              </p>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => submitRfidBinding(true)}
                  className="px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  Replace Existing RFID
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setPendingOverwrite(null);
                    rfidInputRef.current?.focus();
                  }}
                  className="px-4 py-2 rounded-xl border border-amber-300 bg-white hover:bg-amber-100/60 text-amber-900 font-semibold transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <form
            onSubmit={handleFormSubmit}
            className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
          >
            <div className="md:col-span-5">
              <label
                htmlFor="rfid-scan-input"
                className="block text-[11px] font-semibold text-gray-700 mb-1.5"
              >
                Step 1 · Scan RFID Card UID
              </label>
              <div className="relative">
                <CreditCard className="w-4 h-4 text-[#1D4B2C] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="rfid-scan-input"
                  ref={rfidInputRef}
                  type="text"
                  autoFocus
                  value={rfidUid}
                  onChange={(e) => setRfidUid(e.target.value)}
                  onKeyDown={handleRfidKeyDown}
                  placeholder="Tap RFID card on scanner..."
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border-2 border-[#1D4B2C]/75 bg-[#FAFDFB] focus:bg-white font-mono text-xs font-semibold text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                />
              </div>
            </div>

            <div className="md:col-span-4">
              <label
                htmlFor="dwcc-id-input"
                className="block text-[11px] font-semibold text-gray-700 mb-1.5"
              >
                Step 2 · Student DWCC ID Number
              </label>
              <input
                id="dwcc-id-input"
                ref={dwccIdInputRef}
                type="text"
                value={dwccIdNumber}
                onChange={(e) => setDwccIdNumber(e.target.value)}
                placeholder="e.g. 12345"
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-[#FAFDFB] focus:bg-white font-mono text-xs font-semibold text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
              />
            </div>

            <div className="md:col-span-3 flex items-center gap-2">
              <button
                type="submit"
                disabled={submitting || !rfidUid.trim() || !dwccIdNumber.trim()}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
              >
                <UserCheck className="w-4 h-4" />
                <span>{submitting ? 'Binding...' : 'Save RFID'}</span>
              </button>

              {(rfidUid || dwccIdNumber) && (
                <button
                  type="button"
                  onClick={() => {
                    setRfidUid('');
                    setDwccIdNumber('');
                    setPendingOverwrite(null);
                    rfidInputRef.current?.focus();
                  }}
                  className="px-3 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#1D4B2C] text-xs font-semibold text-gray-600 hover:text-[#1D4B2C] transition-colors cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </form>
        </section>

        {/* SECTION 2: DEPARTMENT STUDENT RFID DIRECTORY */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="flex items-start justify-between gap-4 pb-4 border-b border-gray-100">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Department Student RFID Directory
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Verify registered student RFID tags or click any row below to pre-fill their DWCC ID Number into Step 2.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={fetchStudentDirectory}
                disabled={loadingDirectory}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 bg-white hover:bg-[#F7FAF8] hover:border-[#1D4B2C] text-xs font-semibold text-gray-700 hover:text-[#1D4B2C] transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-gray-500 ${
                    loadingDirectory ? 'animate-spin' : ''
                  }`}
                />
                <span>Refresh</span>
              </button>
              <div className="w-8 h-8 rounded-lg bg-[#F2F7F4] border border-[#DCE8E0] text-[#1D4B2C] flex items-center justify-center">
                <ShieldCheck className="w-4 h-4" />
              </div>
            </div>
          </div>

          {/* Search & Filter Tabs */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              {[
                { id: 'all', label: `All Students (${students.length})` },
                { id: 'registered', label: `Registered (${registeredCount})` },
                {
                  id: 'unregistered',
                  label: `Unregistered (${unregisteredCount})`,
                },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                    statusFilter === tab.id
                      ? 'bg-[#1D4B2C] text-white'
                      : 'bg-[#F2F7F4] text-gray-700 hover:bg-[#E1EFE6]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by DWCC ID, name, Gmail, or RFID..."
                className="w-full pl-10 pr-3.5 py-2 rounded-xl border border-gray-200 bg-[#FAFDFB] focus:bg-white text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
              />
            </div>
          </div>

          {/* Table */}
          <div className="overflow-x-auto border border-gray-200/90 rounded-xl">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAFDFB] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                  <th className="py-3.5 px-4">DWCC ID No.</th>
                  <th className="py-3.5 px-3">Student Name &amp; DWCC Gmail</th>
                  <th className="py-3.5 px-3">Assigned RFID UID</th>
                  <th className="py-3.5 px-4 text-right">RFID Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {loadingDirectory ? (
                  <tr>
                    <td colSpan="4" className="py-10 text-center text-gray-400">
                      Loading department student directory...
                    </td>
                  </tr>
                ) : filteredStudents.length === 0 ? (
                  <tr>
                    <td colSpan="4" className="py-10 text-center text-gray-400">
                      No student records match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredStudents.map((student, idx) => {
                    const displayName = getStudentDisplayName(student);
                    const isSelectedRow =
                      dwccIdNumber.trim().toLowerCase() ===
                      String(student.dwcc_id_number || '').trim().toLowerCase();

                    return (
                      <tr
                        key={student.user_id}
                        onClick={() => {
                          setDwccIdNumber(student.dwcc_id_number || '');
                          setPendingOverwrite(null);
                          if (!rfidUid.trim()) {
                            rfidInputRef.current?.focus();
                          } else {
                            dwccIdInputRef.current?.focus();
                          }
                        }}
                        className={`cursor-pointer transition-colors ${
                          isSelectedRow
                            ? 'bg-[#E1EFE6]/65'
                            : `${idx % 2 === 1 ? 'bg-[#FAFDFB]/60' : 'bg-white'} hover:bg-[#F7FAF8]`
                        }`}
                      >
                        <td className="py-3.5 px-4 font-mono font-bold text-gray-900 whitespace-nowrap">
                          {student.dwcc_id_number || '—'}
                        </td>
                        <td className="py-3.5 px-3">
                          <p className="font-bold text-gray-900">
                            {displayName || 'Unnamed Student'}
                          </p>
                          <p className="text-[11px] text-gray-500 font-mono">
                            {student.email || 'No DWCC Gmail'}
                          </p>
                        </td>
                        <td className="py-3.5 px-3 font-mono text-gray-700 whitespace-nowrap">
                          {student.rfid_tag_uid || '—'}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          {student.rfid_tag_uid ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F2F7F4] border border-[#DCE8E0] text-[#1D4B2C] text-[11px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Registered</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FBF4E4] text-[#8A5D10] border border-[#F1E1BE] text-[11px] font-semibold">
                              <span>Unregistered</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="pt-2 border-t border-gray-100 flex items-center gap-2 text-[11px] text-gray-400">
            <Info className="w-3.5 h-3.5 shrink-0" />
            <span>
              Only active student accounts within {departmentName} can be bound here. Duplicate RFID tags across different users are automatically blocked.
            </span>
          </div>
        </section>
      </div>
    </SidebarLayout>
  );
}