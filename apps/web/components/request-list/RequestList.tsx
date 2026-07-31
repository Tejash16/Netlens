'use client';

import * as React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Star, Zap, Lock, OctagonPause } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useFlowStore } from '@/stores/flow-store';
import { useBreakpointStore } from '@/stores/breakpoint-store';
import { useOverrideStore } from '@/stores/override-store';
import { formatBytes, formatClock, formatDuration, flowDuration, flowType, responseSize, truncateMiddle } from '@/lib/format';
import { MethodBadge, StatusBadge, ProtocolBadge } from '@/components/shared/pills';
import { RequestListToolbar } from './RequestListToolbar';
import type { Flow } from '@netlens/shared';

const ROW_H = 34;

/**
 * The core capture list. Virtualized with @tanstack/react-virtual so it stays
 * at 60fps with 100k+ rows: only the visible window is in the DOM, the rest is
 * spacer height. Rows read from the flow store's `filteredIds()` selector; the
 * grouped mode collapses by domain.
 */
export function RequestList() {
  const grouped = useFlowStore((s) => s.grouped);
  return (
    <div className="flex h-full flex-col">
      <RequestListToolbar />
      <ListHeader />
      {grouped ? <GroupedList /> : <FlatList />}
      <ListFooter />
    </div>
  );
}

function ListHeader() {
  return (
    <div className="grid grid-cols-[3.5rem_3.25rem_1fr_9rem_4.5rem_4.5rem_4rem] items-center gap-2 border-b border-border bg-surface/60 px-3 py-1.5 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
      <span>Method</span>
      <span>Status</span>
      <span>URL</span>
      <span>Domain</span>
      <span className="text-right">Time</span>
      <span className="text-right">Size</span>
      <span className="text-right">Proto</span>
    </div>
  );
}

function FlatList() {
  const parentRef = React.useRef<HTMLDivElement>(null);
  const ids = useFlowStore((s) => s.filteredIds());
  const byId = useFlowStore((s) => s.byId);
  const selectedId = useFlowStore((s) => s.selectedId);
  const select = useFlowStore((s) => s.select);

  const virtualizer = useVirtualizer({
    count: ids.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_H,
    overscan: 16,
  });

  return (
    <div ref={parentRef} className="thin-scrollbar min-h-0 flex-1 overflow-auto">
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((vi) => {
          const id = ids[vi.index]!;
          const flow = byId.get(id);
          if (!flow) return null;
          return (
            <div
              key={id}
              style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: ROW_H, transform: `translateY(${vi.start}px)` }}
            >
              <Row flow={flow} selected={id === selectedId} onSelect={() => select(id)} />
            </div>
          );
        })}
      </div>
      {ids.length === 0 && <Empty />}
    </div>
  );
}

function GroupedList() {
  const groups = useFlowStore((s) => s.domainGroups());
  const byId = useFlowStore((s) => s.byId);
  const selectedId = useFlowStore((s) => s.selectedId);
  const select = useFlowStore((s) => s.select);
  const [collapsed, setCollapsed] = React.useState<Set<string>>(new Set());

  return (
    <div className="thin-scrollbar min-h-0 flex-1 overflow-auto">
      {groups.map((g) => {
        const isCollapsed = collapsed.has(g.host);
        return (
          <div key={g.host}>
            <button
              onClick={() =>
                setCollapsed((prev) => {
                  const n = new Set(prev);
                  n.has(g.host) ? n.delete(g.host) : n.add(g.host);
                  return n;
                })
              }
              className="sticky top-0 z-10 flex w-full items-center gap-2 border-b border-border bg-surface/90 px-3 py-1.5 text-left text-xs font-medium backdrop-blur"
            >
              <span className={cn('transition-transform', isCollapsed ? '' : 'rotate-90')}>▸</span>
              <span className="text-foreground">{g.host}</span>
              <span className="rounded bg-muted px-1.5 text-2xs text-muted-foreground">{g.count}</span>
            </button>
            {!isCollapsed &&
              g.flowIds.map((id) => {
                const flow = byId.get(id);
                if (!flow) return null;
                return <Row key={id} flow={flow} selected={id === selectedId} onSelect={() => select(id)} dense />;
              })}
          </div>
        );
      })}
      {groups.length === 0 && <Empty />}
    </div>
  );
}

