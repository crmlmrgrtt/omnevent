import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Upload,
  FileSpreadsheet,
  X,
  RefreshCw,
  Eye,
  ShieldCheck,
  Search,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  UserCheck,
  UserX,
  Info,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { OFFICER_NAV_ITEMS } from './Overview';

export default function StudentMasterlist() {
  const { profile } = useAuth();
  const fileInputRef = useRef(null);

  // Header & Form Academic Term State (standard hyphen matches PostgreSQL '2026-2027')
  const [schoolYear, setSchoolYear] = useState('2026-2027');
  const [semester, setSemester] = useState('1st Semester');
  const [historySchoolYear, setHistorySchoolYear] = useState('2026-2027');
  const [historySemester, setHistorySemester] = useState('1st Semester');

  // Live Supabase Data States
  const [studentUsers, setStudentUsers] = useState([]);
  const [nonStudentIds, setNonStudentIds] = useState(new Set());
  const [masterlistEntries, setMasterlistEntries] = useState([]);
  const [loadingRoster, setLoadingRoster] = useState(true);
  const [uploadHistory, setUploadHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [lastUpdatedLabel, setLastUpdatedLabel] = useState('No uploads yet');

  // File Upload & Parsing State
  const [selectedFile, setSelectedFile] = useState(null);
  const [parsedRows, setParsedRows] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [savingRoster, setSavingRoster] = useState(false);
  const [uploadBanner, setUploadBanner] = useState(null);

  // Search, Filter & Verify State
  const [searchQuery, setSearchQuery] = useState('');
  const [accountFilter, setAccountFilter] = useState('all'); // 'all' | 'has_account' | 'no_account'
  const [verifications, setVerifications] = useState([]);

  // Normalize "2026 – 2027" and "2026-2027"
  const normalizeSchoolYear = (sy) =>
    String(sy || '').replace(/\s*[–—-]\s*/g, '-').trim();

  // 1. Fetch Student Users (excluding Advisers/Admins) + ALL masterlist_entries from `masterlists`
  const fetchTermRosterAndUsers = useCallback(async () => {
    if (!profile?.department_id) return;
    setLoadingRoster(true);

    // A. Fetch users in this department with roles to separate students from Advisers/Admins
    const { data: usersData } = await supabase
      .from('users')
      .select(`
        user_id,
        dwcc_id_number,
        first_name,
        last_name,
        email,
        account_status,
        departments ( department_code ),
        roles!inner ( role_name )
      `)
      .eq('department_id', profile.department_id);

    const studentsOnly = [];
    const excludedIds = new Set();

    (usersData || []).forEach((u) => {
      const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
      const roleName = (roleObj?.role_name || '').toLowerCase();
      if (roleName.includes('adviser') || roleName.includes('admin')) {
        if (u.dwcc_id_number) {
          excludedIds.add(u.dwcc_id_number.trim().toLowerCase());
        }
      } else {
        studentsOnly.push(u);
      }
    });

    setStudentUsers(studentsOnly);
    setNonStudentIds(excludedIds);

    // B. Query `masterlists` (not enrolled_masterlists) for the selected department & term
    const targetSY = normalizeSchoolYear(schoolYear);
    const { data: allDeptLists, error: mlError } = await supabase
      .from('masterlists')
      .select('*')
      .eq('department_id', profile.department_id)
      .eq('semester', semester)
      .order('uploaded_at', { ascending: false });

    if (mlError) {
      console.error('Error querying masterlists:', mlError);
    }

    const matchingLists = (allDeptLists || []).filter(
      (ml) => normalizeSchoolYear(ml.school_year || ml.academic_year) === targetSY
    );

    if (!mlError && matchingLists.length > 0) {
      const latestMasterlist =
        matchingLists.find((m) => m.is_active) || matchingLists[0];

      // Fetch ALL rows from `masterlist_entries` (both with accounts and without accounts)
      const { data: entriesData, error: entriesErr } = await supabase
        .from('masterlist_entries')
        .select('*')
        .eq('masterlist_id', latestMasterlist.masterlist_id)
        .order('entry_id', { ascending: true });

      if (entriesErr) {
        console.error('Error querying masterlist_entries:', entriesErr);
      }

      const normalizedEntries = (entriesData || [])
        .map((entry) => ({
          entry_id: entry.entry_id,
          student_number: (
            entry.dwcc_id_number ||
            entry.student_number ||
            ''
          ).trim(),
          full_name:
            entry.full_name ||
            [entry.first_name, entry.last_name].filter(Boolean).join(' '),
          course_and_year:
            entry.course_and_year ||
            entry.program_year ||
            profile?.departments?.department_code ||
            '',
          email: entry.email || null,
          verification_status: entry.verification_status || 'Pending',
        }))
        .filter(
          (entry) =>
            entry.student_number &&
            !excludedIds.has(entry.student_number.toLowerCase())
        );

      setMasterlistEntries(normalizedEntries);

      if (latestMasterlist.uploaded_at) {
        const dt = new Date(latestMasterlist.uploaded_at);
        setLastUpdatedLabel(
          dt.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })
        );
      }
    } else {
      setMasterlistEntries([]);
      setLastUpdatedLabel('No masterlist uploaded for this term');
    }

    setLoadingRoster(false);
  }, [
    profile?.department_id,
    profile?.departments?.department_code,
    schoolYear,
    semester,
  ]);

  // 2. Fetch Upload History from `masterlists` + `masterlist_entries`
  // 2. Fetch Upload History from `masterlists` + `masterlist_entries` cross-checked against live `users`
  const fetchUploadHistory = useCallback(async () => {
    if (!profile?.department_id) return;
    setLoadingHistory(true);

    // Fetch live registered student IDs in this department
    const { data: usersData } = await supabase
      .from('users')
      .select('dwcc_id_number, roles!inner ( role_name )')
      .eq('department_id', profile.department_id);

    const registeredStudentIds = new Set(
      (usersData || [])
        .filter((u) => {
          const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
          const roleName = (roleObj?.role_name || '').toLowerCase();
          return !roleName.includes('adviser') && !roleName.includes('admin');
        })
        .map((u) => (u.dwcc_id_number || '').trim().toLowerCase())
        .filter(Boolean)
    );

    const excludedNonStudentIds = new Set(
      (usersData || [])
        .filter((u) => {
          const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
          const roleName = (roleObj?.role_name || '').toLowerCase();
          return roleName.includes('adviser') || roleName.includes('admin');
        })
        .map((u) => (u.dwcc_id_number || '').trim().toLowerCase())
        .filter(Boolean)
    );

    const { data: mlData, error: mlError } = await supabase
      .from('masterlists')
      .select(`
        masterlist_id,
        school_year,
        semester,
        file_name,
        is_active,
        uploaded_at,
        masterlist_entries ( entry_id, dwcc_id_number)
      `)
      .eq('department_id', profile.department_id)
      .order('uploaded_at', { ascending: false });

    if (!mlError && mlData) {
      const mapped = mlData.map((row, index) => {
        // Filter out any non-student IDs (advisers/admins)
        const studentEntries = (row.masterlist_entries || []).filter((e) => {
          const id = (e.dwcc_id_number || e.student_number || '')
            .trim()
            .toLowerCase();
          return id && !excludedNonStudentIds.has(id);
        });

        // Count how many students in this upload still do NOT have an account in public.users
        const withoutAccountCount = studentEntries.filter((e) => {
          const id = (e.dwcc_id_number || e.student_number || '')
            .trim()
            .toLowerCase();
          return !registeredStudentIds.has(id);
        }).length;

        const dt = new Date(row.uploaded_at);

        return {
          id: row.masterlist_id,
          fileName: row.file_name,
          subtitle:
            withoutAccountCount > 0
              ? `${withoutAccountCount} ${
                  withoutAccountCount === 1 ? 'student has' : 'students have'
                } not created an account yet`
              : row.is_active || index === 0
              ? 'Active roster · All accounts registered'
              : 'Previous version',
          isWarningSubtitle: withoutAccountCount > 0,
          schoolYear: normalizeSchoolYear(row.school_year),
          semester: row.semester,
          uploadDate: `${dt.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })} · ${dt.toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
          })}`,
          rowsParsed: studentEntries.length,
          status: withoutAccountCount > 0 ? 'Unmatched' : 'Matched',
        };
      });

      setUploadHistory(mapped);
      setLoadingHistory(false);
      return;
    }

    setLoadingHistory(false);
  }, [profile?.department_id]);

  useEffect(() => {
    fetchTermRosterAndUsers();
  }, [fetchTermRosterAndUsers]);

  useEffect(() => {
    fetchUploadHistory();
  }, [fetchUploadHistory]);

  // 3. Merge ALL `masterlist_entries` (both WITH accounts and WITHOUT accounts) + student accounts in `users`
  const combinedEnrolledStudents = useMemo(() => {
    const userByStudentId = new Map();
    studentUsers.forEach((u) => {
      if (u.dwcc_id_number) {
        userByStudentId.set(u.dwcc_id_number.trim().toLowerCase(), u);
      }
    });

    const seenIds = new Set();
    const merged = [];

    // First: Include EVERY student in `masterlist_entries` (including those WITHOUT an account)
    masterlistEntries.forEach((entry) => {
      const key = (entry.student_number || '').trim().toLowerCase();
      if (!key || nonStudentIds.has(key)) return;
      seenIds.add(key);

      const matchedUser = userByStudentId.get(key);

      merged.push({
        studentId: entry.student_number,
        fullName: matchedUser
          ? `${matchedUser.first_name} ${matchedUser.last_name}`
          : entry.full_name,
        programYear:
          entry.course_and_year ||
          profile?.departments?.department_code ||
          'Enrolled',
        email: matchedUser?.email || entry.email || null,
        hasAccount: Boolean(matchedUser),
        accountStatus: matchedUser?.account_status || 'No Account Yet',
        inMasterlist: true,
      });
    });

    // Second: Include any registered department students in `users` not in the uploaded CSV yet
    studentUsers.forEach((u) => {
      const key = (u.dwcc_id_number || '').trim().toLowerCase();
      if (key && !seenIds.has(key) && !nonStudentIds.has(key)) {
        const deptObj = Array.isArray(u.departments)
          ? u.departments[0]
          : u.departments;
        merged.push({
          studentId: u.dwcc_id_number,
          fullName: `${u.first_name} ${u.last_name}`,
          programYear: deptObj?.department_code || 'Student Account',
          email: u.email,
          hasAccount: true,
          accountStatus: u.account_status,
          inMasterlist: false,
        });
      }
    });

    return merged;
  }, [
    masterlistEntries,
    studentUsers,
    nonStudentIds,
    profile?.departments?.department_code,
  ]);

  const withAccountCount = combinedEnrolledStudents.filter(
    (s) => s.hasAccount
  ).length;
  const withoutAccountCount = combinedEnrolledStudents.filter(
    (s) => !s.hasAccount
  ).length;

  // Filtered Roster for the Search & Verify Table
  const filteredRoster = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return combinedEnrolledStudents.filter((student) => {
      if (accountFilter === 'has_account' && !student.hasAccount) return false;
      if (accountFilter === 'no_account' && student.hasAccount) return false;

      if (!q) return true;
      return (
        (student.studentId || '').toLowerCase().includes(q) ||
        (student.fullName || '').toLowerCase().includes(q) ||
        (student.email || '').toLowerCase().includes(q) ||
        (student.programYear || '').toLowerCase().includes(q)
      );
    });
  }, [combinedEnrolledStudents, accountFilter, searchQuery]);

  // Download CSV Template
  const handleDownloadTemplate = () => {
    const deptCode = profile?.departments?.department_code || 'DEPT';
    const csvContent = [
      'Student ID,Full Name,Program,Year Level',
      `2026-0001,Juan Dela Cruz,${deptCode},1st Year`,
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${deptCode}_Masterlist_Template.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Parse Uploaded CSV File Against Live Student Users
  const processIncomingFile = (file) => {
    if (!file) return;
    const validExt = /\.(csv|xlsx|xls)$/i.test(file.name);
    if (!validExt) {
      setUploadBanner({
        type: 'error',
        text: 'Please upload a valid .csv or .xlsx student masterlist file.',
      });
      return;
    }

    setUploadBanner(null);
    const sizeKb = Math.max(1, Math.round(file.size / 1024));
    setSelectedFile({
      name: file.name,
      sizeLabel: `${sizeKb} KB`,
      statusLabel: 'Ready to preview',
    });

    if (file.name.toLowerCase().endsWith('.csv')) {
      const reader = new FileReader();
      reader.onload = (evt) => {
        const text = String(evt.target?.result || '');
        const lines = text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);

        if (lines.length <= 1) {
          setParsedRows([]);
          setUploadBanner({
            type: 'error',
            text: 'The uploaded CSV file has no student data rows.',
          });
          return;
        }

        const knownIds = new Set(
          studentUsers.map((s) => (s.dwcc_id_number || '').trim().toLowerCase())
        );

        const rows = lines
          .slice(1)
          .map((line) => {
            const [
              studentId = '',
              fullName = '',
              program = profile?.departments?.department_code || '',
              yearLevel = '',
            ] = line.split(',').map((c) => c.trim().replace(/^["']+|["']+$/g, '')
    .trim());

            return {
              studentId,
              fullName,
              program,
              yearLevel,
              hasAccount: knownIds.has(studentId.toLowerCase()),
            };
          })
          .filter(
            (r) =>
              r.studentId && !nonStudentIds.has(r.studentId.trim().toLowerCase())
          );

        setParsedRows(rows);
      };
      reader.readAsText(file);
    } else {
      setParsedRows(
        studentUsers.map((s) => ({
          studentId: s.dwcc_id_number,
          fullName: `${s.first_name} ${s.last_name}`,
          program: profile?.departments?.department_code || '',
          yearLevel: 'Enrolled',
          hasAccount: true,
        }))
      );
    }
  };

  const handleFileInputChange = (e) => {
    const file = e.target.files?.[0];
    processIncomingFile(file);
    e.target.value = '';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    processIncomingFile(file);
  };

  // Save Masterlist to `masterlists` and `masterlist_entries` in Supabase
  const handleSaveMasterlist = async () => {
    if (!selectedFile || !profile?.department_id || !profile?.user_id) return;
    setSavingRoster(true);
    setUploadBanner(null);

    try {
      const totalRows = parsedRows.length;
      const noAccountCount = parsedRows.filter((r) => !r.hasAccount).length;
      const cleanSY = normalizeSchoolYear(schoolYear);

      // Deactivate previous active masterlists for this department + term
      await supabase
        .from('masterlists')
        .update({ is_active: false })
        .eq('department_id', profile.department_id)
        .eq('school_year', cleanSY)
        .eq('semester', semester);

      const { data: insertedList, error: listErr } = await supabase
        .from('masterlists')
        .insert({
          department_id: profile.department_id,
          uploaded_by_officer_id: profile.user_id,
          school_year: cleanSY,
          semester,
          file_name: selectedFile.name,
          is_active: true,
        })
        .select('masterlist_id')
        .single();

      if (listErr) throw listErr;

      if (insertedList?.masterlist_id && parsedRows.length > 0) {
        const entryPayloads = parsedRows.map((r) => ({
          masterlist_id: insertedList.masterlist_id,
          dwcc_id_number: r.studentId,
          full_name: r.fullName,
          course_and_year: [r.program, r.yearLevel].filter(Boolean).join(' - '),
          verification_status: r.hasAccount ? 'Matched' : 'Pending',
        }));

        const { error: entriesErr } = await supabase
          .from('masterlist_entries')
          .insert(entryPayloads);

        if (entriesErr) throw entriesErr;
      }

      await supabase.from('audit_logs').insert({
        user_id: profile.user_id,
        action_performed: `MASTERLIST_UPLOAD|${selectedFile.name}|${cleanSY}|${semester}|${totalRows}|${noAccountCount}`,
      });

      setSelectedFile(null);
      setParsedRows([]);
      setUploadBanner({
        type: 'success',
        text: `Saved ${selectedFile.name} (${totalRows} students: ${
          totalRows - noAccountCount
        } with accounts, ${noAccountCount} without accounts yet).`,
      });

      await Promise.all([fetchTermRosterAndUsers(), fetchUploadHistory()]);
    } catch (err) {
      setUploadBanner({
        type: 'error',
        text: `Failed to save masterlist: ${err.message}`,
      });
    } finally {
      setSavingRoster(false);
    }
  };

  // Explicit Verification Check on Button Submit
  const handleVerifyStudent = (e) => {
    e.preventDefault();
    const query = searchQuery.trim();
    if (!query) return;

    const lower = query.toLowerCase();
    const match = combinedEnrolledStudents.find(
      (s) =>
        (s.studentId || '').toLowerCase() === lower ||
        (s.fullName || '').toLowerCase().includes(lower)
    );

    if (match) {
      setVerifications((prev) => [
        {
          id: match.studentId,
          name: match.fullName,
          meta: `${match.programYear} · ${
            match.hasAccount
              ? `Account Active (${match.email})`
              : 'In Masterlist · No OmnEvent Account Yet'
          }`,
          note: match.inMasterlist
            ? 'Enrolled in the selected term'
            : 'Registered account (not in uploaded CSV)',
          status: 'eligible',
          hasAccount: match.hasAccount,
        },
        ...prev.slice(0, 3),
      ]);
    } else {
      setVerifications((prev) => [
        {
          id: query,
          name: 'No student record found',
          meta: 'Not found in masterlist_entries or student accounts.',
          note: 'No match in the saved term roster',
          status: 'not_found',
          hasAccount: false,
        },
        ...prev.slice(0, 3),
      ]);
    }
  };

  const filteredHistory = uploadHistory.filter(
    (h) =>
      normalizeSchoolYear(h.schoolYear) ===
        normalizeSchoolYear(historySchoolYear) &&
      h.semester === historySemester
  );

  const formatDisplaySY = (sy) => normalizeSchoolYear(sy).replace('-', ' – ');

  const headerSelectors = (
    <div className="flex items-center gap-6">
      <div>
        <p className="text-[10px] font-medium text-gray-400 leading-none">
          School Year
        </p>
        <select
          value={schoolYear}
          onChange={(e) => setSchoolYear(e.target.value)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
        >
          <option value="2026-2027">2026 – 2027</option>
          <option value="2025-2026">2025 – 2026</option>
        </select>
      </div>

      <div className="h-6 w-px bg-gray-200" />

      <div>
        <p className="text-[10px] font-medium text-gray-400 leading-none">
          Semester
        </p>
        <select
          value={semester}
          onChange={(e) => setSemester(e.target.value)}
          className="text-xs font-bold text-gray-900 bg-transparent focus:outline-none cursor-pointer mt-1 pr-2"
        >
          <option value="1st Semester">1st Semester</option>
          <option value="2nd Semester">2nd Semester</option>
          <option value="Summer">Summer</option>
        </select>
      </div>

      <button
        type="button"
        className="relative p-2 rounded-xl text-gray-500 hover:bg-[#F2F7F4] hover:text-[#1D4B2C] transition-colors ml-2"
        aria-label="Notifications"
      >
        <Bell className="w-4 h-4" />
      </button>
    </div>
  );

  return (
    <SidebarLayout
      portalLabel="OFFICER PORTAL"
      navItems={OFFICER_NAV_ITEMS}
      headerCenter={headerSelectors}
      footerTagline="DWCC · Campus management"
    >
      <div className="space-y-6">
        {/* PAGE HEADER */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold tracking-wider uppercase text-gray-400">
              STUDENT MANAGEMENT / MASTERLIST
            </p>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-1">
              Department Student Masterlist
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Import your term roster and view all enrolled students—both registered accounts and masterlist entries without accounts yet.
            </p>
          </div>

          {/* Live Enrolled Students Summary Pill */}
          <div className="inline-flex items-center gap-3 px-4 py-3 rounded-2xl bg-[#E1EFE6]/75 border border-[#C6DFCF] shrink-0">
            <div className="w-7 h-7 rounded-full bg-[#1D4B2C]/10 text-[#1D4B2C] flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div>
              <p className="text-xs font-bold text-[#1D4B2C] leading-tight">
                {loadingRoster
                  ? 'Loading roster...'
                  : `${combinedEnrolledStudents.length.toLocaleString()} enrolled students`}
              </p>
              <p className="text-[11px] text-[#1D4B2C]/80 mt-0.5">
                {withAccountCount} with account · {withoutAccountCount} without account
              </p>
            </div>
          </div>
        </div>

        {/* SECTION 1: IMPORT CSV / EXCEL FILE */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Import CSV / Excel File
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Upload the official student roster for the selected academic term.
              </p>
              <p className="text-[11px] text-gray-400 mt-2">
                Required columns: Student ID, Full Name, Program, Year Level
              </p>
            </div>

            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="text-xs font-semibold text-[#1D4B2C] hover:underline shrink-0"
            >
              Download template
            </button>
          </div>

          {uploadBanner && (
            <div
              className={`p-3 rounded-xl border text-xs font-medium ${
                uploadBanner.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-[#F2F7F4] border-[#C6DFCF] text-[#1D4B2C]'
              }`}
            >
              {uploadBanner.text}
            </div>
          )}

          {/* Term Dropdowns & Roster Meta */}
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full md:max-w-md">
              <div>
                <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                  School Year
                </label>
                <select
                  value={schoolYear}
                  onChange={(e) => setSchoolYear(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                >
                  <option value="2026-2027">2026 – 2027</option>
                  <option value="2025-2026">2025 – 2026</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                  Semester
                </label>
                <select
                  value={semester}
                  onChange={(e) => setSemester(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
                >
                  <option value="1st Semester">1st Semester</option>
                  <option value="2nd Semester">2nd Semester</option>
                  <option value="Summer">Summer</option>
                </select>
              </div>
            </div>

            <div className="md:text-right text-[11px] text-gray-400 space-y-0.5">
              <p>Current roster last updated: {lastUpdatedLabel}</p>
              <p>Saving a replacement updates eligibility for this term.</p>
            </div>
          </div>

          {/* Drag & Drop File Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`rounded-2xl border-2 border-dashed px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 cursor-pointer transition-colors ${
              isDragging
                ? 'border-[#1D4B2C] bg-[#E1EFE6]/50'
                : 'border-gray-200 bg-[#FAFDFB] hover:border-[#1D4B2C]/50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={handleFileInputChange}
              className="hidden"
            />

            <div className="flex items-center gap-4">
              <div className="w-10 h-10 rounded-xl bg-[#E1EFE6] text-[#1D4B2C] flex items-center justify-center shrink-0">
                <Upload className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs font-bold text-gray-900">
                  Drag and drop your roster here
                </p>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  Accepts .csv and .xlsx files
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              className="px-4 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 shadow-2xs shrink-0"
            >
              Browse files
            </button>
          </div>

          {/* Selected File Bar */}
          {selectedFile && (
            <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#F7FAF8] border border-gray-200/80">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileSpreadsheet className="w-4 h-4 text-[#1D4B2C] shrink-0" />
                <span className="text-xs font-semibold text-gray-900 truncate">
                  {selectedFile.name}
                </span>
              </div>

              <div className="flex items-center gap-4 shrink-0">
                <span className="text-[11px] text-gray-400 hidden sm:inline">
                  {selectedFile.sizeLabel} · {parsedRows.length} rows ·{' '}
                  {selectedFile.statusLabel}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
                    setParsedRows([]);
                  }}
                  className="text-gray-400 hover:text-gray-700 p-1"
                  aria-label="Remove file"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Action Footer */}
          <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5 text-gray-500" />
              <span>Replace / Re-upload Masterlist</span>
            </button>

            <div className="flex items-center gap-3 flex-wrap justify-end">
              <span className="text-[11px] text-gray-400">
                Preview rows before saving.
              </span>

              <button
                type="button"
                disabled={!selectedFile || parsedRows.length === 0}
                onClick={() => setShowPreviewModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-40"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Preview Parsed Rows</span>
              </button>

              <button
                type="button"
                disabled={!selectedFile || savingRoster}
                onClick={handleSaveMasterlist}
                className="px-5 py-2.5 rounded-xl bg-[#E5EAE7] hover:bg-[#1D4B2C] hover:text-white text-gray-700 text-xs font-semibold transition-colors disabled:opacity-40"
              >
                {savingRoster ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </section>

        {/* SECTION 2: SEARCH & VERIFY ROSTER + ALL MASTERLIST ENTRIES (WITH & WITHOUT ACCOUNT) */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-gray-900">
                Search & Verify Roster
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Confirm enrollment for departmental events, walk-in check-ins, and students without accounts yet.
              </p>
            </div>
            <div className="w-8 h-8 rounded-lg bg-[#F2F7F4] text-[#1D4B2C] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
          </div>

          <form
            onSubmit={handleVerifyStudent}
            className="flex flex-col sm:flex-row gap-3"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search by DWCC student ID, full name, or email"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-gray-200 text-xs text-gray-900 focus:outline-none focus:border-[#1D4B2C] focus:ring-2 focus:ring-[#1D4B2C]/15"
              />
            </div>

            <button
              type="submit"
              disabled={!searchQuery.trim()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold transition-colors disabled:opacity-40 shrink-0"
            >
              <span>Verify student</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </form>

          {/* Recent Quick Verifications */}
          {verifications.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold uppercase tracking-wider text-gray-400">
                  RECENT VERIFICATIONS
                </span>
                <button
                  type="button"
                  onClick={() => setVerifications([])}
                  className="text-gray-400 hover:text-gray-600"
                >
                  Clear checks
                </button>
              </div>

              <div className="space-y-2">
                {verifications.map((item, idx) => {
                  const isEligible = item.status === 'eligible';
                  return (
                    <div
                      key={`${item.id}-${idx}`}
                      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl border ${
                        isEligible
                          ? 'bg-[#F7FAF8] border-gray-200/80'
                          : 'bg-red-50/40 border-red-200/70'
                      }`}
                    >
                      <div className="flex items-center gap-4 min-w-0">
                        <span className="text-xs font-mono font-bold text-gray-900 shrink-0">
                          {item.id}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-gray-900 truncate">
                            {item.name}
                          </p>
                          <p className="text-[11px] text-gray-400 truncate">
                            {item.meta}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                        <span className="text-[11px] text-gray-400">
                          {item.note}
                        </span>
                        {isEligible ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Eligible</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-100/80 text-red-700 text-[11px] font-semibold">
                            <AlertTriangle className="w-3 h-3" />
                            <span>Not found</span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ALL ENROLLED STUDENTS FOR SELECTED TERM (INCLUDING masterlist_entries WITHOUT ACCOUNTS) */}
          <div className="pt-2 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              {/* Filter Tabs */}
              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  {
                    id: 'all',
                    label: `All Enrolled (${combinedEnrolledStudents.length})`,
                  },
                  {
                    id: 'has_account',
                    label: `Has Account (${withAccountCount})`,
                  },
                  {
                    id: 'no_account',
                    label: `No Account Yet (${withoutAccountCount})`,
                  },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setAccountFilter(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      accountFilter === tab.id
                        ? 'bg-[#E1EFE6] text-[#1D4B2C]'
                        : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <span className="text-[11px] text-gray-400">
                Term roster · {formatDisplaySY(schoolYear)} / {semester}
              </span>
            </div>

            {/* Roster Table */}
            <div className="overflow-x-auto border border-gray-100 rounded-xl">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F7FAF8] text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                    <th className="py-3 px-4">Student ID</th>
                    <th className="py-3 px-3">Student Name & Email</th>
                    <th className="py-3 px-3">Program / Year</th>
                    <th className="py-3 px-3">Portal Account</th>
                    <th className="py-3 px-4 text-right">Term Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {loadingRoster ? (
                    <tr>
                      <td
                        colSpan="5"
                        className="py-8 text-center text-gray-400"
                      >
                        Loading enrolled students for {formatDisplaySY(schoolYear)} ({semester})...
                      </td>
                    </tr>
                  ) : filteredRoster.length === 0 ? (
                    <tr>
                      <td
                        colSpan="5"
                        className="py-8 text-center text-gray-400"
                      >
                        No enrolled students match the current filter for{' '}
                        {formatDisplaySY(schoolYear)} ({semester}).
                      </td>
                    </tr>
                  ) : (
                    filteredRoster.map((student, index) => (
                      <tr
                        key={`${student.studentId}-${index}`}
                        className="hover:bg-[#F7FAF8] transition-colors"
                      >
                        <td className="py-3 px-4 font-mono font-bold text-gray-900 whitespace-nowrap">
                          {student.studentId}
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-bold text-gray-900">
                            {student.fullName}
                          </p>
                          <p className="text-[11px] text-gray-400">
                            {student.email || 'Unregistered (Masterlist Entry Only)'}
                          </p>
                        </td>
                        <td className="py-3 px-3 text-gray-600 whitespace-nowrap">
                          {student.programYear}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {student.hasAccount ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                              <UserCheck className="w-3 h-3" />
                              <span>Has Account ({student.accountStatus})</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200/80 text-[11px] font-semibold">
                              <UserX className="w-3 h-3" />
                              <span>No Account Yet</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {student.inMasterlist ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#F2F7F4] text-[#1D4B2C] text-[11px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Enrolled</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-gray-100 text-gray-600 text-[11px] font-semibold">
                              <span>Account Only</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* SECTION 3: UPLOAD HISTORY */}
        <section className="rounded-2xl border border-gray-200/90 bg-white p-6 shadow-2xs space-y-5">
          <div>
            <h2 className="text-base font-bold text-gray-900">Upload History</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Review previous imports and their student-record verification results.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full sm:max-w-md">
              <div>
                <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                  School Year
                </label>
                <select
                  value={historySchoolYear}
                  onChange={(e) => setHistorySchoolYear(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                >
                  <option value="2026-2027">2026 – 2027</option>
                  <option value="2025-2026">2025 – 2026</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-700 mb-1.5">
                  Semester
                </label>
                <select
                  value={historySemester}
                  onChange={(e) => setHistorySemester(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-900 bg-white focus:outline-none focus:border-[#1D4B2C]"
                >
                  <option value="1st Semester">1st Semester</option>
                  <option value="2nd Semester">2nd Semester</option>
                  <option value="Summer">Summer</option>
                </select>
              </div>
            </div>

            <span className="text-[11px] text-gray-400">
              {filteredHistory.length} uploads in this term
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
                  <th className="py-3 pr-4">File Name</th>
                  <th className="py-3 px-3">Upload Date</th>
                  <th className="py-3 px-3">Total Student Rows Parsed</th>
                  <th className="py-3 pl-3 text-right">
                    Verification Match Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {loadingHistory ? (
                  <tr>
                    <td colSpan="4" className="py-8 text-center text-gray-400">
                      Loading upload history from Supabase...
                    </td>
                  </tr>
                ) : filteredHistory.length === 0 ? (
                  <tr>
                    <td colSpan="4" className="py-8 text-center text-gray-400">
                      No masterlist uploads recorded in Supabase for{' '}
                      {formatDisplaySY(historySchoolYear)} ({historySemester}).
                    </td>
                  </tr>
                ) : (
                  filteredHistory.map((row) => (
                    <tr
                      key={row.id}
                      className="hover:bg-[#F7FAF8] transition-colors"
                    >
                      <td className="py-3.5 pr-4">
                        <div className="flex items-start gap-2.5">
                          <FileSpreadsheet className="w-4 h-4 text-gray-400 mt-0.5 shrink-0" />
                          <div>
                            <p className="font-bold text-gray-900">
                              {row.fileName}
                            </p>
                            <p
                              className={`text-[11px] mt-0.5 ${
                                row.isWarningSubtitle
                                  ? 'text-amber-700 font-medium'
                                  : 'text-gray-400'
                              }`}
                            >
                              {row.subtitle}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-gray-500 whitespace-nowrap">
                        {row.uploadDate}
                      </td>
                      <td className="py-3.5 px-3 font-bold text-gray-900">
                        {row.rowsParsed.toLocaleString()}
                      </td>
                      <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                        {row.status === 'Matched' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Matched</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200/80 text-[11px] font-semibold">
                            <AlertTriangle className="w-3 h-3" />
                            <span>Pending Sign-Ups</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="pt-2 border-t border-gray-100 flex items-center gap-2 text-[11px] text-gray-400">
            <Info className="w-3.5 h-3.5 shrink-0" />
            <span>
              Matched = all enrolled students have active accounts. Pending Sign-Ups = enrolled students who have not yet registered an OmnEvent account.
            </span>
          </div>
        </section>
      </div>

      {/* PREVIEW PARSED ROWS MODAL */}
      {showPreviewModal && selectedFile && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-gray-200 max-w-2xl w-full p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-4 border-b border-gray-100 pb-4">
              <div>
                <h3 className="text-base font-bold text-gray-900">
                  Preview Parsed Roster Rows
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {selectedFile.name} · {formatDisplaySY(schoolYear)} ({semester})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPreviewModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto border border-gray-100 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F7FAF8] text-[10px] font-bold uppercase tracking-wider text-gray-500 border-b border-gray-100">
                  <tr>
                    <th className="py-2.5 px-3">Student ID</th>
                    <th className="py-2.5 px-3">Full Name</th>
                    <th className="py-2.5 px-3">Program</th>
                    <th className="py-2.5 px-3">Year Level</th>
                    <th className="py-2.5 px-3 text-right">Account Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {parsedRows.map((r, i) => (
                    <tr key={`${r.studentId}-${i}`}>
                      <td className="py-2.5 px-3 font-mono font-semibold text-gray-900">
                        {r.studentId}
                      </td>
                      <td className="py-2.5 px-3 text-gray-800">{r.fullName}</td>
                      <td className="py-2.5 px-3 text-gray-500">{r.program}</td>
                      <td className="py-2.5 px-3 text-gray-500">{r.yearLevel}</td>
                      <td className="py-2.5 px-3 text-right">
                        {r.hasAccount ? (
                          <span className="px-2 py-0.5 rounded bg-[#E1EFE6] text-[#1D4B2C] text-[11px] font-semibold">
                            Has Account
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 text-[11px] font-semibold">
                            No Account Yet
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowPreviewModal(false)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Close
              </button>
              <button
                type="button"
                onClick={async () => {
                  setShowPreviewModal(false);
                  await handleSaveMasterlist();
                }}
                className="px-4 py-2 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold"
              >
                Confirm & Save Roster
              </button>
            </div>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}