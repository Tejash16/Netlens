import { Injectable } from '@nestjs/common';
import type {
  Flow,
  Matcher,
  MatchClause,
  MatchField,
  Rule,
  RuleAction,
} from '@netlens/shared';

/**
 * Server-side mirror of the agent's rule engine (apps/agent/src/rules).
 *
 * The authoritative evaluation happens in the Rust agent, inline with the
 * proxied connection, for latency. This TS copy exists for three things the
 * backend needs to do without a live agent:
 *
 *   1. Rule "preview" — tell the UI whether a rule *would* match a given flow,
 *      and which clauses matched, so the rule builder can show a live count.
 *   2. The built-in REST client / mock server — apply mockResponse + rewrite
 *      rules to requests the browser sends through the backend (no agent).
 *   3. Tests + validation of matcher semantics that must stay identical on
 *      both sides of the wire.
 *
 * Matching semantics: clauses within a Matcher are AND-ed. Rules are evaluated
 * in ascending `priority`. Keep this in lockstep with the Rust implementation.
 */

export interface MatchResult {
  matched: boolean;
  /** index of every clause that matched — powers the "why" UI */
  matchedClauseIndexes: number[];
}

export type RequestOutcome =
  | { kind: 'continue'; flow: Flow; appliedRuleIds: string[] }
  | { kind: 'mock'; response: NonNullable<Flow['response']>; appliedRuleIds: string[] }
  | { kind: 'redirect'; toUrl: string; mode: string; appliedRuleIds: string[] }
  | { kind: 'drop'; appliedRuleIds: string[] }
  | { kind: 'pause'; phase: 'request'; appliedRuleIds: string[] };

@Injectable()
export class RuleEvaluationService {
  // -------------------------------------------------- field extraction

  private fieldValue(flow: Flow, field: MatchField, key?: string): string | undefined {
    const req = flow.request;
    const res = flow.response;
    switch (field) {
      case 'url':
        return req.url;
      case 'host':
        return req.host;
      case 'path':
        return req.path;
      case 'method':
        return req.method;
      case 'scheme':
        return req.scheme;
      case 'protocol':
        return flow.protocol;
      case 'statusCode':
        return res?.statusCode?.toString();
      case 'contentType':
        return (
          res?.headers.find((h) => h.name.toLowerCase() === 'content-type')?.value ??
          req.headers.find((h) => h.name.toLowerCase() === 'content-type')?.value
        );
      case 'requestHeader':
        return req.headers.find((h) => h.name.toLowerCase() === key?.toLowerCase())?.value;
      case 'responseHeader':
        return res?.headers.find((h) => h.name.toLowerCase() === key?.toLowerCase())?.value;
      case 'queryParam': {
        try {
          return new URL(req.url).searchParams.get(key ?? '') ?? undefined;
        } catch {
          return undefined;
        }
      }
      case 'requestBody':
        return req.body?.inline;
      case 'responseBody':
        return res?.body?.inline;
      default:
        return undefined;
    }
  }

  // -------------------------------------------------- single clause

  private globToRegExp(glob: string, flags: string): RegExp {
    const escaped = glob
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.');
    return new RegExp(`^${escaped}$`, flags);
  }

  private testClause(flow: Flow, clause: MatchClause): boolean {
    const raw = this.fieldValue(flow, clause.field, clause.key);
    const flags = clause.caseInsensitive ? 'i' : '';
    let hit = false;

    if (raw === undefined) {
      // absence only "matches" a negated presence check
      hit = false;
    } else {
      const subject = clause.caseInsensitive ? raw.toLowerCase() : raw;
      const value = clause.caseInsensitive ? clause.value.toLowerCase() : clause.value;
      switch (clause.op) {
        case 'equals':
          hit = subject === value;
          break;
        case 'contains':
          hit = subject.includes(value);
          break;
        case 'startsWith':
          hit = subject.startsWith(value);
          break;
        case 'endsWith':
          hit = subject.endsWith(value);
          break;
        case 'regex':
          hit = new RegExp(clause.value, flags).test(raw);
          break;
        case 'glob':
          hit = this.globToRegExp(clause.value, flags).test(raw);
          break;
        case 'gt':
          hit = Number(raw) > Number(clause.value);
          break;
        case 'lt':
          hit = Number(raw) < Number(clause.value);
          break;
        default:
          hit = false;
      }
    }

    return clause.negate ? !hit : hit;
  }

  // -------------------------------------------------- matcher (AND)

  match(flow: Flow, matcher: Matcher): MatchResult {
    const matchedClauseIndexes: number[] = [];
    let matched = true;
    matcher.clauses.forEach((clause, i) => {
      if (this.testClause(flow, clause)) {
        matchedClauseIndexes.push(i);
      } else {
        matched = false;
      }
    });
    return { matched, matchedClauseIndexes };
  }

  /** Convenience for the UI: which enabled rules match this flow. */
  matchingRules(flow: Flow, rules: Rule[]): Rule[] {
    return rules
      .filter((r) => r.enabled)
      .filter((r) => this.match(flow, r.matcher).matched);
  }

  // -------------------------------------------------- action application

