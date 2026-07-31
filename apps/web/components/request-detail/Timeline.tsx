'use client';

import { formatDuration } from '@/lib/format';
import type { TimingBreakdown } from '@netlens/shared';

const PHASES: { key: keyof TimingBreakdown; label: string; color: string }[] = [
  { key: 'dns', label: 'DNS lookup', color: 'hsl(268 70% 60%)' },
  { key: 'connect', label: 'TCP connect', color: 'hsl(210 90% 58%)' },
  { key: 'tls', label: 'TLS handshake', color: 'hsl(32 90% 54%)' },
  { key: 'ttfb', label: 'Waiting (TTFB)', color: 'hsl(152 58% 46%)' },
  { key: 'download', label: 'Content download', color: 'hsl(245 80% 64%)' },
];

/**
 * Request waterfall. Renders each timing phase as a proportional segment on a
 * shared track, then a per-phase legend with absolute durations — the classic
 * Charles/DevTools breakdown from the shared `TimingBreakdown`.
 */
export function Timeline({ timing }: { timing: TimingBreakdown }) {
  const segments = PHASES.map((p) => ({ ...p, value: timing[p.key] ?? 0 })).filter((s) => s.value > 0);
  const total = timing.total ?? segments.reduce((a, s) => a + s.value, 0);
  if (total <= 0) {
    return <p className="p-4 text-sm text-muted-foreground">No timing data for this flow.</p>;
  }

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-baseline justify-between">
        <span className="text-xs font-medium text-muted-foreground">Total time</span>
        <span className="font-mono text-lg font-semibold tabular-nums">{formatDuration(total)}</span>
      </div>

      <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
        {segments.map((s) => (
          <div
            key={s.key}
            style={{ width: `${(s.value / total) * 100}%`, background: s.color }}
            className="h-full first:rounded-l-full last:rounded-r-full"
            title={`${s.label}: ${formatDuration(s.value)}`}
          />
        ))}
      </div>

      <div className="space-y-1.5">
        {segments.map((s) => (
          <div key={s.key} className="flex items-center gap-2 text-xs">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
            <span className="flex-1 text-muted-foreground">{s.label}</span>
            <span className="w-32 max-w-[40%]">
              <span className="block h-1.5 rounded-full" style={{ width: `${(s.value / total) * 100}%`, background: s.color, minWidth: 2 }} />
            </span>
            <span className="w-16 text-right font-mono tabular-nums">{formatDuration(s.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
