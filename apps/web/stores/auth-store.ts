'use client';

import { create } from 'zustand';
import { API_URL, apiFetch, authToken, clearToken, setToken } from '@/lib/api/client';

interface CaptureContext {
  workspaceId: string | null;
  projectId: string | null;
  sessionId: string | null;
}

interface AuthUser {
  id: string;
  email: string;
  name?: string | null;
}

interface AuthState {
  status: 'loading' | 'anon' | 'authed';
  token: string | null;
  user: AuthUser | null;
  ctx: CaptureContext;
  error: string | null;
  /** Restore a persisted session on app load. */
  init: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

const EMPTY_CTX: CaptureContext = { workspaceId: null, projectId: null, sessionId: null };

export const useAuthStore = create<AuthState>((set) => ({
  status: 'loading',
  token: null,
  user: null,
  ctx: EMPTY_CTX,
  error: null,

  init: async () => {
    const token = authToken();
    if (!token) {
      set({ status: 'anon' });
      return;
    }
    set({ token });
    try {
      const ctx = await apiFetch<CaptureContext>('/api/auth/bootstrap');
      set({ ctx, status: 'authed' });
    } catch {
      // token expired/invalid — drop it and show the login screen
      clearToken();
      set({ token: null, ctx: EMPTY_CTX, status: 'anon' });
    }
  },

  login: async (email, password) => {
    set({ error: null });
    let result: { accessToken: string; user: AuthUser };
    try {
      const res = await fetch(`${API_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) throw new Error(String(res.status));
      result = (await res.json()) as { accessToken: string; user: AuthUser };
    } catch {
      set({ error: 'Invalid email or password (or the API is not running).' });
      throw new Error('login failed');
    }
    setToken(result.accessToken);
    set({ token: result.accessToken, user: result.user });
    const ctx = await apiFetch<CaptureContext>('/api/auth/bootstrap');
    set({ ctx, status: 'authed' });
  },

  logout: () => {
    clearToken();
    set({ status: 'anon', token: null, user: null, ctx: EMPTY_CTX });
  },
}));
