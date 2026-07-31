'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Minimal horizontal resizable panel group. Panels declare a starting basis in
 * pixels; handles between them drag to redistribute. Sizes are clamped to each
 * panel's min. Deliberately dependency-free so the 3-pane inspector stays snappy.
 */

interface PanelDef {
  id: string;
  initial: number; // px
  min: number; // px
  max?: number; // px
  collapsible?: boolean;
}

interface ResizableContextValue {
  sizes: Record<string, number>;
  startDrag: (leftId: string, rightId: string, startX: number) => void;
}

const ResizableCtx = React.createContext<ResizableContextValue | null>(null);

export function ResizableGroup({
  panels,
  className,
  children,
  onResize,
}: {
  panels: PanelDef[];
  className?: string;
  children: React.ReactNode;
  onResize?: (sizes: Record<string, number>) => void;
}) {
  const [sizes, setSizes] = React.useState<Record<string, number>>(() =>
    Object.fromEntries(panels.map((p) => [p.id, p.initial])),
  );
  const panelMap = React.useRef(new Map(panels.map((p) => [p.id, p])));
  panelMap.current = new Map(panels.map((p) => [p.id, p]));

  const drag = React.useRef<{
    leftId: string;
    rightId: string;
    startX: number;
    leftStart: number;
    rightStart: number;
  } | null>(null);

  const startDrag = React.useCallback(
    (leftId: string, rightId: string, startX: number) => {
      drag.current = {
        leftId,
        rightId,
        startX,
        leftStart: sizes[leftId] ?? 0,
        rightStart: sizes[rightId] ?? 0,
      };
    },
    [sizes],
  );

  React.useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const d = drag.current;
      if (!d) return;
      const left = panelMap.current.get(d.leftId);
      const right = panelMap.current.get(d.rightId);
      if (!left || !right) return;
      const delta = e.clientX - d.startX;
      let nextLeft = d.leftStart + delta;
      let nextRight = d.rightStart - delta;
      // Clamp against mins/maxes while preserving the pair's total width.
      const total = d.leftStart + d.rightStart;
      nextLeft = Math.max(left.min, Math.min(nextLeft, left.max ?? total - right.min));
      nextRight = total - nextLeft;
      if (nextRight < right.min) {
        nextRight = right.min;
        nextLeft = total - nextRight;
      }
      setSizes((prev) => {
        const next = { ...prev, [d.leftId]: nextLeft, [d.rightId]: nextRight };
        onResize?.(next);
        return next;
      });
    };
    const onUp = () => {
      drag.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [onResize]);

  return (
    <ResizableCtx.Provider value={{ sizes, startDrag }}>
      <div className={cn('flex h-full w-full overflow-hidden', className)}>{children}</div>
    </ResizableCtx.Provider>
  );
}

export function ResizablePanel({
  id,
  className,
  children,
  grow,
}: {
  id: string;
  className?: string;
  children: React.ReactNode;
  /** when true, ignore the tracked size and flex-fill remaining space */
  grow?: boolean;
}) {
  const ctx = React.useContext(ResizableCtx);
  const width = ctx?.sizes[id];
  return (
    <div
      className={cn('h-full min-w-0 shrink-0 overflow-hidden', grow && 'flex-1', className)}
      style={grow ? undefined : { width }}
    >
      {children}
    </div>
  );
}

export function ResizableHandle({ leftId, rightId }: { leftId: string; rightId: string }) {
  const ctx = React.useContext(ResizableCtx);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      onMouseDown={(e) => {
        e.preventDefault();
        ctx?.startDrag(leftId, rightId, e.clientX);
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
      }}
      className="group relative z-10 flex w-px shrink-0 cursor-col-resize items-stretch bg-border"
    >
      <span className="absolute -inset-x-1.5 inset-y-0" />
      <span className="absolute inset-y-0 left-0 w-px bg-primary opacity-0 transition-opacity group-hover:opacity-100" />
    </div>
  );
}
