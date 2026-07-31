import type {
  Flow,
  FlowState,
  HeaderPair,
  HttpRequest,
  HttpResponse,
  Protocol,
  TimingBreakdown,
  TlsInfo,
  WebSocketMessage,
} from '@netlens/shared';

/**
 * Deterministic mock-flow generator. Produces ~40 realistic captured flows so
 * the entire UI renders convincingly without a live agent/backend. Everything
 * here is fake but shaped exactly like what the WS stream would deliver.
 *
 * NOTE: this is the single source of seed data — see README "where mock data
 * lives". Swap `NEXT_PUBLIC_WS_URL` + the stream client for the real thing.
 */

// --- tiny seeded RNG so the list is stable across renders ------------------
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rnd = mulberry32(0xc0ffee);
const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rnd() * arr.length)] as T;
const between = (min: number, max: number) => min + rnd() * (max - min);
const chance = (p: number) => rnd() < p;

function b64(input: string): string {
  if (typeof btoa === 'function') {
    return btoa(unescape(encodeURIComponent(input)));
  }
  return Buffer.from(input, 'utf-8').toString('base64');
}

let seq = 0;
function uid(prefix = 'f'): string {
  seq += 1;
  return `${prefix}_${Date.now().toString(36)}_${seq.toString(36)}_${Math.floor(rnd() * 1e6).toString(36)}`;
}

export interface MockSession {
  id: string;
  name: string;
  device: string;
  startedAt: string;
  active: boolean;
}

export const MOCK_SESSIONS: MockSession[] = [
  {
    id: 'sess_live',
    name: 'Live capture',
    device: 'MacBook Pro · Chrome 126',
    startedAt: new Date(Date.now() - 1000 * 60 * 12).toISOString(),
    active: true,
  },
  {
    id: 'sess_ios',
    name: 'iOS Simulator',
    device: 'iPhone 15 · Safari',
    startedAt: new Date(Date.now() - 1000 * 60 * 60 * 3).toISOString(),
    active: false,
  },
  {
    id: 'sess_staging',
    name: 'Staging smoke test',
    device: 'CI runner · headless',
    startedAt: new Date(Date.now() - 1000 * 60 * 60 * 26).toISOString(),
    active: false,
  },
];

interface EndpointSpec {
  host: string;
  scheme: 'http' | 'https';
  port?: number;
  protocol: Protocol;
  routes: {
    method: string;
    path: string;
    status: number[];
    reqBody?: unknown;
    resBody?: unknown | ((status: number) => unknown);
    contentType?: string;
  }[];
}

