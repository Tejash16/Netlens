'use client';

import * as React from 'react';
import { Radio } from 'lucide-react';
import { useAuthStore } from '@/stores/auth-store';

/**
 * Gates the dashboard behind authentication. On mount it restores any persisted
 * session; while unauthenticated it shows a login form. Children (the live
 * dashboard) render only once a token + capture context are resolved.
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const status = useAuthStore((s) => s.status);
  const init = useAuthStore((s) => s.init);
  const logout = useAuthStore((s) => s.logout);

  React.useEffect(() => {
    void init();
    // If any API call reports an expired/invalid token, drop back to the login
    // screen instead of leaving the user stuck on a dead action.
    const onUnauthorized = () => logout();
    window.addEventListener('netlens:unauthorized', onUnauthorized);
    return () => window.removeEventListener('netlens:unauthorized', onUnauthorized);
  }, [init, logout]);

  if (status === 'authed') return <>{children}</>;
  if (status === 'loading') return <Splash label="Connecting to Netlens…" />;
  return <LoginForm />;
}

function Splash({ label }: { label: string }) {
  return (
    <div className="flex h-screen items-center justify-center bg-background text-muted-foreground">
      <div className="flex items-center gap-2 text-sm">
        <div className="flex h-6 w-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Radio className="h-3.5 w-3.5 animate-pulse" />
        </div>
        {label}
      </div>
    </div>
  );
}

function LoginForm() {
  const login = useAuthStore((s) => s.login);
  const error = useAuthStore((s) => s.error);
  const [email, setEmail] = React.useState('admin@netlens.local');
  const [password, setPassword] = React.useState('netlens123');
  const [busy, setBusy] = React.useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await login(email, password);
    } catch {
      /* error surfaced via store */
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-screen items-center justify-center bg-background">
      <form
        onSubmit={submit}
        className="glass w-[22rem] rounded-xl border border-border p-6 shadow-glow"
      >
        <div className="mb-5 flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground shadow-glow">
            <Radio className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight">Netlens</div>
            <div className="text-2xs text-muted-foreground">Sign in to your workspace</div>
          </div>
        </div>

        <label className="mb-1 block text-2xs font-medium uppercase tracking-wide text-muted-foreground">
          Email
        </label>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="username"
          className="mb-3 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary"
        />

        <label className="mb-1 block text-2xs font-medium uppercase tracking-wide text-muted-foreground">
          Password
        </label>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          className="mb-4 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary"
        />

        {error && <div className="mb-3 text-2xs text-status-server-error">{error}</div>}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-md bg-primary py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
