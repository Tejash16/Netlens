'use client';

import * as React from 'react';
import { Zap, X, Check } from 'lucide-react';
import type { Flow, Rule } from '@netlens/shared';
import { useOverrideStore } from '@/stores/override-store';
import { createRule } from '@/lib/api/rules-api';

/**
 * Global layer for the right-click "Change response" flow. Renders the context
 * menu and the inline editor. Editing a response and hitting Apply auto-creates
 * a `mockResponse` rule matched to that request's host + path — no need to open
 * the full Rules builder.
 */
export function ResponseOverrideLayer() {
  const menu = useOverrideStore((s) => s.menu);
  const editing = useOverrideStore((s) => s.editing);
  const closeMenu = useOverrideStore((s) => s.closeMenu);
  const openEditor = useOverrideStore((s) => s.openEditor);

  // dismiss the context menu on any outside click / escape
  React.useEffect(() => {
    if (!menu) return;
    const onDown = () => closeMenu();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeMenu();
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu, closeMenu]);

  return (
    <>
      {menu && (
        <div
          style={{ position: 'fixed', top: menu.y, left: menu.x, zIndex: 60 }}
          onMouseDown={(e) => e.stopPropagation()}
          className="min-w-[13rem] overflow-hidden rounded-md border border-border bg-surface py-1 text-sm shadow-glow"
        >
          <button
            onClick={() => openEditor(menu.flow)}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-muted"
          >
            <Zap className="h-3.5 w-3.5 text-primary" /> Change response…
          </button>
          <div className="px-3 py-1 text-2xs text-muted-foreground">
            {menu.flow.request.method} {menu.flow.request.host}
          </div>
        </div>
      )}
      {editing && <ResponseEditor flow={editing} />}
    </>
  );
}

function ResponseEditor({ flow }: { flow: Flow }) {
  const close = useOverrideStore((s) => s.closeEditor);
  const pathname = flow.request.path.split('?')[0] ?? flow.request.path;
  const contentType =
    flow.response?.headers.find((h) => h.name.toLowerCase() === 'content-type')?.value ??
    'application/json';

  const [status, setStatus] = React.useState<number>(flow.response?.statusCode ?? 200);
  const [body, setBody] = React.useState<string>(() =>
    prettyIfJson(decodeBody(flow.response?.body?.inline)),
  );
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const apply = async () => {
    setBusy(true);
    setError(null);
    const rule: Partial<Rule> = {
      name: `Override ${flow.request.host}${pathname}`,
      enabled: true,
      priority: 5,
      matcher: {
        clauses: [
          { field: 'host', op: 'equals', value: flow.request.host },
          { field: 'path', op: 'startsWith', value: pathname },
        ],
      },
      actions: [
        {
          type: 'mockResponse',
          statusCode: Number(status) || 200,
          contentType,
          body,
        },
      ],
    };
    try {
      await createRule(rule);
      setDone(true);
      setTimeout(close, 900);
    } catch (e) {
      setError('Could not save. Is the API running and are you signed in?');
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" onMouseDown={close}>
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="glass flex max-h-[85vh] w-[42rem] max-w-full flex-col rounded-xl border border-border shadow-glow"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Zap className="h-4 w-4 text-primary" /> Change response
          </div>
          <button onClick={close} className="text-muted-foreground hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-border px-4 py-2 text-2xs text-muted-foreground">
          <span className="font-mono">{flow.request.method}</span> {flow.request.host}
          <span className="font-mono">{pathname}</span>
          <div className="mt-0.5">
            Matches: host = <b>{flow.request.host}</b>, path starts with <b>{pathname}</b>
          </div>
        </div>

        <div className="flex flex-1 flex-col gap-3 overflow-auto p-4">
          <div className="flex items-center gap-3">
            <label className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">Status</label>
            <input
              type="number"
              value={status}
              onChange={(e) => setStatus(Number(e.target.value))}
              className="h-8 w-24 rounded-md border border-border bg-surface px-2 text-sm outline-none focus:border-primary"
            />
            <span className="text-2xs text-muted-foreground">Content-Type: {contentType}</span>
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            <label className="mb-1 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
              Response body (edit freely)
            </label>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              spellCheck={false}
              className="min-h-[16rem] flex-1 resize-none rounded-md border border-border bg-surface p-3 font-mono text-xs outline-none focus:border-primary"
            />
          </div>
          {error && <div className="text-2xs text-status-server-error">{error}</div>}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-2.5">
          <button onClick={close} className="rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted">
            Cancel
          </button>
          <button
            onClick={apply}
            disabled={busy || done}
            className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
          >
            {done ? (
              <>
                <Check className="h-3.5 w-3.5" /> Applied
              </>
            ) : busy ? (
              'Applying…'
            ) : (
              'Apply override'
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

/** base64 → text (best-effort UTF-8). */
function decodeBody(inline: string | undefined): string {
  if (!inline) return '';
  try {
    const bin = atob(inline);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return '';
  }
}

/** Pretty-print JSON bodies so they're pleasant to edit; leave others as-is. */
function prettyIfJson(text: string): string {
  if (!text) return '';
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
