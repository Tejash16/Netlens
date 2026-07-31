'use client';

import * as React from 'react';

type Handler = (e: KeyboardEvent) => void;

/**
 * Tiny global hotkey hook. Combos are described as "mod+k", "shift+/", "esc",
 * "g i" (chords are not supported here — keep it single-combo). `mod` maps to
 * Cmd on macOS and Ctrl elsewhere.
 */
export function useHotkey(combo: string, handler: Handler, deps: React.DependencyList = []) {
  const savedHandler = React.useRef(handler);
  savedHandler.current = handler;

  React.useEffect(() => {
    const parts = combo.toLowerCase().split('+');
    const key = parts[parts.length - 1];
    const needMod = parts.includes('mod');
    const needShift = parts.includes('shift');
    const needAlt = parts.includes('alt');

    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      // allow mod-combos even while typing (e.g. Cmd+K); block bare keys
      if (typing && !needMod && key !== 'escape') return;

      const mod = e.metaKey || e.ctrlKey;
      if (needMod && !mod) return;
      if (!needMod && mod) return;
      if (needShift && !e.shiftKey) return;
      if (needAlt && !e.altKey) return;

      const pressed = e.key.toLowerCase();
      const normalized = pressed === ' ' ? 'space' : pressed === 'escape' ? 'escape' : pressed;
      const want = key === 'esc' ? 'escape' : key;
      if (normalized === want) {
        e.preventDefault();
        savedHandler.current(e);
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [combo, ...deps]);
}
