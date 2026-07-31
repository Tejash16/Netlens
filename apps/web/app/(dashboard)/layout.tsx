'use client';

import * as React from 'react';
import { Sidebar } from '@/components/layout/Sidebar';
import { TopBar } from '@/components/layout/TopBar';
import { CommandPalette } from '@/components/command-palette/CommandPalette';
import { BreakpointModal } from '@/components/breakpoint/BreakpointModal';
import { AuthGate } from '@/components/auth/AuthGate';
import { LiveSync } from '@/components/live/LiveSync';
import { ResponseOverrideLayer } from '@/components/inspect/ResponseOverrideLayer';

/**
 * Dashboard shell: fixed sidebar + top bar, scrollable content, and the two
 * global overlays. Gated behind auth; once signed in, `LiveSync` streams the
 * real captured traffic from the backend into the flow store.
 */
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGate>
      <div className="grid h-screen grid-rows-1 grid-cols-[13rem_1fr] overflow-hidden">
        <Sidebar />
        <div className="flex min-h-0 min-w-0 flex-col">
          <TopBar />
          <main className="min-h-0 flex-1 overflow-hidden">{children}</main>
        </div>
        <CommandPalette />
        <BreakpointModal />
        <ResponseOverrideLayer />
        <LiveSync />
      </div>
    </AuthGate>
  );
}
