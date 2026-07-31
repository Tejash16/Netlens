/**
 * Core capture domain model.
 *
 * A `Flow` is one captured request/response exchange as it moves through the
 * proxy. It is the single unit the agent streams, the backend persists, and the
 * UI renders. The shape is deliberately protocol-agnostic at the top level with
 * protocol-specific detail hung off `protocol` + optional sub-objects, so that
 * HTTP/1.1, HTTP/2, HTTP/3, WebSocket, gRPC and SSE all fit one list.
 */

export type Protocol =
  | 'http/1.0'
  | 'http/1.1'
  | 'h2'
  | 'h3'
  | 'websocket'
  | 'grpc'
  | 'sse';

export type FlowState =
  | 'pending' // received by agent, not yet sent upstream
  | 'intercepted' // paused at a breakpoint, awaiting user action
  | 'sent' // request forwarded upstream
  | 'receiving' // response streaming in
  | 'complete'
  | 'error'
  | 'dropped'; // killed by a Drop rule or user

export interface HeaderPair {
  name: string;
  value: string;
}

export interface TimingBreakdown {
  /** ms from flow start until DNS resolution completed */
  dns?: number;
  /** ms spent establishing TCP connection */
  connect?: number;
  /** ms spent in the TLS handshake */
  tls?: number;
  /** ms from request sent to first response byte (TTFB) */
  ttfb?: number;
  /** ms spent downloading the response body */
  download?: number;
  /** total wall-clock ms for the flow */
  total?: number;
}

export interface TlsInfo {
  version?: string; // e.g. "TLSv1.3"
  cipher?: string;
  sni?: string;
  alpn?: string; // negotiated protocol, e.g. "h2"
  certSubject?: string;
  certIssuer?: string;
  certNotBefore?: string;
  certNotAfter?: string;
  certSans?: string[];
  pinningDetected?: boolean; // heuristic: connection failed only under MITM
}

export interface BodyRef {
  /**
   * Bodies are content-addressed. Small bodies may be inlined as base64;
   * large bodies are stored blob-side and referenced by `blobId`.
   */
  size: number;
  mimeType?: string;
  encoding?: 'identity' | 'gzip' | 'br' | 'deflate' | 'zstd';
  /** base64 payload when inlined (small bodies) */
  inline?: string;
  /** object-store key when the body was offloaded */
  blobId?: string;
  /** sha256 of the decoded body, for dedup + change highlighting */
  sha256?: string;
  truncated?: boolean;
}

export interface HttpRequest {
  method: string;
  url: string;
  scheme: 'http' | 'https';
  host: string;
  port: number;
  path: string;
  httpVersion: Protocol;
  headers: HeaderPair[];
  body?: BodyRef;
}

export interface HttpResponse {
  statusCode: number;
  statusText?: string;
  headers: HeaderPair[];
  body?: BodyRef;
}

export interface Flow {
  id: string; // uuid v7 (time-sortable) — assigned by agent
  sessionId: string;
  seq: number; // monotonic per-session sequence for stable ordering
  protocol: Protocol;
  state: FlowState;

  clientIp?: string;
  remoteIp?: string;

  request: HttpRequest;
  response?: HttpResponse;

  timing: TimingBreakdown;
  tls?: TlsInfo;

  /** ids of rules that touched this flow, for the "why did this change" UI */
  appliedRuleIds: string[];
  /** true if the response was served entirely from a mock */
  mocked: boolean;

  error?: { code: string; message: string };

  startedAt: string; // ISO
  completedAt?: string;

  // user metadata
  favorite?: boolean;
  tags?: string[];
  comment?: string;
}

/** A single frame inside a WebSocket flow (kept in a side channel/table). */
export interface WebSocketMessage {
  id: string;
  flowId: string;
  direction: 'send' | 'receive';
  opcode: 'text' | 'binary' | 'ping' | 'pong' | 'close';
  /** base64 for binary, utf-8 for text */
  payload: string;
  size: number;
  ts: string;
}
