import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import { Download, Printer, FileSpreadsheet, FileText } from 'lucide-react';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/translations';
import {
  apiRequest,
  downloadAuthenticatedFile,
  formatLkr,
  getSriLankaTodayClient,
} from '../lib/api';
import {
  AlertNotice,
  LoadingPanel,
  MetricStrip,
  PageHeader,
  StatusText,
} from '../components/ui/Primitives';
import type { ProjectSummaryReport } from '../shared/types';

const CHART_COLORS = ['#0f766e', '#0369a1', '#d97706', '#dc2626', '#475569', '#059669'];

async function exportElementToPdf(element: HTMLElement, filename: string): Promise<void> {
  const dataUrl = await toPng(element, {
    backgroundColor: '#ffffff',
    pixelRatio: 2,
    cacheBust: true,
  });
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = reject;
    img.src = dataUrl;
  });

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 10;
  const usableWidth = pageWidth - margin * 2;
  const usableHeight = pageHeight - margin * 2 - 6;

  const imgHeightMm = (img.height * usableWidth) / img.width;
  let heightLeft = imgHeightMm;
  let position = margin;
  let pageNum = 1;

  pdf.addImage(dataUrl, 'PNG', margin, position, usableWidth, imgHeightMm);
  pdf.setFontSize(8);
  pdf.setTextColor(100);
  pdf.text(`Page ${pageNum}`, pageWidth - margin - 14, pageHeight - 5);
  heightLeft -= usableHeight;

  while (heightLeft > 0) {
    position = margin - (imgHeightMm - heightLeft);
    pdf.addPage();
    pageNum += 1;
    pdf.addImage(dataUrl, 'PNG', margin, position, usableWidth, imgHeightMm);
    pdf.setFontSize(8);
    pdf.setTextColor(100);
    pdf.text(`Page ${pageNum}`, pageWidth - margin - 14, pageHeight - 5);
    heightLeft -= usableHeight;
  }

  pdf.save(filename);
}

// ===================== PROJECT SUMMARY REPORT =====================

