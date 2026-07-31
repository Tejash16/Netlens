'use client';

import { Search, Pause, Play, Trash2, Sun, Moon, Command, CircleDot, OctagonPause } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui-store';
import { useFlowStore } from '@/stores/flow-store';
import { useBreakpointStore } from '@/stores/breakpoint-store';
import { useConnectionStore } from '@/stores/connection-store';

/**
 * Global top bar: capture controls, breakpoint master switch, an agent-online
 * indicator, command-palette launcher, and the theme toggle.
 */
export function TopBar() {
  const theme = useUiStore((s) => s.theme);
  const toggleTheme = useUiStore((s) => s.toggleTheme);
  const toggleCommand = useUiStore((s) => s.toggleCommand);

  const paused = useFlowStore((s) => s.paused);
  const setPaused = useFlowStore((s) => s.setPaused);
  const clear = useFlowStore((s) => s.clear);

  const bpEnabled = useBreakpointStore((s) => s.enabled);
  const toggleBp = useBreakpointStore((s) => s.toggleEnabled);
  const armedCount = useBreakpointStore((s) => s.armed.length);

  const agentOnline = useConnectionStore((s) => s.online);

  return (
    <header className="flex h-12 items-center gap-2 border-b border-border bg-surface/40 px-3">
      <button
        onClick={toggleCommand}
        className="flex h-8 min-w-[16rem] items-center gap-2 rounded-md border border-border bg-surface px-2.5 text-sm text-muted-foreground transition-colors hover:border-ring/50"
      >
        <Search className="h-3.5 w-3.5" />
        <span>Search & commands</span>
        <span className="ml-auto flex items-center gap-0.5 rounded border border-border px-1 text-2xs">
          <Command className="h-2.5 w-2.5" />K
        </span>
      </button>

      <div className="ml-2 flex items-center gap-1">
        <TopButton active={!paused} onClick={() => setPaused(!paused)} title={paused ? 'Resume capture' : 'Pause capture'}>
          {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          {paused ? 'Resume' : 'Pause'}
        </TopButton>
        <TopButton onClick={clear} title="Clear session">
          <Trash2 className="h-3.5 w-3.5" />
          Clear
        </TopButton>
        <TopButton active={bpEnabled} onClick={toggleBp} title="Master switch for click-to-break endpoints">
          <OctagonPause className="h-3.5 w-3.5" />
          Breakpoints {bpEnabled ? 'on' : 'off'}
          {armedCount > 0 && (
            <span className="ml-0.5 rounded bg-status-clientError/15 px-1 text-2xs text-status-clientError">{armedCount}</span>
          )}
        </TopButton>
      </div>

      <div className="ml-auto flex items-center gap-3">
        <span className={cn('flex items-center gap-1.5 text-2xs', agentOnline ? 'text-status-success' : 'text-muted-foreground')}>
          <CircleDot className="h-3 w-3" />
          Agent {agentOnline ? 'connected' : 'offline'}
        </span>
        <button
          onClick={toggleTheme}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          title="Toggle theme"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </div>
    </header>
  );
}

function TopButton({ active, onClick, title, children }: { active?: boolean; onClick: () => void; title: string; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs transition-colors',
        active ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}
