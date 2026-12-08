import React, { useCallback, useEffect, useState } from 'react';
import { Plus, KeyRound, FolderCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/translations';
import { apiRequest } from '../lib/api';
import {
  AlertNotice,
  LoadingPanel,
  ModalDialog,
  PageHeader,
  StatusText,
} from '../components/ui/Primitives';
import type {
  AppSettingsRecord,
  AuditLogRecord,
  Language,
  PublicUser,
  TransactionCategoryRecord,
  UserRole,
} from '../shared/types';

// ===================== USER MANAGEMENT (SUPER ADMIN ONLY) =====================

export function UserManagementPage() {
  const { projects } = useAuth();
  const { t } = useI18n();

  const [users, setUsers] = useState<PublicUser[]>([]);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create user modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('USER');
  const [newPassword, setNewPassword] = useState('');
  const [newProjectIds, setNewProjectIds] = useState<string[]>([]);

  // Assign projects modal
  const [assignTarget, setAssignTarget] = useState<PublicUser | null>(null);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);

  // Generated setup/reset token display
  const [issuedTokenInfo, setIssuedTokenInfo] = useState<{ email: string; token: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (roleFilter) qs.set('role', roleFilter);
      const res = await apiRequest<{ users: PublicUser[] }>(`/users?${qs.toString()}`);
      setUsers(res.users);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load users.');
    } finally {
      setLoading(false);
    }
  }, [search, roleFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ user: PublicUser; setupToken: string | null }>('/users', {
        method: 'POST',
        body: {
          name: newName,
          email: newEmail,
          phone: newPhone,
          role: newRole,
          password: newPassword.trim() ? newPassword : undefined,
          projectIds: newProjectIds,
        },
      });
      setCreateOpen(false);
      setNewName('');
      setNewEmail('');
      setNewPhone('');
      setNewPassword('');
      setNewProjectIds([]);
      if (res.setupToken) {
        setIssuedTokenInfo({ email: res.user.email, token: res.setupToken });
      }
      setNotice(`Preauthorized user ${res.user.name} created.`);
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create user.');
    }
  };

  const handleRoleChange = async (userId: string, role: UserRole) => {
    setError(null);
    try {
      await apiRequest(`/users/${userId}`, { method: 'PATCH', body: { role } });
      setNotice('User role updated.');
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update role.');
    }
  };

  const handleToggleStatus = async (u: PublicUser) => {
    setError(null);
    try {
      const next = u.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
      await apiRequest(`/users/${u.id}`, { method: 'PATCH', body: { status: next } });
      setNotice(`User ${u.name} marked ${next}.`);
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update status.');
    }
  };

  const handleSaveAssignments = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignTarget) return;
    try {
      await apiRequest(`/users/${assignTarget.id}/projects`, {
        method: 'PUT',
        body: { projectIds: selectedProjectIds },
      });
      setAssignTarget(null);
      setNotice('Project assignments updated.');
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save assignments.');
    }
  };

  const handleIssueResetToken = async (u: PublicUser) => {
    try {
      const res = await apiRequest<{ resetToken: string }>(`/users/${u.id}/reset-link`, {
        method: 'POST',
      });
      setIssuedTokenInfo({ email: u.email, token: res.resetToken });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to generate reset token.');
    }
  };

  const toggleInArray = (arr: string[], id: string) =>
    arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id];

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('nav.users')}
        subtitle="Only preauthorized users created by a Super Admin may access this system. The last active Super Admin is protected from deactivation or demotion."
        actions={
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Create / Invite User</span>
          </button>
        }
      />

      {error && <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />}
      {notice && <AlertNotice type="success" message={notice} onDismiss={() => setNotice(null)} />}

      {issuedTokenInfo && (
        <div className="bg-teal-50 border border-teal-200 rounded-lg p-4 text-sm text-teal-900 space-y-1">
          <div className="font-semibold">
            One-time Password Setup / Reset Token for {issuedTokenInfo.email}
          </div>
          <p className="text-xs">
            Share this token securely with the user. They can set their password on the Forgot Password → Enter Reset Token screen.
          </p>
          <div className="font-mono text-xs bg-white border border-teal-200 rounded px-3 py-2 select-all">
            {issuedTokenInfo.token}
          </div>
          <button
            type="button"
            onClick={() => setIssuedTokenInfo(null)}
            className="text-xs font-medium text-teal-800 underline mt-1"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap gap-3">
        <input
          type="search"
          aria-label="Search users"
          placeholder={t('common.search')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-9 flex-1 min-w-[200px] px-3 text-sm border border-slate-300 rounded-md"
        />
        <select
          aria-label="Filter users by role"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="">All Roles</option>
          <option value="SUPER_ADMIN">Super Admin</option>
          <option value="ADMIN">Admin</option>
          <option value="USER">User</option>
        </select>
      </div>

      {loading ? (
        <LoadingPanel />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-left font-medium px-4 py-3">User</th>
                  <th className="text-left font-medium px-4 py-3">Role</th>
                  <th className="text-left font-medium px-4 py-3">Assigned Projects</th>
                  <th className="text-left font-medium px-4 py-3">{t('common.status')}</th>
                  <th className="text-left font-medium px-4 py-3">Last Login</th>
                  <th className="text-right font-medium px-4 py-3">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{u.name}</div>
                      <div className="text-xs text-slate-500">
                        {u.email}
                        {u.phone ? ` · ${u.phone}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        aria-label={`Change role for ${u.name}`}
                        value={u.role}
                        onChange={(e) => void handleRoleChange(u.id, e.target.value as UserRole)}
                        className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                      >
                        <option value="SUPER_ADMIN">Super Admin</option>
                        <option value="ADMIN">Admin</option>
                        <option value="USER">User</option>
                      </select>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {u.role === 'SUPER_ADMIN'
                        ? 'Organization-wide (All)'
                        : `${u.assignedProjectIds?.length ?? 0} assigned`}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusText status={u.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {u.lastLoginAt ? u.lastLoginAt.slice(0, 16).replace('T', ' ') : 'Never'}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                      {u.role !== 'SUPER_ADMIN' && (
                        <button
                          type="button"
                          onClick={() => {
                            setAssignTarget(u);
                            setSelectedProjectIds(u.assignedProjectIds || []);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline"
                        >
                          <FolderCheck className="w-3.5 h-3.5" />
                          <span>Projects</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleIssueResetToken(u)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:underline"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Reset Token</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleStatus(u)}
                        className="text-xs font-medium text-red-700 hover:underline"
                      >
                        {u.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Invite User Modal */}
      <ModalDialog open={createOpen} title="Create / Invite Preauthorized User" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreateUser} className="space-y-4">
          <div>
            <label htmlFor="u-name" className="block text-sm font-medium text-slate-700 mb-1">
              Full Name *
            </label>
            <input
              id="u-name"
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="u-email" className="block text-sm font-medium text-slate-700 mb-1">
                Email Address *
              </label>
              <input
                id="u-email"
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="u-phone" className="block text-sm font-medium text-slate-700 mb-1">
                Phone (Optional)
              </label>
              <input
                id="u-phone"
                type="text"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="u-role" className="block text-sm font-medium text-slate-700 mb-1">
                Role *
              </label>
              <select
                id="u-role"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as UserRole)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="USER">User (Volunteer)</option>
                <option value="ADMIN">Project Admin</option>
                <option value="SUPER_ADMIN">Super Admin</option>
              </select>
            </div>
            <div>
              <label htmlFor="u-pass" className="block text-sm font-medium text-slate-700 mb-1">
                Initial Password (Optional)
              </label>
              <input
                id="u-pass"
                type="password"
                minLength={8}
                placeholder="Leave blank for setup token"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          {newRole !== 'SUPER_ADMIN' && projects.length > 0 && (
            <div>
              <div className="text-sm font-medium text-slate-700 mb-1.5">Assign Projects</div>
              <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-md p-2.5 space-y-1.5">
                {projects.map((p) => (
                  <label key={p.id} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newProjectIds.includes(p.id)}
                      onChange={() => setNewProjectIds((arr) => toggleInArray(arr, p.id))}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span>
                      <span className="font-mono text-xs text-slate-500">{p.code}</span> {p.name}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 text-sm border border-slate-300 rounded-md">
              {t('common.cancel')}
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-md">
              Create User
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Assign Projects Modal */}
      <ModalDialog
        open={Boolean(assignTarget)}
        title={`Project Assignments — ${assignTarget?.name || ''}`}
        onClose={() => setAssignTarget(null)}
      >
        <form onSubmit={handleSaveAssignments} className="space-y-4">
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {projects.map((p) => (
              <label
                key={p.id}
                className="flex items-center gap-2.5 p-2.5 border border-slate-200 rounded-md text-sm cursor-pointer hover:bg-slate-50"
              >
                <input
                  type="checkbox"
                  checked={selectedProjectIds.includes(p.id)}
                  onChange={() => setSelectedProjectIds((arr) => toggleInArray(arr, p.id))}
                  className="rounded border-slate-300 text-teal-700"
                />
                <span>
                  <span className="font-mono text-xs text-slate-500">{p.code}</span> — {p.name}
                </span>
              </label>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAssignTarget(null)} className="px-4 py-2 text-sm border border-slate-300 rounded-md">
              {t('common.cancel')}
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-md">
              Save Assignments
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

// ===================== AUDIT HISTORY =====================

interface EnrichedAudit extends AuditLogRecord {
  projectName?: string | null;
}

export function AuditHistoryPage() {
  const { projects } = useAuth();
  const { t } = useI18n();
  const [projectId, setProjectId] = useState('');
  const [search, setSearch] = useState('');
  const [logs, setLogs] = useState<EnrichedAudit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    const qs = new URLSearchParams();
    if (projectId) qs.set('projectId', projectId);
    if (search) qs.set('search', search);
    apiRequest<{ auditLogs: EnrichedAudit[] }>(`/audit-logs?${qs.toString()}`)
      .then((res) => setLogs(res.auditLogs))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Failed to load audit logs.'))
      .finally(() => setLoading(false));
  }, [projectId, search]);

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('nav.auditLogs')}
        subtitle="Immutable audit trail of financial postings, edits, voids, transfers, and administrative changes."
      />
      {error && <AlertNotice type="error" message={error} />}

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap gap-3">
        <input
          type="search"
          aria-label="Search audit history"
          placeholder="Search action, actor, or reason..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-9 flex-1 min-w-[200px] px-3 text-sm border border-slate-300 rounded-md"
        />
        <select
          aria-label="Filter audit logs by project"
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="">{t('common.allProjects')}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} — {p.name}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <LoadingPanel />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="text-left font-medium px-4 py-3">Timestamp (UTC)</th>
                  <th className="text-left font-medium px-4 py-3">Actor</th>
                  <th className="text-left font-medium px-4 py-3">Action</th>
                  <th className="text-left font-medium px-4 py-3">Entity / Project</th>
                  <th className="text-left font-medium px-4 py-3">Reason & Changes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50 align-top">
                    <td className="px-4 py-3 tabular-nums whitespace-nowrap text-slate-600">
                      {log.createdAt.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900 whitespace-nowrap">
                      {log.actorName || log.actorUserId}
                    </td>
                    <td className="px-4 py-3 font-mono text-teal-800 whitespace-nowrap">{log.action}</td>
                    <td className="px-4 py-3 text-slate-600">
                      <div>{log.entityType}</div>
                      {log.projectName && <div className="text-slate-400">{log.projectName}</div>}
                    </td>
                    <td className="px-4 py-3 text-slate-700 max-w-md">
                      {log.reason && <div className="font-medium text-slate-900 mb-0.5">Reason: {log.reason}</div>}
                      {log.newValues && (
                        <div className="font-mono text-[11px] text-slate-500 break-all">
                          {JSON.stringify(log.newValues)}
                        </div>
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

// ===================== PROFILE PAGE =====================

export function ProfilePage() {
  const { user, refreshUser, updateLanguagePreference } = useAuth();
  const { t } = useI18n();
  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [preferredLanguage, setPreferredLanguage] = useState<Language>(user?.preferredLanguage || 'en');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/profile', {
        method: 'PATCH',
        body: {
          name,
          phone,
          preferredLanguage,
          currentPassword: newPassword ? currentPassword : undefined,
          newPassword: newPassword || undefined,
        },
      });
      await updateLanguagePreference(preferredLanguage);
      await refreshUser();
      setCurrentPassword('');
      setNewPassword('');
      setNotice('Profile preferences saved.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update profile.');
    }
  };

  return (
    <div className="max-w-xl space-y-5">
      <PageHeader title={t('nav.profile')} subtitle="Manage your contact details, preferred language, and password." />
      {error && <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />}
      {notice && <AlertNotice type="success" message={notice} onDismiss={() => setNotice(null)} />}

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="text-xs text-slate-500 pb-3 border-b border-slate-100">
          Signed in as <span className="font-medium text-slate-800">{user?.email}</span> · Role:{' '}
          <span className="font-medium text-slate-800">{user ? t(`role.${user.role}`) : ''}</span>
        </div>

        <div>
          <label htmlFor="prof-name" className="block text-sm font-medium text-slate-700 mb-1">
            Full Name
          </label>
          <input
            id="prof-name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
        </div>
        <div>
          <label htmlFor="prof-phone" className="block text-sm font-medium text-slate-700 mb-1">
            Phone Number
          </label>
          <input
            id="prof-phone"
            type="text"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
        </div>
        <div>
          <label htmlFor="prof-lang" className="block text-sm font-medium text-slate-700 mb-1">
            Preferred Language
          </label>
          <select
            id="prof-lang"
            value={preferredLanguage}
            onChange={(e) => setPreferredLanguage(e.target.value as Language)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
          >
            <option value="en">English</option>
            <option value="si">සිංහල (Sinhala)</option>
            <option value="ta">தமிழ் (Tamil)</option>
          </select>
        </div>

        <div className="pt-3 border-t border-slate-200 space-y-3">
          <div className="text-xs font-semibold text-slate-700">Change Password (Optional)</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="password"
              placeholder="Current password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
            <input
              type="password"
              placeholder="New password (min 8 chars)"
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
        </div>

        <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md">
          {t('common.save')}
        </button>
      </form>
    </div>
  );
}

// ===================== APPLICATION SETTINGS & CATEGORIES (SUPER ADMIN ONLY) =====================

export function SettingsPage() {
  const { refreshUser } = useAuth();
  const { t } = useI18n();
  const [settings, setSettings] = useState<AppSettingsRecord | null>(null);
  const [orgName, setOrgName] = useState('');
  const [orgSubtitle, setOrgSubtitle] = useState('');
  const [categories, setCategories] = useState<TransactionCategoryRecord[]>([]);
  const [newCatName, setNewCatName] = useState('');
  const [newCatType, setNewCatType] = useState<'INCOME' | 'EXPENSE'>('EXPENSE');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [setRes, catRes] = await Promise.all([
      apiRequest<{ settings: AppSettingsRecord }>('/settings'),
      apiRequest<{ categories: TransactionCategoryRecord[] }>('/categories'),
    ]);
    setSettings(setRes.settings);
    setOrgName(setRes.settings.organizationName);
    setOrgSubtitle(setRes.settings.organizationSubtitle);
    setCategories(catRes.categories);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/settings', {
        method: 'PATCH',
        body: { organizationName: orgName, organizationSubtitle: orgSubtitle },
      });
      await refreshUser();
      setNotice('Organization settings updated.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    }
  };

  const addCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    setError(null);
    try {
      await apiRequest('/categories', {
        method: 'POST',
        body: { name: newCatName, type: newCatType },
      });
      setNewCatName('');
      setNotice('Transaction category added.');
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to add category.');
    }
  };

  const toggleCategory = async (cat: TransactionCategoryRecord) => {
    await apiRequest(`/categories/${cat.id}`, {
      method: 'PATCH',
      body: { active: !cat.active },
    });
    await load();
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t('nav.settings')} subtitle="Configure organization identity and manage income/expense categories." />
      {error && <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />}
      {notice && <AlertNotice type="success" message={notice} onDismiss={() => setNotice(null)} />}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg p-6">
          <h2 className="text-sm font-semibold text-slate-900 mb-4">Organization Details</h2>
          {settings && (
            <form onSubmit={saveSettings} className="space-y-4">
              <div>
                <label htmlFor="set-org" className="block text-sm font-medium text-slate-700 mb-1">
                  Organization Name
                </label>
                <input
                  id="set-org"
                  type="text"
                  required
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="set-sub" className="block text-sm font-medium text-slate-700 mb-1">
                  Organization Subtitle
                </label>
                <input
                  id="set-sub"
                  type="text"
                  value={orgSubtitle}
                  onChange={(e) => setOrgSubtitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div className="text-xs text-slate-500">
                Currency: LKR · Calendar Timezone: Asia/Colombo (UTC+5:30)
              </div>
              <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-md">
                Save Settings
              </button>
            </form>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">Transaction Categories</h2>
          <form onSubmit={addCategory} className="flex gap-2">
            <input
              type="text"
              required
              placeholder="New category name"
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
            <select
              aria-label="New category type"
              value={newCatType}
              onChange={(e) => setNewCatType(e.target.value as 'INCOME' | 'EXPENSE')}
              className="px-2.5 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="EXPENSE">Expense</option>
              <option value="INCOME">Income</option>
            </select>
            <button type="submit" className="px-3.5 py-2 text-xs font-medium text-white bg-teal-700 rounded-md">
              Add
            </button>
          </form>

          <ul className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {categories.map((cat) => (
              <li key={cat.id} className="py-2 flex items-center justify-between text-sm">
                <div>
                  <span className="font-medium text-slate-800">{cat.name}</span>
                  <span className="ml-2 text-xs text-slate-500">· {cat.type}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void toggleCategory(cat)}
                  className="text-xs font-medium text-teal-700 hover:underline"
                >
                  {cat.active ? 'Disable' : 'Enable'}
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
