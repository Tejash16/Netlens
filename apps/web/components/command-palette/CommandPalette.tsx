'use client';

import * as React from 'react';
import { Command } from 'cmdk';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { Activity, Shuffle, Webhook, Sun, Moon, Trash2, Pause, Play, Plus, OctagonPause } from 'lucide-react';
import { useUiStore } from '@/stores/ui-store';
import { useFlowStore } from '@/stores/flow-store';
import { useRuleStore } from '@/stores/rule-store';
import { useBreakpointStore } from '@/stores/breakpoint-store';
import { useHotkey } from '@/lib/hooks/use-hotkeys';

/**
 * ⌘K command palette (cmdk). Actions cover navigation, capture control, theme,
 * and quick rule creation — the Raycast-style spine of the app.
 */
export function CommandPalette() {
  const router = useRouter();
  const open = useUiStore((s) => s.commandOpen);
  const setOpen = useUiStore((s) => s.setCommandOpen);
  const toggleTheme = useUiStore((s) => s.toggleTheme);

  const setPaused = useFlowStore((s) => s.setPaused);
  const paused = useFlowStore((s) => s.paused);
  const clear = useFlowStore((s) => s.clear);
  const setEditing = useRuleStore((s) => s.setEditing);
  const toggleBp = useBreakpointStore((s) => s.toggleEnabled);

  useHotkey('mod+k', () => setOpen(!open), [open]);
  useHotkey('esc', () => open && setOpen(false), [open]);

  const run = (fn: () => void) => {
    fn();
    setOpen(false);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-start justify-center pt-[18vh]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setOpen(false)} />
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
            className="glass relative w-full max-w-xl overflow-hidden rounded-xl shadow-glass"
          >
            <Command label="Command palette" className="[&_[cmdk-input]]:outline-none">
              <Command.Input
                autoFocus
                placeholder="Type a command or search…"
                className="w-full border-b border-border bg-transparent px-4 py-3.5 text-sm placeholder:text-muted-foreground"
              />
              <Command.List className="thin-scrollbar max-h-80 overflow-auto p-2">
                <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">No results.</Command.Empty>

                <Group heading="Navigate">
                  <Item icon={Activity} onSelect={() => run(() => router.push('/inspect'))}>Go to Inspect</Item>
                  <Item icon={Shuffle} onSelect={() => run(() => router.push('/rules'))}>Go to Rewrite Rules</Item>
                  <Item icon={Webhook} onSelect={() => run(() => router.push('/mocks'))}>Go to Mocks</Item>
                </Group>

                <Group heading="Capture">
                  <Item icon={paused ? Play : Pause} onSelect={() => run(() => setPaused(!paused))}>
                    {paused ? 'Resume capture' : 'Pause capture'}
                  </Item>
                  <Item icon={Trash2} onSelect={() => run(clear)}>Clear session</Item>
                  <Item icon={OctagonPause} onSelect={() => run(toggleBp)}>Toggle breakpoints</Item>
                </Group>

                <Group heading="Create">
                  <Item icon={Plus} onSelect={() => run(() => { router.push('/rules'); setEditing('__new__'); })}>New rewrite rule</Item>
                </Group>

                <Group heading="Appearance">
                  <Item icon={Sun} onSelect={() => run(toggleTheme)}>Toggle light / dark</Item>
                  <Item icon={Moon} onSelect={() => run(toggleTheme)}>Switch theme</Item>
                </Group>
              </Command.List>
            </Command>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Group({ heading, children }: { heading: string; children: React.ReactNode }) {
  return (
    <Command.Group
      heading={heading}
      className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-muted-foreground"
    >
      {children}
    </Command.Group>
  );
}

function Item({ icon: Icon, onSelect, children }: { icon: React.ElementType; onSelect: () => void; children: React.ReactNode }) {
  return (
    <Command.Item
      onSelect={onSelect}
      className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-foreground data-[selected=true]:bg-muted"
    >
      <Icon className="h-4 w-4 text-muted-foreground" />
      {children}
    </Command.Item>
  );
}
