'use client';

import { create } from 'zustand';
import type { Flow, Protocol, WebSocketMessage } from '@netlens/shared';
import { flowType, responseSize, statusTone } from '@/lib/format';
import { generateMockFlows, makeWebSocketFlow } from '@/lib/mock-data';

export type StatusClass = 'info' | 'success' | 'redirect' | 'clientError' | 'serverError';

export interface FlowFilters {
  search: string;
  methods: Set<string>;
  protocols: Set<Protocol>;
  statusClasses: Set<StatusClass>;
  types: Set<string>;
  favoritesOnly: boolean;
  mockedOnly: boolean;
  errorsOnly: boolean;
}

export interface DomainGroup {
  host: string;
  flowIds: string[];
  count: number;
}

interface FlowStore {
  order: string[]; // seq-ordered flow ids
  byId: Map<string, Flow>;
  wsMessages: Map<string, WebSocketMessage[]>;
  selectedId: string | null;
  filters: FlowFilters;
  grouped: boolean;
  paused: boolean;

  // mutations (mirror the WS BackendToBrowser events)
  addFlow: (flow: Flow) => void;
  updateFlow: (flowId: string, patch: Partial<Flow>) => void;
  completeFlow: (flow: Flow) => void;
  addWsMessage: (message: WebSocketMessage) => void;

  select: (id: string | null) => void;
  toggleFavorite: (id: string) => void;
  addTag: (id: string, tag: string) => void;
  removeTag: (id: string, tag: string) => void;

  setSearch: (v: string) => void;
  toggleMethod: (m: string) => void;
  toggleProtocol: (p: Protocol) => void;
  toggleStatusClass: (s: StatusClass) => void;
  setFilterFlag: (key: 'favoritesOnly' | 'mockedOnly' | 'errorsOnly', v: boolean) => void;
  resetFilters: () => void;
  toggleGrouped: () => void;
  setPaused: (v: boolean) => void;

  clear: () => void;
  seed: () => void;

  // selectors
  filteredIds: () => string[];
  domainGroups: () => DomainGroup[];
}

const emptyFilters = (): FlowFilters => ({
  search: '',
  methods: new Set(),
  protocols: new Set(),
  statusClasses: new Set(),
  types: new Set(),
  favoritesOnly: false,
  mockedOnly: false,
  errorsOnly: false,
});