function Row({ flow, selected, onSelect, dense }: { flow: Flow; selected: boolean; onSelect: () => void; dense?: boolean }) {
  const toggleFavorite = useFlowStore((s) => s.toggleFavorite);
  const toggleArm = useBreakpointStore((s) => s.toggleArm);
  const armed = useBreakpointStore((s) =>
    s.armed.some(
      (a) =>
        a.host === flow.request.host &&
        a.path === flow.request.path &&
        (a.method === null || a.method.toUpperCase() === flow.request.method.toUpperCase()),
    ),
  );
  const openMenu = useOverrideStore((s) => s.openMenu);
  const isError = flow.error || (flow.response?.statusCode ?? 0) >= 400;
  return (
    <div
      onClick={onSelect}
      onContextMenu={(e) => {
        e.preventDefault();
        onSelect();
        openMenu(flow, e.clientX, e.clientY);
      }}
      style={{ height: ROW_H }}
      className={cn(
        'group grid cursor-pointer grid-cols-[3.5rem_3.25rem_1fr_9rem_4.5rem_4.5rem_4rem] items-center gap-2 border-b border-border/50 px-3 text-xs transition-colors',
        selected ? 'bg-primary/10' : 'hover:bg-muted/40',
        dense && 'pl-6',
      )}
    >
      <MethodBadge method={flow.request.method} />
      <StatusBadge status={flow.response?.statusCode} />
      <span className="flex min-w-0 items-center gap-1.5">
        <button
          onClick={(e) => { e.stopPropagation(); toggleFavorite(flow.id); }}
          className={cn('shrink-0', flow.favorite ? 'text-status-redirect' : 'text-transparent group-hover:text-muted-foreground hover:!text-status-redirect')}
        >
          <Star className={cn('h-3 w-3', flow.favorite && 'fill-current')} />
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); toggleArm(flow); }}
          title={armed ? 'Stop breaking on this endpoint' : 'Break on this endpoint (edit before it reaches the phone)'}
          className={cn('shrink-0', armed ? 'text-status-clientError' : 'text-transparent group-hover:text-muted-foreground hover:!text-status-clientError')}
        >
          <OctagonPause className="h-3 w-3" />
        </button>
        {flow.scheme === 'https' || flow.request.scheme === 'https' ? (
          <Lock className="h-3 w-3 shrink-0 text-muted-foreground/60" />
        ) : null}
        {flow.mocked && <Zap className="h-3 w-3 shrink-0 text-primary" />}
        <span className={cn('truncate font-mono', isError ? 'text-status-clientError' : 'text-foreground')}>
          {truncateMiddle(flow.request.path, 72)}
        </span>
        {flow.tags?.map((t) => (
          <span key={t} className="shrink-0 rounded bg-accent px-1 text-2xs text-accent-foreground">{t}</span>
        ))}
      </span>
      <span className="truncate text-muted-foreground">{flow.request.host}</span>
      <span className="text-right tabular-nums text-muted-foreground">{formatDuration(flowDuration(flow))}</span>
      <span className="text-right tabular-nums text-muted-foreground">{formatBytes(responseSize(flow))}</span>
      <span className="flex justify-end"><ProtocolBadge protocol={flow.protocol} /></span>
    </div>
  );
}

function ListFooter() {
  const total = useFlowStore((s) => s.order.length);
  const shown = useFlowStore((s) => s.filteredIds().length);
  const paused = useFlowStore((s) => s.paused);
  return (
    <div className="flex items-center justify-between border-t border-border bg-surface/60 px-3 py-1 text-2xs text-muted-foreground">
      <span>{shown === total ? `${total} requests` : `${shown} of ${total} requests`}</span>
      <span className="flex items-center gap-1.5">
        <span className={cn('h-1.5 w-1.5 rounded-full', paused ? 'bg-muted-foreground' : 'animate-pulse-ring bg-status-success')} />
        {paused ? 'Paused' : 'Capturing'}
      </span>
    </div>
  );
}

function Empty() {
  return (
    <div className="flex h-40 flex-col items-center justify-center gap-1 text-center text-sm text-muted-foreground">
      <span className="text-2xl">🕸️</span>
      No requests match your filters
    </div>
  );
}
