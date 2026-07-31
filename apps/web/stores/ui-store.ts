'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Theme = 'dark' | 'light';

interface LayoutSizes {
  sidebar: number;
  list: number;
}

interface UiStore {
  theme: Theme;
  commandOpen: boolean;
  layout: LayoutSizes;
  detailCollapsed: boolean;
  activeSessionId: string;
  setTheme: (t: Theme) => void;
  toggleTheme: () => void;
  setCommandOpen: (v: boolean) => void;
  toggleCommand: () => void;
  setLayout: (sizes: Partial<LayoutSizes>) => void;
  setActiveSession: (id: string) => void;
}

export const useUiStore = create<UiStore>()(
  persist(
    (set) => ({
      theme: 'dark',
      commandOpen: false,
      layout: { sidebar: 240, list: 560 },
      detailCollapsed: false,
      activeSessionId: 'sess_live',
      setTheme: (theme) => set({ theme }),
      toggleTheme: () => set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' })),
      setCommandOpen: (commandOpen) => set({ commandOpen }),
      toggleCommand: () => set((s) => ({ commandOpen: !s.commandOpen })),
      setLayout: (sizes) => set((s) => ({ layout: { ...s.layout, ...sizes } })),
      setActiveSession: (activeSessionId) => set({ activeSessionId }),
    }),
    {
      name: 'netlens-ui',
      partialize: (s) => ({ theme: s.theme, layout: s.layout, activeSessionId: s.activeSessionId }),
    },
  ),
);
