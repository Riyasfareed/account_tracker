import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, setApiAuthToken, setOnUnauthorizedHandler } from '../lib/api';
import { useI18n } from '../i18n/translations';
import type { Language, ProjectStatus, PublicUser } from '../shared/types';

export interface AccessibleProjectOption {
  id: string;
  code: string;
  name: string;
  status: ProjectStatus;
}

interface AuthContextValue {
  user: PublicUser | null;
  organizationName: string;
  loading: boolean;
  projects: AccessibleProjectOption[];
  activeProjectId: string;
  setActiveProjectId: (projectId: string) => void;
  login: (email: string, password: string) => Promise<void>;
  bootstrapSuperAdmin: (payload: {
    name: string;
    email: string;
    password: string;
    organizationName: string;
    seedSampleData: boolean;
  }) => Promise<void>;
  logout: () => void;
  refreshUser: () => Promise<void>;
  refreshProjects: () => Promise<void>;
  updateLanguagePreference: (lang: Language) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { setLanguage } = useI18n();
  const [user, setUser] = useState<PublicUser | null>(null);
  const [organizationName, setOrganizationName] = useState('Community Finance Manager');
  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<AccessibleProjectOption[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');

  const refreshProjects = useCallback(async () => {
    try {
      const res = await apiRequest<{ projects: AccessibleProjectOption[] }>('/projects');
      setProjects(res.projects);
      setActiveProjectId((prev) => {
        if (prev && res.projects.some((p) => p.id === prev)) return prev;
        return res.projects[0]?.id ?? '';
      });
    } catch {
      setProjects([]);
    }
  }, []);

  useEffect(() => {
    setOnUnauthorizedHandler(() => {
      setApiAuthToken(null);
      setUser(null);
      setProjects([]);
      setActiveProjectId('');
    });
    return () => setOnUnauthorizedHandler(null);
  }, []);

  const loadBootstrapAndSession = useCallback(async () => {
    try {
      const [info, meRes] = await Promise.all([
        apiRequest<{ organizationName: string }>('/auth/bootstrap-status').catch(() => null),
        apiRequest<{ user?: PublicUser }>('/auth/me').catch(() => null),
      ]);
      if (info?.organizationName) {
        setOrganizationName(info.organizationName);
      }
      if (meRes?.user) {
        setUser(meRes.user);
        setLanguage(meRes.user.preferredLanguage || 'en');
        await refreshProjects();
      }
    } finally {
      setLoading(false);
    }
  }, [refreshProjects, setLanguage]);

  useEffect(() => {
    void loadBootstrapAndSession();
  }, [loadBootstrapAndSession]);

  const refreshUser = useCallback(async () => {
    const res = await apiRequest<{ user?: PublicUser }>('/auth/me');
    if (!res?.user) {
      throw new Error('Invalid session response from server.');
    }
    setUser(res.user);
    setLanguage(res.user.preferredLanguage || 'en');
    const settingsRes = await apiRequest<{ settings?: { organizationName?: string } }>('/settings').catch(() => null);
    if (settingsRes?.settings?.organizationName) {
      setOrganizationName(settingsRes.settings.organizationName);
    }
  }, [setLanguage]);

  const login = async (email: string, password: string) => {
    const res = await apiRequest<{ token?: string; user?: PublicUser }>('/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    if (!res?.token || !res?.user) {
      throw new Error('Sign-in failed: server returned an incomplete authentication response.');
    }
    setApiAuthToken(res.token);
    setUser(res.user);
    setLanguage(res.user.preferredLanguage || 'en');
    await refreshProjects();
    const settingsRes = await apiRequest<{ settings?: { organizationName?: string } }>('/settings').catch(() => null);
    if (settingsRes?.settings?.organizationName) {
      setOrganizationName(settingsRes.settings.organizationName);
    }
  };

  const bootstrapSuperAdmin = async (payload: {
    name: string;
    email: string;
    password: string;
    organizationName: string;
    seedSampleData: boolean;
  }) => {
    const res = await apiRequest<{ token?: string; user?: PublicUser }>('/auth/bootstrap', {
      method: 'POST',
      body: payload,
    });
    if (!res?.token || !res?.user) {
      throw new Error('Setup failed: server returned an incomplete authentication response.');
    }
    setApiAuthToken(res.token);
    setUser(res.user);
    setOrganizationName(payload.organizationName || 'Lanka Community Trust');
    setLanguage(res.user.preferredLanguage || 'en');
    await refreshProjects();
  };

  const logout = () => {
    setApiAuthToken(null);
    setUser(null);
    setProjects([]);
    setActiveProjectId('');
    void apiRequest('/auth/logout', { method: 'POST' }).catch(() => null);
  };

  const updateLanguagePreference = async (lang: Language) => {
    setLanguage(lang);
    if (user) {
      try {
        const res = await apiRequest<{ user: PublicUser }>('/profile', {
          method: 'PATCH',
          body: { preferredLanguage: lang },
        });
        setUser(res.user);
      } catch {
        // Keep local UI language even if network hiccups
      }
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        organizationName,
        loading,
        projects,
        activeProjectId,
        setActiveProjectId,
        login,
        bootstrapSuperAdmin,
        logout,
        refreshUser,
        refreshProjects,
        updateLanguagePreference,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