function matches(flow: Flow, f: FlowFilters): boolean {
  if (f.favoritesOnly && !flow.favorite) return false;
  if (f.mockedOnly && !flow.mocked) return false;
  if (f.errorsOnly && !flow.error && (flow.response?.statusCode ?? 0) < 400) return false;
  if (f.methods.size && !f.methods.has(flow.request.method.toUpperCase())) return false;
  if (f.protocols.size && !f.protocols.has(flow.protocol)) return false;
  if (f.types.size && !f.types.has(flowType(flow))) return false;
  if (f.statusClasses.size) {
    const tone = statusTone(flow.response?.statusCode);
    if (tone === 'pending' || !f.statusClasses.has(tone)) return false;
  }
  if (f.search.trim()) {
    const q = f.search.trim().toLowerCase();
    const hay =
      `${flow.request.method} ${flow.request.url} ${flow.request.host} ${flow.response?.statusCode ?? ''} ${(flow.tags ?? []).join(' ')}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

export const useFlowStore = create<FlowStore>((set, get) => ({
  order: [],
  byId: new Map(),
  wsMessages: new Map(),
  selectedId: null,
  filters: emptyFilters(),
  grouped: false,
  paused: false,

  addFlow: (flow) => {
    if (get().paused) return;
    set((state) => {
      if (state.byId.has(flow.id)) return state;
      const byId = new Map(state.byId);
      byId.set(flow.id, flow);
      return { byId, order: [...state.order, flow.id] };
    });
  },

  updateFlow: (flowId, patch) => {
    set((state) => {
      const existing = state.byId.get(flowId);
      if (!existing) return state;
      const byId = new Map(state.byId);
      byId.set(flowId, { ...existing, ...patch });
      return { byId };
    });
  },

  completeFlow: (flow) => {
    set((state) => {
      const byId = new Map(state.byId);
      const existed = byId.has(flow.id);
      byId.set(flow.id, { ...byId.get(flow.id), ...flow });
      return existed ? { byId } : { byId, order: [...state.order, flow.id] };
    });
  },

  addWsMessage: (message) => {
    set((state) => {
      const wsMessages = new Map(state.wsMessages);
      const list = wsMessages.get(message.flowId) ?? [];
      wsMessages.set(message.flowId, [...list, message]);
      return { wsMessages };
    });
  },

  select: (id) => set({ selectedId: id }),

  toggleFavorite: (id) =>
    set((state) => {
      const f = state.byId.get(id);
      if (!f) return state;
      const byId = new Map(state.byId);
      byId.set(id, { ...f, favorite: !f.favorite });
      return { byId };
    }),

  addTag: (id, tag) =>
    set((state) => {
      const f = state.byId.get(id);
      if (!f) return state;
      const tags = Array.from(new Set([...(f.tags ?? []), tag])).filter(Boolean);
      const byId = new Map(state.byId);
      byId.set(id, { ...f, tags });
      return { byId };
    }),

  removeTag: (id, tag) =>
    set((state) => {
      const f = state.byId.get(id);
      if (!f) return state;
      const byId = new Map(state.byId);
      byId.set(id, { ...f, tags: (f.tags ?? []).filter((t) => t !== tag) });
      return { byId };
    }),

  setSearch: (v) => set((s) => ({ filters: { ...s.filters, search: v } })),

  toggleMethod: (m) =>
    set((s) => {
      const methods = new Set(s.filters.methods);
      methods.has(m) ? methods.delete(m) : methods.add(m);
      return { filters: { ...s.filters, methods } };
    }),

  toggleProtocol: (p) =>
    set((s) => {
      const protocols = new Set(s.filters.protocols);
      protocols.has(p) ? protocols.delete(p) : protocols.add(p);
      return { filters: { ...s.filters, protocols } };
    }),

  toggleStatusClass: (sc) =>
    set((s) => {
      const statusClasses = new Set(s.filters.statusClasses);
      statusClasses.has(sc) ? statusClasses.delete(sc) : statusClasses.add(sc);
      return { filters: { ...s.filters, statusClasses } };
    }),

  setFilterFlag: (key, v) => set((s) => ({ filters: { ...s.filters, [key]: v } })),

  resetFilters: () => set({ filters: emptyFilters() }),

  toggleGrouped: () => set((s) => ({ grouped: !s.grouped })),

  setPaused: (v) => set({ paused: v }),

  clear: () =>
    set({ order: [], byId: new Map(), wsMessages: new Map(), selectedId: null }),

  seed: () => {
    const flows = generateMockFlows(40);
    const byId = new Map<string, Flow>();
    const order: string[] = [];
    for (const f of flows) {
      byId.set(f.id, f);
      order.push(f.id);
    }
    const wsMessages = new Map<string, WebSocketMessage[]>();
    for (const f of flows) {
      if (f.protocol === 'websocket') {
        const { messages } = makeWebSocketFlow();
        wsMessages.set(
          f.id,
          messages.map((m) => ({ ...m, flowId: f.id })),
        );
      }
    }
    set({ byId, order, wsMessages, selectedId: order[order.length - 1] ?? null });
  },

  filteredIds: () => {
    const { order, byId, filters } = get();
    const out: string[] = [];
    // Iterate newest -> oldest so freshly-captured requests appear at the TOP
    // of the list (no scrolling to find the latest call). `order` itself stays
    // oldest-first (append-only), which keeps `seq`/history-backfill intact.
    for (let i = order.length - 1; i >= 0; i--) {
      const f = byId.get(order[i]!);
      if (f && matches(f, filters)) out.push(order[i]!);
    }
    return out;
  },

  domainGroups: () => {
    const ids = get().filteredIds();
    const byId = get().byId;
    const map = new Map<string, string[]>();
    for (const id of ids) {
      const host = byId.get(id)?.request.host ?? 'unknown';
      const list = map.get(host) ?? [];
      list.push(id);
      map.set(host, list);
    }
    return Array.from(map.entries())
      .map(([host, flowIds]) => ({ host, flowIds, count: flowIds.length }))
      .sort((a, b) => b.count - a.count);
  },
}));

/** Convenience selector used across panels. */
export function useSelectedFlow(): Flow | null {
  return useFlowStore((s) => (s.selectedId ? s.byId.get(s.selectedId) ?? null : null));
}

export function flowSize(flow: Flow): number | undefined {
  return responseSize(flow);
}