const ENDPOINTS: EndpointSpec[] = [
  {
    host: 'api.stripe.com',
    scheme: 'https',
    protocol: 'h2',
    routes: [
      {
        method: 'POST',
        path: '/v1/payment_intents',
        status: [200, 200, 402],
        reqBody: { amount: 4200, currency: 'usd', 'automatic_payment_methods[enabled]': 'true' },
        resBody: (s: number) =>
          s === 402
            ? { error: { type: 'card_error', code: 'card_declined', message: 'Your card was declined.' } }
            : {
                id: 'pi_3PkQ2xLkd',
                object: 'payment_intent',
                amount: 4200,
                currency: 'usd',
                status: 'requires_confirmation',
                client_secret: 'pi_3PkQ2xLkd_secret_9aZ',
              },
      },
      {
        method: 'GET',
        path: '/v1/customers/cus_Qh2k9/subscriptions',
        status: [200],
        resBody: {
          object: 'list',
          data: [
            { id: 'sub_1PkA', status: 'active', plan: { id: 'plan_pro', amount: 2900 } },
          ],
          has_more: false,
        },
      },
    ],
  },
  {
    host: 'api.github.com',
    scheme: 'https',
    protocol: 'h2',
    routes: [
      {
        method: 'GET',
        path: '/repos/netlens/agent/pulls?state=open',
        status: [200, 304],
        resBody: [
          { number: 412, title: 'feat: h3 capture', state: 'open', user: { login: 'octocat' } },
          { number: 409, title: 'fix: tls pinning heuristic', state: 'open', user: { login: 'hubot' } },
        ],
      },
      {
        method: 'PATCH',
        path: '/repos/netlens/agent/issues/88',
        status: [200],
        reqBody: { state: 'closed', labels: ['shipped'] },
        resBody: { number: 88, state: 'closed', title: 'Waterfall timeline flicker' },
      },
      { method: 'GET', path: '/rate_limit', status: [403], resBody: { message: 'API rate limit exceeded' } },
    ],
  },
  {
    host: 'api.openai.com',
    scheme: 'https',
    protocol: 'h2',
    routes: [
      {
        method: 'POST',
        path: '/v1/chat/completions',
        status: [200, 429, 500],
        reqBody: { model: 'gpt-4o', messages: [{ role: 'user', content: 'summarize this flow' }], stream: false },
        resBody: (s: number) =>
          s === 200
            ? {
                id: 'chatcmpl-9xQ',
                object: 'chat.completion',
                model: 'gpt-4o',
                choices: [{ index: 0, message: { role: 'assistant', content: 'This is a POST to Stripe…' }, finish_reason: 'stop' }],
                usage: { prompt_tokens: 42, completion_tokens: 96, total_tokens: 138 },
              }
            : s === 429
              ? { error: { message: 'Rate limit reached', type: 'requests', code: 'rate_limit_exceeded' } }
              : { error: { message: 'The server had an error', type: 'server_error' } },
      },
    ],
  },
  {
    host: 'app.netlens.dev',
    scheme: 'https',
    protocol: 'h2',
    routes: [
      { method: 'GET', path: '/api/session/current', status: [200], resBody: { id: 'sess_live', flows: 1284, rules: 6 } },
      { method: 'GET', path: '/api/flows?limit=50&cursor=eyJz', status: [200], resBody: { items: [], nextCursor: null } },
      {
        method: 'POST',
        path: '/api/rules',
        status: [201, 422],
        reqBody: { name: 'Force JSON', enabled: true },
        resBody: (s: number) => (s === 201 ? { id: 'rule_new', ok: true } : { errors: { name: 'required' } }),
      },
      { method: 'DELETE', path: '/api/rules/rule_legacy', status: [204], resBody: '' },
    ],
  },
  {
    host: 'cdn.netlens.dev',
    scheme: 'https',
    protocol: 'h3',
    routes: [
      { method: 'GET', path: '/assets/app.4f2a.js', status: [200, 304], contentType: 'application/javascript', resBody: '(()=>{/* 214kb bundle */})();' },
      { method: 'GET', path: '/assets/app.9c1b.css', status: [200], contentType: 'text/css', resBody: ':root{--x:1}' },
      { method: 'GET', path: '/assets/inter-var.woff2', status: [200], contentType: 'font/woff2', resBody: 'woff2-binary' },
      { method: 'GET', path: '/assets/hero.avif', status: [200], contentType: 'image/avif', resBody: 'avif-binary' },
    ],
  },
  {
    host: 'telemetry.segment.io',
    scheme: 'https',
    protocol: 'h2',
    routes: [
      { method: 'POST', path: '/v1/batch', status: [200, 200, 502], reqBody: { batch: [{ event: 'Flow Selected' }], sentAt: 'now' }, resBody: { success: true } },
    ],
  },
  {
    host: 'localhost',
    scheme: 'http',
    port: 4000,
    protocol: 'http/1.1',
    routes: [
      { method: 'GET', path: '/health', status: [200], resBody: { status: 'ok', uptime: 92133 } },
      { method: 'OPTIONS', path: '/api/rules', status: [204], resBody: '' },
      { method: 'GET', path: '/api/flows/stream', status: [101], contentType: 'text/event-stream', resBody: '' },
    ],
  },
];

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

function statusText(code: number): string {
  const map: Record<number, string> = {
    101: 'Switching Protocols',
    200: 'OK',
    201: 'Created',
    204: 'No Content',
    304: 'Not Modified',
    402: 'Payment Required',
    403: 'Forbidden',
    422: 'Unprocessable Entity',
    429: 'Too Many Requests',
    500: 'Internal Server Error',
    502: 'Bad Gateway',
  };
  return map[code] ?? 'OK';
}

function makeTiming(protocol: Protocol, cached: boolean): TimingBreakdown {
  if (cached) {
    const ttfb = between(2, 12);
    return { ttfb, download: between(0, 3), total: ttfb + 4 };
  }
  const dns = chance(0.5) ? between(1, 24) : 0;
  const connect = between(6, 60);
  const tls = protocol === 'http/1.1' ? 0 : between(20, 90);
  const ttfb = between(30, 420);
  const download = between(3, 260);
  return {
    dns,
    connect,
    tls,
    ttfb,
    download,
    total: dns + connect + tls + ttfb + download,
  };
}

