'use client';

import * as React from 'react';
import { Star, Copy, Terminal, Lock, Shield } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { MethodBadge, StatusBadge, ProtocolBadge } from '@/components/shared/pills';
import { JsonViewer } from '@/components/json-viewer/JsonViewer';
import { Timeline } from './Timeline';
import { useFlowStore, useSelectedFlow } from '@/stores/flow-store';
import { cn } from '@/lib/utils';
import { formatBytes, formatDuration, flowDuration } from '@/lib/format';
import type { BodyRef, Flow, HeaderPair } from '@netlens/shared';

export function RequestDetail() {
  const flow = useSelectedFlow();
  if (!flow) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
        <Terminal className="h-6 w-6 opacity-50" />
        Select a request to inspect it
        <span className="text-2xs">↑ / ↓ to navigate · ⌘K for commands</span>
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col">
      <DetailHeader flow={flow} />
      <Tabs defaultValue="headers" className="flex min-h-0 flex-1 flex-col">
        <div className="border-b border-border px-3 py-2">
          <TabsList className="flex-wrap">
            <TabsTrigger value="headers">Headers</TabsTrigger>
            <TabsTrigger value="cookies">Cookies</TabsTrigger>
            <TabsTrigger value="auth">Auth</TabsTrigger>
            <TabsTrigger value="request">Request</TabsTrigger>
            <TabsTrigger value="response">Response</TabsTrigger>
            <TabsTrigger value="timeline">Timeline</TabsTrigger>
            {flow.tls && <TabsTrigger value="tls">TLS</TabsTrigger>}
          </TabsList>
        </div>
        <div className="thin-scrollbar min-h-0 flex-1 overflow-auto">
          <TabsContent value="headers"><HeadersTab flow={flow} /></TabsContent>
          <TabsContent value="cookies"><CookiesTab flow={flow} /></TabsContent>
          <TabsContent value="auth"><AuthTab flow={flow} /></TabsContent>
          <TabsContent value="request"><BodyTab body={flow.request.body} title="Request body" /></TabsContent>
          <TabsContent value="response"><BodyTab body={flow.response?.body} title="Response body" /></TabsContent>
          <TabsContent value="timeline"><Timeline timing={flow.timing} /></TabsContent>
          {flow.tls && <TabsContent value="tls"><TlsTab flow={flow} /></TabsContent>}
        </div>
      </Tabs>
    </div>
  );
}

function DetailHeader({ flow }: { flow: Flow }) {
  const toggleFavorite = useFlowStore((s) => s.toggleFavorite);
  const copyCurl = () => void navigator.clipboard?.writeText(toCurl(flow));
  return (
    <div className="space-y-2 border-b border-border p-3">
      <div className="flex items-center gap-2">
        <MethodBadge method={flow.request.method} />
        <StatusBadge status={flow.response?.statusCode} />
        <ProtocolBadge protocol={flow.protocol} />
        <div className="ml-auto flex items-center gap-1">
          <IconBtn title="Copy as cURL" onClick={copyCurl}><Terminal className="h-3.5 w-3.5" /></IconBtn>
          <IconBtn title="Copy URL" onClick={() => navigator.clipboard?.writeText(flow.request.url)}><Copy className="h-3.5 w-3.5" /></IconBtn>
          <IconBtn title="Favorite" onClick={() => toggleFavorite(flow.id)}>
            <Star className={cn('h-3.5 w-3.5', flow.favorite && 'fill-status-redirect text-status-redirect')} />
          </IconBtn>
        </div>
      </div>
      <p className="break-all font-mono text-xs text-foreground">{flow.request.url}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-2xs text-muted-foreground">
        <span>{formatDuration(flowDuration(flow))}</span>
        <span>↓ {formatBytes(flow.response?.body?.size)}</span>
        <span>↑ {formatBytes(flow.request.body?.size)}</span>
        {flow.remoteIp && <span>{flow.remoteIp}</span>}
        {flow.mocked && <span className="text-primary">● mocked</span>}
        {flow.appliedRuleIds.length > 0 && <span className="text-primary">{flow.appliedRuleIds.length} rule(s) applied</span>}
      </div>
    </div>
  );
}

