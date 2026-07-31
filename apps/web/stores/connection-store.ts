'use client';

import { create } from 'zustand';

/**
 * Live agent/proxy status, driven by `agent.status` frames from the backend.
 * `proxyHost`/`proxyPort` are what a phone should point its proxy at — reported
 * by the agent (its detected LAN IP + listen port) and surfaced in the sidebar
 * so non-technical users can set up their device without digging for an IP.
 */
interface ConnectionStore {
  online: boolean;
  proxyHost: string | null;
  proxyPort: number | null;
  setStatus: (s: { online: boolean; proxyHost?: string | null; proxyPort?: number | null }) => void;
}

export const useConnectionStore = create<ConnectionStore>((set) => ({
  online: false,
  proxyHost: null,
  proxyPort: null,
  setStatus: ({ online, proxyHost = null, proxyPort = null }) =>
    set({ online, proxyHost, proxyPort }),
}));
