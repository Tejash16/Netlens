'use client';

import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { OctagonPause, Play, Ban, ArrowRight } from 'lucide-react';
import { MethodBadge, StatusBadge } from '@/components/shared/pills';
import { Button } from '@/components/ui/button';
import { useBreakpointStore } from '@/stores/breakpoint-store';
import { getActiveClient } from '@/lib/ws/active-client';
import type { BreakpointEdit, HeaderPair } from '@netlens/shared';

/**
 * Fires whenever a `breakpoint.hit` lands in the queue. Freezes the flow and
 * lets the user edit the request (request-phase) or response (response-phase)
 * before continuing or aborting. The resulting `BreakpointEdit` is sent back to
 * the agent over the live stream — until Execute/Abort is clicked, the held
 * request/response never reaches the phone.
 */
export function BreakpointModal({ onResume }: { onResume?: (edit: BreakpointEdit) => void }) {
  const current = useBreakpointStore((s) => (s.queue.length ? s.queue[0]! : null));
  const dequeue = useBreakpointStore((s) => s.dequeue);

  const [headersText, setHeadersText] = React.useState('');
  const [bodyText, setBodyText] = React.useState('');
  const [firstLine, setFirstLine] = React.useState('');

  React.useEffect(() => {
    if (!current) return;
    const isReq = current.phase === 'request';
    const headers = isReq ? current.flow.request.headers : current.flow.response?.headers ?? [];
    setHeadersText(headers.map((h) => `${h.name}: ${h.value}`).join('\n'));
    setBodyText(decodeBody(isReq ? current.flow.request.body?.inline : current.flow.response?.body?.inline));
    setFirstLine(
      isReq
        ? `${current.flow.request.method} ${current.flow.request.url}`
        : String(current.flow.response?.statusCode ?? 200),
    );
  }, [current]);

  if (!current) return null;
  const isReq = current.phase === 'request';

  const resume = (action: 'continue' | 'abort') => {
    const headers = parseHeaders(headersText);
    const edit: BreakpointEdit = { flowId: current.flowId, phase: current.phase, action };
    if (action === 'continue') {
      if (isReq) {
        const [method, ...urlParts] = firstLine.trim().split(/\s+/);
        edit.method = method;
        edit.url = urlParts.join(' ');
        edit.requestHeaders = headers;
        edit.requestBody = bodyText;
      } else {
        edit.statusCode = Number(firstLine.trim()) || 200;
        edit.responseHeaders = headers;
        edit.responseBody = bodyText;
      }
    }
    // Close the loop: hand the edit to the agent so it either forwards the
    // (edited) request/response or drops it. Without this the phone stays held.
    getActiveClient()?.resumeBreakpoint(edit);
    onResume?.(edit);
    dequeue(current.id);
  };

  return (
    <AnimatePresence>
      <motion.div className="fixed inset-0 z-50 flex items-center justify-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
        <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />
        <motion.div
          initial={{ opacity: 0, y: 12, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 380, damping: 28 }}
          className="glass relative flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl shadow-glass"
        >
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-status-redirect/15 text-status-redirect">
              <OctagonPause className="h-3.5 w-3.5" />
            </span>
            <span className="text-sm font-semibold">Breakpoint · {isReq ? 'Request paused' : 'Response paused'}</span>
            {isReq ? <MethodBadge method={current.flow.request.method} className="ml-1" /> : <StatusBadge status={current.flow.response?.statusCode} className="ml-1" />}
            {useBreakpointStore.getState().queue.length > 1 && (
              <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
                +{useBreakpointStore.getState().queue.length - 1} queued
              </span>
            )}
          </div>

          <div className="thin-scrollbar min-h-0 flex-1 space-y-3 overflow-auto p-4">
            <Field label={isReq ? 'Request line' : 'Status code'}>
              <input value={firstLine} onChange={(e) => setFirstLine(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Headers">
              <textarea value={headersText} onChange={(e) => setHeadersText(e.target.value)} rows={6} className={`${inputCls} resize-none`} />
            </Field>
            <Field label="Body">
              <textarea value={bodyText} onChange={(e) => setBodyText(e.target.value)} rows={6} className={`${inputCls} resize-none`} placeholder="(empty)" />
            </Field>
          </div>

          <div className="flex items-center justify-between border-t border-border px-4 py-3">
            <span className="text-2xs text-muted-foreground">Editing takes effect before the {isReq ? 'request is sent upstream' : 'response reaches the client'}.</span>
            <div className="flex gap-2">
              <Button variant="destructive" size="sm" onClick={() => resume('abort')}><Ban className="h-3.5 w-3.5" /> Abort</Button>
              <Button variant="primary" size="sm" onClick={() => resume('continue')}>
                {isReq ? <ArrowRight className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />} Execute
              </Button>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

const inputCls =
  'w-full rounded-md border border-border bg-surface px-2.5 py-2 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-ring';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <label className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}

function decodeBody(b64?: string): string {
  if (!b64) return '';
  try { return typeof atob === 'function' ? decodeURIComponent(escape(atob(b64))) : Buffer.from(b64, 'base64').toString('utf-8'); } catch { return ''; }
}

function parseHeaders(text: string): HeaderPair[] {
  return text.split('\n').map((l) => {
    const idx = l.indexOf(':');
    if (idx === -1) return null;
    return { name: l.slice(0, idx).trim(), value: l.slice(idx + 1).trim() };
  }).filter((h): h is HeaderPair => !!h && !!h.name);
}
