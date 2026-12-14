import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  EyeOff,
  Gift,
  Lock,
  XCircle,
} from 'lucide-react';
import { callProxy } from '../../lib/backendProxy';
import { useAuth } from '../../context/AuthContext';
import SidebarLayout from '../../shared/SidebarLayout';
import { STUDENT_NAV_ITEMS } from './BrowseEvents';

function formatShortDate(rawDate = '') {
  if (!rawDate) return '—';
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) return String(rawDate);
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatPeso(amount = 0) {
  const num = Number(amount || 0);
  return `₱${num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function interpolateBracketPeso(pct, bracket) {
  const cleanPct = Math.min(100, Math.max(0, Math.round(Number(pct) || 0)));
  if (cleanPct <= 0 || !bracket) return 0;
  const minPct = Number(bracket.min_percentage ?? bracket.minPct ?? 0);
  const maxPct = Number(bracket.max_percentage ?? bracket.maxPct ?? 100);
  const minAmt = Number(bracket.min_amount ?? bracket.minAmount ?? 0);
  const maxAmt = Number(bracket.max_amount ?? bracket.maxAmount ?? 0);
  if (maxPct <= minPct) return Math.round(minAmt);
  const ratio = Math.min(1, Math.max(0, (cleanPct - minPct) / (maxPct - minPct)));
  return Math.round(minAmt + ratio * (maxAmt - minAmt));
}

export default function StudentFines() {
  const { profile } = useAuth();
  const [viewMode, setViewMode] = useState('ledger'); // 'ledger' | 'equivalent'
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const [isVisibleToStudents, setIsVisibleToStudents] = useState(false);
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState({
    totalRequiredPoints: 0,
    missedPoints: 0,
    percentage: 0,
    totalFines: 0,
    sanctionType: 'None',
    settlementStatus: 'No Fines',
  });
  const [brackets, setBrackets] = useState([]);
  const [inKindOptions, setInKindOptions] = useState([]);

  const studentName =
    profile?.fullname || profile?.full_name || 'Student';
  const dwccIdDisplay =
    profile?.dwcc_id_number || profile?.idNumber || '';

  const loadStudentFines = useCallback(async () => {
    if (!profile?.department_id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await callProxy('getStudentFinesLedger', {
        departmentId: profile.department_id,
        dwccIdNumber: profile?.dwcc_id_number || undefined,
      });
      const data = res?.data && !Array.isArray(res.data) ? res.data : res || {};
      const visible = Boolean(data.isVisibleToStudents);

      setIsVisibleToStudents(visible);
      setItems(Array.isArray(data.items) ? data.items : []);
      setSummary({
        totalRequiredPoints: Number(data.summary?.totalRequiredPoints ?? 0),
        missedPoints: Number(data.summary?.missedPoints ?? 0),
        percentage: visible ? Number(data.summary?.percentage ?? 0) : 0,
        totalFines: visible ? Number(data.summary?.totalFines ?? 0) : 0,
        sanctionType: visible ? data.summary?.sanctionType || 'None' : 'None',
        settlementStatus: data.summary?.settlementStatus || 'No Fines',
      });
      setBrackets(visible && Array.isArray(data.brackets) ? data.brackets : []);
      setInKindOptions(
        visible && Array.isArray(data.inKindOptions) ? data.inKindOptions : []
      );
      if (!visible) {
        setViewMode('ledger');
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to load event attendance and fines.'
      );
    } finally {
      setLoading(false);
    }
  }, [profile?.department_id, profile?.dwcc_id_number]);

  useEffect(() => {
    loadStudentFines();
  }, [loadStudentFines]);

  const lookupRows = useMemo(() => {
    const sorted = [...brackets].sort(
      (a, b) =>
        Number(a?.min_percentage ?? a?.minPct ?? 0) -
        Number(b?.min_percentage ?? b?.minPct ?? 0)
    );
    const findBracketForPct = (p) =>
      sorted.find(
        (b) =>
          p >= Number(b?.min_percentage ?? b?.minPct ?? 0) &&
          p <= Number(b?.max_percentage ?? b?.maxPct ?? 100)
      ) || null;

    const rows = [];
    for (let leftPct = 1; leftPct <= 50; leftPct += 1) {
      const rightPct = leftPct + 50;
      const leftBr = findBracketForPct(leftPct);
      const rightBr = findBracketForPct(rightPct);
      rows.push({
        leftPct,
        leftAmount: leftBr ? interpolateBracketPeso(leftPct, leftBr) : 0,
        rightPct,
        rightAmount: rightBr ? interpolateBracketPeso(rightPct, rightBr) : 0,
      });
    }
    return rows;
  }, [brackets]);

  const headerRight = (
    <div className="text-right">
      <p className="text-xs font-bold text-gray-900">{studentName}</p>
      {dwccIdDisplay && (
        <p className="text-[11px] text-gray-500">DWCC ID · {dwccIdDisplay}</p>
      )}
    </div>
  );

  return (
    <SidebarLayout
      portalLabel="STUDENT PORTAL"
      navItems={STUDENT_NAV_ITEMS}
      headerRight={headerRight}
      footerTagline="DWCC · Campus management"
    >
      {viewMode === 'equivalent' && isVisibleToStudents ? (
        <div className="space-y-5">
          <button
            type="button"
            onClick={() => setViewMode('ledger')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4B2C] hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Event Attendance &amp; Fines</span>
          </button>

          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#1D4B2C]">
              FINES
            </p>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-0.5">
              Fines Equivalent
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              View fine tiers, percentage equivalents, and accepted in-kind
              contributions.
            </p>
          </div>

          {brackets.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {brackets.map((br) => {
                const minP = br.min_percentage ?? br.minPct ?? 0;
                const maxP = br.max_percentage ?? br.maxPct ?? 0;
                const minA = Number(br.min_amount ?? br.minAmount ?? 0);
                const maxA = Number(br.max_amount ?? br.maxAmount ?? 0);
                return (
                  <div
                    key={br.bracket_id ?? br.id ?? `${minP}-${maxP}`}
                    className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-gray-900">
                        {minP}% – {maxP}%
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-gray-100 text-gray-700 text-[11px] font-semibold">
                        ₱{minA.toLocaleString()} – ₱{maxA.toLocaleString()}
                      </span>
                    </div>
                    <p className="text-xs font-bold text-gray-900">
                      {br.sanction_type || br.sanctionType || 'Monetary'}
                    </p>
                    {br.description && (
                      <p className="text-xs text-gray-500 leading-relaxed">
                        {br.description}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <section className="lg:col-span-2 rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs space-y-3">
              <div>
                <h2 className="text-sm font-bold text-gray-900">
                  Fines &amp; Percentage Lookup Table
                </h2>
                <p className="text-xs text-gray-500">
                  Whole-peso equivalents by attendance missed percentage.
                </p>
              </div>

              <div className="overflow-x-auto border border-gray-100 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-gray-200 text-[11px] font-semibold text-gray-500 bg-[#FAFDFB]">
                      <th className="py-2.5 px-3">Percentage</th>
                      <th className="py-2.5 px-3 text-right">Fine Amount</th>
                      <th className="py-2.5 px-3 border-l border-gray-100">
                        Percentage
                      </th>
                      <th className="py-2.5 px-3 text-right">Fine Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 tabular-nums">
                    {lookupRows.map((row) => (
                      <tr key={row.leftPct} className="hover:bg-[#F7FAF8]">
                        <td className="py-2 px-3 text-gray-700">
                          {row.leftPct}%
                        </td>
                        <td className="py-2 px-3 text-right font-semibold text-[#1D4B2C]">
                          ₱{row.leftAmount.toLocaleString()}
                        </td>
                        <td className="py-2 px-3 text-gray-700 border-l border-gray-100">
                          {row.rightPct}%
                        </td>
                        <td className="py-2 px-3 text-right font-semibold text-[#1D4B2C]">
                          ₱{row.rightAmount.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-2xs space-y-3 h-fit">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-gray-900">
                  Approved In-Kind Options
                </h2>
                <Gift className="w-4 h-4 text-[#1D4B2C]" />
              </div>
              {inKindOptions.length === 0 ? (
                <p className="text-xs text-gray-500">
                  No in-kind items listed for this term.
                </p>
              ) : (
                <ul className="space-y-2 text-xs text-gray-700">
                  {inKindOptions.map((opt) => (
                    <li
                      key={opt}
                      className="flex items-center gap-2 rounded-lg bg-[#FAFDFB] border border-gray-100 px-3 py-2 font-medium"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-[#1D4B2C]" />
                      <span>{opt}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#1D4B2C]">
                FINES
              </p>
              <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-gray-900 mt-0.5">
                Event Attendance &amp; Fines
              </h1>
              <p className="text-xs text-gray-500 mt-1">
                Track your required campus events and view any applicable fines.
              </p>
            </div>

            {isVisibleToStudents && (
              <button
                type="button"
                onClick={() => setViewMode('equivalent')}
                className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-[#1D4B2C] hover:bg-[#153921] text-white text-xs font-semibold shadow-2xs transition-colors shrink-0 cursor-pointer"
              >
                View Fines Equivalent
              </button>
            )}
          </div>

          {!loading && !isVisibleToStudents && (
            <div className="rounded-xl border border-gray-200 bg-[#FAFDFB] px-4 py-3 flex items-center gap-2.5 text-xs text-gray-600">
              <EyeOff className="w-4 h-4 text-gray-500 shrink-0" />
              <span>
                Fine amounts and sanction equivalents are currently hidden by
                your department officers. You can still view your attendance
                status for required events below.
              </span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 font-medium">
              {errorMsg}
            </div>
          )}

          <div className="rounded-2xl border border-gray-200/90 bg-white overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-gray-200 text-[11px] font-semibold text-gray-500 bg-[#FAFDFB]">
                    <th className="py-3.5 px-5">Required Event</th>
                    <th className="py-3.5 px-4">Date</th>
                    <th className="py-3.5 px-4">Attendance Status</th>
                    <th className="py-3.5 px-5 text-right">Fine Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {loading ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="py-10 text-center text-gray-400"
                      >
                        Loading required events...
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="py-10 text-center text-gray-400"
                      >
                        No required events found for your profile and term.
                      </td>
                    </tr>
                  ) : (
                    items.map((row) => {
                      const isAttended =
                        row.attended ||
                        String(row.attendanceStatus).toLowerCase() ===
                          'attended';
                      const rowFine = isVisibleToStudents
                        ? Number(row.fineAmount ?? 0)
                        : 0;

                      return (
                        <tr
                          key={row.event_id}
                          className="hover:bg-[#FAFDFB] transition-colors"
                        >
                          <td className="py-4 px-5 font-medium text-gray-900">
                            {row.title}
                          </td>
                          <td className="py-4 px-4 text-gray-500">
                            {formatShortDate(row.date)}
                          </td>
                          <td className="py-4 px-4">
                            {isAttended ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#E8F5EC] text-[#1D4B2C] text-[11px] font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Attended</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-50 text-red-600 text-[11px] font-semibold">
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Absent</span>
                              </span>
                            )}
                          </td>
                          <td
                            className={`py-4 px-5 text-right tabular-nums ${
                              isVisibleToStudents && rowFine > 0
                                ? 'font-bold text-gray-900'
                                : 'text-gray-500'
                            }`}
                          >
                            {isVisibleToStudents ? (
                              formatPeso(rowFine)
                            ) : (
                              <span className="inline-flex items-center gap-1 text-gray-400">
                                <Lock className="w-3 h-3" />
                                <span>{formatPeso(0)}</span>
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {!loading && items.length > 0 && (
                  <tfoot>
                    <tr className="border-t border-gray-200 bg-white text-xs font-bold">
                      <td colSpan={3} className="py-4 px-5 text-gray-900">
                        Total Fines
                      </td>
                      <td
                        className={`py-4 px-5 text-right tabular-nums ${
                          isVisibleToStudents
                            ? 'text-[#1D4B2C]'
                            : 'text-gray-400'
                        }`}
                      >
                        {isVisibleToStudents
                          ? formatPeso(summary.totalFines)
                          : formatPeso(0)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}
    </SidebarLayout>
  );
}