import React, { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  FolderKanban,
  ArrowDownLeft,
  ArrowUpRight,
  HeartHandshake,
  Package,
  Users,
  Wallet,
  ArrowLeftRight,
  PieChart,
  FileBarChart2,
  Building2,
  UserCog,
  ShieldCheck,
  Settings,
  UserCircle,
  LogOut,
  Menu,
  X,
  Globe,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/translations';
import type { Language } from '../shared/types';

interface NavItem {
  to: string;
  labelKey: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: Array<'SUPER_ADMIN' | 'ADMIN' | 'USER'>;
}

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Workspace',
    items: [
      { to: '/', labelKey: 'nav.dashboard', icon: LayoutDashboard, roles: ['SUPER_ADMIN', 'ADMIN', 'USER'] },
      { to: '/projects', labelKey: 'nav.projects', icon: FolderKanban, roles: ['SUPER_ADMIN', 'ADMIN', 'USER'] },
    ],
  },
  {
    title: 'Cashbook',
    items: [
      { to: '/income', labelKey: 'nav.income', icon: ArrowDownLeft, roles: ['SUPER_ADMIN', 'ADMIN', 'USER'] },
      { to: '/expenses', labelKey: 'nav.expenses', icon: ArrowUpRight, roles: ['SUPER_ADMIN', 'ADMIN', 'USER'] },
      { to: '/cash-donations', labelKey: 'nav.cashDonations', icon: HeartHandshake, roles: ['SUPER_ADMIN', 'ADMIN', 'USER'] },
      { to: '/item-donations', labelKey: 'nav.itemDonations', icon: Package, roles: ['SUPER_ADMIN', 'ADMIN', 'USER'] },
      { to: '/donors', labelKey: 'nav.donors', icon: Users, roles: ['SUPER_ADMIN', 'ADMIN', 'USER'] },
    ],
  },
  {
    title: 'Controls & Reporting',
    items: [
      { to: '/accounts', labelKey: 'nav.accounts', icon: Wallet, roles: ['SUPER_ADMIN', 'ADMIN'] },
      { to: '/transfers', labelKey: 'nav.transfers', icon: ArrowLeftRight, roles: ['SUPER_ADMIN', 'ADMIN'] },
      { to: '/budgets', labelKey: 'nav.budgets', icon: PieChart, roles: ['SUPER_ADMIN', 'ADMIN'] },
      { to: '/reports/project-summary', labelKey: 'nav.projectSummary', icon: FileBarChart2, roles: ['SUPER_ADMIN', 'ADMIN'] },
      { to: '/reports/detailed', labelKey: 'nav.detailedReports', icon: FileBarChart2, roles: ['SUPER_ADMIN', 'ADMIN'] },
      { to: '/reports/organization', labelKey: 'nav.orgReports', icon: Building2, roles: ['SUPER_ADMIN'] },
    ],
  },
  {
    title: 'Administration',
    items: [
      { to: '/users', labelKey: 'nav.users', icon: UserCog, roles: ['SUPER_ADMIN'] },
      { to: '/audit-logs', labelKey: 'nav.auditLogs', icon: ShieldCheck, roles: ['SUPER_ADMIN', 'ADMIN'] },
      { to: '/settings', labelKey: 'nav.settings', icon: Settings, roles: ['SUPER_ADMIN'] },
      { to: '/profile', labelKey: 'nav.profile', icon: UserCircle, roles: ['SUPER_ADMIN', 'ADMIN', 'USER'] },
    ],
  },
];

