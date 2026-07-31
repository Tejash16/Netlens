import type { Flow } from '@netlens/shared';
import { apiFetch } from './client';

interface FlowPage {
  items: Flow[];
  nextCursor?: number | null;
}

/**
 * Load recent captured flows for a session (oldest-first so they append in
 * chronological order, matching the live stream that follows).
 */
export async function fetchSessionFlows(sessionId: string, limit = 500): Promise<Flow[]> {
  const page = await apiFetch<FlowPage>(
    `/api/sessions/${sessionId}/flows?order=asc&limit=${limit}`,
  );
  return page.items ?? [];
}
