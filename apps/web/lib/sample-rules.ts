import type { Rule } from '@netlens/shared';

/**
 * Seed rules so the Rules screen is populated without a backend. These mirror
 * the exact `Rule` shape the API returns, exercising every action type in the
 * manipulation engine.
 */
export const SAMPLE_RULES: Rule[] = [
  {
    id: 'rule_force_json',
    workspaceId: 'ws_local',
    name: 'Force JSON Accept on Stripe',
    enabled: true,
    priority: 10,
    matcher: { clauses: [{ field: 'host', op: 'equals', value: 'api.stripe.com' }] },
    actions: [{ type: 'rewriteHeader', target: 'request', name: 'Accept', op: 'set', value: 'application/json' }],
    createdAt: '2026-05-01T09:00:00.000Z',
    updatedAt: '2026-05-01T09:00:00.000Z',
  },
  {
    id: 'rule_stage_redirect',
    workspaceId: 'ws_local',
    name: 'Redirect prod API → staging',
    enabled: true,
    priority: 20,
    matcher: { clauses: [{ field: 'url', op: 'contains', value: 'api.example.com' }] },
    actions: [{ type: 'rewriteUrl', pattern: 'api\\.example\\.com', replacement: 'staging.example.com' }],
    createdAt: '2026-05-02T09:00:00.000Z',
    updatedAt: '2026-05-02T09:00:00.000Z',
  },
  {
    id: 'rule_mock_500',
    workspaceId: 'ws_local',
    name: 'Mock checkout 503 (chaos test)',
    enabled: false,
    priority: 30,
    matcher: { clauses: [{ field: 'path', op: 'startsWith', value: '/v1/payment_intents' }, { field: 'method', op: 'equals', value: 'POST' }] },
    actions: [{ type: 'mockResponse', statusCode: 503, contentType: 'application/json', body: '{"error":{"message":"service unavailable"}}' }],
    createdAt: '2026-05-03T09:00:00.000Z',
    updatedAt: '2026-05-03T09:00:00.000Z',
  },
  {
    id: 'rule_drop_trackers',
    workspaceId: 'ws_local',
    name: 'Drop analytics beacons',
    enabled: true,
    priority: 5,
    matcher: { clauses: [{ field: 'host', op: 'regex', value: '(segment|telemetry|analytics)\\.' }] },
    actions: [{ type: 'drop' }],
    createdAt: '2026-05-04T09:00:00.000Z',
    updatedAt: '2026-05-04T09:00:00.000Z',
  },
  {
    id: 'rule_slow_cdn',
    workspaceId: 'ws_local',
    name: 'Throttle CDN by 800ms',
    enabled: false,
    priority: 40,
    matcher: { clauses: [{ field: 'host', op: 'endsWith', value: 'cdn.netlens.dev' }] },
    actions: [{ type: 'delay', ms: 800, jitterMs: 200 }],
    createdAt: '2026-05-05T09:00:00.000Z',
    updatedAt: '2026-05-05T09:00:00.000Z',
  },
  {
    id: 'rule_bp_openai',
    workspaceId: 'ws_local',
    name: 'Break on OpenAI requests',
    enabled: false,
    priority: 15,
    matcher: { clauses: [{ field: 'host', op: 'equals', value: 'api.openai.com' }] },
    actions: [{ type: 'breakpoint', on: ['request'] }],
    createdAt: '2026-05-06T09:00:00.000Z',
    updatedAt: '2026-05-06T09:00:00.000Z',
  },
];
