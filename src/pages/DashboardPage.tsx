import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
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
import { Plus, FileBarChart2, AlertTriangle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/translations';
import { apiRequest, formatLkr } from '../lib/api';
import {
  AlertNotice,
  LoadingPanel,
  MetricStrip,
  PageHeader,
  StatusText,
} from '../components/ui/Primitives';

const CHART_COLORS = ['#0f766e', '#0369a1', '#d97706', '#dc2626', '#475569', '#059669'];

interface UserDashboardPayload {
  role: 'USER';
  assignedProjects: Array<{ id: string; code: string; name: string; status: string; location?: string }>;
  personalTotals: {
    transactionCount: number;
    myIncomeCents: number;
    myExpensesCents: number;
    myCashDonationsCents: number;
    myItemDonationCount: number;
    myItemDonationEstimatedCents: number;
  };
  recentActivity: Array<{
    id: string;
    referenceNumber: string;
    date: string;
    type: string;
    description: string;
    projectName: string;
    amountCents: number;
    status: string;
  }>;
}

interface AdminDashboardPayload {
  role: 'ADMIN';
  assignedProjects: Array<{ id: string; code: string; name: string; status: string }>;
  selectedProjectId: string | null;
  totals: {
    availableBalanceCents: number;
    ordinaryIncomeCents: number;
    cashDonationsCents: number;
    totalCashIncomeCents: number;
    totalExpensesCents: number;
    itemDonationCount: number;
    itemDonationsEstimatedCents: number;
    budget: {
      plannedBudgetCents: number;
      actualExpensesCents: number;
      remainingBudgetCents: number;
      utilizationPercent: number | null;
      overrunCents: number;
      isOverrun: boolean;
    };
  };
  accountBalances: Array<{
    accountId: string;
    accountName: string;
    accountType: string;
    projectName: string;
    availableBalanceCents: number;
  }>;
  monthlyTrend: Array<{ month: string; incomeCents: number; expensesCents: number }>;
  expenseByCategory: Array<{ categoryName: string; amountCents: number }>;
  recentTransactions: Array<{
    id: string;
    referenceNumber: string;
    date: string;
    type: string;
    description: string;
    projectName: string;
    accountName: string;
    amountCents: number;
    status: string;
    createdByName: string;
  }>;
}

interface SuperAdminDashboardPayload {
  role: 'SUPER_ADMIN';
  projectCounts: { total: number; active: number; completed: number; archived: number };
  userCounts: { total: number; active: number; superAdmins: number; admins: number; volunteers: number };
  totals: {
    availableBalanceCents: number;
    ordinaryIncomeCents: number;
    cashDonationsCents: number;
    totalCashIncomeCents: number;
    totalExpensesCents: number;
    itemDonationCount: number;
    itemDonationsEstimatedCents: number;
    overallBudget: {
      plannedBudgetCents: number;
      actualExpensesCents: number;
      remainingBudgetCents: number;
      utilizationPercent: number | null;
      overrunCents: number;
      isOverrun: boolean;
    };
  };
  budgetOverrunProjects: Array<{
    projectId: string;
    code: string;
    name: string;
    budget: { overrunCents: number; utilizationPercent: number | null };
  }>;
  projectComparisons: Array<{
    projectId: string;
    code: string;
    name: string;
    status: string;
    availableBalanceCents: number;
    totalCashIncomeCents: number;
    totalExpensesCents: number;
    cashDonationsCents: number;
    itemDonationEstimatedCents: number;
    budget: { plannedBudgetCents: number; remainingBudgetCents: number; utilizationPercent: number | null; isOverrun: boolean };
  }>;
  monthlyTrend: Array<{ month: string; incomeCents: number; expensesCents: number }>;
  expenseByCategory: Array<{ categoryName: string; amountCents: number }>;
  recentTransactions: Array<{
    id: string;
    referenceNumber: string;
    date: string;
    type: string;
    description: string;
    projectName: string;
    accountName: string;
    amountCents: number;
    status: string;
    createdByName: string;
  }>;
}

type DashboardData = UserDashboardPayload | AdminDashboardPayload | SuperAdminDashboardPayload;

export function DashboardPage() {
  const { user, activeProjectId } = useAuth();
  const { t } = useI18n();
  const [adminScopeProject, setAdminScopeProject] = useState<string>('');
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    const query = user?.role === 'ADMIN' && adminScopeProject ? `?projectId=${encodeURIComponent(adminScopeProject)}` : '';
    apiRequest<DashboardData>(`/dashboard${query}`)
      .then(setData)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Failed to load dashboard.'))
      .finally(() => setLoading(false));
  }, [user?.role, adminScopeProject]);

  if (loading) return <LoadingPanel />;
  if (error) return <AlertNotice type="error" message={error} />;
  if (!data) return null;

  // ===================== USER DASHBOARD =====================
  if (data.role === 'USER') {
    return (
      <div className="space-y-6">
        <PageHeader
          title={t('dash.myTransactionsTitle')}
          subtitle={t('dash.myTransactionsNote')}
          actions={
            <>
              <Link
                to="/income/new"
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
              >
                {t('tx.addIncome')}
              </Link>
              <Link
                to="/expenses/new"
                className="px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
              >
                {t('tx.addExpense')}
              </Link>
            </>
          }
        />

        <MetricStrip
          items={[
            { label: t('dash.txCreated'), value: String(data.personalTotals.transactionCount) },
            { label: t('dash.myIncome'), value: formatLkr(data.personalTotals.myIncomeCents), tone: 'positive' },
            { label: t('dash.myExpenses'), value: formatLkr(data.personalTotals.myExpensesCents), tone: 'negative' },
            {
              label: t('dash.myCashDonations'),
              value: formatLkr(data.personalTotals.myCashDonationsCents),
              subtext: `${t('dash.myItemDonations')}: ${formatLkr(data.personalTotals.myItemDonationEstimatedCents)} (${data.personalTotals.myItemDonationCount})`,
            },
          ]}
        />

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Quick Actions & Assigned Projects */}
          <div className="space-y-6">
            <section className="bg-white border border-slate-200 rounded-lg p-5">
              <h2 className="text-sm font-semibold text-slate-900 mb-3">{t('dash.quickActions')}</h2>
              <div className="grid grid-cols-1 gap-2">
                <Link
                  to="/income/new"
                  className="flex items-center justify-between px-3.5 py-2.5 text-sm font-medium text-slate-800 border border-slate-200 rounded-md hover:border-teal-600 hover:text-teal-800"
                >
                  <span>{t('tx.addIncome')}</span>
                  <Plus className="w-4 h-4" />
                </Link>
                <Link
                  to="/expenses/new"
                  className="flex items-center justify-between px-3.5 py-2.5 text-sm font-medium text-slate-800 border border-slate-200 rounded-md hover:border-teal-600 hover:text-teal-800"
                >
                  <span>{t('tx.addExpense')}</span>
                  <Plus className="w-4 h-4" />
                </Link>
                <Link
                  to="/cash-donations/new"
                  className="flex items-center justify-between px-3.5 py-2.5 text-sm font-medium text-slate-800 border border-slate-200 rounded-md hover:border-teal-600 hover:text-teal-800"
                >
                  <span>{t('tx.addCashDonation')}</span>
                  <Plus className="w-4 h-4" />
                </Link>
                <Link
                  to="/item-donations/new"
                  className="flex items-center justify-between px-3.5 py-2.5 text-sm font-medium text-slate-800 border border-slate-200 rounded-md hover:border-teal-600 hover:text-teal-800"
                >
                  <span>{t('tx.addItemDonation')}</span>
                  <Plus className="w-4 h-4" />
                </Link>
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-lg p-5">
              <h2 className="text-sm font-semibold text-slate-900 mb-3">{t('nav.myProjects')}</h2>
              {data.assignedProjects.length === 0 ? (
                <p className="text-sm text-slate-500">No projects assigned to your account yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {data.assignedProjects.map((p) => (
                    <li key={p.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <Link
                          to={`/projects/${p.id}`}
                          className="text-sm font-medium text-teal-800 hover:underline block truncate"
                        >
                          {p.name}
                        </Link>
                        <div className="text-xs text-slate-500">
                          {p.code}
                          {p.location ? ` · ${p.location}` : ''}
                        </div>
                      </div>
                      <StatusText status={p.status} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Personal Recent Activity */}
          <section className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">{t('dash.recentTransactions')}</h2>
              <Link to="/expenses" className="text-xs font-medium text-teal-700 hover:underline">
                View All
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">{t('common.date')}</th>
                    <th className="text-left font-medium px-4 py-2.5">{t('common.reference')}</th>
                    <th className="text-left font-medium px-4 py-2.5">{t('common.description')}</th>
                    <th className="text-right font-medium px-4 py-2.5">{t('common.amount')}</th>
                    <th className="text-left font-medium px-4 py-2.5">{t('common.status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.recentActivity.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                        {t('common.noData')}
                      </td>
                    </tr>
                  ) : (
                    data.recentActivity.map((tx) => (
                      <tr key={tx.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 tabular-nums whitespace-nowrap text-slate-600">{tx.date}</td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {tx.referenceNumber}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="text-slate-900 font-medium truncate max-w-xs">{tx.description}</div>
                          <div className="text-xs text-slate-500">
                            {tx.projectName} · {t(`tx.${tx.type}`)}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-medium whitespace-nowrap">
                          {formatLkr(tx.amountCents)}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <StatusText status={tx.status} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    );
  }

  // ===================== ADMIN DASHBOARD =====================
  if (data.role === 'ADMIN') {
    const monthlyChart = data.monthlyTrend.map((m) => ({
      month: m.month,
      Income: m.incomeCents / 100,
      Expenses: m.expensesCents / 100,
    }));
    const catChart = data.expenseByCategory.map((c) => ({
      name: c.categoryName,
      value: c.amountCents / 100,
    }));

    return (
      <div className="space-y-6">
        <PageHeader
          title={t('nav.dashboard')}
          subtitle="Assigned projects financial overview and account balances"
          actions={
            <>
              <select
                aria-label="Filter dashboard by assigned project"
                value={adminScopeProject}
                onChange={(e) => setAdminScopeProject(e.target.value)}
                className="h-9 px-3 text-xs font-medium bg-white border border-slate-300 rounded-md"
              >
                <option value="">{t('common.allProjects')}</option>
                {data.assignedProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
              <Link
                to={`/reports/project-summary${adminScopeProject || activeProjectId ? `?projectId=${adminScopeProject || activeProjectId}` : ''}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
              >
                <FileBarChart2 className="w-3.5 h-3.5" />
                <span>{t('common.generateReport')}</span>
              </Link>
            </>
          }
        />

        <MetricStrip
          items={[
            { label: t('dash.availableBalance'), value: formatLkr(data.totals.availableBalanceCents) },
            {
              label: t('dash.totalCashIncome'),
              value: formatLkr(data.totals.totalCashIncomeCents),
              subtext: `${t('dash.ordinaryIncome')}: ${formatLkr(data.totals.ordinaryIncomeCents)} · ${t('dash.cashDonations')}: ${formatLkr(data.totals.cashDonationsCents)}`,
              tone: 'positive',
            },
            {
              label: t('dash.totalExpenses'),
              value: formatLkr(data.totals.totalExpensesCents),
              subtext: `${t('dash.plannedBudget')}: ${formatLkr(data.totals.budget.plannedBudgetCents)}`,
              tone: 'negative',
            },
            {
              label: t('dash.itemDonationsEst'),
              value: formatLkr(data.totals.itemDonationsEstimatedCents),
              subtext: `${data.totals.itemDonationCount} non-cash records (excluded from cash)`,
            },
          ]}
        />

        {data.totals.budget.isOverrun && (
          <AlertNotice
            type="warning"
            message={`Budget Overrun Alert: Lifetime expenses exceed planned budget by ${formatLkr(data.totals.budget.overrunCents)}.`}
          />
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="text-sm font-semibold text-slate-900 mb-4">{t('dash.monthlyTrend')}</h2>
            <div className="h-64">
              {monthlyChart.length === 0 ? (
                <div className="h-full flex items-center justify-center text-sm text-slate-400">
                  {t('common.noData')}
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthlyChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip formatter={(v) => `LKR ${Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`} />
                    <Legend />
                    <Bar dataKey="Income" fill="#0f766e" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="Expenses" fill="#dc2626" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="text-sm font-semibold text-slate-900 mb-4">{t('dash.expenseBreakdown')}</h2>
            <div className="h-64">
              {catChart.length === 0 ? (
                <div className="h-full flex items-center justify-center text-sm text-slate-400">
                  {t('common.noData')}
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={catChart} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={85} isAnimationActive={false}>
                      {catChart.map((_, i) => (
                        <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v) => `LKR ${Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`} />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
          </section>
        </div>

        {/* Account Balances + Recent Transactions */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">{t('nav.accounts')}</h2>
            </div>
            <ul className="divide-y divide-slate-100">
              {data.accountBalances.map((a) => (
                <li key={a.accountId} className="px-5 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">{a.accountName}</div>
                    <div className="text-xs text-slate-500 truncate">
                      {a.projectName} · {a.accountType}
                    </div>
                  </div>
                  <div className="text-sm font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                    {formatLkr(a.availableBalanceCents)}
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">{t('dash.recentTransactions')}</h2>
              <Link to="/reports/detailed" className="text-xs font-medium text-teal-700 hover:underline">
                Detailed Ledger
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">{t('common.date')}</th>
                    <th className="text-left font-medium px-4 py-2.5">{t('common.description')}</th>
                    <th className="text-left font-medium px-4 py-2.5">{t('common.account')}</th>
                    <th className="text-right font-medium px-4 py-2.5">{t('common.amount')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.recentTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 tabular-nums whitespace-nowrap text-slate-600">{tx.date}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900 truncate max-w-xs">{tx.description}</div>
                        <div className="text-xs text-slate-500">
                          {tx.referenceNumber} · {t(`tx.${tx.type}`)} · {tx.createdByName}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600 whitespace-nowrap">{tx.accountName}</td>
                      <td className={`px-4 py-2.5 text-right tabular-nums font-medium whitespace-nowrap ${tx.type === 'EXPENSE' ? 'text-red-700' : 'text-emerald-700'}`}>
                        {tx.type === 'EXPENSE' ? '-' : '+'}
                        {formatLkr(tx.amountCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    );
  }

  // ===================== SUPER ADMIN DASHBOARD =====================
  const monthlyChart = data.monthlyTrend.map((m) => ({
    month: m.month,
    Income: m.incomeCents / 100,
    Expenses: m.expensesCents / 100,
  }));
  const catChart = data.expenseByCategory.map((c) => ({
    name: c.categoryName,
    value: c.amountCents / 100,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.dashboard')}
        subtitle={`${data.projectCounts.total} projects (${data.projectCounts.active} active, ${data.projectCounts.completed} completed, ${data.projectCounts.archived} archived) · ${data.userCounts.active}/${data.userCounts.total} active users`}
        actions={
          <>
            <Link
              to="/projects/new"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Project</span>
            </Link>
            <Link
              to="/reports/organization"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
            >
              <FileBarChart2 className="w-3.5 h-3.5" />
              <span>{t('nav.orgReports')}</span>
            </Link>
          </>
        }
      />

      <MetricStrip
        items={[
          {
            label: t('dash.availableBalance'),
            value: formatLkr(data.totals.availableBalanceCents),
            subtext: 'Sum of all project cash & bank accounts',
          },
          {
            label: t('dash.totalCashIncome'),
            value: formatLkr(data.totals.totalCashIncomeCents),
            subtext: `${t('dash.ordinaryIncome')}: ${formatLkr(data.totals.ordinaryIncomeCents)} · ${t('dash.cashDonations')}: ${formatLkr(data.totals.cashDonationsCents)}`,
            tone: 'positive',
          },
          {
            label: t('dash.totalExpenses'),
            value: formatLkr(data.totals.totalExpensesCents),
            subtext: `${t('dash.budgetUtilization')}: ${data.totals.overallBudget.utilizationPercent ?? 0}% of ${formatLkr(data.totals.overallBudget.plannedBudgetCents)}`,
            tone: 'negative',
          },
          {
            label: t('dash.itemDonationsEst'),
            value: formatLkr(data.totals.itemDonationsEstimatedCents),
            subtext: `${data.totals.itemDonationCount} non-cash donations (reported separately)`,
          },
        ]}
      />

      {data.budgetOverrunProjects.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-sm text-amber-900">
            <span className="font-semibold">Projects exceeding planned budget: </span>
            {data.budgetOverrunProjects.map((p, idx) => (
              <span key={p.projectId}>
                {idx > 0 ? ', ' : ''}
                <Link to={`/projects/${p.projectId}`} className="underline font-medium">
                  {p.code} {p.name}
                </Link>{' '}
                (+{formatLkr(p.budget.overrunCents)})
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-4">{t('dash.monthlyTrend')}</h2>
          <div className="h-64">
            {monthlyChart.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-slate-400">
                {t('common.noData')}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyChart}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip formatter={(v) => `LKR ${Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`} />
                  <Legend />
                  <Bar dataKey="Income" fill="#0f766e" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="Expenses" fill="#dc2626" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-4">{t('dash.expenseBreakdown')}</h2>
          <div className="h-64">
            {catChart.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-slate-400">
                {t('common.noData')}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={catChart} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={85} isAnimationActive={false}>
                    {catChart.map((_, i) => (
                      <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(v) => `LKR ${Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>
      </div>

      {/* Project Financial Comparison Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">{t('dash.projectComparisons')}</h2>
          <Link to="/projects" className="text-xs font-medium text-teal-700 hover:underline">
            Manage Projects
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
              <tr>
                <th className="text-left font-medium px-4 py-2.5">Project</th>
                <th className="text-left font-medium px-4 py-2.5">{t('common.status')}</th>
                <th className="text-right font-medium px-4 py-2.5">{t('dash.totalCashIncome')}</th>
                <th className="text-right font-medium px-4 py-2.5">{t('dash.totalExpenses')}</th>
                <th className="text-right font-medium px-4 py-2.5">{t('dash.availableBalance')}</th>
                <th className="text-right font-medium px-4 py-2.5">{t('dash.budgetUtilization')}</th>
                <th className="text-right font-medium px-4 py-2.5">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.projectComparisons.map((p) => (
                <tr key={p.projectId} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <Link to={`/projects/${p.projectId}`} className="font-medium text-teal-800 hover:underline">
                      {p.name}
                    </Link>
                    <div className="text-xs text-slate-500 font-mono">{p.code}</div>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <StatusText status={p.status} />
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-emerald-700 whitespace-nowrap">
                    {formatLkr(p.totalCashIncomeCents)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-red-700 whitespace-nowrap">
                    {formatLkr(p.totalExpensesCents)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                    {formatLkr(p.availableBalanceCents)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                    <span className={p.budget.isOverrun ? 'text-red-700 font-semibold' : 'text-slate-700'}>
                      {p.budget.utilizationPercent !== null ? `${p.budget.utilizationPercent}%` : '—'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <Link
                      to={`/reports/project-summary?projectId=${p.projectId}`}
                      className="text-xs font-medium text-teal-700 hover:underline"
                    >
                      Summary Report
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Recent Org Transactions */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">{t('dash.recentTransactions')}</h2>
          <Link to="/audit-logs" className="text-xs font-medium text-teal-700 hover:underline">
            {t('nav.auditLogs')}
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
              <tr>
                <th className="text-left font-medium px-4 py-2.5">{t('common.date')}</th>
                <th className="text-left font-medium px-4 py-2.5">{t('common.reference')}</th>
                <th className="text-left font-medium px-4 py-2.5">{t('common.description')}</th>
                <th className="text-left font-medium px-4 py-2.5">{t('common.account')}</th>
                <th className="text-right font-medium px-4 py-2.5">{t('common.amount')}</th>
                <th className="text-left font-medium px-4 py-2.5">{t('common.status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.recentTransactions.map((tx) => (
                <tr key={tx.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 tabular-nums whitespace-nowrap text-slate-600">{tx.date}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-700 whitespace-nowrap">{tx.referenceNumber}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-slate-900 truncate max-w-xs">{tx.description}</div>
                    <div className="text-xs text-slate-500">
                      {tx.projectName} · {t(`tx.${tx.type}`)} · {tx.createdByName}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 whitespace-nowrap">{tx.accountName}</td>
                  <td className={`px-4 py-2.5 text-right tabular-nums font-medium whitespace-nowrap ${tx.type === 'EXPENSE' ? 'text-red-700' : 'text-emerald-700'}`}>
                    {tx.type === 'EXPENSE' ? '-' : '+'}
                    {formatLkr(tx.amountCents)}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <StatusText status={tx.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
