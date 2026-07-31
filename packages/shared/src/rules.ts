/**
 * Traffic manipulation model — the priority subsystem.
 *
 * A `Rule` is a matcher + one or more actions. Rules live in the backend,
 * are synced to the agent at pairing/handshake time and on every change, and
 * are evaluated by the agent's engine at two hook points:
 *
 *   REQUEST  phase — after the client request is parsed, before it is sent
 *                    upstream. Rewrites, redirects, mocks, drops, breakpoints,
 *                    and request delays run here.
 *   RESPONSE phase — after the upstream response is received, before it is
 *                    returned to the client. Response rewrites, mocks that
 *                    depend on the real response, and response delays run here.
 *
 * Ordering: rules are sorted by `priority` ascending, then by `createdAt`.
 * The first mock/redirect/drop that matches short-circuits later network I/O
 * for that phase; rewrites are cumulative.
 */

export type RulePhase = 'request' | 'response';

/** How a matcher clause compares against a flow field. */
export type MatchOp =
  | 'equals'
  | 'contains'
  | 'startsWith'
  | 'endsWith'
  | 'regex'
  | 'glob'
  | 'gt'
  | 'lt';

export type MatchField =
  | 'url'
  | 'host'
  | 'path'
  | 'method'
  | 'scheme'
  | 'protocol'
  | 'statusCode'
  | 'requestHeader' // requires `key`
  | 'responseHeader' // requires `key`
  | 'queryParam' // requires `key`
  | 'requestBody'
  | 'responseBody'
  | 'contentType';

export interface MatchClause {
  field: MatchField;
  op: MatchOp;
  value: string;
  key?: string; // header/query name when field needs one
  negate?: boolean;
  caseInsensitive?: boolean;
}

/** All clauses AND together; use multiple rules for OR semantics. */
export interface Matcher {
  clauses: MatchClause[];
}

// ---- Actions -------------------------------------------------------------

export type RuleActionType =
  | 'rewriteUrl'
  | 'rewriteHeader'
  | 'rewriteBody'
  | 'rewriteCookie'
  | 'rewriteQueryParam'
  | 'redirect'
  | 'mockResponse'
  | 'delay'
  | 'drop'
  | 'breakpoint';

export interface RewriteUrlAction {
  type: 'rewriteUrl';
  /** regex applied to the full URL */
  pattern: string;
  replacement: string;
}

export interface RewriteHeaderAction {
  type: 'rewriteHeader';
  target: 'request' | 'response';
  name: string;
  /** set | remove | append */
  op: 'set' | 'remove' | 'append';
  value?: string;
}

export interface RewriteBodyAction {
  type: 'rewriteBody';
  target: 'request' | 'response';
  /** 'replace' does a regex find/replace; 'set' overwrites the whole body */
  mode: 'replace' | 'set' | 'jsonPatch';
  pattern?: string; // for replace
  replacement?: string; // for replace/set
  jsonPatch?: unknown; // RFC 6902 ops for mode 'jsonPatch'
}

export interface RewriteCookieAction {
  type: 'rewriteCookie';
  target: 'request' | 'response';
  name: string;
  op: 'set' | 'remove';
  value?: string;
  attributes?: Record<string, string>; // Path, Domain, Secure, ...
}

export interface RewriteQueryParamAction {
  type: 'rewriteQueryParam';
  name: string;
  op: 'set' | 'remove';
  value?: string;
}

export interface RedirectAction {
  type: 'redirect';
  /** target may reference capture groups from a rewriteUrl-style pattern */
  toUrl: string;
  /** internal = agent fetches the new target transparently; 3xx = tell client */
  mode: 'internal' | '301' | '302' | '307';
}

export interface MockResponseAction {
  type: 'mockResponse';
  statusCode: number;
  headers?: { name: string; value: string }[];
  /** body may be a literal string or reference a stored mock body blob */
  body?: string;
  bodyBlobId?: string;
  contentType?: string;
  /** simulate a transport error instead of returning a response */
  simulateError?: 'timeout' | 'connection_reset' | 'dns_failure';
  /** pick one of several bodies at random or by condition */
  variants?: MockVariant[];
}

export interface MockVariant {
  weight?: number; // for random selection
  when?: Matcher; // for conditional selection (first match wins)
  statusCode: number;
  headers?: { name: string; value: string }[];
  body?: string;
}

export interface DelayAction {
  type: 'delay';
  ms: number;
  jitterMs?: number;
}

export interface DropAction {
  type: 'drop';
}

export interface BreakpointAction {
  type: 'breakpoint';
  /** which phases to pause on */
  on: RulePhase[];
}

export type RuleAction =
  | RewriteUrlAction
  | RewriteHeaderAction
  | RewriteBodyAction
  | RewriteCookieAction
  | RewriteQueryParamAction
  | RedirectAction
  | MockResponseAction
  | DelayAction
  | DropAction
  | BreakpointAction;

export interface Rule {
  id: string;
  workspaceId: string;
  name: string;
  enabled: boolean;
  priority: number; // lower runs first
  matcher: Matcher;
  actions: RuleAction[];
  createdAt: string;
  updatedAt: string;
}

// ---- Breakpoints (interactive) ------------------------------------------

/**
 * When a breakpoint fires, the agent freezes the flow and emits a
 * `breakpoint.hit` event. The UI shows an editor; the user returns an edited
 * request/response (or an abort) via `breakpoint.resume`. Everything editable
 * at a breakpoint maps onto these fields.
 */
export interface BreakpointEdit {
  flowId: string;
  phase: RulePhase;
  action: 'continue' | 'abort';
  // edited request (request-phase breakpoints)
  method?: string;
  url?: string;
  requestHeaders?: { name: string; value: string }[];
  requestBody?: string; // utf-8 or base64 per contentType
  // edited response (response-phase breakpoints)
  statusCode?: number;
  responseHeaders?: { name: string; value: string }[];
  responseBody?: string;
}

/**
 * A user "armed" breakpoint, created ad-hoc by clicking a request in the live
 * list ("break on this endpoint"). Unlike a persisted breakpoint {@link Rule},
 * these live only for the session and are matched by exact endpoint identity.
 * The whole armed set is pushed to the agent as breakpoint config; the agent
 * only pauses on them while the master `enabled` switch is on.
 */
export interface ArmedBreakpoint {
  id: string;
  /** null = match any method */
  method: string | null;
  host: string;
  path: string;
  /** which phases to pause on */
  on: RulePhase[];
}
