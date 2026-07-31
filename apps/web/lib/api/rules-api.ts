import type { Rule } from '@netlens/shared';
import { apiFetch, delay, isLive } from './client';
import { useAuthStore } from '@/stores/auth-store';

const WORKSPACE = 'ws_local';

/** The live workspace id from the auth context (throws if not yet resolved). */
function liveWorkspaceId(): string {
  const id = useAuthStore.getState().ctx.workspaceId;
  if (!id) throw new Error('No workspace in auth context yet');
  return id;
}

/** Strip client-only fields down to what the create/update API accepts. */
function rulePayload(input: Partial<Rule>) {
  return {
    name: input.name ?? 'Untitled rule',
    enabled: input.enabled ?? true,
    priority: input.priority ?? 100,
    matcher: input.matcher ?? { clauses: [] },
    actions: input.actions ?? [],
  };
}
const now = () => new Date().toISOString();

function makeRule(partial: Omit<Rule, 'workspaceId' | 'createdAt' | 'updatedAt'>): Rule {
  return { workspaceId: WORKSPACE, createdAt: now(), updatedAt: now(), ...partial };
}

/** Seed rules that exercise every action mini-editor in the RuleEditor. */
let store: Rule[] = [
  makeRule({
    id: 'rule_force_json',
    name: 'Force JSON content-type',
    enabled: true,
    priority: 10,
    matcher: {
      clauses: [
        { field: 'host', op: 'contains', value: 'api.stripe.com' },
        { field: 'responseHeader', op: 'contains', value: 'text/plain', key: 'content-type' },
      ],
    },
    actions: [
      { type: 'rewriteHeader', target: 'response', name: 'Content-Type', op: 'set', value: 'application/json' },
    ],
  }),
  makeRule({
    id: 'rule_mock_billing',
    name: 'Mock declined card',
    enabled: false,
    priority: 20,
    matcher: {
      clauses: [
        { field: 'path', op: 'equals', value: '/v1/payment_intents' },
        { field: 'method', op: 'equals', value: 'POST' },
      ],
    },
    actions: [
      {
        type: 'mockResponse',
        statusCode: 402,
        contentType: 'application/json',
        headers: [{ name: 'X-Netlens-Mock', value: 'declined' }],
        body: JSON.stringify(
          { error: { type: 'card_error', code: 'card_declined', message: 'Your card was declined.' } },
          null,
          2,
        ),
      },
    ],
  }),
  makeRule({
    id: 'rule_redirect_cdn',
    name: 'Point CDN at localhost',
    enabled: true,
    priority: 30,
    matcher: { clauses: [{ field: 'host', op: 'equals', value: 'cdn.netlens.dev' }] },
    actions: [
      { type: 'rewriteUrl', pattern: '^https://cdn\\.netlens\\.dev/(.*)$', replacement: 'http://localhost:3001/$1' },
      { type: 'redirect', toUrl: 'http://localhost:3001/$1', mode: 'internal' },
    ],
  }),
  makeRule({
    id: 'rule_slow_3g',
    name: 'Throttle OpenAI (slow 3G)',
    enabled: false,
    priority: 40,
    matcher: { clauses: [{ field: 'host', op: 'equals', value: 'api.openai.com' }] },
    actions: [{ type: 'delay', ms: 1200, jitterMs: 400 }],
  }),
  makeRule({
    id: 'rule_break_auth',
    name: 'Break on Authorization',
    enabled: true,
    priority: 50,
    matcher: {
      clauses: [{ field: 'requestHeader', op: 'contains', value: 'Bearer', key: 'authorization' }],
    },
    actions: [{ type: 'breakpoint', on: ['request', 'response'] }],
  }),
  makeRule({
    id: 'rule_drop_telemetry',
    name: 'Drop analytics beacons',
    enabled: true,
    priority: 5,
    matcher: {
      clauses: [{ field: 'host', op: 'endsWith', value: 'segment.io' }],
    },
    actions: [{ type: 'drop' }],
  }),
  makeRule({
    id: 'rule_strip_cookie',
    name: 'Strip tracking cookie',
    enabled: false,
    priority: 60,
    matcher: { clauses: [{ field: 'url', op: 'regex', value: '.*' }] },
    actions: [
      { type: 'rewriteCookie', target: 'request', name: '_ga', op: 'remove' },
      { type: 'rewriteQueryParam', name: 'utm_source', op: 'remove' },
    ],
  }),
];

export async function fetchRules(): Promise<Rule[]> {
  if (!isLive()) return delay(store.map((r) => ({ ...r })), 120);
  return apiFetch<Rule[]>(`/api/workspaces/${liveWorkspaceId()}/rules`);
}

export async function createRule(input: Partial<Rule>): Promise<Rule> {
  if (!isLive()) {
    const rule = makeRule({
      id: `rule_${Math.random().toString(36).slice(2, 9)}`,
      name: input.name ?? 'Untitled rule',
      enabled: input.enabled ?? true,
      priority: input.priority ?? (store.length + 1) * 10,
      matcher: input.matcher ?? { clauses: [] },
      actions: input.actions ?? [],
    });
    store = [...store, rule];
    return delay(rule);
  }
  return apiFetch<Rule>(`/api/workspaces/${liveWorkspaceId()}/rules`, {
    method: 'POST',
    body: JSON.stringify(rulePayload(input)),
  });
}

export async function updateRule(id: string, input: Partial<Rule>): Promise<Rule> {
  if (!isLive()) {
    store = store.map((r) => (r.id === id ? { ...r, ...input, updatedAt: now() } : r));
    const updated = store.find((r) => r.id === id);
    if (!updated) throw new Error(`Rule ${id} not found`);
    return delay(updated);
  }
  return apiFetch<Rule>(`/api/workspaces/${liveWorkspaceId()}/rules/${id}`, {
    method: 'PUT',
    body: JSON.stringify(rulePayload(input)),
  });
}

export async function deleteRule(id: string): Promise<void> {
  if (!isLive()) {
    store = store.filter((r) => r.id !== id);
    await delay(null);
    return;
  }
  await apiFetch<void>(`/api/workspaces/${liveWorkspaceId()}/rules/${id}`, { method: 'DELETE' });
}
