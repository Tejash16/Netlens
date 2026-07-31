import type { Flow, Protocol } from '@netlens/shared';

/** Human-readable byte size, e.g. 1536 -> "1.5 KB". */
export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || Number.isNaN(bytes)) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, i);
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

/** Milliseconds -> compact duration, e.g. 1234 -> "1.23 s", 42 -> "42 ms". */
export function formatDuration(ms: number | undefined): string {
  if (ms === undefined || Number.isNaN(ms)) return '—';
  if (ms < 1) return '<1 ms';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

/** Wall-clock time for the request list, HH:MM:SS.mmm. */
export function formatClock(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

/** Relative time for sidebar/session labels. */
export function formatRelative(iso: string | undefined): string {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.round(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export function methodTone(method: string): string {
  switch (method.toUpperCase()) {
    case 'GET':
      return 'method-get';
    case 'POST':
      return 'method-post';
    case 'PUT':
      return 'method-put';
    case 'PATCH':
      return 'method-patch';
    case 'DELETE':
      return 'method-delete';
    default:
      return 'method-other';
  }
}

export type StatusTone =
  | 'info'
  | 'success'
  | 'redirect'
  | 'clientError'
  | 'serverError'
  | 'pending';

export function statusTone(status: number | undefined): StatusTone {
  if (status === undefined) return 'pending';
  if (status < 200) return 'info';
  if (status < 300) return 'success';
  if (status < 400) return 'redirect';
  if (status < 500) return 'clientError';
  return 'serverError';
}

export function statusColorVar(status: number | undefined): string {
  switch (statusTone(status)) {
    case 'info':
      return 'var(--status-info)';
    case 'success':
      return 'var(--status-success)';
    case 'redirect':
      return 'var(--status-redirect)';
    case 'clientError':
      return 'var(--status-client-error)';
    case 'serverError':
      return 'var(--status-server-error)';
    default:
      return 'var(--muted-foreground)';
  }
}

export function protocolLabel(protocol: Protocol): string {
  switch (protocol) {
    case 'http/1.0':
      return 'HTTP/1.0';
    case 'http/1.1':
      return 'HTTP/1.1';
    case 'h2':
      return 'HTTP/2';
    case 'h3':
      return 'HTTP/3';
    case 'websocket':
      return 'WS';
    case 'grpc':
      return 'gRPC';
    case 'sse':
      return 'SSE';
    default:
      return protocol;
  }
}

/** Best-effort content category from a flow, used for the Type column. */
export function flowType(flow: Flow): string {
  const ct =
    flow.response?.headers.find((h) => h.name.toLowerCase() === 'content-type')?.value ??
    flow.request.body?.mimeType ??
    '';
  const mime = ct.split(';')[0]?.trim().toLowerCase() ?? '';
  if (flow.protocol === 'websocket') return 'ws';
  if (flow.protocol === 'sse') return 'event-stream';
  if (flow.protocol === 'grpc') return 'grpc';
  if (mime.includes('json')) return 'json';
  if (mime.includes('html')) return 'html';
  if (mime.includes('javascript')) return 'js';
  if (mime.includes('css')) return 'css';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('font/') || mime.includes('font')) return 'font';
  if (mime.includes('xml')) return 'xml';
  if (mime.startsWith('text/')) return 'text';
  if (mime) return mime.split('/')[1] ?? 'other';
  return 'other';
}

export function responseSize(flow: Flow): number | undefined {
  return flow.response?.body?.size;
}

/** Total flow duration, from timing or timestamps. */
export function flowDuration(flow: Flow): number | undefined {
  if (flow.timing.total !== undefined) return flow.timing.total;
  if (flow.completedAt) {
    return new Date(flow.completedAt).getTime() - new Date(flow.startedAt).getTime();
  }
  return undefined;
}

export function truncateMiddle(str: string, max = 64): string {
  if (str.length <= max) return str;
  const half = Math.floor((max - 1) / 2);
  return `${str.slice(0, half)}…${str.slice(str.length - half)}`;
}
