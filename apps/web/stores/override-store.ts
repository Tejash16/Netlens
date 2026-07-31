'use client';

import { create } from 'zustand';
import type { Flow } from '@netlens/shared';

/**
 * Coordinates the right-click "Change response" affordance: a request row opens
 * the context menu; the menu opens the inline editor; the editor turns the
 * edited response into a real rule. Kept in its own store so the list row and
 * the global overlay don't need to prop-drill.
 */
interface OverrideState {
  menu: { flow: Flow; x: number; y: number } | null;
  editing: Flow | null;
  openMenu: (flow: Flow, x: number, y: number) => void;
  closeMenu: () => void;
  openEditor: (flow: Flow) => void;
  closeEditor: () => void;
}

export const useOverrideStore = create<OverrideState>((set) => ({
  menu: null,
  editing: null,
  openMenu: (flow, x, y) => set({ menu: { flow, x, y } }),
  closeMenu: () => set({ menu: null }),
  openEditor: (flow) => set({ editing: flow, menu: null }),
  closeEditor: () => set({ editing: null }),
}));