function makeTls(host: string, protocol: Protocol): TlsInfo {
  const now = Date.now();
  return {
    version: chance(0.85) ? 'TLSv1.3' : 'TLSv1.2',
    cipher: chance(0.85) ? 'TLS_AES_128_GCM_SHA256' : 'ECDHE-RSA-AES128-GCM-SHA256',
    sni: host,
    alpn: protocol === 'h3' ? 'h3' : protocol === 'h2' ? 'h2' : 'http/1.1',
    certSubject: `CN=${host}`,
    certIssuer: 'CN=E5, O=Let\'s Encrypt, C=US',
    certNotBefore: new Date(now - 1000 * 60 * 60 * 24 * 30).toISOString(),
    certNotAfter: new Date(now + 1000 * 60 * 60 * 24 * 60).toISOString(),
    certSans: [host, `*.${host.split('.').slice(-2).join('.')}`],
    pinningDetected: chance(0.06),
  };
}

function jsonBody(value: unknown, mime = 'application/json') {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  const encoded = b64(text);
  return {
    size: text.length,
    mimeType: mime,
    encoding: 'identity' as const,
    inline: encoded,
    sha256: `sha256-${b64(text).slice(0, 24)}`,
  };
}

function binaryBody(mime: string, size: number) {
  return { size, mimeType: mime, encoding: 'br' as const, truncated: true, sha256: `sha256-${uid('h')}` };
}

const TAG_POOL = ['auth', 'billing', 'flaky', 'slow', 'p0', 'graphql', '3rd-party'];

let clock = Date.now() - 1000 * 60 * 8;

export function makeFlow(sessionId = 'sess_live'): Flow {
  const ep = pick(ENDPOINTS);
  const route = pick(ep.routes);
  const status = pick(route.status);
  const cached = status === 304;
  const port = ep.port ?? (ep.scheme === 'https' ? 443 : 80);
  const path = route.path;
  const url = `${ep.scheme}://${ep.host}${port === 443 || port === 80 ? '' : `:${port}`}${path}`;

  clock += between(80, 4200);
  const startedAt = new Date(clock).toISOString();
  const timing = makeTiming(ep.protocol, cached);

  const reqHeaders: HeaderPair[] = [
    { name: 'Host', value: ep.host },
    { name: 'User-Agent', value: USER_AGENT },
    { name: 'Accept', value: route.contentType ? '*/*' : 'application/json, text/plain, */*' },
    { name: 'Accept-Encoding', value: 'gzip, br' },
  ];
  if (ep.host.includes('stripe') || ep.host.includes('openai') || ep.host.includes('github')) {
    reqHeaders.push({ name: 'Authorization', value: 'Bearer sk_live_51Pk•••••••••••••••••XyZ' });
  }
  if (route.reqBody) {
    reqHeaders.push({ name: 'Content-Type', value: 'application/json' });
    reqHeaders.push({ name: 'Idempotency-Key', value: uid('idem') });
  }
  reqHeaders.push({ name: 'Cookie', value: 'vp_session=abc123; theme=dark; _ga=GA1.2.998' });

  const request: HttpRequest = {
    method: route.method,
    url,
    scheme: ep.scheme,
    host: ep.host,
    port,
    path,
    httpVersion: ep.protocol,
    headers: reqHeaders,
    ...(route.reqBody ? { body: jsonBody(route.reqBody) } : {}),
  };

  const resHeaders: HeaderPair[] = [
    { name: 'Date', value: new Date(clock).toUTCString() },
    { name: 'Content-Type', value: route.contentType ?? 'application/json; charset=utf-8' },
    { name: 'Server', value: ep.protocol === 'h3' ? 'cloudflare' : 'nginx' },
    { name: 'Cache-Control', value: cached ? 'public, max-age=31536000, immutable' : 'no-store' },
  ];
  if (status === 429) resHeaders.push({ name: 'Retry-After', value: '30' });
  if (ep.host.includes('github')) {
    resHeaders.push({ name: 'X-RateLimit-Remaining', value: status === 403 ? '0' : '4970' });
  }
  resHeaders.push({ name: 'Set-Cookie', value: 'vp_session=refreshed; Path=/; HttpOnly; Secure; SameSite=Lax' });

  const resolved =
    typeof route.resBody === 'function'
      ? (route.resBody as (s: number) => unknown)(status)
      : route.resBody;

  let responseBody;
  if (status === 204 || status === 304 || status === 101) {
    responseBody = undefined;
  } else if (route.contentType && !route.contentType.includes('json') && !route.contentType.includes('css')) {
    const size = route.contentType.includes('font')
      ? 48_000
      : route.contentType.includes('image')
        ? Math.round(between(30_000, 240_000))
        : Math.round(between(4_000, 214_000));
    responseBody = binaryBody(route.contentType, size);
  } else if (resolved !== undefined) {
    responseBody = jsonBody(resolved, route.contentType ?? 'application/json');
  }

  const response: HttpResponse = {
    statusCode: status,
    statusText: statusText(status),
    headers: resHeaders,
    ...(responseBody ? { body: responseBody } : {}),
  };

  const state: FlowState = status >= 500 ? 'complete' : 'complete';
  const tags = chance(0.28) ? [pick(TAG_POOL)] : [];
  if (chance(0.1) && tags.length) tags.push(pick(TAG_POOL));

  const flow: Flow = {
    id: uid(),
    sessionId,
    seq: seq,
    protocol: ep.protocol,
    state,
    clientIp: '127.0.0.1',
    remoteIp: `104.18.${Math.floor(between(0, 255))}.${Math.floor(between(0, 255))}`,
    request,
    response,
    timing,
    ...(ep.scheme === 'https' ? { tls: makeTls(ep.host, ep.protocol) } : {}),
    appliedRuleIds: chance(0.18) ? ['rule_force_json'] : [],
    mocked: chance(0.08),
    startedAt,
    completedAt: new Date(clock + (timing.total ?? 0)).toISOString(),
    ...(tags.length ? { tags: Array.from(new Set(tags)) } : {}),
    ...(chance(0.15) ? { favorite: true } : {}),
    ...(chance(0.06)
      ? { comment: 'Repro for the intermittent 402 — see JIRA VP-231.' }
      : {}),
  };

  if (status >= 500 || status === 502) {
    flow.error = { code: `HTTP_${status}`, message: statusText(status) };
  }

  return flow;
}