export function ProjectSummaryReportPage() {
  const { projects, activeProjectId, setActiveProjectId } = useAuth();
  const { t, language } = useI18n();
  const [searchParams] = useSearchParams();
  const reportRef = useRef<HTMLDivElement>(null);

  const [projectId, setProjectId] = useState(
    searchParams.get('projectId') || activeProjectId || projects[0]?.id || '',
  );
  const [preset, setPreset] = useState('current_month');
  const [customDate, setCustomDate] = useState(getSriLankaTodayClient());
  const [startDate, setStartDate] = useState(getSriLankaTodayClient().slice(0, 7) + '-01');
  const [endDate, setEndDate] = useState(getSriLankaTodayClient());

  const [report, setReport] = useState<ProjectSummaryReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId && (activeProjectId || projects[0]?.id)) {
      setProjectId(activeProjectId || projects[0]?.id || '');
    }
  }, [activeProjectId, projects, projectId]);

  const buildQueryString = useCallback(() => {
    const qs = new URLSearchParams({ projectId, preset, lang: language });
    if (preset === 'custom_day') qs.set('date', customDate);
    if (preset === 'custom_range') {
      qs.set('startDate', startDate);
      qs.set('endDate', endDate);
    }
    return qs.toString();
  }, [projectId, preset, language, customDate, startDate, endDate]);

  const loadReport = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ report: ProjectSummaryReport }>(
        `/reports/project-summary?${buildQueryString()}`,
      );
      setReport(res.report);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to generate report.');
    } finally {
      setLoading(false);
    }
  }, [projectId, buildQueryString]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const handleExcelExport = async () => {
    try {
      await downloadAuthenticatedFile(
        `/reports/project-summary/excel?${buildQueryString()}`,
        `${report?.project.code || 'project'}-summary-report.xlsx`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Excel export failed.');
    }
  };

  const handlePdfExport = async () => {
    if (!reportRef.current || !report) return;
    setExportingPdf(true);
    setError(null);
    try {
      await exportElementToPdf(
        reportRef.current,
        `${report.project.code}-summary-report.pdf`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'PDF export failed.');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="no-print space-y-4">
        <PageHeader
          title={t('report.title')}
          subtitle="Historical opening and closing balances are computed strictly as of the selected period boundaries."
          actions={
            report && (
              <>
                <button
                  type="button"
                  onClick={() => void handleExcelExport()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                  <span>{t('common.exportExcel')}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handlePdfExport()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap disabled:opacity-50"
                >
                  <FileText className="w-4 h-4" />
                  <span>{exportingPdf ? 'Building PDF...' : t('common.exportPdf')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
                >
                  <Printer className="w-4 h-4" />
                  <span>{t('common.printReport')}</span>
                </button>
              </>
            )
          }
        />

        {/* Report Controls */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-end gap-3">
          <div className="w-full sm:w-auto sm:min-w-[260px] min-w-0">
            <label htmlFor="rep-project" className="block text-xs font-medium text-slate-600 mb-1">
              {t('common.selectProject')}
            </label>
            <select
              id="rep-project"
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value);
                setActiveProjectId(e.target.value);
              }}
              className="w-full max-w-full h-9 px-3 text-sm border border-slate-300 rounded-md bg-white"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="w-full sm:w-auto min-w-0">
            <label htmlFor="rep-preset" className="block text-xs font-medium text-slate-600 mb-1">
              {t('report.period')}
            </label>
            <select
              id="rep-preset"
              value={preset}
              onChange={(e) => setPreset(e.target.value)}
              className="w-full max-w-full h-9 px-3 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="today">{t('report.preset.today')}</option>
              <option value="custom_day">{t('report.preset.custom_day')}</option>
              <option value="current_month">{t('report.preset.current_month')}</option>
              <option value="previous_month">{t('report.preset.previous_month')}</option>
              <option value="current_year">{t('report.preset.current_year')}</option>
              <option value="custom_range">{t('report.preset.custom_range')}</option>
              <option value="all_time">{t('report.preset.all_time')}</option>
            </select>
          </div>

          {preset === 'custom_day' && (
            <div>
              <label htmlFor="rep-day" className="block text-xs font-medium text-slate-600 mb-1">
                Date
              </label>
              <input
                id="rep-day"
                type="date"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                className="h-9 px-3 text-sm border border-slate-300 rounded-md"
              />
            </div>
          )}

          {preset === 'custom_range' && (
            <>
              <div>
                <label htmlFor="rep-start" className="block text-xs font-medium text-slate-600 mb-1">
                  Start Date
                </label>
                <input
                  id="rep-start"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="h-9 px-3 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="rep-end" className="block text-xs font-medium text-slate-600 mb-1">
                  End Date
                </label>
                <input
                  id="rep-end"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="h-9 px-3 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </>
          )}

          <button
            type="button"
            onClick={() => void loadReport()}
            className="h-9 px-4 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
          >
            Refresh Report
          </button>
        </div>
      </div>

      {error && <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />}
      {loading && <LoadingPanel />}

      {report && !loading && (
        <div
          ref={reportRef}
          className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8 space-y-8 print-full-width"
        >
          {/* A. Report Header & Project Info */}
          <div className="border-b border-slate-200 pb-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-teal-800">{report.organizationName}</div>
              <h2 className="mt-1 text-xl font-bold text-slate-900">
                {t('report.title')}: {report.project.name}
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Code: <span className="font-mono">{report.project.code}</span> · Status:{' '}
                <StatusText status={report.project.status} />
                {report.project.location ? ` · ${report.project.location}` : ''}
              </p>
              {report.project.description && (
                <p className="mt-1.5 text-xs text-slate-600 max-w-2xl">{report.project.description}</p>
              )}
            </div>
            <div className="text-xs text-slate-600 sm:text-right shrink-0 space-y-0.5">
              <div className="font-semibold text-slate-900">
                {t('report.period')}: {report.periodLabel}
              </div>
              <div>Generated: {report.generatedAt.slice(0, 19).replace('T', ' ')} UTC</div>
              <div>Currency: Sri Lankan Rupees (LKR)</div>
            </div>
          </div>

          {/* B. Financial Overview */}
          <section className="space-y-3 print-break-inside-avoid">
            <h3 className="text-sm font-semibold text-slate-900">Financial Overview</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 border border-slate-200 rounded-md overflow-hidden">
              {[
                {
                  label: t('report.openingBalance'),
                  val: formatLkr(report.financialOverview.openingBalanceAtPeriodStartCents),
                  sub:
                    report.financialOverview.newAccountOpeningsInPeriodCents > 0
                      ? `+ New account openings: ${formatLkr(report.financialOverview.newAccountOpeningsInPeriodCents)}`
                      : 'As of period start',
                },
                {
                  label: t('dash.totalCashIncome'),
                  val: formatLkr(report.financialOverview.totalCashIncomeCents),
                  sub: `Ordinary ${formatLkr(report.financialOverview.ordinaryIncomeCents)} + Cash Donations ${formatLkr(report.financialOverview.cashDonationsCents)}`,
                },
                {
                  label: t('dash.totalExpenses'),
                  val: formatLkr(report.financialOverview.totalExpensesCents),
                  sub: `${t('report.netMovement')}: ${formatLkr(report.financialOverview.netExternalCashMovementCents)}`,
                },
                {
                  label: t('report.closingBalance'),
                  val: formatLkr(report.financialOverview.closingBalanceAtPeriodEndCents),
                  sub: `Cash ${formatLkr(report.totalCashAccountsClosingCents)} · Bank ${formatLkr(report.totalBankAccountsClosingCents)}`,
                },
              ].map((m) => (
                <div key={m.label} className="bg-white p-4">
                  <div className="text-xs text-slate-500">{m.label}</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{m.val}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">{m.sub}</div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-slate-50 border border-slate-200 rounded-md p-4 text-xs">
              <div>
                <span className="text-slate-500">Planned Project Budget (Project Lifetime):</span>
                <div className="font-semibold tabular-nums text-sm text-slate-900 mt-0.5">
                  {formatLkr(report.financialOverview.lifetimeBudget.plannedBudgetCents)}
                </div>
              </div>
              <div>
                <span className="text-slate-500">Lifetime Actual Expenses / Utilization:</span>
                <div className="font-semibold tabular-nums text-sm text-slate-900 mt-0.5">
                  {formatLkr(report.financialOverview.lifetimeBudget.actualExpensesCents)} (
                  {report.financialOverview.lifetimeBudget.utilizationPercent ?? 0}%)
                </div>
              </div>
              <div>
                <span className="text-slate-500">Remaining Project Budget (Lifetime):</span>
                <div
                  className={`font-semibold tabular-nums text-sm mt-0.5 ${
                    report.financialOverview.lifetimeBudget.isOverrun ? 'text-red-700' : 'text-emerald-700'
                  }`}
                >
                  {formatLkr(report.financialOverview.lifetimeBudget.remainingBudgetCents)}
                </div>
              </div>
            </div>
          </section>

          {/* C. Account Balances */}
          <section className="space-y-3 print-break-inside-avoid">
            <h3 className="text-sm font-semibold text-slate-900">{t('report.accountBalances')}</h3>
            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-left font-medium px-3 py-2.5">Account</th>
                    <th className="text-right font-medium px-3 py-2.5">Opening</th>
                    <th className="text-right font-medium px-3 py-2.5">Income</th>
                    <th className="text-right font-medium px-3 py-2.5">Cash Don.</th>
                    <th className="text-right font-medium px-3 py-2.5">Expenses</th>
                    <th className="text-right font-medium px-3 py-2.5">Trf In</th>
                    <th className="text-right font-medium px-3 py-2.5">Trf Out</th>
                    <th className="text-right font-medium px-3 py-2.5">Adj.</th>
                    <th className="text-right font-medium px-3 py-2.5">Closing</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.accountBalances.map((a) => (
                    <tr key={a.accountId}>
                      <td className="px-3 py-2.5 font-medium text-slate-900">
                        {a.accountName} <span className="text-slate-400">({a.accountType})</span>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {formatLkr(a.openingBalanceAtPeriodStartCents + a.newOpeningInPeriodCents, false)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">
                        {formatLkr(a.incomeCents, false)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">
                        {formatLkr(a.cashDonationsCents, false)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-red-700">
                        {formatLkr(a.expensesCents, false)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">
                        {formatLkr(a.transfersInCents, false)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">
                        {formatLkr(a.transfersOutCents, false)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">
                        {formatLkr(a.adjustmentsCents, false)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-slate-900">
                        {formatLkr(a.closingBalanceAtPeriodEndCents, false)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* D & E. Charts + Income / Expense Analysis */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 print-break-inside-avoid">
            <div className="border border-slate-200 rounded-md p-4">
              <h4 className="text-xs font-semibold text-slate-900 mb-3">Income vs. Expenses Trend</h4>
              <div className="h-56">
                {report.monthlyTrend.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-400">
                    No activity in this period.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={report.monthlyTrend.map((m) => ({
                        month: m.month,
                        Income: m.totalIncomeCents / 100,
                        Expenses: m.expensesCents / 100,
                      }))}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="Income" fill="#0f766e" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                      <Bar dataKey="Expenses" fill="#dc2626" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            <div className="border border-slate-200 rounded-md p-4">
              <h4 className="text-xs font-semibold text-slate-900 mb-3">{t('report.expenseAnalysis')}</h4>
              <div className="h-56">
                {report.expenseByCategory.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-400">
                    No expenses recorded in this period.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={report.expenseByCategory.map((e) => ({
                          name: e.categoryName,
                          value: e.amountCents / 100,
                        }))}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        outerRadius={72}
                        isAnimationActive={false}
                      >
                        {report.expenseByCategory.map((_, i) => (
                          <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 print-break-inside-avoid">
            <div>
              <h4 className="text-xs font-semibold text-slate-900 mb-2">{t('report.incomeAnalysis')}</h4>
              <table className="w-full text-xs border border-slate-200 rounded-md">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-left px-3 py-2">Category</th>
                    <th className="text-right px-3 py-2">Count</th>
                    <th className="text-right px-3 py-2">Amount (LKR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.incomeByCategory.map((c) => (
                    <tr key={c.categoryName}>
                      <td className="px-3 py-2 font-medium">{c.categoryName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{c.count}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                        {formatLkr(c.amountCents)}
                      </td>
                    </tr>
                  ))}
                  {report.incomeByCategory.length === 0 && (
                    <tr>
                      <td colSpan={3} className="px-3 py-4 text-center text-slate-400">
                        {t('common.noData')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div>
              <h4 className="text-xs font-semibold text-slate-900 mb-2">Expense Categories</h4>
              <table className="w-full text-xs border border-slate-200 rounded-md">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-left px-3 py-2">Category</th>
                    <th className="text-right px-3 py-2">Share</th>
                    <th className="text-right px-3 py-2">Amount (LKR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.expenseByCategory.map((c) => (
                    <tr key={c.categoryName}>
                      <td className="px-3 py-2 font-medium">{c.categoryName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{c.sharePercent}%</td>
                      <td className="px-3 py-2 text-right tabular-nums text-red-700">
                        {formatLkr(c.amountCents)}
                      </td>
                    </tr>
                  ))}
                  {report.expenseByCategory.length === 0 && (
                    <tr>
                      <td colSpan={3} className="px-3 py-4 text-center text-slate-400">
                        {t('common.noData')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* F. Donation Analysis */}
          <section className="space-y-3 print-break-inside-avoid">
            <h3 className="text-sm font-semibold text-slate-900">{t('report.donationAnalysis')}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                <div className="text-slate-500">Cash Donations Total</div>
                <div className="text-sm font-semibold tabular-nums mt-0.5 text-emerald-700">
                  {formatLkr(report.donations.totalCashDonationCents)}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                <div className="text-slate-500">Cash Donation Count</div>
                <div className="text-sm font-semibold tabular-nums mt-0.5">{report.donations.cashDonationCount}</div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                <div className="text-slate-500">Item Donations (Non-Cash Est.)</div>
                <div className="text-sm font-semibold tabular-nums mt-0.5">
                  {formatLkr(report.donations.totalItemDonationEstimatedCents)}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                <div className="text-slate-500">Item Donation Count</div>
                <div className="text-sm font-semibold tabular-nums mt-0.5">{report.donations.itemDonationCount}</div>
              </div>
            </div>

            {report.donations.itemsBreakdown.length > 0 && (
              <table className="w-full text-xs border border-slate-200 rounded-md">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-left px-3 py-2">Donated Item (Non-Cash)</th>
                    <th className="text-right px-3 py-2">Total Quantity</th>
                    <th className="text-right px-3 py-2">Estimated Value (LKR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.donations.itemsBreakdown.map((item) => (
                    <tr key={`${item.itemName}-${item.unit}`}>
                      <td className="px-3 py-2 font-medium">{item.itemName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {item.totalQuantity} {item.unit}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatLkr(item.estimatedTotalCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* H. Detailed Transactions */}
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {t('report.detailedTransactions')} ({report.transactions.length})
            </h3>
            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">{t('common.date')}</th>
                    <th className="text-left font-medium px-3 py-2">{t('common.reference')}</th>
                    <th className="text-left font-medium px-3 py-2">Type</th>
                    <th className="text-left font-medium px-3 py-2">{t('common.category')}</th>
                    <th className="text-left font-medium px-3 py-2">{t('common.description')}</th>
                    <th className="text-left font-medium px-3 py-2">{t('common.account')}</th>
                    <th className="text-right font-medium px-3 py-2">{t('common.amount')}</th>
                    <th className="text-left font-medium px-3 py-2">{t('common.status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.transactions.map((tx) => (
                    <tr key={tx.id}>
                      <td className="px-3 py-2 tabular-nums whitespace-nowrap">{tx.date}</td>
                      <td className="px-3 py-2 font-mono whitespace-nowrap">{tx.referenceNumber}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{t(`tx.${tx.type}`)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{tx.categoryName}</td>
                      <td className="px-3 py-2">{tx.description}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{tx.accountName}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium whitespace-nowrap">
                        {formatLkr(tx.amountCents)}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <StatusText status={tx.status} />
                      </td>
                    </tr>
                  ))}
                  {report.transactions.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-3 py-6 text-center text-slate-400">
                        {t('common.noData')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

// ===================== DETAILED FINANCIAL REPORTS (LEDGER EXPLORER) =====================

export function DetailedReportsPage() {
  const { projects } = useAuth();
  const { t } = useI18n();
  const [projectId, setProjectId] = useState('');
  const [type, setType] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [summary, setSummary] = useState({ postedIncomeCents: 0, postedExpenseCents: 0 });
  const [rows, setRows] = useState<Array<{
    id: string;
    transactionDate: string;
    referenceNumber: string;
    type: string;
    projectName: string;
    categoryName: string;
    accountName: string;
    description: string;
    amountCents: number;
    status: string;
    createdByName: string;
  }>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const qs = new URLSearchParams({ page: String(page), pageSize: '50' });
    if (projectId) qs.set('projectId', projectId);
    if (type) qs.set('type', type);
    if (dateFrom) qs.set('dateFrom', dateFrom);
    if (dateTo) qs.set('dateTo', dateTo);
    apiRequest<{
      transactions: typeof rows;
      summary?: { postedIncomeCents: number; postedExpenseCents: number };
      pagination?: { total: number; totalPages: number };
    }>(`/transactions?${qs.toString()}`)
      .then((res) => {
        setRows(res.transactions);
        setTotal(res.pagination?.total ?? res.transactions.length);
        setTotalPages(res.pagination?.totalPages ?? 1);
        if (res.summary) {
          setSummary(res.summary);
        } else {
          const inc = res.transactions
            .filter((r) => r.status === 'POSTED' && (r.type === 'INCOME' || r.type === 'CASH_DONATION'))
            .reduce((s, r) => s + r.amountCents, 0);
          const exp = res.transactions
            .filter((r) => r.status === 'POSTED' && r.type === 'EXPENSE')
            .reduce((s, r) => s + r.amountCents, 0);
          setSummary({ postedIncomeCents: inc, postedExpenseCents: exp });
        }
      })
      .finally(() => setLoading(false));
  }, [projectId, type, dateFrom, dateTo, page]);

  const postedIncome = summary.postedIncomeCents;
  const postedExpense = summary.postedExpenseCents;

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('nav.detailedReports')}
        subtitle="Cross-filter posted and voided transactions across your authorized projects."
      />
      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <select
          aria-label="Filter by project"
          value={projectId}
          onChange={(e) => {
            setProjectId(e.target.value);
            setPage(1);
          }}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="">{t('common.allProjects')}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} — {p.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by type"
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setPage(1);
          }}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="">All Types</option>
          <option value="INCOME">Income</option>
          <option value="CASH_DONATION">Cash Donations</option>
          <option value="EXPENSE">Expenses</option>
        </select>
        <input
          type="date"
          aria-label="From date"
          value={dateFrom}
          onChange={(e) => {
            setDateFrom(e.target.value);
            setPage(1);
          }}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md"
        />
        <input
          type="date"
          aria-label="To date"
          value={dateTo}
          onChange={(e) => {
            setDateTo(e.target.value);
            setPage(1);
          }}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md"
        />
      </div>

      <MetricStrip
        items={[
          { label: 'Matching Records', value: String(total) },
          { label: 'Filtered Cash Inflows (Posted)', value: formatLkr(postedIncome), tone: 'positive' },
          { label: 'Filtered Expenses (Posted)', value: formatLkr(postedExpense), tone: 'negative' },
          { label: 'Filtered Net Movement', value: formatLkr(postedIncome - postedExpense) },
        ]}
      />

      {loading ? (
        <LoadingPanel />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">Date</th>
                  <th className="text-left font-medium px-4 py-2.5">Reference</th>
                  <th className="text-left font-medium px-4 py-2.5">Project</th>
                  <th className="text-left font-medium px-4 py-2.5">Type & Category</th>
                  <th className="text-left font-medium px-4 py-2.5">Description</th>
                  <th className="text-right font-medium px-4 py-2.5">Amount</th>
                  <th className="text-left font-medium px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 tabular-nums whitespace-nowrap text-slate-600">{r.transactionDate}</td>
                    <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">{r.referenceNumber}</td>
                    <td className="px-4 py-2.5 text-xs">{r.projectName}</td>
                    <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                      {t(`tx.${r.type}`)} · {r.categoryName}
                    </td>
                    <td className="px-4 py-2.5 max-w-xs truncate">{r.description}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums font-medium whitespace-nowrap">
                      {formatLkr(r.amountCents)}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <StatusText status={r.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
              <span>
                Page {page} of {totalPages} ({total} total)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ===================== ORGANIZATION REPORTS (SUPER ADMIN ONLY) =====================

export function OrganizationReportsPage() {
  const { t } = useI18n();
  const reportRef = useRef<HTMLDivElement>(null);
  const [preset, setPreset] = useState('all_time');
  const [statusFilter, setStatusFilter] = useState('');
  const [report, setReport] = useState<{
    organizationName: string;
    generatedAt: string;
    periodLabel: string;
    totals: {
      openingBalanceCents: number;
      newAccountOpeningsCents?: number;
      ordinaryIncomeCents: number;
      cashDonationsCents: number;
      totalCashIncomeCents: number;
      totalExpensesCents: number;
      adjustmentsCents?: number;
      closingBalanceCents: number;
      totalCashAccountsCents: number;
      totalBankAccountsCents: number;
      totalItemDonationEstimatedCents: number;
      totalPlannedBudgetCents: number;
      totalLifetimeExpensesCents: number;
    };
    projects: Array<{
      projectId: string;
      code: string;
      name: string;
      status: string;
      openingBalanceCents: number;
      newAccountOpeningsCents?: number;
      ordinaryIncomeCents: number;
      cashDonationsCents: number;
      totalCashIncomeCents: number;
      totalExpensesCents: number;
      adjustmentsCents?: number;
      closingBalanceCents: number;
      itemDonationEstimatedCents: number;
      lifetimeBudget: { plannedBudgetCents: number; utilizationPercent: number | null; isOverrun: boolean };
    }>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ preset });
      if (statusFilter) qs.set('status', statusFilter);
      const res = await apiRequest<{ report: NonNullable<typeof report> }>(
        `/reports/organization?${qs.toString()}`,
      );
      setReport(res.report);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load organization report.');
    } finally {
      setLoading(false);
    }
  }, [preset, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleExcel = async () => {
    const qs = new URLSearchParams({ preset });
    if (statusFilter) qs.set('status', statusFilter);
    await downloadAuthenticatedFile(
      `/reports/organization/excel?${qs.toString()}`,
      'organization-financial-report.xlsx',
    );
  };

  return (
    <div className="space-y-6">
      <div className="no-print space-y-4">
        <PageHeader
          title={t('nav.orgReports')}
          subtitle="Consolidated organization-wide financial position across all projects without double-counting transfers or cash donations."
          actions={
            report && (
              <>
                <button
                  type="button"
                  onClick={() => void handleExcel()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  <Download className="w-4 h-4 text-emerald-700" />
                  <span>{t('common.exportExcel')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => reportRef.current && void exportElementToPdf(reportRef.current, 'organization-financial-report.pdf')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md"
                >
                  <FileText className="w-4 h-4" />
                  <span>{t('common.exportPdf')}</span>
                </button>
              </>
            )
          }
        />

        <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap gap-3">
          <select
            aria-label="Organization report period"
            value={preset}
            onChange={(e) => setPreset(e.target.value)}
            className="h-9 px-3 text-sm border border-slate-300 rounded-md bg-white"
          >
            <option value="all_time">{t('report.preset.all_time')}</option>
            <option value="current_year">{t('report.preset.current_year')}</option>
            <option value="current_month">{t('report.preset.current_month')}</option>
            <option value="previous_month">{t('report.preset.previous_month')}</option>
          </select>
          <select
            aria-label="Filter projects by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 px-3 text-sm border border-slate-300 rounded-md bg-white"
          >
            <option value="">All Project Statuses</option>
            <option value="ACTIVE">{t('common.active')}</option>
            <option value="COMPLETED">{t('common.completed')}</option>
            <option value="ARCHIVED">{t('common.archived')}</option>
          </select>
        </div>
      </div>

      {error && <AlertNotice type="error" message={error} />}
      {loading && <LoadingPanel />}

      {report && !loading && (
        <div ref={reportRef} className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
          <div className="border-b border-slate-200 pb-4 flex justify-between items-start gap-4">
            <div>
              <div className="text-xs font-semibold text-teal-800">{report.organizationName}</div>
              <h2 className="text-lg font-bold text-slate-900 mt-0.5">Consolidated Financial Report</h2>
            </div>
            <div className="text-xs text-slate-600 text-right">
              <div className="font-medium text-slate-900">{report.periodLabel}</div>
              <div>Generated: {report.generatedAt.slice(0, 19).replace('T', ' ')} UTC</div>
            </div>
          </div>

          <MetricStrip
            items={[
              {
                label: 'Consolidated Closing Balance',
                value: formatLkr(report.totals.closingBalanceCents),
                subtext: `Cash ${formatLkr(report.totals.totalCashAccountsCents)} · Bank ${formatLkr(report.totals.totalBankAccountsCents)}`,
              },
              {
                label: 'Total Cash Income',
                value: formatLkr(report.totals.totalCashIncomeCents),
                subtext: `Ordinary ${formatLkr(report.totals.ordinaryIncomeCents)} + Cash Donations ${formatLkr(report.totals.cashDonationsCents)}`,
                tone: 'positive',
              },
              {
                label: 'Total Expenses',
                value: formatLkr(report.totals.totalExpensesCents),
                tone: 'negative',
              },
              {
                label: 'Item Donations (Non-Cash Est.)',
                value: formatLkr(report.totals.totalItemDonationEstimatedCents),
              },
            ]}
          />

          <div className="overflow-x-auto border border-slate-200 rounded-md">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="text-left font-medium px-3 py-2.5">Project</th>
                  <th className="text-left font-medium px-3 py-2.5">Status</th>
                  <th className="text-right font-medium px-3 py-2.5">Opening</th>
                  <th className="text-right font-medium px-3 py-2.5">Cash Income</th>
                  <th className="text-right font-medium px-3 py-2.5">Expenses</th>
                  <th className="text-right font-medium px-3 py-2.5">Closing Balance</th>
                  <th className="text-right font-medium px-3 py-2.5">Item Est.</th>
                  <th className="text-right font-medium px-3 py-2.5">Budget Util.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.projects.map((p) => (
                  <tr key={p.projectId}>
                    <td className="px-3 py-2.5 font-medium text-slate-900">
                      {p.code} — {p.name}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusText status={p.status} />
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatLkr(p.openingBalanceCents + (p.newAccountOpeningsCents ?? 0) + (p.adjustmentsCents ?? 0), false)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">
                      {formatLkr(p.totalCashIncomeCents, false)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-red-700">
                      {formatLkr(p.totalExpensesCents, false)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-semibold">
                      {formatLkr(p.closingBalanceCents, false)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatLkr(p.itemDonationEstimatedCents, false)}
                    </td>
                    <td className={`px-3 py-2.5 text-right tabular-nums ${p.lifetimeBudget.isOverrun ? 'text-red-700 font-semibold' : ''}`}>
                      {p.lifetimeBudget.utilizationPercent !== null ? `${p.lifetimeBudget.utilizationPercent}%` : '—'}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-semibold text-slate-900">
                  <td className="px-3 py-2.5" colSpan={2}>
                    GRAND TOTAL (LKR)
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatLkr(
                      report.totals.openingBalanceCents +
                        (report.totals.newAccountOpeningsCents ?? 0) +
                        (report.totals.adjustmentsCents ?? 0),
                      false,
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatLkr(report.totals.totalCashIncomeCents, false)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatLkr(report.totals.totalExpensesCents, false)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatLkr(report.totals.closingBalanceCents, false)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatLkr(report.totals.totalItemDonationEstimatedCents, false)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">—</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
