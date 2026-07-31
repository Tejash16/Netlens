'use client';

import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useUiStore } from '@/stores/ui-store';

/**
 * Client providers: TanStack Query for server state + a theme sync that mirrors
 * the Zustand `theme` onto <html class="dark|light"> so Tailwind's dark variant
 * and the CSS-variable palette switch instantly.
 */
export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 },
        },
      }),
  );

  const theme = useUiStore((s) => s.theme);
  React.useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark', 'light');
    root.classList.add(theme);
    root.style.colorScheme = theme;
  }, [theme]);

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