/** A websocket flow with a handful of frames, to exercise the WS side channel. */
export function makeWebSocketFlow(sessionId = 'sess_live'): { flow: Flow; messages: WebSocketMessage[] } {
  clock += between(200, 1200);
  const startedAt = new Date(clock).toISOString();
  const host = 'realtime.netlens.dev';
  const request: HttpRequest = {
    method: 'GET',
    url: `wss://${host}/socket?session=sess_live`,
    scheme: 'https',
    host,
    port: 443,
    path: '/socket?session=sess_live',
    httpVersion: 'websocket',
    headers: [
      { name: 'Host', value: host },
      { name: 'Upgrade', value: 'websocket' },
      { name: 'Connection', value: 'Upgrade' },
      { name: 'Sec-WebSocket-Version', value: '13' },
      { name: 'Sec-WebSocket-Key', value: 'dGhlIHNhbXBsZSBub25jZQ==' },
    ],
  };
  const flow: Flow = {
    id: uid('ws'),
    sessionId,
    seq: (seq += 1),
    protocol: 'websocket',
    state: 'complete',
    request,
    response: {
      statusCode: 101,
      statusText: 'Switching Protocols',
      headers: [
        { name: 'Upgrade', value: 'websocket' },
        { name: 'Connection', value: 'Upgrade' },
        { name: 'Sec-WebSocket-Accept', value: 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=' },
      ],
    },
    timing: makeTiming('h2', false),
    tls: makeTls(host, 'h2'),
    appliedRuleIds: [],
    mocked: false,
    startedAt,
    tags: ['realtime'],
  };

  const frames: WebSocketMessage[] = [];
  const scripted = [
    { direction: 'send' as const, payload: JSON.stringify({ t: 'subscribe', channel: 'flows' }) },
    { direction: 'receive' as const, payload: JSON.stringify({ t: 'ack', channel: 'flows' }) },
    { direction: 'receive' as const, payload: JSON.stringify({ t: 'flow.start', id: 'f_92a' }) },
    { direction: 'send' as const, payload: JSON.stringify({ t: 'ping' }) },
    { direction: 'receive' as const, payload: JSON.stringify({ t: 'pong', ts: Date.now() }) },
  ];
  scripted.forEach((s, i) => {
    frames.push({
      id: uid('frame'),
      flowId: flow.id,
      direction: s.direction,
      opcode: 'text',
      payload: s.payload,
      size: s.payload.length,
      ts: new Date(clock + i * 240).toISOString(),
    });
  });

  return { flow, messages: frames };
}

export function generateMockFlows(count = 40, sessionId = 'sess_live'): Flow[] {
  const flows: Flow[] = [];
  for (let i = 0; i < count; i++) {
    if (i === 12 || i === 31) {
      flows.push(makeWebSocketFlow(sessionId).flow);
    } else {
      flows.push(makeFlow(sessionId));
    }
  }
  return flows;
}

export function generateWebSocketMessages(): WebSocketMessage[] {
  return makeWebSocketFlow().messages;
}
