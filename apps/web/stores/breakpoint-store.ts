'use client';

import { create } from 'zustand';
import type { ArmedBreakpoint, Flow, RulePhase } from '@netlens/shared';
import { getActiveClient } from '@/lib/ws/active-client';

/** One paused flow awaiting user action at a breakpoint. */
export interface PendingBreakpoint {
  id: string; // synthetic id for the queue
  flowId: string;
  phase: RulePhase;
  flow: Flow;
  receivedAt: number;
}

interface BreakpointStore {
  queue: PendingBreakpoint[];
  enabled: boolean; // global breakpoints master switch (default OFF, Charles-style)
  armed: ArmedBreakpoint[]; // endpoints the user clicked "break on"
  enqueue: (bp: Omit<PendingBreakpoint, 'id' | 'receivedAt'>) => void;
  dequeue: (id: string) => void;
  clear: () => void;
  setEnabled: (v: boolean) => void;
  toggleEnabled: () => void;
  /** Arm/disarm "break on this endpoint" for a captured flow. */
  toggleArm: (flow: Flow) => void;
  isArmed: (flow: Flow) => boolean;
  /** Push the current (enabled, armed) config to the agent via the stream. */
  syncConfig: () => void;
  current: () => PendingBreakpoint | null;
}

function endpointOf(flow: Flow): { method: string; host: string; path: string } {
  return { method: flow.request.method, host: flow.request.host, path: flow.request.path };
}

function sameEndpoint(a: ArmedBreakpoint, e: { method: string; host: string; path: string }): boolean {
  return (
    a.host === e.host &&
    a.path === e.path &&
    (a.method === null || a.method.toUpperCase() === e.method.toUpperCase())
  );
}

function newId(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  } catch {
    /* fall through */
  }
  return `arm_${Math.random().toString(36).slice(2)}`;
}

export const useBreakpointStore = create<BreakpointStore>((set, get) => ({
  queue: [],
  enabled: false,
  armed: [],

  enqueue: (bp) =>
    set((s) => ({
      queue: [
        ...s.queue,
        { ...bp, id: `bp_${bp.flowId}_${bp.phase}_${newId()}`, receivedAt: Date.now() },
      ],
    })),
  dequeue: (id) => set((s) => ({ queue: s.queue.filter((b) => b.id !== id) })),
  clear: () => set({ queue: [] }),

  setEnabled: (v) => {
    set({ enabled: v });
    get().syncConfig();
  },
  toggleEnabled: () => {
    set((s) => ({ enabled: !s.enabled }));
    get().syncConfig();
  },

  toggleArm: (flow) => {
    const e = endpointOf(flow);
    set((s) => {
      const existing = s.armed.find((a) => sameEndpoint(a, e));
      if (existing) {
        return { armed: s.armed.filter((a) => a.id !== existing.id) };
      }
      const arm: ArmedBreakpoint = {
        id: newId(),
        method: e.method,
        host: e.host,
        path: e.path,
        on: ['request', 'response'],
      };
      return { armed: [...s.armed, arm] };
    });
    get().syncConfig();
  },
  isArmed: (flow) => {
    const e = endpointOf(flow);
    return get().armed.some((a) => sameEndpoint(a, e));
  },

  syncConfig: () => {
    const { enabled, armed } = get();
    getActiveClient()?.sendBreakpointConfig(enabled, armed);
  },

  current: () => get().queue[0] ?? null,
}));
