import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Plus, FileBarChart2, Edit2, Wallet, Scale, Users } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/translations';
import { apiRequest, formatLkr, getSriLankaTodayClient } from '../lib/api';
import {
  AlertNotice,
  EmptyState,
  LoadingPanel,
  MetricStrip,
  ModalDialog,
  PageHeader,
  StatusText,
} from '../components/ui/Primitives';
import type { AccountBalanceSummary, BudgetSummary, ProjectRecord } from '../shared/types';

interface EnrichedProject extends ProjectRecord {
  memberCount: number;
  financesHidden: boolean;
  myTransactionCount?: number;
  availableBalanceCents?: number;
  totalCashIncomeCents?: number;
  totalExpensesCents?: number;
  budget?: BudgetSummary;
}

// ===================== PROJECTS LIST (MY PROJECTS / ALL PROJECTS) =====================

export function ProjectsListPage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const [projects, setProjects] = useState<EnrichedProject[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [sortBy, setSortBy] = useState('createdAt');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (status) qs.set('status', status);
      qs.set('sortBy', sortBy);
      const res = await apiRequest<{ projects: EnrichedProject[] }>(`/projects?${qs.toString()}`);
      setProjects(res.projects);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load projects.');
    } finally {
      setLoading(false);
    }
  }, [search, status, sortBy]);

  useEffect(() => {
    void load();
  }, [load]);

  const isSuperAdmin = user?.role === 'SUPER_ADMIN';

  return (
    <div className="space-y-5">
      <PageHeader
        title={isSuperAdmin ? t('nav.allProjects') : t('nav.myProjects')}
        subtitle={
          isSuperAdmin
            ? 'Manage all community projects, budgets, statuses, and accounts.'
            : 'Projects explicitly assigned to your account.'
        }
        actions={
          isSuperAdmin && (
            <Link
              to="/projects/new"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Create Project</span>
            </Link>
          )
        }
      />

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <input
          type="search"
          aria-label="Search projects"
          placeholder={t('common.search')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-9 flex-1 min-w-[200px] px-3 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
        />
        <select
          aria-label="Filter by project status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="">{t('common.allStatuses')}</option>
          <option value="ACTIVE">{t('common.active')}</option>
          <option value="COMPLETED">{t('common.completed')}</option>
          <option value="ARCHIVED">{t('common.archived')}</option>
        </select>
        <select
          aria-label="Sort projects"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="createdAt">Newest First</option>
          <option value="name">Project Name</option>
          <option value="code">Project Code</option>
          <option value="startDate">Start Date</option>
        </select>
      </div>

      {error && <AlertNotice type="error" message={error} />}
      {loading ? (
        <LoadingPanel />
      ) : projects.length === 0 ? (
        <EmptyState
          title="No projects found"
          description={
            isSuperAdmin
              ? 'Create your first community project to configure financial accounts and budgets.'
              : 'Ask your Super Admin to assign you to an active project.'
          }
          action={
            isSuperAdmin && (
              <Link
                to="/projects/new"
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md"
              >
                Create Project
              </Link>
            )
          }
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-left font-medium px-4 py-3">Project</th>
                  <th className="text-left font-medium px-4 py-3">{t('common.status')}</th>
                  <th className="text-left font-medium px-4 py-3">Start Date</th>
                  {user?.role !== 'USER' && (
                    <>
                      <th className="text-right font-medium px-4 py-3">Available Balance</th>
                      <th className="text-right font-medium px-4 py-3">Planned Budget</th>
                      <th className="text-right font-medium px-4 py-3">Expenses</th>
                    </>
                  )}
                  <th className="text-right font-medium px-4 py-3">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {projects.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link to={`/projects/${p.id}`} className="font-semibold text-teal-800 hover:underline">
                        {p.name}
                      </Link>
                      <div className="text-xs text-slate-500">
                        <span className="font-mono">{p.code}</span>
                        {p.location ? ` · ${p.location}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusText status={p.status} />
                    </td>
                    <td className="px-4 py-3 tabular-nums text-slate-600 whitespace-nowrap">{p.startDate}</td>
                    {user?.role !== 'USER' && (
                      <>
                        <td className="px-4 py-3 text-right tabular-nums font-semibold whitespace-nowrap">
                          {formatLkr(p.availableBalanceCents)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-slate-700 whitespace-nowrap">
                          {formatLkr(p.plannedBudgetCents)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-red-700 whitespace-nowrap">
                          {formatLkr(p.totalExpensesCents)}
                        </td>
                      </>
                    )}
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                      <Link to={`/projects/${p.id}`} className="text-xs font-medium text-teal-700 hover:underline">
                        Open
                      </Link>
                      {user?.role !== 'USER' && (
                        <Link
                          to={`/reports/project-summary?projectId=${p.id}`}
                          className="text-xs font-medium text-slate-700 hover:text-teal-700 hover:underline"
                        >
                          Report
                        </Link>
                      )}
                      {isSuperAdmin && (
                        <Link
                          to={`/projects/${p.id}/edit`}
                          className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
                        >
                          {t('common.edit')}
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ===================== CREATE / EDIT PROJECT (SUPER ADMIN) =====================

export function ProjectFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { refreshProjects } = useAuth();
  const { t } = useI18n();

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [startDate, setStartDate] = useState(getSriLankaTodayClient());
  const [endDate, setEndDate] = useState('');
  const [plannedBudget, setPlannedBudget] = useState('0.00');
  const [status, setStatus] = useState<'ACTIVE' | 'COMPLETED' | 'ARCHIVED'>('ACTIVE');

  const [loading, setLoading] = useState(mode === 'edit');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== 'edit' || !id) return;
    apiRequest<{ project: ProjectRecord }>(`/projects/${id}`)
      .then((res) => {
        const p = res.project;
        setCode(p.code);
        setName(p.name);
        setDescription(p.description);
        setLocation(p.location || '');
        setStartDate(p.startDate);
        setEndDate(p.endDate || '');
        setPlannedBudget((p.plannedBudgetCents / 100).toFixed(2));
        setStatus(p.status);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Failed to load project.'))
      .finally(() => setLoading(false));
  }, [mode, id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (mode === 'create') {
        const res = await apiRequest<{ project: ProjectRecord }>('/projects', {
          method: 'POST',
          body: {
            code,
            name,
            description,
            location,
            startDate,
            endDate: endDate || null,
            plannedBudget,
          },
        });
        await refreshProjects();
        navigate(`/projects/${res.project.id}`);
      } else {
        await apiRequest(`/projects/${id}`, {
          method: 'PATCH',
          body: {
            code,
            name,
            description,
            location,
            startDate,
            endDate: endDate || null,
            plannedBudget,
            status,
          },
        });
        await refreshProjects();
        navigate(`/projects/${id}`);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save project.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingPanel />;

  return (
    <div className="max-w-2xl space-y-5">
      <PageHeader
        title={mode === 'create' ? 'Create Community Project' : 'Edit Project Settings'}
        subtitle="Only Super Admins can create projects, modify planned budgets, or change project status."
      />

      {error && <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />}

      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="prj-code" className="block text-sm font-medium text-slate-700 mb-1">
              Project Code *
            </label>
            <input
              id="prj-code"
              type="text"
              required
              placeholder="e.g. CMB-WTR-26"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label htmlFor="prj-budget" className="block text-sm font-medium text-slate-700 mb-1">
              Planned Budget (LKR) *
            </label>
            <input
              id="prj-budget"
              type="text"
              inputMode="decimal"
              required
              value={plannedBudget}
              onChange={(e) => setPlannedBudget(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
        </div>

        <div>
          <label htmlFor="prj-name" className="block text-sm font-medium text-slate-700 mb-1">
            Project Name *
          </label>
          <input
            id="prj-name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
        </div>

        <div>
          <label htmlFor="prj-desc" className="block text-sm font-medium text-slate-700 mb-1">
            {t('common.description')}
          </label>
          <textarea
            id="prj-desc"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
        </div>

        <div>
          <label htmlFor="prj-loc" className="block text-sm font-medium text-slate-700 mb-1">
            Location (Optional)
          </label>
          <input
            id="prj-loc"
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g. Jaffna District"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="prj-start" className="block text-sm font-medium text-slate-700 mb-1">
              Start Date *
            </label>
            <input
              id="prj-start"
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label htmlFor="prj-end" className="block text-sm font-medium text-slate-700 mb-1">
              End Date (Optional)
            </label>
            <input
              id="prj-end"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
        </div>

        {mode === 'edit' && (
          <div>
            <label htmlFor="prj-status" className="block text-sm font-medium text-slate-700 mb-1">
              Project Status
            </label>
            <select
              id="prj-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as 'ACTIVE' | 'COMPLETED' | 'ARCHIVED')}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="ACTIVE">{t('common.active')}</option>
              <option value="COMPLETED">{t('common.completed')}</option>
              <option value="ARCHIVED">{t('common.archived')}</option>
            </select>
            <p className="mt-1 text-xs text-slate-500">
              Completed and archived projects remain readable for reporting while blocking new transactions.
            </p>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
          <Link
            to="/projects"
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
          >
            {t('common.cancel')}
          </Link>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
          >
            {saving ? 'Saving...' : mode === 'create' ? t('common.create') : t('common.save')}
          </button>
        </div>
      </form>
    </div>
  );
}

// ===================== PROJECT OVERVIEW =====================

export function ProjectOverviewPage() {
  const { id } = useParams();
  const { user, setActiveProjectId, refreshProjects } = useAuth();
  const { t } = useI18n();
  const [data, setData] = useState<{
    project: ProjectRecord;
    financesHidden: boolean;
    accountBalances?: AccountBalanceSummary[];
    budget?: BudgetSummary;
    summary?: {
      totalAvailableBalanceCents: number;
      totalOrdinaryIncomeCents: number;
      totalCashDonationsCents: number;
      totalCashIncomeCents: number;
      totalExpensesCents: number;
      itemDonationCount: number;
      totalItemDonationEstimatedCents: number;
    };
    teamMembers?: Array<{ id: string; name: string; email: string; role: string; status: string }>;
    mySummary?: {
      transactionCount: number;
      myIncomeCents: number;
      myExpenseCents: number;
      myCashDonationCents: number;
      myItemDonationCount: number;
      myItemDonationEstimatedCents: number;
    };
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<NonNullable<typeof data>>(`/projects/${id}`);
      setData(res);
      setActiveProjectId(id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load project.');
    } finally {
      setLoading(false);
    }
  }, [id, setActiveProjectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const changeStatus = async (nextStatus: 'ACTIVE' | 'COMPLETED' | 'ARCHIVED') => {
    if (!id) return;
    try {
      await apiRequest(`/projects/${id}`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      setNotice(`Project status updated to ${nextStatus}.`);
      await refreshProjects();
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Status update failed.');
    }
  };

  if (loading) return <LoadingPanel />;
  if (error) return <AlertNotice type="error" message={error} />;
  if (!data) return null;

  const { project } = data;
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${project.code} — ${project.name}`}
        subtitle={`${project.description || 'Community project'}${project.location ? ` · ${project.location}` : ''} · Started ${project.startDate}`}
        actions={
          <>
            {!data.financesHidden && (
              <Link
                to={`/reports/project-summary?projectId=${project.id}`}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
              >
                <FileBarChart2 className="w-4 h-4" />
                <span>{t('common.generateReport')}</span>
              </Link>
            )}
            {isSuperAdmin && (
              <Link
                to={`/projects/${project.id}/edit`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>Edit Project</span>
              </Link>
            )}
          </>
        }
      />

      {notice && <AlertNotice type="success" message={notice} onDismiss={() => setNotice(null)} />}

      {project.status !== 'ACTIVE' && (
        <AlertNotice
          type="info"
          message={`This project is currently ${project.status}. Historical data and reports remain available, while new financial postings and modifications are locked.`}
        />
      )}

      {/* Quick Project Module Bar */}
      <div className="flex flex-wrap items-center gap-2 pb-1">
        <span className="text-xs text-slate-500 mr-1">
          Status: <StatusText status={project.status} />
        </span>
        {project.status === 'ACTIVE' && (
          <>
            <Link to={`/income/new?projectId=${project.id}`} className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-md hover:border-teal-600">
              + {t('tx.addIncome')}
            </Link>
            <Link to={`/expenses/new?projectId=${project.id}`} className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-md hover:border-teal-600">
              + {t('tx.addExpense')}
            </Link>
            <Link to={`/cash-donations/new?projectId=${project.id}`} className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-md hover:border-teal-600">
              + {t('tx.addCashDonation')}
            </Link>
            <Link to={`/item-donations/new?projectId=${project.id}`} className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-md hover:border-teal-600">
              + {t('tx.addItemDonation')}
            </Link>
          </>
        )}
        {!data.financesHidden && (
          <>
            <Link to={`/accounts?projectId=${project.id}`} className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-md hover:border-teal-600">
              {t('nav.accounts')}
            </Link>
            <Link to={`/transfers?projectId=${project.id}`} className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-md hover:border-teal-600">
              {t('nav.transfers')}
            </Link>
            <Link to={`/budgets?projectId=${project.id}`} className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-md hover:border-teal-600">
              {t('nav.budgets')}
            </Link>
          </>
        )}
        {isSuperAdmin && (
          <div className="ml-auto flex items-center gap-2">
            {project.status === 'ACTIVE' && (
              <>
                <button
                  type="button"
                  onClick={() => void changeStatus('COMPLETED')}
                  className="px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100"
                >
                  Mark Completed
                </button>
                <button
                  type="button"
                  onClick={() => void changeStatus('ARCHIVED')}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200"
                >
                  Archive
                </button>
              </>
            )}
            {project.status !== 'ACTIVE' && (
              <button
                type="button"
                onClick={() => void changeStatus('ACTIVE')}
                className="px-3 py-1.5 text-xs font-medium text-white bg-teal-700 rounded-md hover:bg-teal-800"
              >
                Reactivate Project
              </button>
            )}
          </div>
        )}
      </div>

      {data.financesHidden && data.mySummary ? (
        <MetricStrip
          items={[
            { label: t('dash.txCreated'), value: String(data.mySummary.transactionCount) },
            { label: t('dash.myIncome'), value: formatLkr(data.mySummary.myIncomeCents), tone: 'positive' },
            { label: t('dash.myExpenses'), value: formatLkr(data.mySummary.myExpenseCents), tone: 'negative' },
            {
              label: t('dash.myCashDonations'),
              value: formatLkr(data.mySummary.myCashDonationCents),
              subtext: `Item Donations: ${formatLkr(data.mySummary.myItemDonationEstimatedCents)}`,
            },
          ]}
        />
      ) : (
        data.summary &&
        data.budget && (
          <>
            <MetricStrip
              items={[
                { label: t('dash.availableBalance'), value: formatLkr(data.summary.totalAvailableBalanceCents) },
                {
                  label: t('dash.totalCashIncome'),
                  value: formatLkr(data.summary.totalCashIncomeCents),
                  subtext: `Ordinary: ${formatLkr(data.summary.totalOrdinaryIncomeCents)} · Cash Donations: ${formatLkr(data.summary.totalCashDonationsCents)}`,
                  tone: 'positive',
                },
                {
                  label: t('dash.totalExpenses'),
                  value: formatLkr(data.summary.totalExpensesCents),
                  subtext: `Budget Remaining: ${formatLkr(data.budget.remainingBudgetCents)}`,
                  tone: data.budget.isOverrun ? 'warning' : 'negative',
                },
                {
                  label: t('dash.itemDonationsEst'),
                  value: formatLkr(data.summary.totalItemDonationEstimatedCents),
                  subtext: `${data.summary.itemDonationCount} non-cash items`,
                },
              ]}
            />

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Wallet className="w-4 h-4 text-teal-700" />
                    <span>Project Financial Accounts</span>
                  </h2>
                  <Link to={`/accounts?projectId=${project.id}`} className="text-xs font-medium text-teal-700 hover:underline">
                    Manage
                  </Link>
                </div>
                <ul className="divide-y divide-slate-100">
                  {(data.accountBalances || []).length === 0 ? (
                    <li className="px-5 py-6 text-sm text-slate-500">No financial accounts configured yet.</li>
                  ) : (
                    (data.accountBalances || []).map((acc) => (
                      <li key={acc.accountId} className="px-5 py-3 flex items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-medium text-slate-900">{acc.accountName}</div>
                          <div className="text-xs text-slate-500">
                            {acc.accountType}
                            {acc.maskedAccountIdentifier ? ` · ${acc.maskedAccountIdentifier}` : ''} · Opening{' '}
                            {formatLkr(acc.openingBalanceCents)}
                          </div>
                        </div>
                        <div className="text-sm font-semibold tabular-nums text-slate-900">
                          {formatLkr(acc.availableBalanceCents)}
                        </div>
                      </li>
                    ))
                  )}
                </ul>
              </section>

              <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Users className="w-4 h-4 text-teal-700" />
                    <span>Assigned Team Members</span>
                  </h2>
                  {isSuperAdmin && (
                    <Link to="/users" className="text-xs font-medium text-teal-700 hover:underline">
                      Manage Assignments
                    </Link>
                  )}
                </div>
                <ul className="divide-y divide-slate-100">
                  {(data.teamMembers || []).length === 0 ? (
                    <li className="px-5 py-6 text-sm text-slate-500">
                      Only Super Admins currently have access. Assign Admins or Users from User Management.
                    </li>
                  ) : (
                    (data.teamMembers || []).map((m) => (
                      <li key={m.id} className="px-5 py-3 flex items-center justify-between">
                        <div>
                          <div className="text-sm font-medium text-slate-900">{m.name}</div>
                          <div className="text-xs text-slate-500">{m.email}</div>
                        </div>
                        <div className="text-xs font-medium text-slate-700">
                          {t(`role.${m.role}`)} · <StatusText status={m.status} />
                        </div>
                      </li>
                    ))
                  )}
                </ul>
              </section>
            </div>
          </>
        )
      )}
    </div>
  );
}

// ===================== PROJECT FINANCIAL ACCOUNTS PAGE =====================

export function ProjectAccountsPage() {
  const { user, projects, activeProjectId, setActiveProjectId } = useAuth();
  const { t } = useI18n();
  const [selectedProjectId, setSelectedProjectId] = useState(activeProjectId);
  const [accounts, setAccounts] = useState<Array<{
    id: string;
    name: string;
    type: 'CASH' | 'BANK';
    bankName?: string;
    maskedAccountIdentifier?: string;
    openingBalanceCents: number;
    openingDate: string;
    status: 'ACTIVE' | 'INACTIVE';
    balance?: AccountBalanceSummary;
  }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Add account modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<'CASH' | 'BANK'>('CASH');
  const [bankName, setBankName] = useState('');
  const [maskedId, setMaskedId] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0.00');
  const [openingDate, setOpeningDate] = useState(getSriLankaTodayClient());

  // Audited balance adjustment modal state
  const [adjustTarget, setAdjustTarget] = useState<{ id: string; name: string } | null>(null);
  const [adjAmount, setAdjAmount] = useState('');
  const [adjDate, setAdjDate] = useState(getSriLankaTodayClient());
  const [adjReason, setAdjReason] = useState('');

  useEffect(() => {
    if (!selectedProjectId && activeProjectId) {
      setSelectedProjectId(activeProjectId);
    }
  }, [activeProjectId, selectedProjectId]);

  const loadAccounts = useCallback(async () => {
    if (!selectedProjectId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ accounts: typeof accounts }>(`/projects/${selectedProjectId}/accounts`);
      setAccounts(res.accounts);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load accounts.');
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId]);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest(`/projects/${selectedProjectId}/accounts`, {
        method: 'POST',
        body: {
          name: accName,
          type: accType,
          bankName: accType === 'BANK' ? bankName : undefined,
          maskedAccountIdentifier: accType === 'BANK' ? maskedId : undefined,
          openingBalance,
          openingDate,
        },
      });
      setCreateOpen(false);
      setAccName('');
      setBankName('');
      setMaskedId('');
      setOpeningBalance('0.00');
      setNotice('Financial account created with auditable opening balance event.');
      await loadAccounts();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create account.');
    }
  };

  const handleToggleStatus = async (accId: string, current: 'ACTIVE' | 'INACTIVE') => {
    try {
      await apiRequest(`/projects/${selectedProjectId}/accounts/${accId}`, {
        method: 'PATCH',
        body: { status: current === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' },
      });
      setNotice('Account status updated.');
      await loadAccounts();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update status.');
    }
  };

  const handleAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setError(null);
    try {
      await apiRequest(`/projects/${selectedProjectId}/accounts/${adjustTarget.id}/adjustments`, {
        method: 'POST',
        body: { signedAmount: adjAmount, effectiveDate: adjDate, reason: adjReason },
      });
      setAdjustTarget(null);
      setAdjAmount('');
      setAdjReason('');
      setNotice('Audited balance adjustment posted to ledger.');
      await loadAccounts();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Adjustment failed.');
    }
  };

  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const totalCash = accounts
    .filter((a) => a.type === 'CASH')
    .reduce((s, a) => s + (a.balance?.availableBalanceCents ?? 0), 0);
  const totalBank = accounts
    .filter((a) => a.type === 'BANK')
    .reduce((s, a) => s + (a.balance?.availableBalanceCents ?? 0), 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('nav.accounts')}
        subtitle="Opening balances are recorded as immutable opening events, never counted as ordinary income."
        actions={
          <>
            <select
              aria-label="Select project for accounts"
              value={selectedProjectId}
              onChange={(e) => {
                setSelectedProjectId(e.target.value);
                setActiveProjectId(e.target.value);
              }}
              className="h-9 px-3 text-xs font-medium bg-white border border-slate-300 rounded-md"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </select>
            {isSuperAdmin && selectedProjectId && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Add Account</span>
              </button>
            )}
          </>
        }
      />

      {error && <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />}
      {notice && <AlertNotice type="success" message={notice} onDismiss={() => setNotice(null)} />}

      <MetricStrip
        items={[
          { label: 'Total Available Balance', value: formatLkr(totalCash + totalBank) },
          { label: 'Cash Accounts Total', value: formatLkr(totalCash) },
          { label: 'Bank Accounts Total', value: formatLkr(totalBank) },
          { label: 'Active Accounts', value: `${accounts.filter((a) => a.status === 'ACTIVE').length} / ${accounts.length}` },
        ]}
      />

      {loading ? (
        <LoadingPanel />
      ) : accounts.length === 0 ? (
        <EmptyState
          title="No accounts in this project"
          description="Create at least one Cash or Bank account before posting income, expenses, or cash donations."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-left font-medium px-4 py-3">Account</th>
                  <th className="text-left font-medium px-4 py-3">{t('common.status')}</th>
                  <th className="text-right font-medium px-4 py-3">Opening</th>
                  <th className="text-right font-medium px-4 py-3">Income + Cash Don.</th>
                  <th className="text-right font-medium px-4 py-3">Expenses</th>
                  <th className="text-right font-medium px-4 py-3">Net Transfers</th>
                  <th className="text-right font-medium px-4 py-3">Available Balance</th>
                  {isSuperAdmin && <th className="text-right font-medium px-4 py-3">{t('common.actions')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {accounts.map((acc) => {
                  const b = acc.balance;
                  const netTrf = (b?.transfersInCents ?? 0) - (b?.transfersOutCents ?? 0);
                  return (
                    <tr key={acc.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{acc.name}</div>
                        <div className="text-xs text-slate-500">
                          {acc.type === 'BANK' ? t('common.bank') : t('common.cash')}
                          {acc.bankName ? ` · ${acc.bankName}` : ''}
                          {acc.maskedAccountIdentifier ? ` (${acc.maskedAccountIdentifier})` : ''} · Opened {acc.openingDate}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <StatusText status={acc.status} />
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                        {formatLkr(b?.openingBalanceCents ?? acc.openingBalanceCents)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-emerald-700 whitespace-nowrap">
                        {formatLkr((b?.ordinaryIncomeCents ?? 0) + (b?.cashDonationsCents ?? 0))}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-red-700 whitespace-nowrap">
                        {formatLkr(b?.expensesCents ?? 0)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-600 whitespace-nowrap">
                        {formatLkr(netTrf)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatLkr(b?.availableBalanceCents ?? 0)}
                      </td>
                      {isSuperAdmin && (
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                          <button
                            type="button"
                            onClick={() => setAdjustTarget({ id: acc.id, name: acc.name })}
                            className="text-xs font-medium text-teal-700 hover:underline"
                          >
                            Adjust
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleStatus(acc.id, acc.status)}
                            className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
                          >
                            {acc.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add Account Modal */}
      <ModalDialog open={createOpen} title="Create Financial Account" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreateAccount} className="space-y-4">
          <div>
            <label htmlFor="acc-name" className="block text-sm font-medium text-slate-700 mb-1">
              Account Name *
            </label>
            <input
              id="acc-name"
              type="text"
              required
              placeholder="e.g. Main Cash Account or BOC Account 01"
              value={accName}
              onChange={(e) => setAccName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="acc-type" className="block text-sm font-medium text-slate-700 mb-1">
                Account Type *
              </label>
              <select
                id="acc-type"
                value={accType}
                onChange={(e) => setAccType(e.target.value as 'CASH' | 'BANK')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="CASH">{t('common.cash')}</option>
                <option value="BANK">{t('common.bank')}</option>
              </select>
            </div>
            <div>
              <label htmlFor="acc-open-date" className="block text-sm font-medium text-slate-700 mb-1">
                Opening Date *
              </label>
              <input
                id="acc-open-date"
                type="date"
                required
                value={openingDate}
                onChange={(e) => setOpeningDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          {accType === 'BANK' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="acc-bank" className="block text-sm font-medium text-slate-700 mb-1">
                  Bank Name
                </label>
                <input
                  id="acc-bank"
                  type="text"
                  placeholder="e.g. Commercial Bank"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="acc-mask" className="block text-sm font-medium text-slate-700 mb-1">
                  Masked Account Number
                </label>
                <input
                  id="acc-mask"
                  type="text"
                  placeholder="e.g. ****4821"
                  value={maskedId}
                  onChange={(e) => setMaskedId(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="acc-open-bal" className="block text-sm font-medium text-slate-700 mb-1">
              Opening Balance (LKR)
            </label>
            <input
              id="acc-open-bal"
              type="text"
              inputMode="decimal"
              required
              value={openingBalance}
              onChange={(e) => setOpeningBalance(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
            <p className="mt-1 text-xs text-slate-500">
              Recorded as an auditable opening balance event; not included in operational income or donations.
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 text-sm text-slate-700 border border-slate-300 rounded-md"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md"
            >
              Create Account
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Audited Balance Adjustment Modal */}
      <ModalDialog
        open={Boolean(adjustTarget)}
        title={`Audited Balance Adjustment — ${adjustTarget?.name || ''}`}
        onClose={() => setAdjustTarget(null)}
      >
        <form onSubmit={handleAdjustment} className="space-y-4">
          <p className="text-xs text-slate-600">
            Use positive values (e.g. 5000.00) to increase or negative values (e.g. -2500.00) to decrease an account balance with an audit trail.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="adj-amount" className="block text-sm font-medium text-slate-700 mb-1">
                Signed Amount (LKR) *
              </label>
              <input
                id="adj-amount"
                type="text"
                required
                placeholder="e.g. 1500.00 or -500.00"
                value={adjAmount}
                onChange={(e) => setAdjAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="adj-date" className="block text-sm font-medium text-slate-700 mb-1">
                Effective Date *
              </label>
              <input
                id="adj-date"
                type="date"
                required
                value={adjDate}
                onChange={(e) => setAdjDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label htmlFor="adj-reason" className="block text-sm font-medium text-slate-700 mb-1">
              Adjustment Reason (Required for Audit) *
            </label>
            <textarea
              id="adj-reason"
              required
              minLength={5}
              rows={3}
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAdjustTarget(null)} className="px-4 py-2 text-sm border border-slate-300 rounded-md">
              {t('common.cancel')}
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-md hover:bg-teal-800">
              Post Adjustment
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

// ===================== PROJECT BUDGET PAGE =====================

export function ProjectBudgetPage() {
  const { user, projects, activeProjectId, setActiveProjectId } = useAuth();
  const { t } = useI18n();
  const [selectedProjectId, setSelectedProjectId] = useState(activeProjectId);
  const [detail, setDetail] = useState<{
    project: ProjectRecord;
    budget: BudgetSummary;
    summary: { totalAvailableBalanceCents: number; totalItemDonationEstimatedCents: number };
  } | null>(null);
  const [newBudget, setNewBudget] = useState('');
  const [budgetReason, setBudgetReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedProjectId && activeProjectId) setSelectedProjectId(activeProjectId);
  }, [activeProjectId, selectedProjectId]);

  const load = useCallback(async () => {
    if (!selectedProjectId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<NonNullable<typeof detail>>(`/projects/${selectedProjectId}`);
      setDetail(res);
      setNewBudget((res.project.plannedBudgetCents / 100).toFixed(2));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load budget.');
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleBudgetUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest(`/projects/${selectedProjectId}`, {
        method: 'PATCH',
        body: { plannedBudget: newBudget, reason: budgetReason || 'Planned budget revision' },
      });
      setBudgetReason('');
      setNotice('Project planned budget updated and recorded in audit log.');
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update budget.');
    }
  };

  if (loading) return <LoadingPanel />;

  const budget = detail?.budget;
  const pct = budget?.utilizationPercent ?? 0;
  const chartData = budget
    ? [
        { name: 'Planned Budget', LKR: budget.plannedBudgetCents / 100 },
        { name: 'Actual Expenses', LKR: budget.actualExpensesCents / 100 },
        { name: 'Available Cash', LKR: (detail?.summary.totalAvailableBalanceCents ?? 0) / 100 },
      ]
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.budgets')}
        subtitle="Project-lifetime planned budget vs. effective posted expenses. Cash balances and item donations are tracked separately."
        actions={
          <select
            aria-label="Select project for budget"
            value={selectedProjectId}
            onChange={(e) => {
              setSelectedProjectId(e.target.value);
              setActiveProjectId(e.target.value);
            }}
            className="h-9 px-3 text-xs font-medium bg-white border border-slate-300 rounded-md"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.name}
              </option>
            ))}
          </select>
        }
      />

      {error && <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />}
      {notice && <AlertNotice type="success" message={notice} onDismiss={() => setNotice(null)} />}

      {detail && budget && (
        <>
          <MetricStrip
            items={[
              { label: t('dash.plannedBudget'), value: formatLkr(budget.plannedBudgetCents) },
              { label: 'Actual Lifetime Expenses', value: formatLkr(budget.actualExpensesCents), tone: 'negative' },
              {
                label: budget.isOverrun ? t('dash.budgetOverrun') : t('dash.remainingBudget'),
                value: formatLkr(budget.remainingBudgetCents),
                tone: budget.isOverrun ? 'negative' : 'positive',
                subtext: budget.isOverrun ? `Overrun by ${formatLkr(budget.overrunCents)}` : 'Within planned budget',
              },
              {
                label: 'Available Cash & Bank (Separate)',
                value: formatLkr(detail.summary.totalAvailableBalanceCents),
                subtext: `Item Donations (Non-Cash): ${formatLkr(detail.summary.totalItemDonationEstimatedCents)}`,
              },
            ]}
          />

          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Scale className="w-4 h-4 text-teal-700" />
                <span>Budget Utilization Progress (Project Lifetime)</span>
              </h2>
              <span className={`text-sm font-semibold tabular-nums ${budget.isOverrun ? 'text-red-700' : 'text-teal-800'}`}>
                {budget.utilizationPercent !== null ? `${budget.utilizationPercent}%` : 'No budget set'}
              </span>
            </div>
            <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all ${budget.isOverrun ? 'bg-red-600' : pct >= 85 ? 'bg-amber-500' : 'bg-teal-600'}`}
                style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
              />
            </div>
            <p className="text-xs text-slate-500">
              Cash donations increase available cash & bank balances but do not automatically increase the approved planned budget.
            </p>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white border border-slate-200 rounded-lg p-5">
              <h2 className="text-sm font-semibold text-slate-900 mb-4">Budget vs. Actual & Cash Comparison</h2>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip formatter={(v) => `LKR ${Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`} />
                    <Bar dataKey="LKR" fill="#0f766e" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            {user?.role === 'SUPER_ADMIN' && (
              <section className="bg-white border border-slate-200 rounded-lg p-5">
                <h2 className="text-sm font-semibold text-slate-900 mb-3">Update Planned Budget (Super Admin)</h2>
                <form onSubmit={handleBudgetUpdate} className="space-y-4">
                  <div>
                    <label htmlFor="upd-budget" className="block text-sm font-medium text-slate-700 mb-1">
                      Approved Planned Budget (LKR)
                    </label>
                    <input
                      id="upd-budget"
                      type="text"
                      inputMode="decimal"
                      required
                      value={newBudget}
                      onChange={(e) => setNewBudget(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label htmlFor="upd-budget-reason" className="block text-sm font-medium text-slate-700 mb-1">
                      Reason / Committee Approval Note
                    </label>
                    <input
                      id="upd-budget-reason"
                      type="text"
                      value={budgetReason}
                      onChange={(e) => setBudgetReason(e.target.value)}
                      placeholder="e.g. Approved in Q2 committee meeting"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md"
                  >
                    Save Planned Budget
                  </button>
                </form>
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
}
