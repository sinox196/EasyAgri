'use client';

import type { Permission } from '@easy/compta-shared';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, onUnauthenticated, post, refreshAccess, setAccessToken } from '@/lib/api';
import type { Me } from '@/lib/types';

interface AuthState {
  me: Me | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<Me>;
  logout: () => Promise<void>;
  reload: () => Promise<void>;
  can: (p: Permission) => boolean;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const qc = useQueryClient();

  const reload = useCallback(async () => {
    const res = await api<{ user: Me }>('/auth/me');
    setMe(res.user);
  }, []);

  useEffect(() => {
    onUnauthenticated(() => {
      setAccessToken(null);
      setMe(null);
    });
    // Au chargement : le cookie httpOnly (s'il existe) redonne un jeton d'accès.
    void (async () => {
      try {
        if (await refreshAccess()) await reload();
      } catch {
        setMe(null);
      } finally {
        setLoading(false);
      }
    })();
  }, [reload]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await post<{ user: Me; accessToken: string }>('/auth/login', { email, password });
    setAccessToken(res.accessToken);
    setMe(res.user);
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    await post('/auth/logout').catch(() => undefined);
    setAccessToken(null);
    setMe(null);
    qc.clear();
  }, [qc]);

  const value = useMemo<AuthState>(
    () => ({ me, loading, login, logout, reload, can: (p) => !!me?.permissions.includes(p) }),
    [me, loading, login, logout, reload],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth hors de AuthProvider');
  return c;
}
