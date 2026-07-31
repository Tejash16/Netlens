'use client';

import { cn } from '@/lib/utils';
import { protocolLabel, statusTone } from '@/lib/format';
import type { Protocol } from '@netlens/shared';

const methodColors: Record<string, string> = {
  GET: 'text-method-get',
  POST: 'text-method-post',
  PUT: 'text-method-put',
  PATCH: 'text-method-patch',
  DELETE: 'text-method-delete',
};

export function MethodBadge({ method, className }: { method: string; className?: string }) {
  const m = method.toUpperCase();
  return (
    <span
      className={cn(
        'inline-flex min-w-[3.25rem] justify-center rounded px-1.5 py-0.5 font-mono text-2xs font-semibold uppercase tracking-wide',
        methodColors[m] ?? 'text-method-other',
        className,
      )}
    >
      {m}
    </span>
  );
}

const toneColor: Record<string, string> = {
  info: 'bg-status-info/15 text-status-info',
  success: 'bg-status-success/15 text-status-success',
  redirect: 'bg-status-redirect/15 text-status-redirect',
  clientError: 'bg-status-clientError/15 text-status-clientError',
  serverError: 'bg-status-serverError/15 text-status-serverError',
  pending: 'bg-muted text-muted-foreground',
};

export function StatusBadge({ status, className }: { status?: number; className?: string }) {
  const tone = statusTone(status);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-2xs font-semibold tabular-nums',
        toneColor[tone],
        className,
      )}
    >
      {tone === 'pending' && (
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
      )}
      {status ?? '···'}
    </span>
  );
}

export function ProtocolBadge({ protocol, className }: { protocol: Protocol; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-2xs text-muted-foreground',
        className,
      )}
    >
      {protocolLabel(protocol)}
    </span>
  );
}
