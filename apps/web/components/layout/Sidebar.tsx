'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, Shuffle, Webhook, Boxes, GitCompare, Radio, Smartphone, Copy, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { useFlowStore } from '@/stores/flow-store';
import { useConnectionStore } from '@/stores/connection-store';

const NAV = [
  { href: '/inspect', label: 'Inspect', icon: Activity },
  { href: '/rules', label: 'Rewrite Rules', icon: Shuffle },
  { href: '/mocks', label: 'Mocks', icon: Webhook },
  { href: '/collections', label: 'Collections', icon: Boxes },
  { href: '/compare', label: 'Compare', icon: GitCompare },
];

export function Sidebar() {
  const pathname = usePathname();
  const sessionId = useAuthStore((s) => s.ctx.sessionId);
  const captured = useFlowStore((s) => s.order.length);
  const online = useConnectionStore((s) => s.online);
  const proxyHost = useConnectionStore((s) => s.proxyHost);
  const proxyPort = useConnectionStore((s) => s.proxyPort);

  return (
    <aside className="flex h-full flex-col border-r border-border bg-surface/40">
      <div className="flex items-center gap-2 px-4 py-3.5">
        <div className="flex h-6 w-6 items-center justify-center rounded-md bg-primary text-primary-foreground shadow-glow">
          <Radio className="h-3.5 w-3.5" />
        </div>
        <span className="text-sm font-semibold tracking-tight">Netlens</span>
      </div>

      <nav className="space-y-0.5 px-2">
        {NAV.map((item) => {
          const active = pathname === item.href || (item.href !== '/inspect' && pathname.startsWith(item.href));
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors',
                active ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground',
              )}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="mt-6 px-3">
        <h4 className="mb-1.5 px-1 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Sessions</h4>
        <div className="space-y-0.5">
          {sessionId ? (
            <div className="flex w-full flex-col items-start rounded-md bg-muted px-2 py-1.5 text-left">
              <span className="flex w-full items-center gap-1.5 text-xs font-medium">
                <span className="h-1.5 w-1.5 animate-pulse-ring rounded-full bg-status-success" />
                Live capture
              </span>
              <span className="truncate text-2xs text-muted-foreground">
                {captured} request{captured === 1 ? '' : 's'} captured
              </span>
            </div>
          ) : (
            <div className="px-2 py-1.5 text-2xs text-muted-foreground">No active capture</div>
          )}
        </div>
      </div>

      <div className="mt-4 px-3">
        <h4 className="mb-1.5 px-1 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
          Connect your phone
        </h4>
        <PhoneSetup online={online} host={proxyHost} port={proxyPort} />
      </div>

      <div className="mt-auto p-3">
        <div className="glass rounded-lg p-2.5 text-2xs text-muted-foreground">
          <span className="font-medium text-foreground">Free plan</span> · 1 agent, unlimited local capture. Upgrade for team workspaces & cloud history.
        </div>
      </div>
    </aside>
  );
}

/**
 * Shows the exact proxy address (IP:port) a phone should be pointed at, copyable
 * in one click. The IP is auto-detected and reported live by the agent, so a
 * non-technical user never has to hunt for it. Falls back to a helpful hint when
 * the agent is offline (nothing to point at yet).
 */
function PhoneSetup({ online, host, port }: { online: boolean; host: string | null; port: number | null }) {
  const [copied, setCopied] = React.useState(false);
  const address = host && port ? `${host}:${port}` : null;

  const copy = React.useCallback(() => {
    if (!address) return;
    void navigator.clipboard?.writeText(address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }, [address]);

  if (!online || !address) {
    return (
      <div className="rounded-md border border-dashed border-border px-2 py-1.5 text-2xs text-muted-foreground">
        {online ? 'Detecting proxy address…' : 'Agent offline — start the agent to get a proxy address.'}
      </div>
    );
  }

  return (
    <div className="rounded-md border border-border bg-muted/50 px-2 py-1.5">
      <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
        <Smartphone className="h-3 w-3" />
        Phone Wi-Fi proxy (manual)
      </div>
      <button
        onClick={copy}
        title="Copy proxy address"
        className="mt-1 flex w-full items-center gap-1.5 rounded bg-surface px-2 py-1 text-left font-mono text-xs text-foreground transition-colors hover:bg-surface/70"
      >
        <span className="truncate">{address}</span>
        {copied ? (
          <Check className="ml-auto h-3 w-3 shrink-0 text-status-success" />
        ) : (
          <Copy className="ml-auto h-3 w-3 shrink-0 text-muted-foreground" />
        )}
      </button>
      <div className="mt-1 px-0.5 text-[10px] leading-tight text-muted-foreground">
        Host <span className="font-mono text-foreground">{host}</span> · Port{' '}
        <span className="font-mono text-foreground">{port}</span> · same Wi-Fi + trust the CA.
      </div>
    </div>
  );
}
