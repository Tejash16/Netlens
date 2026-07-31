'use client';

import * as React from 'react';
import { Webhook, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MethodBadge, StatusBadge } from '@/components/shared/pills';
import { cn } from '@/lib/utils';

interface MockDraft {
  id: string;
  name: string;
  method: string;
  urlPattern: string;
  statusCode: number;
  contentType: string;
  body: string;
  delayMs: number;
  enabled: boolean;
}

const SEED: MockDraft[] = [
  { id: 'm1', name: 'User profile', method: 'GET', urlPattern: '/api/users/:id', statusCode: 200, contentType: 'application/json', body: '{\n  "id": 1,\n  "name": "Ada Lovelace",\n  "role": "admin"\n}', delayMs: 0, enabled: true },
  { id: 'm2', name: 'Checkout — declined', method: 'POST', urlPattern: '/api/checkout', statusCode: 402, contentType: 'application/json', body: '{\n  "error": "card_declined"\n}', delayMs: 250, enabled: true },
  { id: 'm3', name: 'Feature flags', method: 'GET', urlPattern: '/api/flags', statusCode: 200, contentType: 'application/json', body: '{\n  "newDashboard": true,\n  "betaAI": false\n}', delayMs: 0, enabled: false },
];

/**
 * Local mock endpoints — the built-in mock server surface. Distinct from
 * mockResponse rule actions: mocks here serve *originated* requests (REST
 * client / standalone fake API), rules mock *intercepted* traffic.
 */
export default function MocksPage() {
  const [mocks, setMocks] = React.useState<MockDraft[]>(SEED);
  const [selectedId, setSelectedId] = React.useState<string>('m1');
  const selected = mocks.find((m) => m.id === selectedId) ?? null;

  const update = (patch: Partial<MockDraft>) =>
    setMocks((ms) => ms.map((m) => (m.id === selectedId ? { ...m, ...patch } : m)));
  const addMock = () => {
    const id = `m_${Math.random().toString(36).slice(2, 7)}`;
    setMocks((ms) => [...ms, { id, name: 'New mock', method: 'GET', urlPattern: '/api/', statusCode: 200, contentType: 'application/json', body: '{}', delayMs: 0, enabled: true }]);
    setSelectedId(id);
  };
  const remove = (id: string) => setMocks((ms) => ms.filter((m) => m.id !== id));

  return (
    <div className="grid h-full grid-cols-[22rem_1fr]">
      <div className="flex min-h-0 flex-col border-r border-border">
        <div className="flex items-center justify-between border-b border-border p-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Webhook className="h-4 w-4 text-primary" /> Mock endpoints</h2>
          <Button variant="primary" size="sm" onClick={addMock}><Plus className="h-3.5 w-3.5" /> New</Button>
        </div>
        <div className="thin-scrollbar min-h-0 flex-1 overflow-auto p-2">
          {mocks.map((m) => (
            <button
              key={m.id}
              onClick={() => setSelectedId(m.id)}
              className={cn('group mb-1 flex w-full items-center gap-2 rounded-md border border-border p-2 text-left', selectedId === m.id ? 'border-primary/50 bg-primary/5' : 'bg-surface/50 hover:bg-muted/40', !m.enabled && 'opacity-60')}
            >
              <MethodBadge method={m.method} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium">{m.name}</p>
                <p className="truncate font-mono text-2xs text-muted-foreground">{m.urlPattern}</p>
              </div>
              <StatusBadge status={m.statusCode} />
            </button>
          ))}
        </div>
      </div>

      {selected ? (
        <div className="thin-scrollbar min-h-0 overflow-auto p-4">
          <div className="mx-auto max-w-2xl space-y-4">
            <div className="flex items-center justify-between">
              <input value={selected.name} onChange={(e) => update({ name: e.target.value })} className="bg-transparent text-lg font-semibold focus:outline-none" />
              <button onClick={() => remove(selected.id)} className="text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
            </div>
            <div className="grid grid-cols-[7rem_1fr] gap-2">
              <Field label="Method">
                <select value={selected.method} onChange={(e) => update({ method: e.target.value })} className={input}>
                  {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => <option key={m}>{m}</option>)}
                </select>
              </Field>
              <Field label="URL pattern"><input value={selected.urlPattern} onChange={(e) => update({ urlPattern: e.target.value })} className={`${input} font-mono`} /></Field>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Status"><input type="number" value={selected.statusCode} onChange={(e) => update({ statusCode: Number(e.target.value) })} className={input} /></Field>
              <Field label="Content-Type"><input value={selected.contentType} onChange={(e) => update({ contentType: e.target.value })} className={`${input} font-mono`} /></Field>
              <Field label="Delay (ms)"><input type="number" value={selected.delayMs} onChange={(e) => update({ delayMs: Number(e.target.value) })} className={input} /></Field>
            </div>
            <Field label="Response body">
              <textarea value={selected.body} onChange={(e) => update({ body: e.target.value })} rows={12} className={`${input} resize-none font-mono`} />
            </Field>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={selected.enabled} onChange={(e) => update({ enabled: e.target.checked })} /> Enabled
            </label>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-center text-sm text-muted-foreground">Select a mock</div>
      )}
    </div>
  );
}

const input = 'h-8 w-full rounded-md border border-border bg-surface px-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}
