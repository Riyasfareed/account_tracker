import React from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { I18nProvider, useI18n } from './i18n/translations';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Layout } from './components/Layout';
import { LoadingPanel } from './components/ui/Primitives';
import { ForgotPasswordPage, LoginPage } from './pages/AuthPages';
import { DashboardPage } from './pages/DashboardPage';
import {
  ProjectAccountsPage,
  ProjectBudgetPage,
  ProjectFormPage,
  ProjectOverviewPage,
  ProjectsListPage,
} from './pages/ProjectsPages';
import { TransactionFormPage, TransactionsListPage } from './pages/TransactionsPages';
import {
  AccountTransfersPage,
  DonorDetailPage,
  DonorsDirectoryPage,
  ItemDonationFormPage,
  ItemDonationsListPage,
} from './pages/DonationsAndDonorsPages';
import {
  DetailedReportsPage,
  OrganizationReportsPage,
  ProjectSummaryReportPage,
} from './pages/ReportsPages';
import {
  AuditHistoryPage,
  ProfilePage,
  SettingsPage,
  UserManagementPage,
} from './pages/AdminAndAccountPages';
import type { UserRole } from './shared/types';

function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <LoadingPanel />
      </div>
    );
  }
  if (user) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <LoadingPanel />
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function RequireRole({
  roles,
  children,
}: {
  roles: UserRole[];
  children: React.ReactNode;
}) {
  const { user } = useAuth();
  const { t } = useI18n();
  if (!user || !roles.includes(user.role)) {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white border border-slate-200 rounded-lg p-6 text-center space-y-3">
        <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-rose-50 text-rose-700">
          <ShieldAlert className="w-5 h-5" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900">
          {t('common.accessDenied', 'Access Restricted')}
        </h2>
        <p className="text-sm text-slate-600">
          {t(
            'common.accessDeniedDesc',
            'Your account role does not have permission to view or manage this section.'
          )}
        </p>
        <div className="pt-2">
          <Link
            to="/"
            className="inline-flex items-center px-4 py-2 text-sm font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 whitespace-nowrap"
          >
            {t('nav.dashboard')}
          </Link>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

function AppRoutes() {
  return (
    <Routes>
      <Route
        path="/login"
        element={
          <PublicOnlyRoute>
            <LoginPage />
          </PublicOnlyRoute>
        }
      />
      <Route
        path="/forgot-password"
        element={
          <PublicOnlyRoute>
            <ForgotPasswordPage />
          </PublicOnlyRoute>
        }
      />

      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route path="/" element={<DashboardPage />} />

        {/* Projects */}
        <Route path="/projects" element={<ProjectsListPage />} />
        <Route
          path="/projects/new"
          element={
            <RequireRole roles={['SUPER_ADMIN']}>
              <ProjectFormPage mode="create" />
            </RequireRole>
          }
        />
        <Route path="/projects/:id" element={<ProjectOverviewPage />} />
        <Route
          path="/projects/:id/edit"
          element={
            <RequireRole roles={['SUPER_ADMIN']}>
              <ProjectFormPage mode="edit" />
            </RequireRole>
          }
        />

        {/* Recording & Operations (All authenticated roles, scoped by backend RBAC) */}
        <Route path="/income" element={<TransactionsListPage txType="INCOME" />} />
        <Route path="/income/new" element={<TransactionFormPage txType="INCOME" />} />
        <Route path="/expenses" element={<TransactionsListPage txType="EXPENSE" />} />
        <Route path="/expenses/new" element={<TransactionFormPage txType="EXPENSE" />} />
        <Route path="/cash-donations" element={<TransactionsListPage txType="CASH_DONATION" />} />
        <Route path="/cash-donations/new" element={<TransactionFormPage txType="CASH_DONATION" />} />
        <Route path="/item-donations" element={<ItemDonationsListPage />} />
        <Route path="/item-donations/new" element={<ItemDonationFormPage />} />
        <Route path="/donors" element={<DonorsDirectoryPage />} />
        <Route path="/donors/:id" element={<DonorDetailPage />} />

        {/* Treasury & Reporting (Admin & Super Admin) */}
        <Route
          path="/accounts"
          element={
            <RequireRole roles={['SUPER_ADMIN', 'ADMIN']}>
              <ProjectAccountsPage />
            </RequireRole>
          }
        />
        <Route
          path="/transfers"
          element={
            <RequireRole roles={['SUPER_ADMIN', 'ADMIN']}>
              <AccountTransfersPage />
            </RequireRole>
          }
        />
        <Route
          path="/budgets"
          element={
            <RequireRole roles={['SUPER_ADMIN', 'ADMIN']}>
              <ProjectBudgetPage />
            </RequireRole>
          }
        />
        <Route
          path="/reports/project-summary"
          element={
            <RequireRole roles={['SUPER_ADMIN', 'ADMIN']}>
              <ProjectSummaryReportPage />
            </RequireRole>
          }
        />
        <Route
          path="/reports/detailed"
          element={
            <RequireRole roles={['SUPER_ADMIN', 'ADMIN']}>
              <DetailedReportsPage />
            </RequireRole>
          }
        />
        <Route
          path="/reports/organization"
          element={
            <RequireRole roles={['SUPER_ADMIN']}>
              <OrganizationReportsPage />
            </RequireRole>
          }
        />

        {/* Administration & Profile */}
        <Route
          path="/users"
          element={
            <RequireRole roles={['SUPER_ADMIN']}>
              <UserManagementPage />
            </RequireRole>
          }
        />
        <Route
          path="/audit-logs"
          element={
            <RequireRole roles={['SUPER_ADMIN', 'ADMIN']}>
              <AuditHistoryPage />
            </RequireRole>
          }
        />
        <Route
          path="/settings"
          element={
            <RequireRole roles={['SUPER_ADMIN']}>
              <SettingsPage />
            </RequireRole>
          }
        />
        <Route path="/profile" element={<ProfilePage />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <AuthProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AuthProvider>
    </I18nProvider>
  );
}