  /**
   * Evaluate the request-phase hook. Returns the first short-circuiting
   * outcome (mock/redirect/drop/pause) or a `continue` with cumulative
   * rewrites applied. Mirrors RuleEngine::evaluate_request in the agent.
   */
  evaluateRequest(inputFlow: Flow, rules: Rule[]): RequestOutcome {
    const applied: string[] = [];
    let flow: Flow = structuredCloneSafe(inputFlow);

    const ordered = [...rules]
      .filter((r) => r.enabled)
      .sort((a, b) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt));

    for (const rule of ordered) {
      if (!this.match(flow, rule.matcher).matched) continue;
      applied.push(rule.id);

      for (const action of rule.actions) {
        const short = this.applyRequestAction(flow, action, applied);
        if (short) return short;
      }
    }

    flow.appliedRuleIds = applied;
    return { kind: 'continue', flow, appliedRuleIds: applied };
  }

  private applyRequestAction(
    flow: Flow,
    action: RuleAction,
    applied: string[],
  ): RequestOutcome | null {
    switch (action.type) {
      case 'rewriteUrl': {
        flow.request.url = flow.request.url.replace(
          new RegExp(action.pattern),
          action.replacement,
        );
        this.resyncUrlParts(flow);
        return null;
      }
      case 'rewriteHeader': {
        if (action.target !== 'request') return null;
        this.applyHeaderOp(flow.request.headers, action.name, action.op, action.value);
        return null;
      }
      case 'rewriteQueryParam': {
        this.applyQueryOp(flow, action.name, action.op, action.value);
        return null;
      }
      case 'rewriteBody': {
        if (action.target !== 'request' || !flow.request.body) return null;
        this.applyBodyOp(flow.request.body, action);
        return null;
      }
      case 'redirect':
        return { kind: 'redirect', toUrl: action.toUrl, mode: action.mode, appliedRuleIds: applied };
      case 'mockResponse': {
        const response = this.buildMockResponse(action);
        return { kind: 'mock', response, appliedRuleIds: applied };
      }
      case 'drop':
        return { kind: 'drop', appliedRuleIds: applied };
      case 'breakpoint':
        if (action.on.includes('request')) {
          return { kind: 'pause', phase: 'request', appliedRuleIds: applied };
        }
        return null;
      // delay + response-target rewrites are no-ops in the request phase here
      default:
        return null;
    }
  }

  // -------------------------------------------------- helpers

  private applyHeaderOp(
    headers: { name: string; value: string }[],
    name: string,
    op: 'set' | 'remove' | 'append',
    value?: string,
  ): void {
    const idx = headers.findIndex((h) => h.name.toLowerCase() === name.toLowerCase());
    if (op === 'remove') {
      if (idx >= 0) headers.splice(idx, 1);
    } else if (op === 'set') {
      if (idx >= 0) headers[idx] = { name, value: value ?? '' };
      else headers.push({ name, value: value ?? '' });
    } else if (op === 'append') {
      headers.push({ name, value: value ?? '' });
    }
  }

  private applyQueryOp(flow: Flow, name: string, op: 'set' | 'remove', value?: string): void {
    try {
      const u = new URL(flow.request.url);
      if (op === 'remove') u.searchParams.delete(name);
      else u.searchParams.set(name, value ?? '');
      flow.request.url = u.toString();
      this.resyncUrlParts(flow);
    } catch {
      /* non-absolute URL — skip */
    }
  }

  private applyBodyOp(body: NonNullable<Flow['request']['body']>, action: Extract<RuleAction, { type: 'rewriteBody' }>): void {
    if (action.mode === 'set') {
      body.inline = action.replacement ?? '';
    } else if (action.mode === 'replace' && action.pattern !== undefined && body.inline) {
      body.inline = body.inline.replace(new RegExp(action.pattern, 'g'), action.replacement ?? '');
    }
    body.size = body.inline ? Buffer.byteLength(body.inline) : body.size;
  }

  private resyncUrlParts(flow: Flow): void {
    try {
      const u = new URL(flow.request.url);
      flow.request.host = u.hostname;
      flow.request.path = u.pathname + u.search;
      flow.request.scheme = u.protocol.replace(':', '') as 'http' | 'https';
      flow.request.port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
    } catch {
      /* leave parts as-is for relative URLs */
    }
  }

  buildMockResponse(action: Extract<RuleAction, { type: 'mockResponse' }>): NonNullable<Flow['response']> {
    const headers = action.headers ? [...action.headers] : [];
    if (action.contentType && !headers.some((h) => h.name.toLowerCase() === 'content-type')) {
      headers.push({ name: 'Content-Type', value: action.contentType });
    }
    const body = action.body ?? '';
    return {
      statusCode: action.statusCode,
      statusText: '',
      headers,
      body: { size: Buffer.byteLength(body), inline: body, mimeType: action.contentType },
    };
  }
}

/** structuredClone is fine here but guard for older runtimes. */
function structuredCloneSafe<T>(v: T): T {
  return typeof structuredClone === 'function'
    ? structuredClone(v)
    : (JSON.parse(JSON.stringify(v)) as T);
}
