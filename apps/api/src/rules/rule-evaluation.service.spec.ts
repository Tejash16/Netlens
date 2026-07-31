import { RuleEvaluationService } from './rule-evaluation.service';
import type { Flow, Rule } from '@netlens/shared';

function makeFlow(overrides: Partial<Flow['request']> = {}): Flow {
  return {
    id: 'f1',
    sessionId: 's1',
    seq: 1,
    protocol: 'http/1.1',
    state: 'complete',
    request: {
      method: 'GET',
      url: 'https://api.example.com/v1/users?page=2',
      scheme: 'https',
      host: 'api.example.com',
      port: 443,
      path: '/v1/users?page=2',
      httpVersion: 'http/1.1',
      headers: [{ name: 'Authorization', value: 'Bearer old-token' }],
      ...overrides,
    },
    response: {
      statusCode: 200,
      headers: [{ name: 'Content-Type', value: 'application/json' }],
    },
    timing: { total: 120 },
    appliedRuleIds: [],
    mocked: false,
    startedAt: new Date(0).toISOString(),
  };
}

function makeRule(partial: Partial<Rule> & Pick<Rule, 'matcher' | 'actions'>): Rule {
  return {
    id: partial.id ?? 'r1',
    workspaceId: 'w1',
    name: partial.name ?? 'test rule',
    enabled: partial.enabled ?? true,
    priority: partial.priority ?? 100,
    matcher: partial.matcher,
    actions: partial.actions,
    createdAt: partial.createdAt ?? '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
  };
}

describe('RuleEvaluationService', () => {
  const svc = new RuleEvaluationService();

  describe('matching', () => {
    it('matches a simple host equals clause', () => {
      const flow = makeFlow();
      const { matched } = svc.match(flow, {
        clauses: [{ field: 'host', op: 'equals', value: 'api.example.com' }],
      });
      expect(matched).toBe(true);
    });

    it('AND-s clauses: all must match', () => {
      const flow = makeFlow();
      const res = svc.match(flow, {
        clauses: [
          { field: 'host', op: 'equals', value: 'api.example.com' },
          { field: 'method', op: 'equals', value: 'POST' },
        ],
      });
      expect(res.matched).toBe(false);
      expect(res.matchedClauseIndexes).toEqual([0]);
    });

    it('supports regex, glob, contains and negate', () => {
      const flow = makeFlow();
      expect(svc.match(flow, { clauses: [{ field: 'path', op: 'regex', value: '/v\\d+/users' }] }).matched).toBe(true);
      expect(svc.match(flow, { clauses: [{ field: 'host', op: 'glob', value: '*.example.com' }] }).matched).toBe(true);
      expect(svc.match(flow, { clauses: [{ field: 'url', op: 'contains', value: 'page=2' }] }).matched).toBe(true);
      expect(svc.match(flow, { clauses: [{ field: 'method', op: 'equals', value: 'POST', negate: true }] }).matched).toBe(true);
    });

    it('honors caseInsensitive', () => {
      const flow = makeFlow();
      expect(svc.match(flow, { clauses: [{ field: 'host', op: 'equals', value: 'API.EXAMPLE.COM', caseInsensitive: true }] }).matched).toBe(true);
      expect(svc.match(flow, { clauses: [{ field: 'host', op: 'equals', value: 'API.EXAMPLE.COM' }] }).matched).toBe(false);
    });

    it('compares numeric statusCode with gt/lt', () => {
      const flow = makeFlow();
      expect(svc.match(flow, { clauses: [{ field: 'statusCode', op: 'lt', value: '300' }] }).matched).toBe(true);
      expect(svc.match(flow, { clauses: [{ field: 'statusCode', op: 'gt', value: '400' }] }).matched).toBe(false);
    });
  });

  describe('request actions', () => {
    it('rewrites a header (set overwrites existing)', () => {
      const flow = makeFlow();
      const rule = makeRule({
        matcher: { clauses: [{ field: 'host', op: 'equals', value: 'api.example.com' }] },
        actions: [{ type: 'rewriteHeader', target: 'request', name: 'Authorization', op: 'set', value: 'Bearer NEW' }],
      });
      const out = svc.evaluateRequest(flow, [rule]);
      expect(out.kind).toBe('continue');
      if (out.kind === 'continue') {
        const auth = out.flow.request.headers.find((h) => h.name === 'Authorization');
        expect(auth?.value).toBe('Bearer NEW');
        expect(out.appliedRuleIds).toContain('r1');
      }
    });

    it('rewrites the URL and resyncs host/path', () => {
      const flow = makeFlow();
      const rule = makeRule({
        matcher: { clauses: [{ field: 'host', op: 'equals', value: 'api.example.com' }] },
        actions: [{ type: 'rewriteUrl', pattern: 'api\\.example\\.com', replacement: 'staging.example.com' }],
      });
      const out = svc.evaluateRequest(flow, [rule]);
      if (out.kind === 'continue') {
        expect(out.flow.request.host).toBe('staging.example.com');
      } else {
        fail('expected continue');
      }
    });

    it('short-circuits with a mock response', () => {
      const flow = makeFlow();
      const rule = makeRule({
        matcher: { clauses: [{ field: 'path', op: 'startsWith', value: '/v1/users' }] },
        actions: [{ type: 'mockResponse', statusCode: 503, contentType: 'application/json', body: '{"error":"maintenance"}' }],
      });
      const out = svc.evaluateRequest(flow, [rule]);
      expect(out.kind).toBe('mock');
      if (out.kind === 'mock') {
        expect(out.response.statusCode).toBe(503);
        expect(out.response.body?.inline).toContain('maintenance');
      }
    });

    it('drops a matching request', () => {
      const flow = makeFlow();
      const rule = makeRule({
        matcher: { clauses: [{ field: 'host', op: 'contains', value: 'tracker' }] },
        actions: [{ type: 'drop' }],
      });
      const tracked = makeFlow({ url: 'https://tracker.ads.com/beacon', host: 'tracker.ads.com', path: '/beacon' });
      expect(svc.evaluateRequest(flow, [rule]).kind).toBe('continue');
      expect(svc.evaluateRequest(tracked, [rule]).kind).toBe('drop');
    });

    it('pauses at a request breakpoint', () => {
      const flow = makeFlow();
      const rule = makeRule({
        matcher: { clauses: [{ field: 'method', op: 'equals', value: 'GET' }] },
        actions: [{ type: 'breakpoint', on: ['request'] }],
      });
      expect(svc.evaluateRequest(flow, [rule]).kind).toBe('pause');
    });

    it('applies rules in priority order', () => {
      const flow = makeFlow();
      const low = makeRule({
        id: 'low', priority: 10,
        matcher: { clauses: [{ field: 'host', op: 'equals', value: 'api.example.com' }] },
        actions: [{ type: 'rewriteHeader', target: 'request', name: 'X-Test', op: 'set', value: 'first' }],
      });
      const high = makeRule({
        id: 'high', priority: 20,
        matcher: { clauses: [{ field: 'host', op: 'equals', value: 'api.example.com' }] },
        actions: [{ type: 'mockResponse', statusCode: 418, body: 'teapot' }],
      });
      const out = svc.evaluateRequest(flow, [high, low]);
      // low priority (10) runs first and applies its header, then high mocks
      expect(out.appliedRuleIds).toEqual(['low', 'high']);
      expect(out.kind).toBe('mock');
    });
  });
});
