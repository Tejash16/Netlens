import { apiFetch, delay } from './client';

// Mocks are not yet wired to the live backend; keep serving seed data.
const USE_MOCK_API = true;

/**
 * Mock endpoints — a lighter-weight sibling of rules focused purely on serving
 * canned responses (a `mockResponse` action with a stable identity). Modeled on
 * the shared MockResponseAction shape but with editor metadata (name, method,
 * path glob) layered on top.
 */
export interface MockEndpoint {
  id: string;
  name: string;
  enabled: boolean;
  method: string;
  pathGlob: string;
  statusCode: number;
  contentType: string;
  headers: { name: string; value: string }[];
  body: string;
  delayMs: number;
  hitCount: number;
  updatedAt: string;
}

const now = () => new Date().toISOString();

let store: MockEndpoint[] = [
  {
    id: 'mock_me',
    name: 'Current user',
    enabled: true,
    method: 'GET',
    pathGlob: 'https://app.netlens.dev/api/session/current',
    statusCode: 200,
    contentType: 'application/json',
    headers: [{ name: 'X-Netlens-Mock', value: 'true' }],
    body: JSON.stringify({ id: 'sess_live', user: { name: 'Ada Lovelace', plan: 'pro' }, flows: 1284 }, null, 2),
    delayMs: 0,
    hitCount: 37,
    updatedAt: now(),
  },
  {
    id: 'mock_feature_flags',
    name: 'Feature flags (all on)',
    enabled: true,
    method: 'GET',
    pathGlob: 'https://app.netlens.dev/api/flags',
    statusCode: 200,
    contentType: 'application/json',
    headers: [],
    body: JSON.stringify({ newInspector: true, waterfall: true, aiSummaries: true }, null, 2),
    delayMs: 150,
    hitCount: 12,
    updatedAt: now(),
  },
  {
    id: 'mock_500',
    name: 'Force checkout 500',
    enabled: false,
    method: 'POST',
    pathGlob: 'https://app.netlens.dev/api/checkout',
    statusCode: 500,
    contentType: 'application/json',
    headers: [{ name: 'X-Request-Id', value: 'req_mock_err' }],
    body: JSON.stringify({ error: 'internal_error', message: 'Simulated failure' }, null, 2),
    delayMs: 800,
    hitCount: 3,
    updatedAt: now(),
  },
];

export async function fetchMocks(): Promise<MockEndpoint[]> {
  if (USE_MOCK_API) return delay(store.map((m) => ({ ...m })), 120);
  return apiFetch<MockEndpoint[]>('/mocks');
}

export async function upsertMock(input: MockEndpoint): Promise<MockEndpoint> {
  if (USE_MOCK_API) {
    const exists = store.some((m) => m.id === input.id);
    const value = { ...input, updatedAt: now() };
    store = exists ? store.map((m) => (m.id === input.id ? value : m)) : [...store, value];
    return delay(value);
  }
  return apiFetch<MockEndpoint>('/mocks', { method: 'POST', body: JSON.stringify(input) });
}

export async function deleteMock(id: string): Promise<void> {
  if (USE_MOCK_API) {
    store = store.filter((m) => m.id !== id);
    await delay(null);
    return;
  }
  await apiFetch<void>(`/mocks/${id}`, { method: 'DELETE' });
}

export function emptyMock(): MockEndpoint {
  return {
    id: `mock_${Math.random().toString(36).slice(2, 9)}`,
    name: 'New mock',
    enabled: true,
    method: 'GET',
    pathGlob: 'https://api.example.com/*',
    statusCode: 200,
    contentType: 'application/json',
    headers: [],
    body: '{\n  "ok": true\n}',
    delayMs: 0,
    hitCount: 0,
    updatedAt: now(),
  };
}