function HeadersTab({ flow }: { flow: Flow }) {
  return (
    <div className="divide-y divide-border">
      <HeaderGroup title="Request headers" headers={flow.request.headers} />
      {flow.response && <HeaderGroup title="Response headers" headers={flow.response.headers} />}
    </div>
  );
}

function HeaderGroup({ title, headers }: { title: string; headers: HeaderPair[] }) {
  return (
    <div className="p-3">
      <h4 className="mb-2 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      <div className="space-y-1 font-mono text-xs">
        {headers.map((h, i) => (
          <div key={i} className="grid grid-cols-[minmax(9rem,auto)_1fr] gap-3">
            <span className="truncate text-[var(--json-key)]">{h.name}</span>
            <span className="break-all text-foreground">{h.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function CookiesTab({ flow }: { flow: Flow }) {
  const reqCookies = parseCookies(flow.request.headers.find((h) => h.name.toLowerCase() === 'cookie')?.value);
  const setCookies = flow.response?.headers.filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value) ?? [];
  return (
    <div className="divide-y divide-border">
      <div className="p-3">
        <h4 className="mb-2 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Request cookies</h4>
        {reqCookies.length ? (
          <table className="w-full text-xs">
            <tbody>
              {reqCookies.map(([k, v]) => (
                <tr key={k} className="border-b border-border/50">
                  <td className="py-1 pr-3 font-mono text-[var(--json-key)]">{k}</td>
                  <td className="py-1 font-mono break-all">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Muted>No request cookies</Muted>}
      </div>
      <div className="p-3">
        <h4 className="mb-2 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Set-Cookie</h4>
        {setCookies.length ? setCookies.map((c, i) => (
          <p key={i} className="border-b border-border/50 py-1 font-mono text-xs break-all">{c}</p>
        )) : <Muted>No Set-Cookie headers</Muted>}
      </div>
    </div>
  );
}

function AuthTab({ flow }: { flow: Flow }) {
  const auth = flow.request.headers.find((h) => h.name.toLowerCase() === 'authorization')?.value;
  const scheme = auth?.split(' ')[0];
  return (
    <div className="p-3">
      {auth ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary" />
            <span className="text-sm font-medium">{scheme} authentication</span>
          </div>
          <div className="rounded-md border border-border bg-surface p-2 font-mono text-xs break-all">{auth}</div>
          {scheme === 'Bearer' && <DecodedJwt token={auth.slice(7)} />}
        </div>
      ) : <Muted>No Authorization header on this request</Muted>}
    </div>
  );
}

function DecodedJwt({ token }: { token: string }) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const decode = (s: string) => {
    try { return JSON.parse(atob(s.replace(/-/g, '+').replace(/_/g, '/'))); } catch { return null; }
  };
  const header = decode(parts[0]!);
  const payload = decode(parts[1]!);
  if (!header && !payload) return <Muted>Bearer token is not a decodable JWT</Muted>;
  return (
    <div className="space-y-2">
      <span className="text-2xs uppercase tracking-wide text-muted-foreground">Decoded JWT</span>
      {header && <div><span className="text-2xs text-muted-foreground">header</span><JsonViewer data={header} className="h-32" /></div>}
      {payload && <div><span className="text-2xs text-muted-foreground">payload</span><JsonViewer data={payload} className="h-40" /></div>}
    </div>
  );
}

type BodyView = 'pretty' | 'raw' | 'preview' | 'hex';

function BodyTab({ body, title }: { body?: BodyRef; title: string }) {
  const [view, setView] = React.useState<BodyView>('pretty');
  if (!body) return <div className="p-4"><Muted>No {title.toLowerCase()}</Muted></div>;

  const text = body.inline ? decodeBase64(body.inline) : undefined;
  const isJson = (body.mimeType ?? '').includes('json');
  const isImage = (body.mimeType ?? '').startsWith('image/');

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-border p-2">
        <div className="flex gap-0.5 rounded-md border border-border bg-surface/60 p-0.5">
          {(['pretty', 'raw', 'preview', 'hex'] as BodyView[]).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={cn('rounded px-2 py-0.5 text-2xs capitalize', view === v ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground')}
            >
              {v === 'pretty' ? 'Pretty JSON' : v}
            </button>
          ))}
        </div>
        <span className="ml-auto text-2xs text-muted-foreground">{formatBytes(body.size)} · {body.mimeType ?? 'unknown'}{body.encoding && body.encoding !== 'identity' ? ` · ${body.encoding}` : ''}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-2">
        {text === undefined ? (
          <Muted>Binary body ({formatBytes(body.size)}) — not inlined. {body.truncated && 'Truncated by the agent.'}</Muted>
        ) : view === 'pretty' && isJson ? (
          <JsonViewer data={text} className="h-full" />
        ) : view === 'preview' && isImage ? (
          <Muted>Image preview would render here from the blob store.</Muted>
        ) : view === 'hex' ? (
          <HexView text={text} />
        ) : (
          <pre className="whitespace-pre-wrap break-all font-mono text-xs">{text}</pre>
        )}
      </div>
    </div>
  );
}

function HexView({ text }: { text: string }) {
  const bytes = Array.from(text).slice(0, 4096).map((c) => c.charCodeAt(0) & 0xff);
  const rows: React.ReactNode[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const chunk = bytes.slice(i, i + 16);
    const hex = chunk.map((b) => b.toString(16).padStart(2, '0')).join(' ');
    const ascii = chunk.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
    rows.push(
      <div key={i} className="flex gap-4">
        <span className="text-muted-foreground">{i.toString(16).padStart(8, '0')}</span>
        <span className="flex-1">{hex}</span>
        <span className="text-muted-foreground">{ascii}</span>
      </div>,
    );
  }
  return <div className="font-mono text-2xs leading-relaxed">{rows}</div>;
}

function TlsTab({ flow }: { flow: Flow }) {
  const tls = flow.tls!;
  const rows: [string, string | undefined][] = [
    ['Version', tls.version],
    ['Cipher', tls.cipher],
    ['ALPN', tls.alpn],
    ['SNI', tls.sni],
    ['Subject', tls.certSubject],
    ['Issuer', tls.certIssuer],
    ['Valid from', tls.certNotBefore],
    ['Valid to', tls.certNotAfter],
    ['SANs', tls.certSans?.join(', ')],
  ];
  return (
    <div className="p-3">
      <div className="mb-3 flex items-center gap-2">
        <Lock className="h-4 w-4 text-status-success" />
        <span className="text-sm font-medium">Secure connection</span>
        {tls.pinningDetected && (
          <span className="rounded bg-status-serverError/15 px-1.5 py-0.5 text-2xs text-status-serverError">Certificate pinning detected</span>
        )}
      </div>
      <table className="w-full text-xs">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} className="border-b border-border/50">
              <td className="w-28 py-1.5 pr-3 text-muted-foreground">{k}</td>
              <td className="py-1.5 font-mono break-all">{v ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// --- helpers ---------------------------------------------------------------

function IconBtn({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} title={title} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
      {children}
    </button>
  );
}

function Muted({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

function parseCookies(raw?: string): [string, string][] {
  if (!raw) return [];
  return raw.split(';').map((p) => {
    const idx = p.indexOf('=');
    return [p.slice(0, idx).trim(), p.slice(idx + 1).trim()] as [string, string];
  }).filter(([k]) => k);
}

function decodeBase64(b64: string): string {
  try {
    if (typeof atob === 'function') return decodeURIComponent(escape(atob(b64)));
    return Buffer.from(b64, 'base64').toString('utf-8');
  } catch {
    return b64;
  }
}

function toCurl(flow: Flow): string {
  const parts = [`curl -X ${flow.request.method} '${flow.request.url}'`];
  for (const h of flow.request.headers) {
    if (h.name.toLowerCase() === 'host') continue;
    parts.push(`  -H '${h.name}: ${h.value}'`);
  }
  if (flow.request.body?.inline) parts.push(`  --data '${decodeBase64(flow.request.body.inline)}'`);
  return parts.join(' \\\n');
}
