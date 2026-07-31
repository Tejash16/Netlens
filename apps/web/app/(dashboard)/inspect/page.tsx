'use client';

import * as React from 'react';
import { ResizableGroup, ResizablePanel, ResizableHandle } from '@/components/ui/resizable';
import { RequestList } from '@/components/request-list/RequestList';
import { RequestDetail } from '@/components/request-detail/RequestDetail';
import { useFlowStore } from '@/stores/flow-store';
import { useHotkey } from '@/lib/hooks/use-hotkeys';

/**
 * The Inspector — the core screen. Two resizable panes: the virtualized capture
 * list and the request detail. Arrow keys move the selection through the
 * currently-filtered list.
 */
export default function InspectPage() {
  const ids = useFlowStore((s) => s.filteredIds());
  const selectedId = useFlowStore((s) => s.selectedId);
  const select = useFlowStore((s) => s.select);

  const move = React.useCallback(
    (delta: number) => {
      if (ids.length === 0) return;
      const idx = selectedId ? ids.indexOf(selectedId) : -1;
      const next = Math.max(0, Math.min(ids.length - 1, idx + delta));
      select(ids[next]!);
    },
    [ids, selectedId, select],
  );

  useHotkey('arrowdown', () => move(1), [move]);
  useHotkey('arrowup', () => move(-1), [move]);
  useHotkey('j', () => move(1), [move]);
  useHotkey('k', () => move(-1), [move]);

  return (
    <ResizableGroup
      panels={[
        { id: 'list', initial: 620, min: 380 },
        { id: 'detail', initial: 520, min: 360 },
      ]}
    >
      <ResizablePanel id="list" className="border-r border-border">
        <RequestList />
      </ResizablePanel>
      <ResizableHandle leftId="list" rightId="detail" />
      <ResizablePanel id="detail" grow>
        <RequestDetail />
      </ResizablePanel>
    </ResizableGroup>
  );
}
