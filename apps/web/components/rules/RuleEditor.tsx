'use client';

import * as React from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type {
  MatchClause, MatchField, MatchOp, Rule, RuleAction, RuleActionType,
} from '@netlens/shared';

/**
 * The visual rule builder — the heart of the manipulation UI. A rule is a set
 * of AND-ed match clauses plus an ordered list of actions; each action type
 * renders its own mini-editor. The draft is fully client-side; `onSave` hands
 * back a complete `Rule` for the mutation layer (TanStack Query → POST/PUT).
 */

const FIELDS: MatchField[] = [
  'url', 'host', 'path', 'method', 'scheme', 'protocol', 'statusCode',
  'requestHeader', 'responseHeader', 'queryParam', 'requestBody', 'responseBody', 'contentType',
];
const OPS: MatchOp[] = ['equals', 'contains', 'startsWith', 'endsWith', 'regex', 'glob', 'gt', 'lt'];
const ACTION_TYPES: { type: RuleActionType; label: string }[] = [
  { type: 'rewriteUrl', label: 'Rewrite URL' },
  { type: 'rewriteHeader', label: 'Rewrite header' },
  { type: 'rewriteBody', label: 'Rewrite body' },
  { type: 'rewriteQueryParam', label: 'Rewrite query param' },
  { type: 'rewriteCookie', label: 'Rewrite cookie' },
  { type: 'redirect', label: 'Redirect' },
  { type: 'mockResponse', label: 'Mock response' },
  { type: 'delay', label: 'Delay' },
  { type: 'drop', label: 'Drop request' },
  { type: 'breakpoint', label: 'Breakpoint' },
];

const needsKey = (f: MatchField) => f === 'requestHeader' || f === 'responseHeader' || f === 'queryParam';

export function RuleEditor({ rule, onSave, onCancel }: { rule: Rule | null; onSave: (rule: Rule) => void; onCancel: () => void }) {
  const [draft, setDraft] = React.useState<Rule>(() => rule ?? newRule());
  React.useEffect(() => setDraft(rule ?? newRule()), [rule]);

  const set = (patch: Partial<Rule>) => setDraft((d) => ({ ...d, ...patch }));
  const setClause = (i: number, patch: Partial<MatchClause>) =>
    set({ matcher: { clauses: draft.matcher.clauses.map((c, idx) => (idx === i ? { ...c, ...patch } : c)) } });
  const addClause = () => set({ matcher: { clauses: [...draft.matcher.clauses, { field: 'host', op: 'equals', value: '' }] } });
  const removeClause = (i: number) => set({ matcher: { clauses: draft.matcher.clauses.filter((_, idx) => idx !== i) } });
  const setAction = (i: number, action: RuleAction) => set({ actions: draft.actions.map((a, idx) => (idx === i ? action : a)) });
  const addAction = (type: RuleActionType) => set({ actions: [...draft.actions, defaultAction(type)] });
  const removeAction = (i: number) => set({ actions: draft.actions.filter((_, idx) => idx !== i) });

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-border p-3">
        <input
          value={draft.name}
          onChange={(e) => set({ name: e.target.value })}
          placeholder="Rule name"
          className="flex-1 bg-transparent text-sm font-medium focus:outline-none"
        />
        <button onClick={onCancel} className="text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>
      </div>

      <div className="thin-scrollbar min-h-0 flex-1 space-y-5 overflow-auto p-4">
        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={draft.enabled} onChange={(e) => set({ enabled: e.target.checked })} className="accent-[hsl(var(--primary))]" />
            Enabled
          </label>
          <label className="flex items-center gap-2 text-xs">
            Priority
            <input type="number" value={draft.priority} onChange={(e) => set({ priority: Number(e.target.value) })} className="h-7 w-16 rounded-md border border-border bg-surface px-2 text-xs" />
          </label>
          <span className="text-2xs text-muted-foreground">lower runs first</span>
        </div>

        {/* Matcher */}
        <section className="space-y-2">
          <SectionHead title="When request matches" hint="all clauses (AND)" onAdd={addClause} />
          {draft.matcher.clauses.map((c, i) => (
            <div key={i} className="flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-surface/50 p-2">
              <Select value={c.field} onChange={(v) => setClause(i, { field: v as MatchField })} options={FIELDS} />
              {needsKey(c.field) && (
                <input value={c.key ?? ''} onChange={(e) => setClause(i, { key: e.target.value })} placeholder="name" className={smallInput} />
              )}
              <Select value={c.op} onChange={(v) => setClause(i, { op: v as MatchOp })} options={OPS} />
              <input value={c.value} onChange={(e) => setClause(i, { value: e.target.value })} placeholder="value" className={cn(smallInput, 'flex-1')} />
              <label className="flex items-center gap-1 text-2xs text-muted-foreground" title="Case insensitive">
                <input type="checkbox" checked={!!c.caseInsensitive} onChange={(e) => setClause(i, { caseInsensitive: e.target.checked })} /> Aa
              </label>
              <label className="flex items-center gap-1 text-2xs text-muted-foreground" title="Negate">
                <input type="checkbox" checked={!!c.negate} onChange={(e) => setClause(i, { negate: e.target.checked })} /> ≠
              </label>
              <button onClick={() => removeClause(i)} className="text-muted-foreground hover:text-destructive"><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
          ))}
        </section>

        {/* Actions */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">Then apply</h4>
            <Select value="" placeholder="+ Add action" onChange={(v) => v && addAction(v as RuleActionType)} options={ACTION_TYPES.map((a) => a.type)} labels={Object.fromEntries(ACTION_TYPES.map((a) => [a.type, a.label]))} />
          </div>
          {draft.actions.map((a, i) => (
            <div key={i} className="rounded-md border border-border bg-surface/50 p-2">
              <div className="mb-2 flex items-center justify-between">
                <span className="rounded bg-primary/10 px-1.5 py-0.5 text-2xs font-medium text-primary">{ACTION_TYPES.find((t) => t.type === a.type)?.label}</span>
                <button onClick={() => removeAction(i)} className="text-muted-foreground hover:text-destructive"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
              <ActionFields action={a} onChange={(next) => setAction(i, next)} />
            </div>
          ))}
          {draft.actions.length === 0 && <p className="text-xs text-muted-foreground">No actions yet — add one above.</p>}
        </section>
      </div>

      <div className="flex justify-end gap-2 border-t border-border p-3">
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" size="sm" onClick={() => onSave({ ...draft, updatedAt: new Date().toISOString() })} disabled={!draft.name.trim() || draft.actions.length === 0}>
          Save rule
        </Button>
      </div>
    </div>
  );
}

