'use client';

import { create } from 'zustand';
import type { Rule } from '@netlens/shared';

/**
 * Client cache of rules. The canonical store is the backend (`/rules`), reached
 * through TanStack Query in lib/api/rules-api.ts. This Zustand store mirrors the
 * query cache so non-React code (WS client, command palette) can read/toggle
 * rules cheaply, and holds the "currently editing" draft.
 */

interface RuleStore {
  rules: Rule[];
  editingId: string | null; // id or '__new__'
  setRules: (rules: Rule[]) => void;
  upsert: (rule: Rule) => void;
  remove: (id: string) => void;
  setEditing: (id: string | null) => void;
  toggleEnabled: (id: string) => void;
}

export const useRuleStore = create<RuleStore>((set) => ({
  rules: [],
  editingId: null,
  setRules: (rules) => set({ rules: [...rules].sort((a, b) => a.priority - b.priority) }),
  upsert: (rule) =>
    set((s) => {
      const idx = s.rules.findIndex((r) => r.id === rule.id);
      const next = idx === -1 ? [...s.rules, rule] : s.rules.map((r) => (r.id === rule.id ? rule : r));
      return { rules: next.sort((a, b) => a.priority - b.priority) };
    }),
  remove: (id) => set((s) => ({ rules: s.rules.filter((r) => r.id !== id) })),
  setEditing: (id) => set({ editingId: id }),
  toggleEnabled: (id) =>
    set((s) => ({
      rules: s.rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)),
    })),
}));
