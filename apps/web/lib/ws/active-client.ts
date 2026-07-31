'use client';

import type { StreamClient } from './stream-client';

/**
 * Module-level handle to the live {@link StreamClient}. `LiveSync` owns the
 * client's lifecycle and registers it here so UI far from the React tree (the
 * breakpoint modal, the breakpoint store's config pushes) can send frames to
 * the backend without prop-drilling the instance through the whole app.
 */
let active: StreamClient | null = null;

export function setActiveClient(client: StreamClient | null): void {
  active = client;
}

export function getActiveClient(): StreamClient | null {
  return active;
}
