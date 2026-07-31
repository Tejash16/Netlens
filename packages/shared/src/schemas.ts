/**
 * Runtime validation (Zod) for the mutable, user-authored objects — chiefly
 * rules, which arrive from the UI and must be validated before they are
 * persisted and synced to the agent. Capture flows are trusted (they come
 * from our own agent) so we keep those as compile-time types only, for speed.
 */
import { z } from 'zod';

export const matchOp = z.enum([
  'equals', 'contains', 'startsWith', 'endsWith', 'regex', 'glob', 'gt', 'lt',
]);

export const matchField = z.enum([
  'url', 'host', 'path', 'method', 'scheme', 'protocol', 'statusCode',
  'requestHeader', 'responseHeader', 'queryParam', 'requestBody',
  'responseBody', 'contentType',
]);

export const matchClauseSchema = z.object({
  field: matchField,
  op: matchOp,
  value: z.string(),
  key: z.string().optional(),
  negate: z.boolean().optional(),
  caseInsensitive: z.boolean().optional(),
});

export const matcherSchema = z.object({
  clauses: z.array(matchClauseSchema).min(1),
});

const headerPair = z.object({ name: z.string(), value: z.string() });

export const ruleActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('rewriteUrl'), pattern: z.string(), replacement: z.string() }),
  z.object({
    type: z.literal('rewriteHeader'),
    target: z.enum(['request', 'response']),
    name: z.string(),
    op: z.enum(['set', 'remove', 'append']),
    value: z.string().optional(),
  }),
  z.object({
    type: z.literal('rewriteBody'),
    target: z.enum(['request', 'response']),
    mode: z.enum(['replace', 'set', 'jsonPatch']),
    pattern: z.string().optional(),
    replacement: z.string().optional(),
    jsonPatch: z.unknown().optional(),
  }),
  z.object({
    type: z.literal('rewriteCookie'),
    target: z.enum(['request', 'response']),
    name: z.string(),
    op: z.enum(['set', 'remove']),
    value: z.string().optional(),
    attributes: z.record(z.string()).optional(),
  }),
  z.object({
    type: z.literal('rewriteQueryParam'),
    name: z.string(),
    op: z.enum(['set', 'remove']),
    value: z.string().optional(),
  }),
  z.object({
    type: z.literal('redirect'),
    toUrl: z.string(),
    mode: z.enum(['internal', '301', '302', '307']),
  }),
  z.object({
    type: z.literal('mockResponse'),
    statusCode: z.number().int().min(100).max(599),
    headers: z.array(headerPair).optional(),
    body: z.string().optional(),
    bodyBlobId: z.string().optional(),
    contentType: z.string().optional(),
    simulateError: z.enum(['timeout', 'connection_reset', 'dns_failure']).optional(),
    variants: z.array(z.any()).optional(),
  }),
  z.object({ type: z.literal('delay'), ms: z.number().int().min(0), jitterMs: z.number().int().min(0).optional() }),
  z.object({ type: z.literal('drop') }),
  z.object({ type: z.literal('breakpoint'), on: z.array(z.enum(['request', 'response'])).min(1) }),
]);

export const createRuleSchema = z.object({
  name: z.string().min(1).max(120),
  enabled: z.boolean().default(true),
  priority: z.number().int().default(100),
  matcher: matcherSchema,
  actions: z.array(ruleActionSchema).min(1),
});

export const updateRuleSchema = createRuleSchema.partial();

export const breakpointEditSchema = z.object({
  flowId: z.string(),
  phase: z.enum(['request', 'response']),
  action: z.enum(['continue', 'abort']),
  method: z.string().optional(),
  url: z.string().optional(),
  requestHeaders: z.array(headerPair).optional(),
  requestBody: z.string().optional(),
  statusCode: z.number().int().optional(),
  responseHeaders: z.array(headerPair).optional(),
  responseBody: z.string().optional(),
});

export type CreateRuleInput = z.infer<typeof createRuleSchema>;
export type UpdateRuleInput = z.infer<typeof updateRuleSchema>;
