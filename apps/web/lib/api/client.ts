/**
 * Thin fetch wrapper. Points at NEXT_PUBLIC_API_URL and attaches the stored
 * access token (set by the auth store on login). When no token is present the
 * app is "not live" and the mock API layers (rules-api.ts / mocks-api.ts) serve
 * seed data instead — see `isLive()`.
 */

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

const TOKEN_KEY = 'netlens.token';

export function authToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  if (typeof window !== 'undefined') window.localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  if (typeof window !== 'undefined') window.localStorage.removeItem(TOKEN_KEY);
}

/** True once we have an access token, i.e. the dashboard is talking to a real backend. */
export function isLive(): boolean {
  return !!authToken();
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = authToken();
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 401) {
    // Token missing/expired — drop it and let the app fall back to the login gate.
    clearToken();
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('netlens:unauthorized'));
    throw new Error('API 401 (session expired)');
  }
  if (!res.ok) {
    throw new Error(`API ${res.status} ${res.statusText} for ${path}`);
  }
  // 204 No Content etc. — nothing to parse.
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Simulate network latency for the mock layer so optimistic UI is visible. */
export function delay<T>(value: T, ms = 220): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}