function ActionFields({ action, onChange }: { action: RuleAction; onChange: (a: RuleAction) => void }) {
  switch (action.type) {
    case 'rewriteUrl':
      return (
        <div className="grid grid-cols-2 gap-2">
          <Labeled label="Pattern (regex)"><input value={action.pattern} onChange={(e) => onChange({ ...action, pattern: e.target.value })} className={fieldInput} /></Labeled>
          <Labeled label="Replacement"><input value={action.replacement} onChange={(e) => onChange({ ...action, replacement: e.target.value })} className={fieldInput} /></Labeled>
        </div>
      );
    case 'rewriteHeader':
      return (
        <div className="grid grid-cols-4 gap-2">
          <Labeled label="Target"><Select value={action.target} onChange={(v) => onChange({ ...action, target: v as 'request' | 'response' })} options={['request', 'response']} /></Labeled>
          <Labeled label="Name"><input value={action.name} onChange={(e) => onChange({ ...action, name: e.target.value })} className={fieldInput} /></Labeled>
          <Labeled label="Op"><Select value={action.op} onChange={(v) => onChange({ ...action, op: v as 'set' | 'remove' | 'append' })} options={['set', 'remove', 'append']} /></Labeled>
          <Labeled label="Value"><input value={action.value ?? ''} onChange={(e) => onChange({ ...action, value: e.target.value })} className={fieldInput} disabled={action.op === 'remove'} /></Labeled>
        </div>
      );
    case 'rewriteBody':
      return (
        <div className="grid grid-cols-3 gap-2">
          <Labeled label="Target"><Select value={action.target} onChange={(v) => onChange({ ...action, target: v as 'request' | 'response' })} options={['request', 'response']} /></Labeled>
          <Labeled label="Mode"><Select value={action.mode} onChange={(v) => onChange({ ...action, mode: v as 'replace' | 'set' | 'jsonPatch' })} options={['replace', 'set', 'jsonPatch']} /></Labeled>
          <Labeled label={action.mode === 'replace' ? 'Pattern' : 'Value'}><input value={action.mode === 'replace' ? action.pattern ?? '' : action.replacement ?? ''} onChange={(e) => onChange(action.mode === 'replace' ? { ...action, pattern: e.target.value } : { ...action, replacement: e.target.value })} className={fieldInput} /></Labeled>
          {action.mode === 'replace' && <Labeled label="Replacement" className="col-span-3"><input value={action.replacement ?? ''} onChange={(e) => onChange({ ...action, replacement: e.target.value })} className={fieldInput} /></Labeled>}
        </div>
      );
    case 'rewriteQueryParam':
      return (
        <div className="grid grid-cols-3 gap-2">
          <Labeled label="Name"><input value={action.name} onChange={(e) => onChange({ ...action, name: e.target.value })} className={fieldInput} /></Labeled>
          <Labeled label="Op"><Select value={action.op} onChange={(v) => onChange({ ...action, op: v as 'set' | 'remove' })} options={['set', 'remove']} /></Labeled>
          <Labeled label="Value"><input value={action.value ?? ''} onChange={(e) => onChange({ ...action, value: e.target.value })} className={fieldInput} disabled={action.op === 'remove'} /></Labeled>
        </div>
      );
    case 'rewriteCookie':
      return (
        <div className="grid grid-cols-4 gap-2">
          <Labeled label="Target"><Select value={action.target} onChange={(v) => onChange({ ...action, target: v as 'request' | 'response' })} options={['request', 'response']} /></Labeled>
          <Labeled label="Name"><input value={action.name} onChange={(e) => onChange({ ...action, name: e.target.value })} className={fieldInput} /></Labeled>
          <Labeled label="Op"><Select value={action.op} onChange={(v) => onChange({ ...action, op: v as 'set' | 'remove' })} options={['set', 'remove']} /></Labeled>
          <Labeled label="Value"><input value={action.value ?? ''} onChange={(e) => onChange({ ...action, value: e.target.value })} className={fieldInput} disabled={action.op === 'remove'} /></Labeled>
        </div>
      );
    case 'redirect':
      return (
        <div className="grid grid-cols-2 gap-2">
          <Labeled label="Redirect to URL"><input value={action.toUrl} onChange={(e) => onChange({ ...action, toUrl: e.target.value })} className={fieldInput} /></Labeled>
          <Labeled label="Mode"><Select value={action.mode} onChange={(v) => onChange({ ...action, mode: v as 'internal' | '301' | '302' | '307' })} options={['internal', '301', '302', '307']} /></Labeled>
        </div>
      );
    case 'mockResponse':
      return (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <Labeled label="Status code"><input type="number" value={action.statusCode} onChange={(e) => onChange({ ...action, statusCode: Number(e.target.value) })} className={fieldInput} /></Labeled>
            <Labeled label="Content-Type"><input value={action.contentType ?? ''} onChange={(e) => onChange({ ...action, contentType: e.target.value })} className={fieldInput} placeholder="application/json" /></Labeled>
          </div>
          <Labeled label="Body"><textarea value={action.body ?? ''} onChange={(e) => onChange({ ...action, body: e.target.value })} rows={4} className={`${fieldInput} resize-none font-mono`} /></Labeled>
        </div>
      );
    case 'delay':
      return (
        <div className="grid grid-cols-2 gap-2">
          <Labeled label="Delay (ms)"><input type="number" value={action.ms} onChange={(e) => onChange({ ...action, ms: Number(e.target.value) })} className={fieldInput} /></Labeled>
          <Labeled label="Jitter (ms)"><input type="number" value={action.jitterMs ?? 0} onChange={(e) => onChange({ ...action, jitterMs: Number(e.target.value) })} className={fieldInput} /></Labeled>
        </div>
      );
    case 'breakpoint':
      return (
        <div className="flex gap-3">
          {(['request', 'response'] as const).map((p) => (
            <label key={p} className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={action.on.includes(p)}
                onChange={(e) => onChange({ ...action, on: e.target.checked ? [...action.on, p] : action.on.filter((x) => x !== p) })}
              />
              Pause on {p}
            </label>
          ))}
        </div>
      );
    case 'drop':
      return <p className="text-2xs text-muted-foreground">The request is silently dropped — no upstream call, no response to the client.</p>;
    default:
      return null;
  }
}

