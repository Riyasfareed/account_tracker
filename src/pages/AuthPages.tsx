import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Lock, Shield, Globe } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/translations';
import { ApiError, apiRequest } from '../lib/api';
import { AlertNotice } from '../components/ui/Primitives';
import type { Language } from '../shared/types';

function AuthShell({ children }: { children: React.ReactNode }) {
  const { language, setLanguage, t } = useI18n();
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="px-6 py-4 bg-white border-b border-slate-200 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <Shield className="w-5 h-5 text-teal-700" aria-hidden="true" />
          <span className="text-base font-bold tracking-tight text-slate-900">{t('appName')}</span>
        </div>
        <div className="flex items-center gap-1" role="group" aria-label="Language selector">
          <Globe className="w-3.5 h-3.5 text-slate-400 mr-1" aria-hidden="true" />
          {(['en', 'si', 'ta'] as Language[]).map((lang) => (
            <button
              key={lang}
              type="button"
              onClick={() => setLanguage(lang)}
              className={`px-2 py-1 text-xs font-medium rounded whitespace-nowrap ${
                language === lang
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {lang === 'en' ? 'EN' : lang === 'si' ? 'සිං' : 'தமி'}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md">{children}</div>
      </main>
    </div>
  );
}

export function LoginPage() {
  const { login, bootstrapSuperAdmin } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();

  const [checking, setChecking] = useState(true);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [orgName, setOrgName] = useState('Lanka Community Trust');

  // Login fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // First-run Super Admin fields
  const [adminName, setAdminName] = useState('');
  const [seedSampleData, setSeedSampleData] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<{ message: string; isDbError: boolean } | null>(null);

  const checkStatus = () => {
    setChecking(true);
    setConnectionError(null);
    setError(null);
    apiRequest<{ needsBootstrap: boolean; organizationName: string }>('/auth/bootstrap-status')
      .then((res) => {
        setNeedsBootstrap(res.needsBootstrap);
        if (res.organizationName) setOrgName(res.organizationName);
      })
      .catch((err: unknown) => {
        const isDbError = !(err instanceof ApiError) || err.status === 503;
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to reach the server. Please verify your deployment and database connection.';
        setConnectionError({ message: msg, isDbError });
      })
      .finally(() => setChecking(false));
  };

  useEffect(() => {
    checkStatus();
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email, password);
      navigate('/', { replace: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    setSubmitting(true);
    try {
      await bootstrapSuperAdmin({
        name: adminName,
        email,
        password,
        organizationName: orgName,
        seedSampleData,
      });
      navigate('/', { replace: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Initialization failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (checking) {
    return (
      <AuthShell>
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
          {t('common.loading')}
        </div>
      </AuthShell>
    );
  }

  if (connectionError) {
    return (
      <AuthShell>
        <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8 space-y-4">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              {connectionError.isDbError ? 'Database Connection Needed' : 'API Service Unavailable'}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {connectionError.isDbError
                ? 'The server is running, but could not complete the connection to MongoDB.'
                : 'The frontend could not reach the backend initialization endpoint (/api/auth/bootstrap-status).'}
            </p>
          </div>
          <AlertNotice type="error" message={connectionError.message} />
          {connectionError.isDbError && (
            <div className="text-xs text-slate-600 space-y-1.5 bg-slate-50 border border-slate-200 rounded-md p-3.5">
              <p className="font-semibold text-slate-800">Quick checklist for MongoDB Atlas:</p>
              <p>1. Open MongoDB Atlas &rarr; <strong>Network Access</strong> &rarr; <strong>Add IP Address</strong> &rarr; <strong>Allow Access from Anywhere (0.0.0.0/0)</strong>.</p>
              <p>2. Confirm your cluster is active (not paused) and your database user has read/write permission.</p>
              <p>3. Click <strong>Retry Connection</strong> below once updated.</p>
            </div>
          )}
          <button
            type="button"
            onClick={checkStatus}
            className="w-full py-2.5 px-4 text-sm font-semibold bg-teal-700 text-white rounded-md hover:bg-teal-800"
          >
            Retry Connection
          </button>
        </div>
      </AuthShell>
    );
  }

  if (needsBootstrap) {
    return (
      <AuthShell>
        <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8">
          <h1 className="text-xl font-semibold text-slate-900">{t('auth.firstRunTitle')}</h1>
          <p className="mt-1.5 text-sm text-slate-600">{t('auth.firstRunSubtitle')}</p>

          {error && (
            <div className="mt-4">
              <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />
            </div>
          )}

          <form onSubmit={handleBootstrap} className="mt-5 space-y-4">
            <div>
              <label htmlFor="boot-org" className="block text-sm font-medium text-slate-700 mb-1">
                {t('auth.orgName')}
              </label>
              <input
                id="boot-org"
                type="text"
                required
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label htmlFor="boot-name" className="block text-sm font-medium text-slate-700 mb-1">
                {t('auth.fullName')}
              </label>
              <input
                id="boot-name"
                type="text"
                required
                placeholder="e.g. Kamal Jayawardena"
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label htmlFor="boot-email" className="block text-sm font-medium text-slate-700 mb-1">
                {t('auth.email')}
              </label>
              <input
                id="boot-email"
                type="email"
                required
                placeholder="admin@organization.lk"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label htmlFor="boot-pass" className="block text-sm font-medium text-slate-700 mb-1">
                {t('auth.password')} <span className="text-xs text-slate-400 font-normal">(min 8 characters)</span>
              </label>
              <input
                id="boot-pass"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={seedSampleData}
                onChange={(e) => setSeedSampleData(e.target.checked)}
                className="mt-1 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <span>{t('auth.seedSample')}</span>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors disabled:opacity-50"
            >
              {submitting ? 'Initializing...' : t('auth.createSuperAdmin')}
            </button>
          </form>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8">
        <div className="flex items-center gap-2 text-teal-700 text-xs font-semibold mb-1">
          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{orgName}</span>
        </div>
        <h1 className="text-xl font-semibold text-slate-900">{t('auth.signIn')}</h1>
        <p className="mt-1 text-sm text-slate-600">{t('tagline')}</p>

        {error && (
          <div className="mt-4">
            <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />
          </div>
        )}

        <form onSubmit={handleLogin} className="mt-5 space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-sm font-medium text-slate-700 mb-1">
              {t('auth.email')}
            </label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="login-password" className="block text-sm font-medium text-slate-700">
                {t('auth.password')}
              </label>
              <Link to="/forgot-password" className="text-xs font-medium text-teal-700 hover:underline">
                {t('auth.forgotPassword')}
              </Link>
            </div>
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors disabled:opacity-50"
          >
            {submitting ? 'Signing in...' : t('auth.signIn')}
          </button>
        </form>

        <p className="mt-5 pt-4 border-t border-slate-200 text-xs text-slate-500">
          {t('auth.preauthorizedNotice')}
        </p>
      </div>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const { t } = useI18n();
  const [mode, setMode] = useState<'request' | 'complete'>('request');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [status, setStatus] = useState<{ type: 'success' | 'info' | 'error'; message: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setStatus(null);
    try {
      const res = await apiRequest<{ message: string; smtpConfigured: boolean }>('/auth/forgot-password', {
        method: 'POST',
        body: { email },
      });
      setStatus({ type: res.smtpConfigured ? 'success' : 'info', message: res.message });
    } catch (err: unknown) {
      setStatus({ type: 'error', message: err instanceof Error ? err.message : 'Request failed.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setStatus(null);
    try {
      const res = await apiRequest<{ message: string }>('/auth/reset-password', {
        method: 'POST',
        body: { token, newPassword },
      });
      setStatus({ type: 'success', message: res.message });
      setToken('');
      setNewPassword('');
    } catch (err: unknown) {
      setStatus({ type: 'error', message: err instanceof Error ? err.message : 'Reset failed.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell>
      <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8">
        <h1 className="text-xl font-semibold text-slate-900">{t('auth.resetPassword')}</h1>
        <div className="mt-4 flex gap-1 p-1 bg-slate-100 rounded-md">
          <button
            type="button"
            onClick={() => {
              setMode('request');
              setStatus(null);
            }}
            className={`flex-1 py-1.5 text-xs font-medium rounded ${
              mode === 'request' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Request Reset
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('complete');
              setStatus(null);
            }}
            className={`flex-1 py-1.5 text-xs font-medium rounded ${
              mode === 'complete' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Enter Reset Token
          </button>
        </div>

        {status && (
          <div className="mt-4">
            <AlertNotice type={status.type} message={status.message} onDismiss={() => setStatus(null)} />
          </div>
        )}

        {mode === 'request' ? (
          <form onSubmit={handleRequest} className="mt-5 space-y-4">
            <div>
              <label htmlFor="forgot-email" className="block text-sm font-medium text-slate-700 mb-1">
                {t('auth.email')}
              </label>
              <input
                id="forgot-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Request Password Reset'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleComplete} className="mt-5 space-y-4">
            <div>
              <label htmlFor="reset-token" className="block text-sm font-medium text-slate-700 mb-1">
                One-Time Reset Token
              </label>
              <input
                id="reset-token"
                type="text"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste token issued by Super Admin"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <div>
              <label htmlFor="reset-pass" className="block text-sm font-medium text-slate-700 mb-1">
                New Password (min 8 chars)
              </label>
              <input
                id="reset-pass"
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
            >
              {submitting ? 'Updating...' : 'Set New Password'}
            </button>
          </form>
        )}

        <div className="mt-5 pt-4 border-t border-slate-200 text-center">
          <Link to="/login" className="text-xs font-medium text-teal-700 hover:underline">
            Back to {t('auth.signIn')}
          </Link>
        </div>
      </div>
    </AuthShell>
  );
}