export function Layout() {
  const { user, organizationName, projects, activeProjectId, setActiveProjectId, logout, updateLanguagePreference } =
    useAuth();
  const { language, t } = useI18n();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  if (!user) return null;

  const role = user.role;

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
        <Link to="/" onClick={() => setDrawerOpen(false)} className="min-w-0">
          <div className="text-sm font-bold tracking-tight text-slate-900 truncate">
            {organizationName}
          </div>
          <div className="text-xs text-slate-500 truncate">{t('appName')}</div>
        </Link>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Main navigation">
        {NAV_GROUPS.map((group) => {
          const allowedItems = group.items.filter((item) => item.roles.includes(role));
          if (allowedItems.length === 0) return null;
          return (
            <div key={group.title}>
              <div className="px-2.5 mb-1.5 text-[11px] font-semibold text-slate-400">
                {group.title}
              </div>
              <ul className="space-y-0.5">
                {allowedItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        end={item.to === '/'}
                        onClick={() => setDrawerOpen(false)}
                        className={({ isActive }) =>
                          `flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                            isActive
                              ? 'bg-teal-50 text-teal-800'
                              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                          }`
                        }
                      >
                        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">{t(item.labelKey)}</span>
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-200 bg-slate-50/70">
        <div className="px-2 py-1.5">
          <div className="text-xs font-semibold text-slate-900 truncate">{user.name}</div>
          <div className="text-[11px] text-slate-500 truncate">
            {t(`role.${user.role}`)} · {user.email}
          </div>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="mt-1.5 w-full flex items-center gap-2 px-2.5 py-2 text-xs font-medium text-slate-700 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t('nav.logout')}</span>
        </button>
      </div>
    </div>
  );

  // Derive concise current route label
  const currentTitle = (() => {
    const path = location.pathname;
    if (path === '/') return t('nav.dashboard');
    if (path.startsWith('/projects')) return t('nav.projects');
    if (path.startsWith('/income')) return t('nav.income');
    if (path.startsWith('/expenses')) return t('nav.expenses');
    if (path.startsWith('/cash-donations')) return t('nav.cashDonations');
    if (path.startsWith('/item-donations')) return t('nav.itemDonations');
    if (path.startsWith('/donors')) return t('nav.donors');
    if (path.startsWith('/accounts')) return t('nav.accounts');
    if (path.startsWith('/transfers')) return t('nav.transfers');
    if (path.startsWith('/budgets')) return t('nav.budgets');
    if (path.startsWith('/reports/organization')) return t('nav.orgReports');
    if (path.startsWith('/reports')) return t('nav.reports');
    if (path.startsWith('/users')) return t('nav.users');
    if (path.startsWith('/audit-logs')) return t('nav.auditLogs');
    if (path.startsWith('/settings')) return t('nav.settings');
    if (path.startsWith('/profile')) return t('nav.profile');
    return t('appName');
  })();

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen no-print">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">{sidebarContent}</div>
        </div>
      )}

      {/* Main workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-1 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-semibold text-slate-800 truncate">{currentTitle}</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Active Project Selector */}
            {projects.length > 0 && (
              <div className="hidden sm:flex items-center gap-1.5">
                <label htmlFor="global-project-selector" className="sr-only">
                  {t('common.selectProject')}
                </label>
                <select
                  id="global-project-selector"
                  value={activeProjectId}
                  onChange={(e) => setActiveProjectId(e.target.value)}
                  className="h-9 max-w-[220px] px-2.5 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Global Language Selector (EN / SI / TA) */}
            <div className="flex items-center gap-1" role="group" aria-label="Language selector">
              <Globe className="w-3.5 h-3.5 text-slate-400 hidden sm:block mr-0.5" aria-hidden="true" />
              {(['en', 'si', 'ta'] as Language[]).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => void updateLanguagePreference(lang)}
                  className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    language === lang
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {lang === 'en' ? 'EN' : lang === 'si' ? 'සිං' : 'தமி'}
                </button>
              ))}
            </div>

            <Link
              to="/profile"
              className="hidden md:flex items-center gap-2 pl-3 border-l border-slate-200 text-xs font-medium text-slate-700 hover:text-teal-700 whitespace-nowrap"
            >
              <UserCircle className="w-4 h-4 text-slate-400" aria-hidden="true" />
              <span>{user.name}</span>
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