// --- primitives ------------------------------------------------------------

const smallInput = 'h-7 rounded-md border border-border bg-surface px-2 text-xs focus:outline-none focus:ring-1 focus:ring-ring';
const fieldInput = 'h-7 w-full rounded-md border border-border bg-surface px-2 text-xs focus:outline-none focus:ring-1 focus:ring-ring';

function SectionHead({ title, hint, onAdd }: { title: string; hint: string; onAdd: () => void }) {
  return (
    <div className="flex items-center justify-between">
      <h4 className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">{title} <span className="ml-1 font-normal normal-case text-muted-foreground/70">· {hint}</span></h4>
      <button onClick={onAdd} className="inline-flex items-center gap-1 text-2xs text-primary hover:brightness-125"><Plus className="h-3 w-3" /> Add</button>
    </div>
  );
}

function Labeled({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn('block space-y-1', className)}>
      <span className="text-2xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function Select({ value, onChange, options, labels, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; labels?: Record<string, string>; placeholder?: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className="h-7 rounded-md border border-border bg-surface px-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring">
      {placeholder && <option value="">{placeholder}</option>}
      {options.map((o) => <option key={o} value={o}>{labels?.[o] ?? o}</option>)}
    </select>
  );
}

function newRule(): Rule {
  return {
    id: `rule_new_${Math.random().toString(36).slice(2, 8)}`,
    workspaceId: 'ws_local',
    name: '',
    enabled: true,
    priority: 100,
    matcher: { clauses: [{ field: 'host', op: 'equals', value: '' }] },
    actions: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function defaultAction(type: RuleActionType): RuleAction {
  switch (type) {
    case 'rewriteUrl': return { type, pattern: '', replacement: '' };
    case 'rewriteHeader': return { type, target: 'request', name: '', op: 'set', value: '' };
    case 'rewriteBody': return { type, target: 'response', mode: 'replace', pattern: '', replacement: '' };
    case 'rewriteQueryParam': return { type, name: '', op: 'set', value: '' };
    case 'rewriteCookie': return { type, target: 'request', name: '', op: 'set', value: '' };
    case 'redirect': return { type, toUrl: '', mode: 'internal' };
    case 'mockResponse': return { type, statusCode: 200, contentType: 'application/json', body: '{}' };
    case 'delay': return { type, ms: 500 };
    case 'drop': return { type };
    case 'breakpoint': return { type, on: ['request'] };
  }
}
